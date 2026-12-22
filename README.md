# Sonora

Player de YouTube Music para Windows, feito em Rust e Tauri. Interface em português.

**[Baixar a última versão](../../releases/latest)** (`SonoraSetup.exe`). O app se atualiza sozinho: baixa a versão nova por trás e instala quando você fecha ou abre.

O instalador ainda não tem assinatura digital, então o Windows pode mostrar um aviso na primeira vez.

## O que ele faz

- Letra sincronizada, palavra por palavra quando a fonte traz o tempo, em 3 estilos e 5 fontes
- Busca de playlists do YouTube Music, da comunidade, do YouTube e do Spotify
- Login do YouTube Music por janela; perfil público do Spotify por link, sem Premium
- Músicas baixadas, pastas, playlists próprias e importação de listas do Spotify
- Temas, cores, equalizador, crossfade e tela cheia

O som vem sempre do YouTube Music. Músicas de listas do Spotify são achadas lá pelo nome e pelo artista.

## Seus dados

Playlists, histórico e login ficam em `%APPDATA%\Sonora`, no seu PC. O login é cifrado pelo Windows.

## Montar do código

Precisa de [Rust](https://rustup.rs), [Node.js](https://nodejs.org) e de um `ffmpeg.exe` na pasta do projeto.

```powershell
cd helper; npm install; cd ..
cargo test
cargo build --release
powershell -ExecutionPolicy Bypass -File installer\build.ps1
```

Para lançar uma versão: mude `version` no `Cargo.toml`, escreva `installer\novidades.txt`, faça o commit e rode `installer\publicar.ps1`.

## Licença e créditos

[GPL-3.0](LICENSE). O visual é inspirado no [BitChord](https://github.com/kushagrasinghx/BitChord). O Sonora usa [rustypipe](https://codeberg.org/ThetaDev/rustypipe) (GPL-3.0), [YouTube.js](https://github.com/LuanRT/YouTube.js) (MIT), [Tauri](https://tauri.app), [Node.js](https://nodejs.org) e [FFmpeg](https://www.gyan.dev/ffmpeg/builds/) (GPL-3.0). A lista de artistas vem do [Wikidata](https://www.wikidata.org) (CC0).

As imagens em `public/credits` são de quem aparece nos créditos e não entram na licença.

Projeto não oficial, sem ligação com Google, YouTube ou Spotify.
