// Motor do som: busca uma música pela conta da pessoa com o yt-dlp (programa livre), que roda escondido.
// Aqui fica só a busca. A versão do programa é com o motor_versao.rs, e quem escolhe o caminho do som é o yt.rs.
use crate::{motor_versao as versao, yt::Source};
use serde_json::{json, Value};
use std::{collections::{hash_map::DefaultHasher, HashMap}, hash::{Hash, Hasher}, path::PathBuf, sync::{atomic::{AtomicUsize, Ordering}, Mutex}, time::{Duration, Instant}};

/// Por que o som não veio. A tela decide o que fazer por aqui, nunca pelo texto.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Motivo { SemConta, Login, Recusa, NaoExiste, Rede, Programa }
impl Motivo {
    pub fn nome(self) -> &'static str {
        match self { Motivo::SemConta => "semconta", Motivo::Login => "login", Motivo::Recusa => "recusa", Motivo::NaoExiste => "naoexiste", Motivo::Rede => "rede", Motivo::Programa => "programa" }
    }
}
#[derive(Clone, Debug)]
pub struct Falha { pub motivo: Motivo, pub texto: String }
impl Falha { pub fn nova(motivo: Motivo, texto: impl Into<String>) -> Self { Falha { motivo, texto: texto.into() } } }
impl From<Falha> for String { fn from(f: Falha) -> String { f.texto } }

const PRAZO: Duration = Duration::from_secs(45); // uma busca normal leva de 5 a 12 s
const TOTAL: Duration = Duration::from_secs(75);
const PAUSAS_MIN: [u64; 4] = [10, 20, 30, 60];

// ---------- o login, no formato que o yt-dlp lê ----------
fn pares(cookie: &str) -> impl Iterator<Item = (&str, &str)> {
    cookie.split(';').filter_map(|c| c.trim().split_once('=')).filter(|(k, _)| !k.is_empty())
}
/// Os "__Host-" só valem sem domínio, e o formato pede um: ficam de fora.
fn papel(cookie: &str, agora: i64) -> String {
    let ate = agora + 180 * 86400;
    let linhas: String = pares(cookie).filter(|(k, _)| !k.starts_with("__Host-")).map(|(k, v)| format!(".youtube.com\tTRUE\t/\tTRUE\t{ate}\t{k}\t{v}\n")).collect();
    format!("# Netscape HTTP Cookie File\n{linhas}")
}
/// O que o YouTube trocou no login durante a busca: ele renova pedaços a cada resposta. Só vale se o login voltou inteiro.
fn trocados(antes: &str, papel: &str) -> Vec<(String, String)> {
    let volta: HashMap<&str, &str> = papel.lines().filter_map(|l| {
        let c: Vec<&str> = l.trim_start_matches("#HttpOnly_").split('\t').collect();
        (c.len() == 7 && c[0].ends_with("youtube.com") && !c[6].is_empty()).then(|| (c[5], c[6]))
    }).collect();
    let tem = |n: &str| volta.contains_key(n);
    if !tem("LOGIN_INFO") || !(tem("SAPISID") || tem("__Secure-3PAPISID")) { return vec![]; }
    let antes: HashMap<&str, &str> = pares(antes).collect();
    let do_login = |k: &str| k == "SIDCC" || k.starts_with("__Secure-1PSID") || k.starts_with("__Secure-3PSID");
    // o PREF é do yt-dlp: trocaria o idioma
    let mut v: Vec<_> = volta.into_iter().filter(|(k, v)| *k != "PREF" && antes.get(k).map_or(do_login(k), |a| a != v)).map(|(k, v)| (k.to_string(), v.to_string())).collect();
    v.sort();
    v
}
/// Troca os pedaços no lugar. O que ainda não existia entra no fim.
fn junta(cookie: &str, novos: &[(String, String)]) -> String {
    let novo = |k: &str| novos.iter().find(|n| n.0 == k).map(|n| n.1.as_str());
    let mut l: Vec<String> = pares(cookie).map(|(k, v)| format!("{k}={}", novo(k).unwrap_or(v))).collect();
    l.extend(novos.iter().filter(|n| !pares(cookie).any(|(k, _)| k == n.0)).map(|(k, v)| format!("{k}={v}")));
    l.join("; ")
}
/// Qual login é este: o pedaço que fica igual até a pessoa sair da conta. Os outros o YouTube vai trocando.
fn marca(cookie: &str) -> u64 {
    let dono = ["SAPISID", "__Secure-3PAPISID", "__Secure-1PAPISID"].iter().find_map(|n| pares(cookie).find(|(k, v)| k == n && !v.is_empty())).map_or(cookie, |(_, v)| v);
    let mut h = DefaultHasher::new();
    dono.hash(&mut h);
    h.finish()
}

/// O papel com o login some assim que a busca acaba, mesmo que ela seja largada no meio.
struct Papel(PathBuf);
fn papel_novo() -> PathBuf { papeis().join(format!("{}.txt", crate::store::rand_hex(12))) }
/// Verdadeiro quando o Sonora está fechando. A trava vale até o papel estar no disco: ou ele é apagado, ou nem nasce.
static FECHOU: Mutex<bool> = Mutex::new(false);
impl Papel {
    fn novo(onde: PathBuf, cookie: &str) -> Result<Papel, Falha> {
        let fechou = FECHOU.lock().unwrap();
        // busca cortada pelo fechamento não conta como defeito do programa
        if *fechou { return Err(Falha::nova(Motivo::Rede, "O Sonora está fechando.")); }
        let p = Papel(onde);
        std::fs::create_dir_all(papeis()).and_then(|_| std::fs::write(&p.0, papel(cookie, crate::store::now_ms() / 1000)))
            .map_err(|e| Falha::nova(Motivo::Programa, format!("Sem espaço ou permissão no disco: {e}")))?;
        Ok(p)
    }
}
impl Drop for Papel {
    fn drop(&mut self) {
        let p = std::mem::take(&mut self.0);
        if std::fs::remove_file(&p).is_ok() || !p.exists() { return; }
        // o programa ainda está fechando: insiste por uns segundos
        std::thread::spawn(move || for _ in 0..40 { std::thread::sleep(Duration::from_millis(150)); if std::fs::remove_file(&p).is_ok() || !p.exists() { break; } });
    }
}
fn papeis() -> PathBuf { versao::raiz().join("tmp") }
/// Fecha as buscas que ficaram no meio, e não sobra login nenhum fora do cofre do Windows.
pub fn limpar() {
    for _ in 0..20 {
        versao::encerra();
        if std::fs::remove_dir_all(papeis()).is_ok() || !papeis().exists() { break; }
        std::thread::sleep(Duration::from_millis(50)); // o programa ainda está soltando o arquivo
    }
}

/// O Sonora vai fechar: limpa, e nenhuma busca nova escreve o login no disco.
pub fn fechar() { *FECHOU.lock().unwrap() = true; limpar(); }

// ---------- a conta ----------
/// `vez`: qual login da conta é este. Um novo pode ter a mesma marca do que venceu.
struct Conta { base: u64, vez: usize, cookie: String }
static LOGIN_N: AtomicUsize = AtomicUsize::new(0);
static CAIU: Mutex<Option<u64>> = Mutex::new(None);
static PAUSA: Mutex<Option<(Instant, usize)>> = Mutex::new(None);

/// O YouTube não aceita mais o login. Aí o yt-dlp só avisa e segue sem conta; o Sonora fecha ele ali e pede para entrar de novo.
const LOGIN_CAIU: &str = "cookies are no longer valid";
fn sem_login() -> Falha { Falha::nova(Motivo::Login, "O YouTube encerrou o seu login. Entre na conta de novo.") }
/// Sem estes pedaços o yt-dlp iria sem conta, e sem avisar.
fn inteiro(cookie: &str) -> bool {
    let tem = |n: &str| pares(cookie).any(|(k, v)| k == n && !v.is_empty());
    tem("LOGIN_INFO") && (tem("SAPISID") || tem("__Secure-1PAPISID") || tem("__Secure-3PAPISID"))
}
async fn conta() -> Option<Conta> {
    let vez = LOGIN_N.load(Ordering::SeqCst);
    let cookie = crate::helper::do_sonora("/auth/jar", None).await.ok()?["cookie"].as_str()?.to_string();
    if cookie.is_empty() { return None; }
    let base = marca(&cookie);
    if !inteiro(&cookie) { *CAIU.lock().unwrap() = Some(base); }
    Some(Conta { base, vez, cookie })
}
pub async fn com_conta() -> bool { conta().await.is_some() }
/// Entrou ou saiu da conta: o que se sabia da anterior não vale mais.
pub fn esquece() {
    LOGIN_N.fetch_add(1, Ordering::SeqCst);
    *CAIU.lock().unwrap() = None;
    *PAUSA.lock().unwrap() = None;
    *RESERVA.lock().unwrap() = None;
}
/// A pessoa apertou "Tentar de novo": a pausa cai para uma tentativa.
pub fn solta() { if let Some(p) = PAUSA.lock().unwrap().as_mut() { p.0 = Instant::now(); } }
/// Chegou um login novo da mesma conta.
pub fn login_voltou() { LOGIN_N.fetch_add(1, Ordering::SeqCst); *CAIU.lock().unwrap() = None; }
pub fn login_caiu() -> bool { CAIU.lock().unwrap().is_some() }

fn impedido(c: &Conta) -> Option<Falha> {
    if *CAIU.lock().unwrap() == Some(c.base) || crate::extra::login_recusado() { return Some(sem_login()); }
    let falta = PAUSA.lock().unwrap().and_then(|(ate, _)| ate.checked_duration_since(Instant::now()));
    falta.map(|d| Falha::nova(Motivo::Recusa, format!("O YouTube pediu uma pausa. O Sonora tenta de novo em {} min.", d.as_secs() / 60 + 1)))
}
/// Dá para buscar pela conta agora? Se não der, diz o motivo, sem perguntar nada ao YouTube.
pub async fn parado() -> Option<Falha> {
    match conta().await {
        None => Some(Falha::nova(Motivo::SemConta, "O YouTube está pedindo login para mandar o som.")),
        Some(c) => impedido(&c).or_else(|| (versao::quebrado() || versao::atual().is_none()).then(|| Falha::nova(Motivo::Programa, VELHO))),
    }
}
const VELHO: &str = "O YouTube mudou alguma coisa. O Sonora está buscando o conserto.";

// ---------- o que o yt-dlp respondeu ----------
fn classe(erro: &str) -> Falha {
    let m = erro.to_lowercase();
    let tem = |l: &[&str]| l.iter().any(|x| m.contains(x));
    if tem(&[LOGIN_CAIU]) { return sem_login(); }
    if tem(&["not a bot", "captcha", "rate-limited", "try again later", "http error 429", "too many requests"]) { return Falha::nova(Motivo::Recusa, "O YouTube pediu uma pausa para a sua conta."); }
    if tem(&["requested format is not available", "not available on this app", "only images are available", "needs to be reloaded", "no video formats found"]) { return Falha::nova(Motivo::Programa, VELHO); }
    if tem(&["getaddrinfo", "timed out", "timeout", "connection", "failed to resolve", "unreachable", "winerror 100", "remote end closed", "ssl:", "incompleteread", "http error 5"]) { return Falha::nova(Motivo::Rede, "Sem resposta do YouTube. Pode ser a internet."); }
    if tem(&["confirm your age", "age-restricted", "inappropriate for some"]) { return Falha::nova(Motivo::NaoExiste, "Essa pede para confirmar a idade na conta do Google"); }
    if tem(&["in your country", "geo restrict", "geo-restrict"]) { return Falha::nova(Motivo::NaoExiste, "Essa não toca no seu país"); }
    if tem(&["members", "join this channel", "requires payment", "premieres in", "will begin in"]) { return Falha::nova(Motivo::NaoExiste, "Essa não está liberada para todo mundo"); }
    if tem(&["unavailable", "not available", "isn't available", "private video", "is private", "removed", "terminated", "does not exist", "no longer available", "copyright"]) { return Falha::nova(Motivo::NaoExiste, "Essa não existe mais no YouTube"); }
    Falha::nova(Motivo::Programa, VELHO)
}
/// Do que o programa contou, só os erros e os avisos. O resto é o relato dele, com palavras que confundiriam o motivo ("timeout", "connection").
fn importam(conta: &[(f64, String)]) -> String {
    let mut vale = false;
    conta.iter().map(|(_, l)| l.as_str()).filter(|l| {
        if l.starts_with("ERROR") || l.starts_with("WARNING") { vale = true } else if ["[", "  File", "    ", "Traceback", "Reading"].iter().any(|x| l.starts_with(x)) { vale = false }
        vale
    }).collect::<Vec<_>>().join("\n")
}
/// Em que segundo cada parte começou. É o que mostra, no registro, onde o tempo vai.
fn passos(conta: &[(f64, String)], t0: f64) -> String {
    [("Downloading webpage", "página"), ("client config", "ajustes"), ("Downloading player ", "player"), ("player API JSON", "pergunta"), ("Detected ", "resposta"), ("Solving JS", "conta")].iter()
        .filter_map(|(k, n)| conta.iter().find(|(_, l)| l.contains(k)).map(|(t, _)| format!("{n} {:.1}", t - t0))).collect::<Vec<_>>().join(", ")
}
/// A hora em que o YouTube abre o arquivo: a da resposta mais a espera que ela pede. O programa arredonda essa hora para cima, até 1 s.
/// O aviso é assim: "Detected a 15s ad skippable after 5s for tv_downgraded".
fn hora_certa(conta: &[(f64, String)], libera: f64) -> Option<f64> {
    let seg = |x: &str| x.trim_end_matches('s').parse::<f64>().ok();
    let mut de: Vec<(&str, f64)> = vec![]; // cada cliente, e quando abre
    for (t, l) in conta {
        let Some((r, quem)) = l.split_once("Detected ").and_then(|(_, r)| r.rsplit_once(" for ")) else { continue };
        let espera = match r.split_once("skippable after ") { Some((_, s)) => seg(s), None => r.strip_prefix("a ").and_then(|x| x.split(' ').next()).and_then(seg) };
        let Some(s) = espera else { continue };
        match de.iter_mut().find(|d| d.0 == quem) { Some(d) => d.1 += s, None => de.push((quem, t + s)) }
    }
    de.iter().map(|d| d.1).find(|h| (libera - 1.05..=libera).contains(h))
}
/// Só as linhas que importam, sem endereço nenhum: é o que vai para o registro.
fn resumo(erro: &str) -> String {
    erro.lines().filter(|l| l.starts_with("ERROR") || l.starts_with("WARNING")).map(|l| l.split_whitespace().filter(|p| !p.contains("://")).collect::<Vec<_>>().join(" ").chars().take(220).collect::<String>()).collect::<Vec<_>>().join(" | ")
}
/// A resposta vira o som pronto para tocar. O segundo valor é a hora em que o YouTube libera o arquivo.
fn le(v: &Value) -> Result<(Source, f64), Falha> {
    if matches!(v["live_status"].as_str(), Some("is_live" | "is_upcoming")) { return Err(Falha::nova(Motivo::NaoExiste, "Essa é uma transmissão ao vivo")); }
    let f = v["requested_downloads"].get(0).filter(|f| f["url"].is_string()).unwrap_or(v);
    let direto = f["protocol"].as_str().is_none_or(|p| p == "https" || p == "http");
    let url = f["url"].as_str().filter(|_| direto).ok_or_else(|| Falha::nova(Motivo::Programa, VELHO))?.to_string();
    let codec = f["acodec"].as_str().unwrap_or("");
    let opus = codec.contains("opus");
    let na_url = |k: &str| tauri::Url::parse(&url).ok().and_then(|u| u.query_pairs().find(|(n, _)| n == k).and_then(|(_, v)| v.parse::<u64>().ok()));
    let kbps = f["abr"].as_f64().filter(|x| *x > 0.0).or(f["tbr"].as_f64()).unwrap_or(0.0);
    Ok((Source {
        mime: if opus { "audio/webm; codecs=\"opus\"".into() } else { format!("audio/mp4; codecs=\"{}\"", if codec.is_empty() { "mp4a.40.2" } else { codec }) },
        codec: if opus { "Opus".into() } else { "AAC".into() },
        bitrate: kbps.round() as u32,
        itag: f["format_id"].as_str().map(|x| x.chars().take_while(|c| c.is_ascii_digit()).collect::<String>()).and_then(|x| x.parse().ok()).unwrap_or(0),
        size: f["filesize"].as_u64().or_else(|| na_url("clen")).unwrap_or(0),
        loudness_db: None, // o yt-dlp não conta: o Sonora mede sozinho quando o arquivo chega (guardadas.rs)
        channels: f["audio_channels"].as_u64().unwrap_or(2) as u8,
        rate: f["asr"].as_u64().unwrap_or(0) as u32,
        ua: f["http_headers"]["User-Agent"].as_str().unwrap_or(crate::yt::UA).into(),
        expires: Instant::now() + Duration::from_secs(na_url("expire").map_or(5 * 3600, |u| (u as i64 - crate::store::now_ms() / 1000).max(120) as u64)),
        url,
    }, f["available_at"].as_f64().unwrap_or(0.0)))
}

// ---------- a busca ----------
fn node() -> PathBuf {
    std::env::current_exe().ok().and_then(|e| e.parent().map(|p| p.join("node").join("node.exe"))).filter(|p| p.exists()).unwrap_or_else(|| PathBuf::from("node"))
}
/// Um yt-dlp já aberto, parado à espera do endereço. Abrir leva de 0,5 a 2 s: assim esse tempo passa antes do clique.
/// O login só vai para o disco (`jar`) na hora de usar.
struct Pronto { filho: tokio::process::Child, de: versao::Motor, jar: PathBuf, desde: Instant }
static RESERVA: Mutex<Option<Pronto>> = Mutex::new(None);
const GUARDA: Duration = Duration::from_secs(600);
impl Pronto {
    /// `leve`: pula o que o Sonora não usa, e conta cada passo (-v). Se o leve falhar, vale o jeito de fábrica.
    fn novo(m: &versao::Motor, leve: bool, fundo: bool) -> std::io::Result<Pronto> {
        let (mut c, jar) = (m.comando(fundo), papel_novo());
        c.args(["--ignore-config", "--no-playlist", "--socket-timeout", "15", "--encoding", "utf-8", "--cookies"]).arg(&jar);
        c.arg("--js-runtimes").arg(format!("node:{}", node().display()));
        c.arg("--cache-dir").arg(versao::raiz().join("cache"));
        let pula = "youtube:skip=hls,dash,translated_subs";
        #[cfg(debug_assertions)] // só para medir
        let pula = &std::env::var("SONORA_TESTE_PULA").map_or(pula.to_string(), |x| format!("{pula};{x}"));
        if leve { c.args(["-v", "--no-plugin-dirs", "--extractor-args", pula]); }
        c.args(["-f", "bestaudio/best", "-J", "-a", "-"]);
        Ok(Pronto { filho: versao::abre(c)?, de: m.clone(), jar, desde: Instant::now() })
    }
    fn serve(&mut self, m: &versao::Motor) -> bool { self.de == *m && matches!(self.filho.try_wait(), Ok(None)) }
    async fn recebe(&mut self, url: &str) -> std::io::Result<()> {
        use tokio::io::AsyncWriteExt;
        let mut e = self.filho.stdin.take().ok_or(std::io::ErrorKind::BrokenPipe)?;
        e.write_all(format!("{url}\n").as_bytes()).await?;
        e.shutdown().await
    }
}
/// Deixa um programa aberto para o próximo clique. Se ninguém usar em 10 minutos, ele fecha sozinho.
pub async fn aquece() {
    if !crate::yt::fora() { return; } // o som vem sem conta: este programa nem é usado
    let (Some(m), Some(c)) = (versao::atual(), conta().await) else { return };
    if impedido(&c).is_some() || *FECHOU.lock().unwrap() { return; }
    let mut r = RESERVA.lock().unwrap();
    if r.as_mut().is_some_and(|p| p.serve(&m)) { return; }
    let Ok(p) = Pronto::novo(&m, true, false) else { return };
    let desde = p.desde;
    *r = Some(p);
    tokio::spawn(async move {
        tokio::time::sleep(GUARDA).await;
        let mut r = RESERVA.lock().unwrap();
        if r.as_ref().is_some_and(|p| p.desde == desde) { *r = None; }
    });
}
/// Busca uma vez. Se quem pediu desistir (a pessoa clicou em outra), o programa fecha junto.
async fn roda(m: &versao::Motor, id: &str, c: &Conta, leve: bool) -> Result<Source, Falha> {
    let nao_abriu = |e: std::io::Error| { crate::diz!("motor não abriu: {e}"); Falha::nova(Motivo::Programa, VELHO) };
    let url = format!("https://{}.youtube.com/watch?v={id}", if crate::yt::premium() { "music" } else { "www" });
    let (t, t0, fundo) = (Instant::now(), versao::agora(), crate::yt::no_fundo());
    // o que está aberto é de quem espera agora; o fundo abre o dele
    let guardado = if leve && !fundo { RESERVA.lock().unwrap().take().and_then(|mut p| p.serve(m).then_some(p)) } else { None };
    let como = if guardado.is_some() { "já aberto" } else if fundo { "no fundo" } else { "aberto na hora" };
    let mut p = match guardado { Some(p) => p, None => Pronto::novo(m, leve, fundo).map_err(nao_abriu)? };
    let mut jar = Papel::novo(p.jar.clone(), &c.cookie)?;
    if p.recebe(&url).await.is_err() { // fechou bem neste instante: abre outro
        p = Pronto::novo(m, leve, fundo).map_err(nao_abriu)?;
        jar = Papel::novo(p.jar.clone(), &c.cookie)?;
        p.recebe(&url).await.map_err(nao_abriu)?;
    }
    if !fundo { tokio::spawn(aquece()); }
    let out = match tokio::time::timeout(PRAZO, versao::acompanha(p.filho, Some(LOGIN_CAIU))).await {
        Ok(Ok(o)) => o,
        Ok(Err(e)) => return Err(nao_abriu(e)),
        Err(_) => { crate::diz!("motor {id}: passou de {} s", PRAZO.as_secs()); return Err(Falha::nova(Motivo::Rede, "O YouTube demorou demais para responder.")); }
    };
    let novos = std::fs::read_to_string(&jar.0).map(|p| trocados(&c.cookie, &p)).unwrap_or_default();
    if !novos.is_empty() { tokio::spawn(renova(c.base, novos)); }
    drop(jar);
    let erro = importam(&out.conta);
    // vale mesmo se veio um som: ele teria vindo sem a conta
    if erro.contains(LOGIN_CAIU) { crate::diz!("motor {id}, {} ms: o login venceu", t.elapsed().as_millis()); return Err(sem_login()); }
    let v: Option<Value> = String::from_utf8_lossy(&out.resposta).lines().rev().find(|l| l.starts_with('{')).and_then(|l| serde_json::from_str(l).ok());
    let Some(v) = v.filter(|_| out.ok) else {
        crate::diz!("motor {id}, {} ms: {}", t.elapsed().as_millis(), resumo(&erro));
        return Err(classe(&erro));
    };
    let (s, libera) = le(&v)?;
    let ate = |h: f64| tokio::time::sleep(Duration::from_secs_f64((h - versao::agora()).clamp(0.0, 60.0)));
    let (busca, pediu) = (t.elapsed().as_millis(), (libera - versao::agora()).clamp(0.0, 60.0));
    if pediu > 0.4 { crate::yt::acena(&s.url); }
    // só vale se abrir até o fim: música cortada, nunca mais
    let mut abriu = "";
    if let Some(h) = hora_certa(&out.conta, libera).filter(|_| CEDO.load(Ordering::SeqCst) < 3) {
        ate(h + 0.05).await;
        if crate::yt::opens(&s.url, s.size).await { abriu = "na hora exata"; CEDO.store(0, Ordering::SeqCst); } else { CEDO.fetch_add(1, Ordering::SeqCst); }
    }
    if abriu.is_empty() {
        if pediu > 0.0 { ate(libera + 0.1).await; }
        if crate::yt::opens(&s.url, s.size).await { abriu = "na hora do programa"; }
    }
    if abriu.is_empty() {
        tokio::time::sleep(Duration::from_millis(1500)).await;
        if crate::yt::opens(&s.url, s.size).await { abriu = "atrasado"; }
    }
    crate::diz!("motor {id}, {busca} ms: {} {} kbps, {} bytes, o YouTube pediu {pediu:.1} s; {como}; {}; {} em {:.1} s", s.codec, s.bitrate, s.size, passos(&out.conta, t0), if abriu.is_empty() { "não abriu" } else { abriu }, t.elapsed().as_secs_f64());
    if abriu.is_empty() { return Err(Falha::nova(Motivo::Programa, VELHO)); }
    Ok(s)
}
/// Quantas vezes seguidas o arquivo ainda estava fechado na hora exata. Com 3, o Sonora passa a esperar a hora do programa.
static CEDO: AtomicUsize = AtomicUsize::new(0);
/// Duas buscas podem acabar juntas, e só uma mexe no login de cada vez.
static VEZ: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
/// Junta no login de agora o que o YouTube trocou, e já grava: um pedaço velho deixa de valer em pouco tempo.
async fn renova(base: u64, novos: Vec<(String, String)>) {
    let _v = VEZ.lock().await;
    for _ in 0..4 {
        let Some(c) = conta().await.filter(|c| c.base == base) else { return }; // saiu ou trocou de conta no meio
        let cookie = junta(&c.cookie, &novos);
        let foi = crate::helper::do_sonora("/auth/renovar", Some(&json!({ "antes": c.cookie, "cookie": cookie }))).await;
        if !foi.is_ok_and(|r| r["ok"] == true) { continue; } // o ajudante também trocou um pedaço neste instante: junta de novo
        // só os nomes, nunca o que tem dentro
        let nomes: Vec<&str> = novos.iter().map(|n| n.0.as_str()).filter(|n| !n.ends_with("SIDCC")).collect();
        if !nomes.is_empty() { crate::diz!("login renovado: {}", nomes.join(", ")); }
        return grava(&cookie);
    }
}
/// Grava no cofre do Windows, se mudou desde a última vez.
fn grava(cookie: &str) {
    static ULTIMO: Mutex<String> = Mutex::new(String::new());
    let mut u = ULTIMO.lock().unwrap();
    if *u == cookie { return; }
    if versao::raiz().parent().is_some_and(|p| crate::cofre::grava(p, cookie)) { *u = cookie.to_string(); } else { crate::diz!("o login renovado não foi gravado"); }
}
/// O ajudante também recebe pedaços novos quando abre a biblioteca: grava o login como ele está agora.
pub async fn guarda_login() { let _v = VEZ.lock().await; if let Some(c) = conta().await.filter(|c| inteiro(&c.cookie)) { grava(&c.cookie); } }

/// O som de uma música, pela conta da pessoa.
pub async fn som(id: &str) -> Result<Source, Falha> {
    let sem = || Falha::nova(Motivo::SemConta, "O YouTube está pedindo login para mandar o som.");
    let mut c = conta().await.ok_or_else(sem)?;
    let mut voltou = false;
    if let Some(f) = impedido(&c) {
        if f.motivo != Motivo::Login || !crate::contas::volta_sozinho().await { return Err(f); }
        (c, voltou) = (conta().await.ok_or_else(sem)?, true);
        if let Some(f) = impedido(&c) { return Err(f); }
    }
    let mut m = versao::atual().ok_or_else(|| Falha::nova(Motivo::Programa, "Falta uma peça do Sonora. Instale de novo."))?;
    let (t, mut leve, mut rede) = (Instant::now(), true, false);
    loop {
        let f = match roda(&m, id, &c, leve).await {
            Ok(s) => { versao::deu_certo(&m); *PAUSA.lock().unwrap() = None; return Ok(s); }
            Err(f) => f,
        };
        let cabe = t.elapsed() < TOTAL - PRAZO;
        match f.motivo {
            Motivo::Login => {
                // a busca pode ter saído com o login velho, e outra já ter trazido o novo
                if LOGIN_N.load(Ordering::SeqCst) == c.vez { *CAIU.lock().unwrap() = Some(c.base); }
                if voltou || !crate::contas::volta_sozinho().await { return Err(f); }
                (c, voltou) = (conta().await.ok_or_else(sem)?, true);
                if let Some(f) = impedido(&c) { return Err(f); }
            }
            Motivo::Recusa => {
                // a conta foi recusada: para aqui, sem insistir e sem outro disfarce
                let mut p = PAUSA.lock().unwrap();
                let passo = p.map_or(0, |(_, n)| (n + 1).min(PAUSAS_MIN.len() - 1));
                let dura = Duration::from_secs(PAUSAS_MIN[passo] * 60);
                #[cfg(debug_assertions)]
                let dura = std::env::var("SONORA_TESTE_ESPERA").ok().and_then(|s| s.parse().ok()).map_or(dura, Duration::from_secs);
                *p = Some((Instant::now() + dura, passo));
                return Err(f);
            }
            Motivo::Rede if cabe && !rede => { rede = true; tokio::time::sleep(Duration::from_millis(1500)).await; }
            Motivo::Programa if cabe && leve => leve = false,
            Motivo::Programa => match versao::deu_errado(&m) {
                Some(anterior) if cabe => { m = anterior; leve = true; }
                _ => return Err(f),
            },
            _ => return Err(f),
        }
    }
}

#[cfg(test)]
mod testes {
    use super::*;
    #[test]
    fn fechando_nao_escreve_login() {
        let p = Papel::novo(papel_novo(), "SID=x").unwrap();
        assert!(p.0.exists());
        let onde = p.0.clone();
        drop(p);
        assert!(!onde.exists(), "o papel some quando a busca acaba");
        let no_meio = Papel::novo(papel_novo(), "SID=x").unwrap();
        fechar();
        assert!(!no_meio.0.exists(), "fechar apaga o que estava em uso");
        let f = Papel::novo(papel_novo(), "SID=x").err().unwrap();
        assert_eq!(f.motivo.nome(), "rede", "não culpa o programa");
        assert!(!papeis().exists(), "e nenhum papel nasce depois");
        *FECHOU.lock().unwrap() = false;
    }
    #[test]
    fn login_inteiro() {
        assert!(inteiro("SAPISID=a; LOGIN_INFO=b") && inteiro("LOGIN_INFO=b; __Secure-3PAPISID=c"));
        assert!(!inteiro("SAPISID=a") && !inteiro("LOGIN_INFO=b; SID=c") && !inteiro("SAPISID=a; LOGIN_INFO=") && !inteiro(""));
    }
    #[test]
    fn papel_do_login() {
        let p = papel("SAPISID=a/b; __Host-3PLSID=x; LOGIN_INFO=c=d==", 1000);
        assert_eq!(p, "# Netscape HTTP Cookie File\n.youtube.com\tTRUE\t/\tTRUE\t15553000\tSAPISID\ta/b\n.youtube.com\tTRUE\t/\tTRUE\t15553000\tLOGIN_INFO\tc=d==\n");
    }
    #[test]
    fn login_renovado_so_se_voltou_inteiro() {
        let antes = "SAPISID=a; LOGIN_INFO=l; SIDCC=velho; PREF=hl=pt; __Host-X=y";
        let l = |k: &str, v: &str| format!(".youtube.com\tTRUE\t/\tTRUE\t99\t{k}\t{v}\n");
        let volta = format!("# Netscape HTTP Cookie File\n\n{}{}{}{}{}", l("SAPISID", "a"), l("LOGIN_INFO", "l"), l("SIDCC", "novo"), l("PREF", "hl=en"), l("OUTRO", "z"));
        assert_eq!(junta(antes, &trocados(antes, &volta)), "SAPISID=a; LOGIN_INFO=l; SIDCC=novo; PREF=hl=pt; __Host-X=y");
        assert!(trocados(antes, &volta.replace("LOGIN_INFO", "SUMIU")).is_empty());
        assert!(trocados(antes, &volta.replace("novo", "velho")).is_empty(), "nada mudou");
        assert!(trocados(antes, "").is_empty());
        // um pedaço do login que ainda não existia entra; o resto que o site inventa, não
        let mais = trocados(antes, &format!("{volta}{}", l("__Secure-1PSIDTS", "t1")));
        assert_eq!(junta(antes, &mais), "SAPISID=a; LOGIN_INFO=l; SIDCC=novo; PREF=hl=pt; __Host-X=y; __Secure-1PSIDTS=t1");
        // duas buscas juntas: a segunda só mexe no que ela mesma recebeu
        let depois = junta(antes, &mais);
        assert_eq!(junta(&depois, &[("SIDCC".into(), "z".into())]), "SAPISID=a; LOGIN_INFO=l; SIDCC=z; PREF=hl=pt; __Host-X=y; __Secure-1PSIDTS=t1");
        assert_eq!(marca(antes), marca(&depois), "renovado ainda é o mesmo login");
        assert_ne!(marca(antes), marca("SAPISID=b; LOGIN_INFO=l"), "outra conta");
    }
    #[test]
    fn classifica() {
        let m = |e: &str| classe(e).motivo;
        assert_eq!(m("ERROR: [youtube] x: Sign in to confirm you\u{2019}re not a bot. Use --cookies"), Motivo::Recusa);
        assert_eq!(m("ERROR: [youtube] x: This content isn't available, try again later. Your account has been rate-limited by YouTube for up to an hour."), Motivo::Recusa);
        assert_eq!(m("ERROR: unable to download: HTTP Error 429: Too Many Requests"), Motivo::Recusa);
        assert_eq!(m("WARNING: [youtube] The provided YouTube account cookies are no longer valid. They have likely been rotated\nERROR: [youtube] x: Sign in to confirm you're not a bot"), Motivo::Login);
        assert_eq!(m("ERROR: [youtube] x: Video unavailable. This video has been removed by the uploader"), Motivo::NaoExiste);
        assert_eq!(m("ERROR: [youtube] x: Private video. Sign in if you've been granted access to this video"), Motivo::NaoExiste);
        assert_eq!(m("ERROR: [youtube] x: Sign in to confirm your age. This video may be inappropriate for some users."), Motivo::NaoExiste);
        assert_eq!(m("ERROR: [youtube] x: Requested format is not available. Use --list-formats"), Motivo::Programa);
        assert_eq!(m("ERROR: [youtube] x: The following content is not available on this app.. Watch on the latest version of YouTube"), Motivo::Programa);
        assert_eq!(m("ERROR: [youtube] x: Unable to download webpage: <urlopen error [Errno 11001] getaddrinfo failed>"), Motivo::Rede);
        assert_eq!(m("ERROR: [youtube] x: Unable to download API page: HTTPSConnection: Read timed out."), Motivo::Rede);
        assert_eq!(m("ERROR: An extractor error has occurred. (caused by KeyError('x')); please report this issue"), Motivo::Programa);
        assert_eq!(m(""), Motivo::Programa);
    }
    fn linhas(l: &[(f64, &str)]) -> Vec<(f64, String)> { l.iter().map(|(t, x)| (*t, x.to_string())).collect() }
    #[test]
    fn so_os_avisos_contam() {
        let l = linhas(&[(0.0, "[debug] Command-line config: ['--socket-timeout', '15', 'captcha']"), (0.1, "WARNING: [youtube] x: um aviso"), (0.1, "         player = /s/player"), (0.2, "[youtube] x: Downloading webpage"),
            (0.3, "ERROR: [youtube] x: Video unavailable."), (0.3, "This video is private"), (0.3, "  File \"a.py\", line 1, in b"), (0.3, "    connection timed out"), (0.3, "OSError: timed out")]);
        assert_eq!(importam(&l), "WARNING: [youtube] x: um aviso\nERROR: [youtube] x: Video unavailable.\nThis video is private");
        assert_eq!(classe(&importam(&l)).motivo, Motivo::NaoExiste, "o relato do programa não vira motivo");
        assert_eq!(importam(&[]), "");
    }
    #[test]
    fn a_hora_em_que_o_arquivo_abre() {
        let d = |t: f64, x: &'static str| (t, x);
        let uma = linhas(&[d(100.3, "[debug] [youtube] x: Detected a 15s ad skippable after 5s for tv_downgraded"), d(101.2, "[debug] [youtube] x: Detected a 136s ad skippable after 5s for web")]);
        assert_eq!(hora_certa(&uma, 106.0), Some(105.3), "o programa diria 106");
        assert_eq!(hora_certa(&uma, 107.0), Some(106.2), "vale o cliente que deu o arquivo");
        assert_eq!(hora_certa(&uma, 120.0), None, "não bate com nenhum: fica a hora do programa");
        let duas = linhas(&[d(100.3, "[debug] [youtube] x: Detected a 6s ad for tv_downgraded"), d(100.3, "[debug] [youtube] x: Detected an ad skippable after 5.5s for tv_downgraded")]);
        assert_eq!(hora_certa(&duas, 112.5), Some(111.8), "dois anúncios somam");
        assert_eq!(hora_certa(&linhas(&[d(1.0, "[youtube] x: Downloading webpage"), d(1.0, "Detected algo for x")]), 6.0), None);
        assert_eq!(passos(&uma, 100.0), "resposta 0.3");
    }
    #[test]
    fn registro_sem_endereco() {
        assert_eq!(resumo("[debug] nada\nERROR: abriu https://a.b/c?token=1 e caiu"), "ERROR: abriu e caiu");
    }
    #[test]
    fn le_a_resposta() {
        let f = json!({ "url": "https://r.googlevideo.com/videoplayback?expire=4102444800&clen=77", "protocol": "https", "format_id": "251-drc", "acodec": "opus", "abr": 131.6, "asr": 48000, "audio_channels": 2, "filesize": 42, "available_at": 12.5, "http_headers": { "User-Agent": "UA" } });
        let (s, em) = le(&json!({ "live_status": "not_live", "requested_downloads": [f.clone()] })).unwrap();
        assert_eq!((s.itag, s.bitrate, s.size, s.rate, s.codec.as_str(), s.ua.as_str(), em), (251, 132, 42, 48000, "Opus", "UA", 12.5));
        assert!(s.mime.contains("webm") && s.expires > Instant::now() + Duration::from_secs(3600));
        let mut sem = f.clone(); sem["filesize"] = Value::Null; sem["acodec"] = json!("mp4a.40.2");
        let (s, _) = le(&sem).unwrap();
        assert_eq!((s.size, s.codec.as_str(), s.mime.as_str()), (77, "AAC", "audio/mp4; codecs=\"mp4a.40.2\""));
        let mut lista = f.clone(); lista["protocol"] = json!("m3u8_native");
        assert_eq!(le(&lista).err().unwrap().motivo, Motivo::Programa);
        assert_eq!(le(&json!({ "live_status": "is_live", "url": "https://x" })).err().unwrap().motivo, Motivo::NaoExiste);
        assert_eq!(le(&json!({})).err().unwrap().motivo, Motivo::Programa);
    }
}
