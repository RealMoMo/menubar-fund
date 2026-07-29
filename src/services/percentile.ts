// 价格分位信号纯函数(择时低/中/高位)
// 设计为无副作用纯函数,便于单测;空/边界输入返回 null,由 UI 决定显示
//
// 设计文档:docs/superpowers/specs/2026-07-29-price-percentile-design.md
// 关键:这是「相对历史位置」,非买卖建议。UI 必须标注免责说明。

import type { NetWorthPoint } from "../types/fund";

/** 走势图窗口类型(与 DetailPanel 的 Range 对齐) */
export type PercentileRange = "1m" | "3m" | "1y" | "all";

/** 三档分位 */
export type PercentileBand = "low" | "mid" | "high";

/** 阈值常量(< 30 低位,> 70 高位) */
export const LOW_THRESHOLD = 30;
export const HIGH_THRESHOLD = 70;

/**
 * min-max 百分位:当前值(序列末点 y)在 [min, max] 区间的相对位置 (%)
 * - 直接回答「当前价位离历史最高/最低有多近」,贴合用户「贵不贵」直觉
 * - 点数 < 2 → null(数据不足)
 * - max === min(区间无波动)→ null
 */
export function pricePercentile(points: NetWorthPoint[]): number | null {
  if (points.length < 2) return null;
  let min = points[0].y;
  let max = points[0].y;
  for (let i = 1; i < points.length; i++) {
    const y = points[i].y;
    if (y < min) min = y;
    if (y > max) max = y;
  }
  if (max === min) return null;
  const current = points[points.length - 1].y;
  return ((current - min) / (max - min)) * 100;
}

/**
 * 百分位 → 三档(低/中/高位)
 * - null → null
 * - < LOW_THRESHOLD → low(绿)
 * - [LOW_THRESHOLD, HIGH_THRESHOLD] → mid(灰)
 * - > HIGH_THRESHOLD → high(红)
 */
export function percentileBand(pct: number | null): PercentileBand | null {
  if (pct === null) return null;
  if (pct < LOW_THRESHOLD) return "low";
  if (pct > HIGH_THRESHOLD) return "high";
  return "mid";
}

/** 基准匹配结果 */
export interface Benchmark {
  secid: string;
  name: string;
  /** true = 未精确匹配,回退默认沪深300 */
  isDefault: boolean;
}

/**
 * 基准匹配规则表(按优先级)。
 * 名称和类型都参与匹配(任一命中即可)。
 * 不靠持仓推断(持仓仅区分沪深 A股,无法区分港股/美股)。
 * 匹配不上回退沪深300(isDefault:true)。
 */
const BENCHMARK_RULES: ReadonlyArray<{
  keywords: string[];
  secid: string;
  name: string;
}> = [
  // 注意顺序:更具体的放前面(恒生科技 优先于 恒生;纳斯达克 含「纳」不与别的冲突)
  { keywords: ["恒生科技"], secid: "hkHSTECH", name: "恒生科技" },
  { keywords: ["创业板"], secid: "sz399006", name: "创业板指" },
  { keywords: ["科创"], secid: "sh000688", name: "科创50" },
  { keywords: ["沪深300", "沪深 300"], secid: "sh000300", name: "沪深300" },
  { keywords: ["中证500", "中证 500"], secid: "sh000905", name: "中证500" },
  { keywords: ["上证50", "上证 50"], secid: "sh000016", name: "上证50" },
  { keywords: ["港股", "恒生", "恒指"], secid: "hkHSI", name: "恒生指数" },
  { keywords: ["纳斯达克", "纳指"], secid: "usNDX", name: "纳斯达克" },
  { keywords: ["标普", "标普500"], secid: "usINX", name: "标普500" },
  { keywords: ["道琼斯", "道指"], secid: "usDJI", name: "道琼斯" },
];

const DEFAULT_BENCHMARK: Benchmark = {
  secid: "sh000300",
  name: "沪深300",
  isDefault: true,
};

/**
 * 根据基金名称/类型匹配基准指数。
 * 名称和类型任一命中关键词即匹配;都不命中回退默认沪深300。
 */
export function resolveBenchmark(
  name: string,
  type?: string
): Benchmark {
  const haystack = `${name ?? ""} ${type ?? ""}`;
  for (const rule of BENCHMARK_RULES) {
    if (rule.keywords.some((kw) => haystack.includes(kw))) {
      return { secid: rule.secid, name: rule.name, isDefault: false };
    }
  }
  return DEFAULT_BENCHMARK;
}

/** 窗口 → K 线条数(约略交易日:1月22/3月66/1年250,这里取整数偏保守) */
export function windowToKlineLimit(range: PercentileRange): number {
  switch (range) {
    case "1m":
      return 30;
    case "3m":
      return 90;
    case "1y":
      return 260;
    case "all":
      return 0; // 0 = 不传 lmt,拉全量
  }
}
