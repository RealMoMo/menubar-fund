import { describe, it, expect } from "vitest";
import { serializeBackup, parseBackup, BackupParseError } from "./backup";
import type { PersistedState } from "../store/fundStore";
import { DEFAULT_SETTINGS } from "../types/settings";

describe("serializeBackup", () => {
  it("把 PersistedState 序列化为带元数据的 BackupFile", () => {
    const state: PersistedState = {
      funds: [{ code: "110011", name: "测试基金", addedAt: 1000, kind: "fund" }],
      activeCode: "110011",
      settings: { ...DEFAULT_SETTINGS },
      estimateHistory: {
        "110011": [{ date: "2026-07-29", estGszl: 1.2, estGsz: 2.3 }],
      },
      holidayCache: {},
    };

    const out = serializeBackup(state, "0.7.0");

    expect(out.version).toBe(1);
    expect(out.appVersion).toBe("0.7.0");
    expect(typeof out.exportedAt).toBe("number");
    expect(out.funds).toEqual(state.funds);
    expect(out.estimateHistory).toEqual(state.estimateHistory);
    expect(out.settings).toEqual(state.settings);
  });

  it("不包含 activeCode 和 holidayCache", () => {
    const state: PersistedState = {
      funds: [],
      activeCode: "110011",
      settings: { ...DEFAULT_SETTINGS },
      estimateHistory: {},
      holidayCache: { "2026-01-01": { date: "2026-01-01", isHoliday: true } } as never,
    };
    const out = serializeBackup(state, "0.7.0");
    expect(out).not.toHaveProperty("activeCode");
    expect(out).not.toHaveProperty("holidayCache");
  });
});

describe("parseBackup", () => {
  const validFile = {
    version: 1,
    exportedAt: 1000,
    appVersion: "0.7.0",
    funds: [{ code: "001", name: "A", addedAt: 1 }],
    estimateHistory: { "001": [{ date: "2026-07-29", estGszl: 0, estGsz: 0 }] },
    settings: { ...DEFAULT_SETTINGS },
  };

  it("合法 JSON 正确解析", () => {
    const out = parseBackup(JSON.stringify(validFile));
    expect(out.version).toBe(1);
    expect(out.funds).toHaveLength(1);
  });

  it("非 JSON 抛 BackupParseError", () => {
    expect(() => parseBackup("not json")).toThrow(BackupParseError);
  });

  it("version 缺失抛错", () => {
    const { version, ...noVer } = validFile;
    expect(() => parseBackup(JSON.stringify(noVer))).toThrow(BackupParseError);
  });

  it("version 不支持抛错", () => {
    expect(() => parseBackup(JSON.stringify({ ...validFile, version: 99 }))).toThrow(
      BackupParseError
    );
  });

  it("缺 funds 字段抛错", () => {
    expect(() => parseBackup(JSON.stringify({ ...validFile, funds: undefined }))).toThrow(
      BackupParseError
    );
  });

  it("缺 estimateHistory 视为空对象(容错,不抛错)", () => {
    const { estimateHistory, ...rest } = validFile;
    const out = parseBackup(JSON.stringify(rest));
    expect(out.estimateHistory).toEqual({});
  });

  it("缺 settings 视为默认值(容错,不抛错)", () => {
    const { settings, ...rest } = validFile;
    const out = parseBackup(JSON.stringify(rest));
    expect(out.settings).toEqual(DEFAULT_SETTINGS);
  });
});
