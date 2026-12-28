# Som pela conta da pessoa (Sonora 5.10)

Aprovado em 26/12/2026 ("Pode montar"), depois da pesquisa e do teste com 12 músicas (12 inteiras, 0 cortadas, 0 recusadas).

## Para quê
Player grátis, sem anúncio e sem vídeo do YouTube na tela. Toda música toca inteira, na melhor qualidade que a conta permite, sem silêncio entre uma e outra. O YouTube passou a pedir login para mandar o som; então o som vem pelo login da própria pessoa.

## Caminhos pensados
1. **Conta da pessoa com o yt-dlp (escolhido).** Entrega a música inteira e outras pessoas consertam rápido quando o YouTube muda. Custa alguns segundos na música nova e tem risco para a conta.
2. **Só o que está no PC.** Nunca falha, mas não toca música nova.
3. **Serviço pago oficial.** O mais firme, mas a pessoa quer grátis.

## Como fica para a pessoa
1. Música que já está no PC toca do PC, na hora.
2. Música nova vem pela conta, com o yt-dlp rodando escondido.
3. As duas próximas da fila já ficam baixadas.
4. Clicou numa nova: a atual segue tocando até a nova ficar pronta. Um aviso pequeno mostra qual está sendo buscada.
5. Falhou: tenta de novo do mesmo ponto. Não deu: avisa o motivo de verdade e a fila segue com as do PC.
6. O yt-dlp se atualiza sozinho. Se a versão nova for pior, volta a anterior.

## Regras
- Nada de driblar checagem de robô, declarar anúncio visto ou trocar de identidade. Se o YouTube recusar a conta, para e espera (10, 20, 30, 60 min).
- A espera que o YouTube pede antes de liberar o arquivo é respeitada.
- O login nunca vai para linha de comando nem para registro. O papel que o yt-dlp lê some logo depois de usado, ao abrir e ao fechar.
- No fundo, uma busca por vez, com 15 s entre elas. A música que a pessoa quer agora passa na frente.
- Motor que funciona não é trocado: só atualiza quando falha ou quando está velho (30 dias). Sempre confere o SHA-256.
- Lógica em Rust. A tela só mostra.
- O modo do site do YouTube sai de vez.

## Fora daqui (só se a pessoa pedir)
Pasta com MP3/FLAC da pessoa, link para comprar música, outras versões da mesma música.

## O que não dá para prometer
Zero erro para sempre. O YouTube pode mudar e a conta pode ser limitada. Quando acontecer, o Sonora diz o que houve e continua com as do PC.
