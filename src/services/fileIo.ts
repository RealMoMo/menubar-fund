// 文件读写薄封装:隔离 Tauri dialog/fs 插件 API(spec §6.2)
// 这一层只做 I/O,不含业务逻辑,便于测试时 mock

/**
 * 在 app 为前台(Regular 激活策略)期间执行 fn,完成后切回 Accessory(菜单栏/后台)。
 * 必要性:macOS 下 accessory(无 Dock 图标)应用弹 NSSavePanel/NSOpenPanel 模态框会挂起不返回,
 * 必须先切到 Regular 让 app 获得前台资格,对话框才能正常显示并返回。
 */
async function withRegularPolicy<T>(fn: () => Promise<T>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  try {
    await invoke("set_activation_policy_regular");
    // 激活切换需要让出主线程一帧,确保 NSApplication 状态生效
    await new Promise((r) => setTimeout(r, 50));
    return await fn();
  } finally {
    await invoke("set_activation_policy_accessory").catch(() => {});
  }
}

/** 弹出"保存"对话框,返回用户选择的绝对路径;取消返回 null */
export async function pickSavePath(defaultName: string): Promise<string | null> {
  return withRegularPolicy(async () => {
    const { save } = await import("@tauri-apps/plugin-dialog");
    const path = await save({
      defaultPath: defaultName,
      filters: [{ name: "JSON", extensions: ["json"] }],
    });
    return path ?? null;
  });
}

/** 弹出"打开"对话框,返回用户选择的绝对路径;取消返回 null */
export async function pickOpenPath(): Promise<string | null> {
  return withRegularPolicy(async () => {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const path = await open({
      multiple: false,
      directory: false,
      filters: [{ name: "JSON", extensions: ["json"] }],
    });
    // open 返回 string | string[] | null(单选时为 string | null)
    return typeof path === "string" ? path : null;
  });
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
