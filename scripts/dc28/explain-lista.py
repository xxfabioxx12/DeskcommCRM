"""Plano da lista do Inbox antes x depois do ramo `.is.null` no cursor.
Pedidos reais pelo PostgREST, plano capturado por auto_explain. Dados inventados."""
import base64, hashlib, hmac, json, os, re, secrets, subprocess, time, urllib.parse, urllib.request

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
sql("set auto_explain.log_min_duration = -1;\n" + open("supabase/baseline.sql").read())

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
# datas: depois dos gatilhos, para ficar como em produção (last_message_at sem nulos; 633 da fila sem espera)
sql(f"""set auto_explain.log_min_duration = -1;
with o as (select id, row_number() over (order by md5(id::text)) r from public.conversations where organization_id='{ORG}')
update public.conversations c set last_message_at = now() - (o.r * interval '7 minutes'),
  awaiting_since = now() - (((o.r*13) % 3214) * interval '11 minutes') from o where o.id=c.id;
with f as (select id from public.conversations where organization_id='{ORG}' and assigned_to_user_id is null and status='open' order by md5(id::text||'x') limit 633)
update public.conversations set awaiting_since = null where id in (select id from f);""")
sql("set auto_explain.log_min_duration = -1;\nvacuum analyze;")
sql("""set auto_explain.log_min_duration = -1;
do $$ begin if not exists (select 1 from pg_roles where rolname='authenticator') then create role authenticator noinherit login; end if; end $$;
alter role authenticator login; grant anon, authenticated, service_role to authenticator;""")

run("docker", "run", "-d", "--name", "rest", "--network", "host", "-e", "PGRST_DB_URI=postgres://authenticator@127.0.0.1:5432/postgres",
    "-e", "PGRST_DB_SCHEMAS=public", "-e", "PGRST_DB_ANON_ROLE=anon", "-e", f"PGRST_JWT_SECRET={SEGREDO}", "postgrest/postgrest:v14.1")
b64 = lambda b: base64.urlsafe_b64encode(b).rstrip(b"=").decode()
cab = b64(b'{"alg":"HS256","typ":"JWT"}') + "." + b64(json.dumps({"role": "authenticated", "sub": USU}).encode())
JWT = cab + "." + b64(hmac.new(SEGREDO.encode(), cab.encode(), hashlib.sha256).digest())

COLS = """id,organization_id,contact_id,channel_session_id,channel,status,status_changed_at,service_revision,service_closed_at,
service_started_at,current_demanda_id,assigned_to_user_id,assigned_to_user_name,assignee_kind,assigned_at,last_inbound_at,awaiting_since,
last_outbound_at,last_message_at,last_message_preview,unread_count_for_assignee,is_group,group_chat_id,tags,metadata,snooze_until,
sector_id,created_at,updated_at,bot_silenced_until,last_handoff_at,last_handoff_reason,comando_da_conversa,automatico_da_conversa,
usable_for_rag,contacts:contact_id(id,display_name,name,address_book_name,phone_number,is_anonymized,tags,is_blocked,is_personal,
personal_owner_user_id,contact_type,avatar_storage_path,force_human),
channel_sessions:channel_session_id(phone_number,display_name,provider,social_platform:metadata->>social_platform)""".replace("\n", "")

def pedir(params):
    u = "http://127.0.0.1:3000/conversations?" + urllib.parse.urlencode(params)
    for tentativa in range(60):
        try:
            with urllib.request.urlopen(urllib.request.Request(u, headers={"Authorization": f"Bearer {JWT}"}), timeout=120) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            if e.code == 503 and tentativa < 59:
                time.sleep(2)
                continue
            raise SystemExit(e.read().decode()[:1500])
        except OSError:
            time.sleep(1)
    raise SystemExit("PostgREST não respondeu")

def medir(params):
    antes = len((lambda r: r.stdout + r.stderr)(run("docker", "logs", "pg")))
    linhas = pedir(params)
    time.sleep(0.4)
    r = run("docker", "logs", "pg")
    log = (r.stdout + r.stderr)
    # a saída e o erro são fluxos separados; o log do servidor vai para o erro
    novo = r.stderr[-(len(log) - antes):] if len(log) > antes else ""
    blocos = [b for b in re.split(r"(?=LOG:  duration: )", novo) if '"public"."conversations"' in b]
    return linhas, blocos[-1]

FILA = [("select", COLS), ("organization_id", f"eq.{ORG}"), ("order", "awaiting_since.asc.nullslast,id.asc"), ("limit", "51"),
        ("contato_pessoal", "eq.false"), ("comando_da_conversa", "in.(aguardando,ninguem)"),
        ("assigned_to_user_id", "is.null"), ("status", "not.in.(closed,archived,resolved)")]
TODAS = [("select", COLS), ("organization_id", f"eq.{ORG}"), ("order", "last_message_at.desc.nullslast,id.desc"), ("limit", "51"),
         ("contato_pessoal", "eq.false"), ("status", "neq.archived")]

def todos(base, col):
    chave = [p for p in base if p[0] not in ("select", "limit")] + [("select", f"id,{col}"), ("limit", "5000")]
    return pedir(chave)

def cursor(col, op, linha, ramo_nulo):
    v, c = linha[col], linha["id"]
    if v is None:
        return [(col, "is.null"), ("id", f"{op}.{c}")]
    extra = f",{col}.is.null" if ramo_nulo else ""
    return [("or", f"({col}.{op}.{v},and({col}.eq.{v},id.{op}.{c}){extra})")]

def resumo(nome, params, detalhe=False):
    tempos = []
    for _ in range(5):
        linhas, plano = medir(params)
        tempos.append(float(re.search(r"duration: ([\d.]+) ms", plano)[1]))
    buffers = re.search(r"Buffers: (shared[^\n]*)", plano)[1]
    nos = []
    for l in plano.splitlines():
        t = l.strip()
        if re.search(r"(Index|Seq|Bitmap)[\w ]*Scan.* on (public\.)?conversations|^->  .*Sort |^Sort |Sort Method|Index Cond: .*(awaiting_since|last_message_at|organization_id)|Rows Removed by Filter", t):
            nos.append(re.sub(r"\(cost=[^)]*\) ", "", t)[:150])
    nulas = sum(1 for x in linhas if x.get("awaiting_since") is None)
    print(f"## {nome}: mediana {sorted(tempos)[2]:.1f} ms (min {min(tempos):.1f}, max {max(tempos):.1f}) | {buffers} | linhas {len(linhas)}, sem espera {nulas}")
    for n in nos[:8]:
        print("     ", n)
    if detalhe:
        print("\n".join(l for l in plano.splitlines() if not l.strip().startswith(("Output",)))[:6000])

print("versão:", sql("set auto_explain.log_min_duration=-1;\nshow server_version;"))
for nome, base, col, op in [("FILA", FILA, "awaiting_since", "gt"), ("TODAS", TODAS, "last_message_at", "lt")]:
    ordem = todos(base, col)
    cheias = [x for x in ordem if x[col] is not None]
    print(f"\n=== {nome}: {len(ordem)} linhas, {len(ordem)-len(cheias)} sem {col}")
    resumo(f"{nome} 1a pagina (igual nas duas versoes)", base)
    pontos = [("2a pagina", ordem[50]), ("meio", cheias[len(cheias) // 2]), ("fim das preenchidas (faltam 20)", cheias[-21])]
    for rotulo, linha in pontos:
        resumo(f"{nome} {rotulo} ANTES", base + cursor(col, op, linha, False))
        resumo(f"{nome} {rotulo} DEPOIS", base + cursor(col, op, linha, True), detalhe=(nome == "FILA" and rotulo == "2a pagina"))
        # alternativa: limite no índice (>= / <=) e as nulas num segundo pedido
        alt = [(col, f"{'gte' if op == 'gt' else 'lte'}.{linha[col]}")] + cursor(col, op, linha, False)
        resumo(f"{nome} {rotulo} ALTERNATIVA (sem nulas)", base + alt)
    if len(ordem) > len(cheias):
        nulas = ordem[len(cheias):]
        resumo(f"{nome} dentro das nulas (mesma consulta antes e depois)", base + cursor(col, op, nulas[100], True))
        resumo(f"{nome} 2o pedido da alternativa: inicio das nulas", base + [(col, "is.null")])
