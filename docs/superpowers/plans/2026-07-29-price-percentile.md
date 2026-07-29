# 价格分位信号(低/中/高位)Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在基金详情页走势图下方新增「价格分位」区块,展示基金自身净值分位 + 大盘基准指数点位分位(双维度并列,联动时间窗口),标注基准来源,声明非买卖建议。

**Architecture:** 新增纯函数模块 `percentile.ts`(分位计算 + 基准匹配 + 三档划分),复用 `metrics.ts` 风格。详情页走势图正下方插入 `PercentileBar` 组件,与走势图 `range` 联动。大盘基准靠基金 name/type 正则匹配,匹配不上回退默认沪深300(标注「默认基准」)。指数 K 线需扩容到对应窗口长度(当前仅 90 天)。

**Tech Stack:** React 19 + TypeScript + Zustand + ECharts + Vitest。纯函数 TDD。

**Spec:** `docs/superpowers/specs/2026-07-29-price-percentile-design.md`

---

## 文件结构

| 文件 | 动作 | 职责 |
|---|---|---|
| `src/services/percentile.ts` | 新建 | 纯函数:`pricePercentile` / `percentileBand` / `resolveBenchmark` / `windowToKlineLimit` |
| `src/services/percentile.test.ts` | 新建 | 单测:边界 + 三档 + 基准匹配规则全覆盖 |
| `src/types/fund.ts` | 改 | `FundItem` 增 `type?: string` 字段 |
| `src/store/fundStore.ts` | 改 | `addFund` 签名不变(已透传 FundItem),`hydrate` 补 type 兼容 |
| `src/components/AddFund.tsx` | 改 | 添加基金时从 FundCandidate.type 存入 FundItem.type |
| `src/services/indexApi.ts` | 改 | `fetchIndexDetail` 的 klineLimit 透传;`fetchIndexDetails` 批量也参数化 |
| `src/components/DetailPanel.tsx` | 改 | 基金分支走势图下方插入 `PercentileBar`;组件内按窗口取长 K 线 |
| `src/index.css` | 改 | 分位条样式 |

---

## 任务依赖图

```
Task 1 (percentile 纯函数 + 测试)   ← 无依赖,独立
Task 2 (FundItem.type 持久化)      ← 无依赖,独立
Task 3 (指数 K 线参数化)            ← 无依赖,独立
Task 4 (PercentileBar 组件)        ← 依赖 Task 1
Task 5 (DetailPanel 集成)          ← 依赖 Task 1,3,4
Task 6 (样式 + 验收)               ← 依赖 Task 5
```

**可并行**:Task 1 / Task 2 / Task 3 三者互不依赖,可并行执行。Task 4 依赖 Task 1。Task 5、6 串行收尾。

---

## Task 1: percentile 纯函数 + 单测(TDD)

**Files:**
- Create: `src/services/percentile.ts`
- Test: `src/services/percentile.test.ts`

**复用**:`NetWorthPoint` / `IndexKlinePoint` 结构兼容(都是 `{x, y, equityReturn}`),分位计算只读 `y`,统一用 `NetWorthPoint[]` 入参即可。

- [ ] **Step 1: 写测试文件(全部用例)**

Create `src/services/percentile.test.ts`:

```typescript
import { describe, it, expect } from "vitest";
import {
  pricePercentile,
  percentileBand,
  resolveBenchmark,
  windowToKlineLimit,
} from "./percentile";
import type { NetWorthPoint } from "../types/fund";

function mkPt(x: number, y: number): NetWorthPoint {
  return { x, y, equityReturn: 0 };
}

describe("pricePercentile min-max 百分位", () => {
  it("末值=最小值 → 0%", () => {
    const pts = [mkPt(1, 2), mkPt(2, 1.5), mkPt(3, 1.0)];
    expect(pricePercentile(pts)).toBeCloseTo(0, 5);
  });
  it("末值=最大值 → 100%", () => {
    const pts = [mkPt(1, 1), mkPt(2, 1.5), mkPt(3, 2.0)];
    expect(pricePercentile(pts)).toBeCloseTo(100, 5);
  });
  it("末值=中点 → 50%", () => {
    const pts = [mkPt(1, 1), mkPt(2, 1.5), mkPt(3, 1.5)];
    expect(pricePercentile(pts)).toBeCloseTo(50, 5);
  });
  it("点数 < 2 返回 null", () => {
    expect(pricePercentile([])).toBeNull();
    expect(pricePercentile([mkPt(1, 1)])).toBeNull();
  });
  it("区间无波动(max===min)返回 null", () => {
    expect(pricePercentile([mkPt(1, 1.5), mkPt(2, 1.5)])).toBeNull();
  });
});

describe("percentileBand 三档划分", () => {
  it("< 30 → low", () => {
    expect(percentileBand(0)).toBe("low");
    expect(percentileBand(29.9)).toBe("low");
  });
  it("30-70 → mid", () => {
    expect(percentileBand(30)).toBe("mid");
    expect(percentileBand(50)).toBe("mid");
    expect(percentileBand(70)).toBe("mid");
  });
  it("> 70 → high", () => {
    expect(percentileBand(70.01)).toBe("high");
    expect(percentileBand(100)).toBe("high");
  });
  it("null → null", () => {
    expect(percentileBand(null)).toBeNull();
  });
});

describe("resolveBenchmark 基准匹配", () => {
  it("名称含「沪深300」→ 沪深300", () => {
    expect(resolveBenchmark("嘉实沪深300指数", undefined)).toEqual({
      secid: "sh000300",
      name: "沪深300",
      isDefault: false,
    });
  });
  it("名称含「创业板」→ 创业板指", () => {
    expect(resolveBenchmark("某创业板ETF联接", undefined)).toEqual({
      secid: "sz399006",
      name: "创业板指",
      isDefault: false,
    });
  });
  it("名称含「科创」→ 科创50(不与创业板冲突)", () => {
    expect(resolveBenchmark("科创50ETF", undefined)).toEqual({
      secid: "sh000688",
      name: "科创50",
      isDefault: false,
    });
  });
  it("名称含「恒生科技」优先于「恒生」", () => {
    expect(resolveBenchmark("恒生科技指数", undefined)).toEqual({
      secid: "hkHSTECH",
      name: "恒生科技",
      isDefault: false,
    });
  });
  it("名称含「纳斯达克」→ 纳斯达克", () => {
    expect(resolveBenchmark("纳斯达克100指数", undefined)).toEqual({
      secid: "usNDX",
      name: "纳斯达克",
      isDefault: false,
    });
  });
  it("type 字段也参与匹配(名称匹配不上时)", () => {
    expect(resolveBenchmark("某基金", "股票型-创业板")).toEqual({
      secid: "sz399006",
      name: "创业板指",
      isDefault: false,
    });
  });
  it("都不匹配 → 默认沪深300 + isDefault:true", () => {
    expect(resolveBenchmark("华夏成长混合", "混合型-灵活")).toEqual({
      secid: "sh000300",
      name: "沪深300",
      isDefault: true,
    });
  });
  it("名称/类型都空 → 默认", () => {
    expect(resolveBenchmark("", undefined)).toEqual({
      secid: "sh000300",
      name: "沪深300",
      isDefault: true,
    });
  });
});

describe("windowToKlineLimit 窗口→K线条数", () => {
  it("1m → 30", () => {
    expect(windowToKlineLimit("1m")).toBe(30);
  });
  it("3m → 90", () => {
    expect(windowToKlineLimit("3m")).toBe(90);
  });
  it("1y → 260(约一年交易日)", () => {
    expect(windowToKlineLimit("1y")).toBe(260);
  });
  it("all → 0(全量,不传 lmt)", () => {
    expect(windowToKlineLimit("all")).toBe(0);
  });
});
```

- [ ] **Step 2: 运行测试确认全部失败**

Run: `npm test -- src/services/percentile.test.ts`
Expected: FAIL(模块不存在,导入报错)

- [ ] **Step 3: 实现 percentile.ts**

Create `src/services/percentile.ts`:

```typescript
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
```

- [ ] **Step 4: 运行测试确认全部通过**

Run: `npm test -- src/services/percentile.test.ts`
Expected: PASS(全部用例)

- [ ] **Step 5: 运行全量测试确认无回归**

Run: `npm test`
Expected: PASS(原有用例不受影响)

- [ ] **Step 6: Commit**

```bash
git add src/services/percentile.ts src/services/percentile.test.ts
git commit -m "feat(percentile): 分位纯函数(百分位/三档/基准匹配/窗口映射)

min-max 百分位 + 低中高三档 + 基金名/类型正则匹配基准指数。
基准匹配不上回退默认沪深300(isDefault 标注)。
纯函数无副作用,完整单测覆盖。"
```

---

## Task 2: FundItem.type 持久化

**Files:**
- Modify: `src/types/fund.ts:26-38`(FundItem 接口)
- Modify: `src/components/AddFund.tsx:97,139`(addFund 调用补 type)
- Modify: `src/store/fundStore.ts:298`(hydrate 兼容,实际无需改,type 是可选字段)

**背景**:pingzhongdata 不返回基金类型,但搜索接口 `FundCandidate.type`(fundcode_search.js 第4列)可靠。添加基金时把搜索结果的 type 存入 FundItem,供基准匹配使用。

- [ ] **Step 1: FundItem 增 type 字段**

在 `src/types/fund.ts` 的 `FundItem` 接口里,在 `kind?` 字段后追加:

```typescript
  /** 基金类型(来自搜索接口 fundcode_search.js 第4列,如"混合型-灵活")。
   *  pingzhongdata 不返回类型,故从搜索结果持久化,供基准指数匹配用。
   *  老数据/批量添加无此字段时为 undefined。 */
  type?: string;
```

- [ ] **Step 2: AddFund 单只添加传 type**

在 `src/components/AddFund.tsx` 的 `handleAdd` 函数(约 130 行),`addFund({...})` 调用处,把候选的 type 传进去。

定位 `handleAdd(code: string, name: string)` 函数,需要能拿到候选的 type。该函数在搜索结果列表的点击处调用。先看调用点传参(约 215 行附近的 onClick),确认能拿到候选对象。

实际改动:把 `handleAdd(code, name)` 改为 `handleAdd(code, name, type)`,在两个 addFund 调用补 `type`:

```typescript
  // 单只添加
  async function handleAdd(code: string, name: string, type?: string) {
    if (funds.some((f) => f.code === code)) {
      setToast({ msg: `${name} 已在自选列表`, type: "error" });
      return;
    }
    setLoading(true);
    setToast(null);
    try {
      const detail = await fetchFundDetail(code);
      addFund({ code, name: detail.name || name, addedAt: Date.now(), type });
      setQuery("");
      setToast({ msg: `已添加 ${detail.name}`, type: "ok" });
      onAdded();
    } catch (e) {
      setToast({ msg: `添加失败:${errMsg(e)}`, type: "error" });
    } finally {
      setLoading(false);
    }
  }
```

然后在搜索结果项的 onClick 处(约 210-216 行),把候选的 type 传进去。需要先读 AddFund.tsx 找到精确的 onClick 调用点(搜索 `handleAdd(` 的所有调用),改成 `handleAdd(c.code, c.name, c.type)`。

批量添加(worker 内约 97 行)保持无 type(批量只有代码无类型),不变。

- [ ] **Step 3: 确认 TypeScript 编译通过**

Run: `npx tsc --noEmit`
Expected: 无错误(FundItem.type 是可选,老 addFund 调用不传也合法)

- [ ] **Step 4: 运行全量测试**

Run: `npm test`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/types/fund.ts src/components/AddFund.tsx
git commit -m "feat(fund): 持久化基金类型字段到 FundItem

搜索接口的 type(第4列)可靠而 pingzhongdata 不返回类型。
添加基金时存入 type,供基准指数匹配用。批量添加无 type 保持兼容。"
```

---

## Task 3: 指数 K 线 klineLimit 参数化

**Files:**
- Modify: `src/services/indexApi.ts:161`(`fetchIndexDetail` 默认值)
- Modify: `src/services/indexApi.ts:228`(`fetchIndexDetails` 批量写死 90)

**背景**:批量刷新(列表/悬浮窗)只需 90 天;但详情页分位计算需要 1年/全量。参数化让调用方按需取数。

- [ ] **Step 1: fetchIndexDetails 增 klineLimit 参数**

在 `src/services/indexApi.ts` 的 `fetchIndexDetails` 函数(约 198 行),签名增参数,内部把写死的 `90` 换成参数:

```typescript
export async function fetchIndexDetails(
  secids: string[],
  concurrency = 5,
  klineLimit = 90
): Promise<Map<string, IndexDetail | Error>> {
```

然后在 worker 内(约 228 行)把 `await fetchJson(TENCENT_KLINE_URL(secid, 90))` 改成 `await fetchJson(TENCENT_KLINE_URL(secid, klineLimit))`。

- [ ] **Step 2: 处理 lmt=0(全量)的 URL 拼接**

`TENCENT_KLINE_URL` 当前格式 `...day,,,${lmt},qfq`。当 lmt=0 时腾讯接口解释为「不限」(拉全量)。验证 URL 拼接在 lmt=0 时仍合法(字符串 `day,,,0,qfq` 腾讯接受为全量)。无需改 URL 构造函数。

- [ ] **Step 3: 确认现有调用方不受影响**

`fetchIndexDetails` 新参数有默认值 90,现有调用(App.tsx 刷新逻辑)不传仍走 90。`fetchIndexDetail`(单只)已有默认值 90。用 grep 确认所有调用点:

Run: `grep -rn "fetchIndexDetail" src/`
Expected: 调用点都在 App.tsx / DetailPanel.tsx,均不传或传默认值,行为不变。

- [ ] **Step 4: 运行测试**

Run: `npm test -- src/services/indexApi.test.ts`
Expected: PASS(默认值不变,原测试不破)

- [ ] **Step 5: Commit**

```bash
git add src/services/indexApi.ts
git commit -m "feat(indexApi): K 线 klineLimit 参数化(批量接口)

详情页分位计算需要 1年/全量 K 线,而批量刷新只需 90 天。
fetchIndexDetails 增 klineLimit 参数(默认 90),调用方按需取数。"
```

---

## Task 4: PercentileBar 组件

**Files:**
- Create: `src/components/PercentileBar.tsx`

**依赖**:Task 1 的 `pricePercentile` / `percentileBand` / `resolveBenchmark` / `windowToKlineLimit`,Task 3 的 `fetchIndexDetail(secid, klineLimit)`。

**职责**:输入基金详情 + 当前窗口,输出双维度分位条 UI。自行按窗口取基准指数长 K 线(若不在 store)。

- [ ] **Step 1: 创建 PercentileBar 组件**

Create `src/components/PercentileBar.tsx`:

```typescript
import { useEffect, useState } from "react";
import type { FundDetail, NetWorthPoint } from "../types/fund";
import {
  pricePercentile,
  percentileBand,
  resolveBenchmark,
  windowToKlineLimit,
  type PercentileRange,
} from "../services/percentile";
import { fetchIndexDetail } from "../services/indexApi";
import { useFundStore } from "../store/fundStore";

interface PercentileBarProps {
  fund: FundDetail;
  /** 走势图当前窗口(联动) */
  range: PercentileRange;
  /** 已按 range 切片的基金净值序列(与走势图同源,由 DetailPanel 传入) */
  fundPoints: NetWorthPoint[];
  /** 基金类型(来自 FundItem.type,可能 undefined) */
  fundType?: string;
}

/** 档位 → 中文 + CSS 类后缀 */
function bandLabel(band: "low" | "mid" | "high" | null): {
  text: string;
  cls: string;
} {
  if (band === "low") return { text: "低位", cls: "low" };
  if (band === "high") return { text: "高位", cls: "high" };
  if (band === "mid") return { text: "中位", cls: "mid" };
  return { text: "--", cls: "none" };
}

/** 单条分位行 */
function PercentileRow({
  label,
  pct,
  band,
  extra,
}: {
  label: string;
  pct: number | null;
  band: "low" | "mid" | "high" | null;
  extra?: React.ReactNode;
}) {
  const bl = bandLabel(band);
  return (
    <div className={`percentile-row percentile-${bl.cls}`}>
      <span className="percentile-label">
        {label}
        {extra}
      </span>
      <div className="percentile-track">
        <div
          className="percentile-fill"
          style={{ width: `${pct ?? 0}%` }}
        />
        <div
          className="percentile-marker"
          style={{ left: `${pct ?? 0}%` }}
        />
      </div>
      <span className="percentile-value">
        {pct !== null ? `${Math.round(pct)}% ${bl.text}` : "数据不足"}
      </span>
    </div>
  );
}

export function PercentileBar({
  fund,
  range,
  fundPoints,
  fundType,
}: PercentileBarProps) {
  // 基金分位:直接用传入的切片序列
  const fundPct = pricePercentile(fundPoints);
  const fundBand = percentileBand(fundPct);

  // 大盘分位:匹配基准 → 取基准 K 线 → 按窗口切片 → 算分位
  const benchmark = resolveBenchmark(fund.name, fundType);
  const [indexPoints, setIndexPoints] = useState<NetWorthPoint[]>([]);
  const [indexError, setIndexError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    // 先看 store 里是否已有该基准指数(用户自选了),且 K 线够长
    const storeDetail = useFundStore
      .getState()
      .details.get(benchmark.secid);
    const klineLimit = windowToKlineLimit(range);
    async function load() {
      try {
        let klines: NetWorthPoint[] = [];
        // store 里有且长度够 → 直接用(避免重复请求)
        if (
          storeDetail &&
          storeDetail.kind === "index" &&
          (klineLimit === 0 || storeDetail.klines.length >= klineLimit)
        ) {
          klines = storeDetail.klines;
        } else {
          // 不够长 → 单独请求(按窗口取数)
          const idx = await fetchIndexDetail(
            benchmark.secid,
            klineLimit === 0 ? 99999 : klineLimit
          );
          klines = idx.klines;
        }
        if (!cancelled) {
          setIndexPoints(klines);
          setIndexError(false);
        }
      } catch {
        if (!cancelled) setIndexError(true);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [benchmark.secid, range]);

  // 基准 K 线按窗口切(与走势图 cutoff 逻辑一致:按时间戳过滤)
  const cutoff = Date.now() - RANGE_DAYS_MS[range];
  const windowedIndex = indexPoints.filter((p) => p.x >= cutoff);
  const indexPct = pricePercentile(windowedIndex);
  const indexBand = percentileBand(indexPct);

  return (
    <div className="detail-section percentile-section">
      <h4>
        价格分位
        <span className="holdings-asof">(窗口:近{rangeLabel(range)})</span>
      </h4>
      <PercentileRow
        label="基金自身"
        pct={fundPct}
        band={fundBand}
      />
      {indexError ? (
        <div className="percentile-row percentile-none">
          <span className="percentile-label">大盘 {benchmark.name}</span>
          <span className="percentile-value">基准行情不可用</span>
        </div>
      ) : (
        <PercentileRow
          label={`大盘 ${benchmark.name}`}
          pct={indexPct}
          band={indexBand}
          extra={
            benchmark.isDefault ? (
              <span
                className="benchmark-default-tag"
                title="未精确匹配该基金类型,以沪深300为参照基准"
              >
                默认
              </span>
            ) : undefined
          }
        />
      )}
      <div className="percentile-disclaimer">
        ⓘ 相对历史位置,非买卖建议
      </div>
    </div>
  );
}

/** 窗口 → 毫秒(与 DetailPanel RANGE_DAYS 对齐) */
const RANGE_DAYS_MS: Record<PercentileRange, number> = {
  "1m": 30 * 86400000,
  "3m": 90 * 86400000,
  "1y": 365 * 86400000,
  all: 99999 * 86400000,
};

function rangeLabel(range: PercentileRange): string {
  switch (range) {
    case "1m":
      return "1月";
    case "3m":
      return "3月";
    case "1y":
      return "1年";
    case "all":
      return "全部";
  }
}
```

- [ ] **Step 2: TypeScript 编译检查**

Run: `npx tsc --noEmit`
Expected: 无错误

- [ ] **Step 3: Commit**

```bash
git add src/components/PercentileBar.tsx
git commit -m "feat(PercentileBar): 双维度价格分位条组件

基金自身分位 + 大盘基准分位(联动窗口)。基准按 name/type 匹配,
回退默认标注「默认」。声明「相对历史位置,非买卖建议」。"
```

---

## Task 5: DetailPanel 集成 PercentileBar

**Files:**
- Modify: `src/components/DetailPanel.tsx`(基金分支走势图下方插入)

- [ ] **Step 1: 导入 PercentileBar 和 type**

在 `src/components/DetailPanel.tsx` 顶部 import 区追加:

```typescript
import { PercentileBar } from "./PercentileBar";
import type { PercentileRange } from "../services/percentile";
```

并把 DetailPanel 内的 `type Range = "1m" | "3m" | "1y" | "all"` 改为复用(或保持,PercentileRange 结构相同)。最简做法:在调用 PercentileBar 时 `range={range as PercentileRange}`(两者字面量相同,as 断言安全)。

- [ ] **Step 2: 取 FundItem 的 type**

DetailPanel 已有 `fundItem`(约 314 行)。把 `fundType = fundItem?.type` 传入 PercentileBar。

- [ ] **Step 3: 在走势图下方插入组件**

在基金分支 JSX 里,走势图 `<div ref={chartRef} className="detail-chart" />`(约 714 行)之后、持仓区块(约 716 行 `{data.holdings.length > 0 &&` 之前)插入:

```tsx
          {/* 价格分位(基金自身 + 大盘基准,联动窗口)。仅基金有净值序列时显示 */}
          {data.netWorthTrend.length > 0 && (
            <PercentileBar
              fund={data}
              range={range as PercentileRange}
              fundPoints={points}
              fundType={fundItem?.type}
            />
          )}
```

注意:`points` 是 DetailPanel 已有的 useMemo(按 range 切片),直接复用,保证分位与走势图同源。

- [ ] **Step 4: TypeScript 编译检查**

Run: `npx tsc --noEmit`
Expected: 无错误

- [ ] **Step 5: 运行全量测试**

Run: `npm test`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add src/components/DetailPanel.tsx
git commit -m "feat(DetailPanel): 走势图下方集成价格分位区块

仅基金分支、有净值序列时显示。分位与走势图共用 points(同源联动)。"
```

---

## Task 6: 样式 + 验收

**Files:**
- Modify: `src/index.css`

- [ ] **Step 1: 追加分位条样式**

在 `src/index.css` 末尾追加(参考项目现有 `.detail-metrics` / `.metric-card` 的配色与间距风格,涨红 `#e2453c`、跌绿 `#34c759`、中灰 `#86868b`):

```css
/* 价格分位条 */
.percentile-section {
  margin-top: 12px;
}

.percentile-row {
  display: grid;
  grid-template-columns: 96px 1fr 96px;
  align-items: center;
  gap: 8px;
  padding: 4px 0;
  font-size: 12px;
}

.percentile-label {
  color: var(--text-secondary, #86868b);
  display: flex;
  align-items: center;
  gap: 4px;
}

.percentile-track {
  position: relative;
  height: 6px;
  background: var(--bg-track, #e5e5ea);
  border-radius: 3px;
  overflow: visible;
}

.percentile-fill {
  height: 100%;
  border-radius: 3px;
  transition: width 0.3s ease;
}

.percentile-marker {
  position: absolute;
  top: 50%;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: #fff;
  border: 2px solid currentColor;
  transform: translate(-50%, -50%);
  transition: left 0.3s ease;
}

.percentile-low .percentile-fill,
.percentile-low .percentile-marker {
  color: #34c759; /* 跌绿 */
}
.percentile-low .percentile-fill {
  background: #34c759;
}

.percentile-mid .percentile-fill,
.percentile-mid .percentile-marker {
  color: #86868b; /* 中灰 */
}
.percentile-mid .percentile-fill {
  background: #86868b;
}

.percentile-high .percentile-fill,
.percentile-high .percentile-marker {
  color: #e2453c; /* 涨红 */
}
.percentile-high .percentile-fill {
  background: #e2453c;
}

.percentile-value {
  text-align: right;
  color: var(--text-primary, #1d1d1f);
  font-variant-numeric: tabular-nums;
}

.percentile-none .percentile-value {
  color: var(--text-secondary, #86868b);
}

.benchmark-default-tag {
  display: inline-block;
  font-size: 10px;
  padding: 1px 4px;
  border-radius: 3px;
  background: var(--bg-track, #e5e5ea);
  color: var(--text-secondary, #86868b);
}

.percentile-disclaimer {
  margin-top: 6px;
  font-size: 11px;
  color: var(--text-secondary, #86868b);
  text-align: center;
}

/* 深色模式 */
@media (prefers-color-scheme: dark) {
  .percentile-track {
    background: #3a3a3c;
  }
  .percentile-marker {
    background: #1c1c1e;
  }
  .benchmark-default-tag {
    background: #3a3a3c;
  }
}
```

- [ ] **Step 2: 构建检查**

Run: `npm run build`
Expected: 构建成功(或 `npx tsc --noEmit && npx vite build`)

- [ ] **Step 3: 手动验收(若有 dev 环境)**

Run: `npm run tauri dev`
验收点:
1. 打开任一基金详情,走势图下方出现「价格分位」区块
2. 切换窗口(1月/3月/1年/全部),分位数值随之变化
3. 大盘行显示基准名称;普通混合基金显示「沪深300 默认」标签
4. 名称含「创业板/科创/沪深300」的基金显示对应基准,无「默认」标签
5. 底部有「ⓘ 相对历史位置,非买卖建议」
6. 低/中/高位颜色正确(绿/灰/红)

- [ ] **Step 4: 运行全量测试最终确认**

Run: `npm test`
Expected: PASS(170+ 原有用例 + percentile 新用例)

- [ ] **Step 5: Commit**

```bash
git add src/index.css
git commit -m "style(percentile): 分位条样式(低绿中灰高红 + 深色模式)

配色与项目涨红跌绿一致。默认基准 tag 灰色提示。底部免责声明居中。"
```

---

## Self-Review

**Spec 覆盖检查:**
- §2 目标(双维度分位 + 联动窗口)→ Task 1,4,5 ✓
- §3 算法(min-max 百分位 + 三档)→ Task 1 ✓
- §4 基准匹配(10规则 + 默认回退)→ Task 1 `resolveBenchmark` ✓
- §4.2 基准透明度(显示名称 + 默认标注)→ Task 4 `PercentileBar` ✓
- §5.1 指数 K 线扩容 → Task 3 ✓
- §5.2 基金类型持久化 → Task 2 ✓
- §5.3 持仓局限(不依赖持仓)→ Task 1 基准用 name/type 不用持仓 ✓
- §6.1 位置(走势图下方)→ Task 5 ✓
- §6.3 状态降级(数据不足/无波动/请求失败)→ Task 1 + Task 4 ✓
- §6.4 诚实性(非买卖建议 + 默认标注)→ Task 4 ✓
- §7.1 新增文件 → Task 1,4 ✓
- §7.2 改动文件 → Task 2,3,5,6 ✓

**无占位符检查:** 所有步骤含完整代码、精确文件路径、确切命令。无 TBD/TODO/"类似上文"。

**类型一致性检查:**
- `pricePercentile(points: NetWorthPoint[])` — Task 1 定义,Task 4/5 调用 ✓
- `percentileBand(pct: number | null)` — 定义与调用一致 ✓
- `resolveBenchmark(name, type?)` — Task 1 定义,Task 4 调用 `resolveBenchmark(fund.name, fundType)` ✓
- `windowToKlineLimit(range: PercentileRange)` — 一致 ✓
- `PercentileRange` — Task 1 导出,Task 4/5 导入 ✓
- `fetchIndexDetails` 第三参数 `klineLimit` — Task 3 定义,Task 4 用单只 `fetchIndexDetail`(已有 klineLimit 参数)✓

**范围检查:** 单一功能(价格分位),一个 spec,一个 plan,无需分解。
