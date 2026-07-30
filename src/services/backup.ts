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
