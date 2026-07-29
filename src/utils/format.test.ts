import { describe, it, expect } from "vitest";
import { dataLabel, formatTrayTitleNamed } from "./format";

// 用固定的"现在"时间戳传给 dataLabel,避免依赖真实当前日期
const NOW_728 = new Date(2026, 6, 28, 21, 0).getTime(); // 2026-07-28 21:00
const DAY = 86400000;

describe("dataLabel 数据来源标签", () => {
  it("isEstimate=true 永远返回 估(不论数据日期)", () => {
    expect(dataLabel(true, NOW_728, NOW_728)).toBe("估");
    expect(dataLabel(true, NOW_728 - DAY, NOW_728)).toBe("估");
    expect(dataLabel(true, new Date(2020, 0, 1).getTime(), NOW_728)).toBe("估");
  });

  it("isEstimate=false + 数据日期是今天 → 实·今", () => {
    // 数据日期 = 今天(同一日,不同时刻)
    const sameDayMorning = new Date(2026, 6, 28, 9, 0).getTime();
    expect(dataLabel(false, sameDayMorning, NOW_728)).toBe("实·今");
  });

  it("isEstimate=false + 数据日期是昨天 → 实·昨", () => {
    expect(dataLabel(false, NOW_728 - DAY, NOW_728)).toBe("实·昨");
  });

  it("isEstimate=false + 数据日期更早 → 实·昨", () => {
    expect(dataLabel(false, NOW_728 - 8 * DAY, NOW_728)).toBe("实·昨");
    expect(dataLabel(false, new Date(2025, 0, 1).getTime(), NOW_728)).toBe("实·昨");
  });

  it("跨月边界:今天是 8/1,数据 7/31 → 实·昨", () => {
    const aug1 = new Date(2026, 7, 1, 10, 0).getTime();
    const jul31 = new Date(2026, 6, 31, 10, 0).getTime();
    expect(dataLabel(false, jul31, aug1)).toBe("实·昨");
  });

  it("跨年边界:今天是 2027/1/1,数据 2026/12/31 → 实·昨", () => {
    const jan1_2027 = new Date(2027, 0, 1, 10, 0).getTime();
    const dec31_2026 = new Date(2026, 11, 31, 10, 0).getTime();
    expect(dataLabel(false, dec31_2026, jan1_2027)).toBe("实·昨");
  });

  it("不传 nowTs 时用真实当前时间(不报错)", () => {
    // 仅验证不抛错
    expect(["估", "实·今", "实·昨"]).toContain(dataLabel(false, Date.now()));
  });
});

describe("formatTrayTitleNamed 状态栏标题", () => {
  it("估值带 估 标记,不含 实", () => {
    const t = formatTrayTitleNamed("华夏成长", 1.5, 2.5, true);
    expect(t).toContain("估");
    expect(t).not.toContain("实");
  });

  it("非估值带 实 标记,不含 估", () => {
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
