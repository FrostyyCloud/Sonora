# Sonora 5.5: desenho

Situação: aprovado em 22/12/2026 (estilos: Maré, Palavra viva, Palco, Marca-texto e Vinil; mais inspiração do BitChord). (A versão 6 fica para a Comunidade, como as novidades da 4.16 já prometiam.)

## Por quê
Deixar o Sonora com o jeito de usar do Spotify sem perder a cara dele, dar muito mais controle do visual ao usuário e fazer a letra acender palavra por palavra no tempo certo.

## O que o usuário decidiu
- Do Spotify: o visual/jeito de usar e as playlists dele. Ele não tem Premium e deixou a escolha comigo.
- Sincronia: o PC ouve a música e marca as palavras. Aceitou baixar um modelo de 150 a 500 MB.
- Código em `Documentos\Sonora`, com git local.
- Letra por palavra, não por letra. Música de teste: "Te Amar Demais", Sodré. Só 5 estilos, com jeitos de aparecer completamente diferentes.
- Interface mais perto do estilo anterior do Sonora do que do Spotify, e bem mais bonita.
- Aba de novidades. Liberdade para acrescentar o que fizer sentido.

## Caminhos avaliados
**Letra**
1. Só fontes com tempo por palavra: leve, mas deixa músicas de fora (17 de 24 brasileiras famosas tinham).
2. Só ouvir no PC: serve para tudo, mas gasta processador em toda música.
3. **Escolhido:** fontes primeiro, PC ouve quando falta ou quando a fonte não bate com o áudio, chute por sílaba só enquanto isso.

**Spotify**
1. Ligar a conta pela API: exige Premium do dono do app. Descartado.
2. **Escolhido:** link público (lê a página de incorporação, sem login), com botão de atualizar, mais a importação por arquivo que já existe. Risco: não é acesso oficial e pode parar se a página mudar.

**Interface**
1. Refazer do zero em outro framework: risco alto e nada que o usuário veja a mais. Descartado.
2. **Escolhido:** manter app.js/modules.js, trocar a casca (grade de três colunas) e o CSS, com as opções novas em módulos separados.

## O que será feito
### 1. Letra
- Dados: linha com `words[{t, end, w}]`. O servidor entrega as palavras e de onde veio o tempo: `real`, `ouvido` ou `estimado`. A tela mostra isso.
- Fontes, em ordem: letra do usuário, ajuste salvo, lrc.red (pelo ISRC, achado na Deezer), LRCLIB `lyricsfile`, linhas de LRCLIB/NetEase, texto simples. Candidatos precisam bater título, artista e duração (±2 s) e ganham nota; remix e ao vivo não entram por engano. Palavra sem fim termina no começo da próxima ou no fim da linha.
- Ouvir no PC: alinhar a letra conhecida ao áudio (wav2vec2 português, Apache-2.0, 241 MB, em ONNX, de huggingface.co). Baixa uma vez, só com clique do usuário, com tamanho à vista. Resultado salvo por música. Vale para baixadas e para a música tocando.
- Primeiro passo é medir com a música de teste: tempo de processamento e erro contra as fontes. Se o alinhador for ruim ou lento, ele não entra calado: informo e fica fonte + correção de atraso.
- Relógio suave entre leituras de `currentTime`, desconto do atraso da saída de som, palavra acende 60 ms antes (ajustável). Ajuste fino por música: teclas e "bater o tempo".
- Cinco estilos, cada um com um movimento próprio (modelo: exemplo-sonora-5-5.html): Maré (padrão, sobe em coluna), Palavra viva (uma linha, palavras nascem), Palco (uma palavra gigante), Marca-texto (caneta atrás da palavra), Vinil (gira no disco). A palavra acende inteira em todos. Cores vêm da capa. Com tempo só estimado, a barra da letra avisa.
- Fluidez: alvo de 60 quadros por segundo no app. No exemplo, dentro do painel de prévia, deu de 28 a 46; medir no app e aliviar desfoque e camadas até chegar. Modo leve e 'reduzir movimento' trocam por aparição simples.
- Ajustes: fonte, tamanho, peso, alinhamento, espaço, cor cantada/não cantada ou da capa, brilho, desfoque, movimento, posição, fundo. Prévia ao vivo.
- Lugares: painel direito, centro ou tela cheia. A escolha fica entre músicas e os controles não somem.

### 2. Interface
- Manter a cara atual: menu e biblioteca em dois painéis de vidro na esquerda, papel de parede, cartões grandes, vermelho, player embaixo. Do Spotify entram só os jeitos de usar: biblioteca com pastas e filtros, larguras arrastáveis e painel 'tocando agora' opcional, desligado de início.
- Do Sonora ficam: logo, vermelho, vidro, papel de parede, temas, fonte Inter (que tinha ficado de fora do app em Rust; volta embutida).
- Não usar nome, logo, verde, fontes ou ícones do Spotify.
- Página de playlist: capa grande, cor da capa no topo, tabela com colunas ordenáveis, busca na playlist, seleção múltipla, linhas de 56 ou 32 px.

### 3. Personalização
Página própria com prévia ao vivo, busca, voltar ao padrão por seção e desfazer.
- Esconder ou mostrar cada parte (barra lateral, barra do player, início, topo).
- Ordem das seções do início; lado da biblioteca.
- Player: preso, flutuante ou compacto; altura; botões visíveis. Barra de tempo: linha, grossa, onda, forma de onda.
- Cantos, espaçamento, fontes, cor da capa com correção de contraste, fundos.
- Temas do usuário: salvar, exportar, importar. Tema próprio por playlist.
- CSS próprio, em "Avançado", com tecla de emergência para desligar.
- Todas as opções atuais continuam valendo e são migradas.

### 4. Playlists, músicas e offline
- Pastas, fixar, ordem arrastando, capa e descrição próprias, achar repetidas.
- Importar do Spotify por link, em segundo plano, com lista do que não foi achado e troca manual.
- "Manter baixada": música nova na playlist baixa sozinha. Tela de armazenamento: espaço usado, limite, apagar por playlist (com confirmação).
- Offline: filtro "só baixadas", letra e tempos por palavra guardados junto, fila que pula o que não toca.
- Transição suave entre músicas e volume igualado.

### 5. Novidades
Aba com destaques da versão e botão "Experimentar", e o histórico abaixo (Novo, Melhorado, Consertado). Abre uma vez depois de atualizar.

## Fora desta versão
Versão de celular (pausada), Comunidade, login no Spotify, tocar pelo Spotify.

## O que seria fracasso
Letra bonita e fora do tempo; app mais lento para abrir; perder favoritas, playlists, downloads ou ajustes; opções que deixam texto ilegível.

## Ordem de entrega
1. Código a salvo, compilando, com git. 2. Letra. 3. Interface. 4. Personalização. 5. Playlists, Spotify e offline. 6. Novidades, instalador e conferência no app instalado. Cópia dos dados do usuário antes de instalar.

## Conferência
- Testes de unidade: leitura dos formatos, nota dos candidatos, tempos por palavra, leitura da página do Spotify, regra de migração.
- "Te Amar Demais": diferença mediana entre o tempo das palavras e o áudio, medida no arquivo que o app toca; nenhuma linha acesa durante trecho sem voz.
- Offline com rede cortada; fluidez com o perfil do navegador; contraste em cada tema.

## Decisões minhas
Nome 5.5, estilo padrão Maré, ordem das fontes, 60 ms de antecipação, larguras e alturas.
