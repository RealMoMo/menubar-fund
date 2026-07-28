# 指数行情支持 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在 menubar-fund 中支持 A 股 / 港股 / 美股指数（13 个预设），与基金混合展示、共享刷新/告警/排序。

**Architecture:** 方案 A 统一类型——`FundItem` 加 `kind` 字段，`FundDetail` 扩展为可辨识联合（`FundDetail | IndexDetail`），一套 store / 刷新循环 / UI 按 `kind` 分支。数据源复用东方财富 `push2` 接口（已验证全部 secid 可用）。

**Tech Stack:** TypeScript, React 19, Zustand, Tauri 2, Vitest, echarts。

**Spec:** `docs/superpowers/specs/2026-07-28-index-support-design.md`

---

## File Structure

**Create:**
- `src/services/http.ts` — 共享 HTTP 工具（从 fundApi.ts 抽出 fetchText/fetchJson）
- `src/services/indexApi.ts` — 指数数据服务（解析 + 拉取 + PRESET_INDICES）
- `src/services/indexApi.test.ts` — 指数服务测试
- `src/services/__fixtures__/index_quote_000001.json` — 实时行情样本
- `src/services/__fixtures__/index_kline_000001.json` — K 线样本

**Modify:**
- `src/types/fund.ts` — 加 AssetKind/IndexKlinePoint/IndexDetail，FundDetail 加 kind，FundItem 加 kind?
- `src/services/parse.ts` — parsePingzhongdata 返回值加 kind:"fund"
- `src/services/fundApi.ts` — 改用 http.ts
- `src/store/fundStore.ts` — details/setDetails 放宽，hydrate 迁移 kind，addIndices action
- `src/services/alerts.ts` — 涨跌幅取值按 kind 分支
- `src/services/sortFunds.ts` — sortValue 对 index 用 changePct
- `src/App.tsx` — refreshAll 合并 fund+index，tray title 分支
- `src/components/AddFund.tsx` — 指数预设 chip 区
- `src/components/FundRow.tsx` — 指数分支渲染
- `src/components/DetailPanel.tsx` — 指数详情分支
- `src/index.css` — chip 样式
- 测试: `parse.test.ts`、`sortFunds.test.ts`、`alerts.e2e.test.ts`（补 kind 字段）

---

## Task 1: 类型层 — 加 AssetKind / IndexDetail / IndexKlinePoint

**Files:**
- Modify: `src/types/fund.ts`

这是所有后续任务的基础。先加类型，不动逻辑。

- [ ] **Step 1: 修改 `src/types/fund.ts`**

在文件顶部（`NetWorthPoint` interface 之前）加 `AssetKind`：

```typescript
/** 资产类型 */
export type AssetKind = "fund" | "index";
```

给 `FundItem` 加 `kind` 字段（在 `addedAt` 之后、`alertUp` 之前）：

```typescript
export interface FundItem {
  code: string;
  name: string;
  addedAt: number;
  /** 资产类型,缺省="fund"(老数据兼容)。指数时 code 存 secid 如 "1.000001" */
  kind?: AssetKind;
  alertUp?: number | null;
  alertDown?: number | null;
  alertOverride?: boolean;
}
```

在 `FundDetail` interface 的字段列表**第一行**（`code` 之前）加 `kind`：

```typescript
export interface FundDetail {
  /** 资产类型标识,永远为 "fund" */
  kind: "fund";
  code: string;
  name: string;
  // ... 其余字段不变
```

在 `FundDetail` 之后、错误类之前，加 `IndexKlinePoint` 和 `IndexDetail`：

```typescript
/** 指数 K 线的一根(结构与 NetWorthPoint 兼容,走势图可复用) */
export interface IndexKlinePoint {
  /** 时间戳 (ms,UTC+8 当地零点) */
  x: number;
  /** 收盘点位 */
  y: number;
  /** 当日涨跌幅 (%) —— 由相邻收盘价推算,首根为 0 */
  equityReturn: number;
}

/** 指数详情(push2 接口解析) */
export interface IndexDetail {
  /** 资产类型标识,永远为 "index" */
  kind: "index";
  /** secid,如 "1.000001" */
  code: string;
  name: string;
  /** 最新点位 */
  price: number;
  /** 涨跌幅 (%) */
  changePct: number;
  /** 今开 */
  open: number;
  /** 最高 */
  high: number;
  /** 最低 */
  low: number;
  /** 成交额(元) */
  turnover?: number;
  /** 行情时间戳(ms)。实时接口无显式时间,用 Date.now() 兜底 */
  quoteTime: number;
  /** 最新交易日(由 K 线最后一根日期确定,ms) */
  tradeDate: number;
  /** 历史日K(供详情页走势图),降级时可能为空数组 */
  klines: IndexKlinePoint[];
}
```

- [ ] **Step 2: 验证类型编译通过**

Run: `npx tsc -b --noEmit 2>&1 | head -30`
Expected: 报错集中在"构造 FundDetail 缺 kind"的测试文件（parse.test.ts / sortFunds.test.ts / alerts.e2e.test.ts），这是预期的——Task 5/7/8 会修。**只要不是 types/fund.ts 本身的语法/类型错误即可。** 如果 types/fund.ts 无错，继续。

- [ ] **Step 3: Commit**

```bash
git add src/types/fund.ts
git commit -m "feat(types): 加 AssetKind/IndexDetail/IndexKlinePoint,FundDetail 加 kind"
```

---

## Task 2: 抽取共享 HTTP 工具到 services/http.ts

**Files:**
- Create: `src/services/http.ts`
- Modify: `src/services/fundApi.ts`

把 `fundApi.ts` 里私有的 `fetchText`/`fetchJson`/`FetchOptions` 抽到共享模块，供 indexApi 复用。纯重构，行为不变。

- [ ] **Step 1: 创建 `src/services/http.ts`**

```typescript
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
```

- [ ] **Step 2: 修改 `src/services/fundApi.ts`，删除内部的 fetchText/fetchJson/FetchOptions，改 import**

删除 `fundApi.ts:5-68`（`import { fetch }` 那行、`REQUEST_TIMEOUT`、`FetchOptions`、`fetchText`、`fetchJson` 整段）。

在文件顶部 import 区（`fundApi.ts:5` 附近）改为：

```typescript
import type {
  FundCandidate,
  FundDetail,
  FundEstimate,
  HoldingStock,
  StockQuote,
} from "../types/fund";
import { NetworkError, FundNotFoundError } from "../types/fund";
import { parsePingzhongdata, parseFundSearch } from "./parse";
import { fetchText, fetchJson } from "./http";
```

注意：`NetworkError` 仍要 import（`fetchHoldings` 里用到 `new NetworkError(...)`）。`FundNotFoundError` 仍要 import（`fetchFundDetail` 不直接用，但保留以防其它引用——检查：实际只在 parse.ts 用。但 fundApi.ts 当前 import 了它，grep 确认 fundApi.ts 内部是否用到）。

**检查 fundApi.ts 是否还用到 FundNotFoundError：** 在 fundApi.ts 里 grep `FundNotFoundError`，若无引用则从 import 删除；若有则保留。

- [ ] **Step 3: 验证编译 + 测试**

Run: `npx tsc -b --noEmit 2>&1 | grep -v "kind" | head -20`
Expected: fundApi.ts / http.ts 无新增类型错误（kind 相关报错忽略，后续 task 修）。

Run: `npm test -- --run src/services/parse.test.ts 2>&1 | tail -15`
Expected: parse 测试通过（parse.ts 还没改，仍能跑）。

- [ ] **Step 4: Commit**

```bash
git add src/services/http.ts src/services/fundApi.ts
git commit -m "refactor: 抽取共享 HTTP 工具到 services/http.ts"
```

---

## Task 3: 指数解析纯函数 + fixtures（TDD 核心）

**Files:**
- Create: `src/services/__fixtures__/index_quote_000001.json`
- Create: `src/services/__fixtures__/index_kline_000001.json`
- Create: `src/services/indexApi.ts`（先只放纯解析函数）
- Create: `src/services/indexApi.test.ts`

纯函数优先，先测解析逻辑。

- [ ] **Step 1: 创建实时行情 fixture `src/services/__fixtures__/index_quote_000001.json`**

（基于 2026-07-28 真实 curl 返回，数值已固化）

```json
{"rc":0,"rt":4,"svr":183124535,"lt":1,"full":1,"dlmkts":"","dsc":"0","data":{"f43":3840.7,"f44":3841.72,"f45":3821.08,"f46":3823.13,"f47":98523200,"f48":193587441239.1,"f57":"000001","f58":"上证指数","f170":-0.45}}
```

- [ ] **Step 2: 创建 K 线 fixture `src/services/__fixtures__/index_kline_000001.json`**

```json
{"rc":0,"rt":17,"svr":175643172,"lt":1,"full":0,"dlmkts":"","dsc":"0","data":{"code":"000001","market":1,"name":"上证指数","klines":["2026-07-22,3839.67,3867.03,3884.44,3839.67,614255215,1258148128160.00","2026-07-23,3868.09,3876.78,3878.83,3851.71,562122601,1025875517700.10","2026-07-24,3853.63,3814.20,3861.04,3808.64,508203905,915366398292.60","2026-07-27,3808.90,3858.25,3858.31,3793.45,504879454,1031312143065.20","2026-07-28,3823.13,3840.70,3841.72,3821.08,99219764,194965387633.80"]}}
```

- [ ] **Step 3: 创建 `src/services/indexApi.ts`（先放解析函数 + 类型）**

```typescript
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
```

- [ ] **Step 4: 创建测试 `src/services/indexApi.test.ts`**

```typescript
import { describe, it, expect } from "vitest";
import { parseIndexQuote, parseIndexKlines, parseIndexKlineResponse } from "./indexApi";
import { FundNotFoundError } from "../types/fund";
import quoteRaw from "./__fixtures__/index_quote_000001.json";
import klineRaw from "./__fixtures__/index_kline_000001.json";

describe("parseIndexQuote", () => {
  it("正常解析所有字段", () => {
    const q = parseIndexQuote(quoteRaw, "1.000001");
    expect(q.name).toBe("上证指数");
    expect(q.price).toBe(3840.7);
    expect(q.changePct).toBe(-0.45);
    expect(q.open).toBe(3823.13);
    expect(q.high).toBe(3841.72);
    expect(q.low).toBe(3821.08);
    expect(q.turnover).toBeCloseTo(193587441239.1);
  });

  it("data 为 null 抛 FundNotFoundError", () => {
    expect(() => parseIndexQuote({ rc: 100, data: null }, "9.BAD")).toThrow(FundNotFoundError);
  });

  it("rc!=0 抛 FundNotFoundError", () => {
    expect(() =>
      parseIndexQuote({ rc: 100, data: { f43: 1, f44: 1, f45: 1, f46: 1, f47: 0, f48: 0, f57: "X", f58: "X", f170: 0 } }, "9.BAD")
    ).toThrow(FundNotFoundError);
  });
});

describe("parseIndexKlines", () => {
  const klines = [
    "2026-07-22,3839.67,3867.03,3884.44,3839.67,614255215,1258148128160.00",
    "2026-07-23,3868.09,3876.78,3878.83,3851.71,562122601,1025875517700.10",
    "2026-07-24,3853.63,3814.20,3861.04,3808.64,508203905,915366398292.60",
  ];

  it("解析 3 根,首根 equityReturn=0", () => {
    const pts = parseIndexKlines(klines);
    expect(pts).toHaveLength(3);
    expect(pts[0].y).toBe(3867.03);
    expect(pts[0].equityReturn).toBe(0);
  });

  it("第二根 equityReturn = (3876.78-3867.03)/3867.03*100", () => {
    const pts = parseIndexKlines(klines);
    const expected = (3876.78 - 3867.03) / 3867.03 * 100;
    expect(pts[1].equityReturn).toBeCloseTo(expected, 5);
    expect(pts[1].equityReturn).toBeGreaterThan(0);
  });

  it("第三根下跌 equityReturn 为负", () => {
    const pts = parseIndexKlines(klines);
    expect(pts[2].equityReturn).toBeLessThan(0);
  });

  it("x 为当日零点时间戳", () => {
    const pts = parseIndexKlines(["2026-07-28,100,100,100,100,0,0"]);
    const d = new Date(pts[0].x);
    expect(d.getFullYear()).toBe(2026);
    expect(d.getMonth()).toBe(6); // 7月
    expect(d.getDate()).toBe(28);
    expect(d.getHours()).toBe(0);
  });

  it("空数组返回空数组", () => {
    expect(parseIndexKlines([])).toEqual([]);
  });

  it("格式异常的行被跳过", () => {
    expect(parseIndexKlines(["bad", "2026-07-28,100,100"])).toHaveLength(1);
  });
});

describe("parseIndexKlineResponse", () => {
  it("正常响应解析为 points", () => {
    const pts = parseIndexKlineResponse(klineRaw);
    expect(pts).toHaveLength(5);
    expect(pts[4].y).toBe(3840.70);
  });

  it("data 为 null 返回空数组(降级,不抛)", () => {
    expect(parseIndexKlineResponse({ rc: 100, data: null })).toEqual([]);
  });

  it("rc!=0 返回空数组", () => {
    expect(parseIndexKlineResponse({ rc: 100, data: { klines: ["x"] } })).toEqual([]);
  });
});
```

- [ ] **Step 5: 运行测试，验证通过**

Run: `npm test -- --run src/services/indexApi.test.ts 2>&1 | tail -20`
Expected: 全部 PASS（约 12 个测试用例）。

- [ ] **Step 6: Commit**

```bash
git add src/services/indexApi.ts src/services/indexApi.test.ts src/services/__fixtures__/index_quote_000001.json src/services/__fixtures__/index_kline_000001.json
git commit -m "feat(indexApi): 指数行情/K线解析纯函数 + fixtures + 测试"
```

---

## Task 4: 指数拉取服务（fetchIndexDetail + fetchIndexDetails + PRESET_INDICES）

**Files:**
- Modify: `src/services/indexApi.ts`

在 Task 3 基础上加网络拉取和预设清单。

- [ ] **Step 1: 在 `src/services/indexApi.ts` 顶部 import 区加 fetchJson，文件末尾加新代码**

修改顶部 import（`fundApi.ts` 用同一套 http）：

```typescript
import type { IndexDetail, IndexKlinePoint } from "../types/fund";
import { FundNotFoundError } from "../types/fund";
import { fetchJson } from "./http";
```

在文件末尾追加：

```typescript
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

  const workers = Array.from({ length: Math.min(concurrency, secids.length) }, () => worker());
  await Promise.all(workers);
  return result;
}
```

- [ ] **Step 2: 验证编译**

Run: `npx tsc -b --noEmit 2>&1 | grep indexApi | head -10`
Expected: 无 indexApi 相关错误。

- [ ] **Step 3: Commit**

```bash
git add src/services/indexApi.ts
git commit -m "feat(indexApi): fetchIndexDetail/fetchIndexDetails + 13预设指数清单"
```

---

## Task 5: parse.ts 加 kind + 修现有测试

**Files:**
- Modify: `src/services/parse.ts:148-166`
- Modify: `src/services/parse.test.ts`

`parsePingzhongdata` 返回值加 `kind: "fund"`，并修复因此失败的测试。

- [ ] **Step 1: 修改 `src/services/parse.ts` 的 return 对象**

在 `parsePingzhongdata` 的 return 语句（`parse.ts:148-165`）加 `kind: "fund"` 作为第一个字段：

```typescript
  return {
    kind: "fund",
    code,
    name,
    isHB,
    // ... 其余不变
```

- [ ] **Step 2: 在 `src/services/parse.test.ts` 的第一个测试加 kind 断言**

在 `parse.test.ts:18-29` 的 `"正常解析所有字段"` 测试末尾（`expect(detail.syl6y).toBe(21.02)` 之后）加：

```typescript
    expect(detail.kind).toBe("fund");
```

- [ ] **Step 3: 修 `src/services/sortFunds.test.ts` 的 mkDetail helper**

在 `sortFunds.test.ts:11-29` 的 `mkDetail` 函数返回对象加 `kind: "fund"`：

```typescript
function mkDetail(
  code: string,
  over: Partial<FundDetail> = {}
): [string, FundDetail] {
  return [
    code,
    {
      kind: "fund",
      code,
      name: code,
      isHB: false,
      dwjz: 1,
      dwjzDate: 0,
      equityReturn: 0,
      netWorthTrend: [],
      managers: [],
      holdings: [],
      ...over,
    },
  ];
}
```

- [ ] **Step 4: 修 `src/services/alerts.e2e.test.ts` 的 mkDetail helper**

在 `alerts.e2e.test.ts:36-49` 的 `mkDetail` 函数返回对象加 `kind: "fund"`：

```typescript
function mkDetail(code: string, name: string, estGszl: number): FundDetail {
  return {
    kind: "fund",
    code,
    name,
    isHB: false,
    dwjz: 1.5,
    dwjzDate: Date.now(),
    equityReturn: 0,
    netWorthTrend: [],
    managers: [],
    holdings: [],
    estimate: { estGsz: 1.5, estGszl, estGztime: Date.now() },
  };
}
```

- [ ] **Step 5: 运行全量测试，确认 kind 相关错误清零**

Run: `npm test -- --run 2>&1 | tail -25`
Expected: 全部测试 PASS（indexApi + parse + sortFunds + alerts.e2e + metrics + loop）。若有其它测试因缺 kind 报错，按同样方式补 `kind: "fund"`。

- [ ] **Step 6: Commit**

```bash
git add src/services/parse.ts src/services/parse.test.ts src/services/sortFunds.test.ts src/services/alerts.e2e.test.ts
git commit -m "feat(parse): parsePingzhongdata 返回 kind:fund,修测试 helper"
```

---

## Task 6: Store 放宽 — details/setDetails 类型 + hydrate 迁移 + addIndices

**Files:**
- Modify: `src/store/fundStore.ts`

- [ ] **Step 1: 修改 import**

`fundStore.ts:6` 改为：

```typescript
import type { FundDetail, FundItem, IndexDetail } from "../types/fund";
```

- [ ] **Step 2: 放宽 `details` 字段类型**

`fundStore.ts:49`（`details: Map<string, FundDetail>;`）改为：

```typescript
  /** 各资产最新详情缓存(code -> FundDetail | IndexDetail) */
  details: Map<string, FundDetail | IndexDetail>;
```

- [ ] **Step 3: 放宽 `setDetails` 签名和实现**

`fundStore.ts:70`（`setDetails` 声明）改为：

```typescript
  setDetails: (map: Map<string, FundDetail | IndexDetail | Error>) => void;
```

`fundStore.ts:147-163`（`setDetails` 实现）里 `new Map<string, FundDetail>()` 改为：

```typescript
  setDetails: (map) =>
    set(() => {
      const details = new Map<string, FundDetail | IndexDetail>();
      const errors = new Map<string, string>();
      for (const [code, val] of map) {
        if (val instanceof Error) {
          errors.set(code, val.message);
        } else {
          details.set(code, val);
        }
      }
      return {
        details,
        errors,
        lastRefreshAt: Date.now(),
      };
    }),
```

- [ ] **Step 4: 加 `addIndices` action**

在 interface（`fundStore.ts:67` 附近的动作声明区，`addFund` 之后）加：

```typescript
  addFund: (item: FundItem) => void;
  /** 批量添加预设指数(去重,kind="index") */
  addIndices: (items: Array<{ secid: string; name: string }>) => void;
```

在实现区（`fundStore.ts:121-129` 的 `addFund` 之后）加：

```typescript
  addIndices: (items) =>
    set((s) => {
      const existing = new Set(s.funds.map((f) => f.code));
      const toAdd = items.filter((it) => !existing.has(it.secid));
      if (toAdd.length === 0) return s;
      const funds = [
        ...s.funds,
        ...toAdd.map((it) => ({
          code: it.secid,
          name: it.name,
          addedAt: Date.now(),
          kind: "index" as const,
        })),
      ];
      const activeCode = s.activeCode ?? funds[0].code;
      return { funds, activeCode };
    }),
```

- [ ] **Step 5: hydrate 迁移 kind**

`fundStore.ts:277`（`funds: state.funds ?? [],`）改为：

```typescript
      // 老数据缺 kind 视为 fund(spec §4.2 兼容)
      funds: (state.funds ?? []).map((f) => ({ ...f, kind: f.kind ?? "fund" })),
```

- [ ] **Step 6: 验证编译**

Run: `npx tsc -b --noEmit 2>&1 | grep fundStore | head -10`
Expected: 无 fundStore 相关错误（App.tsx 可能仍报错，因为 refresh 还传旧类型，Task 9 修）。

- [ ] **Step 7: Commit**

```bash
git add src/store/fundStore.ts
git commit -m "feat(store): details/setDetails 放宽联合类型,hydrate 迁移 kind,加 addIndices"
```

---

## Task 7: alerts.ts — 涨跌幅取值按 kind 分支

**Files:**
- Modify: `src/services/alerts.ts:133-145`

**关键问题:** 当前 `checkAlerts` 取 `val.estimate?.estGszl`（`alerts.ts:141`），IndexDetail 没有 estimate，指数会被永远跳过。必须分支。

- [ ] **Step 1: 修改 `src/services/alerts.ts` 的取值逻辑**

修改 import（`alerts.ts:4`）：

```typescript
import type { FundDetail, FundItem, IndexDetail } from "../types/fund";
```

在 `checkAlerts` 函数内，替换 `alerts.ts:139-145`（从 `// 取估算涨幅` 到 `continue; }`）为：

```typescript
    // 取涨跌幅:基金用盘中估算 estGszl(非交易时段无 estimate 则跳过),
    // 指数用实时 changePct(7x24 有值)
    let pct = overrides?.get(fund.code);
    if (pct == null) {
      if (val.kind === "index") {
        pct = val.changePct;
      } else {
        pct = val.estimate?.estGszl;
      }
    }
    if (pct == null) {
      dbg(`${fund.code} 跳过: 无涨跌幅数据`);
      continue;
    }
```

注意：`val` 此处已被 `alerts.ts:134` 过滤为非 Error，但 TS 需要知道它是 `FundDetail | IndexDetail`。由于 `map` 的类型现在是 `Map<string, FundDetail | IndexDetail | Error>`（Task 6 后），`checkAlerts` 的参数类型也要放宽。

修改 `checkAlerts` 签名（`alerts.ts:82-85`）：

```typescript
export async function checkAlerts(
  map: Map<string, FundDetail | IndexDetail | Error>,
  overrides?: Map<string, number>
): Promise<void> {
```

- [ ] **Step 2: 修 alerts.e2e.test.ts 的 mkMap 类型（如编译报错）**

`alerts.e2e.test.ts:54-57` 的 `mkMap` 返回类型可能需放宽：

```typescript
function mkMap(
  items: Array<{ code: string; name: string; estGszl: number }>
): Map<string, FundDetail | IndexDetail | Error> {
  const m = new Map<string, FundDetail | IndexDetail | Error>();
  for (const it of items) m.set(it.code, mkDetail(it.code, it.name, it.estGszl));
  return m;
}
```

import 也加 `IndexDetail`：

```typescript
import type { FundDetail, FundItem, IndexDetail } from "../types/fund";
```

- [ ] **Step 3: 运行 alerts 测试**

Run: `npm test -- --run src/services/alerts.e2e.test.ts 2>&1 | tail -15`
Expected: 全部 PASS。

- [ ] **Step 4: Commit**

```bash
git add src/services/alerts.ts src/services/alerts.e2e.test.ts
git commit -m "feat(alerts): 涨跌幅取值按 kind 分支(基金用estimate,指数用changePct)"
```

---

## Task 8: sortFunds.ts — 排序取值支持 index

**Files:**
- Modify: `src/services/sortFunds.ts`
- Modify: `src/services/sortFunds.test.ts`

- [ ] **Step 1: 修改 `src/services/sortFunds.ts`**

import 放宽：

```typescript
import type { FundItem, FundDetail, IndexDetail } from "../types/fund";
```

`sortValue` 和 `sortFunds` 的 detail 参数类型改为联合：

```typescript
export function sortValue(
  _fund: FundItem,
  detail: FundDetail | IndexDetail | undefined,
  sortBy: SortBy
): number {
  // 指数没有 estimate/syl1n;est/day 都用 changePct,year 无值排末尾
  if (detail?.kind === "index") {
    if (sortBy === "year") return -Infinity;
    return detail.changePct;
  }
  switch (sortBy) {
    case "est":
      return detail?.estimate?.estGszl ?? detail?.equityReturn ?? -Infinity;
    case "day":
      return detail?.equityReturn ?? -Infinity;
    case "year":
      return detail?.syl1n ?? -Infinity;
  }
}

export function sortFunds(
  funds: FundItem[],
  details: Map<string, FundDetail | IndexDetail>,
  sortBy: SortBy
): FundItem[] {
  return [...funds].sort(
    (a, b) => sortValue(b, details.get(b.code), sortBy) - sortValue(a, details.get(a.code), sortBy)
  );
}
```

- [ ] **Step 2: 修 `src/services/sortFunds.test.ts` 的 details Map 类型**

`sortFunds.test.ts` 里所有 `new Map([...])` 构造 details 的地方，类型会自动推导为 `Map<string, FundDetail>`（因 mkDetail 返回 FundDetail）。这在传入 `sortFunds(funds, details, ...)` 时兼容（FundDetail 是联合的子类型）。但 `sortValue` 直接调用时 detail 参数是 `FundDetail`，传给联合参数也 OK。**通常无需改测试。**

补充一个指数排序用例（在 `sortFunds 边界` describe 块末尾加）：

```typescript
  it("指数按 changePct 排序(est/day 一致,year 排末尾)", () => {
    const funds = [mkFund("I", "指A"), mkFund("J", "指B"), mkFund("K", "股C")];
    const idx = (secid: string, changePct: number): [string, IndexDetail] => [
      secid,
      {
        kind: "index",
        code: secid,
        name: secid,
        price: 1000,
        changePct,
        open: 1000,
        high: 1000,
        low: 1000,
        quoteTime: 0,
        tradeDate: 0,
        klines: [],
      },
    ];
    const details = new Map<string, FundDetail | IndexDetail>([
      idx("I", -1.5),
      idx("J", 2.0),
      mkDetail("K", { equityReturn: 0.5 }),
    ]);
    const sorted = sortFunds(funds, details, "day");
    // J(2.0 指数) > K(0.5 基金 equityReturn) > I(-1.5 指数)
    expect(sorted.map((f) => f.code)).toEqual(["J", "K", "I"]);
  });
```

并在 sortFunds.test.ts 顶部 import 补 `IndexDetail`：

```typescript
import type { FundItem, FundDetail, IndexDetail } from "../types/fund";
```

- [ ] **Step 3: 运行 sortFunds 测试**

Run: `npm test -- --run src/services/sortFunds.test.ts 2>&1 | tail -15`
Expected: 全部 PASS（含新加的指数用例）。

- [ ] **Step 4: Commit**

```bash
git add src/services/sortFunds.ts src/services/sortFunds.test.ts
git commit -m "feat(sortFunds): 排序取值支持 index(changePct),加指数混排测试"
```

---

## Task 9: App.tsx — refreshAll 合并 fund+index + tray title 分支

**Files:**
- Modify: `src/App.tsx`

- [ ] **Step 1: 修改 import**

`App.tsx:3-4` 改为：

```typescript
import type { FundCandidate, FundDetail, IndexDetail } from "./types/fund";
import { fetchFundCandidates, fetchFundDetails } from "./services/fundApi";
import { fetchIndexDetails } from "./services/indexApi";
```

- [ ] **Step 2: 改写 `refresh`（`App.tsx:91-114`）**

```typescript
  const refresh = useCallback(async () => {
    const allFunds = useFundStore.getState().funds;
    const fundCodes = allFunds
      .filter((f) => (f.kind ?? "fund") === "fund")
      .map((f) => f.code);
    const indexSecids = allFunds
      .filter((f) => f.kind === "index")
      .map((f) => f.code);
    if (fundCodes.length === 0 && indexSecids.length === 0) return;
    store.setRefreshing(true);
    try {
      const [fundMap, indexMap] = await Promise.all([
        fundCodes.length > 0 ? fetchFundDetails(fundCodes) : Promise.resolve(new Map()),
        indexSecids.length > 0 ? fetchIndexDetails(indexSecids) : Promise.resolve(new Map()),
      ]);
      // 合并两个 map
      const merged = new Map<string, FundDetail | IndexDetail | Error>();
      for (const [k, v] of fundMap) merged.set(k, v);
      for (const [k, v] of indexMap) merged.set(k, v);
      store.setDetails(merged);

      // 采集估算快照:仅基金(指数无 estimate 概念)
      const st = useFundStore.getState();
      for (const [code, val] of merged) {
        if (!(val instanceof Error) && val.kind === "fund") {
          st.recordEstimate(code, val);
        }
      }
      // 阈值检查(spec §3.1)
      await checkAlerts(merged);
      await syncTrayAlert();
    } catch (e) {
      console.error("[refresh] 刷新失败:", e);
    } finally {
      store.setRefreshing(false);
    }
  }, [store]);
```

- [ ] **Step 3: 修改 tray title 逻辑（`App.tsx:158-179` 的 updateTitle 函数）**

```typescript
    const updateTitle = (code: string) => {
      const d = details.get(code);
      if (!d) {
        invoke("set_tray_title", { title: `${shortenName(code)} ···` });
        return;
      }
      if (d.kind === "index") {
        // 指数:点位 + 涨跌
        invoke("set_tray_title", {
          title: formatTrayTitleNamed(d.name, d.price, d.changePct),
        });
        return;
      }
      // 基金:有估算优先估算
      if (d.estimate) {
        invoke("set_tray_title", {
          title: formatTrayTitleNamed(
            d.name,
            d.estimate.estGsz,
            d.estimate.estGszl,
            true
          ),
        });
      } else {
        invoke("set_tray_title", {
          title: formatTrayTitleNamed(d.name, d.dwjz, d.equityReturn),
        });
      }
    };
```

- [ ] **Step 4: 修改 runMockCheck 的 map 类型（`App.tsx:137`）**

```typescript
      const map = new Map<string, FundDetail | IndexDetail | Error>();
```

- [ ] **Step 5: 修改 header 标题文案（`App.tsx:214`，可选但推荐）**

```typescript
        <span className="app-title">自选行情</span>
```

并把添加按钮 title（`App.tsx:234`）改为：

```typescript
            title={showAdd ? "收起添加" : "添加自选"}
```

- [ ] **Step 6: 验证编译**

Run: `npx tsc -b --noEmit 2>&1 | head -20`
Expected: 无错误（App.tsx 类型对齐）。

- [ ] **Step 7: Commit**

```bash
git add src/App.tsx
git commit -m "feat(app): refreshAll 合并基金+指数,tray title 按 kind 分支"
```

---

## Task 10: AddFund.tsx — 指数预设 chip 区 + CSS

**Files:**
- Modify: `src/components/AddFund.tsx`
- Modify: `src/index.css`

- [ ] **Step 1: 修改 `src/components/AddFund.tsx`**

import 加 `PRESET_INDICES` 和 `useFundStore` 已有。在文件顶部 import 区（`AddFund.tsx:1-5`）加：

```typescript
import { PRESET_INDICES } from "../services/indexApi";
```

在组件内（`AddFund.tsx:27` 的 `const funds = ...` 之后）加 `addIndices`：

```typescript
  const addFund = useFundStore((s) => s.addFund);
  const addIndices = useFundStore((s) => s.addIndices);
  const funds = useFundStore((s) => s.funds);
```

加一个添加指数的 handler（在 `handleAdd` 之后，`return` 之前）：

```typescript
  // 添加预设指数(无需网络校验,直接入库;首次刷新时拉数据)
  function handleAddIndex(secid: string, name: string) {
    if (funds.some((f) => f.code === secid)) {
      setToast({ msg: `${name} 已在自选列表`, type: "error" });
      setTimeout(() => setToast(null), 3000);
      return;
    }
    addIndices([{ secid, name }]);
    setToast({ msg: `已添加 ${name}`, type: "ok" });
    setTimeout(() => setToast(null), 3000);
    onAdded();
  }
```

在 JSX 里（`AddFund.tsx` 的 `{toast ...}` 之前，即指数搜索结果区块之后）加指数预设区：

```tsx
      {/* 预设指数快捷添加 */}
      <div className="index-presets">
        <div className="index-presets-title">常用指数</div>
        {(["A股", "港股", "美股"] as const).map((market) => {
          const list = PRESET_INDICES.filter((p) => p.market === market);
          if (list.length === 0) return null;
          return (
            <div key={market} className="index-preset-group">
              <span className="index-preset-market">{market}</span>
              {list.map((p) => {
                const added = funds.some((f) => f.code === p.secid);
                return (
                  <button
                    key={p.secid}
                    className={`index-chip ${added ? "index-chip-added" : ""}`}
                    disabled={added || loading}
                    onClick={() => handleAddIndex(p.secid, p.name)}
                    title={p.secid}
                  >
                    {added ? "✓" : ""}{p.name}
                  </button>
                );
              })}
            </div>
          );
        })}
      </div>
```

- [ ] **Step 2: 在 `src/index.css` 加 chip 样式**

在文件末尾追加：

```css
/* 指数预设快捷添加区 */
.index-presets {
  border-top: 1px solid var(--border, #d2d2d7);
  padding: 10px 12px 6px;
  margin-top: 8px;
}
.index-presets-title {
  font-size: 11px;
  color: var(--text-sub, #86868b);
  margin-bottom: 6px;
}
.index-preset-group {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 6px;
}
.index-preset-market {
  font-size: 10px;
  color: var(--text-sub, #86868b);
  width: 28px;
  flex-shrink: 0;
}
.index-chip {
  font-size: 12px;
  padding: 3px 8px;
  border: 1px solid var(--border, #d2d2d7);
  border-radius: 10px;
  background: var(--bg, #fff);
  color: var(--text, #1d1d1f);
  cursor: pointer;
  transition: background 0.15s;
}
.index-chip:hover:not(:disabled) {
  background: var(--accent, #0071e3);
  color: #fff;
  border-color: var(--accent, #0071e3);
}
.index-chip:disabled {
  cursor: default;
  opacity: 0.5;
}
.index-chip-added {
  background: var(--bg-sub, #f5f5f7);
  color: var(--text-sub, #86868b);
}
```

注：若项目 CSS 变量名不同，检查 `src/index.css` 顶部 `:root` 定义的实际变量名并替换。若没有变量，用注释里的硬编码值。

- [ ] **Step 3: 验证编译 + 启动 dev 看 UI**

Run: `npx tsc -b --noEmit 2>&1 | grep AddFund | head -5`
Expected: 无错误。

- [ ] **Step 4: Commit**

```bash
git add src/components/AddFund.tsx src/index.css
git commit -m "feat(AddFund): 指数预设 chip 区(A股/港股/美股 分组快捷添加)"
```

---

## Task 11: FundRow.tsx — 指数分支渲染

**Files:**
- Modify: `src/components/FundRow.tsx`

- [ ] **Step 1: 修改 `src/components/FundRow.tsx`**

import 放宽 detail 类型：

```typescript
import type { FundDetail, FundItem, IndexDetail } from "../types/fund";
```

修改 `FundRowProps`（`FundRow.tsx:5-13`）：

```typescript
interface FundRowProps {
  item: FundItem;
  detail?: FundDetail | IndexDetail;
  errorMsg?: string;
  active: boolean;
  onSelect: () => void;
  onOpenDetail: () => void;
  onRemove: () => void;
}
```

修改组件主体（`FundRow.tsx:26-31` 的取值逻辑）：

```typescript
  const alerted = useFundStore((s) => s.alertedCodes.has(item.code));
  const isIndex = detail?.kind === "index";

  // 指数:点位 + changePct;基金:估算优先,否则净值
  const est = detail?.kind === "fund" ? detail.estimate : undefined;
  const showEstimate = !!est;
  const value = isIndex
    ? (detail as IndexDetail | undefined)?.price ?? 0
    : showEstimate
      ? est!.estGsz
      : (detail as FundDetail | undefined)?.dwjz ?? 0;
  const ret = isIndex
    ? (detail as IndexDetail | undefined)?.changePct ?? 0
    : showEstimate
      ? est!.estGszl
      : (detail as FundDetail | undefined)?.equityReturn ?? 0;
  const tr = trend(ret);
  const valueDate = isIndex
    ? (detail as IndexDetail | undefined)?.quoteTime ?? 0
    : showEstimate
      ? est!.estGztime
      : (detail as FundDetail | undefined)?.dwjzDate ?? 0;
```

修改 JSX 里的日期显示（`FundRow.tsx:74-76`）：

```tsx
            <span className="fund-date">
              {showEstimate || isIndex ? formatTime(valueDate) : formatDate(valueDate)}
            </span>
```

（指数用 quoteTime 的时分，因为非交易时段也是最近刷新时间；交易时段是实时。与估算一样用 formatTime。）

点位数值位数：指数点位用 4 位小数不合适（3840.7000）。加个分支用 toFixed(2)。但 `formatNetValue` 固定 4 位。在 `FundRow.tsx` 的数值显示处（`FundRow.tsx:70`）改：

```tsx
            <span className="fund-value">
              {isIndex ? value.toFixed(2) : formatNetValue(value)}
            </span>
```

并在 import 加 formatTime（若未 import）。检查 `FundRow.tsx:2`——已有 `formatTime` import。

- [ ] **Step 2: 验证编译**

Run: `npx tsc -b --noEmit 2>&1 | grep FundRow | head -5`
Expected: 无错误。

- [ ] **Step 3: Commit**

```bash
git add src/components/FundRow.tsx
git commit -m "feat(FundRow): 指数分支渲染(点位2位+changePct+实时时间)"
```

---

## Task 12: DetailPanel.tsx — 指数详情分支

**Files:**
- Modify: `src/components/DetailPanel.tsx`

指数详情：显示点位/开高低/90日走势图/涨跌告警。隐藏基金专属区块（持仓/经理/估算准确度/历史净值表/syl 卡片）。

- [ ] **Step 1: 修改 `src/components/DetailPanel.tsx`**

import 加 `IndexDetail` 和 `fetchIndexDetail`：

```typescript
import type { FundDetail, IndexDetail, NetWorthPoint } from "../types/fund";
import { fetchFundDetail } from "../services/fundApi";
import { fetchIndexDetail } from "../services/indexApi";
```

修改 detail 取值（`DetailPanel.tsx:229`）：

```typescript
  const detail = useFundStore((s) => s.details.get(code)) as
    | FundDetail
    | IndexDetail
    | undefined;
```

修改 localDetail state 类型（`DetailPanel.tsx:236`）：

```typescript
  const [localDetail, setLocalDetail] = useState<
    FundDetail | IndexDetail | undefined
  >(detail);
```

修改主动拉取逻辑（`DetailPanel.tsx:256-280`），按 kind 分支调不同 API：

```typescript
  useEffect(() => {
    if (detail) {
      setLocalDetail(detail);
      setLoading(false);
      return;
    }
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        // 按 item.kind 决定调哪个 API;缺省视为 fund
        const item = useFundStore.getState().funds.find((f) => f.code === code);
        const d = item?.kind === "index"
          ? await fetchIndexDetail(code)
          : await fetchFundDetail(code);
        if (!cancelled) {
          setLocalDetail(d);
          setError(null);
        }
      } catch (e) {
        if (!cancelled) setError(String(e));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [code, detail]);
```

**关键:** 在渲染 return 之前（`DetailPanel.tsx:370` 附近，`const ret = data.equityReturn` 处），按 kind 分支提前 return 指数版 UI：

把 `DetailPanel.tsx:370-371`（`const ret = data.equityReturn; const tr = trend(ret);`）替换为：

```typescript
  // 指数分支:独立 UI,提前 return
  if (data.kind === "index") {
    const idx = data;
    const itr = trend(idx.changePct);
    const klinePoints: NetWorthPoint[] = idx.klines;
    const rangePoints = (() => {
      const cutoff = Date.now() - RANGE_DAYS[range] * 86400000;
      return klinePoints.filter((p) => p.x >= cutoff);
    })();

    return (
      <div className="detail-overlay" onClick={onClose}>
        <div className="detail-panel" onClick={(e) => e.stopPropagation()}>
          <div className="detail-header">
            <div>
              <span className="detail-name">{idx.name}</span>
              <span className="detail-code">{idx.code}</span>
            </div>
            <button className="icon-btn" onClick={onClose}>✕</button>
          </div>
          <div className="detail-body">
            <div className="detail-value-row">
              <span className="detail-value">{idx.price.toFixed(2)}</span>
              <span className={`fund-return fund-return-${itr}`}>
                {formatPercent(idx.changePct)}
              </span>
              <span className="detail-date">{formatDate(idx.tradeDate)}</span>
            </div>

            <div className="detail-value-hint">指数点位</div>

            {/* 今日开高低成交额 */}
            <div className="detail-syl">
              {[
                ["今开", idx.open],
                ["最高", idx.high],
                ["最低", idx.low],
              ].map(([label, val]) => (
                <div key={label as string} className="syl-item">
                  <span className="syl-label">{label as string}</span>
                  <span className="syl-value">
                    {(val as number).toFixed(2)}
                  </span>
                </div>
              ))}
            </div>

            {/* 区间指标卡(复用,基于 kline) */}
            {klinePoints.length > 0 && (
              <MetricsCards points={rangePoints} />
            )}

            <div className="detail-chart-toolbar">
              {(["1m", "3m", "1y", "all"] as Range[]).map((r) => (
                <button
                  key={r}
                  className={`range-btn ${range === r ? "range-btn-active" : ""}`}
                  onClick={() => setRange(r)}
                >
                  {r === "1m" ? "近1月" : r === "3m" ? "近3月" : r === "1y" ? "近1年" : "全部"}
                </button>
              ))}
            </div>
            <IndexChart points={rangePoints} />

            {/* 涨跌提醒 override(复用基金同样的逻辑) */}
            <div className="detail-section">
              <h4>涨跌提醒</h4>
              <div className="setting-row">
                <label className="setting-label">单独设置</label>
                <input
                  type="checkbox"
                  checked={fundItem?.alertOverride ?? false}
                  onChange={(e) =>
                    setFundAlert(code, { alertOverride: e.target.checked })
                  }
                />
                <span className="setting-sublabel">
                  {fundItem?.alertOverride
                    ? "（使用本指数阈值）"
                    : "（关闭=跟随全局）"}
                </span>
              </div>
              {fundItem?.alertOverride && (
                <>
                  <div className="setting-row">
                    <label className="setting-label">涨超 (%)</label>
                    <input
                      type="number"
                      step="0.1"
                      min="0"
                      value={fundItem.alertUp ?? ""}
                      onChange={(e) => {
                        const v = e.target.value;
                        setFundAlert(code, {
                          alertUp: v === "" ? null : Math.max(0, Number(v)),
                        });
                      }}
                      placeholder="留空=不报"
                    />
                  </div>
                  <div className="setting-row">
                    <label className="setting-label">跌超 (%)</label>
                    <input
                      type="number"
                      step="0.1"
                      max="0"
                      value={fundItem.alertDown ?? ""}
                      onChange={(e) => {
                        const v = e.target.value;
                        setFundAlert(code, {
                          alertDown: v === "" ? null : Math.min(0, Number(v)),
                        });
                      }}
                      placeholder="留空=不报"
                    />
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  // 以下为基金分支(原逻辑)
  const ret = data.equityReturn;
  const tr = trend(ret);
```

注意：原 `points` 的 `useMemo`（`DetailPanel.tsx:249-253`）用 `data.netWorthTrend`，对 IndexDetail 不存在该字段。需把 points 的 useMemo 包在 kind 判断里或用可选链。改为：

```typescript
  const points = useMemo(() => {
    if (!data || data.kind !== "fund") return [];
    const cutoff = Date.now() - RANGE_DAYS[range] * 86400000;
    return data.netWorthTrend.filter((p) => p.x >= cutoff);
  }, [data, range]);
```

- [ ] **Step 2: 加 IndexChart 子组件**

在 DetailPanel.tsx 里 `MetricsCards` 组件定义之后（约 `DetailPanel.tsx:72` 后），加一个独立的指数走势图组件（避免和基金 chart 的 useEffect 冲突）：

```tsx
/** 指数走势图(基于 IndexKlinePoint,结构与 NetWorthPoint 兼容) */
function IndexChart({ points }: { points: NetWorthPoint[] }) {
  const chartRef = useRef<HTMLDivElement>(null);
  const chartInstance = useRef<echarts.ECharts | null>(null);

  useEffect(() => {
    if (!chartRef.current || points.length === 0) return;
    if (!chartInstance.current) {
      chartInstance.current = echarts.init(chartRef.current);
    }
    const chart = chartInstance.current;
    const isDark = window.matchMedia("(prefers-color-scheme: dark)").matches;

    chart.setOption({
      grid: { left: 40, right: 12, top: 16, bottom: 28 },
      xAxis: {
        type: "category",
        data: points.map((p) => formatDate(p.x).slice(5)),
        axisLabel: { color: isDark ? "#98989d" : "#86868b", fontSize: 10 },
        axisLine: { lineStyle: { color: isDark ? "#3a3a3c" : "#d2d2d7" } },
      },
      yAxis: {
        type: "value",
        scale: true,
        axisLabel: { color: isDark ? "#98989d" : "#86868b", fontSize: 10 },
        splitLine: { lineStyle: { color: isDark ? "#3a3a3c" : "#e5e5ea" } },
      },
      series: [
        {
          type: "line",
          data: points.map((p) => p.y),
          showSymbol: false,
          smooth: true,
          lineStyle: { width: 1.5, color: "#0071e3" },
          areaStyle: {
            color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
              { offset: 0, color: "rgba(0,113,227,0.2)" },
              { offset: 1, color: "rgba(0,113,227,0)" },
            ]),
          },
        },
      ],
      tooltip: {
        trigger: "axis",
        formatter: (params: any) => {
          const p = points[params[0].dataIndex];
          if (!p) return "";
          return `${formatDate(p.x)}<br/>点位: ${p.y.toFixed(2)}`;
        },
      },
    });
    chart.resize();
  }, [points]);

  useEffect(() => {
    const handler = () => chartInstance.current?.resize();
    window.addEventListener("resize", handler);
    return () => {
      window.removeEventListener("resize", handler);
      chartInstance.current?.dispose();
      chartInstance.current = null;
    };
  }, []);

  if (points.length === 0) {
    return <div className="empty-hint">暂无历史数据</div>;
  }
  return <div ref={chartRef} className="detail-chart" />;
}
```

- [ ] **Step 3: 验证编译**

Run: `npx tsc -b --noEmit 2>&1 | grep DetailPanel | head -10`
Expected: 无错误。

- [ ] **Step 4: Commit**

```bash
git add src/components/DetailPanel.tsx
git commit -m "feat(DetailPanel): 指数详情分支(点位/开高低/走势图/告警,隐藏基金专属区块)"
```

---

## Task 13: 回归测试 + 手动验证清单

**Files:** 无新文件

- [ ] **Step 1: 全量测试**

Run: `npm test -- --run 2>&1 | tail -30`
Expected: 全部 PASS。记录测试数。

- [ ] **Step 2: 全量类型检查**

Run: `npx tsc -b --noEmit 2>&1`
Expected: 无错误输出。

- [ ] **Step 3: 构建**

Run: `npm run build 2>&1 | tail -15`
Expected: 构建成功（生成 dist/）。

- [ ] **Step 4: 手动验证清单（dev 模式）**

Run: `npm run tauri dev`（或在 IDE 里跑），然后逐项验证：

- [ ] 打开添加面板，看到"常用指数"区，A股/港股/美股 三组 chip
- [ ] 点"上证指数"chip → 出现在自选列表，显示点位（约 3840.xx）+ 涨跌幅
- [ ] 点"恒生科技"chip → 正常显示（验证 124.HSTECH 特殊 secid）
- [ ] 点"纳斯达克"chip → 正常显示（验证海外指数）
- [ ] 已添加的 chip 显示 ✓ 并置灰，不可重复点
- [ ] 点指数行 → 详情页打开，显示点位/今开/最高/最低/90日走势图
- [ ] 详情页**不**显示:持仓表/经理/估算条/估算准确度/syl卡片/历史净值表
- [ ] 指数与基金在列表里混合，排序按钮（估涨/日涨/1年）对两者都生效
- [ ] 搜索框输入指数名称能过滤到（filterFunds 按 name/code）
- [ ] 给指数设单独告警阈值（详情页底部），用 Mock 面板注入涨幅验证触发
- [ ] 状态栏标题轮播时，指数显示"名称 点位↑涨跌%"
- [ ] 删除指数 → 列表更新，无残留
- [ ] 重启 app → 指数仍在（持久化生效），无报错

- [ ] **Step 5: 升级版本号**

修改 `package.json` 的 `version` 从 `0.3.0` 改为 `0.4.0`。

修改 `src-tauri/tauri.conf.json` 的 `version`（若有）同步为 `0.4.0`。

- [ ] **Step 6: 最终 commit**

```bash
git add package.json src-tauri/tauri.conf.json
git commit -m "chore: 升版本到 0.4.0(指数行情支持)"
```

---

## Self-Review 记录

**Spec 覆盖检查:**
- §2 数据源 → Task 3/4 实现解析+拉取 ✓
- §3 方案 A 统一类型 → Task 1 类型层 ✓
- §4 数据模型 → Task 1 ✓
- §5 数据服务 → Task 2/3/4 ✓
- §6 store → Task 6 ✓
- §7 告警 → Task 7 ✓
- §8.1 AddFund chip → Task 10 ✓
- §8.2 FundRow → Task 11 ✓
- §8.3 DetailPanel → Task 12 ✓
- §8.4 文案 → Task 9（header 改"自选行情"）✓
- §9 错误处理 → Task 3（data:null 抛 FundNotFoundError）+ Task 4（K线降级）✓
- §10 测试 → Task 3/5/7/8 ✓
- §11 实施顺序 → Task 1-13 对齐 ✓
- §13 验收 → Task 13 ✓

**类型一致性检查:**
- `IndexDetail.kind = "index"` 全程一致 ✓
- `FundDetail.kind = "fund"` 全程一致 ✓
- `fetchIndexDetails` 返回 `Map<string, IndexDetail | Error>` ✓
- `setDetails` 接受 `Map<string, FundDetail | IndexDetail | Error>` ✓
- `checkAlerts` 参数 `Map<string, FundDetail | IndexDetail | Error>` ✓
- `sortFunds` details 参数 `Map<string, FundDetail | IndexDetail>` ✓
- `addIndices` 接受 `Array<{secid, name}>` ✓
