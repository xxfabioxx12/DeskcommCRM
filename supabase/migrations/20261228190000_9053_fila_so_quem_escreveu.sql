-- ---- a Fila mostra só quem já escreveu (migration 9053, fork) ----
-- manifest: **Fila só com quem já escreveu (fork).** Campo calculado cliente_ja_escreveu; fn_inbox_contagens aplica quando p_comandos traz 'so_quem_escreveu'. Nenhum dado muda.
-- Regra do dono (28/12): conversa sem dono em que o cliente nunca escreveu não
-- entra na aba Fila nem no número dela. comando_da_conversa não muda.
-- "Escreveu" = last_inbound_at preenchido OU alguma mensagem recebida (reação e
-- histórico importado não preenchem o campo).
-- A marca viaja em p_comandos para a assinatura não mudar: quem não a manda
-- (versão no ar) conta como antes. Banco antes do app.
create or replace function public.cliente_ja_escreveu(public.conversations)
returns boolean
language plpgsql
stable
security invoker
set search_path = public
cost 10
as $fn$
begin
  if $1.last_inbound_at is not null then
    return true;
  end if;
  return exists (select 1 from public.messages m
                  where m.conversation_id = $1.id
                    and m.organization_id = $1.organization_id
                    and m.direction = 'inbound');
end
$fn$;

revoke execute on function public.cliente_ja_escreveu(public.conversations) from public, anon;
grant execute on function public.cliente_ja_escreveu(public.conversations) to authenticated, service_role;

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
), sem_data as materialized (
  -- Mesma regra de cliente_ja_escreveu, para quem não tem a data: numa consulta
  -- só, porque uma por conversa custava 4x a contagem (ensaio no CI).
  select c.id from public.conversations c
   where 'so_quem_escreveu' = any(p_comandos)
     and c.organization_id = p_org
     and c.last_inbound_at is null
     and exists (select 1 from public.messages m
                  where m.conversation_id = c.id
                    and m.organization_id = p_org
                    and m.direction = 'inbound')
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
      or c.id = any(p_participadas) as minha,
    -- Só quem pede a regra (o app novo) paga e aplica; a chamada de antes conta igual.
    'so_quem_escreveu' <> all(p_comandos)
      or c.last_inbound_at is not null
      or c.id in (select s.id from sem_data s) as na_fila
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
                       and b.na_fila and b.comando = any(p_comandos)) as n_fila,
    -- O mapa por fila não herda o setor da URL (o `semOFiltroDaTela` de antes).
    count(*) filter (where not b.pessoal_excluida and b.do_atendente and b.pref_ok
                       and b.na_fila and b.comando = any(p_comandos)) as n_fila_mapa,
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

create or replace function public.fn_inbox_contagens(
  p_org uuid,
  p_bloqueados uuid[],
  p_canais uuid[],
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
), sem_data as materialized (
  -- Mesma regra de cliente_ja_escreveu, para quem não tem a data: numa consulta
  -- só, porque uma por conversa custava 4x a contagem (ensaio no CI).
  select c.id from public.conversations c
   where 'so_quem_escreveu' = any(p_comandos)
     and c.organization_id = p_org
     and c.last_inbound_at is null
     and exists (select 1 from public.messages m
                  where m.conversation_id = c.id
                    and m.organization_id = p_org
                    and m.direction = 'inbound')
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
      or c.id = any(p_participadas) as minha,
    -- Só quem pede a regra (o app novo) paga e aplica; a chamada de antes conta igual.
    'so_quem_escreveu' <> all(p_comandos)
      or c.last_inbound_at is not null
      or c.id in (select s.id from sem_data s) as na_fila
  from public.conversations c
  cross join acesso
  left join pessoais p on p.contact_id = c.contact_id
  left join auto a on a.channel_session_id = c.channel_session_id
  where c.organization_id = p_org
    and (p_canal is null or c.channel_session_id = p_canal)
    and (not p_so_nao_lidas or c.unread_count_for_assignee > 0)
    and (coalesce(array_length(p_desativados, 1), 0) = 0
         or not (c.channel_session_id = any(p_desativados)))
    -- O recorte de setor da lista (predicadoDoSetor): número bloqueado só conta
    -- se a conversa é minha ou fui convidado.
    and (coalesce(cardinality(p_bloqueados), 0) = 0
         or c.channel_session_id is null
         or not (c.channel_session_id = any(p_bloqueados))
         or c.assigned_to_user_id = p_usuario
         or c.id = any(p_participadas))
    -- O setor escolhido na tela: nulo = todos; lista vazia = nenhum.
    and (p_canais is null or c.channel_session_id = any(p_canais))
), agregado as (
  select
    grouping(b.sector_id) = 1 as total,
    b.sector_id,
    count(*) filter (where not b.pessoal_excluida and b.do_setor and b.do_atendente and b.pref_ok
                       and b.na_fila and b.comando = any(p_comandos)) as n_fila,
    -- O mapa por fila não herda o setor da URL (o `semOFiltroDaTela` de antes).
    count(*) filter (where not b.pessoal_excluida and b.do_atendente and b.pref_ok
                       and b.na_fila and b.comando = any(p_comandos)) as n_fila_mapa,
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

notify pgrst, 'reload schema';
