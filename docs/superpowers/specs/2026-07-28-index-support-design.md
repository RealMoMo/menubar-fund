# 指数行情支持 — 设计文档

**日期**: 2026-07-28
**状态**: 待 review
**版本**: 0.3.0 → 0.4.0

## 1. 背景与目标

menubar-fund 当前只支持开放式基金（6 位代码，数据源天天基金 `pingzhongdata`）。用户希望在同一个菜单栏应用里同时盯**指数**（上证指数、深证成指、恒生、纳指等），与基金并列展示、统一管理。

**目标**:
- 支持 A 股指数 + 港股/美股指数（共 13 个预设）
- 预设快捷添加（一键勾选，无需手输代码）
- 指数与基金在自选列表中混合展示，共享刷新、告警、排序、轮播
- 指数同样支持涨跌幅告警通知

**非目标（本期不做）**:
- 指数搜索（输入名称反查）—— 只做预设快捷添加
- A 股个股（个股需要单独的 secid 输入与板块数据，范围更大）
- 指数的盘中估算（指数无"持仓+净值"概念，实时点位即最终值）
- 指数的收益率卡片（syl_1n/1y/3y/6y 是基金专属，指数用区间涨跌幅替代）

## 2. 数据源（已验证）

全部走东方财富 `push2` 接口，**无需引入第二数据源**。

### 2.1 实时行情

```
GET https://push2.eastmoney.com/api/qt/stock/get
    ?secid=<secid>
    &fields=f43,f44,f45,f46,f47,f48,f57,f58,f170
    &fltt=2
```

字段映射（`fltt=2` 时数值已是真实小数，无需 `/100`）：

| 字段 | 含义 |
|---|---|
| `f43` | 最新点位（收盘价） |
| `f44` | 最高 |
| `f45` | 最低 |
| `f46` | 今开 |
| `f47` | 成交量（股） |
| `f48` | 成交额（元） |
| `f57` | 代码 |
| `f58` | 名称 |
| `f170` | 涨跌幅 (%) |

非交易时段返回最近交易日收盘数据（7x24 可用，与现有 `fetchStockQuotes` 行为一致）。

### 2.2 K 线（历史点位）

```
GET https://push2his.eastmoney.com/api/qt/stock/kline/get
    ?secid=<secid>
    &klt=101          # 101=日K
    &fqt=0            # 不复权
    &end=20500101
    &lmt=<N>          # 最近 N 根
    &fields1=f1,f2,f3
    &fields2=f51,f52,f53,f54,f55,f56,f57
```

返回 `data.klines` 为字符串数组，每行 `日期,开,收,高,低,量,额`。

### 2.3 secid 约定

secid = `<market>.<code>`，market 前缀：

| market | 含义 | 示例 |
|---|---|---|
| `1` | 上交所 | `1.000001` 上证指数 |
| `0` | 深交所 | `0.399001` 深证成指 |
| `100` | 海外主指数（美股 + 港股恒生主） | `100.NDX` `100.HSI` `100.DJIA` `100.SPX` |
| `124` | 港股恒生科技（特殊） | `124.HSTECH` |

**注意**: 恒生科技用 `124.HSTECH`（不是 `100.HSTECH`，实测后者 `rc:100` 无数据）。恒生指数主指数用 `100.HSI`。

### 2.4 预设清单（全部实测通过实时接口，2026-07-28）

| 市场 | 名称 | secid |
|---|---|---|
| A股 | 上证指数 | `1.000001` |
| A股 | 深证成指 | `0.399001` |
| A股 | 创业板指 | `0.399006` |
| A股 | 科创50 | `1.000688` |
| A股 | 沪深300 | `1.000300` |
| A股 | 上证50 | `1.000016` |
| A股 | 中证500 | `1.000905` |
| A股 | 北证50 | `0.899050` |
| 港股 | 恒生指数 | `100.HSI` |
| 港股 | 恒生科技 | `124.HSTECH` |
| 美股 | 道琼斯 | `100.DJIA` |
| 美股 | 纳斯达克 | `100.NDX` |
| 美股 | 标普500 | `100.SPX` |

## 3. 架构方案：统一类型（方案 A）

给现有 `FundItem` 加 `kind` 字段区分基金/指数，`FundDetail` 扩展为可辨识联合。一套 store、一套 UI 组件按 `kind` 分支。

**为什么选 A**: 复用现有 store/persistence/刷新循环/告警/排序/轮播；用户在同一个列表里看基金和指数，体感一致；旧数据自动迁移（缺 `kind` 视为 fund）。

## 4. 数据模型变更

### 4.1 `src/types/fund.ts`

```typescript
/** 资产类型 */
export type AssetKind = "fund" | "index";

/** 自选条目(原 FundItem) */
export interface FundItem {
  code: string;          // 基金=6位代码; 指数=secid(如 "1.000001")
  name: string;
  addedAt: number;
  /** 资产类型,缺省="fund"(老数据兼容) */
  kind?: AssetKind;
  alertUp?: number | null;
  alertDown?: number | null;
  alertOverride?: boolean;
}

/** K 线/历史点位的一根 */
export interface IndexKlinePoint {
  /** 时间戳 (ms,由日期字符串解析,UTC+8 当地零点) */
  x: number;
  /** 收盘点位 */
  y: number;
  /** 当日涨跌幅 (%) —— 由相邻收盘价推算,首根为 0 */
  equityReturn: number;
}

/** 指数详情 */
export interface IndexDetail {
  kind: "index";
  code: string;          // secid
  name: string;
  /** 最新点位 */
  price: number;
  /** 涨跌幅 (%) */
  changePct: number;
  /** 今开 */
  open: number;
  /** 最高 */
  high: number;
  /** 最低 */
  low: number;
  /** 成交额(元) */
  turnover?: number;
  /** 行情时间戳(ms)。实时接口无显式时间,用 Date.now() 兜底 */
  quoteTime: number;
  /** 最新交易日(由 K 线最后一根的日期确定) */
  tradeDate: number;
  /** 历史日K(最近 ~90 根,供详情页走势图) */
  klines: IndexKlinePoint[];
}

/** 基金详情(原 FundDetail,加 kind 标识) */
export interface FundDetail {
  kind: "fund";          // ← 新增
  // ... 其余字段保持不变
}
```

`details: Map<string, FundDetail | IndexDetail>`（store 侧）。访问时用 `detail.kind` 做窄化。

### 4.2 兼容性

- `FundItem.kind` 可选，`hydrate` 时对缺省项补 `"fund"`（见 §6.4）。
- `FundDetail` 加 `kind: "fund"` 后，现有解析器 `parsePingzhongdata` 需补一行 `kind: "fund"`。所有读取 `FundDetail` 的代码不窄化也能跑（只多读一个字段），但 UI 里新增分支前会显式判断。
- 旧的 `estimateHistory` 只对 fund 有意义；指数的刷新不写 `estimateHistory`。

## 5. 数据服务层

### 5.1 新增 `src/services/indexApi.ts`

```typescript
export const PRESET_INDICES: ReadonlyArray<{
  secid: string;
  name: string;
  market: "A股" | "港股" | "美股";
}> = [
  { secid: "1.000001", name: "上证指数", market: "A股" },
  { secid: "0.399001", name: "深证成指", market: "A股" },
  { secid: "0.399006", name: "创业板指", market: "A股" },
  { secid: "1.000688", name: "科创50", market: "A股" },
  { secid: "1.000300", name: "沪深300", market: "A股" },
  { secid: "1.000016", name: "上证50", market: "A股" },
  { secid: "1.000905", name: "中证500", market: "A股" },
  { secid: "0.899050", name: "北证50", market: "A股" },
  { secid: "100.HSI", name: "恒生指数", market: "港股" },
  { secid: "124.HSTECH", name: "恒生科技", market: "港股" },
  { secid: "100.DJIA", name: "道琼斯", market: "美股" },
  { secid: "100.NDX", name: "纳斯达克", market: "美股" },
  { secid: "100.SPX", name: "标普500", market: "美股" },
];

/** 拉单个指数实时行情 + 近 N 根日K */
export async function fetchIndexDetail(secid: string, klineLimit = 90): Promise<IndexDetail>;

/** 批量(并发控制,与 fetchFundDetails 对称) */
export async function fetchIndexDetails(secids: string[], concurrency = 5): Promise<Map<string, IndexDetail | Error>>;
```

**实现要点**:
- 复用 `fundApi.ts` 的 `fetchText`/`fetchJson` 思路（同样 UA + Referer + 超时）。考虑把 `fundApi.ts` 里私有的 `fetchText`/`fetchJson` 抽到一个共享的 `services/http.ts`，两个模块都 import。**这是设计 §11 提到的"顺手改"**。
- 行情接口返回 JSON，直接 `JSON.parse`（不像 `pingzhongdata` 是 JS 文件）。`data` 为 `null` 或 `rc !== 0` 视为 `FundNotFoundError`（secid 错误时）。
- K 线 `klines` 字符串按逗号切分，第 1/3 列为 `日期/收盘`，`equityReturn` 由相邻收盘价计算。
- `tradeDate` = 最后一根 K 线日期的零点时间戳；行情接口的 `f43` 即该日收盘点位，二者应一致（用作一致性校验，不一致时以 K 线最后一根为准并 warn）。

### 5.2 刷新循环（App.tsx / 主循环）

当前 `fetchFundDetails` 只拉基金。改为：

```typescript
async function refreshAll(funds: FundItem[]) {
  const fundCodes = funds.filter(f => (f.kind ?? "fund") === "fund").map(f => f.code);
  const indexSecids = funds.filter(f => f.kind === "index").map(f => f.code);
  const [fundMap, indexMap] = await Promise.all([
    fetchFundDetails(fundCodes),
    fetchIndexDetails(indexSecids),
  ]);
  // 合并两个 Map 后 setDetails
  const merged = new Map<string, FundDetail | IndexDetail | Error>();
  for (const [k, v] of fundMap) merged.set(k, v);
  for (const [k, v] of indexMap) merged.set(k, v);
  setDetails(merged);
}
```

`setDetails` 的签名从 `Map<string, FundDetail | Error>` 放宽到 `Map<string, FundDetail | IndexDetail | Error>`。

## 6. Store 与持久化

### 6.1 `details` 类型放宽

```typescript
details: Map<string, FundDetail | IndexDetail>;
```

### 6.2 `setDetails` 放宽

```typescript
setDetails: (map: Map<string, FundDetail | IndexDetail | Error>) => void;
```

### 6.3 新增 action（可选，简化 UI）

```typescript
/** 批量添加预设指数(去重) */
addIndices: (items: Array<{ secid: string; name: string }>) => void;
```

实现：对每个 item 调用现有 `addFund({ code: secid, name, kind: "index", addedAt: Date.now() })`。无需新逻辑，`addFund` 的去重 by code 对 secid 同样有效。

### 6.4 `hydrate` 迁移

```typescript
funds: (state.funds ?? []).map(f => ({ ...f, kind: f.kind ?? "fund" })),
```

### 6.5 估算历史

`recordEstimate` 只在 fund 分支调用（见 §7.3）。指数刷新跳过此步。

## 7. 告警

### 7.1 复用现有机制

指数用同样的 `alertUp/alertDown/alertOverride` 字段。`alerts.ts` 的阈值检查基于 `equityReturn`（基金）——指数用 `changePct`。统一抽象为"当日涨跌幅"。

### 7.2 alerts.ts 适配

`alerts.ts` 当前从 `FundDetail` 取 `equityReturn`。改为：

```typescript
function dailyChangePct(detail: FundDetail | IndexDetail): number {
  return detail.kind === "fund" ? detail.equityReturn : detail.changePct;
}
```

晨报（morning）/ 盘中阈值（afternoon）逻辑对指数同样适用。`isTradingHours` 是 A 股交易时段判断——对港股/美股指数，盘中通知可能不在 A 股时段触发。**本期简化处理**：港股/美股指数的盘中阈值告警仍按 A 股时段轮询（因为我们的刷新循环本来就是 A 股时段密集刷新），漏触发可接受；晨报（收盘后基于当日涨跌幅）对海外指数在 A 股收盘时刻未必是当日最终值，但作为"当日参考"足够。

> 设计取舍：要做"按指数所属市场分别计时"会让 alerts 复杂度翻倍，YAGNI。先按 A 股时段统一轮询，海外指数在 A 股交易时段内看到的涨跌幅也是有意义的实时数据。

### 7.3 刷新回调里的 recordEstimate

```typescript
for (const [code, val] of merged) {
  if (val instanceof Error) continue;
  if (val.kind === "fund") recordEstimate(code, val);  // 只基金采集
}
```

## 8. UI 变更

### 8.1 `AddFund.tsx` — 增加指数预设区

在现有基金搜索输入框**下方**，加一个分区：

```
┌─────────────────────────────┐
│ [搜索基金代码/拼音/名称...]  │  ← 现有,只搜基金
├─────────────────────────────┤
│ 常用指数                     │
│ A股  [上证] [深证] [创业板]…  │  ← chip 按钮,已添加的置灰
│ 港股  [恒生] [恒生科技]       │
│ 美股  [道指] [纳指] [标普]    │
└─────────────────────────────┘
```

- 点击 chip → `addIndices([{secid, name}])`，立即出现在自选列表。
- 已在自选中的（按 secid 去重）chip 显示为已添加态（置灰 + ✓），不可重复点。
- 基金搜索逻辑不变（仍是 6 位代码 + 候选过滤）。
- 6 位代码校验 `/^\d{6}$/` 只对基金分支生效；指数走 chip，不走输入框。

### 8.2 `FundRow.tsx` — 按资产类型渲染

```typescript
const detail = useFundStore(s => s.details.get(item.code));
if (detail?.kind === "index") {
  // 显示:名称 + 点位(price) + changePct% + quoteTime
  // 交易时段显示 quoteTime 时分,否则显示 tradeDate 日期
} else {
  // 现有基金渲染逻辑不变
}
```

指数行视觉与基金行对齐（同样的高度/字号/涨跌色），只是数值语义从"净值"变成"点位"。无需新组件，分支即可。

### 8.3 `DetailPanel.tsx` — 指数详情页

指数分支渲染：

| 区块 | 指数 | 基金(现有) |
|---|---|---|
| 头部 | 名称 + secid | 名称 + 代码 |
| 数值行 | 点位 + 涨跌幅 + 日期 | 净值 + 收益率 + 日期 |
| 估算条 | ❌ 不显示 | ✓ |
| 收益率卡片(1m/6m/1y/3y) | ❌ 不显示(改显示"今日开/高/低") | ✓ |
| 走势图 | ✓ K 线收盘点位(近 90 日) | ✓ 净值趋势 |
| 十大持仓 | ❌ 不显示 | ✓ |
| 历史净值表 | ❌ 不显示 | ✓ |
| 估算准确度 | ❌ 不显示 | ✓ |
| 基金经理 | ❌ 不显示 | ✓ |
| 单资产告警 override | ✓(复用) | ✓ |

指数详情额外显示"今日开/高/低/成交额"（行情接口已返回），填补没有收益率卡片的空白。

走势图复用现有 echarts 折线（`IndexKlinePoint` 与 `NetWorthPoint` 结构兼容：都有 `x/y/equityReturn`）。

### 8.4 文案

代码里"基金"在指数语境下改为"资产"/"自选"。状态栏 tooltip 等不区分（统一"自选行情"）。`AddFund` 标题可改为"添加自选"。

## 9. 错误处理

- secid 无效（用户不会手输，但预设清单可能过期）→ `fetchIndexDetail` 抛 `FundNotFoundError`（复用，消息改为"未找到指数 <secid>"），`setDetails` 存入 errors map，UI 行显示错误态（与基金失败一致）。
- 网络超时/失败 → `NetworkError`，同基金。
- K 线拉取失败但实时行情成功 → 降级：`klines=[]`，详情页走势图显示"暂无历史数据"，其余正常。不整体失败。
- 实时行情 `data:null` → 抛 `FundNotFoundError`。

## 10. 测试

### 10.1 新增 fixtures

`src/services/__fixtures__/index_quote_000001.json`（实时行情样本）
`src/services/__fixtures__/index_kline_000001.json`（K 线样本）

### 10.2 新增测试

`src/services/indexApi.test.ts`:
- 解析实时行情 JSON → IndexDetail（字段映射正确）
- 解析 K 线字符串数组 → IndexKlinePoint[]（日期解析、equityReturn 推算）
- `data:null` → FundNotFoundError
- K 线失败但行情成功 → klines=[] 降级
- `fetchIndexDetails` 并发 + 单个失败不影响其它

### 10.3 现有测试影响

- `parse.test.ts`: `parsePingzhongdata` 返回值多了 `kind:"fund"`，断言需补。
- `metrics.test.ts` / `alerts.test.ts`: 若引入 `dailyChangePct` 抽象，补指数分支用例。
- `loop.test.ts` / `sortFunds.test.ts`: 若刷新循环签名变了，补混合列表排序用例（基金+指数混排）。

## 11. 实施顺序（高内聚分步）

1. **类型层** (`types/fund.ts`): 加 `AssetKind`/`IndexDetail`/`IndexKlinePoint`，`FundDetail` 加 `kind`，`FundItem` 加 `kind?`。
2. **HTTP 抽取** (`services/http.ts`): 把 `fundApi.ts` 的 `fetchText`/`fetchJson` 移过来，两处 import。
3. **指数服务** (`services/indexApi.ts` + fixtures + test): `fetchIndexDetail`/`fetchIndexDetails`/`PRESET_INDICES`。
4. **解析补字段** (`services/parse.ts`): `parsePingzhongdata` 返回值加 `kind:"fund"`；修 `parse.test.ts`。
5. **Store 放宽** (`store/fundStore.ts`): `details`/`setDetails` 类型放宽，`hydrate` 迁移 `kind`，`addIndices` action。
6. **刷新循环** (`App.tsx` 或主循环所在): `refreshAll` 合并 fund+index。
7. **告警适配** (`services/alerts.ts`): `dailyChangePct` 抽象，指数用 changePct；`recordEstimate` 仅 fund。
8. **AddFund UI**: 指数预设 chip 区。
9. **FundRow UI**: 指数分支渲染。
10. **DetailPanel UI**: 指数详情分支（点位/开高低/走势图，隐藏基金专属区块）。
11. **回归测试**: 跑全量 `npm test`，手动验证预设 13 个 secid 实拉。

## 12. 风险与取舍

| 风险 | 取舍 |
|---|---|
| 海外指数按 A 股时段轮询,盘中告警可能不在其交易时段 | 接受(YAGNI);晨报基于当日涨跌幅仍有参考意义 |
| 恒生科技 secid 是 `124.` 而非 `100.`,易错 | 预设清单已实测固化,用户不手输 |
| 预设清单可能随时间失效(指数代码变动) | 失效时 `data:null` 优雅降级为错误态,不崩 |
| `FundDetail` 加 `kind` 是破坏性类型变更 | 所有消费方不窄化也能读(只多一字段);窄化处显式判断 |
| 指数无盘中估算,UI 数值行语义从"净值"变"点位" | 视觉对齐,文案适配;用户感知一致 |

## 13. 验收标准

- [ ] 13 个预设指数全部能添加并实时显示点位/涨跌幅
- [ ] 指数与基金在自选列表混合展示,排序/轮播/删除正常
- [ ] 指数详情页显示点位、开高低、90 日走势图,不显示基金专属区块
- [ ] 指数涨跌幅告警在阈值触发时推送通知(与基金体验一致)
- [ ] 老数据(纯基金)升级后正常加载,无报错
- [ ] `npm test` 全绿,新增指数服务测试覆盖解析/降级/并发
- [ ] 手动验证:断网时指数行显示错误态,不崩溃
