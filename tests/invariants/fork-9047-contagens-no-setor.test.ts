/**
 * Fork 9047 — as contagens do Inbox no recorte de setor da lista. Convivem duas
 * assinaturas: a de 14 (9034, intocada) e a de 16, com `p_bloqueados` e
 * `p_canais` obrigatórios. Sem recorte as duas respondem igual. Dados inventados.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { beforeAll, describe, expect, it } from "vitest";

import { lastLine, sql } from "./gov-helpers";

const id = (grupo: string, n: number) =>
  `90479047-${grupo}-4000-8000-${String(n).padStart(12, "0")}`;
const ORG = id("0000", 1);
const OUTRA = id("0000", 2);
const GERENTE = id("1111", 1);
const COMERCIAL = id("1111", 2);
const DE_FORA = id("1111", 3);
const N_COMERCIAL = id("2222", 1);
const N_SUPORTE = id("2222", 2);
const N_OUTRA = id("2222", 3);
const FILA = id("3333", 1);
const CONVIDADA = id("6666", 6);

/** nº, central, número, status, dono */
const CONVERSAS: Array<[number, string, string, string, string | null]> = [
  [1, ORG, N_COMERCIAL, "open", null],
  [2, ORG, N_COMERCIAL, "open", null],
  [3, ORG, N_SUPORTE, "open", null],
  [4, ORG, N_SUPORTE, "claimed", COMERCIAL], // dono fora do setor
  [5, ORG, N_SUPORTE, "closed", null],
  [6, ORG, N_SUPORTE, "open", null], // convidado
  [7, OUTRA, N_OUTRA, "open", null],
];

/** Sem `recorte`, a de 14; com ele, a de 16, sempre com os dois parâmetros. */
function contar(
  quem: string,
  usuario: string,
  recorte?: { bloqueados?: string; canais?: string },
  participadas = "{}",
  extra = "",
): Record<string, unknown> {
  const dois = recorte
    ? `, p_bloqueados => '${recorte.bloqueados ?? "{}"}', p_canais => ${
        recorte.canais === undefined ? "null" : `'${recorte.canais}'`
      }`
    : "";
  return JSON.parse(
    lastLine(
      sql(`set role authenticated;
        select set_config('request.jwt.claims', '{"sub":"${quem}"}', false);
        select public.fn_inbox_contagens(p_org => '${ORG}', p_usuario => '${usuario}',
          p_participadas => '${participadas}', p_comandos => '{aguardando,ninguem}',
          p_setores => '{${FILA}}'${extra}${dois});`),
    ),
  ) as Record<string, unknown>;
}

beforeAll(() => {
  const canal = (org: string, n: string, nome: string) => `
    insert into public.channel_sessions
      (id, organization_id, provider, waha_session_name, webhook_secret_encrypted, status, display_name)
      values ('${n}', '${org}', 'waha', '${nome}', '\\x00'::bytea, 'WORKING', '${nome}');`;
  sql(`
    insert into auth.users (id, email) values
      ('${GERENTE}', 'fork9047-g@invariant.test'), ('${COMERCIAL}', 'fork9047-c@invariant.test'),
      ('${DE_FORA}', 'fork9047-f@invariant.test');
    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG}', 'inv-9047', 'Inv', 'Inv'), ('${OUTRA}', 'inv-9047-b', 'Inv B', 'Inv B');
    insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
      ('${GERENTE}', '${ORG}', 'manager', now()), ('${COMERCIAL}', '${ORG}', 'agent', now()),
      ('${DE_FORA}', '${OUTRA}', 'manager', now());
    insert into public.attendant_sectors (id, organization_id, name) values ('${FILA}', '${ORG}', 'Inv 9047');
    ${canal(ORG, N_COMERCIAL, "Inv9047 · um")} ${canal(ORG, N_SUPORTE, "Inv9047 · dois")}
    ${canal(OUTRA, N_OUTRA, "Inv9047 · tres")}
    ${CONVERSAS.map(
      ([n, org, numero, status, dono]) => `
    insert into public.contacts (id, organization_id, display_name, phone_number)
      values ('${id("4444", n)}', '${org}', 'Inv ${n}', '+551190479047${n}');
    insert into public.conversations
      (id, organization_id, contact_id, channel_session_id, status, assigned_to_user_id, sector_id)
      values ('${id("6666", n)}', '${org}', '${id("4444", n)}', '${numero}', '${status}',
              ${dono ? `'${dono}'` : "null"}, ${org === ORG ? `'${FILA}'` : "null"});`,
    ).join("")}
    insert into public.conversation_participants (organization_id, conversation_id, user_id)
      values ('${ORG}', '${CONVIDADA}', '${COMERCIAL}');
  `);
});

describe("fn_inbox_contagens no recorte de setor", () => {
  const bloqueados = `{${N_SUPORTE}}`;
  const bloqueio = { bloqueados };

  it("gerente vê tudo da central, e nada da outra", () => {
    expect(contar(GERENTE, GERENTE)).toMatchObject({
      fila: 4,
      all: 6,
      closed: 1,
      por_fila: { [FILA]: 4 },
    });
  });

  it("atendente do setor: só o seu número, o que é dele e o convite", () => {
    // 1, 2 e a convidada 6 na fila; a 4 é dele apesar do número; 3 e 5 somem.
    expect(contar(COMERCIAL, COMERCIAL, bloqueio, `{${CONVIDADA}}`)).toMatchObject({
      fila: 3,
      mine: 2,
      all: 4,
      closed: 0,
      por_fila: { [FILA]: 3 },
    });
  });

  it("sem convite, a Fila é só a do setor", () => {
    expect(contar(COMERCIAL, COMERCIAL, bloqueio)).toMatchObject({ fila: 2, mine: 1, all: 3 });
  });

  it("p_bloqueados vazio e p_canais nulo: JSON idêntico ao da de 14, filtro a filtro", () => {
    const filtros = [
      "",
      `, p_canal => '${N_SUPORTE}'`,
      `, p_setor => '${FILA}'`,
      `, p_atendente => '${COMERCIAL}'`,
      ", p_so_nao_lidas => true",
      ", p_prefiltro => false",
      `, p_desativados => '{${N_SUPORTE}}'`,
      ", p_encerrados => '{open}'",
      ", p_terminais => '{open}'",
      ", p_teto => 1",
    ];
    for (const quem of [GERENTE, COMERCIAL, DE_FORA]) {
      for (const filtro of filtros) {
        for (const participadas of ["{}", `{${CONVIDADA}}`]) {
          expect(contar(quem, quem, {}, participadas, filtro), `${quem} ${filtro}`).toEqual(
            contar(quem, quem, undefined, participadas, filtro),
          );
        }
      }
    }
  }, 120_000);

  /** Se a 9034 mudar e esta não, o texto deixa de bater mesmo sem dado que mostre. */
  it("o corpo da de 16 é o da de 14 mais os dois recortes", () => {
    const corpo = (n: number) =>
      sql(`select prosrc from pg_proc where proname = 'fn_inbox_contagens'
             and pronamespace = 'public'::regnamespace and pronargs = ${n};`)
        .split("\n")
        .filter((l) => l.trim() !== "" && !l.trim().startsWith("--"));
    const de14 = corpo(14);
    const de16 = corpo(16);
    const a_mais = de16.filter((l) => !de14.includes(l)).map((l) => l.trim());
    expect(a_mais.join("\n")).toMatch(/p_bloqueados[\s\S]*p_canais/);
    expect(
      a_mais.every((l) =>
        /p_bloqueados|p_canais|c\.id = any|assigned_to_user_id|channel_session_id/.test(l),
      ),
    ).toBe(true);
    expect(de16.filter((l) => !a_mais.includes(l.trim()))).toEqual(de14);
  });

  it("setor escolhido na tela: corta todas as abas; lista vazia zera", () => {
    expect(contar(GERENTE, GERENTE, { canais: `{${N_SUPORTE}}` })).toMatchObject({
      fila: 2,
      all: 4,
    });
    expect(contar(GERENTE, GERENTE, { canais: "{}" })).toMatchObject({
      fila: 0,
      all: 0,
      closed: 0,
    });
  });

  it("os dois juntos, e número da outra central não traz nada", () => {
    expect(contar(COMERCIAL, COMERCIAL, { bloqueados, canais: `{${N_SUPORTE}}` })).toMatchObject({
      fila: 0,
      mine: 1,
      all: 1,
    });
    expect(contar(GERENTE, GERENTE, { canais: `{${N_OUTRA}}` })).toMatchObject({ fila: 0, all: 0 });
  });

  it("duas assinaturas, nenhuma aberta a public ou anon", () => {
    const linhas = sql(`select p.pronargs || '|' ||
          has_function_privilege('anon', p.oid, 'execute')::text || '|' ||
          exists(select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                  where a.grantee = 0)::text || '|' ||
          has_function_privilege('authenticated', p.oid, 'execute')::text
        from pg_proc p where p.proname = 'fn_inbox_contagens'
         and p.pronamespace = 'public'::regnamespace order by 1;`).split("\n");
    expect(linhas).toEqual(["14|false|false|true", "16|false|false|true"]);
  });

  it("tempo com 3.000 conversas, sem e com recorte (só registra)", () => {
    sql(`
      insert into public.contacts (id, organization_id, display_name, phone_number)
        select ('90479047-5555-4000-8000-' || lpad(i::text, 12, '0'))::uuid, '${ORG}', 'Vol ' || i,
               '+55119' || lpad((90470000 + i)::text, 8, '0') from generate_series(1, 3000) i;
      insert into public.conversations (organization_id, contact_id, channel_session_id, status)
        select '${ORG}', ('90479047-5555-4000-8000-' || lpad(i::text, 12, '0'))::uuid,
               case when i % 3 = 0 then '${N_SUPORTE}'::uuid else '${N_COMERCIAL}'::uuid end, 'open'
          from generate_series(1, 3000) i;
      analyze public.conversations;`);
    const fonte = readFileSync(resolve(__dirname, "../../supabase/fork/9034.sql"), "utf8");
    const inicio = fonte.indexOf("create or replace function public.fn_inbox_contagens(");
    sql(
      fonte
        .slice(inicio, fonte.indexOf("\n$$;", inicio) + 4)
        .replace("public.fn_inbox_contagens(", "public.fn_inbox_contagens_9034("),
    );
    const medir = (funcao: string, extra: string) =>
      sql(`set jit = off; set role authenticated;
        select set_config('request.jwt.claims', '{"sub":"${COMERCIAL}"}', false);
        explain (analyze, timing off) select public.${funcao}(p_org => '${ORG}',
          p_usuario => '${COMERCIAL}', p_comandos => '{aguardando,ninguem}'${extra});`).match(
        /Execution Time: [\d.]+ ms/,
      )?.[0];
    for (let volta = 1; volta <= 3; volta++) {
      process.stdout.write(
        `\n[fork9047] volta ${volta} 9034: ${medir("fn_inbox_contagens_9034", "")} | 9047 sem recorte: ${medir("fn_inbox_contagens", "")} | com recorte: ${medir("fn_inbox_contagens", `, p_bloqueados => '${bloqueados}', p_canais => null`)}\n`,
      );
    }
  }, 120_000);
});
