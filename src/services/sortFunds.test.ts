// sortFunds 纯函数冒烟测试(功能①)
// 完整边界测试交给测试 agent,这里只覆盖 happy path + 关键边界
import { describe, it, expect } from "vitest";
import { sortValue, sortFunds, filterFunds } from "./sortFunds";
import type { FundItem, FundDetail } from "../types/fund";

function mkFund(code: string, name: string): FundItem {
  return { code, name, addedAt: 0 };
}
function mkDetail(
  code: string,
  over: Partial<FundDetail> = {}
): [string, FundDetail] {
  return [
    code,
    {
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

describe("sortValue 取排序数值", () => {
  it("est: 优先 estimate.estGszl", () => {
    const [, d] = mkDetail("A", {
      equityReturn: 1,
      estimate: { estGsz: 1, estGszl: 3, estGztime: 0 },
    });
    expect(sortValue(mkFund("A", "A"), d, "est")).toBe(3);
  });
  it("est: 无 estimate 回退 equityReturn", () => {
    const [, d] = mkDetail("A", { equityReturn: 2 });
    expect(sortValue(mkFund("A", "A"), d, "est")).toBe(2);
  });
  it("year: 取 syl1n", () => {
    const [, d] = mkDetail("A", { syl1n: 12.5 });
    expect(sortValue(mkFund("A", "A"), d, "year")).toBe(12.5);
  });
  it("无值返回 -Infinity", () => {
    expect(sortValue(mkFund("A", "A"), undefined, "day")).toBe(-Infinity);
  });
});

describe("sortFunds 排序", () => {
  it("降序,缺值排末尾", () => {
    const funds = [mkFund("A", "A"), mkFund("B", "B"), mkFund("C", "C")];
    const details = new Map([
      mkDetail("A", { equityReturn: 1 }),
      mkDetail("B", { equityReturn: 3 }),
      // C 无详情
    ]);
    const sorted = sortFunds(funds, details, "day");
    expect(sorted.map((f) => f.code)).toEqual(["B", "A", "C"]);
  });
  it("不改原数组", () => {
    const funds = [mkFund("A", "A"), mkFund("B", "B")];
    const details = new Map([
      mkDetail("A", { equityReturn: 1 }),
      mkDetail("B", { equityReturn: 2 }),
    ]);
    sortFunds(funds, details, "day");
    expect(funds.map((f) => f.code)).toEqual(["A", "B"]);
  });
});

describe("filterFunds 过滤", () => {
  const funds = [
    mkFund("000001", "华夏成长"),
    mkFund("000002", "易方达蓝筹"),
    mkFund("110011", "易方达中小盘"),
  ];
  it("空 query 返回原数组", () => {
    expect(filterFunds(funds, "")).toBe(funds);
    expect(filterFunds(funds, "   ")).toBe(funds);
  });
  it("按名称过滤(大小写不敏感)", () => {
    expect(filterFunds(funds, "易方达").map((f) => f.code)).toEqual([
      "000002",
      "110011",
    ]);
  });
  it("按代码过滤", () => {
    expect(filterFunds(funds, "000001").map((f) => f.code)).toEqual(["000001"]);
  });
  it("无匹配返回空数组", () => {
    expect(filterFunds(funds, "不存在")).toEqual([]);
  });
});
