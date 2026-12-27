-- manifest: **Fork NODZ: tráfego dos links por página.** A análise soma e filtra também pelo `utm_content`, que já era gravado em cada clique. Só recria uma função de leitura.
-- ---- tráfego dos links separado por página (migration 9032, fork) ----
-- As páginas mandam a página de onde veio o clique em `utm_content`. O dado já era
-- gravado; a análise passa a somar e filtrar por ele (eixo `conteudo`).
-- A análise de tráfego: todos os cortes da tela sobre os MESMOS acessos filtrados.
-- p_filtros: produto, campanha, conteudo, origem, link, telefone, setor, grupo ('' = sem valor).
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
       and (not p_filtros ? 'conteudo' or coalesce(c.utm_content, '') = p_filtros->>'conteudo')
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
    select c.id, c.link_id, c.origem, c.utm_campaign, c.utm_content, c.telefone, c.contact_id, c.conversa_prova,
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
    union all select 'conteudo', coalesce(utm_content, ''), count(*) from h group by 2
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
        ('origem', coalesce(d.origem, '')), ('campanha', coalesce(d.utm_campaign, '')), ('conteudo', coalesce(d.utm_content, '')),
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
revoke all on function public.fn_rodizio_trafego(uuid, timestamptz, timestamptz, jsonb, boolean, boolean) from public, anon, authenticated;
grant execute on function public.fn_rodizio_trafego(uuid, timestamptz, timestamptz, jsonb, boolean, boolean) to service_role;

notify pgrst, 'reload schema';
