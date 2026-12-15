#!/usr/bin/env bash
# menubar-fund 安装脚本(macOS)
#
# 背景:macOS 26(Tahoe) 起,未签名 .app bundle 无法注册状态栏项。
# 解法:用 release 编译的裸二进制 + LaunchAgent(开机自启 + 崩溃重启)。
#
# 用法:
#   仓库内:npm run tauri build    # 先打包(生成 target/release/menubar-fund)
#           ./scripts/install.sh  # 安装到 ~/Applications/menubar-fund/
#   Releases 的 release 包内:解压后直接 ./install.sh(二进制与脚本同目录)
#
# 卸载:./scripts/install.sh --uninstall

set -e

INSTALL_DIR="$HOME/Applications/menubar-fund"
BIN_PATH="$INSTALL_DIR/menubar-fund"
PLIST="$HOME/Library/LaunchAgents/com.menubarfund.plist"
LABEL="com.menubarfund"

# === 卸载模式 ===
if [ "$1" = "--uninstall" ]; then
  echo "卸载 menubar-fund..."
  launchctl unload "$PLIST" 2>/dev/null || true
  rm -f "$PLIST"
  rm -rf "$INSTALL_DIR"
  echo "已卸载(数据 ~/Library/Application Support/com.menubarfund 保留,如需删除手动 rm)"
  exit 0
fi

# === 安装模式 ===
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
# 仓库内运行:用本地构建产物;release 包内运行:二进制与脚本同目录
SRC_BIN="$(cd "$SCRIPT_DIR/.." && pwd)/src-tauri/target/release/menubar-fund"
[ -f "$SRC_BIN" ] || SRC_BIN="$SCRIPT_DIR/menubar-fund"

if [ ! -f "$SRC_BIN" ]; then
  echo "错误: 找不到可执行文件 $SRC_BIN"
  echo "请先运行 npm run tauri build,或使用 Releases 里的 release 包"
  exit 1
fi

echo "1. 安装裸二进制到 $INSTALL_DIR"
mkdir -p "$INSTALL_DIR"
cp "$SRC_BIN" "$BIN_PATH"
chmod +x "$BIN_PATH"
# 从 Releases 下载解压的文件带 quarantine 标记:未签名(ad-hoc)二进制被 Gatekeeper 拦截后会被直接 kill,
# LaunchAgent 的 KeepAlive 会无限重启。这里主动去掉;本地构建的文件没有该标记,此步无影响。
xattr -d com.apple.quarantine "$BIN_PATH" 2>/dev/null || true

echo "2. 配置 LaunchAgent(开机自启 + 崩溃重启)"
mkdir -p "$(dirname "$PLIST")"  # 全新 macOS 账户可能没有 ~/Library/LaunchAgents
cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>$LABEL</string>
    <key>ProgramArguments</key>
    <array>
        <string>$BIN_PATH</string>
    </array>
    <key>RunAtLoad</key>
    <true/>
    <key>KeepAlive</key>
    <true/>
    <key>ProcessType</key>
    <string>Interactive</string>
</dict>
</plist>
EOF

echo "3. 启动"
launchctl unload "$PLIST" 2>/dev/null || true
launchctl load "$PLIST"

echo ""
echo "✅ 安装完成"
echo "   位置: $BIN_PATH"
echo "   自启: $PLIST"
echo "   数据: ~/Library/Application Support/com.menubarfund/"
echo ""
echo "常用命令:"
echo "   停止: launchctl unload $PLIST"
echo "   启动: launchctl load $PLIST"
echo "   卸载: $0 --uninstall"
