// Estado e arquivos JSON do Sonora (mesmo formato do app antigo, em %APPDATA%\Sonora).
use serde_json::{json, Map, Value};
use std::collections::hash_map::RandomState;
use std::hash::{BuildHasher, Hasher};
use std::{fs, path::{Path, PathBuf}, sync::Mutex};

pub fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

pub fn read_json(p: &Path, d: Value) -> Value {
    fs::read_to_string(p)
        .ok()
        .and_then(|s| serde_json::from_str(s.trim_start_matches('\u{feff}')).ok())
        .unwrap_or(d)
}

pub fn write_json(p: &Path, v: &Value, pretty: bool) {
    let s = if pretty { serde_json::to_string_pretty(v) } else { serde_json::to_string(v) };
    if let Ok(s) = s {
        let tmp = p.with_extension("json.tmp");
        if fs::write(&tmp, &s).and_then(|_| fs::rename(&tmp, p)).is_err() {
            let _ = fs::write(p, s);
            let _ = fs::remove_file(&tmp);
        }
    }
}

pub fn rand_hex(n: usize) -> String {
    let mut out = String::new();
    while out.len() < n {
        let h = RandomState::new().build_hasher().finish();
        out.push_str(&format!("{:016x}", h ^ (now_ms() as u64)));
    }
    out.truncate(n);
    out
}

pub fn s(v: &Value, k: &str) -> String {
    v.get(k).and_then(|x| x.as_str()).unwrap_or("").to_string()
}

pub fn clean_name(raw: &str) -> String {
    raw.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(40).collect()
}

pub struct State {
    pub root: PathBuf,
    pub dir: PathBuf,
    pub active: String,
    pub accounts: Mutex<Value>,
    pub cfg: Mutex<Value>,
    pub playlists: Mutex<Vec<Value>>,
    pub history: Mutex<Value>,
    pub profile: Mutex<Option<Value>>,
}

pub fn dir_of(root: &Path, id: &str) -> PathBuf {
    if id == "principal" { root.to_path_buf() } else { root.join("contas").join(id) }
}

fn default_cfg() -> Value {
    let music = dirs::audio_dir().or_else(|| dirs::home_dir().map(|h| h.join("Music"))).unwrap_or_default().join("Sonora");
    json!({
        "downloadDir": music.to_string_lossy(), "format": "original", "embedLyrics": true, "closeToTray": false,
        "gameMode": true, "logDetail": true, "logActions": true, "autoUpdate": true,
        "lastUpdateCheck": 0, "saveLrc": true, "keepSongs": true, "keepLimitGb": 5,
        "lyricsProviders": { "lrclib": true, "netease": true, "youtube": true, "lyricsovh": true },
        "lyricsDelay": 0, "volume": 0.8, "normalize": true, "crossfade": 0
    })
}

impl State {
    pub fn load() -> State {
        let base = std::env::var_os("SONORA_DATA_BASE").map(PathBuf::from).or_else(dirs::config_dir).unwrap_or_else(|| PathBuf::from("."));
        let root = base.join("Sonora");
        let _ = fs::create_dir_all(&root);
        let mut acc = read_json(&root.join("contas.json"), Value::Null);
        if acc.get("accounts").and_then(|a| a.as_array()).map_or(true, |a| a.is_empty()) {
            let old = read_json(&root.join("perfil.json"), Value::Null);
            let name = old.get("name").and_then(|n| n.as_str()).unwrap_or("Principal").to_string();
            let at = old.get("createdAt").and_then(|n| n.as_i64()).unwrap_or_else(now_ms);
            acc = json!({ "active": "principal", "accounts": [{ "id": "principal", "name": name, "createdAt": at }] });
        }
        let mut active = s(&acc, "active");
        let has = acc["accounts"].as_array().unwrap().iter().any(|a| s(a, "id") == active);
        if !has {
            active = s(&acc["accounts"][0], "id");
            acc["active"] = json!(active);
        }
        write_json(&root.join("contas.json"), &acc, true);
        let dir = dir_of(&root, &active);
        let _ = fs::create_dir_all(dir.join("capas"));

        let mut cfg = default_cfg();
        if let (Some(c), Some(raw)) = (cfg.as_object_mut(), read_json(&dir.join("config.json"), json!({})).as_object()) {
            for (k, v) in raw {
                c.insert(k.clone(), v.clone());
            }
        }
        let playlists = read_json(&dir.join("playlists.json"), json!([])).as_array().cloned().unwrap_or_default();
        let history = read_json(&dir.join("historico.json"), json!({ "plays": [], "tracks": {} }));
        let pj = read_json(&dir.join("perfil.json"), Value::Null);
        State {
            root, dir, active,
            accounts: Mutex::new(acc), cfg: Mutex::new(cfg), playlists: Mutex::new(playlists),
            history: Mutex::new(history), profile: Mutex::new(if pj.is_null() { None } else { Some(pj) }),
        }
    }

    pub fn save_accounts(&self) {
        write_json(&self.root.join("contas.json"), &self.accounts.lock().unwrap(), true);
    }
    pub fn save_playlists(&self) {
        write_json(&self.dir.join("playlists.json"), &Value::Array(self.playlists.lock().unwrap().clone()), false);
    }
    pub fn save_history(&self) {
        write_json(&self.dir.join("historico.json"), &self.history.lock().unwrap(), false);
    }
    pub fn save_profile(&self) {
        if let Some(p) = self.profile.lock().unwrap().as_ref() {
            write_json(&self.dir.join("perfil.json"), p, true);
        }
    }
    /// Config sem o cookie (que continua protegido no disco).
    pub fn save_cfg(&self, patch: &Map<String, Value>) -> Value {
        let mut cfg = self.cfg.lock().unwrap();
        let obj = cfg.as_object_mut().unwrap();
        for (k, v) in patch {
            obj.insert(k.clone(), v.clone());
        }
        let mut disk = read_json(&self.dir.join("config.json"), json!({}));
        if let Some(d) = disk.as_object_mut() {
            for (k, v) in obj.iter() {
                if k != "cookie" && k != "hasCookie" {
                    d.insert(k.clone(), v.clone());
                }
            }
        }
        write_json(&self.dir.join("config.json"), &disk, true);
        let mut pubc = cfg.clone();
        pubc.as_object_mut().unwrap().insert("hasCookie".into(), json!(disk.get("cookieProtected").is_some()));
        pubc
    }
    pub fn public_cfg(&self) -> Value {
        let mut c = self.cfg.lock().unwrap().clone();
        let has = read_json(&self.dir.join("config.json"), json!({})).get("cookieProtected").is_some();
        let o = c.as_object_mut().unwrap();
        o.remove("cookie");
        o.remove("cookieProtected");
        o.insert("hasCookie".into(), json!(has));
        c
    }
}
