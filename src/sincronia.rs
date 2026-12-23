// Sincronia da letra: ouve a música no próprio PC e acha quanto a letra está adiantada ou atrasada.
// A ideia: a voz fica no centro do som. Medimos onde há voz e onde cada sílaba começa,
// e deslizamos a letra por cima até ela encaixar.
use serde_json::Value;

const RATE: usize = 16_000;
const WIN: usize = 512;
const HOP: usize = 160; // 10 ms
const FPS: f64 = RATE as f64 / HOP as f64;
/// Procura a letra até esta distância, para os dois lados.
const REACH: f64 = 15.0;

pub struct Voice { level: Vec<f32>, onset: Vec<f32> }

#[derive(Debug, Clone, Copy)]
pub struct Fit {
    /// Segundos a somar no tempo do áudio para achar o tempo da letra (positivo = letra mais cedo).
    pub offset: f64,
    /// O quanto a letra encaixa nesse ponto (serve para comparar duas letras da mesma música).
    pub score: f64,
    /// Distância até o segundo melhor lugar: perto de zero quer dizer "não dá para ter certeza".
    pub margin: f64,
}

fn fft(re: &mut [f32], im: &mut [f32]) {
    let n = re.len();
    let mut j = 0;
    for i in 1..n {
        let mut bit = n >> 1;
        while j & bit != 0 { j ^= bit; bit >>= 1; }
        j ^= bit;
        if i < j { re.swap(i, j); im.swap(i, j); }
    }
    let mut len = 2;
    while len <= n {
        let ang = -2.0 * std::f32::consts::PI / len as f32;
        for k in 0..len / 2 {
            let (s, c) = (ang * k as f32).sin_cos();
            let mut i = k;
            while i < n {
                let m = i + len / 2;
                let (x, y) = (re[m] * c - im[m] * s, re[m] * s + im[m] * c);
                re[m] = re[i] - x; im[m] = im[i] - y;
                re[i] += x; im[i] += y;
                i += len;
            }
        }
        len *= 2;
    }
}

/// `pcm`: estéreo intercalado, 16 kHz.
pub fn voice(pcm: &[f32]) -> Voice {
    let frames = (pcm.len() / 2).saturating_sub(WIN) / HOP;
    let win: Vec<f32> = (0..WIN).map(|i| 0.5 - 0.5 * (2.0 * std::f32::consts::PI * i as f32 / WIN as f32).cos()).collect();
    // faixa da voz, em bandas de mais ou menos um terço de oitava
    let edges: Vec<usize> = [250.0, 320.0, 400.0, 500.0, 630.0, 800.0, 1000.0, 1250.0, 1600.0, 2000.0, 2500.0, 3150.0, 4000.0f32].iter().map(|f| (f * WIN as f32 / RATE as f32).round() as usize).collect();
    let bands = edges.len() - 1;
    let mut bank = vec![0f32; frames * bands];
    let (mut re, mut im) = (vec![0f32; WIN], vec![0f32; WIN]);
    for f in 0..frames {
        // um FFT só para os dois canais: esquerdo na parte real, direito na imaginária
        for i in 0..WIN {
            let p = (f * HOP + i) * 2;
            re[i] = pcm[p] * win[i];
            im[i] = pcm[p + 1] * win[i];
        }
        fft(&mut re, &mut im);
        for b in 0..bands {
            let mut e = 0f32;
            for k in edges[b]..edges[b + 1].max(edges[b] + 1) {
                let n = WIN - k;
                let (lr, li) = ((re[k] + re[n]) * 0.5, (im[k] - im[n]) * 0.5);
                let (rr, ri) = ((im[k] + im[n]) * 0.5, (re[n] - re[k]) * 0.5);
                let mid = ((lr + rr).powi(2) + (li + ri).powi(2)).sqrt();
                let side = ((lr - rr).powi(2) + (li - ri).powi(2)).sqrt();
                e += (mid - side).max(0.0).powi(2);
            }
            bank[f * bands + b] = (e.sqrt() * 20.0 + 1e-3).ln();
        }
    }
    let mut level = vec![0f32; frames];
    let mut onset = vec![0f32; frames];
    for f in 0..frames {
        level[f] = (0..bands).map(|b| bank[f * bands + b]).sum::<f32>() / bands as f32;
        if f >= 3 { onset[f] = (0..bands).map(|b| (bank[f * bands + b] - bank[(f - 3) * bands + b]).max(0.0)).sum::<f32>() / bands as f32; }
    }
    Voice { level: normal(&smooth(&level, 8), 1000), onset: normal(&smooth(&onset, 1), 300) }
}

fn smooth(x: &[f32], r: usize) -> Vec<f32> {
    let mut sum = vec![0f64; x.len() + 1];
    for (i, v) in x.iter().enumerate() { sum[i + 1] = sum[i] + *v as f64; }
    (0..x.len()).map(|i| { let (a, b) = (i.saturating_sub(r), (i + r + 1).min(x.len())); ((sum[b] - sum[a]) / (b - a) as f64) as f32 }).collect()
}
/// Tira a média de perto e divide pelo quanto varia: trecho alto e trecho baixo passam a valer igual.
fn normal(x: &[f32], r: usize) -> Vec<f32> {
    let m = smooth(x, r);
    let d: Vec<f32> = x.iter().zip(&m).map(|(a, b)| (a - b).powi(2)).collect();
    let all = (d.iter().sum::<f32>() / d.len().max(1) as f32).sqrt();
    let v = smooth(&d, r);
    (0..x.len()).map(|i| ((x[i] - m[i]) / (v[i].sqrt().max(all * 0.4) + 1e-6)).clamp(-3.0, 3.0)).collect()
}

/// Pedaços cantados: (começo, fim, peso do ataque).
fn sung(lines: &[Value]) -> Vec<(f64, f64, f64)> {
    let mut out = vec![];
    for (i, l) in lines.iter().enumerate() {
        let text = l["text"].as_str().unwrap_or("");
        if !text.chars().any(|c| c.is_alphanumeric()) { continue; }
        if let Some(ws) = l["words"].as_array().filter(|w| !w.is_empty()) {
            for (k, w) in ws.iter().enumerate() {
                let (t, e) = (w["t"].as_f64().unwrap_or(0.0), w["e"].as_f64().unwrap_or(0.0));
                out.push((t, e.max(t + 0.05), if k == 0 { 2.0 } else { 1.0 }));
            }
        } else {
            let t = l["t"].as_f64().unwrap_or(0.0);
            let next = lines[i + 1..].iter().filter_map(|x| x["t"].as_f64()).find(|x| *x > t).unwrap_or(t + 4.0);
            let guess = text.chars().count() as f64 * 0.075 + 0.4;
            out.push((t, (t + guess).min(next), 2.0));
        }
    }
    out
}

fn curve(v: &Voice, marks: &[(f64, f64, f64)]) -> Vec<(f64, f64)> {
    let n = v.level.len();
    // se só veio o começo da música, as linhas depois dele não contam
    let marks: Vec<_> = marks.iter().filter(|m| m.0 < n as f64 / FPS).collect();
    if n < 1000 || marks.len() < 8 { return vec![]; }
    let mut cum = vec![0f64; n + 1];
    for i in 0..n { cum[i + 1] = cum[i] + v.level[i] as f64; }
    let reach = (REACH * FPS) as i64;
    (-reach..=reach).step_by(2).map(|s| {
        // s em quadros: tempo do áudio = tempo da letra - deslocamento
        let at = |t: f64| (t * FPS).round() as i64 - s;
        let (mut on, mut len, mut hit, mut w) = (0f64, 0f64, 0f64, 0f64);
        for &&(t, e, k) in &marks {
            let (a, b) = (at(t).clamp(0, n as i64) as usize, at(e).clamp(0, n as i64) as usize);
            on += cum[b.max(a)] - cum[a];
            len += (e - t) * FPS;
            let c = at(t);
            if c >= 2 && (c as usize) + 6 < n {
                hit += k * v.onset[c as usize - 2..c as usize + 6].iter().cloned().fold(f32::MIN, f32::max) as f64;
            }
            w += k;
        }
        // o que tem voz e ficou sem letra puxa a nota para baixo sozinho: a média do nível é zero
        (s as f64 / FPS, on / len.max(1.0) * (len / (n as f64 - len).max(len * 0.3)).sqrt().min(1.5) + 0.5 * hit / w.max(1.0))
    }).collect()
}

/// Quase toda letra já vem perto do certo: um lugar longe só ganha se encaixar bem melhor.
fn far(o: f64) -> f64 { 1.2 * (1.0 - (-(o / 0.8).powi(2)).exp()) + 0.05 * o.abs() }

pub fn fit(v: &Voice, lines: &[Value]) -> Option<Fit> {
    let c = curve(v, &sung(lines));
    if c.is_empty() { return None; }
    let mean = c.iter().map(|x| x.1).sum::<f64>() / c.len() as f64;
    let sd = (c.iter().map(|x| (x.1 - mean).powi(2)).sum::<f64>() / c.len() as f64).sqrt().max(1e-6);
    let g = |x: &(f64, f64)| (x.1 - mean) / sd - far(x.0);
    let best = c.iter().max_by(|a, b| g(a).total_cmp(&g(b)))?;
    let rival = c.iter().filter(|x| (x.0 - best.0).abs() > 0.6).map(g).fold(f64::MIN, f64::max);
    Some(Fit { offset: best.0, score: best.1, margin: g(best) - rival })
}
/// Certeza mínima para mexer na letra.
pub fn sure(f: &Fit) -> bool { f.margin >= if f.offset.abs() < 1.0 { 0.35 } else { 0.6 } }


/// Abre o som (arquivo ou bytes) com o ffmpeg, em prioridade baixa para não pesar no jogo.
pub fn decode(ffmpeg: &std::path::Path, file: Option<&str>, bytes: Vec<u8>) -> Option<Vec<f32>> {
    use std::{io::{Read, Write}, process::{Command, Stdio}};
    let mut c = Command::new(ffmpeg);
    c.args(["-v", "error", "-threads", "1", "-t", "900", "-i", file.unwrap_or("pipe:0"), "-vn", "-ac", "2", "-ar", "16000", "-f", "f32le", "pipe:1"])
        .stdin(if file.is_some() { Stdio::null() } else { Stdio::piped() }).stdout(Stdio::piped()).stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x0800_0000 | 0x0000_4000); // sem janela, prioridade abaixo do normal
    }
    let mut p = c.spawn().ok()?;
    let feed = p.stdin.take().map(|mut i| std::thread::spawn(move || { let _ = i.write_all(&bytes); }));
    let mut raw = vec![];
    p.stdout.take()?.read_to_end(&mut raw).ok()?;
    let _ = p.wait();
    if let Some(f) = feed { let _ = f.join(); }
    let pcm: Vec<f32> = raw.chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect();
    (pcm.len() > RATE * 2 * 20).then_some(pcm)
}
pub fn seconds(pcm: &[f32]) -> f64 { pcm.len() as f64 / (RATE * 2) as f64 }

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// Voz de mentira no centro, por cima de um som que fica só nos lados.
    fn song(words: &[(f64, f64)], secs: f64) -> Vec<f32> {
        let n = (secs * RATE as f64) as usize;
        let mut pcm = vec![0f32; n * 2];
        for i in 0..n {
            let t = i as f32 / RATE as f32;
            let side = 0.2 * (t * 440.0 * 6.283).sin();
            pcm[i * 2] = side; pcm[i * 2 + 1] = -side;
        }
        for (a, b) in words {
            for i in (a * RATE as f64) as usize..((b * RATE as f64) as usize).min(n) {
                let t = i as f32 / RATE as f32;
                let v: f32 = (1..9).map(|h| (t * 210.0 * h as f32 * 6.283).sin() / h as f32).sum::<f32>() * 0.2;
                pcm[i * 2] += v; pcm[i * 2 + 1] += v;
            }
        }
        pcm
    }
    fn letra() -> (Vec<(f64, f64)>, Vec<Value>) {
        let (mut t, mut x, mut words, mut lines) = (6.0, 7u32, vec![], vec![]);
        for _ in 0..14 {
            let mut ws = vec![];
            for _ in 0..5 {
                x = x.wrapping_mul(1103515245).wrapping_add(12345);
                let len = 0.2 + (x >> 16 & 255) as f64 / 600.0;
                words.push((t, t + len));
                ws.push(json!({ "w": "la", "t": t, "e": t + len }));
                t += len + 0.12;
            }
            lines.push(json!({ "t": ws[0]["t"], "text": "la la la la la", "words": ws }));
            t += 0.8 + (x >> 20 & 7) as f64 * 0.35;
        }
        (words, lines)
    }

    #[test]
    fn acha_a_letra_adiantada_e_a_atrasada() {
        let (words, lines) = letra();
        for shift in [0.0, 0.7, -2.4, 6.1] {
            let moved: Vec<_> = words.iter().map(|(a, b)| (a - shift, b - shift)).filter(|w| w.0 > 0.0).collect();
            let f = fit(&voice(&song(&moved, 75.0)), &lines).unwrap();
            assert!((f.offset - shift).abs() <= 0.08, "{shift}: {f:?}");
            assert!(sure(&f), "{shift}: {f:?}");
        }
    }

    #[test]
    fn sem_voz_nao_mexe() {
        let (_, lines) = letra();
        let f = fit(&voice(&song(&[], 75.0)), &lines);
        assert!(f.map_or(true, |f| !sure(&f) || f.offset.abs() < 0.2), "{f:?}");
    }
}
