#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod adiantar;
mod aleatorio;
mod api;
mod atualizar;
mod blur;
mod cofre;
mod contas;
mod diario;
mod downloads;
mod extra;
mod guardadas;
mod helper;
mod lyrics;
mod sincronia;
mod mobile;
mod more;
mod motor;
mod motor_versao;
mod net;
mod palpite;
mod paravoce;
mod playlists;
mod sala;
mod store;
mod upnp;
mod yt;

use std::sync::Arc;
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

/// Para conferir o programa pronto sem tomar a tela de quem está usando o PC: as janelas abrem fora dela e sem foco.
pub fn quieto() -> bool { std::env::var_os("SONORA_QUIETO").is_some() }
/// O canto de baixo da tela, já do lado de fora. Longe de qualquer monitor não serve: aí a posição é ignorada e a janela abre no meio da tela.
pub fn canto<M: Manager<tauri::Wry>>(app: &M) -> (f64, f64) {
    app.app_handle().primary_monitor().ok().flatten().map_or((0.0, 0.0), |m| {
        let (p, s, f) = (m.position(), m.size(), m.scale_factor());
        ((p.x as f64 + s.width as f64 - 1.0) / f, (p.y as f64 + s.height as f64 - 1.0) / f)
    })
}
pub fn port() -> u16 {
    std::env::var("SONORA_PORT").ok().and_then(|p| p.parse().ok()).unwrap_or(47823)
}

fn main() {
    let st = Arc::new(store::State::load());
    if atualizar::on_start(&st) { return; }
    guardadas::iniciar(&st.root);
    diario::iniciar(&st.root);
    motor_versao::iniciar(&st.root);
    motor::limpar();
    contas::iniciar();
    yt::lembra();
    helper::start(port(), &st.dir);
    let listener = std::net::TcpListener::bind(("127.0.0.1", port())).expect("porta ocupada");
    listener.set_nonblocking(true).unwrap();

    // servidor local (axum) em outra thread
    let warm = st.clone();
    let upd = st.clone();
    let closing = st.clone();
    let lan = st.clone();
    let lan_covers = st.clone();
    let da_sala = st.clone();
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
            tokio::spawn(atualizar::watch(upd));
            tokio::spawn(motor_versao::vigia());
            yt::vigia();
            tokio::spawn(sala::caminho_proprio(da_sala));
            let covers = lan_covers;
            tokio::spawn(async move {
                // espera a abertura terminar: guardar capas não tem pressa
                tokio::time::sleep(std::time::Duration::from_secs(12)).await;
                for d in downloads::manifest(&covers).values() {
                    let url = store::s(d, "thumb");
                    if !url.starts_with("https://") { continue; }
                    let path = api::img_cache_path(&covers.root, &url);
                    if path.exists() { continue; }
                    if let Ok(r) = net::http().get(&url).timeout(std::time::Duration::from_secs(20)).send().await {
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
            let _ = contas::APP.set(app.handle().clone());
            let url: tauri::Url = format!("http://127.0.0.1:{}/", port()).parse().unwrap();
            let w = WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url));
            let (x, y) = canto(app);
            let w = if quieto() { w.position(x, y).focused(false).skip_taskbar(true) } else { w };
            // só na versão de desenvolvimento: os testes mexem na janela do próprio Sonora
            #[cfg(debug_assertions)]
            let w = match std::env::var("SONORA_TESTE") {
                Ok(p) => w.position(x, y).focused(false).skip_taskbar(true).data_directory(std::path::PathBuf::from(std::env::var_os("SONORA_DATA_BASE").expect("teste sem SONORA_DATA_BASE")).join("tela")).additional_browser_args(&format!("--mute-audio --remote-debugging-port={p} --disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,CalculateNativeWinOcclusion")),
                Err(_) => w,
            };
            w
                .title("Sonora")
                .inner_size(1286.0, 721.0)
                .min_inner_size(900.0, 600.0)
                .build()?;
            Ok(())
        })
        .on_window_event(move |w, e| {
            if w.label() == "main" && matches!(e, tauri::WindowEvent::Destroyed) {
                sala::ao_fechar();
                motor::fechar();
                atualizar::on_close(&closing);
                w.app_handle().exit(0); // a janela de login não segura o app aberto
            }
        })
        .run(tauri::generate_context!())
        .expect("erro ao abrir o Sonora");
}
