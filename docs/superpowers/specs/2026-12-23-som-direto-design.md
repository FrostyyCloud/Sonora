# Som direto, sem anúncio

Estado: esperando aprovação. A escolha do caminho ("som direto") já foi feita pela pessoa.

## Por quê
O miniplayer "Tocando pelo YouTube" ficou ruim e tem anúncio. A pessoa quer o Sonora como na 4.5: clicou, tocou, sem player do YouTube na tela.

## Caminhos vistos
1. **Som direto e guardar no PC (escolhido).** Sem anúncio. Música nova pode não tocar enquanto o YouTube recusar.
2. Som direto com a janela do YouTube Music opcional. Toca mais, mas tem anúncio sem Premium.
3. Como o BitChord: conta primeiro, mais código que imita navegador, JioSaavn e addons. Descartado: passa por cima do teste de robô e pega som de outro serviço por fora.

## O que muda para a pessoa
- Miniplayer e janela do YouTube saem de vez.
- Ordem do som: arquivo baixado, arquivo guardado, 256 kbps da conta (só com Premium), caminhos sem conta.
- Música que chegou inteira fica guardada no PC e toca sem internet. Limite de 5 GB; a mais antiga sai primeiro. Ajustes mostra o tamanho, muda o limite, desliga e limpa.
- Se o YouTube recusar: um aviso curto e pula para a próxima da fila que está no PC. Se não houver, para e explica.
- Na lista, o que está guardado ganha uma marca discreta, diferente da marca de baixada.

## Regras
- Dois avisos de robô seguidos encerram as tentativas. Nova tentativa depois de 10, 20, 40 e 60 minutos.
- Nessa pausa, pré-carga, sincronia de letra e downloads não insistem.
- Pedaço de música nunca é guardado: só entra arquivo com o tamanho inteiro.
- Login vencido mostra "Entrar de novo".
- Lógica nova em Rust.

## Fora
Pular ou bloquear anúncio, código que imita navegador, troca de endereço de internet, serviços de terceiros, celular.

## O que a pesquisa mostrou (23/12)
- O código da versão antiga (5.0, mesmo som da 4.5), rodado hoje, falha igual: 2 de 3 músicas recusadas e 1 cortada no meio. Quem mudou foi o YouTube.
- O BitChord usa os mesmos caminhos sem conta. O extra dele é a conta primeiro, mais o código que imita navegador.
- O próprio BitChord anota que conta grátis pode ser cortada depois do primeiro megabyte.
- O guia do yt-dlp fala em cerca de 1000 pedidos por hora sem conta e 4000 com conta (números de 2025). O Sonora faz perto de 30 pedidos por música recusada.
- O guia avisa que usar a conta fora do site oficial pode levar a bloqueio dela. Premium dispensa o código de navegador.

## Pedir menos
- Um pedido por música, no caminho que funcionou por último. Só troca de caminho se falhar.
- Sem pré-carga em massa. Só a próxima da fila, e só quando a atual já toca.
- Downloads um por vez, com pausa de 5 a 10 s.

## Primeiro passo: medir
Com o login refeito e a pessoa de acordo com o risco, comparar três caminhos da conta: site do YouTube Music, TV e transmissão em partes (HLS). Conferir começo, 30%, 60% e 95% do arquivo.
- **Um deles vem inteiro:** vira o primeiro caminho.
- **Todos cortam:** a conta não entra no som. Valem os caminhos sem conta, com menos pedidos, e o que está guardado. A pessoa fica sabendo antes de publicar.

## Resultado da medida (23/12, com a conta conectada)
- Site do YouTube Music e WEB_CREATOR: cortam entre 30% e 60%.
- TV, WEB e MWEB: não entregam link de som.
- HLS: 1 de 10 músicas veio inteira, e era de um canal comum. As 9 da categoria Música deram 403.
- Conclusão: sem Premium, a conta não serve de caminho para música.

## Pronto quando
- Nenhum player do YouTube aparece, em nenhum caso.
- Música recusada com outra guardada na fila: pula em até 3 s.
- Música tocada inteira toca de novo com a internet desligada.
- Testes de Rust passam, e os arquivos da pessoa ficam iguais depois da atualização.

## Decisão final (23/12)

A pessoa escolheu "Só som direto": nenhum player do YouTube, nem embutido nem em janela. A conta comum não entra como caminho de som, porque cortou todas as músicas medidas.
