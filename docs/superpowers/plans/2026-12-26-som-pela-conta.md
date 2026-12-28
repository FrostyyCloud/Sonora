# Som pela conta: plano

> Execução: na própria sessão, tarefa por tarefa (superpowers:executing-plans). A pessoa pediu rapidez e já aprovou o desenho.

**Goal:** tocar música nova inteira pela conta da pessoa, sem silêncio e com aviso certo quando falhar.
**Architecture:** `motor.rs` roda o yt-dlp e classifica as falhas; `motor_versao.rs` cuida da versão; `adiantar.rs` deixa as duas próximas no PC. `yt.rs` escolhe o caminho; a tela pede `preparar` antes de trocar de música.
**Tech Stack:** Rust (tokio, reqwest, axum), Node 22+ (ajudante), yt-dlp 2026.12.12 (pacote solto).
**Spec:** `docs/superpowers/specs/2026-12-26-som-pela-conta-design.md`

## Global Constraints
- Pausas da conta: 10, 20, 30, 60 min. Fundo: uma busca por vez, 15 s entre elas. Tempo máximo de uma busca: 45 s.
- Atualizar o motor: só `yt-dlp_win.zip` do GitHub oficial, com SHA-256 conferido.
- Login: nunca em linha de comando ou registro.
- Textos da tela em português simples.

## Review Focus
1. Clicar em cinco músicas seguidas: só a última toca, no máximo duas buscas abertas. (Tarefa 4)
2. Fechar o app no meio da busca: nenhum papel de login no disco. (Tarefa 1)
3. Música que não existe no meio da fila: pula sem silêncio longo. (Tarefa 4)
4. Link vence no meio da música: continua do mesmo segundo. (Tarefa 4)
5. Versão nova do yt-dlp quebrada: volta a anterior sozinho. (Tarefa 2)

## Tarefas
### 1. Motor (`src/motor.rs`, `src/helper.rs`, `helper/helper.mjs`, `helper/config.js`)
Produz: `enum Motivo { SemConta, Login, Recusa, NaoExiste, Rede, Programa }`, `struct Falha { motivo, texto }`, `async fn som(id) -> Result<Source, Falha>`, `fn parado() -> Option<Falha>`, `fn limpar(root)`.
- [ ] Testes: `papel_do_login` (formato Netscape, sem `__Host-`), `renovado` (só aceita se o login continua inteiro), `classifica` (mensagens reais do yt-dlp), `le_a_resposta` (JSON vira Source; ao vivo e m3u8 não servem).
- [ ] Código; `cargo test motor` passa.

### 2. Versões (`src/motor_versao.rs`)
Produz: `fn atual() -> Option<Motor>`, `async fn procura(falhou: bool)`, `fn deu_certo()`, `fn deu_errado() -> bool`.
- [ ] Testes: `compara_versoes`, `escolhe_o_mais_novo`, `volta_a_anterior`, `le_a_lista_de_hashes`.
- [ ] Código; `cargo test versao` passa.

### 3. Caminho do som e as próximas (`src/yt.rs`, `src/adiantar.rs`, `src/api.rs`, `src/guardadas.rs`)
Produz: `POST /api/preparar/{id}` → `{pronto, noPc}` ou `{error, motivo}`; `POST /api/adiantar {ids}` → `{estado}`; `GET /api/som?id=` → `{recusando, motivo, texto}`.
- [ ] Ordem: PC → sem conta (só enquanto não recusa) → conta. Volume igual medido com o ffmpeg.

### 4. Tela (`public/app.js`, `public/sala.js`, `public/polish.css`)
- [ ] `load` decide se espera, `poe` troca. Aviso "Buscando…". Falha por motivo. Retoma do mesmo segundo.
- [ ] Sai o modo do site: `site.js`, `janela.rs`, `janela.js`, opção `recusa`.

### 5. Provas e entrega
- [ ] YouTube de mentira: os cinco casos do Review Focus e um por motivo.
- [ ] Conta de verdade: até 20 músicas.
- [ ] Instalador com `yt-dlp\`, 5.10.0 no GitHub, este PC, Downloads.
