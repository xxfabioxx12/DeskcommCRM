==> supabase/migrations/20260903000000_0206_contact_ai_authorization.sql <==
--
-- ## O defeito
--
-- O DeskcommCRM responde `allow by default`: publicou agente para a sessão de
-- WhatsApp, a IA atende TODO mundo que mandar mensagem — não há gate de
-- elegibilidade em lugar nenhum. `lib/channels/pos-entrada.ts` emite
-- `ai_agent.dispatch_requested` para todo inbound novo; `lib/agent-engine/edge/
-- crm/drain.ts` só checa se existe agente publicado para a sessão. Num número
-- que também é o WhatsApp pessoal/comercial do dono — clientes atuais,
-- fornecedores, contatos pessoais, conversas antigas —, isso é a IA assumindo
-- conversa que era de gente.
--
-- ## A correção
--
-- Gate OPT-IN por canal: `channel_sessions.metadata.ai_gate = 'allowlist'`
-- (ausente / `'open'` = comportamento de hoje, nenhum self-hoster afetado). Com
-- o gate ligado, a IA só responde quando o CONTATO está explicitamente
-- autorizado — e é isso que estas duas colunas guardam.
--
--   ai_authorized_at      quando a autorização foi concedida (NULL = não autorizado)
--   ai_authorized_reason  de onde veio: 'respondi:<form>:<submission>',
--                         'campanha:<id>', 'automacao:<rule>', 'retomada_manual'
--
-- Contact-level, como `force_human` (a trava oposta): a elegibilidade é sobre
-- "esta pessoa é um lead que podemos abordar automaticamente", não sobre um
-- thread. Uma janela de validade (`AI_ALLOWLIST_TTL_DAYS`, default 21) impede
-- que submissão antiga reative a IA meses depois — o turno autorizado renova o
-- carimbo enquanto a conversa está viva.
--
-- Aditiva e idempotente: colunas anuláveis, sem default, sem constraint. Nenhuma
-- linha existente passa a violar nada; o `update.sh` de um clone não quebra. RLS
-- é row-level e já cobre `contacts` (`tenant_isolation_contacts_all`) — coluna
-- nova não precisa de policy.

alter table public.contacts
  add column if not exists ai_authorized_at timestamptz;

alter table public.contacts
  add column if not exists ai_authorized_reason text;

comment on column public.contacts.ai_authorized_at is
  'Elegibilidade da IA (gate opt-in channel_sessions.metadata.ai_gate=allowlist): quando o contato foi autorizado a ser atendido automaticamente. NULL = não autorizado, a IA não responde. Renovado a cada turno autorizado enquanto a conversa está viva.';

comment on column public.contacts.ai_authorized_reason is
  'Origem da autorização de IA: respondi:<form>:<submission> | campanha:<id> | automacao:<rule> | retomada_manual.';

notify pgrst, 'reload schema';

==> supabase/migrations/20261227180000_9030_visitante_que_volta.sql <==
-- ---- quem volta fala com o mesmo número (migration 9030, fork) ----
-- O link anda a fila a cada clique, e quem clicava de novo caía em outro vendedor.
-- O navegador passa a lembrar por `fixar_dias` qual número recebeu a pessoa (cookie
-- com o telefone do vendedor, nada do cliente). Se o número saiu da fila, a pessoa
-- segue para o próximo. `retorno` marca o clique que não gastou a vez de ninguém.
alter table public.ad_rodizio_grupos add column if not exists fixar_dias integer not null default 30;
do $fixar$
begin
  if not exists (select 1 from pg_constraint where conname = 'ad_rodizio_grupos_fixar_dias') then
    alter table public.ad_rodizio_grupos add constraint ad_rodizio_grupos_fixar_dias check (fixar_dias between 0 and 365);
  end if;
end
$fixar$;
alter table public.ad_rodizio_acessos add column if not exists retorno boolean not null default false;

-- O telefone lembrado, se ainda pode receber deste grupo; senão, nada. O valor vem do
-- navegador: por isso só vale quem está na fila agora.
create or replace function public.fn_rodizio_numero_de_quem_volta(p_grupo uuid, p_telefone text)
returns text
language sql stable security definer set search_path = public as $$
  select n.telefone
    from public.ad_rodizio_grupos g
    cross join lateral public.fn_rodizio_grupo_numeros(g.id) n
   where g.id = p_grupo and g.ativo and g.fixar_dias > 0 and n.disponivel and n.telefone = p_telefone
     and (g.modo = 'igual' or n.peso > 0)
   limit 1;
$$;
revoke all on function public.fn_rodizio_numero_de_quem_volta(uuid, text) from public, anon, authenticated;
grant execute on function public.fn_rodizio_numero_de_quem_volta(uuid, text) to service_role;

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
           -- Quem voltou não passou pela fila: fora da conta do equilíbrio.
           count(*) filter (where not retorno and criado_em >= now() - interval '24 hours') as dia,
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
        'auto_incluir', g.auto_incluir, 'pular_caidos', g.pular_caidos, 'fixar_dias', g.fixar_dias,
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
revoke all on function public.fn_rodizio_estado(uuid) from public, anon, authenticated;
grant execute on function public.fn_rodizio_estado(uuid) to service_role;

notify pgrst, 'reload schema';
