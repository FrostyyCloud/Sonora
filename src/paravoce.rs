// Mixes montados só com o histórico deste PC (funcionam sem internet) e os números novos do Replay.
use crate::{api::R, store::*};
use axum::{extract::{Query, State as St}, Json};
use chrono::{Datelike, Local, TimeZone, Timelike};
use serde_json::{json, Value};
use std::{collections::{HashMap, HashSet}, sync::Arc};

const DIA: i64 = 86_400_000;
const MINIMO: usize = 6;

/// Uma música que a pessoa ouviu de verdade (20 s ou mais).
struct Tocada { id: String, at: i64, sec: f64, hora: u32 }

fn tocadas(h: &Value) -> Vec<Tocada> {
    h["plays"].as_array().into_iter().flatten().filter_map(|p| {
        let (at, sec) = (p["at"].as_i64()?, p["sec"].as_f64()?);
        (sec >= 20.0).then(|| Tocada { id: s(p, "id"), at, sec, hora: Local.timestamp_millis_opt(at).single().map_or(12, |d| d.hour()) })
    }).collect()
}

fn periodo(hora: u32) -> (&'static str, &'static str) {
    match hora {
        5..=11 => ("Sua manhã", "O que você costuma ouvir de manhã"),
        12..=17 => ("Sua tarde", "O que você costuma ouvir à tarde"),
        18..=23 => ("Sua noite", "O que você costuma ouvir à noite"),
        _ => ("Sua madrugada", "O que você costuma ouvir de madrugada"),
    }
}

/// Listas de ids, da mais forte para a mais fraca: (id do mix, nome, frase, músicas).
fn montar(tocadas: &[Tocada], favoritas: &[String], agora: i64, hora: u32) -> Vec<(&'static str, &'static str, &'static str, Vec<String>)> {
    #[derive(Default)]
    struct Conta { vezes: f64, primeira: i64, ultima: i64, semana: f64, momento: f64 }
    let mut contas: HashMap<&str, Conta> = HashMap::new();
    let (nome, frase) = periodo(hora);
    for t in tocadas {
        let c = contas.entry(&t.id).or_insert(Conta { primeira: i64::MAX, ..Default::default() });
        c.vezes += 1.0;
        c.primeira = c.primeira.min(t.at);
        c.ultima = c.ultima.max(t.at);
        if agora - t.at < 7 * DIA { c.semana += 1.0 }
        if periodo(t.hora).0 == nome { c.momento += 1.0 }
    }
    // ordena pelo valor; o id desempata para a lista não mudar sozinha
    let lista = |valor: &dyn Fn(&Conta) -> f64| -> Vec<String> {
        let mut v: Vec<(&str, f64)> = contas.iter().map(|(id, c)| (*id, valor(c))).filter(|x| x.1 > 0.0).collect();
        v.sort_by(|a, b| b.1.total_cmp(&a.1).then(a.0.cmp(b.0)));
        v.into_iter().take(50).map(|x| x.0.to_string()).collect()
    };
    let tem_passado = tocadas.iter().any(|t| agora - t.at >= 14 * DIA);
    let paradas = |id: &String| contas.get(id.as_str()).map_or(true, |c| agora - c.ultima > 14 * DIA);
    vec![
        ("pv-agora", nome, frase, lista(&|c| c.momento)),
        ("pv-repete", "Não sai da cabeça", "As que você mais repetiu nesta semana", lista(&|c| if c.semana >= 2.0 { c.semana } else { 0.0 })),
        ("pv-volta", "Lembra dessa?", "Você ouvia e parou há mais de 2 semanas", lista(&|c| if agora - c.ultima > 14 * DIA { c.vezes } else { 0.0 })),
        ("pv-novas", "Descobertas", "Músicas que você ouviu pela primeira vez há pouco", lista(&|c| if tem_passado && agora - c.primeira < 14 * DIA { c.primeira as f64 } else { 0.0 })),
        ("pv-fav", "Favoritas esquecidas", "Favoritas que não tocam há mais de 2 semanas", favoritas.iter().filter(|id| paradas(id)).take(50).cloned().collect()),
    ].into_iter().filter(|m| m.3.len() >= MINIMO).collect()
}

pub async fn mixes(St(st): St<Arc<State>>) -> R {
    let favs = read_json(&st.dir.join("favoritas.json"), json!([]));
    let favs = favs.as_array().cloned().unwrap_or_default();
    let h = st.history.lock().unwrap();
    let ids: Vec<String> = favs.iter().map(|f| s(f, "id")).collect();
    let out: Vec<Value> = montar(&tocadas(&h), &ids, now_ms(), Local::now().hour()).into_iter().filter_map(|(id, title, sub, lista)| {
        let tracks: Vec<Value> = lista.iter().filter_map(|x| h["tracks"].get(x).or_else(|| favs.iter().find(|f| s(f, "id") == *x)).cloned())
            .map(|mut t| { t["kind"] = json!("song"); t }).collect();
        if tracks.len() < MINIMO { return None; }
        let mut thumbs: Vec<String> = vec![];
        for t in &tracks { let u = s(t, "thumb"); if !u.is_empty() && !thumbs.contains(&u) { thumbs.push(u); } if thumbs.len() == 4 { break; } }
        Some(json!({ "id": id, "title": title, "subtitle": sub, "thumb": thumbs.first(), "thumbs": thumbs, "tracks": tracks }))
    }).collect();
    Ok(Json(Value::Array(out)))
}

// ---------- Replay ----------
fn dia(ms: i64) -> String { Local.timestamp_millis_opt(ms).single().map(|d| d.format("%Y-%m-%d").to_string()).unwrap_or_default() }

fn resumo(h: &Value, t: &[Tocada], dias: i64, agora: i64) -> Value {
    let desde = if dias > 0 { agora - dias * DIA } else { 0 };
    let antes = desde - dias * DIA;
    let soma = |de: i64, ate: i64| t.iter().filter(|p| p.at >= de && p.at < ate).map(|p| p.sec).sum::<f64>();
    let cantor = |id: &str| h["tracks"][id]["artists"][0]["name"].as_str().filter(|n| !n.is_empty()).map(String::from);
    let velhos: HashSet<String> = t.iter().filter(|p| p.at < desde).filter_map(|p| cantor(&p.id)).collect();
    let mut novos: Vec<(String, f64, Value)> = vec![];
    let (mut por_dia, mut semana) = (HashMap::<String, f64>::new(), [0.0f64; 7]);
    for p in t {
        *por_dia.entry(dia(p.at)).or_default() += p.sec;
        if p.at < desde { continue; }
        if let Some(d) = Local.timestamp_millis_opt(p.at).single() { semana[d.weekday().num_days_from_sunday() as usize] += p.sec; }
        if dias == 0 || velhos.is_empty() { continue; } // sem histórico de antes, todo cantor pareceria novo
        let Some(n) = cantor(&p.id).filter(|n| !velhos.contains(n)) else { continue };
        match novos.iter_mut().find(|x| x.0 == n) {
            Some(x) => x.1 += p.sec,
            None => { let tr = &h["tracks"][&p.id]; novos.push((n, p.sec, json!({ "id": tr["artists"][0]["id"], "thumb": tr["thumb"] }))) }
        }
    }
    novos.sort_by(|a, b| b.1.total_cmp(&a.1));
    // só compara quando já existia histórico no período anterior inteiro
    let compara = dias > 0 && t.iter().map(|p| p.at).min().map_or(false, |m| m <= antes);
    let dentro = |k: &&String| dias == 0 || **k >= dia(desde);
    let maior = por_dia.iter().filter(|x| dentro(&x.0)).max_by(|a, b| a.1.total_cmp(b.1)).map(|(d, v)| json!({ "day": d, "sec": v }));
    json!({
        "prevSec": if compara { json!(soma(antes, desde)) } else { Value::Null },
        "newArtists": novos.len(),
        "newTop": novos.iter().take(8).map(|(n, sec, x)| json!({ "name": n, "sec": sec, "id": x["id"], "thumb": x["thumb"] })).collect::<Vec<_>>(),
        "best": maior, "week": semana,
        "calendar": (0..182).rev().map(|i| { let k = dia(agora - i * DIA); let v = por_dia.get(&k).copied().unwrap_or(0.0); json!([k, v.round()]) }).collect::<Vec<_>>(),
    })
}
pub async fn replay(St(st): St<Arc<State>>, Query(q): Query<HashMap<String, String>>) -> R {
    let dias = q.get("days").and_then(|d| d.parse::<i64>().ok()).unwrap_or(0).clamp(0, 3660);
    let h = st.history.lock().unwrap();
    Ok(Json(resumo(&h, &tocadas(&h), dias, now_ms())))
}

#[cfg(test)]
mod tests {
    use super::*;
    const AGORA: i64 = 1_790_000_000_000;
    fn t(id: &str, dias: i64, hora: u32) -> Tocada { Tocada { id: id.into(), at: AGORA - dias * DIA, sec: 100.0, hora } }
    fn acha<'a>(m: &'a [(&str, &str, &str, Vec<String>)], id: &str) -> Option<&'a Vec<String>> { m.iter().find(|x| x.0 == id).map(|x| &x.3) }

    #[test]
    fn mix_do_momento_so_tem_musica_daquela_hora() {
        let mut v: Vec<Tocada> = (0..8).map(|i| t(&format!("n{i}"), 1, 21)).collect();
        v.extend((0..8).map(|i| t(&format!("m{i}"), 1, 8)));
        let m = montar(&v, &[], AGORA, 22);
        assert_eq!(m[0].1, "Sua noite");
        assert!(acha(&m, "pv-agora").unwrap().iter().all(|x| x.starts_with('n')));
    }
    #[test]
    fn lembra_dessa_ignora_o_que_tocou_ha_pouco() {
        let mut v: Vec<Tocada> = (0..7).map(|i| t(&format!("v{i}"), 30, 10)).collect();
        v.push(t("v0", 1, 10));
        let m = montar(&v, &[], AGORA, 3);
        let l = acha(&m, "pv-volta").unwrap();
        assert_eq!(l.len(), 6);
        assert!(!l.contains(&"v0".to_string()));
    }
    #[test]
    fn mix_curto_nao_aparece_e_favorita_nunca_tocada_entra() {
        let favs: Vec<String> = (0..6).map(|i| format!("f{i}")).collect();
        let m = montar(&[t("a", 1, 10)], &favs, AGORA, 10);
        assert_eq!(m.len(), 1);
        assert_eq!(m[0].0, "pv-fav");
    }
    #[test]
    fn replay_compara_so_com_periodo_completo_e_conta_cantor_novo() {
        let h = json!({ "tracks": { "a": { "artists": [{ "name": "A" }] }, "b": { "artists": [{ "name": "B" }] } } });
        let r = resumo(&h, &[t("a", 20, 9), t("a", 10, 9), t("a", 1, 9), t("b", 2, 9)], 7, AGORA);
        assert_eq!(r["prevSec"], json!(100.0));
        assert_eq!(r["newArtists"], 1);
        assert_eq!(r["newTop"][0]["name"], "B");
        assert_eq!(r["calendar"].as_array().unwrap().len(), 182);
        let novo = resumo(&h, &[t("a", 3, 9)], 7, AGORA);
        assert!(novo["prevSec"].is_null());
        assert_eq!(novo["newArtists"], 0);
    }
}
