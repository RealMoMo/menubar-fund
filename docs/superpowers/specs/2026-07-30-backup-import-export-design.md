# 自选行情与历史估值 导入/导出 设计

- 日期: 2026-07-30
- 状态: 已确认设计, 待编写实现计划
- 适用版本: 0.6.0 → 0.7.0

## 1. 背景与目标

menubar-fund 目前所有业务数据以单个 JSON 文件 `~/.config/menubar-fund/state.json` 持久化(通过 Tauri Store 插件), Rust 后端不碰业务数据。当前没有任何导入/导出能力, 用户换机、重装或想保留积累的估值历史时, 数据无法迁移。

本功能让用户能够:
- **导出**: 把自选行情列表 + 历史估值快照 + 全局设置导出为一份 JSON 备份文件, 保存到任意位置。
- **导入**: 从备份文件恢复/合并数据, 采用智能合并策略, 不丢失本地已有数据。

## 2. 涉及数据范围

| 数据 | 字段 | 是否纳入 | 说明 |
|---|---|---|---|
| 自选列表 | `funds: FundItem[]` | ✅ 纳入 | 智能合并(本地优先) |
| 估值历史 | `estimateHistory: Record<string, EstimateSnapshot[]>` | ✅ 纳入 | 智能合并(并集 + 保留更完整) |
| 全局设置 | `settings: Settings` | ✅ 纳入 | 备份覆盖 |
| 节假日缓存 | `holidayCache` | ❌ 不纳入 | 会自动刷新 |
| 当前选中 | `activeCode` | ❌ 不纳入 | 运行时态, 导入后默认取列表第一项 |
| 净值/K线走势 | `details` | ❌ 不纳入 | 本就不持久化, 每次实时拉取 |

## 3. 导出文件格式

```json
{
  "version": 1,
  "exportedAt": 1753843200000,
  "appVersion": "0.6.0",
  "funds": [
    {
      "code": "110011",
      "name": "易方达中小盘混合",
      "addedAt": 1700000000000,
      "kind": "fund",
      "type": "混合型-灵活",
      "alertUp": null,
      "alertDown": null,
      "alertOverride": false
    }
  ],
  "estimateHistory": {
    "110011": [
      {
        "date": "2026-07-29",
        "estGszl": 1.23,
        "estGsz": 2.3456,
        "actualReturn": 1.18,
        "actualDwjz": 2.3401,
        "coverage": 0.85
      }
    ]
  },
  "settings": { "...": "见 Settings 类型" }
}
```

- `version` 字段固定为 `1`, 用于未来格式变更时做向前兼容迁移。
- `exportedAt` / `appVersion` 仅供追溯, 不参与合并逻辑。
- 导出文件名含日期: `menubar-fund-backup-2026-07-30.json`。

## 4. 导入合并逻辑

导入采用 **智能合并**, 分三块独立处理:

### 4.1 自选列表 `funds`(本地优先, 备份仅新增)

- 以本地现有 `funds` 为基准。
- 按 `code` 判重: 本地已存在的基金**完全保留本地**(含 name / alertUp / alertDown / addedAt / type / kind 等全部字段, 不覆盖)。
- 本地没有的基金, 从备份追加。
- 结果顺序: 本地基金原序在前, 备份新增基金追加在后。

### 4.2 估值历史 `estimateHistory`(并集 + 保留更完整的快照)

对每只基金(本地 + 备份出现过的所有 code 取并集), 逐日期合并:

- 仅本地有的日期 → 保留本地快照。
- 仅备份有的日期 → 补入备份快照。
- **两边都有同一日期** → 比较两条快照的"完整度", 保留更完整的:
  - 有 `actualReturn` 或 `actualDwjz`(已回填实际值) 的快照, 优于只有估算值的快照。
  - 两边都无实际值时, 保留本地(稳)。
- 合并后按日期升序排列(与现有 `estimateHistory` 时间序一致)。
- 遵守每基金最近 60 天上限(与现有 `recordEstimate` 一致, 合并后超出范围的旧数据丢弃)。

### 4.3 全局设置 `settings`(备份覆盖)

- 备份的 `settings` 直接覆盖本地。
- 若备份缺 `settings` 字段, 保持本地不变(不强制清空)。

## 5. 导入执行流程与保护

```
用户点"导入备份"
  → ① 弹文件选择框选备份文件
  → ② 用户取消 → 中止, 无副作用
  → ③ 自动先导出一份本地当前状态为备份(弹保存框让用户选位置)
       → 用户取消保存 → 中止整个导入(不做合并)
       → 保存失败 → 提示并中止导入
  → ④ 读取并校验备份文件格式(JSON 合法 + version 支持 + 必需字段存在)
       → 校验失败 → 提示, 不修改任何数据
  → ⑤ 执行 mergeStates(local, remote) → 合并后状态
  → ⑥ applyImportedMerged(merged) 写入内存并持久化 state.json
  → ⑦ 提示成功 + 触发行情刷新
```

**关键原则: 导入的所有校验在写入前完成; 写盘是最后一步。**

## 6. 模块划分

### 6.1 `src/services/backup.ts`(核心逻辑, 纯函数)

- `serializeBackup(state: PersistedState): BackupFile` — 组装带 version/exportedAt/appVersion 的导出对象。
- `parseBackup(text: string): BackupFile` — 解析并校验导入文件(JSON 合法性 + version 支持 + 字段存在性)。
- `mergeStates(local: PersistedState, remote: BackupFile): PersistedState` — 三块合并逻辑, 纯函数。

### 6.2 `src/services/fileIo.ts`(文件读写薄封装)

隔离 Tauri 插件 API, 便于测试 mock:
- `pickSavePath(defaultName: string): Promise<string | null>` — 调 dialog 保存框。
- `pickOpenPath(): Promise<string | null>` — 调 dialog 打开框。
- `writeTextFile(path: string, text: string): Promise<void>` — 调 fs 写文件。
- `readTextFile(path: string): Promise<string>` — 调 fs 读文件。

### 6.3 `src/types/backup.ts`(类型定义)

- `BackupFile` 接口: `{ version, exportedAt, appVersion, funds, estimateHistory, settings }`。

### 6.4 `src/components/SettingsPanel.tsx`(UI)

- 新增"数据管理"区块: "导出备份" + "导入备份" 两个按钮 + 状态反馈(进行中/成功/失败文案)。

### 6.5 `src/store/fundStore.ts`(Store action)

- 新增 `applyImportedMerged(merged: PersistedState)` — 把合并结果写入内存状态并触发持久化, 复用现有落盘链路。

## 7. 依赖与权限(最小化改动)

### 依赖

- `package.json`: 新增 `@tauri-apps/plugin-dialog`、`@tauri-apps/plugin-fs`。
- `src-tauri/Cargo.toml`: 新增 `tauri-plugin-dialog`、`tauri-plugin-fs`。
- `src-tauri/src/lib.rs`: `app_builder().plugin(tauri_plugin_dialog.init()).plugin(tauri_plugin_fs.init())` 注册两个插件。

### 权限(`src-tauri/capabilities/default.json`)

只放行两个特定操作, 不放开全局 fs 权限:
- `dialog:default`
- `fs:allow-write-text-file`
- `fs:allow-read-text-file`

## 8. 错误处理矩阵

| 场景 | 处理 |
|---|---|
| 导出: 用户取消保存框 | 静默返回, 无副作用 |
| 导出: 写文件失败(权限/磁盘) | 提示"导出失败", 本地数据不动 |
| 导入: 文件非 JSON / 解析失败 | 提示"文件格式无效", 不修改任何数据 |
| 导入: version 不支持 | 提示"备份版本不兼容", 不修改数据 |
| 导入: 备份缺字段(如无 estimateHistory) | 当作空数组/默认值处理, 继续导入 |
| 导入: 自动备份保存失败 | 提示并中止导入(保护优先) |
| 导入: 合并写盘成功 | 提示成功 + 刷新行情 |

## 9. 测试策略

- `mergeStates`(纯函数) 重点单测:
  - 自选并集 + 本地优先(含本地存在的基金不被覆盖)。
  - 估值并集 + 完整度取舍(有实际值 > 纯估算; 都无实际值留本地)。
  - settings 覆盖。
  - 60 天上限(超出旧数据被丢弃)。
  - 缺字段兜底(备份无 estimateHistory / 无 settings)。
  - 边界: 空备份 / 空本地。
- `parseBackup` 单测: 非法 JSON / 缺 version / 不支持的 version / 缺必需字段。
