#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod files;
fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![files::save_document])
        .run(tauri::generate_context!())
        .expect("无法创建 EasyMotorLab 窗口，请确认 WebView2 运行时可用。");
}
