// Deixa as próximas músicas no PC enquanto a de agora toca. Uma por vez, com respiro, e sempre atrás de quem a pessoa quer ouvir já.
use crate::{api::R, motor::{Falha, Motivo}, store::State, yt};
use axum::{extract::State as St, Json};
use serde_json::{json, Map, Value};
use std::{collections::HashMap, sync::{atomic::{AtomicBool, Ordering}, Arc, Mutex}, time::{Duration, Instant}};

const PEDACO: u64 = 2 * 1024 * 1024;
static QUERO: Mutex<Vec<String>> = Mutex::new(Vec::new());
static ANDANDO: AtomicBool = AtomicBool::new(false);
/// Sem espaço para guardar no PC, o que dá para adiantar é o endereço do som.
static ACHADAS: Mutex<Option<HashMap<String, Instant>>> = Mutex::new(None);

/// O intervalo entre duas buscas de fundo. Pela conta é maior: ela é da pessoa, e muito pedido seguido chama atenção.
fn intervalo() -> Duration {
    #[cfg(debug_assertions)]
    if let Some(s) = std::env::var("SONORA_TESTE_RESPIRO").ok().and_then(|s| s.parse().ok()) { return Duration::from_secs(s); }
    Duration::from_secs(if yt::fora() { 15 } else { 5 })
}
/// Espera a vez de uma busca de fundo: ninguém esperando som agora, e um respiro desde a última.
pub async fn respiro() {
    static UMA: tokio::sync::Mutex<Option<Instant>> = tokio::sync::Mutex::const_new(None);
    let mut ultima = UMA.lock().await;
    if let Some(d) = ultima.and_then(|t| intervalo().checked_sub(t.elapsed())) { tokio::time::sleep(d).await; }
    while yt::ocupado() { tokio::time::sleep(Duration::from_millis(300)).await; }
    *ultima = Some(Instant::now());
}

fn achada(id: &str) -> bool { ACHADAS.lock().unwrap().as_ref().and_then(|m| m.get(id)).is_some_and(|t| t.elapsed() < Duration::from_secs(3 * 3600)) }
/// A primeira das pedidas que ainda falta. As que não existem ficam de fora.
fn falta(st: &State) -> Option<String> {
    QUERO.lock().unwrap().iter().find(|id| crate::guardadas::no_pc(st, id).is_none() && !achada(id) && yt::falhou(id).is_none()).cloned()
}
/// As músicas que a tela mandou, até o limite.
pub fn ids(lista: &Value, limite: usize) -> Vec<String> {
    lista.as_array().into_iter().flatten().filter_map(|x| x.as_str())
        .filter(|x| (6..=20).contains(&x.len()) && x.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')).take(limite).map(String::from).collect()
}
/// POST /api/adiantar { ids }: a tela manda as próximas da fila. A lista nova toma o lugar da anterior.
pub async fn pedir(St(st): St<Arc<State>>, Json(b): Json<Value>) -> R {
    let ids = ids(&b["ids"], 3);
    let mut estado = Map::new();
    for id in &ids {
        let e = if crate::guardadas::no_pc(&st, id).is_some() { "pc" } else if achada(id) { "pronta" } else if let Some(f) = yt::falhou(id) { f.motivo.nome() } else { "espera" };
        estado.insert(id.clone(), json!(e));
    }
    *QUERO.lock().unwrap() = ids;
    if falta(&st).is_some() && !ANDANDO.swap(true, Ordering::SeqCst) {
        tokio::spawn(async move { trabalha(&st).await; ANDANDO.store(false, Ordering::SeqCst); });
    }
    Ok(Json(json!({ "estado": estado })))
}
async fn trabalha(st: &Arc<State>) {
    while let Some(id) = falta(st) {
        if !yt::pronta(&id) { respiro().await; } // já achada por um palpite: falta só trazer
        if falta(st).as_deref() != Some(&id) { continue; } // a fila mudou enquanto esperava
        match traz(st, &id).await {
            Ok(()) => {}
            Err(f) if f.motivo == Motivo::NaoExiste => {} // fica anotada, e a fila pula ela
            Err(f) => { crate::diz!("adiantar {id}: {}", f.texto); return; } // rede, login ou pausa: a tela pede de novo daqui a pouco
        }
    }
}
fn sem_rede() -> Falha { Falha::nova(Motivo::Rede, "Sem resposta do YouTube. Pode ser a internet.") }
/// Baixa a música inteira para as guardadas. Se o endereço morrer no meio, pega outro e continua do mesmo ponto.
async fn traz(st: &Arc<State>, id: &str) -> Result<(), Falha> {
    let (mut pos, mut outra) = (0u64, false);
    let mut src = yt::fundo(yt::audio_source(id)).await?;
    if src.size == 0 || !crate::guardadas::ligado(st) { ACHADAS.lock().unwrap().get_or_insert_with(HashMap::new).insert(id.into(), Instant::now()); return Ok(()); }
    while pos < src.size {
        let fim = (pos + PEDACO).min(src.size) - 1;
        let r = crate::net::http().get(&src.url).header("User-Agent", &src.ua).header("Range", format!("bytes={pos}-{fim}")).timeout(Duration::from_secs(40)).send().await;
        let b = match r { Ok(r) if r.status().is_success() => r.bytes().await.map_err(|_| sem_rede())?, _ if !outra => {
            outra = true;
            yt::forget(id);
            let nova = yt::fundo(yt::audio_source(id)).await?;
            if nova.size != src.size || nova.itag != src.itag { pos = 0; }
            src = nova;
            continue;
        } _ => return Err(sem_rede()) };
        if b.is_empty() { return Err(sem_rede()); }
        crate::guardadas::trecho(st, id, &src, pos, &b);
        pos += b.len() as u64;
    }
    Ok(())
}
