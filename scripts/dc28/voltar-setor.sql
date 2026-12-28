-- DC-20261228-01 · VOLTAR a 9047 (setor) para a 9034. Ensaiado no CI. Voltar o app antes.
-- psql -1 -v ON_ERROR_STOP=1 -f este_arquivo, como supabase_admin.
drop function if exists public.fn_inbox_contagens(uuid,uuid,uuid,uuid,boolean,uuid,uuid[],text[],boolean,text[],text[],uuid[],uuid[],integer,uuid[],uuid[]);
-- ---- contagens do Inbox por conjunto (migration 9034, fork) ----
-- manifest: **Contagens do Inbox por conjunto (fork).** Mesmos números; pessoal e automático lidos uma vez por consulta.
-- A contagem chamava contato_pessoal, contato_dono_pessoal e comando_da_conversa
-- conversa a conversa. Os números são os mesmos; o pessoal e o automático passam
-- a ser lidos uma vez por consulta. Assinatura igual à anterior.
-- Quem pergunta pode ler a central? Mesma conferência de contato_pessoal (9765).
create or replace function public.fn_inbox_acesso(p_org uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select current_setting('role') in ('none', 'service_role')
    or exists (select 1 from public.user_organizations u
                where u.user_id = auth.uid() and u.organization_id = p_org and u.revoked_at is null)
    or public.fn_is_platform_admin()
$$;

-- Os contatos pessoais da central, uma vez por consulta. Não devolve o dono:
-- só se é do próprio p_usuario, e só a quem pergunta por si (ou ao servidor).
create or replace function public.fn_inbox_pessoais(p_org uuid, p_usuario uuid)
returns table (contact_id uuid, do_usuario boolean)
language sql stable security definer set search_path = public as $$
  select k.id,
         coalesce(k.personal_owner_user_id = p_usuario
           and (current_setting('role') in ('none', 'service_role') or p_usuario = auth.uid()), false)
    from public.contacts k
   where k.organization_id = p_org and k.is_personal
     and public.fn_inbox_acesso(p_org)
$$;

-- O "automático" de cada número, uma vez por consulta, para as conversas que
-- fn_comando_da_conversa deixou em 'automatico'. Nulo = decidir por conversa.
create or replace function public.fn_inbox_automatico_por_numero(p_org uuid)
returns table (channel_session_id uuid, comando text)
language sql stable security definer set search_path = public as $$
  select s.id,
         case
           when not public.fn_org_tem_automatico(p_org) then 'ninguem'
           -- sem agente nem roteador apontando para o número: ninguém responde.
           when not exists (select 1 from public.ai_agents a
                              join public.ai_agent_versions v on v.id = a.published_version_id
                             where a.organization_id = p_org and v.channel_session_id = s.id)
            and not exists (select 1 from public.ai_routers r
                             where r.organization_id = p_org and r.channel_session_id = s.id)
             then 'aguardando'
           when coalesce(s.metadata ->> 'ai_gate', '') = 'allowlist'
            and coalesce(s.metadata ->> 'ai_gate_mode', '') = 'pre_go_live' then null
           when public.fn_automatico_da_conversa(p_org, s.id, null) then 'automatico'
           else 'aguardando'
         end
    from public.channel_sessions s
   where s.organization_id = p_org
     and public.fn_inbox_acesso(p_org)
$$;

revoke execute on function public.fn_inbox_acesso(uuid) from public, anon;
revoke execute on function public.fn_inbox_pessoais(uuid, uuid) from public, anon;
revoke execute on function public.fn_inbox_automatico_por_numero(uuid) from public, anon;
grant execute on function public.fn_inbox_acesso(uuid) to authenticated, service_role;
grant execute on function public.fn_inbox_pessoais(uuid, uuid) to authenticated, service_role;
grant execute on function public.fn_inbox_automatico_por_numero(uuid) to authenticated, service_role;

create or replace function public.fn_inbox_contagens(
  p_org uuid,
  p_canal uuid default null,
  p_setor uuid default null,
  p_atendente uuid default null,
  p_so_nao_lidas boolean default false,
  p_usuario uuid default null,
  p_participadas uuid[] default '{}',
  p_comandos text[] default '{}',
  p_prefiltro boolean default true,
  p_encerrados text[] default '{closed,archived,resolved}',
  p_terminais text[] default '{closed,archived}',
  p_desativados uuid[] default '{}',
  p_setores uuid[] default '{}',
  p_teto integer default 100
) returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
with acesso as materialized (
  select public.fn_inbox_acesso(p_org) as ok
), pessoais as materialized (
  select contact_id, do_usuario from public.fn_inbox_pessoais(p_org, p_usuario)
), auto as materialized (
  select channel_session_id, comando from public.fn_inbox_automatico_por_numero(p_org)
), base as materialized (
  select
    c.status,
    c.assigned_to_user_id,
    c.sector_id,
    -- Pessoal decidido no banco via campos calculados (migration 9765), sem
    -- listas de ids: o dono é p_usuario e o flag é o mesmo da lista.
    coalesce(acesso.ok and p.do_usuario, false) as pessoal_proprio,
    (not acesso.ok or p.contact_id is not null) as pessoal_excluida,
    -- O pré-filtro do comando (#4325, item 1): condição NECESSÁRIA de
    -- `aguardando`/`automatico`, não a decisão. Quem decide é a função.
    (not p_prefiltro
      or (c.assigned_to_user_id is null and not (c.status = any(p_encerrados)))) as pref_ok,
    (p_atendente is null or c.assigned_to_user_id = p_atendente) as do_atendente,
    -- O filtro de fila da TELA não entra no mapa por fila: cada setor é contado
    -- com o seu próprio id, e manter o da URL pediria `sector_id = A AND = B`.
    (p_setor is null or c.sector_id = p_setor) as do_setor,
    case
      when (not p_prefiltro
            or (c.assigned_to_user_id is null and not (c.status = any(p_encerrados))))
        then case
          when public.fn_comando_da_conversa(c.status, c.assigned_to_user_id, c.bot_silenced_until,
                 c.contato_trava_humano, false, now(), coalesce(c.is_group, false)) <> 'automatico'
            then public.fn_comando_da_conversa(c.status, c.assigned_to_user_id, c.bot_silenced_until,
                 c.contato_trava_humano, false, now(), coalesce(c.is_group, false))
          -- nulo = número em pré-lançamento (depende do contato) ou fora do mapa:
          -- decide a função de sempre, conversa a conversa.
          else coalesce(a.comando, public.comando_da_conversa(c))
        end
    end as comando,
    (p_usuario is not null and c.assigned_to_user_id = p_usuario)
      or c.id = any(p_participadas) as minha
  from public.conversations c
  cross join acesso
  left join pessoais p on p.contact_id = c.contact_id
  left join auto a on a.channel_session_id = c.channel_session_id
  where c.organization_id = p_org
    and (p_canal is null or c.channel_session_id = p_canal)
    and (not p_so_nao_lidas or c.unread_count_for_assignee > 0)
    and (coalesce(array_length(p_desativados, 1), 0) = 0
         or not (c.channel_session_id = any(p_desativados)))
), agregado as (
  select
    grouping(b.sector_id) = 1 as total,
    b.sector_id,
    count(*) filter (where not b.pessoal_excluida and b.do_setor and b.do_atendente and b.pref_ok
                       and b.comando = any(p_comandos)) as n_fila,
    -- O mapa por fila não herda o setor da URL (o `semOFiltroDaTela` de antes).
    count(*) filter (where not b.pessoal_excluida and b.do_atendente and b.pref_ok
                       and b.comando = any(p_comandos)) as n_fila_mapa,
    count(*) filter (where not b.pessoal_excluida and b.do_setor and b.do_atendente and b.pref_ok
                       and b.comando = 'automatico') as n_automatico,
    -- "Minhas" IGNORA o atendente escolhido pelo gerente: a lista da aba pede
    -- `assigned_to=me`, que vence a escolha (mesma regra de antes).
    count(*) filter (where not b.pessoal_excluida and b.do_setor and b.minha
                       and not (b.status = any(p_terminais))) as n_mine,
    count(*) filter (where not b.pessoal_excluida and b.do_setor and b.do_atendente
                       and b.status <> 'archived') as n_all,
    count(*) filter (where not b.pessoal_excluida and b.do_setor and b.do_atendente
                       and b.status = 'closed') as n_closed,
    count(*) filter (where not b.pessoal_excluida and b.do_setor and b.do_atendente
                       and b.status = 'archived') as n_archived,
    count(*) filter (where b.pessoal_proprio and b.do_setor and b.do_atendente) as n_pessoal
  from base b
  group by grouping sets ((), (b.sector_id))
), totais as (
  select
    coalesce(max(n_fila) filter (where total), 0) as n_fila,
    coalesce(max(n_automatico) filter (where total), 0) as n_automatico,
    coalesce(max(n_mine) filter (where total), 0) as n_mine,
    coalesce(max(n_all) filter (where total), 0) as n_all,
    coalesce(max(n_closed) filter (where total), 0) as n_closed,
    coalesce(max(n_archived) filter (where total), 0) as n_archived,
    coalesce(max(n_pessoal) filter (where total), 0) as n_pessoal,
    -- O grupo com `sector_id is null` é o das conversas sem fila: não é uma fila.
    coalesce(jsonb_object_agg(sector_id, n_fila_mapa)
               filter (where not total and sector_id is not null), '{}'::jsonb) as mapa
  from agregado
)
select jsonb_build_object(
  'fila', t.n_fila,
  'automatico', t.n_automatico,
  'mine', t.n_mine,
  'all', t.n_all,
  'closed', least(t.n_closed, greatest(p_teto - 1, 0)),
  'closed_truncada', t.n_closed >= p_teto,
  'archived', least(t.n_archived, greatest(p_teto - 1, 0)),
  'archived_truncada', t.n_archived >= p_teto,
  'pessoal', t.n_pessoal,
  -- Toda fila da organização aparece, inclusive com zero: o seletor mostra o
  -- número ao lado do nome, e chave ausente viraria `undefined` na tela.
  'por_fila', coalesce(pf.por_fila, '{}'::jsonb)
)
from totais t
cross join lateral (
  select jsonb_object_agg(s, coalesce((t.mapa ->> s::text)::int, 0)) as por_fila
  from unnest(p_setores) as s
) pf;
$$;

-- A função é recriada do zero (houve drop): sem isto ela nasce aberta a anon.
revoke execute on function public.fn_inbox_contagens(uuid,uuid,uuid,uuid,boolean,uuid,uuid[],text[],boolean,text[],text[],uuid[],uuid[],integer) from public, anon;
grant execute on function public.fn_inbox_contagens(uuid,uuid,uuid,uuid,boolean,uuid,uuid[],text[],boolean,text[],text[],uuid[],uuid[],integer) to authenticated, service_role;
notify pgrst, 'reload schema';
