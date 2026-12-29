"""DC-20261228-01 · funções do storage em duplicata: reproduzir, corrigir, voltar e
atualizar o serviço. Mesmas imagens da produção, descartável, arquivos inventados."""
import base64, hashlib, hmac, json, secrets, subprocess, time, urllib.request, urllib.error

SEGREDO = secrets.token_hex(32)
SENHA = secrets.token_hex(16)
T0 = time.time()
falhou = []

def etapa(x): print(f"\n=== [{time.time() - T0:5.0f}s] {x}", flush=True)
def run(*a, entrada=None): return subprocess.run(a, input=entrada, capture_output=True, text=True)
def ok(nome, esperado, veio):
    bom = esperado == veio
    print(("PASSOU    " if bom else "DIFERENTE ") + f"| {nome} | {veio}" + ("" if bom else f" | esperado={esperado}"), flush=True)
    if not bom: falhou.append(nome)

def psql(db, sql, um=False, parar=True):
    r = run("docker", "exec", "-i", "-e", f"PGPASSWORD={SENHA}", db, "psql", "-h", "127.0.0.1", "-U", "supabase_admin", "-d", "postgres",
            "-qtA", "-v", "ON_ERROR_STOP=1", *(["-1"] if um else []), "-f", "-", entrada=sql)
    if r.returncode and parar:
        raise SystemExit(f"psql: {r.stderr[-1500:]}")
    return (r.returncode, r.stderr.strip()) if not parar else r.stdout.strip()

def subir_banco():
    run("docker", "rm", "-f", "db", "st")
    r = run("docker", "run", "-d", "--name", "db", "--network", "host", "-e", f"POSTGRES_PASSWORD={SENHA}", "supabase/postgres:17.6.1.136")
    if r.returncode: raise SystemExit(r.stderr)
    for _ in range(120):
        time.sleep(2)
        log = run("docker", "logs", "db")
        if "PostgreSQL init process complete" in log.stdout + log.stderr and \
           psql("db", "select 1", parar=False)[0] == 0:
            break
    psql("db", f"alter user supabase_storage_admin with password '{SENHA}';")

b64 = lambda b: base64.urlsafe_b64encode(b).rstrip(b"=").decode()
def jwt(papel):
    c = b64(b'{"alg":"HS256","typ":"JWT"}') + "." + b64(json.dumps({"role": papel, "exp": int(time.time()) + 36000}).encode())
    return c + "." + b64(hmac.new(SEGREDO.encode(), c.encode(), hashlib.sha256).digest())
CHAVE, ANON = jwt("service_role"), jwt("anon")

def subir_storage(versao, espera=90):
    run("docker", "rm", "-f", "st")
    env = dict(ANON_KEY=ANON, SERVICE_KEY=CHAVE, PGRST_JWT_SECRET=SEGREDO, AUTH_JWT_SECRET=SEGREDO,
               DATABASE_URL=f"postgres://supabase_storage_admin:{SENHA}@127.0.0.1:5432/postgres",
               FILE_SIZE_LIMIT="52428800", STORAGE_BACKEND="file", FILE_STORAGE_BACKEND_PATH="/var/lib/storage",
               STORAGE_FILE_BACKEND_PATH="/var/lib/storage", TENANT_ID="stub", REGION="stub", GLOBAL_S3_BUCKET="stub",
               ENABLE_IMAGE_TRANSFORMATION="false", SERVER_PORT="5000")
    args = [x for k, v in env.items() for x in ("-e", f"{k}={v}")]
    r = run("docker", "run", "-d", "--name", "st", "--network", "host", *args, f"supabase/storage-api:{versao}")
    if r.returncode: raise SystemExit(r.stderr)
    for _ in range(espera):
        time.sleep(1)
        try:
            urllib.request.urlopen("http://127.0.0.1:5000/status", timeout=3)
            return True
        except Exception:
            if run("docker", "inspect", "-f", "{{.State.Running}}", "st").stdout.strip() != "true":
                return False
    return False

def log_storage():
    r = run("docker", "logs", "st")
    return r.stdout + r.stderr

def http(metodo, caminho, corpo=None, bruto=None, cab=None):
    h = {"Authorization": f"Bearer {CHAVE}", "apikey": CHAVE, **(cab or {})}
    dados = bruto
    if corpo is not None:
        dados, h["Content-Type"] = json.dumps(corpo).encode(), "application/json"
    try:
        with urllib.request.urlopen(urllib.request.Request("http://127.0.0.1:5000" + caminho, data=dados, headers=h, method=metodo), timeout=30) as r:
            return r.status, r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.read()

def bateria(rotulo):
    """Cada operação do serviço de arquivos -> 'ok' ou o erro."""
    res = {}
    def anota(nome, st, corpo, confere=lambda c: True):
        res[nome] = "ok" if st < 300 and confere(corpo) else f"ERRO {st}"
    b = "ensaio-" + secrets.token_hex(4)
    anota("criar balde", *http("POST", "/bucket", {"id": b, "name": b}))
    conteudo = b"inventado " + secrets.token_hex(8).encode()
    for c in ("org/a.txt", "org/sub/b.txt"):
        anota(f"enviar {c}", *http("POST", f"/object/{b}/{c}", bruto=conteudo, cab={"Content-Type": "text/plain"}))
    anota("baixar", *http("GET", f"/object/{b}/org/a.txt"), lambda c: c == conteudo)
    st, c = http("POST", f"/object/sign/{b}/org/a.txt", {"expiresIn": 60})
    anota("assinar link", st, c)
    if st < 300:
        anota("abrir link assinado", *http("GET", json.loads(c)["signedURL"]), lambda x: x == conteudo)
    nomes = lambda c: sorted(x["name"] for x in json.loads(c))
    anota("LISTAR (app)", *http("POST", f"/object/list/{b}", {"prefix": "org", "limit": 100}), lambda c: nomes(c) == ["a.txt", "sub"])
    anota("LISTAR v2", *http("POST", f"/object/list-v2/{b}", {"prefix": "org/"}), lambda c: len(json.loads(c)["objects"]) == 2)
    anota("LISTAR v2 pastas", *http("POST", f"/object/list-v2/{b}", {"prefix": "org/", "with_delimiter": True}),
          lambda c: len(json.loads(c)["objects"]) == 1 and len(json.loads(c)["folders"]) == 1)
    for nome, q in (("SQL multipart (S3)", f"select * from storage.list_multipart_uploads_with_delimiter('{b}','','/',10,'','')"),
                    ("SQL tamanho por balde", "select * from storage.get_size_by_bucket()")):
        cod, err = psql("db", q, parar=False)
        res[nome] = "ok" if cod == 0 else ("ERRO 42725" if "not unique" in err else "ERRO " + err[:80])
    anota("apagar", *http("DELETE", f"/object/{b}", {"prefixes": ["org/a.txt", "org/sub/b.txt"]}), lambda c: len(json.loads(c)) == 2)
    st, _ = http("GET", f"/object/{b}/org/a.txt")
    res["apagado não baixa"] = "ok" if st >= 400 else f"ERRO {st}"
    anota("apagar balde", *http("DELETE", f"/bucket/{b}"))
    print(f"-- {rotulo}: " + " | ".join(f"{k}: {v}" for k, v in res.items()), flush=True)
    return res

COPIAS = ("select coalesce(string_agg(oid::regprocedure::text||' '||pg_get_userbyid(proowner)||' '||md5(prosrc)||' '||coalesce(proacl::text,'padrao'), ';' order by 1),'') "
          "from pg_proc where pronamespace='storage'::regnamespace and proname in ('get_size_by_bucket','list_multipart_uploads_with_delimiter',"
          "'list_objects_with_delimiter','search','search_by_timestamp','search_v2')")
def foto(): return psql("db", COPIAS).split(";")
def migracoes(): return psql("db", "select max(id)||' '||count(*) from storage.migrations")
VOLTAR = open("scripts/dc28/storage-voltar.sql").read()
CORRIGIR = open("scripts/dc28/storage-corrigir.sql").read()
ENVIO = ("criar balde", "enviar org/a.txt", "enviar org/sub/b.txt", "baixar", "assinar link", "abrir link assinado", "apagar", "apagado não baixa")
def duplicar(): psql("db", VOLTAR, um=True)

etapa("banco e serviço da produção (postgres 17.6.1.136, storage-api v1.74.0)")
subir_banco(); ok("serviço sobe", True, subir_storage("v1.74.0"))
print("migrations:", migracoes()); limpo = foto(); tudo = bateria("limpo")
ok("limpo: tudo funciona", [], [k for k, v in tudo.items() if v != "ok"])

etapa("reproduzir: criar as cópias como em produção")
duplicar(); quebrado = foto()
copias = sorted(set(quebrado) - set(limpo))
for c in copias: print("   ", c)
ok("6 cópias do supabase_admin, sem acl", [6, True], [len(copias), all(" supabase_admin " in c and c.endswith("padrao") for c in copias)])
res = bateria("com as cópias")
ok("enviar, baixar, assinar e apagar não dependem das funções", [], [k for k in ENVIO if res.get(k) != "ok"])
ok("o que quebra com as cópias", ["LISTAR (app)", "LISTAR v2 pastas", "SQL multipart (S3)", "SQL tamanho por balde"],
   [k for k, v in res.items() if v != "ok"])
ok("o erro é função ambígua", True, "42725" in log_storage() or "not unique" in log_storage())

etapa("corrigir (sem reiniciar o serviço)")
antes_m = migracoes(); psql("db", CORRIGIR, um=True)
ok("sobraram só as originais", limpo, foto()); ok("migrations intactas", antes_m, migracoes())
res = bateria("corrigido"); ok("corrigido: tudo funciona", [], [k for k, v in res.items() if v != "ok"])
psql("db", CORRIGIR, um=True); ok("corrigir de novo não muda", limpo, foto())

etapa("voltar")
duplicar(); ok("volta: igual ao estado quebrado (dono, md5, acl)", quebrado, foto())
duplicar(); ok("voltar duas vezes", quebrado, foto())
res = bateria("voltou"); ok("voltou: listagem falha de novo", True, res["LISTAR (app)"] != "ok")

etapa("trava de segurança: cópia diferente da conhecida aborta tudo")
psql("db", "do $$ declare d text; begin d := pg_get_functiondef('storage.search_v2(text,text,integer,integer,text,text,text,text,text,text,timestamptz,text,boolean)'::regprocedure); execute replace(d, E'BEGIN\\n', E'BEGIN\\n-- mexido\\n'); end $$;")
mexido = foto()
cod, err = psql("db", CORRIGIR, um=True, parar=False)
ok("aborta", True, cod != 0 and "não é a cópia conhecida" in err); ok("nada foi apagado", mexido, foto())

etapa("atualizar o serviço (v1.76.0) COM as cópias")
subir_banco(); ok("v1.74.0 sobe", True, subir_storage("v1.74.0")); duplicar()
subiu = subir_storage("v1.76.0")
print("subiu:", subiu, "| migrations:", migracoes())
erros = [l[:400] for l in log_storage().splitlines() if "must be owner" in l or '"level":50' in l or '"level":60' in l or "rror" in l]
for l in erros[:4]: print("   ", l)
print("com cópias, atualização sobe?", subiu)

etapa("atualizar DEPOIS de corrigir")
subir_banco(); ok("v1.74.0 sobe", True, subir_storage("v1.74.0")); duplicar(); psql("db", CORRIGIR, um=True)
ok("v1.76.0 sobe", True, subir_storage("v1.76.0")); print("migrations:", migracoes())
res = bateria("v1.76.0 depois de corrigir"); ok("v1.76.0: listagem do app funciona", "ok", res["LISTAR (app)"])
atual = foto()
cod, err = psql("db", CORRIGIR, um=True, parar=False)
ok("corrigir depois da atualização não apaga nada", [True, atual], [cod != 0, foto()])

etapa("controle: v1.76.0 num banco que nunca teve cópia")
subir_banco(); ok("v1.76.0 limpo sobe", True, subir_storage("v1.76.0"))
res = bateria("v1.76.0 limpo"); print("falha também sem nunca ter tido cópia:", [k for k, v in res.items() if v != "ok"])

etapa("fim")
run("docker", "rm", "-f", "db", "st")
print("=== FIM: diferentes =", falhou or 0, flush=True)
raise SystemExit(1 if falhou else 0)
