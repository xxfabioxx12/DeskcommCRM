-- ---- comando_da_conversa guarda o plano (migration 9035, fork) ----
-- manifest: **comando_da_conversa em plpgsql (fork).** Mesma regra; guarda o plano em vez de planejar a cada linha.
-- Mesma regra, em plpgsql: função `sql` que não pode ser embutida é planejada a
-- cada linha. Sem mudança de assinatura nem de permissão.
create or replace function public.fn_org_tem_automatico(p_organization_id uuid)
returns boolean language plpgsql stable set search_path = public as $$
begin
  return exists (select 1 from public.ai_agents a
                  where a.organization_id = p_organization_id and a.archived_at is null
                    and a.paused_at is null and a.published_version_id is not null);
end
$$;

create or replace function public.comando_da_conversa(public.conversations)
returns text language plpgsql stable security definer set search_path = public as $comando$
declare
  c alias for $1;
  v_comando text;
begin
  v_comando := public.fn_comando_da_conversa(c.status, c.assigned_to_user_id, c.bot_silenced_until,
    c.contato_trava_humano, false, now(), coalesce(c.is_group, false));
  if v_comando <> 'automatico' then return v_comando; end if;
  if not public.fn_org_tem_automatico(c.organization_id) then return 'ninguem'; end if;
  if not coalesce(public.fn_automatico_da_conversa(c.organization_id, c.channel_session_id, c.contact_id), false)
    then return 'aguardando'; end if;
  return 'automatico';
end
$comando$;
