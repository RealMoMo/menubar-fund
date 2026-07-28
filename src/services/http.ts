// 共享 HTTP 工具:带超时 + 浏览器伪装头 + 错误映射
// fundApi 和 indexApi 共用(spec §5.1)

import { fetch } from "@tauri-apps/plugin-http";
import { NetworkError, FundNotFoundError } from "../types/fund";

const REQUEST_TIMEOUT = 10000;

export interface FetchOptions {
  method?: "GET" | "POST";
  body?: string;
  referer?: string;
}

/** 统一的带超时 fetch 包装,返回文本 */
export async function fetchText(url: string, opts: FetchOptions = {}): Promise<string> {
  try {
    const response = await fetch(url, {
      method: opts.method ?? "GET",
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        Referer: opts.referer ?? "https://fund.eastmoney.com/",
        ...(opts.body ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
      },
      body: opts.body,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT),
    });

    if (!response.ok) {
      throw new NetworkError(`接口返回状态码 ${response.status}`, response.status);
    }
    return await response.text();
  } catch (e) {
    if (e instanceof NetworkError) throw e;
    if (e instanceof FundNotFoundError) throw e;
    const msg = e instanceof Error ? e.message : String(e);
    if (msg.includes("abort") || msg.includes("timeout") || msg.includes("Timeout")) {
      throw new NetworkError("请求超时,请检查网络连接");
    }
    throw new NetworkError(`网络请求失败: ${msg}`);
  }
}

/** fetch JSON(响应是 JSON) */
export async function fetchJson<T>(url: string, opts: FetchOptions = {}): Promise<T> {
  const text = await fetchText(url, opts);
  try {
    return JSON.parse(text) as T;
  } catch (e) {
    throw new NetworkError(`JSON 解析失败: ${e instanceof Error ? e.message : e}`);
  }
}

/**
 * fetch 原始字节(用于非 UTF-8 响应,如腾讯 GBK 接口)
 * 返回 Uint8Array,调用方按需用 TextDecoder 解码
 */
export async function fetchBytes(url: string, opts: FetchOptions = {}): Promise<Uint8Array> {
  try {
    const response = await fetch(url, {
      method: opts.method ?? "GET",
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        Referer: opts.referer ?? "https://fund.eastmoney.com/",
        ...(opts.body ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
      },
      body: opts.body,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT),
    });

    if (!response.ok) {
      throw new NetworkError(`接口返回状态码 ${response.status}`, response.status);
    }
    const ab = await response.arrayBuffer();
    return new Uint8Array(ab);
  } catch (e) {
    if (e instanceof NetworkError) throw e;
    if (e instanceof FundNotFoundError) throw e;
    const msg = e instanceof Error ? e.message : String(e);
    if (msg.includes("abort") || msg.includes("timeout") || msg.includes("Timeout")) {
      throw new NetworkError("请求超时,请检查网络连接");
    }
    throw new NetworkError(`网络请求失败: ${msg}`);
  }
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
