// Ordem aleatória no estilo do Spotify ("menos repetições"): a lista inteira entra, uma vez cada.
// O que tocou há pouco tende a ir para o fim, e o mesmo cantor não toca duas vezes seguidas quando dá para evitar.
use crate::{api::R, store::*};
use axum::{extract::State as St, Json};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    hash::{BuildHasher, Hasher},
    sync::Arc,
};

struct Sorte(u64);
impl Sorte {
    /// Cada RandomState nasce do gerador de números do Windows.
    fn nova() -> Self { Sorte(std::collections::hash_map::RandomState::new().build_hasher().finish() | 1) }
    /// Número entre 0 e 1, sem o zero.
    fn num(&mut self) -> f64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        ((self.0 >> 11) as f64 + 1.0) / (1u64 << 53) as f64
    }
}

/// Peso da música na sorte: quanto mais recente, menor a chance de vir cedo. Nunca zero.
fn peso(horas: Option<f64>) -> f64 {
    match horas {
        Some(h) if h < 3.0 => 0.08,
        Some(h) if h < 24.0 => 0.25,
        Some(h) if h < 72.0 => 0.55,
        _ => 1.0,
    }
}

/// Recebe (cantor, horas desde a última vez) e devolve a ordem. `antes` é o cantor que está tocando agora.
fn ordenar(itens: &[(String, Option<f64>)], antes: &str, sorte: &mut Sorte) -> Vec<usize> {
    let mut chave: Vec<(f64, usize)> = itens.iter().enumerate().map(|(i, x)| (sorte.num().ln() / peso(x.1), i)).collect();
    chave.sort_by(|a, b| b.0.total_cmp(&a.0));
    let mut falta: Vec<usize> = chave.into_iter().map(|x| x.1).collect();

    let mut nomes: HashMap<&str, usize> = HashMap::new();
    let cantor: Vec<usize> = itens.iter().enumerate().map(|(i, x)| if x.0.is_empty() { usize::MAX - i } else { let n = nomes.len(); *nomes.entry(&x.0).or_insert(n) }).collect();
    let mut quantas: HashMap<usize, usize> = HashMap::new();
    for c in &cantor { *quantas.entry(*c).or_default() += 1; }

    let (mut um, mut dois) = (nomes.get(antes).copied(), None);
    let mut ordem = Vec::with_capacity(itens.len());
    while !falta.is_empty() {
        // um cantor com mais da metade do que falta precisa entrar já, senão sobra um bloco dele no fim
        let cheio = quantas.iter().find(|(c, n)| **n * 2 > falta.len() && Some(**c) != um).map(|x| *x.0);
        let k = cheio.and_then(|c| falta.iter().position(|&i| cantor[i] == c))
            .or_else(|| falta.iter().position(|&i| Some(cantor[i]) != um && Some(cantor[i]) != dois))
            .or_else(|| falta.iter().position(|&i| Some(cantor[i]) != um))
            .unwrap_or(0);
        let i = falta.remove(k);
        *quantas.get_mut(&cantor[i]).unwrap() -= 1;
        dois = um;
        um = Some(cantor[i]);
        ordem.push(i);
    }
    ordem
}

/// { tracks: [{ id, artist }], after: cantor de agora } → { order: [índices] }
pub async fn post(St(st): St<Arc<State>>, Json(b): Json<Value>) -> R {
    let vazio = vec![];
    let lista = b["tracks"].as_array().unwrap_or(&vazio);
    let agora = now_ms();
    let mut ultima: HashMap<String, f64> = HashMap::new();
    {
        let h = st.history.lock().unwrap();
        for p in h["plays"].as_array().unwrap_or(&vazio).iter().rev() {
            let horas = (agora - p["at"].as_i64().unwrap_or(0)) as f64 / 3_600_000.0;
            if horas > 72.0 { break; }
            ultima.entry(s(p, "id")).or_insert(horas);
        }
    }
    let itens: Vec<_> = lista.iter().map(|t| (s(t, "artist").to_lowercase(), ultima.get(&s(t, "id")).copied())).collect();
    Ok(Json(json!({ "order": ordenar(&itens, &s(&b, "after").to_lowercase(), &mut Sorte::nova()) })))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn lista(cantores: &[(&str, usize)]) -> Vec<(String, Option<f64>)> {
        cantores.iter().flat_map(|(c, n)| std::iter::repeat((c.to_string(), None)).take(*n)).collect()
    }

    #[test]
    fn todas_entram_uma_vez_e_muda_a_cada_vez() {
        let l = lista(&[("a", 30), ("b", 30), ("c", 40)]);
        let mut s = Sorte::nova();
        let (x, y) = (ordenar(&l, "", &mut s), ordenar(&l, "", &mut s));
        let mut z = x.clone();
        z.sort();
        assert_eq!(z, (0..100).collect::<Vec<_>>());
        assert_ne!(x, y);
        assert!(ordenar(&[], "", &mut s).is_empty());
    }

    #[test]
    fn cantor_nao_repete_em_seguida() {
        let mut s = Sorte::nova();
        for l in [lista(&[("a", 10), ("b", 5), ("c", 5)]), lista(&[("a", 4), ("b", 4), ("c", 4), ("d", 4)])] {
            for _ in 0..200 {
                let o = ordenar(&l, "b", &mut s);
                assert_ne!(l[o[0]].0, "b");
                assert!(o.windows(2).all(|w| l[w[0]].0 != l[w[1]].0));
            }
        }
        assert_eq!(ordenar(&lista(&[("a", 5)]), "a", &mut s).len(), 5); // um cantor só: toca assim mesmo
    }

    #[test]
    fn tocada_ha_pouco_vai_mais_para_o_fim() {
        let l: Vec<_> = (0..40).map(|i| (format!("c{i}"), if i < 20 { Some(1.0) } else { None })).collect();
        let mut s = Sorte::nova();
        let (mut cedo, mut total) = (0, 0);
        for _ in 0..200 {
            let o = ordenar(&l, "", &mut s);
            cedo += o[..10].iter().filter(|&&i| i < 20).count();
            total += 10;
        }
        assert!(cedo * 4 < total && cedo > 0, "{cedo} de {total}");
    }
}
