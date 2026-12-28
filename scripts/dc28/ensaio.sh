#!/usr/bin/env bash
# Ensaio DC-20261228-01: volta da 9047, imagem anterior reaplicando o baseline e
# app novo sem a 9047. Banco e PostgREST descartáveis. Só dados inventados.
set -uo pipefail
ORG=90479047-0000-4000-8000-000000000001
USU=90479047-1111-4000-8000-000000000001
M9034=supabase/migrations/20261228120000_9034_contagens_do_inbox_por_conjunto.sql
M9047=supabase/migrations/20261228130000_9047_contagens_no_recorte_de_setor.sql
git show 2aa521d9a:supabase/baseline.sql > /tmp/base_antiga.sql
git show a3f79fd1d:supabase/baseline.sql > /tmp/base_com_9034.sql
FALHOU=0
ok() { if [ "$2" = "$3" ]; then echo "PASSOU | $1 | $3"; else echo "DIFERENTE | $1 | esperado=$2 veio=$3"; FALHOU=1; fi; }

docker run -d --name pg --network host -e POSTGRES_HOST_AUTH_METHOD=trust pgvector/pgvector:pg17 >/dev/null
for _ in $(seq 60); do docker exec pg psql -h 127.0.0.1 -U postgres -c 'select 1' >/dev/null 2>&1 && break; sleep 1; done
q() { docker exec -i pg psql -U "${U:-postgres}" -d "${D:-postgres}" -qtA -v ON_ERROR_STOP=1 "$@"; }
awk '/prelude: stubs/{p=1} p&&/^psql_install <<.SQL.$/{f=1;next} f&&/^SQL$/{exit} f' scripts/test-db.sh > /tmp/prelude.sql

# Molde: como produção antes de hoje (base), com a fn de contagens do supabase_admin.
q -c 'create database molde'
D=molde q -f - < /tmp/prelude.sql >/dev/null
D=molde q -f - < /tmp/base_antiga.sql >/dev/null 2>/tmp/base.err || { cat /tmp/base.err; exit 1; }
D=molde q <<SQL
create role supabase_admin superuser login;
do \$\$ begin
  if not exists (select 1 from pg_roles where rolname = 'authenticator') then create role authenticator noinherit login; end if;
end \$\$;
alter role authenticator login;
grant anon, authenticated, service_role to authenticator;
alter default privileges for role supabase_admin in schema public grant execute on functions to postgres, anon, authenticated, service_role;
do \$\$ declare r regprocedure; begin
  for r in select oid::regprocedure from pg_proc where proname = 'fn_inbox_contagens' loop
    execute format('alter function %s owner to supabase_admin', r);
    execute format('revoke execute on function %s from postgres', r);
    execute format('set local role supabase_admin');
    execute format('grant execute on function %s to postgres', r);
    execute format('reset role');
  end loop;
end \$\$;
SQL
novo_banco() { D=template1 q -c 'drop database if exists ensaio with (force)' -c 'create database ensaio template molde'; export D=ensaio; }
aplicar() { U=supabase_admin q -1 -f - < "$1" >/dev/null 2>/tmp/ap.err || { echo "ERRO ao aplicar $1: $(tail -2 /tmp/ap.err)"; return 1; }; }
reaplicar_como_update() { docker exec -i pg psql -U postgres -d "$D" -q -f - < "$1" >/dev/null 2>/tmp/re.err; echo "  (reaplicado $1; linhas com ERROR: $(grep -c ERROR /tmp/re.err))"; grep ERROR /tmp/re.err | head -3; }
foto() { q -c "select coalesce(string_agg(pronargs||' args dono='||pg_get_userbyid(proowner)||' md5='||md5(prosrc)||' acl='||(select string_agg(x::text, ',' order by x::text) from unnest(proacl) x), ' ;; ' order by pronargs),'') from pg_proc where proname='fn_inbox_contagens'"; }
quantas() { q -c "select string_agg(pronargs::text, '+' order by pronargs) from pg_proc where proname='fn_inbox_contagens'"; }
chamada_sql_antiga() { q -c "select public.fn_inbox_contagens(p_org => '$ORG', p_usuario => '$USU')->>'all'" 2>&1 | grep -oE "^[0-9]+$|is not unique|does not exist" | head -1; }

# --- PostgREST (o caminho do app) ---
SEGREDO=$(openssl rand -hex 32)
b64() { openssl base64 -A | tr '+/' '-_' | tr -d '='; }
CAB=$(printf '{"alg":"HS256","typ":"JWT"}' | b64); COR=$(printf '{"role":"authenticated","sub":"%s"}' $USU | b64)
JWT="$CAB.$COR.$(printf '%s.%s' "$CAB" "$COR" | openssl dgst -sha256 -hmac "$SEGREDO" -binary | b64)"
postgrest() {
  docker rm -f rest >/dev/null 2>&1
  docker run -d --name rest --network host -e PGRST_DB_URI="postgres://authenticator@127.0.0.1:5432/$D" \
    -e PGRST_DB_SCHEMAS=public -e PGRST_DB_ANON_ROLE=anon -e PGRST_JWT_SECRET="$SEGREDO" postgrest/postgrest:v14.1 >/dev/null
  for _ in $(seq 60); do curl -sf -o /dev/null http://127.0.0.1:3000/ && break; sleep 1; done
}
ANTIGO='"p_org":"'$ORG'","p_canal":null,"p_setor":null,"p_atendente":null,"p_so_nao_lidas":false,"p_usuario":"'$USU'","p_participadas":[],"p_comandos":["aguardando","ninguem"],"p_prefiltro":true,"p_encerrados":["closed","archived","resolved"],"p_terminais":["closed","archived"],"p_desativados":[],"p_setores":[],"p_teto":100'
BLOQ='"p_bloqueados":["90479047-2222-4000-8000-000000000001"]'
CANAIS='"p_canais":[]'
rpc() { local r; r=$(curl -s -w ' %{http_code}' -H "Authorization: Bearer $JWT" -H 'Content-Type: application/json' -d "{$1}" http://127.0.0.1:3000/rpc/fn_inbox_contagens); echo "${r##* } $(echo "$r" | grep -oE 'PGRST[0-9]+' | head -1)" | sed 's/ $//'; }
tres_chamadas() { echo "antiga=[$(rpc "$ANTIGO")] nova_com_bloqueados=[$(rpc "$ANTIGO,$BLOQ")] nova_com_canais=[$(rpc "$ANTIGO,$CANAIS")]"; }

echo "=== 1. aplicar, voltar, aplicar de novo (supabase_admin, -1)"
novo_banco
aplicar $M9034; S0=$(foto); echo "com a 9034: $S0"
aplicar $M9047; S1=$(foto); echo "com a 9047: $S1"
aplicar scripts/dc28/voltar-setor.sql; S2=$(foto)
ok "depois da volta: igual ao de antes (dono, md5, permissões)" "$S0" "$S2"
aplicar $M9047; ok "aplicada de novo: igual à 1a vez" "$S1" "$(foto)"
ok "uma única fn_inbox_contagens" "16" "$(quantas)"

echo "=== 3. app novo com o banco SEM a 9047"
novo_banco; aplicar $M9034; postgrest
echo "PostgREST $(docker logs rest 2>&1 | grep -oiE 'PostgREST [0-9.]+' | head -1)"
ok "sem 9047" "antiga=[200] nova_com_bloqueados=[404 PGRST202] nova_com_canais=[404 PGRST202]" "$(tres_chamadas)"
aplicar $M9047; sleep 3
ok "com 9047 (app velho e novo)" "antiga=[200] nova_com_bloqueados=[200] nova_com_canais=[200]" "$(tres_chamadas)"

for BASE in /tmp/base_antiga.sql /tmp/base_com_9034.sql; do
  echo "=== 2. 9047 no banco e imagem anterior reaplica $BASE"
  novo_banco; aplicar $M9034; aplicar $M9047
  reaplicar_como_update $BASE
  ok "assinaturas" "14+16" "$(quantas)"
  ok "chamada antiga em SQL" "is not unique" "$(chamada_sql_antiga)"
  postgrest
  echo "PostgREST: $(tres_chamadas)"
  echo "-- conserto: tirar a de 16"
  q -c "drop function public.fn_inbox_contagens(uuid,uuid,uuid,uuid,boolean,uuid,uuid[],text[],boolean,text[],text[],uuid[],uuid[],integer,uuid[],uuid[])" -c "notify pgrst, 'reload schema'"; sleep 3
  ok "assinaturas depois do conserto" "14" "$(quantas)"
  echo "PostgREST depois do conserto: $(tres_chamadas)"
done

echo "=== 2b. ordem segura: voltar a 9047 ANTES de reaplicar"
novo_banco; aplicar $M9034; aplicar $M9047; aplicar scripts/dc28/voltar-setor.sql; reaplicar_como_update /tmp/base_antiga.sql
ok "assinaturas" "14" "$(quantas)"
postgrest; echo "PostgREST: $(tres_chamadas)"

echo "=== 4. VARIANTE (não commitada no ramo): 14 e 16 convivem, parâmetros novos obrigatórios"
novo_banco; aplicar $M9034; aplicar scripts/dc28/variante.sql
AMBOS="$ANTIGO,$BLOQ,\"p_canais\":null"
variante() { echo "antiga=[$(rpc "$ANTIGO")] nova_com_os_dois=[$(rpc "$AMBOS")]"; }
postgrest
ok "variante no ar" "antiga=[200] nova_com_os_dois=[200]" "$(variante)"
reaplicar_como_update /tmp/base_antiga.sql; q -c "notify pgrst, 'reload schema'"; sleep 3
ok "variante + imagem antiga reaplicando" "antiga=[200] nova_com_os_dois=[200]" "$(variante)"
ok "assinaturas" "14+16" "$(quantas)"

echo "=== FIM: diferentes do esperado=$FALHOU"
