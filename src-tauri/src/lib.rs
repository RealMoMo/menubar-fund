// 状态栏基金 - Tauri 主进程
// 职责:Tray 状态栏图标、左键点击 toggle 悬浮窗并定位、右键菜单(退出)、运行时改标题

use std::sync::{Arc, Mutex};
use tauri::{
    Manager,
    menu::{ContextMenu, Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    LogicalPosition,
};

/// 前端调用:设置状态栏标题(净值 + 涨跌)
#[tauri::command]
fn set_tray_title(app: tauri::AppHandle, title: String) {
    if let Some(tray) = app.tray_by_id("main-tray") {
        let _ = tray.set_title(Some(&title));
    }
}

/// 前端调用:切换状态栏图标为触发态(红点)/正常态
/// spec §5.5 辅助提示
#[tauri::command]
fn set_tray_alert(app: tauri::AppHandle, active: bool) {
    if let Some(tray) = app.tray_by_id("main-tray") {
        if active {
            // 触发态:用带红点的图标(编译期嵌入,避免运行期路径问题)
            if let Ok(icon) = tauri::image::Image::from_bytes(include_bytes!(
                "../icons/icon-alert.png"
            )) {
                let _ = tray.set_icon(Some(icon));
                let _ = tray.set_icon_as_template(false); // 彩色图标不用 template
            }
        } else {
            // 恢复默认图标 + template 模式
            let _ = tray.set_icon(app.default_window_icon().cloned());
            let _ = tray.set_icon_as_template(true);
        }
    }
}

/// 前端调用:切换"图钉"固定状态。固定后失焦不自动隐藏,方便按截图快捷键。
#[tauri::command]
fn set_pinned(app: tauri::AppHandle, pinned: bool) {
    if let Some(state) = app.try_state::<Arc<Mutex<bool>>>() {
        *state.lock().unwrap() = pinned;
    }
}

/// 前端调用:在 Finder 中高亮显示指定文件(导出备份后调用,让用户直观看到产物)。
/// 用 `open -R <path>`:macOS 原生方式,会在 Finder 中打开文件所在目录并选中该文件。
#[tauri::command]
fn reveal_in_finder(path: String) -> Result<(), String> {
    std::process::Command::new("open")
        .args(["-R", &path])
        .spawn()
        .map_err(|e| format!("无法在 Finder 中显示: {e}"))?;
    Ok(())
}

/// 前端调用:把备份内容直接写入下载目录(绕开 NSSavePanel 对话框——
/// accessory 应用弹该模态框会挂起不返回)。返回写入的完整路径。
/// 文件名格式 {prefix}-YYYY-MM-DD.json,如已存在则追加时分秒避免覆盖。
/// prefix 用于区分用途:"menubar-fund-backup"(主动导出)/"menubar-fund-pre-import"(导入前本地快照)。
#[tauri::command]
fn write_backup_to_downloads(
    app: tauri::AppHandle,
    content: String,
    prefix: Option<String>,
) -> Result<String, String> {
    use tauri::Manager;
    let path_resolver = app.path();
    let download_dir = path_resolver
        .download_dir()
        .map_err(|e| format!("无法获取下载目录: {e}"))?;

    let prefix = prefix.unwrap_or_else(|| "menubar-fund-backup".to_string());
    // 文件名:{prefix}-YYYY-MM-DD.json
    let now = chrono_like_date();
    let mut file_name = format!("{prefix}-{now}.json");
    let mut full = download_dir.join(&file_name);
    // 若已存在,追加时分秒
    if full.exists() {
        let ts = chrono_like_timestamp();
        file_name = format!("{prefix}-{now}-{ts}.json");
        full = download_dir.join(&file_name);
    }

    std::fs::write(&full, content).map_err(|e| format!("写入失败: {e}"))?;
    Ok(full.to_string_lossy().into_owned())
}

/// 生成 YYYY-MM-DD(不引入 chrono 依赖,用系统时间)
fn chrono_like_date() -> String {
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    // 简化:用本地时间(UTC+8 东八区,中国基金应用场景)。用 gmtime + 8h 近似。
    let secs_local = secs + 8 * 3600;
    let (y, m, d) = epoch_to_ymd(secs_local);
    format!("{y:04}-{m:02}-{d:02}")
}

/// 生成 HHMMSS
fn chrono_like_timestamp() -> String {
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let secs_local = secs + 8 * 3600;
    let h = (secs_local / 3600) % 24;
    let mi = (secs_local / 60) % 60;
    let s = secs_local % 60;
    format!("{h:02}{mi:02}{s:02}")
}

/// Unix 秒(UTC) → (年, 月, 日)。用经典 civil_from_days 算法。
fn epoch_to_ymd(secs: u64) -> (i32, u32, u32) {
    let days = (secs / 86400) as i64;
    // 1970-01-01 对应 days。Howard Hinnant 的 civil_from_days:
    let z = days + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = z - era * 146097; // [0, 146096]
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365; // [0, 399]
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100); // [0, 365]
    let mp = (5 * doy + 2) / 153; // [0, 11]
    let d = doy - (153 * mp + 2) / 5 + 1; // [1, 31]
    let m = if mp < 10 { mp + 3 } else { mp - 9 }; // [1, 12]
    (y as i32 + (if m <= 2 { 1 } else { 0 }), m as u32, d as u32)
}

/// 把悬浮窗定位到状态栏图标正下方
/// position 是 tray 事件的物理坐标(图标点击位置)
fn place_window(window: &tauri::WebviewWindow, position: (f64, f64)) {
    let (px, py) = position;
    let win_size = window.outer_size().ok();
    let (w, h) = win_size
        .map(|s| (s.width as f64, s.height as f64))
        .unwrap_or((360.0, 480.0));

    if let Ok(Some(monitor)) = window.monitor_from_point(px, py) {
        let scale = monitor.scale_factor();
        let pos = monitor.position();
        let size = monitor.size();

        // 物理坐标 → 相对当前显示器的逻辑坐标
        let logical_x = (px - pos.x as f64) / scale;
        // 状态栏在屏幕顶部,窗口放在图标下方
        let mut x = logical_x - w / 2.0;
        let mut y = 6.0;

        let screen_w = size.width as f64 / scale;
        let screen_h = size.height as f64 / scale;
        if x + w > screen_w - 4.0 {
            x = screen_w - w - 4.0;
        }
        if x < 4.0 {
            x = 4.0;
        }
        if y + h > screen_h - 4.0 {
            y = screen_h - h - 4.0;
        }

        let _ = window.set_position(LogicalPosition::new(
            pos.x as f64 / scale + x,
            pos.y as f64 / scale + y,
        ));
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_store::Builder::default().build())
        .plugin(tauri_plugin_notification::init())
        .invoke_handler(tauri::generate_handler![
            set_tray_title,
            set_tray_alert,
            set_pinned,
            reveal_in_finder,
            write_backup_to_downloads
        ])
        .setup(|app| {
            #[cfg(debug_assertions)]
            {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }

            // 退出菜单(基础项:退出)。
            // macOS 27 起,状态项只要挂了 menu,系统就会在左键点击时直接弹出该菜单并吞掉点击事件
            // (tray-icon 的 show_menu_on_left_click(false) 拦不住),所以 macOS 上不把菜单挂到托盘,
            // 改为收到右键抬起事件后手动弹出。左键单击仍走 toggle 悬浮窗。
            let quit_item = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&quit_item])?;

            // 创建状态栏图标
            // 注意:tray 必须 manage 到 app,否则 setup 结束后局部变量被 drop,
            // 图标会被销毁导致状态栏不显示
            let tray_builder = TrayIconBuilder::with_id("main-tray")
                .tooltip("状态栏基金")
                .icon(app.default_window_icon().cloned().unwrap())
                .icon_as_template(true)
                .title("¥--")
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| {
                    // 退出菜单点击
                    if event.id().as_ref() == "quit" {
                        app.exit(0);
                    }
                });

            // 其他平台照旧把菜单挂到托盘,由系统负责弹出
            #[cfg(not(target_os = "macos"))]
            let tray_builder = tray_builder.menu(&menu);

            // macOS:菜单由下面的右键事件处理手动弹出,闭包持有它以保活
            #[cfg(target_os = "macos")]
            let quit_menu = menu.clone();

            let tray = tray_builder
                .on_tray_icon_event(move |tray, event| {
                    // 只响应单击抬起
                    let app = tray.app_handle();
                    if let TrayIconEvent::Click {
                        button,
                        button_state: MouseButtonState::Up,
                        position,
                        ..
                    } = event
                    {
                        match button {
                            // 左键:toggle 悬浮窗
                            MouseButton::Left => {
                                if let Some(window) = app.get_webview_window("main") {
                                    if window.is_visible().unwrap_or(false) {
                                        let _ = window.hide();
                                    } else {
                                        place_window(&window, (position.x, position.y));
                                        let _ = window.show();
                                        let _ = window.set_focus();
                                    }
                                }
                            }
                            // 右键:在鼠标处弹出退出菜单
                            #[cfg(target_os = "macos")]
                            MouseButton::Right => {
                                if let Some(window) = app.get_window("main") {
                                    let _ = quit_menu.popup(window);
                                }
                            }
                            _ => {}
                        }
                    }
                })
                .build(app)?;
            app.manage(tray);

            // 失焦自动隐藏(类 menubar 体验)。截图模式(MF_SCREENSHOT)下居中显示且不隐藏。
            // "图钉"固定态(set_pinned 命令可切换)时失焦也不隐藏,方便按截图快捷键。
            if let Some(window) = app.get_webview_window("main") {
                if std::env::var("MF_SCREENSHOT").as_deref() == Ok("1") {
                    let _ = window.show();
                    // 截图模式:定位到主屏左上区(避开多显示器 center 跑偏)
                    let _ = window.set_position(LogicalPosition::new(80.0, 80.0));
                    let _ = window.set_focus();
                } else {
                    let pinned = Arc::new(Mutex::new(false));
                    app.manage(pinned.clone());
                    let win_clone = window.clone();
                    window.on_window_event(move |event| {
                        if let tauri::WindowEvent::Focused(false) = event {
                            let is_pinned = *pinned.lock().unwrap();
                            if !is_pinned {
                                let _ = win_clone.hide();
                            }
                        }
                    });
                }
            }

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
