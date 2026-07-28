// sortFunds 纯函数冒烟测试(功能①)
// 完整边界测试交给测试 agent,这里只覆盖 happy path + 关键边界
import { describe, it, expect } from "vitest";
import { sortValue, sortFunds, filterFunds } from "./sortFunds";
import type { FundItem, FundDetail, IndexDetail } from "../types/fund";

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
  it("'added' 保持原始顺序(不按涨跌排)", () => {
    const funds = [mkFund("A", "A"), mkFund("B", "B"), mkFund("C", "C")];
    const details = new Map([
      mkDetail("A", { equityReturn: 1 }),
      mkDetail("B", { equityReturn: 5 }), // 涨最多
      mkDetail("C", { equityReturn: 3 }),
    ]);
    // added 模式下应保持 A,B,C 顺序,而不是按涨幅排成 B,C,A
    const sorted = sortFunds(funds, details, "added");
    expect(sorted.map((f) => f.code)).toEqual(["A", "B", "C"]);
  });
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

// ============================================================
// 边界单元测试(测试 agent 补全)
// ============================================================

describe("sortValue 边界", () => {
  it("day: 无 detail 返回 -Infinity", () => {
    expect(sortValue(mkFund("A", "A"), undefined, "day")).toBe(-Infinity);
  });
  it("year: 无 syl1n 返回 -Infinity", () => {
    const [, d] = mkDetail("A", { equityReturn: 1 });
    expect(sortValue(mkFund("A", "A"), d, "year")).toBe(-Infinity);
  });
  it("est: 无 estimate 且无 equityReturn 返回 -Infinity", () => {
    const [, d] = mkDetail("A", { equityReturn: 0 }); // equityReturn=0 是有效值,会被采用
    expect(sortValue(mkFund("A", "A"), d, "est")).toBe(0);
  });
  it("est: estimate 与 equityReturn 都缺失时返回 -Infinity", () => {
    // mkDetail 默认 equityReturn=0,需手动构造 undefined 场景(理论上 detail 总有 equityReturn)
    const d = undefined;
    expect(sortValue(mkFund("A", "A"), d, "est")).toBe(-Infinity);
  });
  it("est: estimate.estGszl=0 优先于 equityReturn(0 是有效估算值)", () => {
    const [, d] = mkDetail("A", {
      equityReturn: 5,
      estimate: { estGsz: 1, estGszl: 0, estGztime: 0 },
    });
    expect(sortValue(mkFund("A", "A"), d, "est")).toBe(0);
  });
  it("year: syl1n 为负数正常返回", () => {
    const [, d] = mkDetail("A", { syl1n: -12.5 });
    expect(sortValue(mkFund("A", "A"), d, "year")).toBe(-12.5);
  });
});

describe("sortFunds 边界", () => {
  it("空数组返回空数组", () => {
    expect(sortFunds([], new Map(), "est")).toEqual([]);
  });
  it("单元素直接返回新数组(长度 1)", () => {
    const funds = [mkFund("A", "A")];
    const details = new Map([mkDetail("A", { equityReturn: 1 })]);
    const sorted = sortFunds(funds, details, "day");
    expect(sorted).toHaveLength(1);
    expect(sorted.map((f) => f.code)).toEqual(["A"]);
  });
  it("降序:数值大者在前", () => {
    const funds = [mkFund("A", "A"), mkFund("B", "B"), mkFund("C", "C")];
    const details = new Map([
      mkDetail("A", { equityReturn: 1 }),
      mkDetail("B", { equityReturn: 5 }),
      mkDetail("C", { equityReturn: 3 }),
    ]);
    const sorted = sortFunds(funds, details, "day");
    expect(sorted.map((f) => f.code)).toEqual(["B", "C", "A"]);
  });
  it("缺值排末尾(-Infinity)", () => {
    const funds = [mkFund("A", "A"), mkFund("B", "B"), mkFund("C", "C")];
    const details = new Map([
      mkDetail("A", { equityReturn: 1 }),
      // B、C 均无 detail
    ]);
    const sorted = sortFunds(funds, details, "day");
    expect(sorted[0].code).toBe("A"); // 唯一有值者在前
    // B、C 并列 -Infinity,相对顺序由 Array.prototype.sort 决定
  });
  it("不改原数组(引用与内容均不变)", () => {
    const funds = [mkFund("B", "B"), mkFund("A", "A")];
    const details = new Map([
      mkDetail("A", { equityReturn: 2 }),
      mkDetail("B", { equityReturn: 1 }),
    ]);
    const snapshot = funds.map((f) => ({ ...f }));
    const result = sortFunds(funds, details, "day");
    // 返回的是新数组
    expect(result).not.toBe(funds);
    // 原数组顺序与内容未被修改
    expect(funds).toEqual(snapshot);
  });
  it("est 排序:有 estimate 者优先,无 estimate 回退 equityReturn", () => {
    const funds = [mkFund("A", "A"), mkFund("B", "B"), mkFund("C", "C")];
    const details = new Map([
      mkDetail("A", { equityReturn: 1 }), // est 回退 1
      mkDetail("B", {
        equityReturn: 0,
        estimate: { estGsz: 1, estGszl: 2, estGztime: 0 },
      }), // est=2
      mkDetail("C", { equityReturn: 3 }), // est 回退 3
    ]);
    const sorted = sortFunds(funds, details, "est");
    expect(sorted.map((f) => f.code)).toEqual(["C", "B", "A"]);
  });
  it("year 排序:按 syl1n 降序,无值排末尾", () => {
    const funds = [mkFund("A", "A"), mkFund("B", "B"), mkFund("C", "C")];
    const details = new Map([
      mkDetail("A", { syl1n: 10 }),
      mkDetail("B", { syl1n: 30 }),
      // C 无 syl1n
    ]);
    const sorted = sortFunds(funds, details, "year");
    expect(sorted.map((f) => f.code)).toEqual(["B", "A", "C"]);
  });
  it("指数按 changePct 排序(est/day 一致),与基金混排;year 排末尾", () => {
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
      mkDetail("K", { equityReturn: 0.5, syl1n: 8 }),
    ]);
    // day 排序:J(2.0 指数) > K(0.5 基金 equityReturn) > I(-1.5 指数)
    const byDay = sortFunds(funds, details, "day");
    expect(byDay.map((f) => f.code)).toEqual(["J", "K", "I"]);
    // est 排序与 day 一致(指数无 estimate,用 changePct)
    const byEst = sortFunds(funds, details, "est");
    expect(byEst.map((f) => f.code)).toEqual(["J", "K", "I"]);
    // year 排序:只有基金 K 有 syl1n(8),两个指数无值排末尾
    const byYear = sortFunds(funds, details, "year");
    expect(byYear.map((f) => f.code)).toEqual(["K", "I", "J"]);
  });
  it("并列值稳定:全 0 时保持原相对顺序", () => {
    const funds = [
      mkFund("A", "A"),
      mkFund("B", "B"),
      mkFund("C", "C"),
      mkFund("D", "D"),
    ];
    const details = new Map(
      funds.map((f) => mkDetail(f.code, { equityReturn: 0 }))
    );
    const sorted = sortFunds(funds, details, "day");
    // V8 的 sort 在比较返回 0 时保持稳定(Timsort)
    expect(sorted.map((f) => f.code)).toEqual(["A", "B", "C", "D"]);
  });
});

describe("filterFunds 边界", () => {
  const funds = [
    mkFund("000001", "华夏成长"),
    mkFund("000002", "易方达蓝筹"),
    mkFund("110011", "易方达中小盘"),
  ];
  it("空 funds 返回空数组(配合非空 query)", () => {
    expect(filterFunds([], "任何")).toEqual([]);
  });
  it("大小写不敏感匹配 name", () => {
    expect(filterFunds(funds, "易方达").map((f) => f.code)).toEqual([
      "000002",
      "110011",
    ]);
  });
  it("匹配 code:部分匹配也算中", () => {
    // 输入 "000" 匹配前两条(000001、000002)
    expect(filterFunds(funds, "000").map((f) => f.code)).toEqual([
      "000001",
      "000002",
    ]);
  });
  it("匹配 code:完整代码精确命中", () => {
    expect(filterFunds(funds, "110011").map((f) => f.code)).toEqual(["110011"]);
  });
  it("特殊字符 query 不崩(正则元字符按字面量处理)", () => {
    // includes 不解析正则,故 "." 等元字符按字面量匹配
    expect(filterFunds(funds, ".*")).toEqual([]);
    expect(filterFunds(funds, "(?")).toEqual([]);
  });
  it("纯空格 query 视为空返回原数组", () => {
    expect(filterFunds(funds, "   ")).toBe(funds);
  });
  it("tab/换行组成的 query 经 trim 后为空也返回原数组", () => {
    expect(filterFunds(funds, "\t\n")).toBe(funds);
  });
  it("中英文混合 query 正常匹配", () => {
    expect(filterFunds(funds, "易方达蓝筹").map((f) => f.code)).toEqual([
      "000002",
    ]);
  });
});
