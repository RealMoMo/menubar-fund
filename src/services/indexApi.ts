// 指数行情数据服务:腾讯接口(qt.gtimg.cn 实时 + web.ifzq.gtimg.cn K线)
//
// 为什么不用东方财富 push2/api/qt/stock/get:
//   该端点对非浏览器请求(Tauri Rust HTTP 客户端)做反爬,接受 TLS 后断连(HTTP 000)。
//   腾讯接口连测 3/3 稳定,支持 A股/港股/美股全市场。
//
// 腾讯 secid 约定(与东方财富不同):
//   A股:  sh000001(上证) / sz399001(深证) / bj899050(北证)
//   港股: hkHSI / hkHSTECH
//   美股: usDJI / usNDX / usINX(标普500)
//
// 腾讯实时返回格式(GBK 编码,v_<code>="..." 以 ~ 分隔):
//   [1]名称 [4]最新价 [5]昨收 [6]今开 [31]涨跌额 [32]涨跌幅% [33]最高 [34]最低 [30]时间

import type { IndexDetail, IndexKlinePoint } from "../types/fund";
import { FundNotFoundError } from "../types/fund";
import { fetchBytes, fetchJson, decodeBytes } from "./http";

/** 预设指数清单(腾讯代码,全部实测通过 2026-07-28) */
export const PRESET_INDICES: ReadonlyArray<{
  secid: string;
  name: string;
  market: "A股" | "港股" | "美股";
}> = [
  { secid: "sh000001", name: "上证指数", market: "A股" },
  { secid: "sz399001", name: "深证成指", market: "A股" },
  { secid: "sz399006", name: "创业板指", market: "A股" },
  { secid: "sh000688", name: "科创50", market: "A股" },
  { secid: "sh000300", name: "沪深300", market: "A股" },
  { secid: "sh000016", name: "上证50", market: "A股" },
  { secid: "sh000905", name: "中证500", market: "A股" },
  { secid: "bj899050", name: "北证50", market: "A股" },
  { secid: "hkHSI", name: "恒生指数", market: "港股" },
  { secid: "hkHSTECH", name: "恒生科技", market: "港股" },
  { secid: "usDJI", name: "道琼斯", market: "美股" },
  { secid: "usNDX", name: "纳斯达克", market: "美股" },
  { secid: "usINX", name: "标普500", market: "美股" },
];

/** "YYYY-MM-DD" → 当日零点时间戳(ms,本地时区) */
function dateToTs(dateStr: string): number {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(y, m - 1, d, 0, 0, 0, 0).getTime();
}

/** "YYYYMMDDHHmmss" 或 "YYYY/MM/DD HH:MM:SS" → 时间戳(ms) */
function tencentTimeToTs(t: string): number {
  if (!t) return Date.now();
  // 格式: 20260728153620 或 2026/07/28 15:21:53
  const digits = t.replace(/\D/g, "");
  if (digits.length === 14) {
    const y = +digits.slice(0, 4);
    const mo = +digits.slice(4, 6);
    const d = +digits.slice(6, 8);
    const h = +digits.slice(8, 10);
    const mi = +digits.slice(10, 12);
    return new Date(y, mo - 1, d, h, mi, 0, 0).getTime();
  }
  return Date.now();
}

/**
 * 解析腾讯实时行情文本(GBK 解码后的 UTF-8),提取单条指数
 * 文本格式: v_sh000001="1~上证指数~000001~3813.31~..."; 多条用 ; 分隔
 *
 * @param text GBK 已解码的文本
 * @param secid 腾讯代码如 "sh000001"
 * @throws {FundNotFoundError} 找不到该 secid 或字段缺失
 */
export function parseTencentQuote(
  text: string,
  secid: string
): Pick<IndexDetail, "name" | "price" | "changePct" | "open" | "high" | "low" | "quoteTime"> {
  // 提取 v_<secid>="..." 的引号内容
  const re = new RegExp(`v_${secid}="([^"]*)"`);
  const m = text.match(re);
  if (!m) {
    throw new FundNotFoundError(secid);
  }
  const fields = m[1].split("~");
  // 字段不足或最新价非数 → 视为无效
  // 字段索引(0-based): [1]名称 [3]最新价 [5]今开 [30]时间 [32]涨跌幅 [33]最高 [34]最低
  const price = Number(fields[3]);
  if (fields.length < 35 || Number.isNaN(price)) {
    throw new FundNotFoundError(secid);
  }
  return {
    name: fields[1],
    price,
    changePct: Number(fields[32]) || 0,
    open: Number(fields[5]) || 0,
    high: Number(fields[33]) || 0,
    low: Number(fields[34]) || 0,
    quoteTime: tencentTimeToTs(fields[30]),
  };
}

/**
 * 解析腾讯实时行情文本(多指数批量),返回 secid -> 解析结果
 * 找不到的 secid 不会出现在结果里(调用方据此判错)
 */
export function parseTencentQuotes(
  text: string,
  secids: string[]
): Map<string, ReturnType<typeof parseTencentQuote>> {
  const result = new Map<string, ReturnType<typeof parseTencentQuote>>();
  for (const secid of secids) {
    try {
      result.set(secid, parseTencentQuote(text, secid));
    } catch {
      // 单条失败跳过,批量整体不崩
    }
  }
  return result;
}

/**
 * 解析腾讯 K线 JSON,返回 IndexKlinePoint[]
 * 输入结构: {code:0, data:{<secid>:{day:[[日期,开,收,高,低,量], ...]}}}
 * equityReturn 由相邻收盘价推算,首根为 0
 */
export function parseTencentKlines(
  raw: unknown,
  secid: string
): IndexKlinePoint[] {
  const r = raw as {
    code: number;
    data?: Record<string, { day?: string[][] }>;
  };
  if (!r || r.code !== 0 || !r.data?.[secid]?.day) return [];
  const rows = r.data[secid].day;
  const points: IndexKlinePoint[] = [];
  let prevClose: number | null = null;
  for (const row of rows) {
    // [日期, 开, 收, 高, 低, 量]
    if (!Array.isArray(row) || row.length < 3) continue;
    const date = row[0];
    const close = Number(row[2]);
    if (!date || Number.isNaN(close)) continue;
    const equityReturn = prevClose !== null && prevClose > 0
      ? (close - prevClose) / prevClose * 100
      : 0;
    points.push({ x: dateToTs(date), y: close, equityReturn });
    prevClose = close;
  }
  return points;
}

/**
 * 由日K推算近一年涨跌幅:取"一年前(或稍早最近交易日)"收盘点位为基准,
 * (现价 - 基准) / 基准 * 100。K线不足一年时用最早可用点(近似)。
 * @param klines 日K(按时间升序)
 * @param currentPrice 现价(最新点位)
 * @param now 当前时间戳(测试可注入)
 */
export function calcReturn1y(
  klines: IndexKlinePoint[],
  currentPrice: number,
  now: number = Date.now()
): number | undefined {
  if (klines.length === 0 || currentPrice <= 0) return undefined;
  const oneYearAgo = now - 365 * 24 * 3600 * 1000;
  // klines 升序:找 <= 一年前 的最后一个点(一年前或稍早的最近交易日)
  let base: IndexKlinePoint | undefined;
  for (const k of klines) {
    if (k.x <= oneYearAgo) base = k;
    else break;
  }
  // 数据不足一年(无一年前的点)→ 不算,返回 undefined。
  // 避免用短期数据(或仅 1 根)算出误导性的"近1年"值(如 0%)
  if (!base || base.y <= 0) return undefined;
  return ((currentPrice - base.y) / base.y) * 100;
}

// ============ 网络拉取 ============

const TENCENT_QUOTE_URL = (codes: string[]) =>
  `https://qt.gtimg.cn/q=${codes.join(",")}`;

const TENCENT_KLINE_URL = (secid: string, lmt: number) =>
  `https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=${secid},day,,,${lmt},qfq`;

/**
 * 拉单个指数:实时行情 + 近 N 根日K
 * K 线失败不整体失败(降级为 klines=[])
 */
export async function fetchIndexDetail(secid: string, klineLimit = 320): Promise<IndexDetail> {
  // 实时行情:腾讯返回 GBK,用 fetchBytes 拿原始字节再解码
  const quoteBuf = await fetchBytes(TENCENT_QUOTE_URL([secid]));
  const quoteText = decodeBytes(quoteBuf, "gbk");
  const q = parseTencentQuote(quoteText, secid);

  let klines: IndexKlinePoint[] = [];
  let tradeDate = q.quoteTime;
  try {
    const klineRaw = await fetchJson(TENCENT_KLINE_URL(secid, klineLimit));
    klines = parseTencentKlines(klineRaw, secid);
    if (klines.length > 0) {
      tradeDate = klines[klines.length - 1].x;
    }
  } catch (e) {
    console.warn(`[fetchIndexDetail] ${secid} K线拉取失败(降级):`, e);
  }

  return {
    kind: "index",
    code: secid,
    name: q.name,
    price: q.price,
    changePct: q.changePct,
    open: q.open,
    high: q.high,
    low: q.low,
    quoteTime: q.quoteTime,
    tradeDate,
    return1y: calcReturn1y(klines, q.price),
    klines,
  };
}

/**
 * 批量拉取指数(并发控制,单个失败不影响其它)
 * 实时行情走批量接口(一次请求多个),K线仍逐个拉
 */
export async function fetchIndexDetails(
  secids: string[],
  concurrency = 5,
  klineLimit = 320
): Promise<Map<string, IndexDetail | Error>> {
  const result = new Map<string, IndexDetail | IndexDetail | Error>();
  if (secids.length === 0) return result;

  // 1) 一次性批量拉实时行情(GBK,拿字节解码)
  let quoteMap = new Map<string, ReturnType<typeof parseTencentQuote>>();
  try {
    const buf = await fetchBytes(TENCENT_QUOTE_URL(secids));
    const text = decodeBytes(buf, "gbk");
    quoteMap = parseTencentQuotes(text, secids);
  } catch (e) {
    // 实时整体失败:全部记错
    const err = e instanceof Error ? e : new Error(String(e));
    for (const secid of secids) result.set(secid, err);
    return result;
  }

  // 2) 逐个拉 K线(并发控制),与实时行情合并
  const queue = secids.filter((s) => quoteMap.has(s));
  async function worker() {
    while (queue.length > 0) {
      const secid = queue.shift();
      if (!secid) break;
      const q = quoteMap.get(secid)!;
      let klines: IndexKlinePoint[] = [];
      let tradeDate = q.quoteTime;
      try {
        const klineRaw = await fetchJson(TENCENT_KLINE_URL(secid, klineLimit));
        klines = parseTencentKlines(klineRaw, secid);
        if (klines.length > 0) tradeDate = klines[klines.length - 1].x;
      } catch (e) {
        console.warn(`[fetchIndexDetails] ${secid} K线失败(降级):`, e);
      }
      result.set(secid, {
        kind: "index",
        code: secid,
        name: q.name,
        price: q.price,
        changePct: q.changePct,
        open: q.open,
        high: q.high,
        low: q.low,
        quoteTime: q.quoteTime,
        tradeDate,
        return1y: calcReturn1y(klines, q.price),
        klines,
      });
    }
  }
  const workers = Array.from(
    { length: Math.min(concurrency, queue.length) },
    () => worker()
  );
  await Promise.all(workers);

  // 3) 实时行情没拿到的(批量接口里缺失)记错
  for (const secid of secids) {
    if (!result.has(secid)) {
      result.set(secid, new FundNotFoundError(secid));
    }
  }
  return result;
}
