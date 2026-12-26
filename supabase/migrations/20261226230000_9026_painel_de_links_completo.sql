-- manifest: **Fork NODZ: painel de links completo.** Pausa e nome por número (ad_rodizio_numeros), produto no link, número que recebeu cada clique e fn_painel_de_cliques. A fila pula número pausado, sem deixar link sem atendimento. Aditiva.
-- ---- painel de links: números, pausa e cliques por número (migration 9026, fork) ----
-- Completa a 9019 com o que faltava para administrar o rodízio pela tela:
--   - `ad_rodizio_numeros`: o que é do NÚMERO e não de um link (nome do número
--     que está fora do CRM e a pausa, que vale em todos os links). A chave é o
--     telefone, porque o número avulso não tem linha em channel_sessions;
--   - `produto` no link, para somar cliques por produto;
--   - `rodizio_telefone` no clique: qual número recebeu. Clique antigo fica nulo;
--   - `fn_painel_de_cliques`: as somas da tela num jsonb só (o PostgREST corta
--     em 1000 linhas, e link x dia x origem passa disso).
-- Aditiva e idempotente.

create table if not exists public.ad_rodizio_numeros (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  telefone text not null check (telefone ~ '^[1-9][0-9]{7,14}$'),
  apelido text check (apelido is null or char_length(btrim(apelido)) between 1 and 60),
  pausado boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (organization_id, telefone)
);
alter table public.ad_rodizio_numeros enable row level security;
revoke all on public.ad_rodizio_numeros from public, anon, authenticated;
grant select, insert, update, delete on public.ad_rodizio_numeros to service_role;

drop trigger if exists trg_ad_rodizio_numeros_updated_at on public.ad_rodizio_numeros;
create trigger trg_ad_rodizio_numeros_updated_at before update on public.ad_rodizio_numeros
  for each row execute function public.fn_set_updated_at();

alter table public.ad_tracking_link_rodizio add column if not exists produto text;
do $produto$
begin
  if not exists (select 1 from pg_constraint where conname = 'ad_tracking_link_rodizio_produto_check') then
    alter table public.ad_tracking_link_rodizio add constraint ad_tracking_link_rodizio_produto_check
      check (produto is null or char_length(btrim(produto)) between 1 and 60);
  end if;
end
$produto$;

alter table public.meta_ads_click_refs add column if not exists rodizio_telefone text;
alter table public.google_ads_click_refs add column if not exists rodizio_telefone text;

-- Mesma fila da 9019, agora sem os pausados. A ordem de desistência é sempre a
-- favor de quem clicou: número pausado sai; se sobrar só número fora do ar, a
-- fila usa os que não estão pausados; se TODOS estiverem pausados, a pausa é
-- ignorada, porque o link não pode ficar sem ninguém para atender.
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
  with todos as (
    select s.id, s.phone_number as fone, s.status = 'WORKING' as no_ar, u.ord
      from unnest(r.numeros) with ordinality as u(id, ord)
      join public.channel_sessions s on s.id = u.id and s.organization_id = r.organization_id
     where s.archived_at is null and coalesce(s.phone_number, '') <> ''
    union all
    select null::uuid, a.fone, true, cardinality(r.numeros) + a.ord
      from unnest(r.avulsos) with ordinality as a(fone, ord)
  ), marcados as (
    select t.*, exists (
      select 1 from public.ad_rodizio_numeros n
       where n.organization_id = r.organization_id and n.pausado
         and n.telefone = regexp_replace(t.fone, '\D', '', 'g')
    ) as pausado
      from todos t
  ), membros as (
    select m.* from marcados m
     where not m.pausado or not exists (select 1 from marcados x where not x.pausado)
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

-- Cliques do período, só dos links com rodízio, somados de quatro jeitos. O dia
-- (ou a hora) é o de São Paulo. Toda linha leva o link: a tela filtra por setor
-- e produto sem voltar ao banco. Só conta clique; conversa e venda são da
-- fn_metricas_links_rodizio.
create or replace function public.fn_painel_de_cliques(
  p_org uuid, p_inicio timestamptz, p_fim timestamptz, p_por_hora boolean
)
returns jsonb
language sql stable security definer set search_path = public as $$
  with links as (
    select x.link_id from public.ad_tracking_link_rodizio x where x.organization_id = p_org
  ), cliques as (
    select c.tracking_link_id as link_id, c.created_at, c.rodizio_telefone as telefone, c.utm as origem
      from public.meta_ads_click_refs c join links l on l.link_id = c.tracking_link_id
     where c.organization_id = p_org
       and (p_inicio is null or c.created_at >= p_inicio)
       and (p_fim is null or c.created_at < p_fim)
    union all
    select c.tracking_link_id, c.created_at, c.rodizio_telefone, c.query_raw
      from public.google_ads_click_refs c join links l on l.link_id = c.tracking_link_id
     where c.organization_id = p_org
       and (p_inicio is null or c.created_at >= p_inicio)
       and (p_fim is null or c.created_at < p_fim)
  ), tempo as (
    select link_id, to_char(created_at at time zone 'America/Sao_Paulo',
             case when p_por_hora then 'YYYY-MM-DD"T"HH24' else 'YYYY-MM-DD' end) as quando,
           count(*) as cliques
      from cliques group by 1, 2
  ), numero as (
    select link_id, telefone, count(*) as cliques from cliques group by 1, 2
  ), origem as (
    select link_id, nullif(origem->>'utm_source', '') as source, nullif(origem->>'utm_medium', '') as medium,
           nullif(origem->>'utm_campaign', '') as campaign, count(*) as cliques
      from cliques group by 1, 2, 3, 4 order by 5 desc limit 1000
  )
  select jsonb_build_object(
    'tempo', coalesce((select jsonb_agg(to_jsonb(t) order by t.quando) from tempo t), '[]'::jsonb),
    'numero', coalesce((select jsonb_agg(to_jsonb(n)) from numero n), '[]'::jsonb),
    'origem', coalesce((select jsonb_agg(to_jsonb(o)) from origem o), '[]'::jsonb)
  );
$$;
revoke all on function public.fn_painel_de_cliques(uuid, timestamptz, timestamptz, boolean) from public, anon, authenticated;
grant execute on function public.fn_painel_de_cliques(uuid, timestamptz, timestamptz, boolean) to service_role;

-- O menu Links aparece só na empresa que usa o painel (capacidade
-- `links_com_rodizio`). Quem já tem link com rodízio fica com ele ligado.
update public.organizations o
   set settings = coalesce(o.settings, '{}'::jsonb) || '{"links_com_rodizio": true}'::jsonb
 where not (coalesce(o.settings, '{}'::jsonb) ? 'links_com_rodizio')
   and exists (select 1 from public.ad_tracking_link_rodizio r where r.organization_id = o.id);

notify pgrst, 'reload schema';
