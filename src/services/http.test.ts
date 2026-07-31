// HTTP 工具层单元测试:重点验证自动重试逻辑(吸收东方财富间歇性限流)
// 通过 vi.mock 替换 @tauri-apps/plugin-http 的 fetch,精确控制每次请求的结果

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { fetchText, fetchJson, fetchBytes, RETRY_CONFIG } from "./http";
import { NetworkError, FundNotFoundError } from "../types/fund";

// mock 底层 fetch —— http.ts 内所有网络请求都走这里,测试可精确编排每次返回
const mockFetch = vi.fn();
vi.mock("@tauri-apps/plugin-http", () => ({ fetch: (...a: unknown[]) => mockFetch(...a) }));

/** 构造一个成功 Response 的桩(只需 text/status/arrayBuffer) */
function okResponse(text: string): Response {
  return {
    ok: true,
    status: 200,
    text: async () => text,
    arrayBuffer: async () => new TextEncoder().encode(text).buffer,
  } as unknown as Response;
}

function statusResponse(status: number, text = ""): Response {
  return {
    ok: status < 400,
    status,
    text: async () => text,
    arrayBuffer: async () => new TextEncoder().encode(text).buffer,
  } as unknown as Response;
}

describe("HTTP 自动重试", () => {
  beforeEach(() => {
    mockFetch.mockReset();
    // 测试里把退避压到极小,避免真 sleep 拖慢用例
    RETRY_CONFIG.baseDelayMs = 1;
    RETRY_CONFIG.maxRetries = 2;
  });
  afterEach(() => {
    vi.useRealTimers();
    // 还原默认配置,避免影响其它测试文件
    RETRY_CONFIG.baseDelayMs = 800;
    RETRY_CONFIG.maxRetries = 2;
  });

  it("首次即成功 → 只调用 1 次,不重试", async () => {
    mockFetch.mockResolvedValue(okResponse("hello"));
    const r = await fetchText("https://x/y");
    expect(r).toBe("hello");
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("首次 socket hang up、第二次成功 → 重试 1 次后成功(共 2 次)", async () => {
    mockFetch
      .mockRejectedValueOnce(new Error("socket hang up"))
      .mockResolvedValueOnce(okResponse("ok"));
    const r = await fetchText("https://x/y");
    expect(r).toBe("ok");
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it("连接重置(ECONNRESET)→ 可重试", async () => {
    mockFetch
      .mockRejectedValueOnce(new Error("read ECONNRESET"))
      .mockResolvedValueOnce(okResponse("ok"));
    await expect(fetchText("https://x/y")).resolves.toBe("ok");
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it("超时 → 可重试", async () => {
    mockFetch
      .mockRejectedValueOnce(new Error("This operation was aborted due to timeout"))
      .mockResolvedValueOnce(okResponse("ok"));
    await expect(fetchText("https://x/y")).resolves.toBe("ok");
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it("连续全部失败 → 重试到上限后抛 NetworkError(共 3 次)", async () => {
    mockFetch.mockRejectedValue(new Error("socket hang up"));
    await expect(fetchText("https://x/y")).rejects.toThrow(NetworkError);
    expect(mockFetch).toHaveBeenCalledTimes(3); // 首次 + 2 次重试
  });

  it("500 服务端错误 → 可重试", async () => {
    mockFetch
      .mockResolvedValueOnce(statusResponse(500))
      .mockResolvedValueOnce(okResponse("ok"));
    await expect(fetchText("https://x/y")).resolves.toBe("ok");
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it("404 → 立即抛 FundNotFoundError,绝不重试(共 1 次)", async () => {
    mockFetch.mockResolvedValue(statusResponse(404));
    await expect(fetchText("https://x/y")).rejects.toThrow(FundNotFoundError);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("400 客户端错误 → 立即抛 NetworkError,不重试(共 1 次)", async () => {
    mockFetch.mockResolvedValue(statusResponse(400));
    await expect(fetchText("https://x/y")).rejects.toThrow(NetworkError);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("JSON 解析失败 → 不重试(fetch 只调 1 次)", async () => {
    // fetchJson 的 JSON.parse 失败属于业务/数据错误,不该靠重试解决
    mockFetch.mockResolvedValue(okResponse("{这不是json"));
    await expect(fetchJson("https://x/y")).rejects.toThrow(NetworkError);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("fetchJson 第二次成功 → 返回解析后的对象", async () => {
    mockFetch
      .mockRejectedValueOnce(new Error("fetch failed"))
      .mockResolvedValueOnce(okResponse('{"a":1}'));
    await expect(fetchJson<{ a: number }>("https://x/y")).resolves.toEqual({ a: 1 });
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it("fetchBytes 同样享受重试", async () => {
    mockFetch
      .mockRejectedValueOnce(new Error("socket hang up"))
      .mockResolvedValueOnce(okResponse("abc"));
    const buf = await fetchBytes("https://x/y");
    expect(buf).toBeInstanceOf(Uint8Array);
    expect(new TextDecoder().decode(buf)).toBe("abc");
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });
});
