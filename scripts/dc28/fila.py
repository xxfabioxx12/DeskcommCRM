"""DC-20261228-01 · 9053: custo da Fila (lista e contagem) antes x depois, com RLS
(atendente e admin), e ensaio da volta. Banco descartável, dados inventados."""
import base64, hashlib, hmac, json, os, re, secrets, subprocess, time, urllib.parse, urllib.request

import faulthandler
faulthandler.dump_traceback_later(20 * 60, exit=True)  # se prender, mostra onde
T0 = time.time()
def etapa(x): print(f"[{time.time() - T0:7.1f}s] {x}", flush=True)
ORG = "90490000-0000-4000-8000-000000000001"
USU = "90490000-1111-4000-8000-000000000001"
SEGREDO = secrets.token_hex(32)

def run(*a, entrada=None):
    return subprocess.run(a, input=entrada, capture_output=True, text=True)

def sql(s, parar=True):
    r = run("docker", "exec", "-i", "pg", "psql", "-U", "postgres", "-qtA", "-v", f"ON_ERROR_STOP={int(parar)}", "-f", "-", entrada=s)
    if r.returncode and parar:
        raise SystemExit(r.stderr[-2000:])
    return r.stdout.strip()

run("docker", "run", "-d", "--name", "pg", "--network", "host", "--shm-size=512m", "-e", "POSTGRES_HOST_AUTH_METHOD=trust",
    "pgvector/pgvector:pg17", "-c", "shared_buffers=128MB", "-c", "jit=off", "-c", "shared_preload_libraries=auto_explain",
    "-c", "auto_explain.log_min_duration=0", "-c", "auto_explain.log_analyze=on", "-c", "auto_explain.log_buffers=on")
for _ in range(60):
    if run("docker", "exec", "pg", "psql", "-h", "127.0.0.1", "-U", "postgres", "-c", "select 1").returncode == 0:
        break
    time.sleep(1)

fonte = open("scripts/test-db.sh").read()
prelude = fonte[fonte.index("prelude: stubs"):]
prelude = prelude[prelude.index("psql_install <<'SQL'\n") + 21:]
sql("set auto_explain.log_min_duration = -1;\n" + prelude[: prelude.index("\nSQL\n")])
sql("set auto_explain.log_min_duration = -1;\n" + subprocess.run(["git","show","740a37e7e:supabase/baseline.sql"],capture_output=True,text=True,check=True).stdout)

canais = []  # (n, portão, agente, conversas na fila)
for n in range(1, 30):
    if n <= 16: canais.append((n, True, False, 1924 // 16 + (1 if n <= 1924 % 16 else 0)))
    elif n == 17: canais.append((n, True, True, 100))
    elif n <= 21: canais.append((n, False, True, 43))
    elif n == 22: canais.append((n, False, False, 3 + 19))
    else: canais.append((n, n <= 26, False, 0))
S = lambda n: f"90490000-2222-4000-8000-{n:012d}"
seed = [f"""set auto_explain.log_min_duration = -1;
insert into auth.users (id, email) values ('{USU}', 'explain@invariant.test');
insert into public.organizations (id, slug, legal_name, display_name) values ('{ORG}', 'inv-9049', 'Inv', 'Inv');
insert into public.user_organizations (user_id, organization_id, role, accepted_at) values ('{USU}', '{ORG}', 'manager', now());"""]
for n, portao, agente, _ in canais:
    meta = '{"ai_gate":"allowlist","ai_gate_mode":"pre_go_live"}' if portao else '{"ai_gate":"open"}'
    seed.append(f"insert into public.channel_sessions (id, organization_id, provider, waha_session_name, webhook_secret_encrypted, status, display_name, metadata) values ('{S(n)}','{ORG}','waha','inv9049-{n}','\\x00'::bytea,'WORKING','Inv {n}','{meta}'::jsonb);")
    if agente:
        a, v = f"90490000-aaaa-4000-8000-{n:012d}", f"90490000-bbbb-4000-8000-{n:012d}"
        seed.append(f"""insert into public.ai_agents (id, organization_id, name, system_prompt) values ('{a}','{ORG}','Inv {n}','x');
insert into public.ai_agent_versions (id, organization_id, agent_id, version_number, system_prompt, provider, model, channel_session_id, status) values ('{v}','{ORG}','{a}',1,'x','anthropic','m','{S(n)}','published');
update public.ai_agents set published_version_id='{v}' where id='{a}';""")
for ini in range(1, 105001, 2000):  # em lotes: o gatilho do telefone trava um por linha
    seed.append(f"insert into public.contacts (id, organization_id, display_name, phone_number) select ('90490000-4444-4000-8000-'||lpad(i::text,12,'0'))::uuid, '{ORG}', 'Inv '||i, '+55119'||lpad(i::text,8,'0') from generate_series({ini},{ini+1999 if ini+1999 < 105000 else 105000}) i;")
base = 0
for n, _, _, fila in canais:
    if not fila: continue
    seed.append(f"insert into public.conversations (organization_id, contact_id, channel_session_id, status) select '{ORG}', ('90490000-4444-4000-8000-'||lpad((({base}+i)*31)::text,12,'0'))::uuid, '{S(n)}', 'open' from generate_series(1,{fila}) i;")
    base += fila
seed.append(f"""insert into public.conversations (organization_id, contact_id, channel_session_id, status, assigned_to_user_id)
 select '{ORG}', ('90490000-4444-4000-8000-'||lpad((({base}+i)*31)::text,12,'0'))::uuid, '{S(1)}', case when i%3=0 then 'claimed' else 'closed' end, case when i%3=0 then '{USU}'::uuid end from generate_series(1,{3214-base}) i;""")
sql("\n".join(seed))
ADM, ATE = USU, "90490000-1111-4000-8000-000000000002"
sql(f"""set auto_explain.log_min_duration = -1;
insert into auth.users (id, email) values ('{ATE}', 'atendente@invariant.test');
insert into public.user_organizations (user_id, organization_id, role, accepted_at) values ('{ATE}', '{ORG}', 'agent', now());
update public.user_organizations set role='admin' where user_id='{ADM}';
insert into public.messages (organization_id, conversation_id, channel_session_id, contact_id, type, direction, body, sent_at)
 select c.organization_id, c.id, c.channel_session_id, c.contact_id, 'text', case when g%2=0 then 'inbound' else 'outbound' end, 'x', now() - g*interval '1 hour'
   from public.conversations c, generate_series(1,8) g where c.organization_id='{ORG}';""")
# como em produção: 632 abertas sem dono sem data de entrada (e sem espera); 2 delas com reação
sql(f"""set auto_explain.log_min_duration = -1;
with o as (select id, row_number() over (order by md5(id::text)) r from public.conversations where organization_id='{ORG}')
update public.conversations c set last_message_at = now() - (o.r * interval '7 minutes'), last_inbound_at = now() - interval '1 day',
  awaiting_since = now() - (((o.r*13) % 3214) * interval '11 minutes') from o where o.id=c.id;
create temp table nunca as select id, row_number() over (order by md5(id::text||'x')) r from public.conversations
  where organization_id='{ORG}' and assigned_to_user_id is null and status='open' order by md5(id::text||'x') limit 632;
delete from public.messages m using nunca n where m.conversation_id=n.id and m.direction='inbound' and n.r > 2;
update public.conversations c set awaiting_since = null, last_inbound_at = null from nunca n where n.id=c.id;
delete from public.messages m using nunca n where m.conversation_id=n.id and m.direction='outbound' and m.sent_at < now() - interval '6 hours 30 minutes';""")
sql(f"""set auto_explain.log_min_duration = -1;
update public.conversations set last_inbound_at = null, awaiting_since = null where id in (
  select id from public.conversations where organization_id='{ORG}' and status='closed' order by id limit 25);""")
# dono da função como em produção
sql("""set auto_explain.log_min_duration = -1;
create role supabase_admin superuser login;
do $$ declare r regprocedure; begin
  for r in select oid::regprocedure from pg_proc where proname='fn_inbox_contagens' loop
    execute format('alter function %s owner to supabase_admin', r);
  end loop; end $$;
do $$ begin if not exists (select 1 from pg_roles where rolname='authenticator') then create role authenticator noinherit login; end if; end $$;
alter role authenticator login; grant anon, authenticated, service_role to authenticator;""")
sql("set auto_explain.log_min_duration = -1;\nvacuum analyze;")
run("docker", "run", "-d", "--name", "rest", "--network", "host", "-e", "PGRST_DB_URI=postgres://authenticator@127.0.0.1:5432/postgres",
    "-e", "PGRST_DB_SCHEMAS=public", "-e", "PGRST_DB_ANON_ROLE=anon", "-e", f"PGRST_JWT_SECRET={SEGREDO}", "postgrest/postgrest:v14.1")
b64 = lambda b: base64.urlsafe_b64encode(b).rstrip(b"=").decode()
def jwt(u):
    cab = b64(b'{"alg":"HS256","typ":"JWT"}') + "." + b64(json.dumps({"role": "authenticated", "sub": u}).encode())
    return cab + "." + b64(hmac.new(SEGREDO.encode(), cab.encode(), hashlib.sha256).digest())
TOKENS = {"admin": jwt(ADM), "atendente": jwt(ATE)}
QUEM = {"admin": ADM, "atendente": ATE}

def chamar(quem, caminho, corpo=None, cab=None, metodo=None):
    h = {"Authorization": f"Bearer {TOKENS[quem]}", "Content-Type": "application/json", **(cab or {})}
    req = urllib.request.Request("http://127.0.0.1:3000/" + caminho, data=corpo and json.dumps(corpo).encode(), headers=h, method=metodo)
    for tentativa in range(60):
        try:
            with urllib.request.urlopen(req, timeout=120) as r:
                txt = r.read()
                return r.status, (json.loads(txt) if txt else None), r.headers.get("Content-Range")
        except urllib.error.HTTPError as e:
            if e.code == 503 and tentativa < 59:
                time.sleep(2); continue
            return e.code, e.read().decode()[:200], None
        except OSError:
            time.sleep(1)
    raise SystemExit("PostgREST não respondeu")

def medir(quem, caminho, corpo=None, cab=None, metodo=None):
    tempos = []
    for _ in range(5):
        antes = len(run("docker", "logs", "pg").stderr)
        st, dados, faixa = chamar(quem, caminho, corpo, cab, metodo)
        if st >= 300:
            raise SystemExit(f"{st} {dados}")
        time.sleep(0.4)
        novo = run("docker", "logs", "pg").stderr[antes:]
        # o pedido do app é o plano mais demorado do trecho (os de dentro das funções são parte dele)
        tempos.append(max(float(x) for x in re.findall(r"duration: ([\d.]+) ms", novo)))
    return sorted(tempos)[2], dados, faixa

COLS = """id,organization_id,contact_id,channel_session_id,channel,status,status_changed_at,service_revision,service_closed_at,
service_started_at,current_demanda_id,assigned_to_user_id,assigned_to_user_name,assignee_kind,assigned_at,last_inbound_at,awaiting_since,
last_outbound_at,last_message_at,last_message_preview,unread_count_for_assignee,is_group,group_chat_id,tags,metadata,snooze_until,
sector_id,created_at,updated_at,bot_silenced_until,last_handoff_at,last_handoff_reason,comando_da_conversa,automatico_da_conversa,
usable_for_rag,contacts:contact_id(id,display_name,name,address_book_name,phone_number,is_anonymized,tags,is_blocked,is_personal,
personal_owner_user_id,contact_type,avatar_storage_path,force_human),
channel_sessions:channel_session_id(phone_number,display_name,provider,social_platform:metadata->>social_platform)""".replace("\n", "")
FILTRO = [("organization_id", f"eq.{ORG}"), ("contato_pessoal", "eq.false"), ("comando_da_conversa", "in.(aguardando,ninguem)"),
          ("assigned_to_user_id", "is.null"), ("status", "not.in.(closed,archived,resolved)")]
ORDEM = [("select", COLS), ("order", "awaiting_since.asc.nullslast,id.asc"), ("limit", "51")]
ZERO = "00000000-0000-0000-0000-000000000000"
url = lambda p: "conversations?" + urllib.parse.urlencode(p)

def argumentos(quem, marca, dezesseis):
    a = dict(p_org=ORG, p_canal=None, p_setor=None, p_atendente=None, p_so_nao_lidas=False, p_usuario=QUEM[quem], p_participadas=[],
             p_comandos=["aguardando", "ninguem"] + (["so_quem_escreveu"] if marca else []), p_prefiltro=True,
             p_encerrados=["closed", "archived", "resolved"], p_terminais=["closed", "archived"], p_desativados=[], p_setores=[], p_teto=100)
    if dezesseis:
        a.update(p_bloqueados=[], p_canais=None)
    return a

def rodada(fase, novo_app):
    etapa(fase)
    print(f"\n=== {fase} (app {'novo' if novo_app else 'velho'})")
    saida = {}
    extra = [("cliente_ja_escreveu", "eq.true")] if novo_app else []
    for quem in ("admin", "atendente"):
        base = FILTRO + extra
        todas = chamar(quem, url(base + [("select", "id,awaiting_since"), ("order", "awaiting_since.asc.nullslast,id.asc"), ("limit", "5000")]))[1]
        cheias = [x for x in todas if x["awaiting_since"]]
        def pagina(nome, p):
            ms, d, _ = medir(quem, url(base + ORDEM + p))
            print(f"{quem:9} {nome:38} {ms:8.1f} ms  linhas={len(d)}")
        pagina("lista 1a pagina", [])
        for nome, l in [("lista 2a pagina", todas[50]), ("lista perto do fim (faltam 20)", cheias[-21])]:
            v, c = l["awaiting_since"], l["id"]
            pagina(nome, [("awaiting_since", f"gte.{v}"), ("or", f"(awaiting_since.gt.{v},and(awaiting_since.eq.{v},id.gt.{c}))")])
        pagina("lista 2o pedido (sem espera)", [("awaiting_since", "is.null"), ("id", f"gt.{ZERO}")])
        ms, _, faixa = medir(quem, url(base + [("select", "id")]), cab={"Prefer": "count=exact"}, metodo="HEAD")
        print(f"{quem:9} {'contagem por consulta (etiqueta)':38} {ms:8.1f} ms  total={faixa.split('/')[-1]}")
        for dz in (False, True):
            ms, d, _ = medir(quem, "rpc/fn_inbox_contagens", argumentos(quem, novo_app, dz))
            print(f"{quem:9} {'fn_inbox_contagens ' + ('16' if dz else '14'):38} {ms:8.1f} ms  fila={d['fila']} automatico={d['automatico']} all={d['all']}")
            saida[(quem, dz)] = d
        saida[(quem, "lista")] = len(todas)
    return saida

falhou = []
def ok(nome, esperado, veio):
    bom = esperado == veio
    print(("PASSOU    " if bom else "DIFERENTE ") + f"| {nome} | {veio}" + ("" if bom else f" | esperado={esperado}"))
    if not bom: falhou.append(nome)

def foto():
    return sql("set auto_explain.log_min_duration=-1;\nselect coalesce(string_agg(pronargs||' dono='||pg_get_userbyid(proowner)||' md5='||md5(prosrc)||' acl='||(select string_agg(x::text,',' order by x::text) from unnest(proacl) x), ' ;; ' order by pronargs),'') from pg_proc where proname='fn_inbox_contagens';")
def campo():
    return sql("set auto_explain.log_min_duration=-1;\nselect count(*) from pg_proc where proname='cliente_ja_escreveu';")
def aplicar(arq):
    r = run("docker", "exec", "-i", "pg", "psql", "-U", "supabase_admin", "-d", "postgres", "-q", "-1", "-v", "ON_ERROR_STOP=1", "-f", "-",
            entrada="set auto_explain.log_min_duration = -1;\n" + open(arq).read())
    if r.returncode: raise SystemExit(f"{arq}: {r.stderr[-800:]}")
    time.sleep(3)

M = "supabase/migrations/20261228190000_9053_fila_so_quem_escreveu.sql"
V = "scripts/dc28/voltar-fila.sql"
print("versão:", sql("set auto_explain.log_min_duration=-1;\nshow server_version;"))
F0 = foto(); print("antes:", F0)
antes = rodada("ANTES da 9053", False)
I = "supabase/migrations/20261228185000_9065_indice_mensagens_recebidas.sql"
IDX = "idx_messages_recebidas_por_conversa"
def psql_solto(arq):  # sem -1: concurrently não roda em transação
    r = run("docker", "exec", "-i", "pg", "psql", "-U", "supabase_admin", "-d", "postgres", "-qtA", "-v", "ON_ERROR_STOP=1", "-f", "-",
            entrada="set auto_explain.log_min_duration = -1;\n" + open(arq).read())
    if r.returncode: raise SystemExit(f"{arq}: {r.stderr[-800:]}")
    return r.stdout.strip()
def indice():
    return sql(f"set auto_explain.log_min_duration=-1;\nselect coalesce(max(indisvalid::text||' '||pg_relation_filenode(indexrelid)),'sem índice') from pg_index where indexrelid=to_regclass('public.{IDX}');")
etapa("índice concorrente")
print("conferência do script de produção:", psql_solto("scripts/dc28/indice-prod.sql"))
G = indice(); ok("índice válido", True, G.startswith("true"))
aplicar(I); ok("migration 9065 depois: sem efeito (mesmo arquivo do índice)", G, indice())
ok("script de produção de novo", G, (psql_solto("scripts/dc28/indice-prod.sql"), indice())[1])
sql(f"set auto_explain.log_min_duration=-1;\nupdate pg_index set indisvalid=false where indexrelid='public.{IDX}'::regclass;")
psql_solto("scripts/dc28/indice-prod.sql")
ok("índice inválido é apagado e recriado", [True, False], [indice().startswith("true"), indice() == G])
so_indice = rodada("SÓ O ÍNDICE (app velho)", False)
ok("índice não muda número", antes, so_indice)
aplicar(M); F1 = foto()
janela = rodada("9053 aplicada, janela banco novo", False)
ok("banco novo + app velho responde igual", antes, janela)
depois = rodada("9053 aplicada", True)
for q in ("admin", "atendente"):
    for dz in (False, True):
        ok(f"{q} {16 if dz else 14}: número = lista", depois[(q, "lista")], depois[(q, dz)]["fila"])
        ok(f"{q} {16 if dz else 14}: resto das contagens igual", {k: v for k, v in antes[(q, dz)].items() if k not in ("fila", "por_fila")},
           {k: v for k, v in depois[(q, dz)].items() if k not in ("fila", "por_fila")})

# opção do Chefe: sem_data só com quem pode estar na Fila
texto = open(M).read()
a = "     and c.last_inbound_at is null\n     and exists ("
assert texto.count(a) == 2
open("/tmp/variante.sql", "w").write(texto.replace(a, "     and c.last_inbound_at is null\n     and (not p_prefiltro or (c.assigned_to_user_id is null and not (c.status = any(p_encerrados))))\n     and exists ("))
for volta in (1, 2):
    for nome, arq in (("sem_data como está", M), ("sem_data restrita", "/tmp/variante.sql")):
        aplicar(arq); etapa(f"{nome}, volta {volta}")
        for quem in ("admin", "atendente"):
            for dz in (False, True):
                ms, d, _ = medir(quem, "rpc/fn_inbox_contagens", argumentos(quem, True, dz))
                print(f"{quem:9} {nome:20} {'16' if dz else '14'} {ms:8.1f} ms")
                ok(f"{nome} {quem} {dz}: idêntica", depois[(quem, dz)], d)
aplicar(M)

print("\n=== VOLTA")
aplicar(V); ok("volta: funções iguais às de antes", F0, foto()); ok("volta: campo removido", "0", campo())
aplicar(V); ok("volta duas vezes", F0, foto())
psql_solto("scripts/dc28/voltar-indice.sql"); psql_solto("scripts/dc28/voltar-indice.sql"); ok("volta do índice (2x)", "sem índice", indice())
ok("app velho depois da volta", antes, rodada("depois da volta", False))
st, corpo, _ = chamar("admin", url(FILTRO + [("cliente_ja_escreveu", "eq.true"), ("select", "id")]))
ok("app novo SEM o campo é recusado (voltar o app antes)", True, st >= 400); print("   ", st, corpo)
aplicar(M); ok("aplicar de novo", F1, foto()); aplicar(M); ok("aplicar duas vezes", F1, foto())
ok("anon sem execute no campo", "f", sql("set auto_explain.log_min_duration=-1;\nselect has_function_privilege('anon','public.cliente_ja_escreveu(public.conversations)','execute');"))
etapa("conferindo o que ficou aberto")
print("sessões ativas:", sql("set auto_explain.log_min_duration=-1;\nselect count(*) from pg_stat_activity where state<>'idle' and pid<>pg_backend_pid() and backend_type='client backend';"))
print("travas esperando:", sql("set auto_explain.log_min_duration=-1;\nselect count(*) from pg_locks where not granted;"))
etapa("fim do roteiro")
print("=== FIM: diferentes =", falhou or 0)
raise SystemExit(1 if falhou else 0)
