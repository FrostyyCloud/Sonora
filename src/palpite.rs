// O som da música que a pessoa deve tocar já começa a ser buscado antes do clique: a que está sob o ponteiro, a primeira da busca,
// a primeira da lista, a próxima da fila e, com o que sobrar, as que estão na tela. É só um palpite: tem limite, não baixa a música e, se der errado, não aparece nada na tela.
use crate::{api::R, store::State, yt};
use axum::{extract::State as St, Json};
use serde_json::{json, Value};
use std::{sync::{atomic::{AtomicBool, Ordering}, Arc, Mutex}, time::{Duration, Instant}};

const JUNTOS: usize = 4;
const DA_TELA: usize = 3; // dos que andam juntos, quantos podem ser só da tela: sobra lugar para o que está sob o ponteiro
const SALDO: f64 = 16.0; // quantos seguidos
const GUARDADO: f64 = 6.0; // a tela não gasta este tanto do saldo
const VOLTA: f64 = 10.0; // de quantos em quantos segundos o saldo ganha mais um: a conta é da pessoa

struct Mesa { quero: Vec<String>, tela: Vec<String>, fazendo: Vec<String>, saldo: f64, visto: Option<Instant> }
static MESA: Mutex<Mesa> = Mutex::new(Mesa::nova());
impl Mesa {
    const fn nova() -> Mesa { Mesa { quero: Vec::new(), tela: Vec::new(), fazendo: Vec::new(), saldo: SALDO, visto: None } }
    /// O próximo palpite que vale a pena, se ainda houver saldo e lugar. Verdadeiro: é só da tela, e roda no fundo.
    fn escolhe(&mut self, agora: Instant, vale: impl Fn(&str) -> bool) -> Option<(String, bool)> {
        if let Some(t) = self.visto { self.saldo = (self.saldo + agora.duration_since(t).as_secs_f64() / VOLTA).min(SALDO); }
        self.visto = Some(agora);
        if self.fazendo.len() >= JUNTOS || self.saldo < 1.0 { return None; }
        let livre = |id: &&String| !self.fazendo.contains(id) && vale(id);
        let certo = self.quero.iter().find(livre).cloned();
        let cabe = self.fazendo.len() < DA_TELA && self.saldo >= GUARDADO + 1.0;
        let da_tela = certo.is_none();
        let id = certo.or_else(|| self.tela.iter().filter(|_| cabe).find(livre).cloned())?;
        self.quero.retain(|x| *x != id);
        self.tela.retain(|x| *x != id);
        self.fazendo.push(id.clone());
        self.saldo -= 1.0;
        Some((id, da_tela))
    }
}

/// POST /api/palpite { ids, tela }: cada lista nova toma o lugar da anterior; a que não veio fica. Vazia, só deixa a busca pronta para o próximo clique.
pub async fn pedir(St(st): St<Arc<State>>, Json(b): Json<Value>) -> R {
    {
        let mut m = MESA.lock().unwrap();
        if b["ids"].is_array() { m.quero = crate::adiantar::ids(&b["ids"], 3); }
        if b["tela"].is_array() { m.tela = crate::adiantar::ids(&b["tela"], 8); }
    }
    tokio::spawn(async move {
        // conta em pausa ou sem conta com o YouTube recusando: nem tenta. Login vencido: ele volta agora, e não na hora do clique
        if let Some(f) = if yt::fora() { crate::motor::parado().await } else { None } {
            if f.motivo != crate::motor::Motivo::Login || !crate::contas::volta_sozinho().await { return; }
        }
        crate::motor::aquece().await;
        anda(&st);
    });
    Ok(Json(json!({ "ok": true })))
}
/// Começa os que couberem. Quando um acaba, vê se tem outro. Com alguém esperando som, ninguém começa: volta quando o som dele chegar.
fn anda(st: &Arc<State>) {
    static VOLTO: AtomicBool = AtomicBool::new(false);
    if yt::ocupado() {
        if VOLTO.swap(true, Ordering::SeqCst) { return; }
        let st = st.clone();
        tokio::spawn(async move {
            while yt::ocupado() { tokio::time::sleep(Duration::from_millis(200)).await; }
            VOLTO.store(false, Ordering::SeqCst);
            anda(&st);
        });
        return;
    }
    let vale = |id: &str| !yt::pronta(id) && yt::falhou(id).is_none() && crate::guardadas::no_pc(st, id).is_none();
    while let Some((id, da_tela)) = (!yt::ocupado()).then(|| MESA.lock().unwrap().escolhe(Instant::now(), vale)).flatten() {
        let st = st.clone();
        tokio::spawn(async move {
            let som = yt::audio_source(&id);
            let achou = if da_tela { yt::fundo(som).await } else { som.await }.is_ok();
            MESA.lock().unwrap().fazendo.retain(|x| *x != id);
            if achou { anda(&st); }
        });
    }
}

#[cfg(test)]
mod testes {
    use super::*;
    fn poe(m: &mut Mesa, quero: &[&str], tela: &[&str]) { (m.quero, m.tela) = (quero.iter().map(|x| x.to_string()).collect(), tela.iter().map(|x| x.to_string()).collect()); }
    fn vem(m: &mut Mesa, t: Instant) -> Option<(String, bool)> { m.escolhe(t, |id| id != "nao") }
    #[test]
    fn tem_limite() {
        let (mut m, t) = (Mesa::nova(), Instant::now());
        poe(&mut m, &["nao", "b"], &[]);
        assert_eq!(vem(&mut m, t), Some(("b".into(), false)), "pula a que não precisa");
        poe(&mut m, &["b"], &[]);
        assert_eq!(vem(&mut m, t), None, "a mesma não entra duas vezes");
        for i in 1..16 { m.fazendo.clear(); poe(&mut m, &[&format!("m{i}")], &[]); assert!(vem(&mut m, t).is_some()); }
        m.fazendo.clear();
        poe(&mut m, &["f"], &[]);
        assert_eq!(vem(&mut m, t), None, "acabou o saldo");
        assert!(vem(&mut m, t + Duration::from_secs(11)).is_some(), "e ele volta com o tempo");
        vem(&mut m, t + Duration::from_secs(9000));
        assert!(m.saldo <= SALDO, "sem juntar além do limite");
    }
    #[test]
    fn a_tela_vem_depois() {
        let (mut m, t) = (Mesa::nova(), Instant::now());
        poe(&mut m, &["mouse"], &["a", "b", "c", "d"]);
        let v: Vec<_> = std::iter::from_fn(|| vem(&mut m, t)).collect();
        assert_eq!(v, [("mouse".to_string(), false), ("a".into(), true), ("b".into(), true)], "o que está sob o ponteiro primeiro, e a tela deixa um lugar");
        m.quero = vec!["clique".into()];
        assert_eq!(vem(&mut m, t), Some(("clique".into(), false)), "sempre cabe mais um que a pessoa apontou");
        m.quero = vec!["outro".into()];
        assert_eq!(vem(&mut m, t), None, "quatro juntos é o teto");
        m.fazendo.clear();
        (m.quero, m.saldo) = (vec![], 6.5);
        assert_eq!(vem(&mut m, t), None, "a tela não gasta o saldo guardado");
        m.quero = vec!["x".into()];
        assert!(vem(&mut m, t).is_some());
    }
}
