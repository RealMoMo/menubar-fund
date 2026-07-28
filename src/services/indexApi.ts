// 指数行情数据服务(spec §5):东方财富 push2 接口
// 职责:解析实时行情 JSON + K线字符串,拉取单个/批量指数

import type { IndexDetail, IndexKlinePoint } from "../types/fund";
import { FundNotFoundError } from "../types/fund";
import { fetchJson } from "./http";

/** 实时行情接口返回结构(push2.eastmoney.com/api/qt/stock/get) */
interface IndexQuoteResponse {
  rc: number;
  data: {
    f43: number; // 最新点位
    f44: number; // 最高
    f45: number; // 最低
    f46: number; // 今开
    f47: number; // 成交量
    f48: number; // 成交额
    f57: string; // 代码
    f58: string; // 名称
    f170: number; // 涨跌幅 %
  } | null;
}

/** K 线接口返回结构(push2his.eastmoney.com/api/qt/stock/kline/get) */
interface IndexKlineResponse {
  rc: number;
  data: {
    code: string;
    name: string;
    /** 每行: "日期,开,收,高,低,量,额" */
    klines: string[];
  } | null;
}

/**
 * 解析实时行情 JSON,提取关键字段
 * @throws {FundNotFoundError} data 为 null 或 rc!=0(secid 错误/无数据)
 */
export function parseIndexQuote(
  raw: unknown,
  secid: string
): Pick<IndexDetail, "name" | "price" | "changePct" | "open" | "high" | "low" | "turnover"> {
  const r = raw as IndexQuoteResponse;
  if (!r || r.rc !== 0 || !r.data) {
    throw new FundNotFoundError(secid);
  }
  const d = r.data;
  return {
    name: d.f58,
    price: d.f43,
    changePct: d.f170,
    open: d.f46,
    high: d.f44,
    low: d.f45,
    turnover: d.f48,
  };
}

/** "YYYY-MM-DD" → 当日零点时间戳(ms,本地时区) */
function dateToTs(dateStr: string): number {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(y, m - 1, d, 0, 0, 0, 0).getTime();
}

/**
 * 解析 K 线字符串数组为 IndexKlinePoint[]
 * equityReturn 由相邻收盘价推算: (今收 - 昨收) / 昨收 * 100。首根为 0。
 */
export function parseIndexKlines(klines: string[]): IndexKlinePoint[] {
  const points: IndexKlinePoint[] = [];
  let prevClose: number | null = null;
  for (const line of klines) {
    const parts = line.split(",");
    if (parts.length < 3) continue;
    const date = parts[0];
    const close = Number(parts[2]);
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
 * 解析 K 线接口完整响应,返回 point 数组。data 为 null 时返回 [](降级)
 */
export function parseIndexKlineResponse(raw: unknown): IndexKlinePoint[] {
  const r = raw as IndexKlineResponse;
  if (!r || r.rc !== 0 || !r.data?.klines) return [];
  return parseIndexKlines(r.data.klines);
}

// ============ 网络拉取 ============

const INDEX_QUOTE_URL = (secid: string) =>
  `https://push2.eastmoney.com/api/qt/stock/get?secid=${secid}&fields=f43,f44,f45,f46,f47,f48,f57,f58,f170&fltt=2`;

const INDEX_KLINE_URL = (secid: string, lmt: number) =>
  `https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=${secid}&klt=101&fqt=0&end=20500101&lmt=${lmt}&fields1=f1,f2,f3&fields2=f51,f52,f53,f54,f55,f56,f57`;

/** 预设指数清单(secid 全部实测通过 2026-07-28) */
export const PRESET_INDICES: ReadonlyArray<{
  secid: string;
  name: string;
  market: "A股" | "港股" | "美股";
}> = [
  { secid: "1.000001", name: "上证指数", market: "A股" },
  { secid: "0.399001", name: "深证成指", market: "A股" },
  { secid: "0.399006", name: "创业板指", market: "A股" },
  { secid: "1.000688", name: "科创50", market: "A股" },
  { secid: "1.000300", name: "沪深300", market: "A股" },
  { secid: "1.000016", name: "上证50", market: "A股" },
  { secid: "1.000905", name: "中证500", market: "A股" },
  { secid: "0.899050", name: "北证50", market: "A股" },
  { secid: "100.HSI", name: "恒生指数", market: "港股" },
  { secid: "124.HSTECH", name: "恒生科技", market: "港股" },
  { secid: "100.DJIA", name: "道琼斯", market: "美股" },
  { secid: "100.NDX", name: "纳斯达克", market: "美股" },
  { secid: "100.SPX", name: "标普500", market: "美股" },
];

/**
 * 拉单个指数:实时行情 + 近 N 根日K
 * K 线失败不整体失败(降级为 klines=[])
 */
export async function fetchIndexDetail(secid: string, klineLimit = 90): Promise<IndexDetail> {
  const quoteRaw = await fetchJson(INDEX_QUOTE_URL(secid), {
    referer: "https://quote.eastmoney.com/",
  });
  const q = parseIndexQuote(quoteRaw, secid);

  let klines: IndexKlinePoint[] = [];
  let tradeDate = Date.now();
  try {
    const klineRaw = await fetchJson(INDEX_KLINE_URL(secid, klineLimit), {
      referer: "https://quote.eastmoney.com/",
    });
    klines = parseIndexKlineResponse(klineRaw);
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
    turnover: q.turnover,
    quoteTime: Date.now(),
    tradeDate,
    klines,
  };
}

/**
 * 批量拉取指数(并发控制,单个失败不影响其它)
 */
export async function fetchIndexDetails(
  secids: string[],
  concurrency = 5
): Promise<Map<string, IndexDetail | Error>> {
  const result = new Map<string, IndexDetail | Error>();
  const queue = [...secids];

  async function worker() {
    while (queue.length > 0) {
      const secid = queue.shift();
      if (!secid) break;
      try {
        const detail = await fetchIndexDetail(secid);
        result.set(secid, detail);
      } catch (e) {
        result.set(secid, e instanceof Error ? e : new Error(String(e)));
      }
    }
  }

  const workers = Array.from(
    { length: Math.min(concurrency, secids.length) },
    () => worker()
  );
  await Promise.all(workers);
  return result;
}
