-- manifest: devolve à sessão a leitura das colunas do fork em channel_sessions depois da 9790 do oficial
-- ---- leitura das colunas do fork em channel_sessions (migration 9015, fork) ----
-- O oficial 9790 trocou a permissão de leitura da tabela por uma lista de colunas. Quem
-- atualiza já tem as colunas do fork (9005) quando a 9790 roda, e elas entram na lista. Numa
-- instalação nova os blocos do fork vêm depois da 9790, e sem isto ficariam sem leitura.
grant select (
  meta_messaging_account_id,
  responde_sozinho
) on public.channel_sessions to authenticated;
