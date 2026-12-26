-- manifest: **Fork NODZ: links com rodízio de números (/r/<slug>).** Tabela ad_tracking_link_rodizio presa a ad_tracking_links, fila por lote que pula número fora do ar e funil por link (cliques, conversas, negócios, vendas). Aditiva.
-- ---- links com rodízio de números (migration 9019, fork) ----
-- Substitui o painel de Links do Krysan: um link curto /r/<slug> que reveza
-- entre vários números de WhatsApp da organização. Cada link com rodízio É um
-- `ad_tracking_links` (o link rastreável do núcleo): o clique vira o mesmo
-- `[ref:]` na mensagem, a origem chega ao contato pelo mesmo caminho e as
-- métricas do núcleo continuam valendo. Esta tabela só guarda o que o núcleo
-- não tem: o slug, os números em ordem, o tamanho do lote e onde a fila parou.
-- `avulsos` são telefones que não estão cadastrados no CRM: entram na fila
-- depois dos outros, e a conversa deles não chega aqui.
-- Com `destino_url`, o link não reveza: leva a um endereço fixo (canal do
-- WhatsApp, página de compra) e só conta o clique.
-- Aditiva e idempotente.

create table if not exists public.ad_tracking_link_rodizio (
  link_id uuid primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  slug text not null check (slug ~ '^[a-z0-9][a-z0-9-]{1,59}$'),
  setor text check (setor is null or char_length(btrim(setor)) between 1 and 40),
  numeros uuid[] not null default '{}'::uuid[] check (cardinality(numeros) <= 30),
  avulsos text[] not null default '{}'::text[] check (
    cardinality(avulsos) <= 30 and array_to_string(avulsos, ',') ~ '^([1-9][0-9]{7,14}(,[1-9][0-9]{7,14})*)?$'
  ),
  pular_caidos boolean not null default true,
  lote integer not null default 1 check (lote between 1 and 1000),
  posicao integer not null default 0 check (posicao >= 0),
  no_lote integer not null default 0 check (no_lote >= 0),
  destino_url text check (
    destino_url is null or (destino_url ~ '^https://[^[:space:]]+$' and char_length(destino_url) <= 2000)
  ),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint ad_tracking_link_rodizio_link_fk foreign key (organization_id, link_id)
    references public.ad_tracking_links(organization_id, id) on delete cascade,
  constraint ad_tracking_link_rodizio_tem_destino
    check (destino_url is not null or cardinality(numeros) + cardinality(avulsos) >= 1)
);

-- O endereço público não leva a organização: o slug é único na instalação.
create unique index if not exists ad_tracking_link_rodizio_slug_uk
  on public.ad_tracking_link_rodizio (slug);
create index if not exists ad_tracking_link_rodizio_org_idx
  on public.ad_tracking_link_rodizio (organization_id);

alter table public.ad_tracking_link_rodizio enable row level security;
revoke all on public.ad_tracking_link_rodizio from public, anon, authenticated;
grant select, insert, update, delete on public.ad_tracking_link_rodizio to service_role;

drop trigger if exists trg_ad_tracking_link_rodizio_updated_at on public.ad_tracking_link_rodizio;
create trigger trg_ad_tracking_link_rodizio_updated_at before update on public.ad_tracking_link_rodizio
  for each row execute function public.fn_set_updated_at();

-- Próximo número da fila. Números da própria organização, não arquivados e com
-- telefone, na ordem escolhida no painel, e depois os avulsos. Quem está fora do
-- ar é pulado enquanto houver outro no ar; se todos caírem, a fila usa os
-- parados: perder a atribuição é aceitável, perder o lead não. `p_avancar = false` (robô de pré-visualização) só olha a fila.
-- O FOR UPDATE serializa cliques simultâneos do mesmo link.
create or replace function public.fn_rodizio_proximo_numero(p_link_id uuid, p_avancar boolean)
returns table(numero_id uuid, telefone text)
language plpgsql security definer set search_path = public as $$
declare
  r public.ad_tracking_link_rodizio%rowtype;
  v_ids uuid[];
  v_fones text[];
  v_n integer;
  v_idx integer;
begin
  select * into r from public.ad_tracking_link_rodizio x where x.link_id = p_link_id for update;
  if not found then return; end if;

  -- Um número sem conexão no CRM pode estar funcionando no celular: com
  -- `pular_caidos = false` todos participam, e os avulsos participam sempre.
  with membros as (
    select s.id, s.phone_number as fone, s.status = 'WORKING' as no_ar, u.ord
      from unnest(r.numeros) with ordinality as u(id, ord)
      join public.channel_sessions s on s.id = u.id and s.organization_id = r.organization_id
     where s.archived_at is null and coalesce(s.phone_number, '') <> ''
    union all
    select null::uuid, a.fone, true, cardinality(r.numeros) + a.ord
      from unnest(r.avulsos) with ordinality as a(fone, ord)
  )
  select array_agg(m.id order by m.ord), array_agg(m.fone order by m.ord)
    into v_ids, v_fones
    from membros m
   where m.no_ar or not r.pular_caidos or not exists (select 1 from membros x where x.no_ar);
  if v_fones is null then return; end if;

  v_n := cardinality(v_fones);
  v_idx := r.posicao % v_n;
  if p_avancar then
    if r.no_lote + 1 >= r.lote then
      update public.ad_tracking_link_rodizio x
         set posicao = (v_idx + 1) % v_n, no_lote = 0
       where x.link_id = p_link_id;
    else
      update public.ad_tracking_link_rodizio x
         set posicao = v_idx, no_lote = r.no_lote + 1
       where x.link_id = p_link_id;
    end if;
  end if;

  numero_id := v_ids[v_idx + 1];
  telefone := v_fones[v_idx + 1];
  return next;
end;
$$;
revoke all on function public.fn_rodizio_proximo_numero(uuid, boolean) from public, anon, authenticated;
grant execute on function public.fn_rodizio_proximo_numero(uuid, boolean) to service_role;

-- Funil por link no período: cliques (com repetição), conversas (contatos que
-- mandaram a mensagem com o código), negócios e vendas aprovadas desses
-- contatos depois do primeiro clique e antes do fim do período. Período nulo = tudo o que está retido.
create or replace function public.fn_metricas_links_rodizio(
  p_org uuid, p_inicio timestamptz, p_fim timestamptz
)
returns table(link_id uuid, cliques bigint, conversas bigint, negocios bigint, vendas bigint)
language sql stable security definer set search_path = public as $$
  with links as (
    select x.link_id from public.ad_tracking_link_rodizio x where x.organization_id = p_org
  ), cliques as (
    select c.tracking_link_id, c.contact_id, c.created_at
      from public.meta_ads_click_refs c join links l on l.link_id = c.tracking_link_id
     where c.organization_id = p_org
       and (p_inicio is null or c.created_at >= p_inicio)
       and (p_fim is null or c.created_at < p_fim)
    union all
    select c.tracking_link_id, c.contact_id, c.created_at
      from public.google_ads_click_refs c join links l on l.link_id = c.tracking_link_id
     where c.organization_id = p_org
       and (p_inicio is null or c.created_at >= p_inicio)
       and (p_fim is null or c.created_at < p_fim)
  ), contatos as (
    select tracking_link_id, contact_id, min(created_at) as primeiro
      from cliques where contact_id is not null group by tracking_link_id, contact_id
  )
  select l.link_id,
    (select count(*) from cliques c where c.tracking_link_id = l.link_id),
    (select count(*) from contatos k where k.tracking_link_id = l.link_id),
    (select count(distinct d.id) from contatos k
       join public.crm_leads d on d.contact_id = k.contact_id and d.organization_id = p_org
      where k.tracking_link_id = l.link_id
        and d.created_at >= k.primeiro and (p_fim is null or d.created_at < p_fim)),
    (select count(distinct v.id) from contatos k
       join public.sales_events v on v.contact_id = k.contact_id and v.organization_id = p_org
      where k.tracking_link_id = l.link_id
        and v.evento = 'compra.aprovada' and not v.teste and not v.order_bump
        and v.recebido_em >= k.primeiro
        and (p_fim is null or v.recebido_em < p_fim))
  from links l;
$$;
revoke all on function public.fn_metricas_links_rodizio(uuid, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.fn_metricas_links_rodizio(uuid, timestamptz, timestamptz) to service_role;

notify pgrst, 'reload schema';
