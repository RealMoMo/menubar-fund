// 备份文件类型定义(spec §3)
import type { FundItem } from "./fund";
import type { Settings } from "./settings";
import type { EstimateSnapshot } from "../store/fundStore";

/** 备份文件当前格式版本 */
export const BACKUP_VERSION = 1;

/** 备份文件根结构 */
export interface BackupFile {
  /** 格式版本号,用于未来向前兼容迁移 */
  version: number;
  /** 导出时间戳 (ms) */
  exportedAt: number;
  /** 导出时的 app 版本号,仅供追溯 */
  appVersion: string;
  /** 自选基金/指数列表 */
  funds: FundItem[];
  /** 估值历史快照: code -> 快照数组 */
  estimateHistory: Record<string, EstimateSnapshot[]>;
  /** 全局设置 */
  settings: Settings;
}
