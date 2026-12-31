# Inbox simples, por organização

Destino: núcleo do fork, apresentação opcional. Sem ativação, o Inbox é o oficial.

Entrada: Configurações › Empresa › Inbox simples grava `settings.inbox_simples` (compare-and-swap, auditoria e evento `org.updated`). `InboxPage` lê a opção na organização ativa e passa `inboxSimples` ao `InboxLayout`. Ausência, valor inválido ou falha de leitura mantêm o Inbox oficial.

Tela: `FiltrosSimples` troca as abas por dois seletores (Todos, Meus chats, Não atribuídos, IA atendendo; Ambos, Não respondidos, Atrasados, Respondidos, Fechados). Número, etiqueta, atendente, fila, grupos, arquivadas e pessoal ficam em Filtros. A lista é uma só, por última mensagem, em Hoje, Ontem e Dias anteriores.

Linha: etiquetas, não lidas e "Exemplo para a IA" ficam fora. Com mais de um número visível para a pessoa, a linha mostra o número por onde o cliente entrou e, em conversa com atendente humano, o nome dele (menos em Meus chats). Com um número só, não mostra nenhum dos dois. Atendente restrito a um número do setor conta como um número só.

Régua: `lib/inbox/inbox-simples.ts`. Sem resposta = a mensagem do cliente que espera é posterior à última saída (`awaiting_since > last_outbound_at`, ou nenhuma saída). Atrasada = espera desde antes de hoje. Resposta da IA conta como resposta. A conversa não guarda quem respondeu, por isso a linha diz só "Respondida".

Rota: `GET /api/v1/conversations` ganhou `resposta` e `esperando_antes_de`. O PostgREST não compara duas colunas, então a rota lê em lotes de 200 (até 2.000 por pedido) e o cursor segue da última linha lida. Sem migration.

A contagem da seção só aparece com a seção inteira carregada.

Voltar atrás: desmarcar a opção na mesma tela.
