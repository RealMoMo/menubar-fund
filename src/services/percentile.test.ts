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
    const pts = [mkPt(1, 1), mkPt(2, 2), mkPt(3, 1.5)];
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
