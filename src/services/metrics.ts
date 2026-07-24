// 详情页走势指标纯函数(功能③/②)
// 设计为无副作用纯函数,便于单测;空/边界输入返回 null,由 UI 决定显示 "--"

import type { NetWorthPoint } from "../types/fund";
import type { EstimateSnapshot } from "../store/fundStore";

/**
 * 区间累计收益 (%):(末值 - 首值) / 首值 * 100。
 * - 点数 < 2 → null(无法计算)
 * - 首点净值 === 0 → null(避免除零)
 */
export function periodReturn(points: NetWorthPoint[]): number | null {
  if (points.length < 2) return null;
  const first = points[0];
  const last = points[points.length - 1];
  if (first.y === 0) return null;
  return (last.y - first.y) / first.y * 100;
}

/**
 * 最大回撤 (%):始终 <= 0。
 * 维护历史峰值 peak,对后续每个谷值算最大跌幅 (y-peak)/peak*100,取最小值。
 * - 点数 < 2 → null
 * - 注:peak 起始为 points[0].y;若中途出现正值使 peak=0(理论上净值不会为 0
 *   且后续才有意义),跳过除零点
 */
export function maxDrawdown(points: NetWorthPoint[]): number | null {
  if (points.length < 2) return null;
  let peak = points[0].y;
  let maxDd = 0; // 回撤始终 <= 0,初值 0 代表"无回撤"
  for (let i = 1; i < points.length; i++) {
    const y = points[i].y;
    if (y > peak) peak = y;
    if (peak !== 0) {
      const dd = (y - peak) / peak * 100;
      if (dd < maxDd) maxDd = dd;
    }
  }
  return maxDd;
}

/**
 * 区间极值 {max, min}(基于净值 y)。
 * - 空数组 → null
 */
export function rangeExtremes(
  points: NetWorthPoint[]
): { max: number; min: number } | null {
  if (points.length === 0) return null;
  let max = points[0].y;
  let min = points[0].y;
  for (let i = 1; i < points.length; i++) {
    const y = points[i].y;
    if (y > max) max = y;
    if (y < min) min = y;
  }
  return { max, min };
}

/**
 * 单条估算偏差:actualReturn - estGszl(正=低估,负=高估)。
 * actualReturn 缺失 → null。
 */
export function estimateDeviation(snap: EstimateSnapshot): number | null {
  if (snap.actualReturn == null) return null; // 兼容 undefined 与 null(防御性)
  return snap.actualReturn - snap.estGszl;
}

/**
 * 估算准确度统计(只统计同时有 estGszl 和有效 actualReturn 的快照)。
 * - 空 / 无有效快照 → null
 * - 返回 {count, meanAbsDev, maxAbsDev}(均基于 abs(estGszl - actualReturn))
 */
export function accuracyStats(
  history: EstimateSnapshot[]
): { count: number; meanAbsDev: number; maxAbsDev: number } | null {
  const valid = history.filter(
    (s) => s.actualReturn !== undefined && Number.isFinite(s.actualReturn)
  );
  if (valid.length === 0) return null;
  let sum = 0;
  let max = 0;
  for (const s of valid) {
    const dev = Math.abs(s.estGszl - (s.actualReturn as number));
    sum += dev;
    if (dev > max) max = dev;
  }
  return { count: valid.length, meanAbsDev: sum / valid.length, maxAbsDev: max };
}
