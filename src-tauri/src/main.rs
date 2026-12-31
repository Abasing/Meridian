// MERIDIAN desktop shell (Tauri v2).
// The game itself is the static Vite build in ../dist — fully offline,
// IndexedDB persistence, no backend. This wrapper only hosts the window.
// Note: the game is served from the tauri:// protocol inside the webview,
// so IndexedDB works exactly like the browser build.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("error while running MERIDIAN");
}
