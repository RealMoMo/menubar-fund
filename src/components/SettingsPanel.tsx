import { useState } from "react";
import { useFundStore } from "../store/fundStore";
import { ensureNotificationPermission } from "../services/notification";
import { serializeBackup, parseBackup, mergeStates, BackupParseError } from "../services/backup";
import { pickSavePath, pickOpenPath, writeTextFile, readTextFile, revealInFinder } from "../services/fileIo";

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
}

export function SettingsPanel({ onClose, onImported }: SettingsPanelProps) {
  const settings = useFundStore((s) => s.settings);
  const setAlertEnabled = useFundStore((s) => s.setAlertEnabled);
  const setAlertUp = useFundStore((s) => s.setAlertUp);
  const setAlertDown = useFundStore((s) => s.setAlertDown);
  const setAlertMorningTime = useFundStore((s) => s.setAlertMorningTime);
  const setAlertAfternoonStart = useFundStore((s) => s.setAlertAfternoonStart);
  const [permError, setPermError] = useState<string | null>(null);
  const [backupStatus, setBackupStatus] = useState<{ text: string; kind: "info" | "success" | "error" } | null>(null);
  const [backupBusy, setBackupBusy] = useState(false);

  /** 导出备份:序列化当前状态 → 选保存路径 → 写文件 → 在 Finder 中显示 */
  const handleExport = async () => {
    setBackupBusy(true);
    setBackupStatus({ text: "正在准备导出…", kind: "info" });
    try {
      const state = useFundStore.getState().exportPersisted();
      const backup = serializeBackup(state, await appVersion());
      const today = new Date().toISOString().slice(0, 10);
      const path = await pickSavePath(`menubar-fund-backup-${today}.json`);
      if (!path) {
        setBackupStatus(null); // 用户取消,清空加载提示
        return;
      }
      setBackupStatus({ text: "正在写入文件…", kind: "info" });
      await writeTextFile(path, JSON.stringify(backup, null, 2));
      setBackupStatus({ text: `✅ 已导出 ${backup.funds.length} 只自选`, kind: "success" });
      // 在 Finder 中高亮显示产物,让用户直观确认成功
      revealInFinder(path).catch(() => {/* reveal 失败不影响导出结果 */});
    } catch (e) {
      console.error("[backup] 导出失败:", e);
      setBackupStatus({ text: "❌ 导出失败,请检查写入权限或磁盘空间", kind: "error" });
    } finally {
      setBackupBusy(false);
    }
  };

  /** 导入备份:先自动导出本地备份(保护)→ 校验 → 合并 → 写入 */
  const handleImport = async () => {
    setBackupBusy(true);
    setBackupStatus({ text: "请选择要导入的备份文件…", kind: "info" });
    try {
      // 1) 选备份文件
      const openPath = await pickOpenPath();
      if (!openPath) {
        setBackupStatus(null);
        return; // 用户取消
      }
      // 2) 自动先导出本地当前状态作回滚保护
      setBackupStatus({ text: "请选择保护备份的保存位置(导入前的当前数据)…", kind: "info" });
      const today = new Date().toISOString().slice(0, 10);
      const savePath = await pickSavePath(`menubar-fund-backup-${today}.json`);
      if (!savePath) {
        setBackupStatus({ text: "ℹ️ 已取消(未保存保护备份,导入中止)", kind: "info" });
        return;
      }
      setBackupStatus({ text: "正在保存保护备份…", kind: "info" });
      try {
        const cur = useFundStore.getState().exportPersisted();
        await writeTextFile(savePath, JSON.stringify(serializeBackup(cur, await appVersion()), null, 2));
      } catch (e) {
        console.error("[backup] 保护备份失败:", e);
        setBackupStatus({ text: "❌ 保护备份保存失败,导入中止", kind: "error" });
        return;
      }
      // 3) 读取并校验备份文件
      setBackupStatus({ text: "正在读取并校验备份文件…", kind: "info" });
      let remote;
      try {
        const text = await readTextFile(openPath);
        remote = parseBackup(text);
      } catch (e) {
        if (e instanceof BackupParseError) {
          setBackupStatus({ text: `❌ ${e.message}`, kind: "error" });
        } else {
          console.error("[backup] 读取失败:", e);
          setBackupStatus({ text: "❌ 读取备份文件失败", kind: "error" });
        }
        return;
      }
      // 4) 合并 + 写入
      setBackupStatus({ text: "正在合并数据…", kind: "info" });
      const local = useFundStore.getState().exportPersisted();
      const merged = mergeStates(local, remote);
      useFundStore.getState().applyImportedMerged(merged);
      setBackupStatus({ text: `✅ 已导入:合并后共 ${merged.funds.length} 只自选`, kind: "success" });
      onImported?.();
    } finally {
      setBackupBusy(false);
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
    </div>
  );
}
