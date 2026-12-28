/**
 * Fork 9034 — as contagens do Inbox por conjunto devolvem EXATAMENTE o que a
 * definição anterior devolvia. A variante em plpgsql do `comando_da_conversa` é
 * só MEDIDA aqui (função temporária); não vai para o banco.
 *
 * A régua antiga não é reescrita aqui: é o texto das próprias funções anteriores,
 * lido do `baseline.sql` (a última definição antes do bloco 9034) e criado com o
 * sufixo `_antiga`. Comparação por central, por quem pergunta e por filtro.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { lastLine, sql } from "./gov-helpers";

const P = "90349034";
const id = (grupo: string, n: number) => `${P}-${grupo}-4000-8000-${String(n).padStart(12, "0")}`;

const ORG_A = id("0000", 1); // com agente, roteador e pré-lançamento
const ORG_B = id("0000", 2); // sem automático nenhum
const ORG_VOLUME = id("0000", 3);

const GERENTE = id("1111", 1);
const ATENDENTE = id("1111", 2);
const COLEGA = id("1111", 3);
const DE_FORA = id("1111", 4); // gerente só da ORG_B
const REVOGADO = id("1111", 5);
/** Atendente responsável por parte dos números (dados inventados). */
const RESPONSAVEL = id("1111", 6);

const SETOR_1 = id("3333", 1);
const SETOR_2 = id("3333", 2);

/** 1 agente · 2 nenhum · 3 pré-lançamento · 4 pausado · 5 roteador · 6 desativado */
const sessao = (n: number) => id("2222", n);
const SESSAO_B = id("2222", 20);
const SESSAO_VOLUME_COM = id("2222", 30);
const SESSAO_VOLUME_SEM = id("2222", 31);
const SESSAO_VOLUME_LISTA = id("2222", 32);

const TELEFONE_NA_LISTA = "+5511987650001";

const baseline = readFileSync(resolve(__dirname, "../../supabase/baseline.sql"), "utf8");
const anterior = baseline.slice(0, baseline.indexOf("-- ---- contagens do Inbox por conjunto"));

function definicaoAnterior(abertura: string, fecho: string): string {
  const inicio = anterior.lastIndexOf(abertura);
  const fim = anterior.indexOf(fecho, inicio);
  if (inicio < 0 || fim < 0) throw new Error(`definição anterior não encontrada: ${abertura}`);
  return anterior.slice(inicio, fim + fecho.length);
}

function criarReguaAntiga(): void {
  sql(
    definicaoAnterior("create or replace function public.fn_inbox_contagens(", "\n$$;").replace(
      "public.fn_inbox_contagens(",
      "public.fn_inbox_contagens_antiga(",
    ),
  );
}

/** Um contato e uma conversa por linha; as variações saem do índice. */
function conversas(
  org: string,
  sessaoId: string,
  base: number,
  quantas: number,
  dono: string,
): string {
  const contato = `('${P}-4444-4000-8000-' || lpad((${base} + i)::text, 12, '0'))::uuid`;
  return `
    insert into public.contacts
      (id, organization_id, display_name, phone_number, force_human, is_blocked, is_personal, personal_owner_user_id)
    select ${contato}, '${org}', 'Inv ' || i,
           case when i = 1 and '${sessaoId}' = '${sessao(3)}' then '${TELEFONE_NA_LISTA}'
                else '+55119' || lpad((${base} + i)::text, 8, '0') end,
           i % 13 = 0, i % 17 = 0,
           i % 11 = 0,
           case when i % 11 = 0 then (case when i % 2 = 0 then '${ATENDENTE}' else '${COLEGA}' end)::uuid end
      from generate_series(1, ${quantas}) i;
    insert into public.conversations
      (id, organization_id, contact_id, channel_session_id, status, assigned_to_user_id,
       bot_silenced_until, sector_id, unread_count_for_assignee)
    select ('${P}-6666-4000-8000-' || lpad((${base} + i)::text, 12, '0'))::uuid, '${org}', ${contato},
           '${sessaoId}',
           (array['open','pending','ai_handling','claimed','closed','archived','open','open'])[1 + i % 8],
           case when i % 5 = 0 then '${dono}'::uuid end,
           case when i % 9 = 0 then 'infinity'::timestamptz when i % 19 = 0 then now() - interval '1 hour' end,
           case when '${org}' = '${ORG_A}' and i % 4 = 1 then '${SETOR_1}'::uuid
                when '${org}' = '${ORG_A}' and i % 4 = 2 then '${SETOR_2}'::uuid end,
           i % 3
      from generate_series(1, ${quantas}) i;`;
}

function agente(org: string, n: number, sessaoId: string): string {
  return `
    insert into public.ai_agents (id, organization_id, name, system_prompt)
      values ('${id("aaaa", n)}', '${org}', 'Inv agente ${n}', 'x');
    insert into public.ai_agent_versions
      (id, organization_id, agent_id, version_number, system_prompt, provider, model, channel_session_id, status)
      values ('${id("bbbb", n)}', '${org}', '${id("aaaa", n)}', 1, 'x', 'anthropic', 'm', '${sessaoId}', 'published');
    update public.ai_agents set published_version_id = '${id("bbbb", n)}' where id = '${id("aaaa", n)}';`;
}

function canal(org: string, sessaoId: string, nome: string, metadata: string): string {
  return `
    insert into public.channel_sessions
      (id, organization_id, provider, waha_session_name, webhook_secret_encrypted, status, display_name, metadata)
      values ('${sessaoId}', '${org}', 'waha', '${nome}', '\\x00'::bytea, 'WORKING', '${nome}', '${metadata}'::jsonb);`;
}

function semear(): void {
  const usuarios = [GERENTE, ATENDENTE, COLEGA, DE_FORA, REVOGADO, RESPONSAVEL];
  sql(`
    insert into auth.users (id, email) values
      ${usuarios.map((u, i) => `('${u}', 'fork9034-${i}@invariant.test')`).join(",")};
    insert into public.organizations (id, slug, legal_name, display_name, settings) values
      ('${ORG_A}', 'inv-9034-a', 'Inv A', 'Inv A', '{"visibility_mode":"own_and_unassigned"}'::jsonb),
      ('${ORG_B}', 'inv-9034-b', 'Inv B', 'Inv B', '{"visibility_mode":"own_and_unassigned"}'::jsonb),
      ('${ORG_VOLUME}', 'inv-9034-v', 'Inv V', 'Inv V', '{}'::jsonb);
    insert into public.user_organizations (user_id, organization_id, role, accepted_at, revoked_at) values
      ('${GERENTE}', '${ORG_A}', 'manager', now(), null),
      ('${ATENDENTE}', '${ORG_A}', 'agent', now(), null),
      ('${COLEGA}', '${ORG_A}', 'agent', now(), null),
      ('${DE_FORA}', '${ORG_B}', 'manager', now(), null),
      ('${REVOGADO}', '${ORG_A}', 'agent', now(), now()),
      ('${RESPONSAVEL}', '${ORG_A}', 'agent', now(), null),
      ('${GERENTE}', '${ORG_VOLUME}', 'manager', now(), null);
    insert into public.attendant_sectors (id, organization_id, name) values
      ('${SETOR_1}', '${ORG_A}', 'Inv 9034 um'), ('${SETOR_2}', '${ORG_A}', 'Inv 9034 dois');
    ${canal(ORG_A, sessao(1), "inv9034-1", '{"ai_gate":"open"}')}
    ${canal(ORG_A, sessao(2), "inv9034-2", '{"ai_gate":"allowlist","ai_gate_mode":"pre_go_live"}')}
    ${canal(ORG_A, sessao(3), "inv9034-3", `{"ai_gate":"allowlist","ai_gate_mode":"pre_go_live","ai_test_phone_numbers":["${TELEFONE_NA_LISTA}"]}`)}
    ${canal(ORG_A, sessao(4), "inv9034-4", '{"ai_gate":"open"}')}
    ${canal(ORG_A, sessao(5), "inv9034-5", "{}")}
    ${canal(ORG_A, sessao(6), "inv9034-6", '{"disabled":true}')}
    ${canal(ORG_B, SESSAO_B, "inv9034-b", '{"ai_gate":"open"}')}
    ${canal(ORG_VOLUME, SESSAO_VOLUME_COM, "inv9034-v1", '{"ai_gate":"open"}')}
    ${canal(ORG_VOLUME, SESSAO_VOLUME_SEM, "inv9034-v2", '{"ai_gate":"allowlist","ai_gate_mode":"pre_go_live"}')}
    ${agente(ORG_A, 1, sessao(1))}
    ${agente(ORG_A, 3, sessao(3))}
    ${agente(ORG_A, 4, sessao(4))}
    update public.ai_agents set paused_at = now() where id = '${id("aaaa", 4)}';
    insert into public.ai_routers (id, organization_id, channel_session_id, name, is_active)
      values ('${id("cccc", 1)}', '${ORG_A}', '${sessao(5)}', 'Inv roteador', true);
    insert into public.ai_router_members (router_id, agent_id, organization_id, intent_name, intent_description)
      values ('${id("cccc", 1)}', '${id("aaaa", 1)}', '${ORG_A}', 'vendas', 'x');
    ${canal(ORG_VOLUME, SESSAO_VOLUME_LISTA, "inv9034-v3", '{"ai_gate":"allowlist","ai_gate_mode":"pre_go_live"}')}
    ${agente(ORG_VOLUME, 30, SESSAO_VOLUME_COM)}
    ${agente(ORG_VOLUME, 32, SESSAO_VOLUME_LISTA)}
    ${[1, 2, 3, 4, 5, 6].map((n) => conversas(ORG_A, sessao(n), n * 1000, 40, ATENDENTE)).join("\n")}
    ${conversas(ORG_B, SESSAO_B, 20000, 40, DE_FORA)}
    ${conversas(ORG_VOLUME, SESSAO_VOLUME_COM, 30000, 400, GERENTE)}
    ${conversas(ORG_VOLUME, SESSAO_VOLUME_SEM, 40000, 2500, GERENTE)}
    ${conversas(ORG_VOLUME, SESSAO_VOLUME_LISTA, 50000, 100, GERENTE)}
    insert into public.conversation_participants (organization_id, conversation_id, user_id)
      select organization_id, id, '${ATENDENTE}' from public.conversations
       where organization_id = '${ORG_A}' and assigned_to_user_id is null order by id limit 3;
    -- ATENDENTE tem setor; COLEGA não tem. RESPONSAVEL responde por dois números.
    insert into public.attendant_sector_members (organization_id, sector_id, user_id)
      values ('${ORG_A}', '${SETOR_1}', '${ATENDENTE}');
    insert into public.channel_routing_policies (id, organization_id, channel_session_id) values
      ('${id("dddd", 1)}', '${ORG_A}', '${sessao(1)}'), ('${id("dddd", 2)}', '${ORG_A}', '${sessao(2)}');
    insert into public.channel_routing_responsibles (organization_id, policy_id, user_id) values
      ('${ORG_A}', '${id("dddd", 1)}', '${RESPONSAVEL}'), ('${ORG_A}', '${id("dddd", 2)}', '${RESPONSAVEL}');
  `);
}

function como(usuario: string | null, consulta: string): string {
  const papel = usuario
    ? `set role authenticated;\nselect set_config('request.jwt.claims', '{"sub":"${usuario}"}', false);`
    : "";
  // `jit` desligado: na produção ele nunca dispara (pg_stat_statements zerado) e
  // no banco descartável a compilação domina o tempo. Não muda resultado.
  return sql(`set jit = off;\n${papel}\n${consulta}`);
}

const FILTROS: Array<[string, string]> = [
  ["sem filtro", "null, null, null, false"],
  ["um número", `'${sessao(3)}', null, null, false`],
  ["um setor", `null, '${SETOR_1}', null, false`],
  ["um atendente", `null, null, '${ATENDENTE}', false`],
  ["só não lidas", "null, null, null, true"],
  ["número, setor, atendente e não lidas", `'${sessao(1)}', '${SETOR_1}', '${ATENDENTE}', true`],
  ["número desativado", `'${sessao(6)}', null, null, false`],
  ["número com lista", `'${sessao(2)}', null, null, false`],
];

function chamada(
  funcao: string,
  org: string,
  usuario: string,
  filtro: string,
  extra: string,
): string {
  return `public.${funcao}('${org}', ${filtro}, '${usuario}', ${extra},
    '{closed,archived,resolved}'::text[], '{closed,archived}'::text[],
    '{${sessao(6)}}'::uuid[], '{${SETOR_1},${SETOR_2}}'::uuid[], 100)::text`;
}

const EXTRAS: Array<[string, string]> = [
  [
    "com participadas",
    `array(select conversation_id from public.conversation_participants order by 1), '{aguardando,ninguem}'::text[], true`,
  ],
  ["fila sem automático", `'{}'::uuid[], '{aguardando,ninguem}'::text[], true`],
  [
    "fila com automático, sem pré-filtro",
    `'{}'::uuid[], '{aguardando,ninguem,automatico}'::text[], false`,
  ],
];

const SEM_PARTICIPADAS = `'{}'::uuid[], '{aguardando,ninguem}'::text[], true`;

beforeAll(() => {
  semear();
  criarReguaAntiga();
}, 120_000);

afterAll(() => {
  sql(`
    delete from public.conversations where organization_id = '${ORG_VOLUME}';
    delete from public.contacts where organization_id = '${ORG_VOLUME}';
    drop function public.fn_inbox_contagens_antiga(uuid, uuid, uuid, uuid, boolean, uuid, uuid[], text[], boolean, text[], text[], uuid[], uuid[], integer);
  `);
});

describe("fn_inbox_contagens: mesmos números por central, pessoa e filtro", () => {
  const pessoas: Array<[string, string | null, string]> = [
    ["gerente", GERENTE, GERENTE],
    ["atendente", ATENDENTE, ATENDENTE],
    ["colega", COLEGA, COLEGA],
    ["responsável por números", RESPONSAVEL, RESPONSAVEL],
    ["gerente de outra central", DE_FORA, DE_FORA],
    ["vínculo revogado", REVOGADO, REVOGADO],
    ["atendente perguntando pelo pessoal do colega", ATENDENTE, COLEGA],
    ["servidor (sem papel de usuário)", null, ATENDENTE],
  ];

  const casos = ["own_and_unassigned", "own_and_sector"].flatMap((modo) =>
    pessoas.map((p) => [modo, ...p] as const),
  );
  for (const [modo, nome, quem, alvo] of casos) {
    it(`${modo} · ${nome}`, () => {
      sql(`update public.organizations set settings = '{"visibility_mode":"${modo}"}'::jsonb
              where id in ('${ORG_A}', '${ORG_B}');`);
      for (const org of [ORG_A, ORG_B]) {
        const consultas = FILTROS.flatMap(([f, filtro]) =>
          EXTRAS.map(([e, extra]) => {
            return `select '${org} / ${f} / ${e}' || chr(9)
              || ${chamada("fn_inbox_contagens_antiga", org, alvo, filtro, extra)} || chr(9)
              || ${chamada("fn_inbox_contagens", org, alvo, filtro, extra)};`;
          }),
        );
        const linhas = como(quem, consultas.join("\n"))
          .split("\n")
          .filter((l) => l.includes("\t"));
        expect(linhas).toHaveLength(consultas.length);
        for (const linha of linhas) {
          const [rotulo, velho, novo] = linha.split("\t");
          expect(JSON.parse(novo!), rotulo).toEqual(JSON.parse(velho!));
        }
      }
    }, 400_000);
  }

  it("o dono vê o próprio pessoal; o colega não recebe o do dono", () => {
    sql(`update public.organizations set settings = '{"visibility_mode":"own_and_unassigned"}'::jsonb
          where id = '${ORG_A}';`);
    const linha = lastLine(
      como(
        COLEGA,
        `select coalesce(bool_or(do_usuario), false)::text || '|' || count(*)
           from public.fn_inbox_pessoais('${ORG_A}', '${ATENDENTE}');`,
      ),
    );
    expect(linha.split("|")[0]).toBe("false");
    const dono = JSON.parse(
      lastLine(
        como(
          ATENDENTE,
          `select ${chamada("fn_inbox_contagens", ORG_A, ATENDENTE, FILTROS[0]![1], EXTRAS[1]![1])};`,
        ),
      ),
    ) as { pessoal: number };
    expect(dono.pessoal).toBeGreaterThan(0);
  });

  it("o cenário não está vazio", () => {
    const placar = JSON.parse(
      lastLine(
        como(
          GERENTE,
          `select ${chamada("fn_inbox_contagens", ORG_A, GERENTE, FILTROS[0]![1], EXTRAS[0]![1])};`,
        ),
      ),
    ) as Record<string, number>;
    for (const chave of ["fila", "mine", "all", "closed", "archived"]) {
      expect(placar[chave], chave).toBeGreaterThanOrEqual(0);
    }
    expect(placar.fila).toBeGreaterThan(0);
    expect(placar.all).toBeGreaterThan(0);
  });
});

describe("separação entre centrais nas funções novas", () => {
  it("nenhum número conta conversa pessoal ou de outra central", () => {
    const pessoais = Number(
      lastLine(
        sql(`select count(*) from public.conversations c join public.contacts k on k.id = c.contact_id
              where c.organization_id = '${ORG_A}' and k.is_personal;`),
      ),
    );
    const [todas, donoVe] = lastLine(
      como(
        GERENTE,
        `select (${chamada("fn_inbox_contagens", ORG_A, GERENTE, FILTROS[0]![1], SEM_PARTICIPADAS)}::jsonb ->> 'all')
        || '|' || (${chamada("fn_inbox_contagens", ORG_A, GERENTE, FILTROS[0]![1], SEM_PARTICIPADAS)}::jsonb ->> 'pessoal');`,
      ),
    )
      .split("|")
      .map(Number);
    const esperado = Number(
      lastLine(
        sql(`select count(*) from public.conversations c join public.contacts k on k.id = c.contact_id
              where c.organization_id = '${ORG_A}' and not k.is_personal and c.status <> 'archived'
                and c.channel_session_id <> '${sessao(6)}';`),
      ),
    );
    expect(todas).toBe(esperado);
    expect(pessoais).toBeGreaterThan(0);
    expect(donoVe).toBe(0);
  });

  it("quem é de fora não recebe nada da central alheia", () => {
    const linha = lastLine(
      como(
        DE_FORA,
        `select (select count(*) from public.fn_inbox_pessoais('${ORG_A}', '${DE_FORA}'))
        || '|' || (select count(*) from public.fn_inbox_automatico_por_numero('${ORG_A}'))
        || '|' || public.fn_inbox_acesso('${ORG_A}')::text;`,
      ),
    );
    expect(linha).toBe("0|0|false");
  });

  it("anon não executa nenhuma delas", () => {
    const linha = lastLine(
      sql(`select bool_or(has_function_privilege('anon', p.oid, 'execute'))::text
             from pg_proc p where p.proname in
             ('fn_inbox_acesso','fn_inbox_pessoais','fn_inbox_automatico_por_numero');`),
    );
    expect(linha).toBe("false");
  });
});

/** Proposta B: o mesmo comando em plpgsql, que guarda o plano. Temporária, só para medir. */
function criarVarianteB(): void {
  sql(`
    create function public.comando_da_conversa_plpgsql(public.conversations)
    returns text language plpgsql stable security definer set search_path = public as $b$
    declare
      c alias for $1;
      v_comando text;
    begin
      v_comando := public.fn_comando_da_conversa(c.status, c.assigned_to_user_id, c.bot_silenced_until,
        c.contato_trava_humano, false, now(), coalesce(c.is_group, false));
      if v_comando <> 'automatico' then return v_comando; end if;
      if not public.fn_org_tem_automatico(c.organization_id) then return 'ninguem'; end if;
      if not public.fn_automatico_da_conversa(c.organization_id, c.channel_session_id, c.contact_id)
        then return 'aguardando'; end if;
      return 'automatico';
    end $b$;
    grant execute on function public.comando_da_conversa_plpgsql(public.conversations) to authenticated;`);
}

describe("tempo (só registra; não reprova)", () => {
  it("volume: mesmos números em cada filtro", () => {
    const filtros = [
      "null, null, null, false",
      `'${SESSAO_VOLUME_LISTA}', null, null, false`,
      `null, null, '${GERENTE}', false`,
      "null, null, null, true",
    ];
    for (const filtro of filtros) {
      for (const [, extra] of EXTRAS) {
        const [velho, novo] = ["fn_inbox_contagens_antiga", "fn_inbox_contagens"].map((f) =>
          JSON.parse(
            lastLine(como(GERENTE, `select ${chamada(f, ORG_VOLUME, GERENTE, filtro, extra)};`)),
          ),
        );
        expect(novo, filtro).toEqual(velho);
      }
    }
  }, 300_000);

  it("mais de 3.000 conversas, antes e depois", () => {
    criarVarianteB();
    const medir = (funcao: string) =>
      como(
        GERENTE,
        `explain (analyze, timing off) select ${chamada(funcao, ORG_VOLUME, GERENTE, FILTROS[0]![1], SEM_PARTICIPADAS)};`,
      ).match(/Execution Time: [\d.]+ ms/)?.[0];
    const comando = (funcao: string) =>
      como(
        GERENTE,
        `explain (analyze, timing off) select count(public.${funcao}(c)) from public.conversations c
             where organization_id = '${ORG_VOLUME}';`,
      ).match(/Execution Time: [\d.]+ ms/)?.[0];
    const linhas: string[] = [];
    for (let volta = 1; volta <= 3; volta++) {
      linhas.push(
        `[fork9034] volta ${volta} contagens antes: ${medir("fn_inbox_contagens_antiga")} | depois: ${medir("fn_inbox_contagens")}`,
        `[propostaB] volta ${volta} comando sql: ${comando("comando_da_conversa")} | plpgsql: ${comando("comando_da_conversa_plpgsql")}`,
      );
    }
    const diferentes = lastLine(
      sql(`select count(*) from public.conversations c
            where public.comando_da_conversa(c) is distinct from public.comando_da_conversa_plpgsql(c);`),
    );
    for (const f of ["fn_inbox_contagens_antiga", "fn_inbox_contagens"]) {
      const chamadas = sql(`set track_functions = 'all';
        begin;
        set local role authenticated;
        select set_config('request.jwt.claims', '{"sub":"${GERENTE}"}', true);
        select ${chamada(f, ORG_VOLUME, GERENTE, FILTROS[0]![1], SEM_PARTICIPADAS)};
        select 'F|' || string_agg(funcname || '=' || calls, ' ' order by calls desc, funcname)
          from pg_stat_xact_user_functions where calls > 10;
        rollback;`)
        .split("\n")
        .find((l) => l.startsWith("F|"));
      linhas.push(`[fork9034] chamadas ${f}: ${chamadas?.slice(2)}`);
    }
    process.stdout.write(
      `\n${linhas.join("\n")}\n[propostaB] respostas diferentes: ${diferentes}\n`,
    );
    sql("drop function public.comando_da_conversa_plpgsql(public.conversations);");
  }, 300_000);
});
