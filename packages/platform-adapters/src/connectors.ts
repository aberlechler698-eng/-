import { FiveStageAcceptance, PlatformConnector, SyncFetchResult, SyncWindowRequest } from './types.js';
import { getPlatformById, PLATFORM_CATALOG } from './catalog.js';

/**
 * 尚未完成真实授权的开放平台只读连接器骨架：
 * 明确拒绝在未取得公司真实凭据前伪造同步结果，后续获批后只需替换内部请求与字段映射。
 */
export class UnconfiguredPlatformConnector implements PlatformConnector {
  readonly mode = 'LIVE_API_SKELETON' as const;
  readonly displayName: string;

  constructor(public readonly platformId: string) {
    this.displayName = getPlatformById(platformId)?.name ?? platformId;
  }

  getCapabilities(): FiveStageAcceptance {
    return {
      accessible: 'NOT_VERIFIED',
      readableOrders: 'NOT_VERIFIED',
      readableAfterSales: 'NOT_VERIFIED',
      computable168hRate: 'NOT_VERIFIED',
      sustainableSync: 'NOT_VERIFIED',
    };
  }

  async fetchOrders(_req: SyncWindowRequest): Promise<SyncFetchResult> {
    throw new Error(
      `平台 [${this.displayName}] 尚未完成公司授权与真实店铺五级验收，请先通过 CSV/XLSX 报表导入验证业务口径。`,
    );
  }

  async fetchRefunds(_req: SyncWindowRequest): Promise<SyncFetchResult> {
    throw new Error(
      `平台 [${this.displayName}] 尚未完成公司授权与真实店铺五级验收，请先通过 CSV/XLSX 报表导入验证业务口径。`,
    );
  }
}

export interface ConnectorStatusSummary {
  platformId: string;
  displayName: string;
  mode: PlatformConnector['mode'];
  isLiveReady: boolean;
}

export class ConnectorRegistry {
  private readonly connectors = new Map<string, PlatformConnector>();

  register(connector: PlatformConnector): void {
    this.connectors.set(connector.platformId, connector);
  }

  get(platformId: string): PlatformConnector {
    return this.connectors.get(platformId) ?? new UnconfiguredPlatformConnector(platformId);
  }

  describe(platformId: string): ConnectorStatusSummary {
    const connector = this.get(platformId);
    const caps = connector.getCapabilities();
    return {
      platformId: connector.platformId,
      displayName: connector.displayName,
      mode: connector.mode,
      isLiveReady: connector.mode !== 'LIVE_API_SKELETON' && caps.accessible === 'PASSED',
    };
  }

  listRegisteredIds(): string[] {
    return Array.from(this.connectors.keys());
  }
}

export function createDefaultConnectorRegistry(): ConnectorRegistry {
  const registry = new ConnectorRegistry();
  for (const entry of PLATFORM_CATALOG) {
    registry.register(new UnconfiguredPlatformConnector(entry.id));
  }
  return registry;
}
