// Mede a sincronia com as músicas baixadas: cargo run --release --example sincronia -- <pasta de dados> <ffmpeg>
#[path = "../src/sincronia.rs"]
#[allow(dead_code)]
mod sincronia;
use serde_json::Value;
use std::sync::{atomic::{AtomicUsize, Ordering}, Mutex};
fn key(l: &Value) -> String { l["text"].as_str().unwrap_or("").to_lowercase().chars().filter(|c| c.is_alphanumeric()).collect() }
/// Linhas iguais e únicas nas duas letras: diferença de tempo de cada uma no áudio.
fn diffs(a: &[Value], b: &[Value]) -> Vec<f64> {
    let one = |l: &[Value], k: &str| { let v: Vec<f64> = l.iter().filter(|x| key(x) == k).map(|x| x["t"].as_f64().unwrap()).collect(); if v.len() == 1 { Some(v[0]) } else { None } };
    a.iter().filter_map(|l| { let k = key(l); if k.len() < 7 { return None; } Some(one(a, &k)? - one(b, &k)?) }).collect()
}
fn med(v: &mut Vec<f64>) -> f64 { v.sort_by(|a, b| a.total_cmp(b)); if v.is_empty() { f64::NAN } else { v[v.len() / 2] } }
fn main() {
    let dir = std::path::PathBuf::from(std::env::args().nth(1).unwrap());
    let ff = std::env::args().nth(2).unwrap_or("ffmpeg".into());
    let read = |p: &std::path::Path| -> Value { serde_json::from_slice(&std::fs::read(p).unwrap()).unwrap() };
    let man = read(&dir.join("downloads.json"));
    let list: Vec<(&String, &Value)> = man.as_object().unwrap().iter().filter(|(id, d)| std::path::Path::new(d["file"].as_str().unwrap_or("")).exists() && dir.join("letras").join(format!("{id}.json")).exists()).collect();
    let (next, agree) = (AtomicUsize::new(0), Mutex::new(vec![]));
    let part: Mutex<Vec<(bool, f64)>> = Mutex::new(vec![]); let sures = AtomicUsize::new(0); let total = AtomicUsize::new(0);
    std::thread::scope(|sc| for _ in 0..5 { sc.spawn(|| loop {
        let Some((id, d)) = list.get(next.fetch_add(1, Ordering::Relaxed)) else { break };
        let r = read(&dir.join("letras").join(format!("{id}.json")));
        let hand = r["offset"].as_f64().unwrap_or(0.0);
        let have: Vec<(&String, &Vec<Value>)> = r["cache"].as_object().into_iter().flatten().filter_map(|(k, v)| Some((k, v["synced"].as_array()?))).collect();
        if have.is_empty() || (hand == 0.0 && have.len() < 2) { continue; }
        let o = std::process::Command::new(&ff).args(["-v", "error", "-threads", "1", "-i", d["file"].as_str().unwrap(), "-ac", "2", "-ar", "16000", "-f", "f32le", "-"]).output().unwrap();
        let pcm: Vec<f32> = o.stdout.chunks_exact(4).map(|b| f32::from_le_bytes(b.try_into().unwrap())).collect();
        let v = sincronia::voice(&pcm);
        let mut line = format!("{id} mao {hand:5.1} |");
        let mut fits = vec![];
        for (k, l) in &have {
            let Some(f) = sincronia::fit(&v, l) else { continue };
            if sincronia::sure(&f) { if let Some(p) = sincronia::fit(&sincronia::voice(&pcm[..pcm.len().min(70 * 32000)]), l) {
                part.lock().unwrap().push((sincronia::sure(&p), (p.offset - f.offset).abs()));
            } }
            total.fetch_add(1, Ordering::Relaxed); if sincronia::sure(&f) { sures.fetch_add(1, Ordering::Relaxed); }
            line += &format!(" {}{}{} {:6.2} n{:.2} m{:.2} |", if sincronia::sure(&f) { "" } else { "?" }, k, if l.iter().any(|x| x["words"].is_array()) { "*" } else { "" }, f.offset, f.score, f.margin);
            fits.push((f, *l));
        }
        if fits.len() == 2 {
            let m = diffs(fits[0].1, fits[1].1);
            if m.len() > 3 {
                let between = med(&mut m.clone());
                let e = between - (fits[0].0.offset - fits[1].0.offset);
                line += &format!(" erro {e:.2}");
                if sincronia::sure(&fits[0].0) && sincronia::sure(&fits[1].0) { agree.lock().unwrap().push(e.abs()); }
            }
        }
        if hand != 0.0 || line.contains('?') || line.contains(" erro") && !line.contains("erro 0.0") && !line.contains("erro -0.0") { println!("{line} {}", d["title"].as_str().unwrap_or("").chars().take(24).collect::<String>()); }
    }); });
    println!("com certeza {} de {}", sures.into_inner(), total.into_inner());
    let p = part.into_inner().unwrap(); let s: Vec<f64> = p.iter().filter(|x| x.0).map(|x| x.1).collect();
    println!("so 70 s: certeza em {} de {}, igual a inteira (0,15 s) em {}, longe (>0,5 s) em {}", s.len(), p.len(), s.iter().filter(|x| **x <= 0.15).count(), s.iter().filter(|x| **x > 0.5).count());
    for (n, v) in [("duas letras, erro entre elas", agree)] {
        let mut v = v.into_inner().unwrap(); let n2 = v.len(); if n2 == 0 { continue; }
        let m = med(&mut v); println!("{n}: {n2} casos, metade erra menos de {m:.2}, 90% menos de {:.2}, dentro de 0,15 s {:.0}%", v[n2 * 9 / 10], v.iter().filter(|x| **x <= 0.15).count() as f64 * 100.0 / n2 as f64);
    }
}
