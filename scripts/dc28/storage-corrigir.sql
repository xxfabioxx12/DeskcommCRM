-- DC-20261228-01 · CORRIGIR: apaga as 6 cópias de funções do storage que deixam a
-- listagem ambígua (42725). psql -1 -v ON_ERROR_STOP=1 -f este_arquivo, como
-- supabase_admin. Não toca em arquivo, tabela nem dado. Pode rodar de novo.
-- Só apaga se a cópia for exatamente a conhecida (dono e conteúdo) e se as 6
-- originais do serviço de arquivos continuarem lá; senão, aborta sem mudar nada.
set local lock_timeout = '5s';
do $$
declare r record; f record; n int;
begin
  for r in select * from (values
    ('storage.get_size_by_bucket(text,text)', 'fff69abadec02706a3d954cc1f5b016c'),
    ('storage.list_multipart_uploads_with_delimiter(text,text,text,integer,text,text,text)', '49ce9c52d7b436983ac5bdb4efe951d2'),
    ('storage.list_objects_with_delimiter(text,text,text,integer,text,text,text,text,text,timestamp with time zone,text)', '26dbfe4be3da0ca2ee6b3d364066f382'),
    ('storage.search(text,text,integer,integer,integer,text,text,text,text,text)', 'e972959eadc13f9f732baa44d0e3f71a'),
    ('storage.search_by_timestamp(text,text,integer,integer,text,text,text,text,text,text,text)', '049cdc27ee3b78c360d6b63b2a290927'),
    ('storage.search_v2(text,text,integer,integer,text,text,text,text,text,text,timestamp with time zone,text,boolean)', 'eba7c73f2a001a4789f2fc5179583813')
  ) v(assinatura, hash) loop
    select md5(p.prosrc) as hash, pg_get_userbyid(p.proowner) as dono into f
      from pg_proc p where p.oid = to_regprocedure(r.assinatura);
    if not found then
      raise notice 'já não existe: %', r.assinatura;
      continue;
    end if;
    if f.hash <> r.hash or f.dono <> 'supabase_admin' then
      raise exception 'não é a cópia conhecida (dono %, md5 %): %', f.dono, f.hash, r.assinatura;
    end if;
    execute 'drop function ' || r.assinatura;
  end loop;
  select count(*) into n from pg_proc
   where pronamespace = 'storage'::regnamespace and pg_get_userbyid(proowner) = 'supabase_storage_admin'
     and proname in ('get_size_by_bucket', 'list_multipart_uploads_with_delimiter', 'list_objects_with_delimiter',
                     'search', 'search_by_timestamp', 'search_v2');
  if n <> 6 then
    raise exception 'esperava as 6 originais do serviço de arquivos, achei %', n;
  end if;
end $$;
