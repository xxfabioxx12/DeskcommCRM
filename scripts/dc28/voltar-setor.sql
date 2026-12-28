-- DC-20261228-01 · VOLTAR a 9047 (setor). Apaga só a função nova; a de 14 não é tocada.
-- Voltar o app antes. psql -1 -v ON_ERROR_STOP=1 -f este_arquivo, como supabase_admin.
drop function if exists public.fn_inbox_contagens(uuid,uuid[],uuid[],uuid,uuid,uuid,boolean,uuid,uuid[],text[],boolean,text[],text[],uuid[],uuid[],integer);
notify pgrst, 'reload schema';
