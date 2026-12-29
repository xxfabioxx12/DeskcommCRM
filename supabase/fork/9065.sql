-- ---- índice das mensagens recebidas por conversa (migration 9065, fork) ----
-- manifest: **Índice das mensagens recebidas (fork).** messages (conversation_id) onde direction = 'inbound'.
-- A Fila (9053) pergunta "há mensagem recebida?" nas conversas sem data; sem o
-- índice, a política de leitura de messages roda em cada mensagem olhada.
-- Instalação em uso: crie ANTES, fora de transação, com `concurrently` e o mesmo
-- nome; este comando vira no-op. Se o índice ficar INVALID, apague e recrie:
-- `if not exists` não conserta índice inválido.
create index if not exists idx_messages_recebidas_por_conversa
  on public.messages
  using btree (conversation_id)
  where direction = 'inbound';
