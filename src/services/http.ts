// 共享 HTTP 工具:带超时 + 浏览器伪装头 + 错误映射 + 自动重试
// fundApi 和 indexApi 共用(spec §5.1)
//
// 为什么需要重试:东方财富(push2/fundmobapi)在交易时段对高频请求做滑动窗口限流,
// 表现为间歇性 socket hang up / 连接重置。加自动重试(指数退避)可吸收绝大多数抖动,
// 避免单次抖动导致盘中估算(estimate)丢失、UI 误回退显示"实·昨"。

import { fetch } from "@tauri-apps/plugin-http";
import { NetworkError, FundNotFoundError } from "../types/fund";

const REQUEST_TIMEOUT = 10000;

export interface FetchOptions {
  method?: "GET" | "POST";
  body?: string;
  referer?: string;
}

/**
 * 重试配置(导出便于测试注入:测试里改小 baseDelayMs 避免真 sleep)
 * - maxRetries: 首次失败后的额外重试次数(总尝试 = maxRetries + 1)
 * - baseDelayMs: 首次重试前等待,之后指数翻倍,叠加 ±20% 抖动避免同步重试
 */
export const RETRY_CONFIG = {
  maxRetries: 2,
  baseDelayMs: 800,
};

const BROWSER_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

/** 判断错误是否值得重试(瞬态故障才重试,业务/永久错误立即抛) */
function isRetryable(err: unknown): boolean {
  // FundNotFound 是明确的业务结果(基金不存在),绝不重试
  if (err instanceof FundNotFoundError) return false;
  // 解析类错误(ParseError 等)不重试 —— 重试也还是解析失败
  if (err instanceof Error && err.constructor.name === "ParseError") return false;

  if (err instanceof NetworkError) {
    const status = err.statusCode;
    // 5xx 服务端错误 → 可重试;4xx 客户端错误 → 不重试(重试也不会变)
    if (status !== undefined) return status >= 500;
    // 无 status:纯网络层错误(连接重置/超时/断连)→ 可重试
    return true;
  }
  // 兜底:未知错误按可重试处理(如原生 fetch 抛出的 TypeError)
  return true;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * 带重试的执行器:对 requestOnce 的结果做指数退避重试。
 * - 仅对可重试错误(isRetryable)重试
 * - 退避: baseDelay × 2^attempt,叠加 ±20% 抖动
 */
async function withRetry<T>(fn: () => Promise<T>): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= RETRY_CONFIG.maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (attempt >= RETRY_CONFIG.maxRetries || !isRetryable(err)) break;
      const backoff = RETRY_CONFIG.baseDelayMs * Math.pow(2, attempt);
      const jitter = backoff * (0.8 + Math.random() * 0.4); // ±20%
      console.warn(
        `[http] 请求失败,${jitter.toFixed(0)}ms 后重试 (${attempt + 1}/${RETRY_CONFIG.maxRetries}):`,
        err instanceof Error ? err.message : err
      );
      await sleep(jitter);
    }
  }
  throw lastErr;
}

/**
 * 单次请求的底层执行(不含重试)。
 * 统一超时、伪装头、错误映射,供 fetchText/fetchBytes 复用。
 * 失败时抛 NetworkError(带 statusCode 便于重试判定)或 FundNotFoundError(404)。
 */
async function requestOnce(url: string, opts: FetchOptions = {}): Promise<Response> {
  try {
    const response = await fetch(url, {
      method: opts.method ?? "GET",
      headers: {
        "User-Agent": BROWSER_UA,
        Referer: opts.referer ?? "https://fund.eastmoney.com/",
        ...(opts.body ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
      },
      body: opts.body,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT),
    });

    if (response.status === 404) {
      throw new FundNotFoundError(url);
    }
    if (!response.ok) {
      throw new NetworkError(`接口返回状态码 ${response.status}`, response.status);
    }
    return response;
  } catch (e) {
    if (e instanceof NetworkError) throw e;
    if (e instanceof FundNotFoundError) throw e;
    const msg = e instanceof Error ? e.message : String(e);
    if (msg.includes("abort") || msg.includes("timeout") || msg.includes("Timeout")) {
      throw new NetworkError("请求超时,请检查网络连接");
    }
    // 原生网络错(socket hang up / ECONNRESET / fetch failed 等)统一包成 NetworkError,
    // 不带 statusCode → isRetryable 视为可重试
    throw new NetworkError(`网络请求失败: ${msg}`);
  }
}

/** 统一的带超时 fetch 包装,返回文本(自动重试) */
export async function fetchText(url: string, opts: FetchOptions = {}): Promise<string> {
  const response = await withRetry(() => requestOnce(url, opts));
  return await response.text();
}

/** fetch JSON(响应是 JSON,自动重试) */
export async function fetchJson<T>(url: string, opts: FetchOptions = {}): Promise<T> {
  const text = await fetchText(url, opts);
  try {
    return JSON.parse(text) as T;
  } catch (e) {
    throw new NetworkError(`JSON 解析失败: ${e instanceof Error ? e.message : e}`);
  }
}

/**
 * fetch 原始字节(用于非 UTF-8 响应,如腾讯 GBK 接口,自动重试)
 * 返回 Uint8Array,调用方按需用 TextDecoder 解码
 */
export async function fetchBytes(url: string, opts: FetchOptions = {}): Promise<Uint8Array> {
  const response = await withRetry(() => requestOnce(url, opts));
  const ab = await response.arrayBuffer();
  return new Uint8Array(ab);
}

/** 用指定编码解码字节(默认 gbk,腾讯接口用) */
export function decodeBytes(bytes: Uint8Array, encoding = "gbk"): string {
  try {
    return new TextDecoder(encoding).decode(bytes);
  } catch {
    // TextDecoder 不支持该编码时退回 UTF-8
    return new TextDecoder("utf-8").decode(bytes);
  }
}
