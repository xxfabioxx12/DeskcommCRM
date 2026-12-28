-- ---- etiquetas dos contatos mais recentes (migration 9044, fork) ----
-- manifest: **Índice das etiquetas recentes (fork).** contacts (organization_id, updated_at desc) onde há etiqueta.
-- GET /api/v1/contact-tags ordenava todos os contatos com etiqueta para pegar 1000.
-- Instalação grande: crie ANTES, fora de transação, com `concurrently` e o mesmo
-- nome; este comando vira no-op. Se o índice ficar INVALID, apague e recrie:
-- `if not exists` não conserta índice inválido.
create index if not exists idx_contacts_org_tags_recentes
  on public.contacts
  using btree (organization_id, updated_at desc)
  where tags <> '{}';
