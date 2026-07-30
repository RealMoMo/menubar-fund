import { useState } from "react";
import { useFundStore } from "../store/fundStore";
import { ensureNotificationPermission } from "../services/notification";
import { serializeBackup, parseBackup, mergeStates, BackupParseError } from "../services/backup";
import { exportToDownloads, importViaPicker, revealInFinder } from "../services/fileIo";

/** 读取当前 app 版本号(缓存),用于备份文件的 appVersion 追溯字段。
 *  Tauri 运行时下走 getVersion;非 Tauri 环境(测试)兜底 "0.0.0"。 */
let _appVersionCache: string | null = null;
async function appVersion(): Promise<string> {
  if (_appVersionCache) return _appVersionCache;
  try {
    const { getVersion } = await import("@tauri-apps/api/app");
    _appVersionCache = await getVersion();
  } catch {
    _appVersionCache = "0.0.0";
  }
  return _appVersionCache;
}

interface SettingsPanelProps {
  onClose: () => void;
  onImported?: () => void;
  /** 导入导出期间临时固定窗口(失焦不隐藏),避免切到 Finder/选择器时窗口消失。
   *  传入 true 固定,传入 false 恢复用户原本的图钉状态。返回 Promise,需 await。 */
  setOpPinned?: (pinned: boolean) => Promise<void>;
}

export function SettingsPanel({ onClose, onImported, setOpPinned }: SettingsPanelProps) {
  const settings = useFundStore((s) => s.settings);
  const setAlertEnabled = useFundStore((s) => s.setAlertEnabled);
  const setAlertUp = useFundStore((s) => s.setAlertUp);
  const setAlertDown = useFundStore((s) => s.setAlertDown);
  const setAlertMorningTime = useFundStore((s) => s.setAlertMorningTime);
  const setAlertAfternoonStart = useFundStore((s) => s.setAlertAfternoonStart);
  const [permError, setPermError] = useState<string | null>(null);
  // 进度提示(面板内状态条,info 态用)
  const [backupStatus, setBackupStatus] = useState<{ text: string; kind: "info" | "success" | "error" } | null>(null);
  const [backupBusy, setBackupBusy] = useState(false);
  // 结果模态弹框(完成时弹出,需用户点击关闭)
  const [modal, setModal] = useState<{ icon: string; title: string; desc: string } | null>(null);

  /** 恢复用户的图钉状态,但延迟到窗口重新获焦后(或超时兜底)。
   *  关键:导出/导入会弹 Finder/文件选择器导致窗口失焦,而该失焦事件晚于
   *  操作完成(finally)。若 finally 里立即恢复 pinned=false,失焦事件到达时
   *  pinned 已是 false,窗口就被隐藏了。改为等窗口重新获焦再恢复,确保
   *  失焦期间 pinned 始终为 true。 */
  const restorePinnedLater = () => {
    let restored = false;
    const doRestore = () => {
      if (restored) return;
      restored = true;
      window.removeEventListener("focus", doRestore);
      setOpPinned?.(false);
    };
    window.addEventListener("focus", doRestore);
    // 兜底:若 10 秒内未获焦(用户没点回窗口),也恢复,避免永久固定
    setTimeout(doRestore, 10000);
  };

  /** 导出备份:序列化 → 直接写入下载目录(绕开系统对话框)→ Finder 中高亮显示 */
  const handleExport = async () => {
    setBackupBusy(true);
    await setOpPinned?.(true); // 操作期间固定窗口,避免切到 Finder 时隐藏(需 await 确保 Rust 先设置好)
    setBackupStatus({ text: "正在导出到下载目录…", kind: "info" });
    try {
      const state = useFundStore.getState().exportPersisted();
      const backup = serializeBackup(state, await appVersion());
      const path = await exportToDownloads(JSON.stringify(backup, null, 2));
      const fileName = path.split("/").pop() ?? "";
      setBackupStatus(null);
      setModal({
        icon: "✅",
        title: "导出成功",
        desc: `已导出 ${backup.funds.length} 只自选\n文件:${fileName}\n已在 Finder 中高亮显示`,
      });
      // 在 Finder 中高亮显示产物,让用户直观确认成功
      revealInFinder(path).catch(() => {/* reveal 失败不影响导出结果 */});
    } catch (e) {
      console.error("[backup] 导出失败:", e);
      setBackupStatus(null);
      setModal({
        icon: "❌",
        title: "导出失败",
        desc: "请检查下载目录的写入权限或磁盘空间",
      });
    } finally {
      setBackupBusy(false);
      restorePinnedLater(); // 恢复用户图钉状态(延迟到窗口重新获焦后,见 helper 注释)
    }
  };

  /** 导入备份:先自动导出本地备份(保护,直写下载目录)→ 选文件并校验 → 合并 → 写入 */
  const handleImport = async () => {
    setBackupBusy(true);
    await setOpPinned?.(true); // 操作期间固定窗口,避免选文件时隐藏(需 await 确保 Rust 先设置好)
    setBackupStatus({ text: "正在保存保护备份(导入前的当前数据)到下载目录…", kind: "info" });
    try {
      // 1) 自动先导出本地当前状态作回滚保护(直写下载目录,文件名 pre-import 标识)
      let preImportPath: string | null = null;
      try {
        const cur = useFundStore.getState().exportPersisted();
        preImportPath = await exportToDownloads(
          JSON.stringify(serializeBackup(cur, await appVersion()), null, 2),
          "menubar-fund-pre-import-auto-backup"
        );
      } catch (e) {
        console.error("[backup] 保护备份失败:", e);
        setBackupStatus(null);
        setModal({ icon: "❌", title: "保护备份失败", desc: "导入前的本地快照保存失败,导入已中止" });
        return;
      }
      // 2) 选备份文件(webview input,绕开系统对话框)+ 读取并校验
      setBackupStatus({ text: "请在弹出的选择框中选择要导入的备份文件…", kind: "info" });
      const text = await importViaPicker();
      if (!text) {
        setBackupStatus(null);
        return; // 用户取消,静默
      }
      let remote;
      try {
        remote = parseBackup(text);
      } catch (e) {
        setBackupStatus(null);
        const msg = e instanceof BackupParseError ? e.message : "解析备份文件失败";
        if (!(e instanceof BackupParseError)) console.error("[backup] 解析失败:", e);
        setModal({ icon: "❌", title: "文件无效", desc: msg });
        return;
      }
      // 3) 合并 + 写入
      setBackupStatus({ text: "正在合并数据…", kind: "info" });
      const local = useFundStore.getState().exportPersisted();
      const merged = mergeStates(local, remote);
      useFundStore.getState().applyImportedMerged(merged);
      const preImportName = preImportPath ? preImportPath.split("/").pop() : "";
      setBackupStatus(null);
      setModal({
        icon: "✅",
        title: "导入成功",
        desc: `合并后共 ${merged.funds.length} 只自选${
          preImportName ? `\n导入前本地数据已存为 ${preImportName}` : ""
        }`,
      });
      onImported?.();
    } finally {
      setBackupBusy(false);
      restorePinnedLater();
    }
  };

  /** 开启提醒:触发系统授权弹窗,失败则弹回关闭 */
  const handleToggleEnabled = async (v: boolean) => {
    setPermError(null);
    if (v) {
      const granted = await ensureNotificationPermission();
      if (!granted) {
        setPermError("需要通知权限才能提醒,请在系统设置中授权");
        return; // 不开启
      }
    }
    setAlertEnabled(v);
  };

  const disabled = !settings.alertEnabled;

  return (
    <div className="detail-overlay" onClick={onClose}>
      <div className="detail-panel" onClick={(e) => e.stopPropagation()}>
        <div className="detail-header">
          <span className="detail-name">设置</span>
          <button className="icon-btn" onClick={onClose}>
            ✕
          </button>
        </div>

        <div className="detail-body">
          <div className="detail-section">
            <h4>涨跌提醒</h4>

            <div className="setting-row">
              <label className="setting-label">开启提醒</label>
              <input
                type="checkbox"
                checked={settings.alertEnabled}
                onChange={(e) => handleToggleEnabled(e.target.checked)}
              />
            </div>
            {permError && <div className="setting-error">{permError}</div>}

            <div className="setting-row">
              <label className="setting-label">涨超提醒 (%)</label>
              <input
                type="number"
                step="0.1"
                min="0"
                value={settings.alertUp ?? ""}
                disabled={disabled}
                onChange={(e) => {
                  const v = e.target.value;
                  setAlertUp(v === "" ? null : Math.max(0, Number(v)));
                }}
                placeholder="留空=不报涨超"
              />
            </div>

            <div className="setting-row">
              <label className="setting-label">跌超提醒 (%)</label>
              <input
                type="number"
                step="0.1"
                max="0"
                value={settings.alertDown ?? ""}
                disabled={disabled}
                onChange={(e) => {
                  const v = e.target.value;
                  setAlertDown(v === "" ? null : Math.min(0, Number(v)));
                }}
                placeholder="留空=不报跌超"
              />
            </div>

            <div className="setting-row">
              <label className="setting-label">上午检查点</label>
              <input
                type="time"
                min="09:30"
                max="11:29"
                value={settings.alertMorningTime}
                disabled={disabled}
                onChange={(e) => {
                  const v = e.target.value;
                  // clamp 到上午交易时段 09:30-11:29,避免越界导致窗口永不命中
                  if (v >= "09:30" && v <= "11:29") setAlertMorningTime(v);
                }}
              />
            </div>

            <div className="setting-row">
              <label className="setting-label">下午检查起点</label>
              <input
                type="time"
                min="13:00"
                max="14:59"
                value={settings.alertAfternoonStart}
                disabled={disabled}
                onChange={(e) => {
                  const v = e.target.value;
                  // clamp 到下午交易时段 13:00-14:59
                  if (v >= "13:00" && v <= "14:59") setAlertAfternoonStart(v);
                }}
              />
            </div>

            <div className="setting-hint">
              ℹ️ 每个交易日,按盘中估算涨幅在上午、下午收盘前各检查一次。
              下午检查起点到 15:00 收盘前持续监控。盯的是估值涨幅,是收盘前的预判。
            </div>
          </div>

          <div className="detail-section">
            <h4>数据管理</h4>
            <div className="setting-hint">
              导出当前自选、估值历史与设置为备份文件;导入时智能合并(本地自选不丢失),
              且会先自动保存一份当前数据作回滚保护。用于换机或重装恢复。
            </div>
            <div className="backup-actions">
              <button className="backup-btn" onClick={handleExport} disabled={backupBusy}>
                {backupBusy ? "处理中…" : "📤 导出备份"}
              </button>
              <button className="backup-btn" onClick={handleImport} disabled={backupBusy}>
                {backupBusy ? "处理中…" : "📥 导入备份"}
              </button>
            </div>
            {backupStatus && (
              <div className={`backup-status is-${backupStatus.kind}`}>
                {backupStatus.text}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 结果模态弹框(导入/导出完成时弹出) */}
      {modal && (
        <div className="modal-overlay" onClick={() => setModal(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-icon">{modal.icon}</div>
            <div className="modal-title">{modal.title}</div>
            <div className="modal-desc">
              {modal.desc.split("\n").map((line, i) => (
                <span key={i}>
                  {line}
                  <br />
                </span>
              ))}
            </div>
            <button className="modal-btn" onClick={() => setModal(null)}>
              知道了
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
