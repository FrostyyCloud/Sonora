// Qual yt-dlp usar. O que veio no instalador é o último recurso; os que o Sonora baixa ficam em <dados>/motor/v-<versão>.
// Motor que funciona não é trocado: só quando falha, ou quando passa de 30 dias. Se o novo for pior, volta o anterior.
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{fs, io::Write, path::{Path, PathBuf}, sync::{atomic::{AtomicUsize, Ordering}, Mutex, OnceLock}, time::Duration};

#[derive(Clone, Debug, PartialEq)]
pub struct Motor { pub exe: PathBuf, pub versao: String }
impl Motor {
    /// O programa, sem janela, e que fecha se ninguém mais esperar por ele. `fundo`: deixa o resto do PC passar na frente.
    pub fn comando(&self, fundo: bool) -> tokio::process::Command {
        let mut c = if self.exe.extension().is_some_and(|e| e == "mjs") {
            let mut c = tokio::process::Command::new("node"); // só nos testes: um yt-dlp de mentira
            c.arg(&self.exe);
            c
        } else { tokio::process::Command::new(&self.exe) };
        #[cfg(windows)]
        c.creation_flags(if fundo { 0x0800_4000 } else { 0x0800_0000 });
        c.stdin(std::process::Stdio::piped()).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::piped()).kill_on_drop(true);
        c
    }
}
/// Abre o programa já preso ao Sonora.
pub fn abre(mut c: tokio::process::Command) -> std::io::Result<tokio::process::Child> {
    let filho = c.spawn()?;
    filhos::prende(&filho);
    Ok(filho)
}
/// O que o programa respondeu, e tudo o que ele contou no caminho, com a hora de cada linha.
pub struct Saida { pub ok: bool, pub resposta: Vec<u8>, pub conta: Vec<(f64, String)> }
/// Acompanha até o fim. Se quem pediu desistir no meio, o programa fecha. Se um aviso tiver a frase `basta`, fecha na hora.
pub async fn acompanha(mut filho: tokio::process::Child, basta: Option<&str>) -> std::io::Result<Saida> {
    use tokio::io::{AsyncBufReadExt, AsyncReadExt};
    let (saida, avisos) = (filho.stdout.take(), filho.stderr.take());
    let (mut resposta, mut conta) = (vec![], vec![]);
    tokio::join!(
        async { if let Some(mut s) = saida { let _ = s.read_to_end(&mut resposta).await; } },
        async {
            let Some(a) = avisos else { return };
            let (mut a, mut linha) = (tokio::io::BufReader::new(a), vec![]);
            while a.read_until(b'\n', &mut linha).await.is_ok_and(|n| n > 0) {
                let l = String::from_utf8_lossy(&linha).trim_end().to_string();
                if basta.is_some_and(|b| l.contains(b)) { let _ = filho.start_kill(); }
                conta.push((agora(), l));
                linha.clear();
            }
        }
    );
    Ok(Saida { ok: filho.wait().await?.success(), resposta, conta })
}
/// A hora, em segundos, com as frações.
pub fn agora() -> f64 { std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0.0, |d| d.as_secs_f64()) }
/// Os programas que o motor abre ficam presos ao Sonora: se ele fechar, cair ou for encerrado, o Windows fecha todos junto.
#[cfg(windows)]
mod filhos {
    use std::{ptr::null, sync::OnceLock};
    use windows_sys::Win32::System::JobObjects::*;
    static GRUPO: OnceLock<usize> = OnceLock::new();
    fn grupo() -> usize {
        *GRUPO.get_or_init(|| unsafe {
            let g = CreateJobObjectW(null(), null());
            let mut i: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
            i.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            SetInformationJobObject(g, JobObjectExtendedLimitInformation, (&raw const i).cast(), size_of_val(&i) as u32);
            g as usize
        })
    }
    pub fn prende(c: &tokio::process::Child) { if let Some(h) = c.raw_handle() { unsafe { AssignProcessToJobObject(grupo() as _, h as _); } } }
    pub fn encerra() { if let Some(g) = GRUPO.get() { unsafe { TerminateJobObject(*g as _, 1); } } }
}
#[cfg(not(windows))]
mod filhos { pub fn prende(_: &tokio::process::Child) {} pub fn encerra() {} }
pub use filhos::encerra;

const ARQUIVO: &str = "yt-dlp_win.zip";
const VALE_DIAS: i64 = 30;
static RAIZ: OnceLock<PathBuf> = OnceLock::new();
static ESTADO: Mutex<Option<Value>> = Mutex::new(None);
static FALHAS: AtomicUsize = AtomicUsize::new(0);

pub fn raiz() -> &'static Path { RAIZ.get_or_init(|| std::env::temp_dir().join("sonora-motor")) }
pub fn iniciar(root: &Path) {
    let _ = RAIZ.set(root.join("motor"));
    let _ = fs::remove_file(raiz().join("baixa.zip"));
    for f in fs::read_dir(raiz()).into_iter().flatten().flatten() {
        if f.path().extension().is_some_and(|e| e == "novo") { let _ = fs::remove_dir_all(f.path()); }
    }
}
fn estado<T>(f: impl FnOnce(&mut Value) -> (T, bool)) -> T {
    let file = raiz().join("atual.json");
    let mut g = ESTADO.lock().unwrap();
    let v = g.get_or_insert_with(|| crate::store::read_json(&file, json!({})));
    let (r, mudou) = f(v);
    if mudou { let _ = fs::create_dir_all(raiz()); crate::store::write_json(&file, v, true); }
    r
}

// ---------- versões ----------
/// "2026.12.22.232701" vira números, para comparar direito.
fn num(v: &str) -> Vec<u64> { v.trim().split('.').map(|p| p.parse().unwrap_or(0)).collect() }
fn valida(v: &str) -> bool { v.len() < 40 && num(v).len() >= 3 && v.chars().all(|c| c.is_ascii_digit() || c == '.') && num(v)[0] >= 2024 }
fn dias(v: &str, hoje: chrono::NaiveDate) -> i64 {
    let n = num(v);
    if n.len() < 3 { return i64::MAX; }
    chrono::NaiveDate::from_ymd_opt(n[0] as i32, n[1] as u32, n[2] as u32).map_or(i64::MAX, |d| (hoje - d).num_days())
}
fn em(pasta: &Path) -> Option<PathBuf> {
    let nomes: &[&str] = if cfg!(debug_assertions) { &["yt-dlp.mjs", "yt-dlp.exe"] } else { &["yt-dlp.exe"] };
    nomes.iter().map(|n| pasta.join(n)).find(|p| p.exists())
}
/// O que veio no instalador, com a versão anotada ao lado: perguntar para ele custaria um segundo.
fn embutido() -> Option<Motor> {
    #[cfg(debug_assertions)]
    let teste = std::env::var_os("SONORA_MOTOR").map(PathBuf::from);
    #[cfg(not(debug_assertions))]
    let teste: Option<PathBuf> = None;
    let ao_lado = std::env::current_exe().ok().and_then(|e| e.parent().map(|p| p.join("yt-dlp"))).filter(|p| p.exists());
    let pasta = teste.or(ao_lado).unwrap_or_else(|| PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("yt-dlp"));
    let versao = fs::read_to_string(pasta.join("versao.txt")).unwrap_or_default().trim().to_string();
    em(&pasta).map(|exe| Motor { exe, versao: if versao.is_empty() { "0".into() } else { versao } })
}
fn pasta_de(v: &str) -> PathBuf { raiz().join(format!("v-{v}")) }
fn guardado(v: &Value) -> Option<Motor> {
    let versao = v["versao"].as_str().filter(|x| valida(x))?.to_string();
    em(&pasta_de(&versao)).map(|exe| Motor { exe, versao })
}
/// O mais novo dos dois. Empate: fica o do instalador.
fn escolhe(embutido: Option<Motor>, guardado: Option<Motor>) -> Option<Motor> {
    match (embutido, guardado) { (Some(e), Some(g)) => Some(if num(&g.versao) > num(&e.versao) { g } else { e }), (e, g) => g.or(e) }
}
pub fn atual() -> Option<Motor> { escolhe(embutido(), estado(|v| (guardado(v), false))) }

/// Um motor novo está em teste até a primeira música sair.
pub fn deu_certo(m: &Motor) {
    FALHAS.store(0, Ordering::SeqCst);
    estado(|v| { let era = v["teste"] == true && v["versao"] == json!(m.versao); if era { v["teste"] = json!(false); crate::diz!("motor {}: aprovado", m.versao); } ((), era) });
}
/// O programa falhou. Se ele estava em teste, volta o anterior; se não, procura um conserto por trás.
pub fn deu_errado(m: &Motor) -> Option<Motor> {
    let era = estado(|v| volta(v, &m.versao));
    if era { crate::diz!("motor {}: reprovado, volta o anterior", m.versao); return atual().filter(|n| n != m); }
    FALHAS.fetch_add(1, Ordering::SeqCst);
    tokio::spawn(async { if let Err(e) = procura(true).await { crate::diz!("motor novo: {e}"); } });
    None
}
/// Tira do uso a versão em teste e anota para não baixar de novo.
fn volta(v: &mut Value, versao: &str) -> (bool, bool) {
    if v["teste"] != true || v["versao"] != json!(versao) { return (false, false); }
    let mut ruins = v["ruins"].as_array().cloned().unwrap_or_default();
    ruins.push(json!(versao));
    let anterior = v["anterior"].clone();
    *v = json!({ "versao": anterior, "anterior": null, "teste": false, "ruins": ruins, "visto": v["visto"] });
    (true, true)
}
/// Duas músicas seguidas sem o programa dar conta: não adianta insistir até o conserto chegar.
pub fn quebrado() -> bool { FALHAS.load(Ordering::SeqCst) >= 2 }

// ---------- atualizar ----------
fn site() -> String {
    #[cfg(debug_assertions)]
    if let Ok(s) = std::env::var("SONORA_MOTOR_SITE") { return s; }
    "https://github.com".into()
}
/// Acha o hash do arquivo na lista oficial. O nome tem que ser exatamente esse.
fn hash_de(lista: &str, nome: &str) -> Option<String> {
    lista.lines().filter_map(|l| l.split_once(char::is_whitespace)).find(|(_, n)| n.trim().trim_start_matches('*') == nome)
        .map(|(h, _)| h.to_lowercase()).filter(|h| h.len() == 64 && h.chars().all(|c| c.is_ascii_hexdigit()))
}
/// Procura um yt-dlp mais novo. `falhou`: o de agora não deu conta, então vale também a versão da noite.
pub async fn procura(falhou: bool) -> Result<bool, String> {
    static UM: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let Ok(_g) = UM.try_lock() else { return Ok(false) };
    let Some(m) = atual() else { return Ok(false) };
    if !falhou && dias(&m.versao, chrono::Utc::now().date_naive()) <= VALE_DIAS { return Ok(false); }
    let agora = crate::store::now_ms();
    let espera = if falhou { 3600_000 } else { 24 * 3600_000 };
    #[cfg(debug_assertions)] // só na versão de teste: não espera uma hora
    let espera = std::env::var("SONORA_TESTE_ESPERA").ok().and_then(|s| s.parse::<i64>().ok()).map_or(espera, |s| s * 1000);
    if !estado(|v| { let pode = agora - v["visto"].as_i64().unwrap_or(0) > espera; if pode { v["visto"] = json!(agora); } (pode, pode) }) { return Ok(false); }
    for repo in if falhou { &["yt-dlp/yt-dlp", "yt-dlp/yt-dlp-nightly-builds"][..] } else { &["yt-dlp/yt-dlp"][..] } {
        let base = format!("{}/{repo}/releases", site());
        // o GitHub leva "latest" para a página da versão: o fim do endereço é o número dela
        let r = crate::net::http().get(format!("{base}/latest")).timeout(Duration::from_secs(20)).send().await.map_err(|e| e.to_string())?;
        let v = r.url().path_segments().and_then(|mut p| p.next_back()).unwrap_or("").to_string();
        let ruim = estado(|e| (e["ruins"].as_array().is_some_and(|a| a.contains(&json!(v))), false));
        if !r.status().is_success() || !valida(&v) || ruim || num(&v) <= num(&m.versao) { continue; }
        baixa(&base, &v).await?;
        estado(|e| {
            let anterior = guardado(e).filter(|g| *g == m).map(|g| g.versao); // sem anterior guardado, volta o do instalador
            *e = json!({ "versao": v, "anterior": anterior, "teste": true, "ruins": e["ruins"], "visto": e["visto"] });
            ((), true)
        });
        FALHAS.store(0, Ordering::SeqCst);
        arruma();
        crate::diz!("motor {v}: pronto para testar (antes {})", m.versao);
        return Ok(true);
    }
    Ok(false)
}
async fn baixa(base: &str, v: &str) -> Result<(), String> {
    let e = |x: std::io::Error| x.to_string();
    let web = |f: &str| crate::net::http().get(format!("{base}/download/{v}/{f}"));
    let lista = web("SHA2-256SUMS").timeout(Duration::from_secs(20)).send().await.and_then(|r| r.error_for_status()).map_err(|e| e.to_string())?.text().await.map_err(|e| e.to_string())?;
    let certo = hash_de(&lista, ARQUIVO).ok_or("a lista de hashes não tem o arquivo")?;
    let mut r = web(ARQUIVO).timeout(Duration::from_secs(300)).send().await.and_then(|r| r.error_for_status()).map_err(|e| e.to_string())?;
    fs::create_dir_all(raiz()).map_err(e)?;
    let zip = raiz().join("baixa.zip");
    let (mut f, mut h, mut n) = (fs::File::create(&zip).map_err(e)?, Sha256::new(), 0usize);
    while let Some(b) = r.chunk().await.map_err(|e| e.to_string())? {
        n += b.len();
        if n > 120_000_000 { return Err("arquivo grande demais".into()); }
        h.update(&b);
        f.write_all(&b).map_err(e)?;
    }
    drop(f);
    let tem = h.finalize().iter().map(|b| format!("{b:02x}")).collect::<String>();
    if tem != certo { let _ = fs::remove_file(&zip); return Err("o arquivo baixado não confere".into()); }
    let nova = raiz().join(format!("v-{v}.novo"));
    let _ = fs::remove_dir_all(&nova);
    fs::create_dir_all(&nova).map_err(e)?;
    // o Windows já vem com um programa que abre zip
    let tar = PathBuf::from(std::env::var_os("SystemRoot").unwrap_or_else(|| "C:\\Windows".into())).join("System32").join("tar.exe");
    let mut c = tokio::process::Command::new(tar);
    c.arg("-xf").arg(&zip).arg("-C").arg(&nova);
    #[cfg(windows)]
    c.creation_flags(0x0800_0000);
    let abriu = c.status().await.map_err(e)?.success();
    let _ = fs::remove_file(&zip);
    let disse = if abriu { diz_versao(&nova).await } else { None };
    if disse.as_deref() != Some(v) { let _ = fs::remove_dir_all(&nova); return Err(format!("a versão {v} não abriu")); }
    let _ = fs::remove_dir_all(pasta_de(v));
    fs::rename(&nova, pasta_de(v)).map_err(e)
}
async fn diz_versao(pasta: &Path) -> Option<String> {
    let m = Motor { exe: em(pasta)?, versao: String::new() };
    let mut c = m.comando(true);
    c.args(["--ignore-config", "--version"]);
    let o = tokio::time::timeout(Duration::from_secs(60), acompanha(abre(c).ok()?, None)).await.ok()?.ok()?;
    o.ok.then(|| String::from_utf8_lossy(&o.resposta).trim().to_string())
}
/// Ficam só a de agora e a anterior.
fn arruma() {
    let ficam: Vec<String> = estado(|v| (["versao", "anterior"].iter().filter_map(|k| v[*k].as_str()).map(|x| format!("v-{x}")).collect(), false));
    for f in fs::read_dir(raiz()).into_iter().flatten().flatten() {
        let n = f.file_name().to_string_lossy().to_string();
        if n.starts_with("v-") && !ficam.contains(&n) { let _ = fs::remove_dir_all(f.path()); }
    }
}
/// Pouco depois de abrir, deixa um programa pronto para o primeiro clique e, uma vez por dia, vê se ele envelheceu.
pub async fn vigia() {
    tokio::time::sleep(Duration::from_secs(9)).await;
    crate::motor::aquece().await;
    loop {
        tokio::time::sleep(Duration::from_secs(600)).await;
        if let Err(e) = procura(false).await { crate::diz!("motor novo: {e}"); }
        tokio::time::sleep(Duration::from_secs(24 * 3600)).await;
    }
}

#[cfg(test)]
mod testes {
    use super::*;
    fn m(v: &str, onde: &str) -> Motor { Motor { exe: onde.into(), versao: v.into() } }
    #[test]
    fn compara_versoes() {
        assert!(num("2026.12.22.232701") > num("2026.12.12") && num("2026.12.9") < num("2026.12.12"));
        assert!(valida("2026.12.12") && !valida("latest") && !valida("2026.12") && !valida("..") && !valida("2026.12.12/../x"));
        let hoje = chrono::NaiveDate::from_ymd_opt(2027, 1, 12).unwrap();
        assert_eq!(dias("2026.12.12", hoje), 31);
        assert_eq!(dias("0", hoje), i64::MAX);
    }
    #[test]
    fn escolhe_o_mais_novo() {
        let (e, g) = (m("2026.12.12", "e"), m("2026.12.22.1", "g"));
        assert_eq!(escolhe(Some(e.clone()), Some(g.clone())), Some(g.clone()));
        assert_eq!(escolhe(Some(m("2027.01.05", "e")), Some(g.clone())).unwrap().exe, PathBuf::from("e"));
        assert_eq!(escolhe(Some(e.clone()), Some(m("2026.12.12", "g"))), Some(e));
        assert_eq!(escolhe(None, Some(g.clone())), Some(g));
        assert_eq!(escolhe(None, None), None);
    }
    #[test]
    fn volta_a_anterior() {
        let mut v = json!({ "versao": "2027.01.01", "anterior": "2026.12.22", "teste": true, "ruins": ["2026.12.30"], "visto": 5 });
        assert_eq!(volta(&mut v, "2026.12.22"), (false, false), "falhou outra, não a que está em teste");
        assert_eq!(volta(&mut v, "2027.01.01"), (true, true));
        assert_eq!(v, json!({ "versao": "2026.12.22", "anterior": null, "teste": false, "ruins": ["2026.12.30", "2027.01.01"], "visto": 5 }));
        assert_eq!(volta(&mut v, "2026.12.22"), (false, false), "a aprovada não sai");
    }
    #[test]
    fn le_a_lista_de_hashes() {
        let h = "a".repeat(64);
        let l = format!("{}  yt-dlp_win.zip.sig\n{h}  yt-dlp_win.zip\n{}  yt-dlp_win_x86.zip\n", "b".repeat(64), "c".repeat(64));
        assert_eq!(hash_de(&l, ARQUIVO).unwrap(), h);
        assert!(hash_de("curto  yt-dlp_win.zip", ARQUIVO).is_none() && hash_de("", ARQUIVO).is_none());
    }
}
