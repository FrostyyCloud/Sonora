#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod api;
mod downloads;
mod extra;
mod helper;
mod lyrics;
mod mobile;
mod more;
mod playlists;
mod store;
mod yt;

use std::sync::Arc;
use tauri::{WebviewUrl, WebviewWindowBuilder};

pub fn port() -> u16 {
    std::env::var("SONORA_PORT").ok().and_then(|p| p.parse().ok()).unwrap_or(47823)
}

fn main() {
    let st = Arc::new(store::State::load());
    helper::start(port(), &st.dir);
    let listener = std::net::TcpListener::bind(("127.0.0.1", port())).expect("porta ocupada");
    listener.set_nonblocking(true).unwrap();

    // servidor local (axum) em outra thread
    let warm = st.clone();
    let lan = st.clone();
    let lan_covers = st.clone();
    let app = api::router(st);
    std::thread::spawn(move || {
        let rt = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().unwrap();
        rt.block_on(async move {
            // aquece o YouTube e o helper enquanto a janela abre
            tokio::spawn(async move {
                let _ = yt::HOME_FILE.set(warm.dir.join("home-cache.json"));
                let _ = tokio::join!(yt::init(&warm.root), helper::get("/account"));
            });
            if mobile::enabled(&lan) {
                if let Err(e) = mobile::start(lan, port()).await { eprintln!("{e}"); }
            }
            let covers = lan_covers;
            tokio::spawn(async move {
                for d in store::read_json(&covers.dir.join("downloads.json"), serde_json::json!([])).as_array().cloned().unwrap_or_default() {
                    let url = store::s(&d, "thumb");
                    if !url.starts_with("https://") { continue; }
                    let path = api::img_cache_path(&covers.root, &url);
                    if path.exists() { continue; }
                    if let Ok(r) = reqwest::get(&url).await {
                        if r.status().is_success() { if let Ok(b) = r.bytes().await { let _ = std::fs::write(path, &b); } }
                    } else { break; }
                }
            });
            let l = tokio::net::TcpListener::from_std(listener).unwrap();
            axum::serve(l, app).await.unwrap();
        });
    });

    tauri::Builder::default()
        .setup(|app| {
            let url: tauri::Url = format!("http://127.0.0.1:{}/", port()).parse().unwrap();
            WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url))
                .title("Sonora")
                .inner_size(1286.0, 721.0)
                .min_inner_size(900.0, 600.0)
                .build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("erro ao abrir o Sonora");
}
