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
      parseIndexQuote(
        {
          rc: 100,
          data: {
            f43: 1, f44: 1, f45: 1, f46: 1, f47: 0, f48: 0,
            f57: "X", f58: "X", f170: 0,
          },
        },
        "9.BAD"
      )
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
    const expected = ((3876.78 - 3867.03) / 3867.03) * 100;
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
    expect(d.getMonth()).toBe(6); // 7月 (0-indexed)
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
