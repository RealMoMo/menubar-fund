import { describe, it, expect } from "vitest";
import { serializeBackup } from "./backup";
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
