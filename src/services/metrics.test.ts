// metrics 纯函数冒烟测试(功能③/②)
// 完整边界测试交给测试 agent,这里只覆盖 happy path + 关键边界
import { describe, it, expect } from "vitest";
import {
  periodReturn,
  maxDrawdown,
  rangeExtremes,
  estimateDeviation,
  accuracyStats,
} from "./metrics";
import type { NetWorthPoint } from "../types/fund";
import type { EstimateSnapshot } from "../store/fundStore";

function mkPt(x: number, y: number, er = 0): NetWorthPoint {
  return { x, y, equityReturn: er };
}

describe("periodReturn 区间累计收益", () => {
  it("1→1.1 涨 10%", () => {
    const pts = [mkPt(1, 1.0), mkPt(2, 1.1)];
    expect(periodReturn(pts)).toBeCloseTo(10, 5);
  });
  it("1→0.9 跌 10%", () => {
    const pts = [mkPt(1, 1.0), mkPt(2, 0.9)];
    expect(periodReturn(pts)).toBeCloseTo(-10, 5);
  });
  it("点数 < 2 返回 null", () => {
    expect(periodReturn([])).toBeNull();
    expect(periodReturn([mkPt(1, 1)])).toBeNull();
  });
  it("首点为 0 返回 null(避免除零)", () => {
    expect(periodReturn([mkPt(1, 0), mkPt(2, 1)])).toBeNull();
  });
});

describe("maxDrawdown 最大回撤", () => {
  it("先涨后跌:1→2→1 最大回撤 -50%", () => {
    const pts = [mkPt(1, 1), mkPt(2, 2), mkPt(3, 1)];
    expect(maxDrawdown(pts)).toBeCloseTo(-50, 5);
  });
  it("单调上涨无回撤返回 0", () => {
    const pts = [mkPt(1, 1), mkPt(2, 2), mkPt(3, 3)];
    expect(maxDrawdown(pts)).toBe(0);
  });
  it("始终 <= 0", () => {
    const pts = [mkPt(1, 1), mkPt(2, 2), mkPt(3, 1.5)];
    const dd = maxDrawdown(pts)!;
    expect(dd).toBeLessThanOrEqual(0);
  });
  it("点数 < 2 返回 null", () => {
    expect(maxDrawdown([mkPt(1, 1)])).toBeNull();
  });
});

describe("rangeExtremes 区间极值", () => {
  it("返回 max/min", () => {
    const pts = [mkPt(1, 1), mkPt(2, 3), mkPt(3, 2)];
    expect(rangeExtremes(pts)).toEqual({ max: 3, min: 1 });
  });
  it("空数组返回 null", () => {
    expect(rangeExtremes([])).toBeNull();
  });
});

describe("estimateDeviation 单条偏差", () => {
  it("actual - est", () => {
    const snap: EstimateSnapshot = {
      date: "2026-07-23",
      estGszl: 1.0,
      estGsz: 1.01,
      actualReturn: 1.5,
    };
    expect(estimateDeviation(snap)).toBeCloseTo(0.5, 5);
  });
  it("actual 缺失返回 null", () => {
    const snap: EstimateSnapshot = {
      date: "2026-07-23",
      estGszl: 1.0,
      estGsz: 1.01,
    };
    expect(estimateDeviation(snap)).toBeNull();
  });
});

describe("accuracyStats 估算准确度统计", () => {
  it("多快照取均值/最大值", () => {
    const history: EstimateSnapshot[] = [
      { date: "d1", estGszl: 1.0, estGsz: 1.01, actualReturn: 1.5 }, // dev=0.5
      { date: "d2", estGszl: 2.0, estGsz: 2.02, actualReturn: 1.0 }, // dev=1.0
    ];
    const s = accuracyStats(history)!;
    expect(s.count).toBe(2);
    expect(s.meanAbsDev).toBeCloseTo(0.75, 5);
    expect(s.maxAbsDev).toBeCloseTo(1.0, 5);
  });
  it("空或无 actual 返回 null", () => {
    expect(accuracyStats([])).toBeNull();
    expect(
      accuracyStats([{ date: "d1", estGszl: 1.0, estGsz: 1.01 }])
    ).toBeNull();
  });
});
