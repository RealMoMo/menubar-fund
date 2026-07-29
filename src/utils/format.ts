// 格式化工具

/** 格式化净值,保留 4 位 */
export function formatNetValue(v: number): string {
  return v.toFixed(4);
}

/** 格式化涨跌幅,带正负号,保留 2 位 */
export function formatPercent(v: number): string {
  const sign = v > 0 ? "+" : "";
  return `${sign}${v.toFixed(2)}%`;
}

/** 涨跌方向:"up" | "down" | "flat" */
export function trend(v: number): "up" | "down" | "flat" {
  if (v > 0.001) return "up";
  if (v < -0.001) return "down";
  return "flat";
}

/** 时间戳 → 简短日期 MM-DD */
export function formatDate(ts: number): string {
  const d = new Date(ts);
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

/** 时间戳 → 时分 HH:MM */
export function formatTime(ts: number): string {
  const d = new Date(ts);
  const h = String(d.getHours()).padStart(2, "0");
  const m = String(d.getMinutes()).padStart(2, "0");
  return `${h}:${m}`;
}

/**
 * 时间戳对应的日期是否为"今天"(本地时区,只比 YYYY-MM-DD)
 * @param nowTs 当前时间戳(仅测试用,生产不传,默认 Date.now())
 */
function isToday(ts: number, nowTs?: number): boolean {
  const d = new Date(ts);
  const now = new Date(nowTs ?? Date.now());
  return (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  );
}

/**
 * 数据来源标签:标识当前显示的涨幅是"盘中估值"还是"收盘实际",以及实际是今还是昨。
 *
 * 规则:
 * - isEstimate=true(基金盘中估算)            → "估"
 * - isEstimate=false + 数据日期是今天         → "实·今"(今日收盘实际)
 * - isEstimate=false + 数据日期是昨天及更早   → "实·昨"(上一交易日实际)
 *
 * @param isEstimate 是否为盘中估值
 * @param dataDate   数据日期时间戳(基金 dwjzDate / 指数 tradeDate)
 * @param nowTs      当前时间戳(仅测试用,生产不传)
 */
export function dataLabel(isEstimate: boolean, dataDate: number, nowTs?: number): string {
  if (isEstimate) return "估";
  const now = nowTs ?? Date.now();
  return isToday(dataDate, now) ? "实·今" : "实·昨";
}

/** 格式化状态栏标题:净值 + 涨跌符号 */
export function formatTrayTitle(netValue: number, equityReturn: number): string {
  const arrow = equityReturn > 0.001 ? "↑" : equityReturn < -0.001 ? "↓" : "—";
  const pct = Math.abs(equityReturn).toFixed(2);
  return `${formatNetValue(netValue)} ${arrow}${pct}%`;
}

/** 格式化状态栏标题(估算值,带"估"标记) */
export function formatTrayTitleEstimate(netValue: number, equityReturn: number): string {
  const arrow = equityReturn > 0.001 ? "↑" : equityReturn < -0.001 ? "↓" : "—";
  const pct = Math.abs(equityReturn).toFixed(2);
  return `${formatNetValue(netValue)}${arrow}${pct}%`;
}

/** 缩短基金名称用于状态栏(状态栏宽度有限,中文太长会被截) */
export function shortenName(name: string, maxLen = 6): string {
  if (name.length <= maxLen) return name;
  // 去掉常见后缀再截断
  const cleaned = name
    .replace(/\(.*?\)|（.*?）/g, "") // 去括号
    .replace(/(混合|指数|债券|股票|联接|LOF|ETF|QDII|A|C|联接A|联接C)+$/g, "")
    .replace(/[A-Z]+$/g, "");
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen) : cleaned || name.slice(0, maxLen);
}

/**
 * 格式化带名称的状态栏标题:名称 + 数据标记 + 净值/点位 + 涨跌(轮播用)
 * 状态栏空间有限,标记用单字:估(盘中估值)/实(收盘实际)。今昨区分留给列表/详情页。
 */
export function formatTrayTitleNamed(
  name: string,
  netValue: number,
  equityReturn: number,
  isEstimate = false
): string {
  const short = shortenName(name);
  const arrow = equityReturn > 0.001 ? "↑" : equityReturn < -0.001 ? "↓" : "—";
  const pct = Math.abs(equityReturn).toFixed(2);
  const mark = isEstimate ? "估" : "实";
  return `${short} ${mark}${netValue.toFixed(3)}${arrow}${pct}%`;
}
