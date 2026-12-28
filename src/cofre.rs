// O login renovado vai para o cofre do Windows (DPAPI: só esta pessoa, neste PC, abre). O arquivo e o formato são os que o
// ajudante lê ao abrir (helper/config.js). Aqui é na hora, sem abrir programa nenhum.
use std::path::Path;

#[cfg(windows)]
fn tranca(dados: &[u8]) -> Option<Vec<u8>> {
    use std::{ffi::c_void, ptr::{null, null_mut}};
    #[repr(C)]
    struct Bloco { tamanho: u32, dados: *mut u8 } // CRYPT_INTEGER_BLOB
    #[link(name = "crypt32")]
    extern "system" {
        fn CryptProtectData(entra: *const Bloco, nome: *const u16, sal: *const Bloco, reservado: *const c_void, aviso: *const c_void, modo: u32, sai: *mut Bloco) -> i32;
    }
    const SEM_PERGUNTAR: u32 = 1; // CRYPTPROTECT_UI_FORBIDDEN
    let entra = Bloco { tamanho: dados.len() as u32, dados: dados.as_ptr().cast_mut() };
    let mut sai = Bloco { tamanho: 0, dados: null_mut() };
    // SAFETY: `entra` aponta para `dados`, que vive até o fim da chamada e só é lido. `sai` é alocado pelo Windows, copiado aqui e solto em seguida.
    unsafe {
        if CryptProtectData(&entra, null(), null(), null(), null(), SEM_PERGUNTAR, &mut sai) == 0 { return None; }
        let v = std::slice::from_raw_parts(sai.dados, sai.tamanho as usize).to_vec();
        windows_sys::Win32::Foundation::LocalFree(sai.dados.cast());
        Some(v)
    }
}
#[cfg(not(windows))]
fn tranca(_: &[u8]) -> Option<Vec<u8>> { None }

/// Grava o login. O arquivo antigo só some quando o novo já está inteiro no disco.
pub fn grava(pasta: &Path, cookie: &str) -> bool {
    let texto = serde_json::json!({ "creds": null, "cookie": cookie }).to_string();
    let Some(v) = tranca(&texto.encode_utf16().flat_map(u16::to_le_bytes).collect::<Vec<_>>()) else { return false };
    let hex: String = v.iter().map(|b| format!("{b:02x}")).collect();
    let novo = pasta.join("youtube-login.novo");
    std::fs::write(&novo, hex).and_then(|_| std::fs::rename(&novo, pasta.join("youtube-login.bin"))).is_ok()
}

#[cfg(all(test, windows))]
mod testes {
    /// O ajudante abre o cofre pelo PowerShell: o que o Rust grava tem que abrir do mesmo jeito, com acento e tudo.
    #[test]
    fn o_ajudante_abre_o_que_o_rust_gravou() {
        let pasta = std::env::temp_dir().join(format!("sonora-cofre-{}", std::process::id()));
        std::fs::create_dir_all(&pasta).unwrap();
        assert!(super::grava(&pasta, "SAPISID=velho") && super::grava(&pasta, "SAPISID=a/b; X=\"ação\""), "grava por cima");
        let abre = format!("[Console]::OutputEncoding=[Text.Encoding]::UTF8; $s=ConvertTo-SecureString -String (Get-Content -Raw '{}').Trim(); [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s))", pasta.join("youtube-login.bin").display());
        let o = std::process::Command::new("powershell.exe").args(["-NoProfile", "-NonInteractive", "-Command", &abre]).output().unwrap();
        let sobra = std::fs::read_dir(&pasta).unwrap().count();
        let _ = std::fs::remove_dir_all(&pasta);
        let v: serde_json::Value = serde_json::from_slice(&o.stdout).expect("o cofre não abriu");
        assert_eq!(v["cookie"], "SAPISID=a/b; X=\"ação\"");
        assert_eq!(sobra, 1, "sem sobra no disco");
    }
}
