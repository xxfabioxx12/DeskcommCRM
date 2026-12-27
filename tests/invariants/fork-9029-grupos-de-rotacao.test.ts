/** Grupos de rotação (fork NODZ, 9029) em Postgres de verdade: a fila do grupo, quem
 * entra e quem sai, os pesos, a zeragem e a passagem dos links que já existiam. */
import { readFileSync } from "node:fs";

import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { GOV_ORG, seedGov, sql } from "./gov-helpers";

const OUTRA = "9029aaaa-0000-4000-8000-0000000000ff";
const GRUPO = "9029cccc-0000-4000-8000-000000000001";
const LINK = (n: number) => `9029aaaa-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;
const S = (n: number) => `9029bbbb-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;
const FONE = (n: number) => `55519777000${String(n).padStart(2, "0")}`;
const FORA = "5551966660000";

const proximo = (link = 1) =>
  sql(`select telefone from public.fn_rodizio_proximo_numero('${LINK(link)}', true);`).trim();
const cliques = (n: number, link = 1) => Array.from({ length: n }, () => proximo(link));
/** Muitos cliques numa ida só ao banco, na ordem em que saíram. */
const rajada = (n: number) =>
  sql(`do $$ declare v text; begin
         create temp table if not exists saida(ord serial, fone text); delete from saida;
         for i in 1..${n} loop
           select telefone into v from public.fn_rodizio_proximo_numero('${LINK(1)}', true);
           insert into saida(fone) values (v);
         end loop; end $$;
       select string_agg(fone, ',' order by ord) from saida;`)
    .trim()
    .split("\n")
    .at(-1)!
    .split(",");
const contar = (fones: string[]) =>
  fones.reduce<Record<string, number>>((s, f) => ({ ...s, [f]: (s[f] ?? 0) + 1 }), {});
const status = (n: number, v: string) =>
  sql(`update public.channel_sessions set status = '${v}' where id = '${S(n)}';`);
const grupo = (campos: string) =>
  sql(`update public.ad_rodizio_grupos set ${campos} where id = '${GRUPO}';`);
const pausar = (fone: string, pausado = true) =>
  sql(`insert into public.ad_rodizio_numeros(organization_id,telefone,pausado) values ('${GOV_ORG}','${fone}',${pausado})
       on conflict (organization_id,telefone) do update set pausado = excluded.pausado;`);
/** O grupo com exatamente os números 1..n. */
function comNumeros(n: number) {
  sql(`delete from public.ad_rodizio_membros where grupo_id = '${GRUPO}';
       insert into public.ad_rodizio_membros(organization_id,grupo_id,numero_id,ordem,principal)
         select '${GOV_ORG}','${GRUPO}', s.id, row_number() over (order by s.waha_session_name), false
           from public.channel_sessions s where s.id in (${Array.from({ length: n }, (_, i) => `'${S(i + 1)}'`)});`);
}
const acesso = (campos: { link?: number; fone?: string; quando?: string; tipo?: string }) =>
  sql(`insert into public.ad_rodizio_acessos(organization_id,link_id,grupo_id,telefone,tipo,criado_em)
       values ('${GOV_ORG}','${LINK(campos.link ?? 1)}','${GRUPO}','${campos.fone ?? FONE(1)}','${campos.tipo ?? "humano"}',${campos.quando ?? "now()"});`);
const contados = () =>
  Number(sql(`select count(*) from public.fn_rodizio_acessos_contados('${GOV_ORG}',null,null,false);`));

beforeAll(() => {
  seedGov();
  sql(`
    insert into public.organizations(id,slug,legal_name,display_name)
      values ('${OUTRA}','grupos-outra','Outra','Outra') on conflict do nothing;
    insert into public.channel_sessions(id,organization_id,waha_session_name,display_name,webhook_secret_encrypted,phone_number,status)
      values ${Array.from({ length: 12 }, (_, i) => i + 1)
        .map(
          (n) =>
            `('${S(n)}','${GOV_ORG}','gr-${String(n).padStart(2, "0")}','Vendas9029 · ${String(n).padStart(4, "0")}','\\x00','+${FONE(n)}','WORKING')`,
        )
        .join(",")},
        ('${S(50)}','${GOV_ORG}','gr-50','Suporte9029 · 0050','\\x00','${FONE(50)}','WORKING'),
        ('${S(90)}','${OUTRA}','gr-90','Vendas9029 · 0090','\\x00','${FONE(90)}','WORKING')
      on conflict do nothing;
    insert into public.ad_tracking_links(id,organization_id,name,whatsapp_e164,message_template,use_case)
      values ${[1, 2, 3, 4]
        .map((n) => `('${LINK(n)}','${GOV_ORG}','Grupo ${n}','+${FONE(1)}','Olá','site')`)
        .join(",")} on conflict do nothing;
  `);
});

beforeEach(() => {
  sql(`
    delete from public.ad_rodizio_acessos where organization_id = '${GOV_ORG}';
    delete from public.ad_rodizio_zeragens where organization_id = '${GOV_ORG}';
    delete from public.ad_rodizio_numeros where organization_id = '${GOV_ORG}';
    delete from public.ad_tracking_link_rodizio where link_id in (${[1, 2, 3, 4].map((n) => `'${LINK(n)}'`)});
    delete from public.ad_rodizio_grupos where organization_id = '${GOV_ORG}';
    update public.channel_sessions set status = 'WORKING', archived_at = null where waha_session_name like 'gr-%';
    insert into public.ad_rodizio_grupos(id,organization_id,nome,setor,auto_incluir)
      values ('${GRUPO}','${GOV_ORG}','Vendas9029','Vendas9029',false);
    insert into public.ad_tracking_link_rodizio(link_id,organization_id,slug,grupo_id)
      values ('${LINK(1)}','${GOV_ORG}','gr-um','${GRUPO}'), ('${LINK(2)}','${GOV_ORG}','gr-dois','${GRUPO}');
  `);
  comNumeros(3);
});

describe("um para cada, em ordem", () => {
  it.each([1, 2, 5, 10])("com %i número(s), 100 cliques seguidos saem iguais e em ordem", (n) => {
    comNumeros(n);
    const saiu = rajada(100);
    expect(saiu).toEqual(Array.from({ length: 100 }, (_, i) => FONE((i % n) + 1)));
  });

  it("links diferentes do mesmo grupo dividem a mesma fila", () => {
    expect([proximo(1), proximo(2), proximo(1), proximo(2)]).toEqual([1, 2, 3, 1].map(FONE));
  });

  it("quem cai sai na hora, e volta sozinho ao reconectar", () => {
    expect(proximo()).toBe(FONE(1));
    status(2, "FAILED");
    expect(cliques(3)).toEqual([3, 1, 3].map(FONE));
    status(2, "WORKING");
    expect(cliques(3)).toEqual([1, 2, 3].map(FONE));
  });

  it("nenhum conectado: não devolve número nenhum, nem o caído", () => {
    [1, 2, 3].forEach((n) => status(n, "FAILED"));
    expect(proximo()).toBe("");
    grupo("pular_caidos = false");
    expect(proximo()).toBe(FONE(1));
  });

  it("pausado não recebe, nem quando é o único", () => {
    pausar(FONE(2));
    expect(cliques(3)).toEqual([1, 3, 1].map(FONE));
    pausar(FONE(1));
    pausar(FONE(3));
    expect(proximo()).toBe("");
    pausar(FONE(3), false);
    expect(cliques(2)).toEqual([3, 3].map(FONE));
  });

  it("desligado em Conexões sai da fila e volta ao religar", () => {
    const desligar = (v: boolean) =>
      sql(`update public.channel_sessions set metadata = coalesce(metadata,'{}'::jsonb) || '{"disabled":${v}}' where id = '${S(2)}';`);
    desligar(true);
    expect(cliques(3)).toEqual([1, 3, 1].map(FONE));
    expect(sql(`select motivo from public.fn_rodizio_grupo_numeros('${GRUPO}') where numero_id = '${S(2)}';`).trim()).toBe("desligado");
    desligar(false);
    expect(cliques(3)).toEqual([2, 3, 1].map(FONE));
  });

  it("o mesmo telefone em duas entradas recebe uma vez só", () => {
    sql(`insert into public.ad_rodizio_membros(organization_id,grupo_id,avulso,ordem) values
           ('${GOV_ORG}','${GRUPO}','${FONE(1)}',8), ('${GOV_ORG}','${GRUPO}','${FORA}',9);`);
    expect(contar(rajada(8))).toEqual({ [FONE(1)]: 2, [FONE(2)]: 2, [FONE(3)]: 2, [FORA]: 2 });
    // O externo que também está no CRM segue o status que o CRM conhece.
    status(1, "FAILED");
    expect(rajada(6)).not.toContain(FONE(1));
  });

  it("rotação desligada: tudo no principal; se ele cair, no primeiro disponível", () => {
    sql(`update public.ad_rodizio_membros set principal = true where grupo_id = '${GRUPO}' and numero_id = '${S(2)}';`);
    grupo("ativo = false");
    expect(cliques(3)).toEqual([2, 2, 2].map(FONE));
    status(2, "FAILED");
    expect(cliques(2)).toEqual([1, 1].map(FONE));
  });
});

describe("número novo", () => {
  it("do setor entra sozinho no fim da fila; de outro setor ou empresa, nunca", () => {
    comNumeros(11);
    grupo("auto_incluir = true");
    const saiu = rajada(24);
    expect(contar(saiu)[FONE(12)]).toBe(2);
    expect(saiu).not.toContain(FONE(50));
    expect(saiu).not.toContain(FONE(90));
  });

  it("tirado à mão não volta; com a inclusão desligada ninguém entra", () => {
    comNumeros(11);
    sql(`insert into public.ad_rodizio_membros(organization_id,grupo_id,numero_id,ordem,removido)
           values ('${GOV_ORG}','${GRUPO}','${S(12)}',12,true);`);
    grupo("auto_incluir = true");
    expect(rajada(24)).not.toContain(FONE(12));
    comNumeros(3);
    grupo("auto_incluir = false");
    expect(new Set(rajada(20)).size).toBe(3);
  });
});

describe("por percentual", () => {
  const pesos = (...p: number[]) => {
    p.forEach((peso, i) =>
      sql(`update public.ad_rodizio_membros set peso = ${peso}, vez_acumulada = 0
            where grupo_id = '${GRUPO}' and numero_id = '${S(i + 1)}';`),
    );
    grupo("modo = 'ponderado'");
  };

  it("cada um recebe a parte dele, sem rajada para o maior", () => {
    pesos(50, 30, 20);
    const saiu = rajada(100);
    expect(contar(saiu)).toEqual({ [FONE(1)]: 50, [FONE(2)]: 30, [FONE(3)]: 20 });
    expect(saiu.join()).not.toContain([FONE(1), FONE(1), FONE(1)].join());
  });

  it("quem cai deixa a parte para os outros, na proporção de cada um", () => {
    pesos(50, 30, 20);
    status(1, "FAILED");
    expect(contar(rajada(100))).toEqual({ [FONE(2)]: 60, [FONE(3)]: 40 });
    status(1, "WORKING");
    expect(contar(rajada(100))).toEqual({ [FONE(1)]: 50, [FONE(2)]: 30, [FONE(3)]: 20 });
  });

  it("peso zero não recebe enquanto houver outro; todos zerados valem iguais", () => {
    pesos(1, 0, 1);
    expect(contar(rajada(10))).toEqual({ [FONE(1)]: 5, [FONE(3)]: 5 });
    pesos(0, 0, 0);
    expect(contar(rajada(9))).toEqual({ [FONE(1)]: 3, [FONE(2)]: 3, [FONE(3)]: 3 });
  });
});

describe("olhar não mexe", () => {
  const cursor = () =>
    sql(`select ultima_ordem || '|' || coalesce(ultimo_membro_id::text,'') from public.ad_rodizio_grupos where id = '${GRUPO}';`).trim();

  it("teste, prévia e a tela veem o próximo sem andar a fila", () => {
    proximo();
    const antes = cursor();
    const simulado = sql(`select array_to_string(public.fn_rodizio_simular('${GOV_ORG}','${GRUPO}',6), ',');`).trim();
    expect(simulado.split(",")).toEqual([2, 3, 1, 2, 3, 1].map(FONE));
    sql(`select * from public.fn_rodizio_proximo_numero('${LINK(1)}', false);`);
    sql(`select public.fn_rodizio_estado('${GOV_ORG}');`);
    expect(cursor()).toBe(antes);
    expect(proximo()).toBe(FONE(2));
  });

  it("simular grupo de outra empresa não devolve nada", () => {
    expect(sql(`select coalesce(public.fn_rodizio_simular('${OUTRA}','${GRUPO}',3)::text,'nada');`).trim()).toBe("nada");
  });
});

describe("quem volta fala com o mesmo número", () => {
  const lembrado = (n: number, fone = FONE(n)) =>
    sql(`select coalesce(public.fn_rodizio_numero_de_quem_volta('${GRUPO}','${fone}'),'nada');`).trim();

  it("vale enquanto ele puder receber, e não anda a fila", () => {
    expect(proximo()).toBe(FONE(1));
    expect(lembrado(1)).toBe(FONE(1));
    expect(proximo()).toBe(FONE(2));
    status(1, "STOPPED");
    expect(lembrado(1)).toBe("nada");
    status(1, "WORKING");
    pausar(FONE(1));
    expect(lembrado(1)).toBe("nada");
    pausar(FONE(1), false);
    expect(lembrado(1)).toBe(FONE(1));
  });

  it("número de fora do grupo, lembrança desligada ou rotação desligada: vai para a fila", () => {
    expect(lembrado(50)).toBe("nada");
    expect(lembrado(0, "5511900000000")).toBe("nada");
    grupo("fixar_dias = 0");
    expect(lembrado(1)).toBe("nada");
    grupo("fixar_dias = 30, ativo = false");
    expect(lembrado(1)).toBe("nada");
  });

  it("o retorno conta como clique, mas não no equilíbrio da fila", () => {
    acesso({});
    acesso({});
    sql(`update public.ad_rodizio_acessos set retorno = true where id = (select id from public.ad_rodizio_acessos where organization_id = '${GOV_ORG}' limit 1);`);
    const v = JSON.parse(sql(`select public.fn_rodizio_estado('${GOV_ORG}');`));
    const g = v.grupos.find((x: { id: string }) => x.id === GRUPO);
    expect(g.fixar_dias).toBe(30);
    expect(g.numeros[0]).toMatchObject({ cliques: 2, hoje: 2, dia: 1 });
  });
});

describe("zerar é contar a partir de", () => {
  const zerar = (escopo: string, alvo: string | null, desde = "now()") =>
    sql(`insert into public.ad_rodizio_zeragens(organization_id,escopo,alvo,desde)
         values ('${GOV_ORG}','${escopo}',${alvo ? `'${alvo}'` : "null"},${desde});`);

  it("conta de novo do zero, sem apagar nada, e dá para desfazer", () => {
    for (let i = 0; i < 4; i++) acesso({ quando: "now() - interval '1 hour'" });
    zerar("todos", null, "now() - interval '1 minute'");
    expect(contados()).toBe(0);
    acesso({});
    expect(contados()).toBe(1);
    expect(Number(sql(`select count(*) from public.ad_rodizio_acessos where organization_id = '${GOV_ORG}';`))).toBe(5);
    expect(Number(sql(`select count(*) from public.fn_rodizio_acessos_contados('${GOV_ORG}',null,null,true);`))).toBe(5);
    sql(`update public.ad_rodizio_zeragens set desfeita_em = now() where organization_id = '${GOV_ORG}';`);
    expect(contados()).toBe(5);
  });

  it("um link, um número ou uma data atingem só o que foi escolhido", () => {
    acesso({ link: 1, fone: FONE(1), quando: "now() - interval '2 hours'" });
    acesso({ link: 2, fone: FONE(1), quando: "now() - interval '2 hours'" });
    acesso({ link: 2, fone: FONE(2), quando: "now() - interval '2 hours'" });
    zerar("link", LINK(1));
    expect(contados()).toBe(2);
    zerar("numero", FONE(1));
    expect(contados()).toBe(1);
    zerar("grupo", GRUPO, "now() - interval '3 hours'");
    expect(contados()).toBe(1);
    zerar("grupo", GRUPO);
    expect(contados()).toBe(0);
  });
});

describe("a análise", () => {
  it("robô e teste ficam fora; dois cliques da mesma conversa são uma conversa só", () => {
    acesso({ tipo: "robo" });
    acesso({ tipo: "teste" });
    acesso({});
    acesso({});
    acesso({ fone: FONE(2) });
    sql(`update public.ad_rodizio_acessos a set conversation_id = c.id, contact_id = c.contact_id,
                conversa_em = now(), conversa_prova = 'horario'
           from (select id, contact_id from public.conversations where organization_id = '${GOV_ORG}' limit 1) c
          where a.organization_id = '${GOV_ORG}' and a.telefone = '${FONE(1)}' and a.tipo = 'humano';`);
    const v = JSON.parse(
      sql(`select public.fn_rodizio_trafego('${GOV_ORG}',null,null,'{}'::jsonb,false,false);`),
    );
    expect(v.cliques).toBe(3);
    expect(v.funil).toMatchObject({ cliques: 3, conversas: 1, estimadas: 1, confirmadas: 0 });
    const filtrado = JSON.parse(
      sql(`select public.fn_rodizio_trafego('${GOV_ORG}',null,null,'{"telefone":"${FONE(2)}","origem":""}'::jsonb,false,false);`),
    );
    expect(filtrado.cliques).toBe(1);
  });

  it("separa e filtra por página, que vem no utm_content (9032)", () => {
    for (const pagina of ["capa", "capa", "aula-276"]) {
      acesso({});
      sql(`update public.ad_rodizio_acessos set utm_content = '${pagina}'
            where organization_id = '${GOV_ORG}' and utm_content is null;`);
    }
    acesso({});
    const ler = (filtros: string) =>
      JSON.parse(
        sql(`select public.fn_rodizio_trafego('${GOV_ORG}',null,null,'${filtros}'::jsonb,false,false);`),
      );
    const fatias = ler("{}").cortes.conteudo.map((f: { chave: string; cliques: number }) => [
      f.chave,
      f.cliques,
    ]);
    expect(fatias).toEqual([["capa", 2], ["", 1], ["aula-276", 1]]);
    expect(ler('{"conteudo":"capa"}').cliques).toBe(2);
    expect(ler('{"conteudo":""}').cliques).toBe(1);
  });
});

describe("a passagem do que já existia", () => {
  it("links com a mesma fila viram um grupo, com a mesma ordem e a mesma opção", () => {
    sql(`
      delete from public.ad_tracking_link_rodizio where link_id in ('${LINK(1)}','${LINK(2)}');
      delete from public.ad_rodizio_grupos where organization_id = '${GOV_ORG}';
      insert into public.ad_tracking_link_rodizio(link_id,organization_id,slug,setor,numeros,avulsos,pular_caidos) values
        ('${LINK(1)}','${GOV_ORG}','gr-um','Vendas9029',array['${S(2)}','${S(1)}']::uuid[],array['${FORA}'],false),
        ('${LINK(2)}','${GOV_ORG}','gr-dois','Outro rótulo',array['${S(2)}','${S(1)}']::uuid[],array['${FORA}'],false),
        ('${LINK(3)}','${GOV_ORG}','gr-tres','Suporte9029',array['${S(50)}']::uuid[],'{}',true);
      insert into public.ad_tracking_link_rodizio(link_id,organization_id,slug,destino_url)
        values ('${LINK(4)}','${GOV_ORG}','gr-fixo','https://exemplo.com/');
    `);
    const migrar = () => sql(readFileSync("supabase/fork/9029.sql", "utf8"));
    migrar();
    migrar(); // rodar de novo não muda nada
    expect(
      sql(`select g.nome || '|' || g.pular_caidos || '|' || count(r.link_id) from public.ad_rodizio_grupos g
             join public.ad_tracking_link_rodizio r on r.grupo_id = g.id
            where g.organization_id = '${GOV_ORG}' group by g.id order by 1;`)
        .trim()
        .split("\n"),
    ).toEqual(["Suporte9029|true|1", "Vendas9029|false|2"]);
    expect(sql(`select grupo_id is null from public.ad_tracking_link_rodizio where link_id = '${LINK(4)}';`).trim()).toBe("t");
    // A fila é a de antes; os outros números do setor ficam de fora até alguém incluir.
    expect(cliques(4)).toEqual([FONE(2), FONE(1), FORA, FONE(2)]);
  });

  it("clique antigo entra com o mesmo id; a varredura automática não conta como gente", () => {
    const REF = "9029dddd-0000-4000-8000-000000000001";
    sql(`insert into public.meta_ads_click_refs(id,organization_id,token,utm,tracking_link_id,rodizio_telefone,created_at)
         values ('${REF}','${GOV_ORG}','R9029A','{"utm_source":"site","utm_campaign":"Grupo 1"}','${LINK(1)}','${FONE(1)}',now() - interval '1 day')
         on conflict do nothing;`);
    sql(readFileSync("supabase/fork/9029.sql", "utf8"));
    expect(
      sql(`select tipo || '|' || coalesce(origem,'desconhecida') || '|' || telefone from public.ad_rodizio_acessos where id = '${REF}';`).trim(),
    ).toBe(`humano|desconhecida|${FONE(1)}`);
    sql(`delete from public.meta_ads_click_refs where id = '${REF}';`);
  });
});

describe("as portas", () => {
  it("anônimo e usuário logado não chamam as funções nem leem as tabelas", () => {
    expect(
      sql(`select bool_or(has_function_privilege(r, p.oid, 'execute')) from pg_proc p, unnest(array['anon','authenticated']) r
            where p.pronamespace = 'public'::regnamespace and p.proname like 'fn_rodizio_%';`).trim(),
    ).toBe("f");
    expect(
      sql(`select bool_or(has_table_privilege(r, 'public.' || t, 'select')) from unnest(array['anon','authenticated']) r,
             unnest(array['ad_rodizio_grupos','ad_rodizio_membros','ad_rodizio_acessos','ad_rodizio_zeragens']) t;`).trim(),
    ).toBe("f");
  });
});
