// 指数行情数据服务(spec §5):东方财富 push2 接口
// 职责:解析实时行情 JSON + K线字符串,拉取单个/批量指数

import type { IndexDetail, IndexKlinePoint } from "../types/fund";
import { FundNotFoundError } from "../types/fund";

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
