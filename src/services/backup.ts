// 备份导入/导出核心逻辑(纯函数,spec §4 §6.1)
import { BACKUP_VERSION, type BackupFile } from "../types/backup";
import type { PersistedState } from "../store/fundStore";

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
