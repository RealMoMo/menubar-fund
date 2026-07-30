import { describe, it, expect } from "vitest";
import { serializeBackup, parseBackup, BackupParseError, mergeStates } from "./backup";
import type { PersistedState } from "../store/fundStore";
import type { BackupFile } from "../types/backup";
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

describe("mergeStates — 自选列表(本地优先)", () => {
  const mkLocal = (funds: any[]): PersistedState => ({
    funds,
    activeCode: funds[0]?.code ?? null,
    settings: { ...DEFAULT_SETTINGS },
    estimateHistory: {},
    holidayCache: {},
  });

  it("本地已有的基金保留本地字段,不被备份覆盖", () => {
    const local = mkLocal([
      { code: "001", name: "本地名", addedAt: 100, alertUp: 5 },
    ]);
    const backup: BackupFile = {
      version: 1, exportedAt: 0, appVersion: "",
      funds: [{ code: "001", name: "备份名", addedAt: 200, alertUp: 9 }],
      estimateHistory: {},
      settings: { ...DEFAULT_SETTINGS },
    };
    const out = mergeStates(local, backup);
    expect(out.funds[0]).toEqual({ code: "001", name: "本地名", addedAt: 100, alertUp: 5 });
  });

  it("本地没有的基金从备份追加,顺序在本地之后", () => {
    const local = mkLocal([{ code: "001", name: "A", addedAt: 1 }]);
    const backup: BackupFile = {
      version: 1, exportedAt: 0, appVersion: "",
      funds: [
        { code: "002", name: "B", addedAt: 2 },
        { code: "001", name: "A2", addedAt: 9 },
      ],
      estimateHistory: {},
      settings: { ...DEFAULT_SETTINGS },
    };
    const out = mergeStates(local, backup);
    expect(out.funds.map((f) => f.code)).toEqual(["001", "002"]);
  });
});

describe("mergeStates — 估值历史(并集+完整度)", () => {
  const mk = (history: any): PersistedState => ({
    funds: [{ code: "001", name: "A", addedAt: 1 }],
    activeCode: "001",
    settings: { ...DEFAULT_SETTINGS },
    estimateHistory: history,
    holidayCache: {},
  });
  const backupWith = (history: any): BackupFile => ({
    version: 1, exportedAt: 0, appVersion: "",
    funds: [{ code: "001", name: "A", addedAt: 1 }],
    estimateHistory: history,
    settings: { ...DEFAULT_SETTINGS },
  });

  it("仅本地有的日期保留本地;仅备份有的日期补入", () => {
    const local = mk({ "001": [{ date: "2026-07-28", estGszl: 1, estGsz: 1 }] });
    const backup = backupWith({ "001": [{ date: "2026-07-29", estGszl: 2, estGsz: 2 }] });
    const out = mergeStates(local, backup);
    expect(out.estimateHistory["001"].map((s) => s.date)).toEqual(["2026-07-28", "2026-07-29"]);
  });

  it("同日期:备份有实际值、本地纯估算 → 取备份", () => {
    const local = mk({ "001": [{ date: "2026-07-28", estGszl: 1, estGsz: 1 }] });
    const backup = backupWith({
      "001": [{ date: "2026-07-28", estGszl: 1, estGsz: 1, actualReturn: 1.1, actualDwjz: 1.1 }],
    });
    const out = mergeStates(local, backup);
    expect(out.estimateHistory["001"][0].actualReturn).toBe(1.1);
  });

  it("同日期:本地有实际值、备份纯估算 → 取本地", () => {
    const local = mk({
      "001": [{ date: "2026-07-28", estGszl: 1, estGsz: 1, actualReturn: 9.9, actualDwjz: 9.9 }],
    });
    const backup = backupWith({ "001": [{ date: "2026-07-28", estGszl: 1, estGsz: 1 }] });
    const out = mergeStates(local, backup);
    expect(out.estimateHistory["001"][0].actualReturn).toBe(9.9);
  });

  it("同日期:两边都纯估算 → 保留本地", () => {
    const local = mk({ "001": [{ date: "2026-07-28", estGszl: 5, estGsz: 5 }] });
    const backup = backupWith({ "001": [{ date: "2026-07-28", estGszl: 7, estGsz: 7 }] });
    const out = mergeStates(local, backup);
    expect(out.estimateHistory["001"][0].estGszl).toBe(5);
  });

  it("合并后超出 60 天的旧数据被丢弃", () => {
    const days = Array.from({ length: 40 }, (_, i) => ({
      date: `2026-01-${String(i + 1).padStart(2, "0")}`,
      estGszl: 1, estGsz: 1,
    }));
    const days2 = Array.from({ length: 40 }, (_, i) => ({
      date: `2026-02-${String(i + 1).padStart(2, "0")}`,
      estGszl: 1, estGsz: 1,
    }));
    const local = mk({ "001": days });
    const backup = backupWith({ "001": days2 });
    const out = mergeStates(local, backup);
    // 80 个不同日期(40 Jan + 40 Feb),排序后 slice(-60) 应正好得 60。
    // 注意日期为构造字符串(不校验真实日历),排序按字典序。
    const kept = out.estimateHistory["001"];
    expect(kept).toHaveLength(60);
    // 丢弃的是 1 月最早的 20 天,保留下界为 2026-01-21
    expect(kept[0].date).toBe("2026-01-21");
    // 上界是字典序最大的构造字符串 2026-02-40
    expect(kept[59].date).toBe("2026-02-40");
  });
});

describe("mergeStates — settings 与边界", () => {
  const mkLocal = (settings?: Partial<any>): PersistedState => ({
    funds: [],
    activeCode: null,
    settings: { ...DEFAULT_SETTINGS, ...settings },
    estimateHistory: {},
    holidayCache: {},
  });

  it("settings 以备份覆盖", () => {
    const local = mkLocal({ alertUp: 3 });
    const backup: BackupFile = {
      version: 1, exportedAt: 0, appVersion: "",
      funds: [],
      estimateHistory: {},
      settings: { ...DEFAULT_SETTINGS, alertUp: 8 },
    };
    const out = mergeStates(local, backup);
    expect(out.settings.alertUp).toBe(8);
  });

  it("本地空 + 备份有数据 → 正常合并", () => {
    const local = mkLocal();
    const backup: BackupFile = {
      version: 1, exportedAt: 0, appVersion: "",
      funds: [{ code: "001", name: "A", addedAt: 1 }],
      estimateHistory: { "001": [{ date: "2026-07-29", estGszl: 1, estGsz: 1 }] },
      settings: { ...DEFAULT_SETTINGS },
    };
    const out = mergeStates(local, backup);
    expect(out.funds).toHaveLength(1);
    expect(out.estimateHistory["001"]).toHaveLength(1);
  });
});
