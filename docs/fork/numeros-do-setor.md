# Quem cuida dos números do setor

O atendente responsável por um setor (o Robson, no Comercial) cuida dos números desse setor sem ser administrador.

| Ação | Responsável do setor | Onde o servidor confere |
|---|---|---|
| Conectar, reconectar, ler o QR | sim | `lib/inbox/recorte-do-setor.ts` |
| Desconectar (sai do WhatsApp, fica na lista) | sim, só pareado por QR | `lib/inbox/gestao-do-numero.ts` |
| Remover (arquiva quando há histórico) | sim, só pareado por QR | `lib/inbox/gestao-do-numero.ts` |
| Pausar só nos links | sim | `app/actions/settings/numerosDoRodizio.ts` |
| Número oficial, números de outro setor | não | as duas acima |
| Pausar o canal inteiro, IA, proxy | não | rotas de administrador |

- Remover o último número disponível de um grupo com link ligado devolve 409 `links_sem_numero`; só segue com `?confirmar_links=1`, que a tela manda depois de mostrar o aviso.
- Desconectar é `logout`, não `stop`: sessão parada é religada sozinha pelo reconciliador.
- A pausa do canal inteiro ficou só com o administrador porque a rotação não a enxerga: os links seguiriam mandando clique para um número com as conversas escondidas.
- Prova em tela com um usuário de teste igual ao do Robson:
  - `evidence/robson-numeros/1-conexoes.png`: o que ele vê, com o oficial sem botões
  - `evidence/robson-numeros/3-desconectar.png`: confirmação de desconectar
  - `evidence/robson-numeros/5-excluir-6900.png`: remover com conversa guardada
  - `evidence/robson-numeros/6-ultimo-numero.png`: aviso do último número do grupo
  - `evidence/robson-numeros/7-links.png`: o painel de links depois das mudanças
