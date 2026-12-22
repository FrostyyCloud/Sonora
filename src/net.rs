// Um cliente de rede só, para o app todo: reaproveita as conexões em vez de abrir uma nova a cada pedido.
use std::{sync::OnceLock, time::Duration};

pub fn http() -> &'static reqwest::Client {
    static C: OnceLock<reqwest::Client> = OnceLock::new();
    C.get_or_init(|| reqwest::Client::builder().connect_timeout(Duration::from_secs(10)).pool_idle_timeout(Duration::from_secs(60)).build().expect("cliente de rede"))
}
