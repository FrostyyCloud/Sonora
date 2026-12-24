// Pede ao roteador da casa para deixar um amigo de fora chegar neste PC (UPnP).
// Só roda quando a pessoa marca "Amigo em outra casa", e a porta fecha junto com a sala.
use regex::Regex;
use std::{
    net::{IpAddr, Ipv4Addr, SocketAddrV4},
    time::Duration,
};

/// O roteador fecha sozinho depois desse tempo, mesmo que o PC desligue no meio.
const PRAZO: u32 = 7200;
pub const RENOVAR: Duration = Duration::from_secs(PRAZO as u64 / 2);

#[derive(Clone)]
pub struct Porta { pub fora: SocketAddrV4, dentro: SocketAddrV4, controle: String, servico: String }

fn cliente() -> reqwest::Client {
    reqwest::Client::builder().no_proxy().redirect(reqwest::redirect::Policy::none()).timeout(Duration::from_secs(4)).build().expect("cliente do roteador")
}
fn tag(x: &str, nome: &str) -> Option<String> {
    Regex::new(&format!(r"(?s)<(?:\w+:)?{nome}(?:\s[^>]*)?>\s*(.*?)\s*</")).ok()?.captures(x).map(|c| c[1].to_string())
}
/// (serviço, caminho de controle) da conexão com a internet, na descrição do roteador.
fn achar_servico(xml: &str) -> Option<(String, String)> {
    let re = Regex::new(r"(?s)<service>(.*?)</service>").ok()?;
    let r = re.captures_iter(xml).filter_map(|c| {
        let tipo = tag(&c[1], "serviceType")?;
        (tipo.contains(":WANIPConnection:") || tipo.contains(":WANPPPConnection:")).then(|| Some((tipo, tag(&c[1], "controlURL")?)))?
    }).next();
    r
}
/// Endereço que a internet não alcança: a operadora divide um só entre várias casas.
fn dividido(ip: Ipv4Addr) -> bool {
    let o = ip.octets();
    ip.is_private() || ip.is_loopback() || ip.is_unspecified() || ip.is_link_local() || (o[0] == 100 && (64..128).contains(&o[1]))
}
async fn mandar(controle: &str, servico: &str, acao: &str, args: &str) -> Result<String, String> {
    let corpo = format!("<?xml version=\"1.0\"?><s:Envelope xmlns:s=\"http://schemas.xmlsoap.org/soap/envelope/\" s:encodingStyle=\"http://schemas.xmlsoap.org/soap/encoding/\"><s:Body><u:{acao} xmlns:u=\"{servico}\">{args}</u:{acao}></s:Body></s:Envelope>");
    let r = cliente().post(controle).header("Content-Type", "text/xml; charset=\"utf-8\"").header("SOAPAction", format!("\"{servico}#{acao}\"")).body(corpo).send().await.map_err(|_| "mudo".to_string())?;
    let certo = r.status().is_success();
    let t = r.text().await.unwrap_or_default();
    if certo { Ok(t) } else { Err(tag(&t, "errorCode").unwrap_or_else(|| "?".into())) }
}
/// Procura o roteador na rede. Devolve (controle, serviço, endereço dele).
async fn procurar() -> Option<(String, String, Ipv4Addr)> {
    let u = tokio::net::UdpSocket::bind("0.0.0.0:0").await.ok()?;
    for _ in 0..2 {
        for st in ["urn:schemas-upnp-org:device:InternetGatewayDevice:1", "urn:schemas-upnp-org:device:InternetGatewayDevice:2"] {
            let _ = u.send_to(format!("M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: \"ssdp:discover\"\r\nMX: 2\r\nST: {st}\r\n\r\n").as_bytes(), "239.255.255.250:1900").await;
        }
    }
    let fim = tokio::time::Instant::now() + Duration::from_secs(3);
    let mut b = [0u8; 2048];
    let mut vistos = vec![];
    while let Ok(Ok((n, de))) = tokio::time::timeout_at(fim, u.recv_from(&mut b)).await {
        let IpAddr::V4(ip) = de.ip() else { continue };
        let t = String::from_utf8_lossy(&b[..n]).to_string();
        let Some(onde) = t.lines().find_map(|l| l.split_once(':').filter(|(k, _)| k.trim().eq_ignore_ascii_case("location")).map(|(_, v)| v.trim().to_string())) else { continue };
        if vistos.contains(&onde) { continue; }
        vistos.push(onde.clone());
        // só vale o próprio aparelho que respondeu, dentro da rede da casa
        let Ok(url) = reqwest::Url::parse(&onde) else { continue };
        if !ip.is_private() || url.host_str() != Some(ip.to_string().as_str()) { continue; }
        let Ok(r) = cliente().get(url.clone()).send().await else { continue };
        let Some((servico, caminho)) = r.text().await.ok().and_then(|x| achar_servico(&x)) else { continue };
        let Ok(controle) = url.join(&caminho) else { continue };
        if controle.host_str() == url.host_str() { return Some((controle.to_string(), servico, ip)); }
    }
    None
}

pub async fn abrir(porta: u16) -> Result<Porta, String> {
    let outro = "Use um programa de rede privada, como Tailscale ou Radmin VPN, nos dois PCs e crie a sala de novo.";
    let (controle, servico, roteador) = procurar().await.ok_or_else(|| format!("Seu roteador não deixa o Sonora abrir a porta sozinho. {outro}"))?;
    let x = mandar(&controle, &servico, "GetExternalIPAddress", "").await.map_err(|_| format!("Seu roteador não respondeu. {outro}"))?;
    let fora: Ipv4Addr = tag(&x, "NewExternalIPAddress").and_then(|i| i.parse().ok()).ok_or_else(|| format!("Seu roteador está sem endereço de internet. {outro}"))?;
    if dividido(fora) { return Err(format!("Sua operadora divide o mesmo endereço de internet entre várias casas, e ninguém de fora chega neste PC direto. {outro}")); }
    let meu = std::net::UdpSocket::bind("0.0.0.0:0").and_then(|u| { u.connect((roteador, 9))?; u.local_addr() }).ok();
    let Some(IpAddr::V4(meu)) = meu.map(|a| a.ip()) else { return Err("Este PC está sem rede.".into()) };
    let mut p = Porta { fora: SocketAddrV4::new(fora, porta), dentro: SocketAddrV4::new(meu, porta), controle, servico };
    for mais in [0, 10, 20] {
        p.fora.set_port(porta + mais);
        match p.pedir().await { Ok(_) => return Ok(p), Err(e) if e == "718" => continue, Err(_) => break } // 718: porta já usada por outro PC
    }
    Err(format!("Seu roteador recusou abrir a porta. {outro}"))
}
impl Porta {
    pub async fn pedir(&self) -> Result<String, String> {
        mandar(&self.controle, &self.servico, "AddPortMapping", &format!(
            "<NewRemoteHost></NewRemoteHost><NewExternalPort>{}</NewExternalPort><NewProtocol>TCP</NewProtocol><NewInternalPort>{}</NewInternalPort><NewInternalClient>{}</NewInternalClient><NewEnabled>1</NewEnabled><NewPortMappingDescription>Sonora</NewPortMappingDescription><NewLeaseDuration>{PRAZO}</NewLeaseDuration>",
            self.fora.port(), self.dentro.port(), self.dentro.ip())).await
    }
    pub async fn fechar(&self) {
        let _ = mandar(&self.controle, &self.servico, "DeletePortMapping", &format!("<NewRemoteHost></NewRemoteHost><NewExternalPort>{}</NewExternalPort><NewProtocol>TCP</NewProtocol>", self.fora.port())).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn acha_a_conexao_na_descricao() {
        let x = "<root><service><serviceType>urn:x:service:Layer3Forwarding:1</serviceType><controlURL>/a</controlURL></service><service>\n<serviceType>urn:schemas-upnp-org:service:WANIPConnection:1</serviceType><serviceId>i</serviceId><controlURL> /ctl/IPConn </controlURL></service></root>";
        assert_eq!(achar_servico(x).unwrap(), ("urn:schemas-upnp-org:service:WANIPConnection:1".into(), "/ctl/IPConn".into()));
        assert!(achar_servico("<html>").is_none());
        assert_eq!(tag("<u:R xmlns:u=\"x\"><NewExternalIPAddress>200.1.2.3</NewExternalIPAddress>", "NewExternalIPAddress").unwrap(), "200.1.2.3");
        assert_eq!(tag("<e:errorCode xmlns:e=\"y\">718</e:errorCode>", "errorCode").unwrap(), "718");
    }
    #[test]
    fn endereco_dividido() {
        for ip in ["100.64.1.1", "10.0.0.1", "192.168.0.1", "0.0.0.0"] { assert!(dividido(ip.parse().unwrap()), "{ip}"); }
        for ip in ["200.1.2.3", "100.128.0.1", "8.8.8.8"] { assert!(!dividido(ip.parse().unwrap()), "{ip}"); }
    }
}
