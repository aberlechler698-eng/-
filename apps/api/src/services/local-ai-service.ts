import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AutoCollectAnalysis,
  DEFAULT_LOCAL_AI_CONFIG,
  LocalAiAnalysisRecord,
  LocalAiConfig,
  LocalAiConfigMasked,
  LocalAiProvider,
  LocalAiSkillId,
  LocalAiSpecialFinding,
} from '../types.js';

export interface SkillPlaybookMeta {
  id: LocalAiSkillId;
  name: string;
  repoUrl: string;
  starsLabel: string;
  license: string;
  summary: string;
  installCommand: string;
  fileRelativePath: string;
}

export const REGISTERED_SKILLS: SkillPlaybookMeta[] = [
  {
    id: 'metric-movement-explainer',
    name: 'Metric Movement Explainer（异动分解与归因）',
    repoUrl: 'https://github.com/nimrodfisher/data-analytics-skills',
    starsLabel: '598 ★',
    license: 'MIT',
    summary: '先排查数据质量与样本门槛，再用 Mix vs. Rate 分解识别辛普森悖论，逐层下钻并给出被拒绝的假设与置信度。',
    installCommand: 'npx skills add nimrodfisher/data-analytics-skills --skill metric-movement-explainer',
    fileRelativePath: 'skills/metric-movement-explainer/SKILL.md',
  },
  {
    id: 'ecommerce-returns-management',
    name: 'E-Commerce Returns Management（电商退货治理）',
    repoUrl: 'https://github.com/nexscope-ai/eCommerce-Skills',
    starsLabel: '1,735 ★',
    license: 'MIT',
    summary: '聚焦电商退货率基准对比、退货原因归类、逆向物流止损、详情页/品控整改与售后挽留优先级。',
    installCommand: 'npx skills add nexscope-ai/eCommerce-Skills --skill ecommerce-returns-management',
    fileRelativePath: 'skills/ecommerce-returns-management/SKILL.md',
  },
];

// 单文件 SEA exe 模式下的内置精简兜底指令（开发态优先读取磁盘 skills/*.md）
const EMBEDDED_SKILL_FALLBACK: Record<LocalAiSkillId, string> = {
  'metric-movement-explainer': `遵循 Metric Movement Explainer 流程：
1. 固定指标口径（支付后 168h 成功退款子订单占比，T-21~T-14 对比 T-14~T-7）。
2. 先确认数据质量与样本量（缺表、非法时区、低样本门槛不误报）。
3. 严格区分 Mix Effect（结构变化/辛普森悖论）与 Rate Effect（单品自身退款率恶化）。
4. 拒绝无证据猜测，同时写出“被排除/拒绝的假设”。
5. 给出结论先行（headline）、证据引用、置信度与可执行下一步。`,
  'ecommerce-returns-management': `遵循 E-Commerce Returns Management 框架：
1. 按退货原因分类（品控批次/描述不符/尺码偏好/物流压损/拍错取消）。
2. 优先按财务止损与影响订单数排序整改项，而非仅看表面退货率。
3. 数据不完整时必须明确标注 ⚠️ 风险提示，不得脑补缺失数据。`,
};

function loadSkillText(skillId: LocalAiSkillId): { text: string; source: 'DISK_FILE' | 'EMBEDDED_FALLBACK' } {
  const meta = REGISTERED_SKILLS.find((s) => s.id === skillId);
  if (!meta) return { text: '', source: 'EMBEDDED_FALLBACK' };

  const currentDir =
    typeof __dirname !== 'undefined' ? __dirname : dirname(fileURLToPath(import.meta.url));
  const candidates = [
    resolve(dirname(process.execPath), meta.fileRelativePath),
    resolve(currentDir, '../../../../', meta.fileRelativePath),
    resolve(process.cwd(), meta.fileRelativePath),
    resolve(process.cwd(), 'mvp-app', meta.fileRelativePath),
  ];
  for (const p of candidates) {
    if (existsSync(p)) {
      try {
        return { text: readFileSync(p, 'utf8').slice(0, 4000), source: 'DISK_FILE' };
      } catch {
        // 继续尝试兜底
      }
    }
  }
  return { text: EMBEDDED_SKILL_FALLBACK[skillId], source: 'EMBEDDED_FALLBACK' };
}

export function listRegisteredSkillsWithStatus() {
  return REGISTERED_SKILLS.map((meta) => {
    const loaded = loadSkillText(meta.id);
    return {
      ...meta,
      loadedFrom: loaded.source,
      contentPreview: loaded.text.slice(0, 500),
    };
  });
}

export function normalizeLocalAiConfig(
  raw?: Partial<LocalAiConfig> | null,
  previous?: LocalAiConfig | null,
): LocalAiConfig {
  const provider: LocalAiProvider =
    raw?.provider === 'openai_compatible' ? 'openai_compatible' : raw?.provider === 'ollama' ? 'ollama' : previous?.provider ?? DEFAULT_LOCAL_AI_CONFIG.provider;
  const defaultUrl = provider === 'ollama' ? 'http://127.0.0.1:11434' : 'http://127.0.0.1:1234/v1';
  const baseUrl = String(raw?.baseUrl ?? previous?.baseUrl ?? defaultUrl).trim().replace(/\/+$/, '');
  const model = String(raw?.model ?? previous?.model ?? DEFAULT_LOCAL_AI_CONFIG.model).trim() || DEFAULT_LOCAL_AI_CONFIG.model;
  const timeoutMsRaw = Number(raw?.timeoutMs ?? previous?.timeoutMs ?? DEFAULT_LOCAL_AI_CONFIG.timeoutMs);
  const timeoutMs = Number.isFinite(timeoutMsRaw) ? Math.min(180_000, Math.max(5_000, timeoutMsRaw)) : 60_000;
  const tempRaw = Number(raw?.temperature ?? previous?.temperature ?? DEFAULT_LOCAL_AI_CONFIG.temperature);
  const temperature = Number.isFinite(tempRaw) ? Math.min(1.5, Math.max(0, tempRaw)) : 0.2;

  const validSkillSet = new Set<LocalAiSkillId>(REGISTERED_SKILLS.map((s) => s.id));
  const rawSkills = Array.isArray(raw?.skillIds) ? raw.skillIds : previous?.skillIds ?? DEFAULT_LOCAL_AI_CONFIG.skillIds;
  const skillIds = rawSkills.filter((id): id is LocalAiSkillId => validSkillSet.has(id as LocalAiSkillId));

  // 若前端传空字符串占位或未传 apiKey，保留旧密钥；若显式传 "__CLEAR__" 则清空
  let apiKey = previous?.apiKey ?? '';
  if (typeof raw?.apiKey === 'string') {
    if (raw.apiKey === '__CLEAR__') {
      apiKey = '';
    } else if (raw.apiKey.trim() !== '') {
      apiKey = raw.apiKey.trim();
    }
  }

  return {
    enabled: raw?.enabled ?? previous?.enabled ?? DEFAULT_LOCAL_AI_CONFIG.enabled,
    provider,
    baseUrl,
    model,
    apiKey,
    timeoutMs,
    temperature,
    skillIds: skillIds.length > 0 ? skillIds : ['metric-movement-explainer'],
    localOnlyGuard: raw?.localOnlyGuard ?? previous?.localOnlyGuard ?? true,
  };
}

export function maskLocalAiConfig(cfg: LocalAiConfig): LocalAiConfigMasked {
  const { apiKey, ...rest } = cfg;
  const hasApiKey = Boolean(apiKey && apiKey.length > 0);
  const apiKeyMasked = hasApiKey
    ? apiKey!.length <= 6
      ? '****'
      : `${apiKey!.slice(0, 3)}****${apiKey!.slice(-3)}`
    : '';
  return { ...rest, hasApiKey, apiKeyMasked };
}

/**
 * 校验目标 URL 是否为本机/局域网地址（防止开启“仅本地”保护时把汇总数据发到公网）
 */
export function isLocalOrPrivateUrl(rawUrl: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false;
  }
  const host = parsed.hostname.toLowerCase();
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === 'host.docker.internal') {
    return true;
  }
  if (/^10\./.test(host) || /^192\.168\./.test(host)) {
    return true;
  }
  const m172 = host.match(/^172\.(\d+)\./);
  if (m172) {
    const second = Number(m172[1]);
    if (second >= 16 && second <= 31) return true;
  }
  return false;
}

/**
 * 构造完全脱敏的规则分析上下文 Prompt（零买家姓名/手机号/地址/原始单号）
 */
export function buildSkillDrivenPrompts(
  analysis: AutoCollectAnalysis,
  skillIds: LocalAiSkillId[],
  focusQuestion?: string,
): { systemPrompt: string; userPrompt: string; promptPreview: string } {
  const skillSections = skillIds.map((id) => {
    const meta = REGISTERED_SKILLS.find((s) => s.id === id);
    const loaded = loadSkillText(id);
    return `### Skill: ${meta?.name ?? id} (${meta?.repoUrl ?? ''})\n${loaded.text}`;
  });

  const systemPrompt = [
    '你是一名严谨的电商经营异动诊断专家。你接收的是系统“确定性规则引擎”已经计算完毕的**完全脱敏聚合数据**（不含任何买家个人信息或原始单号）。',
    '请严格遵守以下来自 GitHub 开源 Skill 的分析方法论：',
    ...skillSections,
    '',
    '### 输出要求（重要）',
    '1. 必须先核对数据质量（缺表、非法时区、低样本门槛）再下业务结论；演示数据（DEMO）必须在结论里显式提醒“⚠️ 演示数据”。',
    '2. 必须严格区分 Mix Effect（结构变化/辛普森悖论）与 Rate Effect（单品自身退款率恶化），不要把结构变化误诊为品控崩溃。',
    '3. 请尽量仅输出一个合法 JSON 对象（不要加额外解释），字段如下：',
    JSON.stringify({
      headline: '一句话总结核心结论（含关键数值与最紧迫风险）',
      dataChecksSummary: '说明哪些数据检查已通过、哪些店铺因缺表/低样本/非法时区不能直接下结论',
      findings: [
        {
          headline: '具体特殊发现标题',
          severity: 'critical | warning | info',
          shopName: '店铺名称',
          hypothesis: '根因假设（区分率升 vs 结构切换）',
          evidenceCited: '直接引用的数字证据',
          rejectedHypothesis: '被排除/拒绝的误判假设',
          recommendedAction: '可执行整改动作与验收方式',
          confidence: 'high | medium | low',
        },
      ],
      nextActions: ['按优先级排序的 3-5 条行动项'],
    }),
  ].join('\n');

  const compactDigest = {
    generatedAtUtc: analysis.generatedAtUtc,
    dataMode: analysis.dataMode,
    summary: analysis.summary,
    ruleConfig: analysis.ruleConfig,
    ruleTraces: analysis.ruleTraces,
    mixRateDecompositions: analysis.mixRateDecompositions?.map((d) => ({
      shopName: d.shopName,
      platform: d.platform,
      dataOrigin: d.dataOrigin,
      prevRatePct: d.prevRatePct,
      currRatePct: d.currRatePct,
      totalDeltaPp: d.totalDeltaPp,
      rateEffectPp: d.rateEffectPp,
      mixEffectPp: d.mixEffectPp,
      rateShareOfDeltaPct: d.rateShareOfDeltaPct,
      mixShareOfDeltaPct: d.mixShareOfDeltaPct,
      driver: d.driver,
      topSegments: d.segments.slice(0, 4),
    })),
    triggeredInsights: analysis.insights.map((ins) => ({
      level: ins.level,
      dimension: ins.dimension,
      ruleId: ins.ruleId,
      shopName: ins.shopName,
      title: ins.title,
      detail: ins.detail,
      metric: ins.metric,
      dataOrigin: ins.dataOrigin,
    })),
  };

  const userQuestion = focusQuestion?.trim()
    ? `用户特别追问：${focusQuestion.trim()}\n\n`
    : '请基于以下确定性规则引擎输出结果，识别隐蔽的特殊模式（例如辛普森悖论、单品批次集中、待发货与退货叠加、数据缺口干扰）并给出带被拒绝假设的专项分析。\n\n';

  const userPrompt = `${userQuestion}【脱敏聚合分析数据包（JSON）】\n${JSON.stringify(compactDigest, null, 2)}`;
  const promptPreview = `[SYSTEM]\n${systemPrompt.slice(0, 1200)}...\n\n[USER]\n${userPrompt}`;
  return { systemPrompt, userPrompt, promptPreview };
}

function tryParseStructuredAiJson(raw: string): {
  headline: string;
  dataChecksSummary: string;
  findings: LocalAiSpecialFinding[];
  nextActions: string[];
} | null {
  const trimmed = raw.trim();
  // 去掉 DeepSeek-R1 等推理模型可能输出的 <think>...</think>
  const stripped = trimmed.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const fenced = stripped.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : stripped;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end <= start) return null;

  try {
    const obj = JSON.parse(candidate.slice(start, end + 1)) as Record<string, unknown>;
    const findings: LocalAiSpecialFinding[] = Array.isArray(obj.findings)
      ? obj.findings.map((f) => {
          const item = (f ?? {}) as Record<string, unknown>;
          const sev = item.severity === 'critical' || item.severity === 'warning' ? item.severity : 'info';
          const conf = item.confidence === 'high' || item.confidence === 'low' ? item.confidence : 'medium';
          return {
            headline: String(item.headline ?? '专项发现'),
            severity: sev,
            shopName: item.shopName ? String(item.shopName) : undefined,
            hypothesis: String(item.hypothesis ?? ''),
            evidenceCited: String(item.evidenceCited ?? ''),
            rejectedHypothesis: item.rejectedHypothesis ? String(item.rejectedHypothesis) : undefined,
            recommendedAction: String(item.recommendedAction ?? ''),
            confidence: conf,
          };
        })
      : [];
    const nextActions = Array.isArray(obj.nextActions) ? obj.nextActions.map((x) => String(x)) : [];
    return {
      headline: String(obj.headline ?? ''),
      dataChecksSummary: String(obj.dataChecksSummary ?? ''),
      findings,
      nextActions,
    };
  } catch {
    return null;
  }
}

export type FetchFn = typeof fetch;

export async function testLocalAiConnection(
  config: LocalAiConfig,
  fetchImpl: FetchFn = fetch,
): Promise<{
  ok: boolean;
  provider: LocalAiProvider;
  baseUrl: string;
  models: string[];
  message: string;
}> {
  if (config.localOnlyGuard && !isLocalOrPrivateUrl(config.baseUrl)) {
    return {
      ok: false,
      provider: config.provider,
      baseUrl: config.baseUrl,
      models: [],
      message: '安全保护已拦截：当前开启“仅允许本地/内网地址”，请使用 localhost / 127.0.0.1 或局域网 IP。',
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.min(config.timeoutMs, 8000));
  try {
    const headers: Record<string, string> = {};
    if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`;

    if (config.provider === 'ollama') {
      const resp = await fetchImpl(`${config.baseUrl}/api/tags`, { method: 'GET', headers, signal: controller.signal });
      if (!resp.ok) {
        return {
          ok: false,
          provider: config.provider,
          baseUrl: config.baseUrl,
          models: [],
          message: `Ollama 服务返回 HTTP ${resp.status}`,
        };
      }
      const data = (await resp.json()) as { models?: Array<{ name?: string }> };
      const models = (data.models ?? []).map((m) => String(m.name ?? '')).filter(Boolean);
      return {
        ok: true,
        provider: config.provider,
        baseUrl: config.baseUrl,
        models,
        message: models.length > 0 ? `已连接 Ollama，检测到 ${models.length} 个本地模型。` : '已连接 Ollama，但暂未拉取任何模型（可运行 ollama pull qwen2.5:7b）。',
      };
    } else {
      const resp = await fetchImpl(`${config.baseUrl}/models`, { method: 'GET', headers, signal: controller.signal });
      if (!resp.ok) {
        return {
          ok: false,
          provider: config.provider,
          baseUrl: config.baseUrl,
          models: [],
          message: `OpenAI 兼容端点返回 HTTP ${resp.status}`,
        };
      }
      const data = (await resp.json()) as { data?: Array<{ id?: string }> };
      const models = (data.data ?? []).map((m) => String(m.id ?? '')).filter(Boolean);
      return {
        ok: true,
        provider: config.provider,
        baseUrl: config.baseUrl,
        models,
        message: models.length > 0 ? `已连接本地兼容端点，检测到 ${models.length} 个模型。` : '已连接端点，但未列出可用模型。',
      };
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      provider: config.provider,
      baseUrl: config.baseUrl,
      models: [],
      message: `无法连接本地 AI 服务（${config.baseUrl}）：${msg}。请先启动 Ollama 或 LM Studio。`,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function runLocalAiSpecialAnalysis(
  config: LocalAiConfig,
  analysis: AutoCollectAnalysis,
  options?: { focusQuestion?: string; fetchImpl?: FetchFn },
): Promise<LocalAiAnalysisRecord> {
  const fetchImpl = options?.fetchImpl ?? fetch;
  const focusQuestion = String(options?.focusQuestion ?? '').trim();
  const startedMs = Date.now();
  const { systemPrompt, userPrompt, promptPreview } = buildSkillDrivenPrompts(
    analysis,
    config.skillIds,
    focusQuestion,
  );

  const baseRecord: Omit<LocalAiAnalysisRecord, 'status' | 'headline' | 'dataChecksSummary' | 'findings' | 'nextActions' | 'rawResponse' | 'errorMessage' | 'durationMs'> = {
    id: `ai_${randomUUID().slice(0, 10)}`,
    createdAtUtc: new Date().toISOString(),
    provider: config.provider,
    baseUrl: config.baseUrl,
    model: config.model,
    skillIds: config.skillIds,
    dataMode: analysis.dataMode,
    focusQuestion,
    promptPreview,
  };

  if (config.localOnlyGuard && !isLocalOrPrivateUrl(config.baseUrl)) {
    return {
      ...baseRecord,
      status: 'ERROR',
      durationMs: Date.now() - startedMs,
      headline: '已拦截公网地址请求',
      dataChecksSummary: '',
      findings: [],
      nextActions: ['将本地 AI Base URL 改为 127.0.0.1 / localhost 或局域网地址后重试。'],
      rawResponse: '',
      errorMessage: '安全策略：已开启“仅本地/内网地址”保护，拒绝向公网发送分析数据。',
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.timeoutMs);

  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`;

    let rawText = '';
    if (config.provider === 'ollama') {
      const resp = await fetchImpl(`${config.baseUrl}/api/chat`, {
        method: 'POST',
        headers,
        signal: controller.signal,
        body: JSON.stringify({
          model: config.model,
          stream: false,
          options: { temperature: config.temperature },
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
        }),
      });
      if (!resp.ok) {
        const bodyTxt = await resp.text().catch(() => '');
        return {
          ...baseRecord,
          status: 'ERROR',
          durationMs: Date.now() - startedMs,
          headline: `Ollama 调用失败（HTTP ${resp.status}）`,
          dataChecksSummary: '',
          findings: [],
          nextActions: [`确认模型 ${config.model} 已拉取（ollama pull ${config.model}）且服务正常。`],
          rawResponse: bodyTxt.slice(0, 1000),
          errorMessage: `HTTP ${resp.status}: ${bodyTxt.slice(0, 300)}`,
        };
      }
      const data = (await resp.json()) as { message?: { content?: string } };
      rawText = String(data.message?.content ?? '').trim();
    } else {
      const resp = await fetchImpl(`${config.baseUrl}/chat/completions`, {
        method: 'POST',
        headers,
        signal: controller.signal,
        body: JSON.stringify({
          model: config.model,
          temperature: config.temperature,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
        }),
      });
      if (!resp.ok) {
        const bodyTxt = await resp.text().catch(() => '');
        return {
          ...baseRecord,
          status: 'ERROR',
          durationMs: Date.now() - startedMs,
          headline: `本地兼容端点调用失败（HTTP ${resp.status}）`,
          dataChecksSummary: '',
          findings: [],
          nextActions: ['检查 Base URL（如 http://127.0.0.1:1234/v1）及模型名称是否正确。'],
          rawResponse: bodyTxt.slice(0, 1000),
          errorMessage: `HTTP ${resp.status}: ${bodyTxt.slice(0, 300)}`,
        };
      }
      const data = (await resp.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      rawText = String(data.choices?.[0]?.message?.content ?? '').trim();
    }

    const parsed = tryParseStructuredAiJson(rawText);
    if (parsed) {
      return {
        ...baseRecord,
        status: 'SUCCEEDED',
        durationMs: Date.now() - startedMs,
        headline: parsed.headline || '本地 AI 已完成专项归因分析',
        dataChecksSummary: parsed.dataChecksSummary,
        findings: parsed.findings,
        nextActions: parsed.nextActions,
        rawResponse: rawText,
        errorMessage: '',
      };
    }

    return {
      ...baseRecord,
      status: 'SUCCEEDED',
      durationMs: Date.now() - startedMs,
      headline: '本地 AI 返回了非 JSON 文本报告（已原文保留）',
      dataChecksSummary: '',
      findings: [],
      nextActions: [],
      rawResponse: rawText,
      errorMessage: '',
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ...baseRecord,
      status: 'OFFLINE',
      durationMs: Date.now() - startedMs,
      headline: '未检测到运行中的本地 AI 服务（已保留脱敏 Skill Prompt 供核验）',
      dataChecksSummary: '本地确定性规则分析已独立完成；连接 Ollama / LM Studio 后可一键生成 AI 深度归因。',
      findings: [],
      nextActions: [
        '安装并启动 Ollama（https://ollama.com），运行：ollama run qwen2.5:7b',
        '或启动 LM Studio 本地服务（默认 http://127.0.0.1:1234/v1）并切换协议为 OpenAI 兼容',
        '展开下方“脱敏 Prompt 预览”，确认发给本地模型的数据不含任何买家隐私字段',
      ],
      rawResponse: '',
      errorMessage: msg,
    };
  } finally {
    clearTimeout(timer);
  }
}
