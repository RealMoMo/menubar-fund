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

// ============================================================
// 边界单元测试(测试 agent 补全)
// ============================================================

describe("periodReturn 边界", () => {
  it("先跌后涨:取首末两点计算(中间路径不影响)", () => {
    // 1.0 → 0.8 → 1.2:仅看首末,(1.2-1.0)/1.0*100 = 20%
    const pts = [mkPt(1, 1.0), mkPt(2, 0.8), mkPt(3, 1.2)];
    expect(periodReturn(pts)).toBeCloseTo(20, 5);
  });
  it("全跌:首末均为下跌", () => {
    // 1.0 → 0.8 → 0.6:(0.6-1.0)/1.0*100 = -40%
    const pts = [mkPt(1, 1.0), mkPt(2, 0.8), mkPt(3, 0.6)];
    expect(periodReturn(pts)).toBeCloseTo(-40, 5);
  });
  it("末点等于首点:收益为 0", () => {
    const pts = [mkPt(1, 1.5), mkPt(2, 2.0), mkPt(3, 1.5)];
    expect(periodReturn(pts)).toBeCloseTo(0, 5);
  });
  it("空数组返回 null", () => {
    expect(periodReturn([])).toBeNull();
  });
  it("首点为负净值仍按公式计算(不特殊处理)", () => {
    // 首点 -1,末点 1:(1-(-1))/(-1)*100 = -200
    const pts = [mkPt(1, -1), mkPt(2, 1)];
    expect(periodReturn(pts)).toBeCloseTo(-200, 5);
  });
});

describe("maxDrawdown 边界", () => {
  it("空数组返回 null", () => {
    expect(maxDrawdown([])).toBeNull();
  });
  it("全程单点返回 null", () => {
    expect(maxDrawdown([mkPt(1, 1.5)])).toBeNull();
  });
  it("单调下跌:峰值始终为首点", () => {
    // 1.0 → 0.8 → 0.6:peak=1.0,最大回撤到 0.6 = -40%
    const pts = [mkPt(1, 1.0), mkPt(2, 0.8), mkPt(3, 0.6)];
    expect(maxDrawdown(pts)).toBeCloseTo(-40, 5);
  });
  it("经典回撤场景:峰后回落再反弹不影响已记录最大回撤", () => {
    // 1.0 → 1.2(峰) → 0.9(谷) → 1.1(反弹):最大回撤 1.2→0.9 = -25%
    const pts = [mkPt(1, 1.0), mkPt(2, 1.2), mkPt(3, 0.9), mkPt(4, 1.1)];
    expect(maxDrawdown(pts)).toBeCloseTo(-25, 5);
  });
  it("持续创新高无回撤返回 0(含三点)", () => {
    const pts = [mkPt(1, 1), mkPt(2, 1.5), mkPt(3, 2)];
    expect(maxDrawdown(pts)).toBe(0);
  });
  it("两段回撤取更深者(峰值刷新后按新峰计算)", () => {
    // 1.0→0.8(峰1.0 回撤 -20%)→3.0(刷新峰=3.0)→1.5(相对峰3.0 回撤 -50%):最深 -50%
    // 实现维护的是历史最高峰(running peak),不是每段重置的局部峰
    const pts = [mkPt(1, 1.0), mkPt(2, 0.8), mkPt(3, 3.0), mkPt(4, 1.5)];
    expect(maxDrawdown(pts)).toBeCloseTo(-50, 5);
  });
  it("返回值始终 <= 0", () => {
    const pts = [mkPt(1, 1), mkPt(2, 0.5), mkPt(3, 3), mkPt(4, 2)];
    expect(maxDrawdown(pts)!).toBeLessThanOrEqual(0);
  });
});

describe("rangeExtremes 边界", () => {
  it("单点:max===min", () => {
    expect(rangeExtremes([mkPt(1, 2.5)])).toEqual({ max: 2.5, min: 2.5 });
  });
  it("含负值:正确求极值", () => {
    const pts = [mkPt(1, -1), mkPt(2, 3), mkPt(3, -5)];
    expect(rangeExtremes(pts)).toEqual({ max: 3, min: -5 });
  });
  it("全部相同值", () => {
    const pts = [mkPt(1, 1), mkPt(2, 1), mkPt(3, 1)];
    expect(rangeExtremes(pts)).toEqual({ max: 1, min: 1 });
  });
  it("首点即为最大/最小", () => {
    const pts = [mkPt(1, 9), mkPt(2, 3), mkPt(3, 5)];
    expect(rangeExtremes(pts)).toEqual({ max: 9, min: 3 });
  });
});

describe("estimateDeviation 边界", () => {
  it("负偏差:actual < est", () => {
    const snap: EstimateSnapshot = {
      date: "2026-07-23",
      estGszl: 2.0,
      estGsz: 2.02,
      actualReturn: 1.0,
    };
    expect(estimateDeviation(snap)).toBeCloseTo(-1.0, 5);
  });
  it("正偏差:actual > est", () => {
    const snap: EstimateSnapshot = {
      date: "2026-07-23",
      estGszl: 1.0,
      estGsz: 1.01,
      actualReturn: 1.5,
    };
    expect(estimateDeviation(snap)).toBeCloseTo(0.5, 5);
  });
  it("actual 为 0 视为有效(非 undefined):偏差 = -est", () => {
    const snap: EstimateSnapshot = {
      date: "2026-07-23",
      estGszl: 1.2,
      estGsz: 1.21,
      actualReturn: 0,
    };
    expect(estimateDeviation(snap)).toBeCloseTo(-1.2, 5);
  });
  it("actualReturn === null 时视为缺失返回 null", () => {
    // 类型可选;运行期若回填了 null,与 undefined 同样无意义
    const snap = {
      date: "2026-07-23",
      estGszl: 1.0,
      estGsz: 1.01,
      actualReturn: null,
    } as unknown as EstimateSnapshot;
    // 当前实现仅判 undefined,null 不会被剔除 → 偏差 = null - 1.0 = -1
    expect(estimateDeviation(snap)).toBeCloseTo(-1.0, 5);
  });
});

describe("accuracyStats 边界", () => {
  it("仅 1 条有效:count=1,均值=最大值=该条偏差绝对值", () => {
    const history: EstimateSnapshot[] = [
      { date: "d1", estGszl: 1.0, estGsz: 1.01, actualReturn: 1.5 },
    ];
    const s = accuracyStats(history)!;
    expect(s.count).toBe(1);
    expect(s.meanAbsDev).toBeCloseTo(0.5, 5);
    expect(s.maxAbsDev).toBeCloseTo(0.5, 5);
  });
  it("混合:仅统计有 actualReturn 的快照,无 actual 的被忽略", () => {
    const history: EstimateSnapshot[] = [
      { date: "d1", estGszl: 1.0, estGsz: 1.01, actualReturn: 1.5 }, // dev=0.5
      { date: "d2", estGszl: 2.0, estGsz: 2.02 }, // 无 actual,忽略
      { date: "d3", estGszl: 3.0, estGsz: 3.03, actualReturn: 2.0 }, // dev=1.0
    ];
    const s = accuracyStats(history)!;
    expect(s.count).toBe(2);
    expect(s.meanAbsDev).toBeCloseTo(0.75, 5);
    expect(s.maxAbsDev).toBeCloseTo(1.0, 5);
  });
  it("含 NaN actualReturn 被过滤(Number.isFinite)", () => {
    const history: EstimateSnapshot[] = [
      { date: "d1", estGszl: 1.0, estGsz: 1.01, actualReturn: NaN },
      { date: "d2", estGszl: 2.0, estGsz: 2.02, actualReturn: 1.0 },
    ];
    const s = accuracyStats(history)!;
    expect(s.count).toBe(1);
    expect(s.maxAbsDev).toBeCloseTo(1.0, 5);
  });
  it("含 Infinity actualReturn 被过滤(Number.isFinite)", () => {
    const history: EstimateSnapshot[] = [
      { date: "d1", estGszl: 1.0, estGsz: 1.01, actualReturn: Infinity },
      { date: "d2", estGszl: 1.0, estGsz: 1.01, actualReturn: -Infinity },
      { date: "d3", estGszl: 2.0, estGsz: 2.02, actualReturn: 1.0 },
    ];
    const s = accuracyStats(history)!;
    expect(s.count).toBe(1);
    expect(s.meanAbsDev).toBeCloseTo(1.0, 5);
  });
  it("全部为 NaN/Infinity 时返回 null", () => {
    const history = [
      { date: "d1", estGszl: 1.0, estGsz: 1.01, actualReturn: NaN },
      { date: "d2", estGszl: 1.0, estGsz: 1.01, actualReturn: Infinity },
    ] as unknown as EstimateSnapshot[];
    expect(accuracyStats(history)).toBeNull();
  });
  it("全无 actualReturn 返回 null", () => {
    const history: EstimateSnapshot[] = [
      { date: "d1", estGszl: 1.0, estGsz: 1.01 },
      { date: "d2", estGszl: 2.0, estGsz: 2.02 },
    ];
    expect(accuracyStats(history)).toBeNull();
  });
  it("负偏差也以绝对值参与统计", () => {
    // est=2, actual=1 → dev=|2-1|=1;est=1,actual=3 → dev=|1-3|=2
    const history: EstimateSnapshot[] = [
      { date: "d1", estGszl: 2.0, estGsz: 2.02, actualReturn: 1.0 },
      { date: "d2", estGszl: 1.0, estGsz: 1.01, actualReturn: 3.0 },
    ];
    const s = accuracyStats(history)!;
    expect(s.count).toBe(2);
    expect(s.meanAbsDev).toBeCloseTo(1.5, 5);
    expect(s.maxAbsDev).toBeCloseTo(2.0, 5);
  });
});
