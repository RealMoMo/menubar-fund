# macOS 26 (Tahoe) 状态栏图标不显示 — 排查记录与解法

> **写给未来的自己 / 接手的人**:如果你升级 macOS 后发现 menubar-fund 状态栏图标不见了,或者新打包后装上不显示,**先读这篇**。本文记录了一次完整的踩坑排查,根因和解法都已固化,不要再重复走弯路。

## TL;DR(太长不看)

- **症状**:app 装到 `/Applications/xxx.app`,状态栏(tray)图标不显示,但进程在跑、悬浮窗也能弹
- **根因**:macOS 26 (Tahoe) 起,对**未签名(或仅 ad-hoc 签名)的 `.app` bundle** 注册状态栏项有限制。`.app` 形式无论怎么改代码/配置都不显示
- **解法**:用 `npm run tauri build` 生成的**裸二进制** `src-tauri/target/release/menubar-fund` + LaunchAgent(开机自启),不要用 `.app` / `.dmg` 形式分发
- **一键安装**:`npm run tauri build && ./scripts/install.sh`
- **macOS 27 上点击只弹「退出」菜单、悬浮窗不出来**:不是本问题,看[第八节](#八macos-27左键点击只弹退出菜单悬浮窗不出来)(0.8.1 已修)

---

## 一、症状(怎么发现问题的)

1. `npm run tauri build` 打包出 `.app` / `.dmg`,装到 `/Applications`
2. 启动 app,进程正常跑、`stdout/stderr` 无报错、`tray build` 成功、`set_visible(true)` 成功
3. 但状态栏右上角**完全看不到图标**(不是折叠,是压根没渲染)
4. 系统设置「控制中心 → 在菜单栏中显示」已设为显示,状态栏也不拥挤,仍不显示
5. 同时:`npm run tauri dev` 跑的时候**能看到状态栏图标**

## 二、根因(为什么)

### 关键对比:dev 能显示,release .app 不能

| 运行形式 | 是否 .app bundle | 状态栏图标 |
|---------|-----------------|-----------|
| `npm run tauri dev`(debug 裸二进制 `target/debug/menubar-fund`) | ❌ 不是 | ✅ **显示** |
| 直接跑 `target/release/menubar-fund`(release 裸二进制) | ❌ 不是 | ✅ **显示** |
| 跑 `xxx.app/Contents/MacOS/xxx`(release .app bundle) | ✅ 是 | ❌ **不显示** |
| 跑 ad-hoc 签名后的 .app | ✅ 是 | ❌ **不显示** |

变量被精确隔离到**一个因素**:`.app` bundle 形式。

### 为什么 .app bundle 不行

macOS 26 (Tahoe) 收紧了状态栏项(`NSStatusItem`)的注册策略:
- **有 Apple Developer ID 签名 + 公证(Notarized)** 的 `.app` → 允许注册状态栏
- **ad-hoc 签名 或 未签名** 的 `.app` → 系统拒绝渲染其状态栏项(但不报错、不崩溃,app 静默跑着)

本应用是个人自建项目,没有付费 Apple Developer 账号,无法做 Developer ID 签名。ad-hoc 签名(`codesign -s -`)在 macOS 26 看来等同于未签名(`TeamIdentifier=not set`),所以无效。

**为什么裸二进制能绕过**:裸二进制不是 `.app` bundle,不经过 macOS 的 bundle 注册/签名校验链路,直接以进程身份创建 `NSStatusItem`,不受此限制。

## 三、走过的弯路(不要再试)

排查过程踩了以下坑,**全部无效**,列出以免重复:

| 尝试 | 结果 | 说明 |
|------|------|------|
| `app.manage(tray)` 防 drop | 无效 | Tauri 内部本就保活 tray,不是 drop 问题 |
| `tray.set_visible(true)` 显式调用 | 无效 | 日志显示成功,但 macOS 仍不渲染 |
| `icon_as_template(false)` 关 template | 无效 | template 模式不是根因 |
| build 后再 `set_title`(对应 Tauri issue #12060) | 无效 | 该 issue 是更早 macOS 版本的问题 |
| 去掉 `.menu()` / `show_menu_on_left_click` | 无效 | menu 配置不是根因 |
| 改 bundle identifier 去掉 `.app` 后缀 | 无效 | Tauri warning 提示过,但改了也没用 |
| `codesign --force --deep --sign -` ad-hoc 签名 | 无效 | macOS 26 视同未签名 |
| 清 LaunchServices / 重启 SystemUIServer / ControlCenter | 无效 | 系统服务状态不是根因 |
| 升级 Tauri 到最新 | 无解 | 当前 2.11.5 已是最新,新版没修这个(系统层问题) |

## 四、正确解法(裸二进制 + LaunchAgent)

### 安装

```bash
git clone https://github.com/RealMoMo/menubar-fund.git
cd menubar-fund
npm install
npm run tauri build          # 生成 src-tauri/target/release/menubar-fund
./scripts/install.sh         # 装裸二进制 + LaunchAgent,立即启动
```

`install.sh` 做的事:
1. 把 `src-tauri/target/release/menubar-fund` 复制到 `~/Applications/menubar-fund/menubar-fund`
2. 写入 LaunchAgent plist `~/Library/LaunchAgents/com.menubarfund.plist`(`RunAtLoad` + `KeepAlive`)
3. `launchctl load` 立即启动

### 行为

- **开机自启**:LaunchAgent `RunAtLoad`
- **崩溃自动重启**:LaunchAgent `KeepAlive`
- **退出**:右键状态栏图标 → 退出(但 KeepAlive 会立刻拉起);彻底停止用 `launchctl unload`

### 常用命令

```bash
launchctl unload ~/Library/LaunchAgents/com.menubarfund.plist   # 停止
launchctl load   ~/Library/LaunchAgents/com.menubarfund.plist   # 启动
./scripts/install.sh --uninstall                                # 卸载
```

## 五、副作用与取舍

裸二进制方案放弃了 `.app` bundle 的部分体验:

| 体验 | .app bundle | 裸二进制 |
|------|------------|---------|
| Spotlight 搜 app 名打开 | ✅ | ❌(但开机自启,不需要搜) |
| 拖到 Dock 固定 | ✅ | ❌(状态栏 app 本不需要 Dock 图标) |
| Launchpad 找图标 | ✅ | ❌ |
| 系统识别为正式 app | ✅ | ❌(显示为"终端"类进程) |
| 状态栏图标 | ❌(macOS 26) | ✅ |

对**菜单栏 app** 来说,这些副作用基本无感(本来就不要 Dock/Launchpad 图标)。

## 六、什么时候可以回到 .app 方案

满足以下**任一**条件,可以恢复 `.app` / `.dmg` 分发:

1. **申请了 Apple Developer 账号($99/年)**:做 Developer ID 签名 + 公证,`.app` 即可正常显示状态栏
2. **macOS 26 之后的版本放开了该限制**(系统层修复)
3. **Tauri 上游提供了绕过方案**(目前 2.11.5 没有)

在此之前,**本项目的 macOS 26+ 分发一律用裸二进制方案**。

## 七、验证清单(改 tray 代码后必跑)

```bash
# 1. dev 模式:状态栏应显示
npm run tauri dev

# 2. release 裸二进制:状态栏应显示;左键弹出/收起悬浮窗,右键弹出「退出」菜单
npm run tauri build
./src-tauri/target/release/menubar-fund &

# 3. (可选)release .app:macOS 26 上预期不显示,这是已知限制
open ./src-tauri/target/release/bundle/macos/menubar-fund.app
```

任何对 `src-tauri/src/lib.rs` 的 tray 代码改动,都要跑 1 和 2 确认状态栏图标正常。

## 八、macOS 27:左键点击只弹「退出」菜单,悬浮窗不出来

> **适用**:macOS 27(实测 27.3 / Build 26C62)。**症状**:点状态栏图标,弹出的是只有「退出」的原生下拉菜单,
> 悬浮窗不出现。升级前(macOS 26)同一个二进制完全正常。

### 根因

- tray-icon(0.24.1)在 macOS 上会把菜单**直接挂到 `NSStatusItem.menu`**。
  `show_menu_on_left_click(false)` 并不能阻止菜单弹出,它只是让 tray-icon 叠在按钮上的视图不去主动 `performClick`,
  实际靠这个叠加视图"吞掉"左键事件来阻止菜单。
- macOS 27 改了状态栏的事件分发:状态项只要挂了 `menu`,**系统在左键点击时直接弹菜单,
  鼠标事件不再送达按钮的子视图(按钮的 target/action 也不触发)**。点击回调根本收不到,悬浮窗自然不显示。
  右键事件不受影响。
- 用独立探针程序实测(裸二进制,CGEvent 模拟真实点击):

| 状态项写法 | 左键 | 右键 |
|-----------|------|------|
| `menu` + 叠加视图(tray-icon 现状) | ❌ 系统直接弹菜单,视图收不到事件 | ✅ 事件正常送达 |
| 无 `menu` + 叠加视图 | ✅ 事件正常送达 | ✅ 事件正常送达 |
| 无 `menu` + 按钮 target/action | ✅ | ✅ |
| `menu` + 按钮 target/action | ❌ 同样被系统拦截 | ❌ |

### 解法(0.8.1 起)

macOS 上**不把菜单挂到托盘**(`TrayIconBuilder` 不调 `.menu()`),左键点击事件恢复送达 → 照旧 toggle 悬浮窗;
右键抬起时在 `on_tray_icon_event` 里手动 `menu.popup(window)` 弹出退出菜单(Tauri 公开 API,
底层是 `popUpMenuPositioningItem:atLocation:inView:` 在鼠标处弹出)。其他平台保持原样(菜单照旧挂托盘)。

两个容易踩的小坑:`popup` 要把 `tauri::menu::ContextMenu` trait 引入作用域;取 `Window` 的 `get_window()`
在 Tauri 2.11 里需要 `tauri` 开 `unstable` feature(`WebviewWindow` 没有公开的转换方法)。

另外**手工验证别用 `cargo build --release`**:tauri 的 `build.rs` 里 `dev = !has_feature("custom-protocol")`,
直接 cargo 编译不带这个 feature 就是开发模式(去连 localhost 的 dev server),面板全白、托盘标题停在 `¥--`。
必须用 `npm run tauri build`。

### 排查手段(下次升级系统再用)

```bash
# 注意:zsh 里 log 是内建命令,必须写全路径 /usr/bin/log
/usr/bin/log show --last 10m --style compact --predicate 'process == "menubar-fund"'
```

- 点击后出现 `_NSGlassEffectWindow` / `NSMenuBarNavigateAction` → 系统弹了原生菜单
- 点击后 **没有** `isViewVisible(): ... window visible 1` → 悬浮窗根本没显示(点击回调没跑)
- 对比升级前的日志(同一二进制在 macOS 26 上点击后有 `window visible 1`、从未出现 `_NSGlassEffectWindow`),即可断定是系统行为变了

另外注意**双实例**:`/Applications/menubar-fund.app`(旧版)和 LaunchAgent 裸二进制可能同时在跑。
旧版 `.app` 在 macOS 26+ 没有状态栏图标,是看不见的"幽灵"实例,还会和新版抢写同一份数据文件。
先 `ps aux | grep menubar-fund` 确认只有一个实例,旧版 `.app` 可以直接删掉。
