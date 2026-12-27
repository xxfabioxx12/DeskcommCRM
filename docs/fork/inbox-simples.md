# Inbox simples, por organização

Destino: núcleo do fork, apresentação opcional. Sem ativação, o Inbox é o oficial.

Entrada: Configurações › Empresa › Inbox simples grava `settings.inbox_simples` (compare-and-swap, auditoria e evento `org.updated`). `InboxPage` lê a opção na organização ativa e passa `inboxSimples` ao `InboxLayout`. Ausência, valor inválido ou falha de leitura mantêm o Inbox oficial.

Tela: `FiltrosSimples` troca as abas por dois seletores (Todos, Meus chats, Não atribuídos, IA atendendo; Ambos, Não respondidos, Atrasados, Respondidos, Fechados). Número, etiqueta, atendente, fila, grupos, arquivadas e pessoal ficam em Filtros. A lista é uma só, por última mensagem, em Hoje, Ontem e Dias anteriores.

Régua: `lib/inbox/inbox-simples.ts`. Sem resposta = a mensagem do cliente que espera é posterior à última saída (`awaiting_since > last_outbound_at`, ou nenhuma saída). Atrasada = espera desde antes de hoje. Resposta da IA conta como resposta. A resposta de ausência do WhatsApp Business não conta (`ehRespostaDeAusencia`, pelo texto, porque o WhatsApp não a marca): a conversa segue sem resposta até alguém escrever. A conversa não guarda quem respondeu, por isso a linha diz só "Respondida".

Rota: `GET /api/v1/conversations` ganhou `resposta` e `esperando_antes_de`. O PostgREST não compara duas colunas, então a rota lê em lotes de 200 (até 2.000 por pedido) e o cursor segue da última linha lida. Sem migration.

A contagem da seção só aparece com a seção inteira carregada.

Voltar atrás: desmarcar a opção na mesma tela.
