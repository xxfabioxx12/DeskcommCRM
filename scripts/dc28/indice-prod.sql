-- DC-20261228-01 · índice 9065 em PRODUÇÃO, antes da 9053 e do app.
-- psql -v ON_ERROR_STOP=1 -f este_arquivo, como supabase_admin. SEM -1: concurrently
-- não roda em transação. Não trava gravação de mensagens. Pode rodar de novo.
set statement_timeout = 0;
set lock_timeout = '10s';
-- sobra inválida de tentativa anterior: `if not exists` passaria por cima dela
select 'drop index concurrently public.idx_messages_recebidas_por_conversa'
  from pg_index where indexrelid = to_regclass('public.idx_messages_recebidas_por_conversa') and not indisvalid \gexec
create index concurrently if not exists idx_messages_recebidas_por_conversa
  on public.messages using btree (conversation_id) where direction = 'inbound';
-- conferência: tem de vir 1 linha com t
select indisvalid from pg_index where indexrelid = to_regclass('public.idx_messages_recebidas_por_conversa');
