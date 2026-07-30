// 备份导入/导出核心逻辑(纯函数,spec §4 §6.1)
import { BACKUP_VERSION, type BackupFile } from "../types/backup";
import type { PersistedState, EstimateSnapshot } from "../store/fundStore";
import type { FundItem } from "../types/fund";
import type { Settings } from "../types/settings";
import { DEFAULT_SETTINGS } from "../types/settings";

/**
 * 把内存状态序列化为备份文件对象(spec §3)。
 * 不含 activeCode / holidayCache(运行时态或会自动刷新)。
 */
export function serializeBackup(state: PersistedState, appVersion: string): BackupFile {
  return {
    version: BACKUP_VERSION,
    exportedAt: Date.now(),
    appVersion,
    funds: state.funds,
    estimateHistory: state.estimateHistory,
    settings: state.settings,
  };
}

/** 备份解析错误 */
export class BackupParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BackupParseError";
  }
}

/**
 * 解析并校验备份文件文本(spec §5 第④步 / §8)。
 * 校验失败抛 BackupParseError;调用方应在写盘前捕获。
 */
export function parseBackup(text: string): BackupFile {
  let obj: unknown;
  try {
    obj = JSON.parse(text);
  } catch {
    throw new BackupParseError("文件不是合法的 JSON");
  }
  if (typeof obj !== "object" || obj === null || Array.isArray(obj)) {
    throw new BackupParseError("备份文件格式无效");
  }
  const o = obj as Record<string, unknown>;
  if (typeof o.version !== "number") {
    throw new BackupParseError("缺少版本号");
  }
  if (o.version !== BACKUP_VERSION) {
    throw new BackupParseError(`不支持的备份版本: ${o.version}(当前支持 ${BACKUP_VERSION})`);
  }
  if (!Array.isArray(o.funds)) {
    throw new BackupParseError("缺少自选列表(funds)");
  }
  // estimateHistory / settings 缺失时容错(用默认值),不抛错
  const estimateHistory =
    typeof o.estimateHistory === "object" && o.estimateHistory !== null
      ? (o.estimateHistory as Record<string, EstimateSnapshot[]>)
      : {};
  const settings =
    typeof o.settings === "object" && o.settings !== null
      ? { ...DEFAULT_SETTINGS, ...(o.settings as Partial<Settings>) }
      : { ...DEFAULT_SETTINGS };

  return {
    version: o.version,
    exportedAt: typeof o.exportedAt === "number" ? o.exportedAt : 0,
    appVersion: typeof o.appVersion === "string" ? o.appVersion : "",
    funds: o.funds as FundItem[],
    estimateHistory,
    settings: settings as Settings,
  };
}

const MAX_HISTORY_DAYS = 60;

/** 快照是否含收盘实际值(更完整) */
function hasActual(s: EstimateSnapshot): boolean {
  return s.actualReturn !== undefined || s.actualDwjz !== undefined;
}

/**
 * 智能合并本地状态与备份(spec §4)。
 * - funds: 本地优先,备份仅补新增
 * - estimateHistory: 并集 + 同日期保留更完整的快照(有实际值 > 纯估算;都无留本地)
 * - settings: 备份覆盖
 */
export function mergeStates(local: PersistedState, remote: BackupFile): PersistedState {
  // --- 自选列表:本地优先,追加本地没有的 ---
  const localCodes = new Set(local.funds.map((f) => f.code));
  const newFunds = remote.funds.filter((f) => !localCodes.has(f.code));
  const funds = [...local.funds, ...newFunds];

  // --- 估值历史:并集 + 完整度取舍 ---
  const estimateHistory: Record<string, EstimateSnapshot[]> = {};
  const codes = new Set([
    ...Object.keys(local.estimateHistory ?? {}),
    ...Object.keys(remote.estimateHistory ?? {}),
  ]);
  for (const code of codes) {
    const localList = local.estimateHistory?.[code] ?? [];
    const remoteList = remote.estimateHistory?.[code] ?? [];
    const byDate = new Map<string, EstimateSnapshot>();
    // 先放本地
    for (const s of localList) byDate.set(s.date, s);
    // 再用备份覆盖/补入:同日期比完整度
    for (const s of remoteList) {
      const existing = byDate.get(s.date);
      if (!existing) {
        byDate.set(s.date, s);
      } else {
        // 备份更完整 → 取备份;否则保留本地(含两边都纯估算)
        const backupMoreComplete = hasActual(s) && !hasActual(existing);
        if (backupMoreComplete) byDate.set(s.date, s);
      }
    }
    // 按日期升序 + 保留最近 60 天
    const merged = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
    estimateHistory[code] = merged.slice(-MAX_HISTORY_DAYS);
  }

  // --- settings:备份覆盖 ---
  const settings = { ...remote.settings };

  return {
    funds,
    activeCode: funds.length > 0 ? funds[0].code : null,
    settings,
    estimateHistory,
    holidayCache: local.holidayCache, // 不迁移,保留本地
  };
}
