import React, { useEffect, useState } from 'react';
import { CheckCircle2, Download, FileUp, ShieldAlert, Upload } from 'lucide-react';
import { api } from '../api';
import type { Shop } from '../types';

interface Props {
  userId: string;
  shops: Shop[];
  onImportSuccess: (shopId: string) => void;
}

const ORDER_FIELD_LABELS: Array<[string, string]> = [
  ['subOrderId', '子订单标识（必填）'],
  ['paidAt', '支付时间（必填）'],
  ['orderId', '主订单号'],
  ['sku', '商品 SKU'],
  ['productName', '商品名称'],
  ['paymentStatus', '支付状态'],
  ['amount', '支付金额'],
  ['currency', '原币种'],
  ['timezone', '原始时区列'],
];

const REFUND_FIELD_LABELS: Array<[string, string]> = [
  ['subOrderId', '对应子订单标识（必填）'],
  ['refundStatus', '退款状态（必填）'],
  ['refundSuccessAt', '退款成功时间（必填）'],
  ['refundId', '退款流水号'],
  ['refundAmount', '退款金额'],
  ['currency', '原币种'],
  ['refundReason', '退款原因'],
  ['isPartial', '是否部分退款'],
  ['isShippingOnly', '是否仅退运费'],
  ['timezone', '原始时区列'],
];

export const ImportWizardPage: React.FC<Props> = ({ userId, shops, onImportSuccess }) => {
  const [shopId, setShopId] = useState<string>(shops[0]?.id ?? '');
  const [dataType, setDataType] = useState<'orders' | 'refunds'>('refunds');
  // 默认设为 DEMO，避免演示或测试下方内置样例表时误将系统标为“已导入真实店”
  const [dataOrigin, setDataOrigin] = useState<'REAL' | 'DEMO'>('DEMO');
  const [coverageStartUtc, setCoverageStartUtc] = useState<string>('2026-12-01T00:00:00.000Z');
  const [coverageEndUtc, setCoverageEndUtc] = useState<string>('2026-12-22T00:00:00.000Z');
  const [isCoverageVerified, setIsCoverageVerified] = useState<boolean>(true);
  const [file, setFile] = useState<File | null>(null);

  const [preview, setPreview] = useState<Awaited<ReturnType<typeof api.previewImport>> | null>(null);
  const [mapping, setMapping] = useState<Record<string, string | undefined>>({});
  const [statusMsg, setStatusMsg] = useState<{ type: 'success' | 'warn' | 'danger'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [samples, setSamples] = useState<Array<{ key: string; fileName: string; note: string }>>([]);

  useEffect(() => {
    if (!shopId && shops[0]) setShopId(shops[0].id);
  }, [shops, shopId]);

  useEffect(() => {
    api.listSamples(userId).then((r) => setSamples(r.samples)).catch(() => {});
  }, [userId]);

  const handlePreview = async () => {
    if (!file || !shopId) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('shopId', shopId);
      fd.append('dataType', dataType);
      const res = await api.previewImport(userId, fd);
      setPreview(res);
      setMapping(res.suggestedMapping);
    } catch (err) {
      setStatusMsg({ type: 'danger', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  const handleCommit = async () => {
    if (!file || !shopId) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('shopId', shopId);
      fd.append('dataType', dataType);
      fd.append('coverageStartUtc', coverageStartUtc);
      fd.append('coverageEndUtc', coverageEndUtc);
      fd.append('isCoverageVerified', String(isCoverageVerified));
      fd.append('dataOrigin', dataOrigin);
      fd.append('mapping', JSON.stringify(mapping));
      const res = await api.commitImport(userId, fd);
      setStatusMsg({
        type: res.duplicate ? 'warn' : 'success',
        text: res.message,
      });
      onImportSuccess(shopId);
    } catch (err) {
      setStatusMsg({ type: 'danger', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  const fieldList = dataType === 'orders' ? ORDER_FIELD_LABELS : REFUND_FIELD_LABELS;

  return (
    <div>
      <div className="card">
        <div className="card-header">
          <h3 className="card-title">
            <FileUp size={16} color="#1d4ed8" />
            报表导入（CSV / XLSX）· 预览映射 → 确认入库
          </h3>
          <span className="muted">兼容千牛工作台导出中文表头；自动剥离买家会员名/手机/地址等敏感列；重复上传同文件幂等</span>
        </div>
        <div className="card-body">
          <div className="form-grid" style={{ marginBottom: 14 }}>
            <div className="form-field">
              <label>目标店铺（仅展示已授权店铺）</label>
              <select value={shopId} onChange={(e) => setShopId(e.target.value)}>
                {shops.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.platform} · {s.reportTimezone})
                  </option>
                ))}
              </select>
            </div>
            <div className="form-field">
              <label>报表类型</label>
              <select
                value={dataType}
                onChange={(e) => {
                  setDataType(e.target.value as 'orders' | 'refunds');
                  setPreview(null);
                }}
              >
                <option value="orders">已支付订单明细表（orders）</option>
                <option value="refunds">退款明细表（refunds）</option>
              </select>
            </div>
            <div className="form-field">
              <label>数据属性（测试样例请保持 DEMO，真表切 REAL）</label>
              <select value={dataOrigin} onChange={(e) => setDataOrigin(e.target.value as 'REAL' | 'DEMO')}>
                <option value="DEMO">模拟演示 / 验收测试数据（DEMO · 默认）</option>
                <option value="REAL">真实业务脱敏数据（REAL）</option>
              </select>
            </div>
            <div className="form-field">
              <label>覆盖开始时间（UTC ISO）</label>
              <input
                type="text"
                value={coverageStartUtc}
                onChange={(e) => setCoverageStartUtc(e.target.value)}
              />
            </div>
            <div className="form-field">
              <label>覆盖截止时间（UTC ISO）</label>
              <input
                type="text"
                value={coverageEndUtc}
                onChange={(e) => setCoverageEndUtc(e.target.value)}
              />
            </div>
            <div className="form-field">
              <label>选择 CSV 或 XLSX 文件</label>
              <input
                type="file"
                accept=".csv,.xlsx,.xls"
                onChange={(e) => {
                  setFile(e.target.files?.[0] ?? null);
                  setPreview(null);
                  setStatusMsg(null);
                }}
              />
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
              <input
                type="checkbox"
                checked={isCoverageVerified}
                onChange={(e) => setIsCoverageVerified(e.target.checked)}
              />
              已核实该报表完整覆盖上述统计区间（未勾选时系统将暂停告警，避免缺数误判）
            </label>
            <div style={{ display: 'flex', gap: 8 }}>
              <button className="btn" onClick={handlePreview} disabled={!file || !shopId || busy}>
                第一步：预览映射与异常行
              </button>
              <button
                className="btn btn-primary"
                onClick={handleCommit}
                disabled={!file || !shopId || !preview || busy}
              >
                <Upload size={14} /> 第二步：确认入库并重算
              </button>
            </div>
          </div>

          {statusMsg && (
            <div className={`banner banner-${statusMsg.type}`} style={{ marginTop: 14, marginBottom: 0 }}>
              <CheckCircle2 size={17} />
              <span>{statusMsg.text}</span>
            </div>
          )}
        </div>
      </div>

      {preview && (
        <div className="card">
          <div className="card-header">
            <h3 className="card-title">导入预览结果</h3>
            <span className="muted num">
              总行数：{preview.totalRows} · 有效：{preview.validRows} · 异常行：{preview.issueRows} · SHA-256：
              {preview.fileHash.slice(0, 12)}...
            </span>
          </div>
          <div className="card-body">
            {preview.detectedPiiHeaders.length > 0 && (
              <div className="banner banner-warn">
                <ShieldAlert size={17} />
                <div>
                  检测到敏感列 <strong>{preview.detectedPiiHeaders.join('、')}</strong>
                  ，系统已按数据边界自动忽略，绝不入库。
                </div>
              </div>
            )}

            <div style={{ fontWeight: 700, marginBottom: 8 }}>字段映射确认（可手动调整）</div>
            <div className="form-grid" style={{ marginBottom: 16 }}>
              {fieldList.map(([key, label]) => (
                <div className="form-field" key={key}>
                  <label>{label}</label>
                  <select
                    value={mapping[key] ?? ''}
                    onChange={(e) => setMapping({ ...mapping, [key]: e.target.value || undefined })}
                  >
                    <option value="">（未映射）</option>
                    {preview.headers.map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>

            {preview.issuesPreview.length > 0 && (
              <div style={{ marginBottom: 16 }}>
                <div style={{ fontWeight: 700, color: '#b91c1c', marginBottom: 6 }}>
                  异常行预览（确认入库后将进入待核对清单）
                </div>
                {preview.issuesPreview.map((iss, idx) => (
                  <div key={idx} style={{ fontSize: 12, marginBottom: 4 }}>
                    <span className={`badge ${iss.severity === 'error' ? 'badge-danger' : 'badge-warn'}`}>
                      {iss.code}
                    </span>{' '}
                    第 {iss.sourceRowNo} 行：{iss.message}
                  </div>
                ))}
              </div>
            )}

            <div style={{ fontWeight: 700, marginBottom: 6 }}>前 5 行脱敏样例预览</div>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    {preview.headers.map((h) => (
                      <th key={h}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {preview.sampleRows.map((row, idx) => (
                    <tr key={idx}>
                      {preview.headers.map((h) => (
                        <td key={h} className="num">
                          {String(row[h] ?? '')}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* 标准模板与验收测试文件下载 */}
      <div className="card">
        <div className="card-header">
          <h3 className="card-title">
            <Download size={16} /> 标准模板与交互式验收测试样例
          </h3>
          <span className="muted">下载后可直接在上方上传，亲自验证补表解锁、修订留痕、幂等去重与异常时区拦截</span>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>文件名</th>
                <th>测试用途说明</th>
                <th>下载</th>
              </tr>
            </thead>
            <tbody>
              {samples.map((s) => (
                <tr key={s.key}>
                  <td><strong>{s.fileName}</strong></td>
                  <td>{s.note}</td>
                  <td>
                    <a className="btn btn-sm" href={`/api/samples/${s.key}/download`} download>
                      <Download size={13} /> 下载 CSV
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
