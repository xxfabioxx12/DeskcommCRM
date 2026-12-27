-- manifest: **Fork NODZ: grupos de rotação dos links de WhatsApp.** Fila por grupo (igual ou ponderada) com entrada automática de número novo, página de contingência, registro de todo acesso (gente, robô, prévia, teste) e zeragem que não apaga nada. Aditiva.
-- ---- grupos de rotação, registro de acessos e zeragem (migration 9029, fork) ----
-- Um link público por grupo (Comercial, Suporte...), quantos números houver:
--   - `ad_rodizio_grupos` + `ad_rodizio_membros`: a fila deixa de ser de cada
--     link e passa a ser do grupo. Cliques em links diferentes do mesmo grupo
--     andam na MESMA fila. Link sem grupo continua com a fila própria (9019/9026);
--   - `ad_rodizio_acessos`: uma linha por abertura do link, inclusive robô, prévia
--     e teste, que as tabelas *_click_refs não guardam (lá só entra gente, porque
--     delas sai a origem do contato). Acesso de gente usa o MESMO id do click_ref;
--   - `ad_rodizio_zeragens`: zerar é escolher de quando contar. Nada é apagado.
-- Não muda quem recebe clique hoje: cada grupo nasce com os números, a ordem e a
-- opção de pular caído que os links já tinham. Aditiva e idempotente.

create table if not exists public.ad_rodizio_grupos (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  nome text not null check (char_length(btrim(nome)) between 1 and 60),
  setor text check (setor is null or char_length(btrim(setor)) between 1 and 40),
  ativo boolean not null default true,
  modo text not null default 'igual' check (modo in ('igual', 'ponderado')),
  auto_incluir boolean not null default true,
  pular_caidos boolean not null default true,
  ultima_ordem integer not null default 0,
  ultimo_membro_id uuid,
  ultimo_em timestamptz,
  contingencia_titulo text check (contingencia_titulo is null or char_length(contingencia_titulo) <= 120),
  contingencia_mensagem text check (contingencia_mensagem is null or char_length(contingencia_mensagem) <= 600),
  contingencia_rotulo text check (contingencia_rotulo is null or char_length(contingencia_rotulo) <= 60),
  contingencia_url text check (
    contingencia_url is null
    or (char_length(contingencia_url) <= 2000 and contingencia_url ~ '^(https://[^[:space:]]+|mailto:[^[:space:]]+)$')
  ),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint ad_rodizio_grupos_org_id_uk unique (organization_id, id)
);
create unique index if not exists ad_rodizio_grupos_nome_uk
  on public.ad_rodizio_grupos (organization_id, lower(btrim(nome)));

create table if not exists public.ad_rodizio_membros (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  grupo_id uuid not null,
  numero_id uuid references public.channel_sessions(id) on delete cascade,
  avulso text check (avulso is null or avulso ~ '^[1-9][0-9]{7,14}$'),
  ordem integer not null default 0,
  peso integer not null default 1 check (peso between 0 and 1000),
  vez_acumulada integer not null default 0,
  principal boolean not null default false,
  -- Tirado à mão: fica marcado para a inclusão automática não o trazer de volta.
  removido boolean not null default false,
  created_at timestamptz not null default now(),
  constraint ad_rodizio_membros_grupo_fk foreign key (organization_id, grupo_id)
    references public.ad_rodizio_grupos(organization_id, id) on delete cascade,
  constraint ad_rodizio_membros_um_numero check ((numero_id is null) <> (avulso is null))
);
create unique index if not exists ad_rodizio_membros_numero_uk
  on public.ad_rodizio_membros (grupo_id, numero_id) where numero_id is not null;
create unique index if not exists ad_rodizio_membros_avulso_uk
  on public.ad_rodizio_membros (grupo_id, avulso) where avulso is not null;
create unique index if not exists ad_rodizio_membros_principal_uk
  on public.ad_rodizio_membros (grupo_id) where principal;
create index if not exists ad_rodizio_membros_sessao_idx
  on public.ad_rodizio_membros (numero_id) where numero_id is not null;

alter table public.ad_tracking_link_rodizio add column if not exists grupo_id uuid;
do $grupo$
begin
  if not exists (select 1 from pg_constraint where conname = 'ad_tracking_link_rodizio_grupo_fk') then
    alter table public.ad_tracking_link_rodizio add constraint ad_tracking_link_rodizio_grupo_fk
      foreign key (organization_id, grupo_id) references public.ad_rodizio_grupos(organization_id, id);
  end if;
end
$grupo$;
create index if not exists ad_tracking_link_rodizio_grupo_idx
  on public.ad_tracking_link_rodizio (grupo_id) where grupo_id is not null;
alter table public.ad_tracking_link_rodizio drop constraint if exists ad_tracking_link_rodizio_tem_destino;
alter table public.ad_tracking_link_rodizio add constraint ad_tracking_link_rodizio_tem_destino
  check (destino_url is not null or grupo_id is not null or cardinality(numeros) + cardinality(avulsos) >= 1);

create table if not exists public.ad_rodizio_acessos (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  link_id uuid not null,
  grupo_id uuid references public.ad_rodizio_grupos(id) on delete set null,
  telefone text,
  tipo text not null default 'humano'
    check (tipo in ('humano', 'robo', 'previa', 'teste', 'varredura', 'excesso')),
  resultado text not null default 'redirecionado'
    check (resultado in ('redirecionado', 'contingencia', 'falha')),
  -- Só o que veio na requisição. Sem prova, `origem` fica nula: a tela diz "Desconhecida".
  origem text,
  origem_prova text check (origem_prova is null or origem_prova in ('utm', 'anuncio', 'referencia')),
  utm_source text, utm_medium text, utm_campaign text, utm_content text, utm_term text, utm_id text,
  ids jsonb not null default '{}'::jsonb,
  referencia text check (referencia is null or char_length(referencia) <= 300),
  dispositivo text, sistema text, navegador text,
  pais text, estado text, cidade text,
  -- Resumo cifrado de IP e navegador, trocado todo mês. O IP não é guardado aqui.
  visitante text,
  contact_id uuid references public.contacts(id) on delete set null,
  conversation_id uuid references public.conversations(id) on delete set null,
  conversa_em timestamptz,
  conversa_prova text check (conversa_prova is null or conversa_prova in ('codigo', 'horario')),
  criado_em timestamptz not null default now(),
  constraint ad_rodizio_acessos_link_fk foreign key (organization_id, link_id)
    references public.ad_tracking_links(organization_id, id) on delete cascade
);
create index if not exists ad_rodizio_acessos_org_idx
  on public.ad_rodizio_acessos (organization_id, criado_em desc, id desc);
create index if not exists ad_rodizio_acessos_link_idx
  on public.ad_rodizio_acessos (link_id, criado_em desc);
create index if not exists ad_rodizio_acessos_grupo_idx
  on public.ad_rodizio_acessos (grupo_id, criado_em desc) where tipo = 'humano';
create index if not exists ad_rodizio_acessos_sem_conversa_idx
  on public.ad_rodizio_acessos (organization_id, telefone, criado_em desc)
  where tipo = 'humano' and conversation_id is null;
create index if not exists ad_rodizio_acessos_contato_idx
  on public.ad_rodizio_acessos (contact_id) where contact_id is not null;
create index if not exists ad_rodizio_acessos_conversa_idx
  on public.ad_rodizio_acessos (conversation_id) where conversation_id is not null;

create table if not exists public.ad_rodizio_zeragens (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  escopo text not null check (escopo in ('todos', 'grupo', 'link', 'numero')),
  alvo text,
  alvo_nome text,
  desde timestamptz not null default now(),
  cliques_antes bigint not null default 0,
  criado_por uuid references auth.users(id) on delete set null,
  criado_em timestamptz not null default now(),
  desfeita_por uuid references auth.users(id) on delete set null,
  desfeita_em timestamptz,
  constraint ad_rodizio_zeragens_alvo check ((escopo = 'todos') = (alvo is null))
);
create index if not exists ad_rodizio_zeragens_org_idx
  on public.ad_rodizio_zeragens (organization_id, criado_em desc);

do $portas$
declare t text;
begin
  foreach t in array array['ad_rodizio_grupos', 'ad_rodizio_membros', 'ad_rodizio_acessos', 'ad_rodizio_zeragens'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to service_role', t);
  end loop;
end
$portas$;

-- Contato anonimizado ou excluído: o acesso fica para a conta, sem o resumo que
-- ligaria os outros acessos da mesma pessoa.
create or replace function public.fn_lgpd_limpar_visitante_do_acesso()
returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.ad_rodizio_acessos set visitante = null
   where contact_id = old.id and organization_id = old.organization_id and visitante is not null;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function public.fn_lgpd_limpar_visitante_do_acesso() from public, anon, authenticated;
drop trigger if exists trg_contacts_anonimizado_limpa_visitante on public.contacts;
create trigger trg_contacts_anonimizado_limpa_visitante
  after update of is_anonymized on public.contacts
  for each row when (new.is_anonymized is true and old.is_anonymized is distinct from true)
  execute function public.fn_lgpd_limpar_visitante_do_acesso();
drop trigger if exists trg_contacts_excluido_limpa_visitante on public.contacts;
create trigger trg_contacts_excluido_limpa_visitante
  before delete on public.contacts
  for each row execute function public.fn_lgpd_limpar_visitante_do_acesso();

drop trigger if exists trg_ad_rodizio_grupos_updated_at on public.ad_rodizio_grupos;
create trigger trg_ad_rodizio_grupos_updated_at before update on public.ad_rodizio_grupos
  for each row execute function public.fn_set_updated_at();

-- Os grupos de hoje, tirados dos links que já rodam: os mesmos números na mesma
-- ordem e a mesma opção de pular caído = mesmo grupo. O setor do grupo é o dos
-- NÚMEROS ("Comercial · 1509"), não a etiqueta do link: um link de Área de membros
-- atendido pelo Comercial é do grupo Comercial, e recebe os números novos dele.
-- Número do setor que hoje está fora da fila entra marcado como tirado, para a
-- inclusão automática valer só para os próximos.
do $semear$
declare g record; v_id uuid; v_nome text;
begin
  for g in
    select t.*, row_number() over (partition by t.organization_id, t.setor order by cardinality(t.links) desc, t.nasceu) as lugar
      from (
        select f.organization_id, f.numeros, f.avulsos, f.pular_caidos,
               array_agg(f.link_id) as links, min(f.created_at) as nasceu,
               coalesce(
                 (select nullif(left(btrim(split_part(s.display_name, ' · ', 1)), 40), '')
                    from unnest(f.numeros) with ordinality u(id, ord)
                    join public.channel_sessions s on s.id = u.id
                   where s.display_name is not null order by u.ord limit 1),
                 mode() within group (order by f.setor)) as setor
          from public.ad_tracking_link_rodizio f
         where f.grupo_id is null and f.destino_url is null
         group by f.organization_id, f.numeros, f.avulsos, f.pular_caidos
      ) t
  loop
    v_nome := left(coalesce(g.setor, 'Geral'), 40) || case when g.lugar > 1 then ' ' || g.lugar else '' end;
    while exists (select 1 from public.ad_rodizio_grupos x
                   where x.organization_id = g.organization_id and lower(btrim(x.nome)) = lower(btrim(v_nome))) loop
      v_nome := v_nome || '+';
    end loop;
    insert into public.ad_rodizio_grupos(organization_id, nome, setor, pular_caidos, auto_incluir)
      values (g.organization_id, v_nome, g.setor, g.pular_caidos, g.lugar = 1 and g.setor is not null)
      returning id into v_id;
    insert into public.ad_rodizio_membros(organization_id, grupo_id, numero_id, ordem, principal)
      select g.organization_id, v_id, s.id, u.ord, u.ord = 1
        from unnest(g.numeros) with ordinality u(id, ord)
        join public.channel_sessions s on s.id = u.id and s.organization_id = g.organization_id
      on conflict do nothing;
    insert into public.ad_rodizio_membros(organization_id, grupo_id, avulso, ordem)
      select g.organization_id, v_id, u.fone, cardinality(g.numeros) + u.ord
        from unnest(g.avulsos) with ordinality u(fone, ord)
      on conflict do nothing;
    insert into public.ad_rodizio_membros(organization_id, grupo_id, numero_id, ordem, removido)
      select g.organization_id, v_id, s.id, 1000 + row_number() over (order by s.created_at), true
        from public.channel_sessions s
       where s.organization_id = g.organization_id and s.archived_at is null
         and s.provider = 'waha'
         and lower(btrim(split_part(s.display_name, ' · ', 1))) = lower(g.setor)
      on conflict do nothing;
    update public.ad_tracking_link_rodizio set grupo_id = v_id where link_id = any(g.links);
  end loop;
end
$semear$;

-- Os cliques já contados entram no registro novo com o mesmo id e a mesma hora. A
-- UTM que o próprio link preenchia por falta de outra (site/organico + nome do
-- link) não é origem conhecida, e entra vazia. Mais de 10 links diferentes abertos
-- em dois minutos é verificador automático, não gente: entra como varredura, fora
-- da contagem e ainda consultável. A linha original não é tocada.
insert into public.ad_rodizio_acessos(
  id, organization_id, link_id, grupo_id, telefone, tipo, origem, origem_prova,
  utm_source, utm_medium, utm_campaign, utm_content, utm_term, ids,
  contact_id, conversation_id, conversa_prova, criado_em)
select c.id, c.organization_id, c.tracking_link_id, r.grupo_id, c.rodizio_telefone,
       case when c.contact_id is null and v.links > 10 then 'varredura' else 'humano' end,
       case when p.do_link then null else coalesce(nullif(c.u->>'utm_source', ''), case when c.google then 'google' end) end,
       case when p.do_link then null when nullif(c.u->>'utm_source', '') is not null then 'utm' when c.google then 'anuncio' end,
       case when not p.do_link then nullif(c.u->>'utm_source', '') end,
       case when not p.do_link then nullif(c.u->>'utm_medium', '') end,
       case when not p.do_link then nullif(c.u->>'utm_campaign', '') end,
       case when not p.do_link then nullif(c.u->>'utm_content', '') end,
       nullif(c.u->>'utm_term', ''),
       jsonb_strip_nulls(jsonb_build_object('gclid', c.gclid, 'gbraid', c.gbraid, 'wbraid', c.wbraid, 'fbclid', c.u->>'fbclid')),
       c.contact_id,
       (select v.id from public.conversations v
         where v.organization_id = c.organization_id and v.contact_id = c.contact_id
         order by v.created_at desc limit 1),
       case when c.contact_id is null then null when c.matched_at is null then 'horario' else 'codigo' end,
       c.created_at
  from (
    select id, organization_id, tracking_link_id, rodizio_telefone, contact_id, matched_at, created_at,
           utm as u, null::text as gclid, null::text as gbraid, null::text as wbraid, false as google
      from public.meta_ads_click_refs
    union all
    select id, organization_id, tracking_link_id, rodizio_telefone, contact_id, matched_at, created_at,
           query_raw, nullif(gclid, ''), gbraid, wbraid, true
      from public.google_ads_click_refs
  ) c
  join public.ad_tracking_link_rodizio r on r.link_id = c.tracking_link_id and r.organization_id = c.organization_id
  join public.ad_tracking_links l on l.id = r.link_id
  cross join lateral (
    select not c.google and c.u->>'utm_source' in ('site', 'organico') and c.u->>'utm_campaign' = l.name as do_link
  ) p
  cross join lateral (
    select count(distinct m.tracking_link_id) as links from public.meta_ads_click_refs m
     where m.organization_id = c.organization_id and m.tracking_link_id is not null
       and m.created_at between c.created_at - interval '1 minute' and c.created_at + interval '1 minute'
  ) v
on conflict (id) do nothing;

-- Quem pode receber clique agora, na ordem. O mesmo telefone em duas conexões (a
-- velha caída e a nova no ar) vale uma vez só, pela que está no ar; e o número
-- externo que também está no CRM segue o status que o CRM conhece.
create or replace function public.fn_rodizio_grupo_numeros(p_grupo uuid)
returns table(membro_id uuid, numero_id uuid, telefone text, ordem integer, peso integer, vez_acumulada integer,
              principal boolean, conectado boolean, pausado boolean, disponivel boolean, motivo text)
language sql stable security definer set search_path = public as $$
  with base as (
    select m.id, m.numero_id, regexp_replace(coalesce(s.phone_number, m.avulso, ''), '\D', '', 'g') as fone,
           m.ordem, m.peso, m.vez_acumulada, m.principal,
           m.avulso is not null or s.status = 'WORKING' as no_ar, s.archived_at is not null as arquivado,
           g.pular_caidos, g.organization_id
      from public.ad_rodizio_membros m
      join public.ad_rodizio_grupos g on g.id = m.grupo_id
      left join public.channel_sessions s on s.id = m.numero_id and s.organization_id = m.organization_id
     where m.grupo_id = p_grupo and not m.removido
  ), marcado as (
    select b.*,
           coalesce((select n.pausado from public.ad_rodizio_numeros n
                      where n.organization_id = b.organization_id and n.telefone = b.fone), false) as parado,
           row_number() over (partition by nullif(b.fone, ''), case when b.fone = '' then b.id end
                              order by b.arquivado, b.numero_id is null, b.no_ar desc, b.ordem, b.id) as vez
      from base b
  ), dito as (
    select k.*, case
        when k.arquivado then 'arquivado'
        when k.fone = '' then 'sem_telefone'
        when k.vez > 1 then 'repetido'
        when k.parado then 'pausado'
        when not k.no_ar and k.pular_caidos then 'desconectado'
      end as porque
      from marcado k
  )
  select d.id, d.numero_id, nullif(d.fone, ''), d.ordem, d.peso, d.vez_acumulada, d.principal, d.no_ar, d.parado,
         d.porque is null, d.porque
    from dito d;
$$;

-- De quem é a vez. Só olha: serve à tela ("próximo") e à fila, com a mesma conta.
--   igual: o primeiro disponível depois do último que recebeu, dando a volta;
--   ponderado: revezamento suave por peso. Quem sai deixa a parte dele para os
--   outros na proporção de cada um; pesos todos zerados valem como iguais;
--   rotação desligada: o principal, ou o primeiro disponível.
create or replace function public.fn_rodizio_grupo_vez(p_grupo uuid)
returns table(membro_id uuid, numero_id uuid, telefone text, ordem integer)
language sql stable security definer set search_path = public as $$
  with g as (select * from public.ad_rodizio_grupos where id = p_grupo),
  d as (select n.*, sum(n.peso) over () as soma from public.fn_rodizio_grupo_numeros(p_grupo) n where n.disponivel)
  select d.membro_id, d.numero_id, d.telefone, d.ordem
    from d, g
   order by
     case when not g.ativo then case when d.principal then 0 else 1 end end,
     case when g.ativo and g.modo = 'ponderado' and d.soma > 0 then case when d.peso = 0 then 1 else 0 end end,
     case when g.ativo and g.modo = 'ponderado' and d.soma > 0 then -(d.vez_acumulada + d.peso) end,
     case when g.ativo and (g.modo = 'igual' or d.soma = 0) then case when d.ordem > g.ultima_ordem then 0 else 1 end end,
     d.ordem, d.membro_id
   limit 1;
$$;

-- Número novo do setor (conectado por QR, com telefone) entra no fim da fila.
create or replace function public.fn_rodizio_grupo_incluir_novos(p_grupo uuid)
returns integer
language sql volatile security definer set search_path = public as $$
  with novos as (
    insert into public.ad_rodizio_membros(organization_id, grupo_id, numero_id, ordem, peso)
    select g.organization_id, g.id, s.id,
           coalesce((select max(m.ordem) from public.ad_rodizio_membros m where m.grupo_id = g.id and not m.removido), 0)
             + row_number() over (order by s.created_at, s.id),
           coalesce((select round(avg(m.peso))::int from public.ad_rodizio_membros m where m.grupo_id = g.id and not m.removido), 1)
      from public.ad_rodizio_grupos g
      join public.channel_sessions s on s.organization_id = g.organization_id
     where g.id = p_grupo and g.auto_incluir and g.setor is not null
       and s.archived_at is null and s.provider = 'waha' and coalesce(s.phone_number, '') <> ''
       and lower(btrim(split_part(s.display_name, ' · ', 1))) = lower(btrim(g.setor))
       and not exists (select 1 from public.ad_rodizio_membros m where m.grupo_id = g.id and m.numero_id = s.id)
    on conflict do nothing
    returning 1
  )
  select count(*)::int from novos;
$$;

-- Entrega a vez e anda a fila, com o grupo travado: dois cliques juntos nunca pegam a mesma.
create or replace function public.fn_rodizio_grupo_avancar(p_grupo uuid)
returns table(numero_id uuid, telefone text)
language plpgsql volatile security definer set search_path = public as $$
declare v_vez record; v_pondera boolean;
begin
  select g.modo = 'ponderado' and g.ativo into v_pondera
    from public.ad_rodizio_grupos g where g.id = p_grupo for update;
  if not found then return; end if;
  perform public.fn_rodizio_grupo_incluir_novos(p_grupo);
  select * into v_vez from public.fn_rodizio_grupo_vez(p_grupo);
  if not found then return; end if;
  if v_pondera then
    update public.ad_rodizio_membros m
       set vez_acumulada = case when n.membro_id is null then 0
                        else m.vez_acumulada + m.peso - case when m.id = v_vez.membro_id then n.soma::int else 0 end end
      from public.ad_rodizio_membros b
      left join (select d.membro_id, sum(d.peso) over () as soma
                   from public.fn_rodizio_grupo_numeros(p_grupo) d where d.disponivel) n on n.membro_id = b.id
     where b.id = m.id and m.grupo_id = p_grupo;
  end if;
  update public.ad_rodizio_grupos g
     set ultima_ordem = v_vez.ordem, ultimo_membro_id = v_vez.membro_id, ultimo_em = clock_timestamp()
   where g.id = p_grupo;
  numero_id := v_vez.numero_id;
  telefone := v_vez.telefone;
  return next;
end;
$$;

-- O botão "Testar rotatividade": roda a fila de verdade e desfaz. O bloco com
-- exceção volta o banco ao que era; a variável com a resposta sobrevive.
create or replace function public.fn_rodizio_simular(p_org uuid, p_grupo uuid, p_vezes integer)
returns text[]
language plpgsql volatile security definer set search_path = public as $$
declare v_fones text[] := '{}'; v_fone text;
begin
  if not exists (select 1 from public.ad_rodizio_grupos g where g.id = p_grupo and g.organization_id = p_org) then
    return null;
  end if;
  begin
    for i in 1..least(greatest(p_vezes, 1), 50) loop
      select a.telefone into v_fone from public.fn_rodizio_grupo_avancar(p_grupo) a;
      exit when not found;
      v_fones := v_fones || v_fone;
    end loop;
    raise exception using errcode = 'P0S01', message = 'simulação desfeita';
  exception when sqlstate 'P0S01' then null;
  end;
  return v_fones;
end;
$$;

-- A mesma assinatura da 9026: a imagem anterior continua funcionando com ela. Link
-- com grupo anda na fila do grupo; sem linha de volta = ninguém disponível.
create or replace function public.fn_rodizio_proximo_numero(p_link_id uuid, p_avancar boolean)
returns table(numero_id uuid, telefone text)
language plpgsql security definer set search_path = public as $$
declare
  r public.ad_tracking_link_rodizio%rowtype;
  v_grupo uuid;
  v_ids uuid[];
  v_fones text[];
  v_n integer;
  v_idx integer;
begin
  select x.grupo_id into v_grupo from public.ad_tracking_link_rodizio x where x.link_id = p_link_id;
  if v_grupo is not null then
    if p_avancar then
      return query select a.numero_id, a.telefone from public.fn_rodizio_grupo_avancar(v_grupo) a;
    else
      return query select x.numero_id, x.telefone from public.fn_rodizio_grupo_vez(v_grupo) x;
    end if;
    return;
  end if;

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

-- Zerar é "contar a partir de": vale a mais nova que alcança o acesso.
create or replace function public.fn_rodizio_acessos_contados(
  p_org uuid, p_inicio timestamptz, p_fim timestamptz, p_tudo boolean
)
returns setof public.ad_rodizio_acessos
language sql stable security definer set search_path = public as $$
  with z as (
    select escopo, alvo, max(desde) as desde from public.ad_rodizio_zeragens
     where organization_id = p_org and desfeita_em is null and not p_tudo group by escopo, alvo
  )
  select a.* from public.ad_rodizio_acessos a
    left join z t on t.escopo = 'todos'
    left join z g on g.escopo = 'grupo' and g.alvo = a.grupo_id::text
    left join z l on l.escopo = 'link' and l.alvo = a.link_id::text
    left join z n on n.escopo = 'numero' and n.alvo = a.telefone
   where a.organization_id = p_org
     and (p_inicio is null or a.criado_em >= p_inicio)
     and (p_fim is null or a.criado_em < p_fim)
     and a.criado_em >= greatest(t.desde, g.desde, l.desde, n.desde, '-infinity'::timestamptz);
$$;

-- O painel da rotação, num jsonb só: a tela relê a cada poucos segundos.
create or replace function public.fn_rodizio_estado(p_org uuid)
returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare v jsonb; v_hoje timestamptz := date_trunc('day', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo';
begin
  perform public.fn_rodizio_grupo_incluir_novos(g.id) from public.ad_rodizio_grupos g
    where g.organization_id = p_org and g.auto_incluir;
  with gente as (
    select a.* from public.fn_rodizio_acessos_contados(p_org, null, null, false) a where a.tipo = 'humano'
  ), por_numero as (
    select grupo_id, telefone, count(*) as cliques, count(*) filter (where criado_em >= v_hoje) as hoje,
           count(*) filter (where criado_em >= now() - interval '24 hours') as dia,
           max(criado_em) as ultimo
      from gente where resultado = 'redirecionado' and telefone is not null group by 1, 2
  ), por_grupo as (
    select grupo_id, count(*) as cliques, count(*) filter (where criado_em >= v_hoje) as hoje,
           count(*) filter (where resultado = 'contingencia' and criado_em >= v_hoje) as contingencia
      from gente group by 1
  ), recentes as (
    select count(*) filter (where tipo = 'humano' and criado_em >= now() - interval '1 hour') as hora,
           count(*) filter (where tipo = 'humano' and criado_em >= now() - interval '7 days' and criado_em < now() - interval '1 hour') as semana,
           min(criado_em) filter (where tipo = 'humano') as primeiro,
           count(*) filter (where tipo = 'humano' and criado_em >= now() - interval '24 hours') as dia,
           -- Só quem foi para número do CRM: a conversa do número externo não chega aqui.
           count(*) filter (where tipo = 'humano' and criado_em >= now() - interval '24 hours' and exists (
             select 1 from public.channel_sessions s where s.organization_id = p_org and s.archived_at is null
                and regexp_replace(coalesce(s.phone_number, ''), '\D', '', 'g') = a.telefone)) as dia_no_crm,
           count(*) filter (where tipo = 'humano' and criado_em >= now() - interval '24 hours' and conversation_id is not null) as dia_conversas,
           count(*) filter (where tipo = 'humano' and criado_em >= now() - interval '24 hours' and utm_source is null) as dia_sem_utm,
           count(*) filter (where resultado = 'falha' and criado_em >= now() - interval '24 hours') as falhas,
           count(*) filter (where tipo = 'humano' and resultado = 'contingencia' and criado_em >= now() - interval '24 hours') as contingencias
      from public.ad_rodizio_acessos a where organization_id = p_org and criado_em >= now() - interval '7 days'
  )
  select jsonb_build_object(
    'agora', now(),
    'total', (select count(*) from gente),
    'hoje', (select count(*) from gente where criado_em >= v_hoje),
    'unicos', (select count(distinct visitante) from gente where visitante is not null),
    'sem_visitante', (select count(*) from gente where visitante is null),
    'recentes', (select to_jsonb(r) from recentes r),
    'zerado_em', (select max(desde) from public.ad_rodizio_zeragens
                   where organization_id = p_org and escopo = 'todos' and desfeita_em is null),
    'grupos', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', g.id, 'nome', g.nome, 'setor', g.setor, 'ativo', g.ativo, 'modo', g.modo,
        'auto_incluir', g.auto_incluir, 'pular_caidos', g.pular_caidos,
        'contingencia_titulo', g.contingencia_titulo, 'contingencia_mensagem', g.contingencia_mensagem,
        'contingencia_rotulo', g.contingencia_rotulo, 'contingencia_url', g.contingencia_url,
        'ultimo_membro_id', g.ultimo_membro_id, 'ultimo_em', g.ultimo_em,
        'proximo_membro_id', (select x.membro_id from public.fn_rodizio_grupo_vez(g.id) x),
        'cliques', coalesce(pg.cliques, 0), 'hoje', coalesce(pg.hoje, 0), 'contingencias_hoje', coalesce(pg.contingencia, 0),
        'links', (select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'nome', l.name, 'slug', r.slug, 'ativo', l.enabled) order by l.created_at), '[]'::jsonb)
                    from public.ad_tracking_link_rodizio r join public.ad_tracking_links l on l.id = r.link_id
                   where r.grupo_id = g.id and r.destino_url is null),
        'numeros', (select coalesce(jsonb_agg(jsonb_build_object(
              'membro_id', n.membro_id, 'numero_id', n.numero_id, 'telefone', n.telefone,
              'nome', coalesce(s.display_name, f.apelido), 'ordem', n.ordem, 'peso', n.peso, 'principal', n.principal,
              'conectado', n.conectado, 'pausado', n.pausado, 'disponivel', n.disponivel, 'motivo', n.motivo,
              'desde', s.last_status_change_at, 'cliques', coalesce(pn.cliques, 0), 'hoje', coalesce(pn.hoje, 0),
              'dia', coalesce(pn.dia, 0), 'ultimo', pn.ultimo, 'entrou_em', m.created_at) order by n.ordem, n.membro_id), '[]'::jsonb)
            from public.fn_rodizio_grupo_numeros(g.id) n
            join public.ad_rodizio_membros m on m.id = n.membro_id
            left join public.channel_sessions s on s.id = n.numero_id
            left join public.ad_rodizio_numeros f on f.organization_id = p_org and f.telefone = n.telefone
            left join por_numero pn on pn.grupo_id = g.id and pn.telefone = n.telefone and n.motivo is distinct from 'repetido')
      ) order by pg.cliques desc nulls last, g.nome)
      from public.ad_rodizio_grupos g left join por_grupo pg on pg.grupo_id = g.id
     where g.organization_id = p_org), '[]'::jsonb)
  ) into v;
  return v;
end;
$$;

-- A análise de tráfego: todos os cortes da tela sobre os MESMOS acessos filtrados.
-- p_filtros: produto, campanha, origem, link, telefone, setor, grupo ('' = sem valor).
create or replace function public.fn_rodizio_trafego(
  p_org uuid, p_inicio timestamptz, p_fim timestamptz, p_filtros jsonb, p_por_hora boolean, p_tudo boolean
)
returns jsonb
language sql stable security definer set search_path = public as $$
  with a as materialized (
    select c.*, r.produto, coalesce(r.setor, g.setor) as setor, c.criado_em at time zone 'America/Sao_Paulo' as local
      from public.fn_rodizio_acessos_contados(p_org, p_inicio, p_fim, p_tudo) c
      join public.ad_tracking_link_rodizio r on r.link_id = c.link_id
      left join public.ad_rodizio_grupos g on g.id = c.grupo_id
     where (not p_filtros ? 'produto' or coalesce(r.produto, '') = p_filtros->>'produto')
       and (not p_filtros ? 'campanha' or coalesce(c.utm_campaign, '') = p_filtros->>'campanha')
       and (not p_filtros ? 'origem' or coalesce(c.origem, '') = p_filtros->>'origem')
       and (not p_filtros ? 'link' or c.link_id::text = p_filtros->>'link')
       and (not p_filtros ? 'telefone' or coalesce(c.telefone, '') = p_filtros->>'telefone')
       and (not p_filtros ? 'setor' or coalesce(r.setor, g.setor, '') = p_filtros->>'setor')
       and (not p_filtros ? 'grupo' or coalesce(c.grupo_id::text, '') = p_filtros->>'grupo')
  ), h as materialized (select * from a where tipo = 'humano'),
  -- Uma linha por conversa, pelo primeiro clique que a trouxe: dois cliques da mesma
  -- pessoa são uma conversa, um atendimento e uma venda.
  conversa as materialized (
    select distinct on (coalesce(h.conversation_id::text, h.contact_id::text)) h.*
      from h where h.conversation_id is not null or h.contact_id is not null
     order by coalesce(h.conversation_id::text, h.contact_id::text), h.criado_em
  ), desfecho as materialized (
    select c.id, c.link_id, c.origem, c.utm_campaign, c.telefone, c.contact_id, c.conversa_prova,
           exists (select 1 from public.crm_leads d where d.organization_id = p_org and d.contact_id = c.contact_id) as lead,
           resp.em as respondida_em, c.conversa_em,
           exists (select 1 from public.sales_events v
                    where v.organization_id = p_org and v.contact_id = c.contact_id and v.evento = 'compra.aprovada'
                      and not v.teste and not v.order_bump and v.recebido_em >= c.criado_em) as venda
      from conversa c
      left join lateral (
        select min(m.sent_at) as em from public.messages m
         where m.conversation_id = c.conversation_id and m.organization_id = p_org
           and m.direction = 'outbound' and m.status <> 'failed' and m.sent_at >= coalesce(c.conversa_em, c.criado_em)
      ) resp on true
  ), corte as (
    select 'origem' as eixo, coalesce(origem, '') as chave, count(*) as cliques from h group by 2
    union all select 'campanha', coalesce(utm_campaign, ''), count(*) from h group by 2
    union all select 'produto', coalesce(produto, ''), count(*) from h group by 2
    union all select 'link', link_id::text, count(*) from h group by 2
    union all select 'telefone', coalesce(telefone, ''), count(*) from h group by 2
    union all select 'setor', coalesce(setor, ''), count(*) from h group by 2
    union all select 'dispositivo', coalesce(dispositivo, ''), count(*) from h group by 2
    union all select 'navegador', coalesce(navegador, ''), count(*) from h group by 2
    union all select 'local', coalesce(nullif(concat_ws(' · ', cidade, estado, pais), ''), ''), count(*) from h group by 2
    union all select 'hora', lpad(extract(hour from local)::text, 2, '0'), count(*) from h group by 2
    union all select 'semana', extract(isodow from local)::text, count(*) from h group by 2
    union all select 'tempo', to_char(local, case when p_por_hora then 'YYYY-MM-DD"T"HH24' else 'YYYY-MM-DD' end), count(*) from h group by 2
    union all select 'tipo', tipo, count(*) from a group by 2
    union all select 'resultado', resultado, count(*) from h group by 2
  ), feito as (
    select e.eixo, e.chave, count(*) as conversas, count(*) filter (where d.lead) as leads, count(*) filter (where d.venda) as vendas
      from desfecho d cross join lateral (values
        ('origem', coalesce(d.origem, '')), ('campanha', coalesce(d.utm_campaign, '')),
        ('telefone', coalesce(d.telefone, '')), ('link', d.link_id::text)) e(eixo, chave)
     group by 1, 2
  )
  select jsonb_build_object(
    'cliques', (select count(*) from h),
    'unicos', (select count(distinct visitante) from h where visitante is not null),
    'sem_visitante', (select count(*) from h where visitante is null),
    'com_utm', (select count(*) from h where utm_source is not null),
    'funil', (select jsonb_build_object(
        'cliques', (select count(*) from h),
        'redirecionamentos', (select count(*) from h where resultado = 'redirecionado'),
        'conversas', count(*), 'confirmadas', count(*) filter (where conversa_prova = 'codigo'),
        'estimadas', count(*) filter (where conversa_prova is distinct from 'codigo'),
        'leads', count(*) filter (where lead), 'atendimentos', count(*) filter (where respondida_em is not null),
        'vendas', count(*) filter (where venda),
        'resposta_seg', round(avg(extract(epoch from respondida_em - conversa_em)) filter (where conversa_em is not null and respondida_em is not null)),
        'respostas_medidas', count(*) filter (where conversa_em is not null and respondida_em is not null)
      ) from desfecho),
    'cortes', coalesce((select jsonb_object_agg(e.eixo, e.linhas) from (
        select x.eixo, jsonb_agg(jsonb_build_object('chave', x.chave, 'cliques', x.cliques,
                 'conversas', f.conversas, 'leads', f.leads, 'vendas', f.vendas) order by x.cliques desc, x.chave) as linhas
          from (select k.*, row_number() over (partition by k.eixo order by k.cliques desc, k.chave) as lugar from corte k) x
          left join feito f on f.eixo = x.eixo and f.chave = x.chave
         where x.lugar <= 1100
         group by x.eixo) e), '{}'::jsonb)
  );
$$;

-- Tirar ou pôr a ordem nova numa transação só: a fila nunca fica pela metade.
create or replace function public.fn_rodizio_grupo_ordenar(p_org uuid, p_grupo uuid, p_membros uuid[])
returns integer
language plpgsql volatile security definer set search_path = public as $$
declare v_n integer; v_ultima integer;
begin
  perform 1 from public.ad_rodizio_grupos g where g.id = p_grupo and g.organization_id = p_org for update;
  if not found then return 0; end if;
  update public.ad_rodizio_membros m set ordem = u.ord
    from unnest(p_membros) with ordinality u(id, ord)
   where m.id = u.id and m.grupo_id = p_grupo and m.organization_id = p_org and not m.removido;
  get diagnostics v_n = row_count;
  select m.ordem into v_ultima from public.ad_rodizio_grupos g
    join public.ad_rodizio_membros m on m.id = g.ultimo_membro_id where g.id = p_grupo;
  update public.ad_rodizio_grupos set ultima_ordem = coalesce(v_ultima, 0) where id = p_grupo;
  return v_n;
end;
$$;

do $portas_fn$
declare f text;
begin
  foreach f in array array[
    'fn_rodizio_grupo_numeros(uuid)', 'fn_rodizio_grupo_vez(uuid)', 'fn_rodizio_grupo_incluir_novos(uuid)',
    'fn_rodizio_proximo_numero(uuid, boolean)', 'fn_rodizio_acessos_contados(uuid, timestamptz, timestamptz, boolean)',
    'fn_rodizio_estado(uuid)', 'fn_rodizio_trafego(uuid, timestamptz, timestamptz, jsonb, boolean, boolean)',
    'fn_rodizio_grupo_ordenar(uuid, uuid, uuid[])', 'fn_rodizio_grupo_avancar(uuid)',
    'fn_rodizio_simular(uuid, uuid, integer)'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end
$portas_fn$;

notify pgrst, 'reload schema';
