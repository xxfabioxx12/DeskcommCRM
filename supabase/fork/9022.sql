-- ---- leitura dos avisos da Central em conjunto (migration 9022, fork) ----
-- A policy `agent_inbox_items_segue_o_que_aponta` (9793) chamava `fn_aviso_ao_alcance` aviso por aviso, e cada chamada refazia a RLS inteira de `conversations`, `agent_cases` ou `crm_leads`: milhares de avisos abertos passavam do limite de 8 s. Agora os três tipos que somam quase todos os avisos são conferidos em conjunto, com o alcance de quem lê calculado uma vez por consulta. A regra é a mesma, inclusive para contato pessoal, destinatário e ficha apagada; os outros tipos seguem em `fn_aviso_ao_alcance`.
--
-- `case`, e não `or`: garante que cada aviso só pague a consulta do próprio tipo, e que o
-- conjunto de um tipo só seja montado quando existe aviso dele na leitura.
-- `is true`: `ref_id` nulo não pode virar nulo na conta inteira.
-- ponytail: o conjunto é de todas as conversas à vista de quem lê; perto de 150 mil delas (work_mem
-- padrão) ele deixa de caber em hash: trocar por uma leitura que parta dos avisos.
do $$
begin
  drop policy if exists agent_inbox_items_segue_o_que_aponta on public.agent_inbox_items;
  create policy agent_inbox_items_segue_o_que_aponta on public.agent_inbox_items
    as restrictive for select to authenticated
    using (
      (para_user_id is null or para_user_id = (select auth.uid()))
      and case
        when ref_kind = 'conversation' then
          ((organization_id, ref_id) in (select c.organization_id, c.id from public.conversations c)) is true
          or not public.fn_aviso_aponta_para_algo_que_existe(organization_id, ref_kind, ref_id)
        when ref_kind = 'agent_case' then
          ((organization_id, ref_id) in (select k.organization_id, k.id from public.agent_cases k)) is true
          or not public.fn_aviso_aponta_para_algo_que_existe(organization_id, ref_kind, ref_id)
        when ref_kind = 'lead' then
          not public.fn_aviso_de_contato_pessoal(organization_id, ref_kind, ref_id)
          and (
            para_user_id = (select auth.uid())
            or ((organization_id, ref_id) in (select l.organization_id, l.id from public.crm_leads l)) is true
            or not public.fn_aviso_aponta_para_algo_que_existe(organization_id, ref_kind, ref_id))
        else public.fn_aviso_ao_alcance(organization_id, ref_kind, ref_id, para_user_id)
      end);
end
$$;
