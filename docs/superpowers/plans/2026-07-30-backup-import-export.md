# 自选与历史估值 导入/导出 实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让用户能将自选行情列表、历史估值快照、全局设置导出为 JSON 备份文件，并以智能合并方式从备份文件导入恢复。

**Architecture:** 纯前端方案。新增 `tauri-plugin-dialog` + `tauri-plugin-fs` 处理文件选择与读写。合并逻辑拆为纯函数 `mergeStates`（可独立单测），与 store 解耦。导入前自动导出本地备份作回滚保护。

**Tech Stack:** Tauri 2.11 + React 19 + Zustand 5 + TypeScript 5.9 + Vitest 3

**Spec:** `docs/superpowers/specs/2026-07-30-backup-import-export-design.md`

---

## 文件结构

**新建:**
- `src/types/backup.ts` — `BackupFile` 接口与当前版本常量。
- `src/services/backup.ts` — 核心纯函数: `serializeBackup` / `parseBackup` / `mergeStates`。
- `src/services/backup.test.ts` — 合并与解析逻辑单测。
- `src/services/fileIo.ts` — 文件读写薄封装(隔离 Tauri 插件 API)。

**修改:**
- `src/store/fundStore.ts` — 新增 `applyImportedMerged` action。
- `src/components/SettingsPanel.tsx` — 新增"数据管理"区块(导出/导入按钮 + 状态反馈)。
- `src/App.tsx` — 把 `refresh` 通过 props 传给 `SettingsPanel`(导入成功后触发刷新)。
- `package.json` / `src-tauri/Cargo.toml` — 新增 dialog + fs 插件依赖。
- `src-tauri/src/lib.rs` — 注册两个插件。
- `src-tauri/capabilities/default.json` — 补 dialog + fs 权限。

---

### Task 1: 新增依赖与权限(dialog + fs 插件)

**Files:**
- Modify: `package.json`
- Modify: `src-tauri/Cargo.toml`
- Modify: `src-tauri/src/lib.rs`
- Modify: `src-tauri/capabilities/default.json`

- [ ] **Step 1: 安装前端插件**

Run:
```bash
npm install @tauri-apps/plugin-dialog @tauri-apps/plugin-fs
```
Expected: `package.json` 的 `dependencies` 出现这两个包,版本为 `^2.x`。

- [ ] **Step 2: 添加 Rust crate 依赖**

Modify `src-tauri/Cargo.toml`,在 `[dependencies]` 段 `tauri-plugin-notification = "2"` 下方新增两行:
```toml
tauri-plugin-dialog = "2"
tauri-plugin-fs = "2"
```

- [ ] **Step 3: 在 lib.rs 注册插件**

Modify `src-tauri/src/lib.rs:90-94`,在 `tauri_plugin_notification::init()` 之后新增两个 `.plugin(...)`:
```rust
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_store::Builder::default().build())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .invoke_handler(tauri::generate_handler![set_tray_title, set_tray_alert, set_pinned])
```

- [ ] **Step 4: 补充 capabilities 权限**

Modify `src-tauri/capabilities/default.json`,在 `permissions` 数组里 `"store:default",` 之后新增三项:
```json
        "store:default",
        "dialog:default",
        "fs:allow-write-text-file",
        "fs:allow-read-text-file",
```

- [ ] **Step 5: 验证 Rust 编译**

Run:
```bash
cd src-tauri && cargo check
```
Expected: 编译通过,无错误(首次会拉取新 crate,可能较慢)。

- [ ] **Step 6: Commit**

```bash
git add package.json package-lock.json src-tauri/Cargo.toml src-tauri/Cargo.lock src-tauri/src/lib.rs src-tauri/capabilities/default.json
git commit -m "build: 新增 dialog + fs 插件依赖与权限"
```

---

### Task 2: 定义 BackupFile 类型

**Files:**
- Create: `src/types/backup.ts`

- [ ] **Step 1: 创建类型文件**

Create `src/types/backup.ts`:
```ts
// 备份文件类型定义(spec §3)
import type { FundItem } from "./fund";
import type { Settings } from "./settings";
import type { EstimateSnapshot } from "../store/fundStore";

/** 备份文件当前格式版本 */
export const BACKUP_VERSION = 1;

/** 备份文件根结构 */
export interface BackupFile {
  /** 格式版本号,用于未来向前兼容迁移 */
  version: number;
  /** 导出时间戳 (ms) */
  exportedAt: number;
  /** 导出时的 app 版本号,仅供追溯 */
  appVersion: string;
  /** 自选基金/指数列表 */
  funds: FundItem[];
  /** 估值历史快照: code -> 快照数组 */
  estimateHistory: Record<string, EstimateSnapshot[]>;
  /** 全局设置 */
  settings: Settings;
}
```

- [ ] **Step 2: 验证类型编译**

Run:
```bash
npx tsc --noEmit
```
Expected: 无错误。

- [ ] **Step 3: Commit**

```bash
git add src/types/backup.ts
git commit -m "feat(backup): 定义 BackupFile 类型与版本常量"
```

---

### Task 3: 实现 serializeBackup(导出序列化)

**Files:**
- Create: `src/services/backup.ts`
- Test: `src/services/backup.test.ts`

- [ ] **Step 1: 写失败测试 — serializeBackup 输出正确结构**

Create `src/services/backup.test.ts`:
```ts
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
```

- [ ] **Step 2: 运行测试,确认失败**

Run: `npx vitest run src/services/backup.test.ts`
Expected: FAIL — 模块 `./backup` 不存在 / `serializeBackup` 未定义。

- [ ] **Step 3: 实现 serializeBackup**

Create `src/services/backup.ts`:
```ts
// 备份导入/导出核心逻辑(纯函数,spec §4 §6.1)
import { BACKUP_VERSION, type BackupFile } from "../types/backup";
import type { PersistedState } from "../store/fundStore";

/**
 * 把内存状态序列化为备份文件对象(spec §3)。
 * 不含 activeCode / holidayCache(运行时态或会自动刷新)。
 */
export function serializeBackup(state: PersistedState, appVersion: string): BackupFile {
  return {
    version: BACKUP_VERSION,
    exportedAt: Date.now(),
    appVersion,
    funds: state.funds,
    estimateHistory: state.estimateHistory,
    settings: state.settings,
  };
}
```

- [ ] **Step 4: 运行测试,确认通过**

Run: `npx vitest run src/services/backup.test.ts`
Expected: PASS。

- [ ] **Step 5: Commit**

```bash
git add src/services/backup.ts src/services/backup.test.ts
git commit -m "feat(backup): 实现 serializeBackup 导出序列化"
```

---

### Task 4: 实现 parseBackup(导入解析与校验)

**Files:**
- Modify: `src/services/backup.ts`
- Modify: `src/services/backup.test.ts`

- [ ] **Step 1: 写失败测试 — 合法解析**

在 `src/services/backup.test.ts` 顶部 import 区追加:
```ts
import { parseBackup, BackupParseError } from "./backup";
import { BACKUP_VERSION } from "../types/backup";
```
并在文件末尾追加测试组:
```ts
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
```

- [ ] **Step 2: 运行测试,确认失败**

Run: `npx vitest run src/services/backup.test.ts`
Expected: FAIL — `parseBackup` / `BackupParseError` 未定义。

- [ ] **Step 3: 实现 parseBackup 与错误类**

注意:Task 3 已建立 import,本步把 `src/services/backup.ts` 顶部的 import 区**整体替换**为下面合并后的完整块(避免重复声明 `DEFAULT_SETTINGS` 等):
```ts
import { BACKUP_VERSION, type BackupFile } from "../types/backup";
import type { PersistedState, EstimateSnapshot } from "../store/fundStore";
import type { FundItem } from "../types/fund";
import type { Settings } from "../types/settings";
import { DEFAULT_SETTINGS } from "../types/settings";
```
替换后在文件末尾追加:
```ts
/** 备份解析错误 */
export class BackupParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BackupParseError";
  }
}

/**
 * 解析并校验备份文件文本(spec §5 第④步 / §8)。
 * 校验失败抛 BackupParseError;调用方应在写盘前捕获。
 */
export function parseBackup(text: string): BackupFile {
  let obj: unknown;
  try {
    obj = JSON.parse(text);
  } catch {
    throw new BackupParseError("文件不是合法的 JSON");
  }
  if (typeof obj !== "object" || obj === null || Array.isArray(obj)) {
    throw new BackupParseError("备份文件格式无效");
  }
  const o = obj as Record<string, unknown>;
  if (typeof o.version !== "number") {
    throw new BackupParseError("缺少版本号");
  }
  if (o.version !== BACKUP_VERSION) {
    throw new BackupParseError(`不支持的备份版本: ${o.version}(当前支持 ${BACKUP_VERSION})`);
  }
  if (!Array.isArray(o.funds)) {
    throw new BackupParseError("缺少自选列表(funds)");
  }
  // estimateHistory / settings 缺失时容错(用默认值),不抛错
  const estimateHistory =
    typeof o.estimateHistory === "object" && o.estimateHistory !== null
      ? (o.estimateHistory as Record<string, EstimateSnapshot[]>)
      : {};
  const settings =
    typeof o.settings === "object" && o.settings !== null
      ? { ...DEFAULT_SETTINGS, ...(o.settings as Partial<Settings>) }
      : { ...DEFAULT_SETTINGS };

  return {
    version: o.version,
    exportedAt: typeof o.exportedAt === "number" ? o.exportedAt : 0,
    appVersion: typeof o.appVersion === "string" ? o.appVersion : "",
    funds: o.funds as FundItem[],
    estimateHistory,
    settings: settings as Settings,
  };
}
```

- [ ] **Step 4: 运行测试,确认通过**

Run: `npx vitest run src/services/backup.test.ts`
Expected: PASS(全部用例)。

- [ ] **Step 5: Commit**

```bash
git add src/services/backup.ts src/services/backup.test.ts
git commit -m "feat(backup): 实现 parseBackup 解析与校验"
```

---

### Task 5: 实现 mergeStates(智能合并核心)

**Files:**
- Modify: `src/services/backup.ts`
- Modify: `src/services/backup.test.ts`

- [ ] **Step 1: 写失败测试 — 自选列表合并(本地优先)**

在 `src/services/backup.test.ts` 顶部 import 区追加:
```ts
import { mergeStates } from "./backup";
```
并追加测试组:
```ts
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
```

- [ ] **Step 2: 写失败测试 — 估值历史合并(并集 + 完整度)**

追加测试组:
```ts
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
    expect(out.estimateHistory["001"].length).toBeLessThanOrEqual(60);
  });
});
```

- [ ] **Step 3: 写失败测试 — settings 覆盖 + 缺字段兜底**

追加测试组:
```ts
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
```

- [ ] **Step 4: 运行测试,确认失败**

Run: `npx vitest run src/services/backup.test.ts`
Expected: FAIL — `mergeStates` 未定义。

- [ ] **Step 5: 实现 mergeStates**

在 `src/services/backup.ts` 末尾追加:
```ts
const MAX_HISTORY_DAYS = 60;

/** 快照是否含收盘实际值(更完整) */
function hasActual(s: EstimateSnapshot): boolean {
  return s.actualReturn !== undefined || s.actualDwjz !== undefined;
}

/**
 * 智能合并本地状态与备份(spec §4)。
 * - funds: 本地优先,备份仅补新增
 * - estimateHistory: 并集 + 同日期保留更完整的快照(有实际值 > 纯估算;都无留本地)
 * - settings: 备份覆盖
 */
export function mergeStates(local: PersistedState, remote: BackupFile): PersistedState {
  // --- 自选列表:本地优先,追加本地没有的 ---
  const localCodes = new Set(local.funds.map((f) => f.code));
  const newFunds = remote.funds.filter((f) => !localCodes.has(f.code));
  const funds = [...local.funds, ...newFunds];

  // --- 估值历史:并集 + 完整度取舍 ---
  const estimateHistory: Record<string, EstimateSnapshot[]> = {};
  const codes = new Set([
    ...Object.keys(local.estimateHistory ?? {}),
    ...Object.keys(remote.estimateHistory ?? {}),
  ]);
  for (const code of codes) {
    const localList = local.estimateHistory?.[code] ?? [];
    const remoteList = remote.estimateHistory?.[code] ?? [];
    const byDate = new Map<string, EstimateSnapshot>();
    // 先放本地
    for (const s of localList) byDate.set(s.date, s);
    // 再用备份覆盖/补入:同日期比完整度
    for (const s of remoteList) {
      const existing = byDate.get(s.date);
      if (!existing) {
        byDate.set(s.date, s);
      } else {
        // 备份更完整 → 取备份;否则保留本地(含两边都纯估算)
        const backupMoreComplete = hasActual(s) && !hasActual(existing);
        if (backupMoreComplete) byDate.set(s.date, s);
      }
    }
    // 按日期升序 + 保留最近 60 天
    const merged = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
    estimateHistory[code] = merged.slice(-MAX_HISTORY_DAYS);
  }

  // --- settings:备份覆盖 ---
  const settings = { ...remote.settings };

  return {
    funds,
    activeCode: funds.length > 0 ? funds[0].code : null,
    settings,
    estimateHistory,
    holidayCache: local.holidayCache, // 不迁移,保留本地
  };
}
```

- [ ] **Step 6: 运行测试,确认通过**

Run: `npx vitest run src/services/backup.test.ts`
Expected: PASS(全部用例)。

- [ ] **Step 7: Commit**

```bash
git add src/services/backup.ts src/services/backup.test.ts
git commit -m "feat(backup): 实现 mergeStates 智能合并(自选本地优先/估值并集/settings覆盖)"
```

---

### Task 6: 实现 fileIo(文件读写封装)

**Files:**
- Create: `src/services/fileIo.ts`

- [ ] **Step 1: 创建文件读写封装**

Create `src/services/fileIo.ts`:
```ts
// 文件读写薄封装:隔离 Tauri dialog/fs 插件 API(spec §6.2)
// 这一层只做 I/O,不含业务逻辑,便于测试时 mock

/** 弹出"保存"对话框,返回用户选择的绝对路径;取消返回 null */
export async function pickSavePath(defaultName: string): Promise<string | null> {
  const { save } = await import("@tauri-apps/plugin-dialog");
  const path = await save({
    defaultPath: defaultName,
    filters: [{ name: "JSON", extensions: ["json"] }],
  });
  return path ?? null;
}

/** 弹出"打开"对话框,返回用户选择的绝对路径;取消返回 null */
export async function pickOpenPath(): Promise<string | null> {
  const { open } = await import("@tauri-apps/plugin-dialog");
  const path = await open({
    multiple: false,
    directory: false,
    filters: [{ name: "JSON", extensions: ["json"] }],
  });
  // open 返回 string | string[] | null(单选时为 string | null)
  return typeof path === "string" ? path : null;
}

/** 把文本写入指定路径(覆盖) */
export async function writeTextFile(path: string, text: string): Promise<void> {
  const { writeTextFile } = await import("@tauri-apps/plugin-fs");
  await writeTextFile(path, text);
}

/** 读取指定路径的文本 */
export async function readTextFile(path: string): Promise<string> {
  const { readTextFile } = await import("@tauri-apps/plugin-fs");
  return await readTextFile(path);
}
```

- [ ] **Step 2: 验证类型编译**

Run: `npx tsc --noEmit`
Expected: 无错误。

- [ ] **Step 3: Commit**

```bash
git add src/services/fileIo.ts
git commit -m "feat(backup): 新增 fileIo 文件读写封装(dialog + fs)"
```

---

### Task 7: store 新增 applyImportedMerged action

**Files:**
- Modify: `src/store/fundStore.ts`

- [ ] **Step 1: 在 FundStore 接口声明 action**

Modify `src/store/fundStore.ts`,在 `exportPersisted` 声明(约 101 行)之后新增:
```ts
  /** 导出可持久化部分 */
  exportPersisted: () => PersistedState;
  /** 应用导入合并后的状态(写入内存 + 触发持久化) */
  applyImportedMerged: (merged: PersistedState) => void;
```

- [ ] **Step 2: 实现 action**

Modify `src/store/fundStore.ts`,在 `exportPersisted` 实现(约 311-320 行)之后新增:
```ts
  applyImportedMerged: (merged) =>
    set((s) => ({
      // 复用 hydrate 的字段兼容处理(kind 缺省兜底、settings 合并)
      funds: (merged.funds ?? []).map((f) => ({ ...f, kind: f.kind ?? "fund" })),
      activeCode: merged.activeCode ?? (merged.funds.length > 0 ? merged.funds[0].code : null),
      settings: { ...DEFAULT_SETTINGS, ...s.settings, ...merged.settings },
      estimateHistory: merged.estimateHistory ?? {},
      // holidayCache 保留本地不迁移
      holidayCache: s.holidayCache,
      // 运行时状态重置
      alertToday: todayStr(),
      morningChecked: new Set(),
      afternoonNotified: new Set(),
      alertedCodes: new Set(),
    })),
```

- [ ] **Step 3: 验证类型编译**

Run: `npx tsc --noEmit`
Expected: 无错误。

- [ ] **Step 4: Commit**

```bash
git add src/store/fundStore.ts
git commit -m "feat(store): 新增 applyImportedMerged action 应用导入合并结果"
```

---

### Task 8: SettingsPanel 新增数据管理 UI(导出)

**Files:**
- Modify: `src/components/SettingsPanel.tsx`
- Modify: `src/App.tsx`

- [ ] **Step 1: App.tsx 把 refresh 传给 SettingsPanel**

Modify `src/App.tsx`,找到 `<SettingsPanel` 的使用处(约 398 行附近),把 `refresh` 通过新 prop 传入。先确认 SettingsPanel 的渲染处:
```bash
grep -n "SettingsPanel" src/App.tsx
```
将其改为传 `onImported` 回调:
```tsx
            <SettingsPanel
              onClose={() => setShowSettings(false)}
              onImported={() => refresh()}
            />
```

- [ ] **Step 2: SettingsPanel 接收 props 并新增导出按钮**

Modify `src/components/SettingsPanel.tsx`。先改 props 接口与 import:
```tsx
import { useState } from "react";
import { useFundStore } from "../store/fundStore";
import { ensureNotificationPermission } from "../services/notification";
import { serializeBackup } from "../services/backup";
import { pickSavePath, writeTextFile } from "../services/fileIo";

interface SettingsPanelProps {
  onClose: () => void;
  onImported?: () => void;
}
```
在组件内(约 16 行 `useState` 之后)新增数据管理状态与导出处理:
```tsx
  const [permError, setPermError] = useState<string | null>(null);
  const [backupStatus, setBackupStatus] = useState<string | null>(null);

  /** 导出备份:序列化当前状态 → 选保存路径 → 写文件 */
  const handleExport = async () => {
    setBackupStatus(null);
    const state = useFundStore.getState().exportPersisted();
    const backup = serializeBackup(state, "0.7.0");
    const today = new Date().toISOString().slice(0, 10);
    const path = await pickSavePath(`menubar-fund-backup-${today}.json`);
    if (!path) return; // 用户取消
    try {
      await writeTextFile(path, JSON.stringify(backup, null, 2));
      setBackupStatus("✅ 备份已导出");
    } catch (e) {
      console.error("[backup] 导出失败:", e);
      setBackupStatus("❌ 导出失败");
    }
  };
```

- [ ] **Step 3: 在 detail-body 内新增数据管理区块**

Modify `src/components/SettingsPanel.tsx`,在"涨跌提醒"`<div className="detail-section">` 区块结束之后(`</div>` 闭合 detail-body 之前)新增:
```tsx
          <div className="detail-section">
            <h4>数据管理</h4>
            <div className="setting-hint">
              导出当前自选与估值历史为备份文件,用于换机/重装恢复。
            </div>
            <div className="setting-row">
              <button className="icon-btn" onClick={handleExport}>
                导出备份
              </button>
            </div>
            {backupStatus && <div className="setting-error">{backupStatus}</div>}
          </div>
```

- [ ] **Step 4: 验证类型编译**

Run: `npx tsc --noEmit`
Expected: 无错误。

- [ ] **Step 5: 手动验证导出(在 dev 模式)**

Run: `npm run tauri dev`
打开应用 → 点设置 → 点"导出备份" → 选保存位置 → 确认生成的 JSON 文件含 version/funds/estimateHistory/settings。
Expected: 文件正确生成。

- [ ] **Step 6: Commit**

```bash
git add src/components/SettingsPanel.tsx src/App.tsx
git commit -m "feat(backup): SettingsPanel 新增导出备份按钮"
```

---

### Task 9: SettingsPanel 新增导入按钮(含自动备份保护)

**Files:**
- Modify: `src/components/SettingsPanel.tsx`

- [ ] **Step 1: 补充 import 与导入处理函数**

Modify `src/components/SettingsPanel.tsx` 的 import 区,补充:
```tsx
import { serializeBackup, parseBackup, mergeStates, BackupParseError } from "../services/backup";
import { pickSavePath, pickOpenPath, writeTextFile, readTextFile } from "../services/fileIo";
```
(替换 Task 8 中只引入 `serializeBackup` / `pickSavePath` / `writeTextFile` 的那一行)

在组件内 `handleExport` 之后新增导入处理:
```tsx
  /** 导入备份:先自动导出本地备份(保护)→ 校验 → 合并 → 写入 */
  const handleImport = async () => {
    setBackupStatus(null);
    // 1) 选备份文件
    const openPath = await pickOpenPath();
    if (!openPath) return; // 用户取消
    // 2) 自动先导出本地当前状态作回滚保护
    const today = new Date().toISOString().slice(0, 10);
    const savePath = await pickSavePath(`menubar-fund-backup-${today}.json`);
    if (!savePath) {
      setBackupStatus("ℹ️ 已取消(未保存保护备份,导入中止)");
      return;
    }
    try {
      const cur = useFundStore.getState().exportPersisted();
      await writeTextFile(savePath, JSON.stringify(serializeBackup(cur, "0.7.0"), null, 2));
    } catch (e) {
      console.error("[backup] 保护备份失败:", e);
      setBackupStatus("❌ 保护备份保存失败,导入中止");
      return;
    }
    // 3) 读取并校验备份文件
    let remote;
    try {
      const text = await readTextFile(openPath);
      remote = parseBackup(text);
    } catch (e) {
      if (e instanceof BackupParseError) {
        setBackupStatus(`❌ ${e.message}`);
      } else {
        console.error("[backup] 读取失败:", e);
        setBackupStatus("❌ 读取备份文件失败");
      }
      return;
    }
    // 4) 合并 + 写入
    const local = useFundStore.getState().exportPersisted();
    const merged = mergeStates(local, remote);
    useFundStore.getState().applyImportedMerged(merged);
    setBackupStatus(`✅ 已导入:合并后共 ${merged.funds.length} 只自选`);
    onImported?.();
  };
```

- [ ] **Step 2: 在数据管理区块新增导入按钮**

Modify `src/components/SettingsPanel.tsx`,把 Task 8 新增的"导出备份"按钮那行改为含两个按钮:
```tsx
            <div className="setting-row">
              <button className="icon-btn" onClick={handleExport}>
                导出备份
              </button>
              <button className="icon-btn" onClick={handleImport}>
                导入备份
              </button>
            </div>
```

- [ ] **Step 3: 验证类型编译**

Run: `npx tsc --noEmit`
Expected: 无错误。

- [ ] **Step 4: 手动验证导入流程**

Run: `npm run tauri dev`
- 导出一份备份 → 手动编辑该 JSON 增加一只新基金 → 点"导入备份" → 先选保存保护备份 → 再选刚才编辑的文件 → 确认列表合并(原有保留 + 新增追加)。
- 再测异常路径:选一个非 JSON 文本文件 → 确认提示"文件不是合法的 JSON"且本地数据未变。
Expected: 合并正确,异常路径不破坏数据。

- [ ] **Step 5: Commit**

```bash
git add src/components/SettingsPanel.tsx
git commit -m "feat(backup): SettingsPanel 新增导入备份按钮(含自动保护备份)"
```

---

### Task 10: 全量测试与收尾

**Files:**
- 全项目

- [ ] **Step 1: 运行全部单测**

Run: `npm test`
Expected: 全部 PASS(含新增 backup.test.ts 与既有测试)。

- [ ] **Step 2: 类型检查**

Run: `npx tsc --noEmit`
Expected: 无错误。

- [ ] **Step 3: Rust 编译检查**

Run: `cd src-tauri && cargo check`
Expected: 无错误。

- [ ] **Step 4: 更新 README 记录新功能**

Modify `README.md`,在功能列表/相关章节补充"数据备份:支持自选行情与历史估值的导入/导出"。

- [ ] **Step 5: 最终提交**

```bash
git add README.md
git commit -m "docs: 记录数据备份导入/导出功能"
```
