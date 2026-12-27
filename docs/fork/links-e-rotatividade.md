# Links e Rotatividade (fork NODZ, migration 9029)

Porta: Atendimento › Links e Rotatividade (`/app/links`), só na empresa com a capacidade `links_com_rodizio`. Endereço público: `/r/<slug>`; com `?teste=1` abre sem contar clique nem gastar a vez.

## Como a fila anda

- A fila é do **grupo** (`ad_rodizio_grupos`), não do link. Quem decide é `fn_rodizio_proximo_numero`, com a linha do grupo travada: dois cliques no mesmo instante nunca pegam a mesma vez, e reiniciar o app não perde a posição.
- Entra na fila quem está com a conexão `WORKING`, não está pausado e não está arquivado. Número externo (`avulso`) entra sempre: o CRM não vê se ele caiu.
- Modo igual: um para cada, na ordem. Modo ponderado: rodízio suave por peso; a parte de quem cai se divide entre os outros na proporção.
- Rotação desligada: tudo no principal; se ele cair, no primeiro disponível.
- `auto_incluir`: conexão nova com o nome do setor ("Comercial · 1509") entra no fim da fila. Número oficial da Meta e número tirado à mão não entram.
- Ninguém disponível: página de contingência, nunca um número caído.

## O que é gravado

`ad_rodizio_acessos` tem uma linha por acesso, com tipo (pessoa, robô, prévia, teste, varredura, excesso), UTMs, ids de anúncio, aparelho e a página de origem sem a busca. O IP não é gravado: `visitante` é um resumo que muda por empresa e por mês. Anonimizar ou excluir o contato limpa o visitante e o vínculo.

Origem só com prova: UTM, id de anúncio ou página de onde veio. Sem prova, "Desconhecida". Parâmetro repetido no endereço: vale o último, que é o da página (o do Super Links vem antes).

Padrão das UTMs nas páginas: `utm_source` o site, `utm_medium` o tipo de página, `utm_campaign` o botão, `utm_content` a página. A análise separa e filtra pelos quatro cortes que importam: origem, campanha, página (9032) e link.

A origem na ficha do contato vem de `lib/leads/origem-por-horario.ts`: contato novo, mensagem igual à do link, mesmo número, até 10 minutos. No clique do Google Ads só as UTMs vão para a ficha; `gclid` fica no clique, porque vira conversão.

Conversa de clique é **estimada** (mesmo número, texto igual ao do link, até 10 minutos), porque a mensagem não leva código. Número externo não tem conversa no CRM.

Zerar contadores grava "contar a partir de" em `ad_rodizio_zeragens`; nenhum clique é apagado, e dá para desfazer.

## Passagem do que já existia

A migration junta em um grupo os links que tinham a mesma fila, com a mesma ordem e a mesma opção de pular caídos, e copia os cliques antigos com o mesmo id. As colunas antigas de `ad_tracking_link_rodizio` ficam como estavam: a imagem anterior continua funcionando sobre o banco novo, então voltar a versão não exige mexer no banco.

## Pico

A rota atende 40 acessos por vez e segura o resto na memória. Sem isso, 1.000 cliques no mesmo instante perdiam 1 em cada 4 no ambiente de teste (27/12/2026); com isso, os 1.000 passaram, 100 para cada um dos 10 números.

## Testes

`tests/unit/links-com-rodizio.test.ts`, `tests/unit/links-vagas.test.ts` e `pnpm test:db tests/invariants/fork-9029-grupos-de-rotacao.test.ts`.

## Quem volta fala com o mesmo número (migration 9030)

- O navegador guarda, em um cookie só de `/r`, o telefone do vendedor que recebeu a pessoa. Nada do cliente é guardado. O prazo é `ad_rodizio_grupos.fixar_dias` (padrão 30; 0 desliga).
- O valor do cookie não é confiado: `fn_rodizio_numero_de_quem_volta` só o aceita se o número está na fila do grupo naquele momento. Número caído, pausado ou tirado: a pessoa vai para o próximo, e a lembrança muda.
- O retorno conta como clique, fica com `ad_rodizio_acessos.retorno = true`, não gasta a vez de ninguém e não entra no alerta de distribuição desequilibrada.
- Outro navegador ou aparelho é outra pessoa para o link: não há como saber sem coletar dado pessoal.
- Para ver a rotação andar, use "Testar rotatividade": abrir o mesmo link várias vezes no mesmo navegador cai sempre no mesmo número.
