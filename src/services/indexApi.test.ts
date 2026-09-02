import { describe, it, expect } from "vitest";
import {
  parseTencentQuote,
  parseTencentQuotes,
  parseTencentKlines,
  calcReturn1y,
  PRESET_INDICES,
} from "./indexApi";
import { FundNotFoundError } from "../types/fund";
import type { IndexKlinePoint } from "../types/fund";
import quoteText from "./__fixtures__/index_quote_sh000001.txt?raw";
import klineRaw from "./__fixtures__/index_kline_sh000001.json";

describe("parseTencentQuote", () => {
  it("正常解析所有字段", () => {
    const q = parseTencentQuote(quoteText, "sh000001");
    expect(q.name).toBe("上证指数");
    expect(q.price).toBe(3813.31);
    expect(q.changePct).toBe(-1.16);
    expect(q.open).toBe(3823.13);
    expect(q.high).toBe(3844.01);
    expect(q.low).toBe(3797.37);
    // [3]=最新价3813.31 [4]=昨收3858.25 [5]=今开3823.13
  });

  it("quoteTime 解析为时间戳(20260728153720)", () => {
    const q = parseTencentQuote(quoteText, "sh000001");
    const d = new Date(q.quoteTime);
    expect(d.getFullYear()).toBe(2026);
    expect(d.getMonth()).toBe(6); // 7月
    expect(d.getDate()).toBe(28);
    expect(d.getHours()).toBe(15);
    expect(d.getMinutes()).toBe(37);
  });

  it("secid 不存在抛 FundNotFoundError", () => {
    expect(() => parseTencentQuote(quoteText, "sh999999")).toThrow(FundNotFoundError);
  });

  it("空文本抛 FundNotFoundError", () => {
    expect(() => parseTencentQuote("", "sh000001")).toThrow(FundNotFoundError);
  });

  it("涨跌幅为 0 时正常返回(不 NaN)", () => {
    // 构造一个涨跌幅字段为 0 的响应(字段索引: [3]最新价 [5]今开 [30]时间 [32]涨跌幅)
    const fields = new Array(40).fill("0");
    fields[1] = "测试指数";
    fields[3] = "100.5";
    fields[5] = "100";
    fields[30] = "20260728150000";
    fields[32] = "0.00";
    const text = `v_test000="${fields.join("~")}";`;
    const q = parseTencentQuote(text, "test000");
    expect(q.changePct).toBe(0);
    expect(q.price).toBe(100.5);
  });
});

describe("parseTencentQuotes 批量", () => {
  it("一次解析多个 secid,缺失的不抛但不出现在结果里", () => {
    const multi = `
      v_sh000001="1~上证指数~000001~3813.31~3858.25~3823.13~${"0~".repeat(23)}~20260728150000~-1~-0.05~3850~3800~";
      v_sz399001="51~深证成指~399001~13664.8~14148~13664~${"0~".repeat(23)}~20260728150000~-3~-2.5~13700~13600~";
    `;
    const map = parseTencentQuotes(multi, ["sh000001", "sz399001", "sh999999"]);
    expect(map.size).toBe(2);
    expect(map.has("sh000001")).toBe(true);
    expect(map.has("sz399001")).toBe(true);
    expect(map.has("sh999999")).toBe(false); // 缺失的不在结果里
  });

  it("空 secids 返回空 map", () => {
    expect(parseTencentQuotes("anything", []).size).toBe(0);
  });
});

describe("parseTencentKlines", () => {
  it("正常解析 5 根日K,首根 equityReturn=0", () => {
    const pts = parseTencentKlines(klineRaw, "sh000001");
    expect(pts).toHaveLength(5);
    expect(pts[0].y).toBe(3867.03);
    expect(pts[0].equityReturn).toBe(0);
  });

  it("第二根 equityReturn = (3876.78-3867.03)/3867.03*100", () => {
    const pts = parseTencentKlines(klineRaw, "sh000001");
    const expected = ((3876.78 - 3867.03) / 3867.03) * 100;
    expect(pts[1].equityReturn).toBeCloseTo(expected, 5);
    expect(pts[1].equityReturn).toBeGreaterThan(0);
  });

  it("最后一根(下跌)equityReturn 为负", () => {
    const pts = parseTencentKlines(klineRaw, "sh000001");
    // 07-27 收 3858.25, 07-28 收 3813.31 → 跌
    expect(pts[4].equityReturn).toBeLessThan(0);
    expect(pts[4].y).toBe(3813.31);
  });

  it("x 为当日零点时间戳", () => {
    const pts = parseTencentKlines(klineRaw, "sh000001");
    const d = new Date(pts[0].x);
    expect(d.getFullYear()).toBe(2026);
    expect(d.getMonth()).toBe(6);
    expect(d.getDate()).toBe(22);
    expect(d.getHours()).toBe(0);
  });

  it("data 缺失或 code!=0 返回空数组(降级)", () => {
    expect(parseTencentKlines({ code: 1, data: {} }, "sh000001")).toEqual([]);
    expect(parseTencentKlines({ code: 0, data: {} }, "sh000001")).toEqual([]);
    expect(parseTencentKlines({ code: 0, data: { other: { day: [] } } }, "sh000001")).toEqual([]);
  });

  it("行格式异常被跳过", () => {
    const raw = {
      code: 0,
      data: { sh000001: { day: [["bad"], ["2026-07-28", "100", "100.5", "101", "99", "1"]] } },
    };
    const pts = parseTencentKlines(raw, "sh000001");
    expect(pts).toHaveLength(1);
    expect(pts[0].y).toBe(100.5);
  });
});

describe("PRESET_INDICES 预设清单", () => {
  it("共 13 个指数", () => {
    expect(PRESET_INDICES).toHaveLength(13);
  });

  it("分三个市场", () => {
    const a = PRESET_INDICES.filter((p) => p.market === "A股").length;
    const hk = PRESET_INDICES.filter((p) => p.market === "港股").length;
    const us = PRESET_INDICES.filter((p) => p.market === "美股").length;
    expect(a).toBe(8);
    expect(hk).toBe(2);
    expect(us).toBe(3);
  });

  it("secid 无重复", () => {
    const secids = PRESET_INDICES.map((p) => p.secid);
    expect(new Set(secids).size).toBe(secids.length);
  });

  it("覆盖关键指数", () => {
    const names = PRESET_INDICES.map((p) => p.name);
    expect(names).toContain("上证指数");
    expect(names).toContain("恒生科技");
    expect(names).toContain("标普500");
    expect(names).toContain("纳斯达克");
  });
});

const NOW = new Date("2026-08-13T12:00:00").getTime();
function kp(date: string, close: number): IndexKlinePoint {
  const [y, m, d] = date.split("-").map(Number);
  return { x: new Date(y, m - 1, d).getTime(), y: close, equityReturn: 0 };
}

describe("calcReturn1y 由日K推算近一年涨跌幅", () => {
  it("用一年前(稍早最近交易日)的点位为基准", () => {
    // 一年前 ≈ 2025-08-13;取 2025-08-11(3000)
    const klines = [kp("2025-08-11", 3000), kp("2026-08-13", 3300)];
    // (3300-3000)/3000*100 = 10
    expect(calcReturn1y(klines, 3300, NOW)).toBeCloseTo(10, 2);
  });

  it("多个 <= 一年前的点取最后一个(最近的)", () => {
    const klines = [
      kp("2025-07-01", 2900),
      kp("2025-08-11", 3000),
      kp("2026-08-13", 3300),
    ];
    expect(calcReturn1y(klines, 3300, NOW)).toBeCloseTo(10, 2);
  });

  it("数据不足一年(无一年前的点)返回 undefined,避免短期数据误导", () => {
    // 只有近半年数据,没有早于一年前的点
    const klines = [kp("2026-02-13", 3100), kp("2026-08-13", 3300)];
    expect(calcReturn1y(klines, 3300, NOW)).toBeUndefined();
  });

  it("下跌为负值", () => {
    const klines = [kp("2025-08-11", 3300), kp("2026-08-13", 3000)];
    // (3000-3300)/3300*100 ≈ -9.09
    expect(calcReturn1y(klines, 3000, NOW)).toBeCloseTo(-9.0909, 1);
  });

  it("空 klines 返回 undefined", () => {
    expect(calcReturn1y([], 3300, NOW)).toBeUndefined();
  });

  it("price<=0 返回 undefined", () => {
    expect(calcReturn1y([kp("2025-08-11", 3000)], 0, NOW)).toBeUndefined();
  });
});
