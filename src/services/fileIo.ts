// 文件读写薄封装:隔离 Tauri fs 插件 / Rust 命令 / Webview API(spec §6.2)
// 这一层只做 I/O,不含业务逻辑,便于测试时 mock
//
// 重要背景:menubar-fund 是 accessory(LSUIElement)应用,macOS 下弹系统文件对话框
// (NSSavePanel/NSOpenPanel)会挂起不返回。故:
// - 导出:Rust 命令 write_backup_to_downloads 直接写下载目录,绕开保存对话框
// - 导入:用 webview 内置 <input type="file"> + FileReader,绕开打开对话框

/**
 * 导出备份:直接写入下载目录(绕开 NSSavePanel),返回写入的完整路径。
 * @param content JSON 文本
 * @param prefix 文件名前缀,区分用途:
 *   "menubar-fund-backup"(主动导出,默认)/"menubar-fund-pre-import"(导入前本地快照)
 */
export async function exportToDownloads(
  content: string,
  prefix = "menubar-fund-backup"
): Promise<string> {
  const { invoke } = await import("@tauri-apps/api/core");
  return await invoke<string>("write_backup_to_downloads", { content, prefix });
}

/**
 * 导入备份:用 webview 的 <input type="file"> 让用户选文件,FileReader 读文本。
 * 完全绕开 NSOpenPanel(accessory 应用下会挂起)。取消选文件返回 null。
 * @param accept 文件类型过滤,如 ".json"
 */
export async function importViaPicker(accept = ".json,application/json"): Promise<string | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.style.position = "fixed";
    input.style.left = "-9999px";
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) {
        resolve(null);
        return;
      }
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = () => resolve(null);
      reader.readAsText(file);
    };
    // 用户取消选择(对话框关闭但没选文件):用 window focus 事件兜底
    // 多数 webview 下 onchange 在取消时不触发,需额外检测
    input.addEventListener("cancel", () => resolve(null));
    document.body.appendChild(input);
    input.click();
    // 清理 DOM 节点(异步,避免影响 click)
    setTimeout(() => input.remove(), 60000);
  });
}

/** 在 Finder 中高亮显示指定文件(导出成功后调用,直观确认产物) */
export async function revealInFinder(path: string): Promise<void> {
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("reveal_in_finder", { path });
}
