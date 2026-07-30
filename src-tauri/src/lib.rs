// 状态栏基金 - Tauri 主进程
// 职责:Tray 状态栏图标、左键点击 toggle 悬浮窗并定位、右键菜单(退出)、运行时改标题

use std::sync::{Arc, Mutex};
use tauri::{
    Manager,
    menu::{Menu, MenuItem},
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

/// 前端调用:临时把 app 激活策略切到 Regular(前台)。
/// 背景:菜单栏(accessory)应用在 macOS 下弹 NSSavePanel/NSOpenPanel 模态框会挂起不返回,
/// 必须先切到 Regular 让 app 获得前台资格。对话框结束后调用 set_activation_policy_accessory 切回。
#[tauri::command]
fn set_activation_policy_regular(app: tauri::AppHandle) {
    let _ = app.set_activation_policy(tauri::ActivationPolicy::Regular);
}

/// 前端调用:把 app 激活策略切回 Accessory(菜单栏/后台),恢复无 Dock 图标状态。
#[tauri::command]
fn set_activation_policy_accessory(app: tauri::AppHandle) {
    let _ = app.set_activation_policy(tauri::ActivationPolicy::Accessory);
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
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .invoke_handler(tauri::generate_handler![
            set_tray_title,
            set_tray_alert,
            set_pinned,
            reveal_in_finder,
            set_activation_policy_regular,
            set_activation_policy_accessory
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

            // 右键菜单(基础项:退出)。左键单击仍走 toggle 悬浮窗。
            let quit_item = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&quit_item])?;

            // 创建状态栏图标
            // 注意:tray 必须 manage 到 app,否则 setup 结束后局部变量被 drop,
            // 图标会被销毁导致状态栏不显示
            let tray = TrayIconBuilder::with_id("main-tray")
                .tooltip("状态栏基金")
                .icon(app.default_window_icon().cloned().unwrap())
                .icon_as_template(true)
                .title("¥--")
                .show_menu_on_left_click(false)
                .menu(&menu)
                .on_menu_event(|app, event| {
                    // 右键菜单点击
                    if event.id().as_ref() == "quit" {
                        app.exit(0);
                    }
                })
                .on_tray_icon_event(|tray, event| {
                    // 只响应左键单击抬起
                    let app = tray.app_handle();
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        position,
                        ..
                    } = event
                    {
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
