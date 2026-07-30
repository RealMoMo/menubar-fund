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

/** 在 Finder 中高亮显示指定文件(导出成功后调用,直观确认产物) */
export async function revealInFinder(path: string): Promise<void> {
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("reveal_in_finder", { path });
}
