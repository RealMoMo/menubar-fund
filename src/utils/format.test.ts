import { describe, it, expect, afterEach } from "vitest";
import { dataLabel, formatTrayTitleNamed } from "./format";

// dataLabel 依赖"今天"判断,需 mock 当前日期
function setMockNow(ms: number) {
  const RealDate = Date;
  const fixed = new RealDate(ms);
  // @ts-expect-error mock
  global.Date = class extends RealDate {
    constructor(...args: unknown[]) {
      // @ts-expect-error forward
      super(...(args.length === 0 ? [fixed] : args));
    }
    static now() {
      return fixed.getTime();
    }
  };
  return () => {
    // @ts-expect-error restore
    global.Date = RealDate;
  };
}

describe("dataLabel 数据来源标签", () => {
  let restore: () => void;
  afterEach(() => restore?.());

  it("isEstimate=true 永远返回 估", () => {
    restore = setMockNow(new Date(2026, 6, 28, 10, 0).getTime());
    // 不论日期
    expect(dataLabel(true, new Date(2026, 6, 28).getTime())).toBe("估");
    expect(dataLabel(true, new Date(2026, 6, 27).getTime())).toBe("估");
    expect(dataLabel(true, new Date(2020, 0, 1).getTime())).toBe("估");
  });

  it("isEstimate=false + 数据日期是今天 → 实·今", () => {
    restore = setMockNow(new Date(2026, 6, 28, 21, 0).getTime()); // 7/28 晚 9 点
    expect(dataLabel(false, new Date(2026, 6, 28).getTime())).toBe("实·今");
  });

  it("isEstimate=false + 数据日期是昨天 → 实·昨", () => {
    restore = setMockNow(new Date(2026, 6, 28, 10, 0).getTime()); // 今天 7/28
    expect(dataLabel(false, new Date(2026, 6, 27).getTime())).toBe("实·昨");
  });

  it("isEstimate=false + 数据日期是更早 → 实·昨", () => {
    restore = setMockNow(new Date(2026, 6, 28, 10, 0).getTime());
    expect(dataLabel(false, new Date(2026, 6, 20).getTime())).toBe("实·昨");
    expect(dataLabel(false, new Date(2025, 0, 1).getTime())).toBe("实·昨");
  });

  it("跨月边界:今天是 8/1,数据 7/31 → 实·昨", () => {
    restore = setMockNow(new Date(2026, 7, 1, 10, 0).getTime()); // 8/1
    expect(dataLabel(false, new Date(2026, 6, 31).getTime())).toBe("实·昨");
  });

  it("跨年边界:今天是 2027/1/1,数据 2026/12/31 → 实·昨", () => {
    restore = setMockNow(new Date(2027, 0, 1, 10, 0).getTime());
    expect(dataLabel(false, new Date(2026, 11, 31).getTime())).toBe("实·昨");
  });
});

describe("formatTrayTitleNamed 状态栏标题", () => {
  it("估值带 估 标记", () => {
    const t = formatTrayTitleNamed("华夏成长", 1.5, 2.5, true);
    expect(t).toContain("估");
    expect(t).not.toContain("实");
  });

  it("非估值带 实 标记", () => {
    const t = formatTrayTitleNamed("华夏成长", 1.5, 2.5, false);
    expect(t).toContain("实");
    expect(t).not.toContain("估");
  });

  it("涨为 ↑ 跌为 ↓ 平为 —", () => {
    expect(formatTrayTitleNamed("A", 1, 1.5)).toContain("↑");
    expect(formatTrayTitleNamed("A", 1, -1.5)).toContain("↓");
    expect(formatTrayTitleNamed("A", 1, 0)).toContain("—");
  });
});
