// Diário do som: por onde cada música veio, ou por que não veio. Fica só neste PC, sem endereço de arquivo e sem login.
use std::{fs, io::Write, path::{Path, PathBuf}, sync::Mutex};

const CHEIO: u64 = 400_000;
static ONDE: Mutex<Option<PathBuf>> = Mutex::new(None);

pub fn iniciar(raiz: &Path) {
    let d = raiz.join("registro");
    let f = d.join("som.log");
    let _ = fs::create_dir_all(&d);
    if fs::metadata(&f).is_ok_and(|m| m.len() > CHEIO) { let _ = fs::rename(&f, d.join("som-antes.log")); }
    *ONDE.lock().unwrap() = Some(f);
}
/// Os endereços do YouTube levam a assinatura da conta: nenhum entra no diário.
fn limpa(l: &str) -> String {
    l.split_whitespace().filter(|p| !p.contains("://")).collect::<Vec<_>>().join(" ").chars().take(300).collect()
}
pub fn anota(l: &str) {
    let l = limpa(l);
    eprintln!("{l}");
    let g = ONDE.lock().unwrap();
    let Some(f) = g.as_ref() else { return };
    if let Ok(mut a) = fs::OpenOptions::new().create(true).append(true).open(f) {
        let _ = writeln!(a, "{} {l}", chrono::Local::now().format("%d/%m %H:%M:%S"));
    }
}
#[macro_export]
macro_rules! diz { ($($a:tt)*) => { $crate::diario::anota(&format!($($a)*)) } }

#[cfg(test)]
mod testes {
    #[test]
    fn sem_endereco() {
        assert_eq!(super::limpa("motor x: ERROR (https://a.b/c?sig=1) fim\nWARNING http://z"), "motor x: ERROR fim WARNING");
    }
}
