# 状态栏基金 (Menubar Fund)

一款 macOS 状态栏基金净值/估值查看器。常驻顶栏,轮播显示自选基金的盘中估算净值与涨跌,点击图标弹出悬浮窗管理自选、查看走势详情。

> 中文 A 股市场习惯:**涨红跌绿**。

---

## 项目缘起

[fishing-funds](https://github.com/1zilc/fishing-funds) 是一款优秀的开源 macOS 基金状态栏 App,产品形态与交互设计都值得学习。

本项目基于其产品形态与交互思路**从零重写**:数据源采用 `pingzhongdata` 接口,并在此基础上实现了**盘中实时估值**(基于前十大重仓股行情加权推算)。

**特别感谢** [1zilc/fishing-funds](https://github.com/1zilc/fishing-funds) 作者的产品设计与交互灵感。

---

## 功能

- 📊 **状态栏轮播**:顶栏标题轮播所有自选基金的盘中估算净值/涨跌(带基金简称),每 5 秒切换
- 📈 **盘中实时估值**:交易时段用前十大重仓股实时行情 × 持仓占比推算基金估算净值/涨幅(算法见下文)
- 🌐 **大盘指数**:内置 13 个常用指数一键添加(A股 8 + 港股 2 + 美股 3),与基金混合展示、共享刷新/告警/排序
- 🔍 **添加自选**:基金支持单只搜索(代码/名称/拼音)+ 批量添加;指数提供预设快捷添加(连选不跳回)
- 📋 **悬浮窗列表**:点状态栏图标弹出,显示所有自选的净值/估算/涨跌,失焦自动收起
- 🎚 **拖拽排序**:「默认」排序模式下按住行首手柄拖动重排(自定义顺序持久化),也可按估涨/日涨/1年排
- 📉 **详情页**:净值走势折线图(近1月/3月/1年/全部)、收益率、**前十大重仓股实时涨跌表格**、基金经理;指数详情显示点位/开高低/历史走势
- 🔄 **后台刷新**:默认每 60 秒刷新
- 💾 **本地持久化**:自选列表与设置自动保存,重启不丢失
- 🌙 **深色模式**:自动跟随系统

> **数据源**:基金走天天基金 `pingzhongdata`(净值/估值/持仓);指数走腾讯 `qt.gtimg.cn` + `web.ifzq.gtimg.cn`(实时点位/K线)。美股指数历史K线受数据源限制仅返回最近一日,详情页对历史不足时优雅降级。

## 截图

### 悬浮窗 · 自选列表(基金 + 指数混合)

点击状态栏图标弹出。基金与指数混合展示,每行数值前的标签标明数据来源:

- **估** 🔵 — 盘中估算值(基于持仓推算)
- **实·今** ⬜ — 今日收盘/实时实际数据
- **实·昨** ⬜ — 上一交易日实际数据

「默认」排序模式下,行首 `⋮⋮` 手柄可拖拽重排。

<img src="screenshots/01-watchlist.png" width="360" alt="自选列表" />

### 基金详情 · 走势与估值

点击任一基金展开。净值/涨跌幅 + 数据标签(估/实·今/实·昨)、盘中估算信息条、净值走势折线图(近1月/3月/1年/全部)、收益率、前十大重仓股实时涨跌表格、基金经理、估算准确度分析。

<img src="screenshots/02-fund-detail.png" width="360" alt="基金详情" />

### 指数详情 · 点位与走势

点击指数展开。实时点位 + 涨跌幅 + 今日开/最高/最低,90 日走势折线图与区间指标(累计收益/最大回撤/极值)。美股/海外指数历史K线不足时优雅降级提示。

<img src="screenshots/03-index-detail.png" width="360" alt="指数详情" />

### 添加面板 · 指数预设快捷添加

点击 + 展开。基金支持代码/名称/拼音搜索 + 批量添加;下方「常用指数」区按 A股/港股/美股 分组,点击 chip 一键添加(连选不跳回,已添加的显示 ✓ 置灰)。

<img src="screenshots/04-add-indices.png" width="360" alt="添加面板" />

### 状态栏 · 轮播标题

顶栏标题在所有自选间轮播(默认每 5 秒),格式「名称 估/实 净值↑涨幅%」。交易时段标「估」,收盘后标「实」,涨红跌绿:

![状态栏轮播标题](screenshots/05-statusbar.png)

---

## 盘中估值算法

盘中实时估值是本项目的核心功能——通过前十大重仓股的实时行情加权推算基金估算净值。

### 数据来源(均已实测可用)

| 数据 | 接口 | 说明 |
|------|------|------|
| 收盘净值/走势/经理 | `fund.eastmoney.com/pingzhongdata/<code>.js` | 上一交易日单位净值作为估算基准 |
| 前十大重仓占比 | `POST fundmobapi.../FundMNInverstPosition` | 季报数据,含持仓占比 `JZBL`、截止日 |
| 持仓股实时行情 | `push2.eastmoney.com/api/qt/ulist.np` | 盘中实时价格 `f2`、涨跌 `f3` |

### 算法(加权混合模型)

```
估算涨幅% = Σ(持仓股实时涨幅% × 持仓占比%) / 100
估算净值 = 上一交易日单位净值 × (1 + 估算涨幅 / 100)
```

**模型说明**:基金 = 前十大重仓(已知波动)+ 剩余资产(未知)。已知的重仓股按实际涨跌计入,剩余资产(小盘股+债券+现金)按「当日不动」假设(贡献 0),分母用 100(全基金),相当于把前十的波动摊到整个基金。

**为什么不用纯归一化(分母=前十占比)?** 纯归一化会假设「剩余资产也按同样比例波动」,对多数基金而言**高估**波动。实际剩余 50%+ 资产波动通常小于重仓股,混合模型更接近真实。真实值介于两者之间。

**可信度(覆盖率)**:UI 会显示 `覆盖资产 XX%`,即前十大重仓占基金总资产的比例。占比越高(如 80%),估算越接近真实;占比低(如 30%),偏差较大,仅供参考。

### 局限(诚实说明)

- **持仓数据滞后**:占比来自季报(有 1-3 个月延迟),基金经理调仓后估算会失真。UI 标注「持仓截止 YYYY-MM-DD」。
- **只覆盖前十**:前十通常占基金 40-60%,剩余资产未纳入。
- **非交易时段不估算**:收盘后/周末/节假日无实时行情,显示历史收盘净值。
- **非股票型基金**(纯债基/货基)持仓股少,估算不适用,自动回退收盘净值。

### 历史数据采集(为未来校准埋点)

App 每天自动采集 `{盘中估算涨幅, 收盘实际涨幅}` 配对样本,本地存储 60 天。目前仅采集不参与计算——待数据累积充分后,可用于量化估算误差、做数据驱动的校准。

---

## 技术栈

| 层 | 选型 | 说明 |
|----|------|------|
| 应用框架 | **Tauri 2** | Rust 主进程 + 系统 WebView,包体 ~15MB(Electron 同类约 150MB) |
| 前端 | **React 19 + TypeScript + Vite** | |
| 状态管理 | **Zustand** | 轻量,自选列表/缓存/设置 |
| 持久化 | **Tauri Store plugin** | JSON 落盘到用户配置目录 |
| 图表 | **ECharts** | 净值走势折线图 |
| 网络 | **Tauri http plugin** | 主进程发请求,绕 CORS |

## 项目结构

```
menubar-fund/
├── src/                          # 前端 (React + TS)
│   ├── services/
│   │   ├── http.ts               # 共享 HTTP(fetchText/fetchJson/fetchBytes/GBK解码)
│   │   ├── fundApi.ts            # 基金数据(请求/错误处理/估算算法)
│   │   ├── indexApi.ts           # 指数数据(腾讯源 + 13预设清单)
│   │   ├── parse.ts              # pingzhongdata/fundcode_search 解析(正则,非 eval)
│   │   ├── alerts.ts             # 涨跌阈值告警(基金用estimate/指数用changePct)
│   │   ├── sortFunds.ts          # 列表排序/过滤(added/估涨/日涨/1年)
│   │   └── *.test.ts             # 单测(170+ 用例)
│   ├── store/
│   │   ├── fundStore.ts          # Zustand 状态(基金+指数/估算/历史采集/拖拽)
│   │   └── persistence.ts        # Tauri store 持久化
│   ├── components/
│   │   ├── AddFund.tsx           # 添加面板(基金搜索/批量 + 指数预设chip)
│   │   ├── FundRow.tsx           # 自选列表行(数据标签 + 拖拽手柄)
│   │   ├── DetailPanel.tsx       # 详情页(基金走势/持仓 + 指数点位/开高低)
│   │   └── ErrorBoundary.tsx     # 渲染错误兜底
│   ├── types/fund.ts             # 类型(FundDetail/IndexDetail 可辨识联合)
│   └── utils/format.ts           # 格式化/状态栏标题/dataLabel(估/实·今/实·昨)
├── src-tauri/                    # Rust 主进程
│   ├── src/lib.rs                # Tray 状态栏 + 窗口管理 + MF_SCREENSHOT 截图模式
│   ├── tauri.conf.json           # 窗口/打包配置
│   └── capabilities/             # 权限(http 域名白名单:东方财富/腾讯)
├── scripts/install.sh            # macOS 26 安装脚本(裸二进制 + LaunchAgent)
├── docs/superpowers/             # 设计文档(specs) + 实现计划(plans)
└── screenshots/                  # 截图(5张:列表/基金详情/指数详情/添加面板/状态栏)
```

## 设计要点

- **数据层不吞错**:service 抛出语义化错误类型(`NetworkError`/`FundNotFoundError`/`ParseError`),UI 据此给出明确提示,而不是笼统的「添加失败」
- **正则解析,绝不 eval**:`pingzhongdata` 是 JS 文件,用平衡括号扫描 + JSON.parse 提取,每字段独立容错
- **数据源可替换**:数据层抽象为 service,若 `pingzhongdata` 也失效可替换实现

---

## 下载安装

### macOS 26 (Tahoe) 及以上 —— 推荐裸二进制方案

macOS 26 起,**未签名 .app bundle 无法注册状态栏项**(系统策略收紧,与本应用代码无关)。
本应用未做 Apple Developer 签名,因此 `.app` / `.dmg` 形式在 macOS 26 上状态栏图标不会显示。
**解法是用 release 编译的裸二进制 + LaunchAgent**(开机自启、崩溃自动重启):

```bash
git clone https://github.com/RealMoMo/menubar-fund.git
cd menubar-fund
npm install
npm run tauri build          # 生成 src-tauri/target/release/menubar-fund
./scripts/install.sh         # 安装裸二进制 + LaunchAgent,并立即启动
```

安装后:
- 二进制:`~/Applications/menubar-fund/menubar-fund`
- 自启配置:`~/Library/LaunchAgents/com.menubarfund.plist`(开机自启 + 崩溃重启)
- 数据:`~/Library/Application Support/com.menubarfund/`

```bash
# 常用命令
launchctl unload ~/Library/LaunchAgents/com.menubarfund.plist   # 停止
launchctl load   ~/Library/LaunchAgents/com.menubarfund.plist   # 启动
./scripts/install.sh --uninstall                                # 卸载
```

### macOS 25 (Sequoia) 及以下 —— 标准 .app

前往 [Releases](../../releases) 下载:

- **`menubar-fund.app`** — macOS 应用(Apple Silicon / Intel)
- **`menubar-fund.dmg`** — DMG 安装包

> 首次打开若提示「无法验证开发者」,在「系统设置 → 隐私与安全性」点击「仍要打开」即可。

## 本地开发

```bash
# 环境要求:Rust + Node.js
npm install

# 开发模式(热更新)
npm run tauri dev

# 运行测试(解析器/估算算法/状态管理)
npm test

# 打包 .app / .dmg
npm run tauri build
```

## 测试

```bash
npm test
```

覆盖:解析器健壮性(畸形输入/字段缺失)、盘中估算算法(加权/边界/覆盖率)、状态管理(添加/删除/持久化往返)。

---

## License

MIT
