/**
 * Fork 9053 — a Fila mostra só quem já escreveu. A marca 'so_quem_escreveu' em
 * p_comandos tira da Fila (número e mapa por setor) quem não tem
 * `last_inbound_at` nem mensagem recebida; as outras abas não mudam. Dados
 * inventados.
 */
import { beforeAll, describe, expect, it } from "vitest";

import { lastLine, sql } from "./gov-helpers";

const id = (grupo: string, n: number) =>
  `90539053-${grupo}-4000-8000-${String(n).padStart(12, "0")}`;
const ORG = id("0000", 1);
const GERENTE = id("1111", 1);
const NUMERO = id("2222", 1);
const OUTRO_NUMERO = id("2222", 2);
const FILA = id("3333", 1);

/** 1 escreveu · 2 nunca · 3 só reação (sem a data) · 4 só nós escrevemos · 5 escreveu, respondido */
const CONVERSAS = [1, 2, 3, 4, 5];

function contar(marca: boolean, extra = "", dois = ""): Record<string, unknown> {
  const comandos = marca ? "{aguardando,ninguem,so_quem_escreveu}" : "{aguardando,ninguem}";
  return JSON.parse(
    lastLine(
      sql(`set role authenticated;
        select set_config('request.jwt.claims', '{"sub":"${GERENTE}"}', false);
        select public.fn_inbox_contagens(p_org => '${ORG}', p_usuario => '${GERENTE}',
          p_comandos => '${comandos}', p_setores => '{${FILA}}'${extra}${dois});`),
    ),
  ) as Record<string, unknown>;
}

/** A lista como o app a pede: o filtro é o campo calculado. */
function lista(filtro: string): string {
  return lastLine(
    sql(`set role authenticated;
      select set_config('request.jwt.claims', '{"sub":"${GERENTE}"}', false);
      select coalesce(string_agg(right(c.id::text, 1), ',' order by c.id), '') from public.conversations c
       where c.organization_id = '${ORG}' and ${filtro};`),
  );
}
const NA_FILA = "public.comando_da_conversa(c) in ('aguardando','ninguem')";

beforeAll(() => {
  const canal = (n: string, nome: string) => `
    insert into public.channel_sessions
      (id, organization_id, provider, waha_session_name, webhook_secret_encrypted, status, display_name)
      values ('${n}', '${ORG}', 'waha', '${nome}', '\\x00'::bytea, 'WORKING', '${nome}');`;
  sql(`
    insert into auth.users (id, email) values ('${GERENTE}', 'fork9053@invariant.test');
    insert into public.organizations (id, slug, legal_name, display_name) values ('${ORG}', 'inv-9053', 'Inv', 'Inv');
    insert into public.user_organizations (user_id, organization_id, role, accepted_at)
      values ('${GERENTE}', '${ORG}', 'manager', now());
    insert into public.attendant_sectors (id, organization_id, name) values ('${FILA}', '${ORG}', 'Inv 9053');
    ${canal(NUMERO, "inv9053-1")} ${canal(OUTRO_NUMERO, "inv9053-2")}
    ${CONVERSAS.map(
      (n) => `
    insert into public.contacts (id, organization_id, display_name, phone_number)
      values ('${id("4444", n)}', '${ORG}', 'Inv ${n}', '+551190539053${n}');
    insert into public.conversations (id, organization_id, contact_id, channel_session_id, status, sector_id)
      values ('${id("6666", n)}', '${ORG}', '${id("4444", n)}', '${NUMERO}', 'open', '${FILA}');`,
    ).join("")}
    ${(
      [
        [3, "inbound"],
        [4, "outbound"],
      ] as const
    )
      .map(
        ([n, direcao]) => `
    insert into public.messages (organization_id, conversation_id, channel_session_id, contact_id, type, direction, body, sent_at)
      values ('${ORG}', '${id("6666", n)}', '${NUMERO}', '${id("4444", n)}', 'text', '${direcao}', 'x', now());`,
      )
      .join("")}
    update public.conversations set last_inbound_at = now()
      where id in ('${id("6666", 1)}', '${id("6666", 5)}');
    update public.conversations set last_inbound_at = null
      where id in ('${id("6666", 2)}', '${id("6666", 3)}', '${id("6666", 4)}');
    update public.conversations set last_outbound_at = now() where id = '${id("6666", 5)}';
  `);
});

describe("a Fila só com quem já escreveu", () => {
  it("sai quem nunca escreveu; reação sem data fica; número = lista", () => {
    expect(lista(`${NA_FILA} and public.cliente_ja_escreveu(c)`)).toBe("1,3,5");
    expect(contar(true)).toMatchObject({ fila: 3, por_fila: { [FILA]: 3 } });
  });

  it("Todas continua com as cinco, e sem a marca a Fila conta como antes", () => {
    expect(lista("true")).toBe("1,2,3,4,5");
    expect(contar(true)).toMatchObject({ all: 5 });
    expect(contar(false)).toMatchObject({ fila: 5, all: 5, por_fila: { [FILA]: 5 } });
  });

  it("a marca só muda a fila e o mapa por fila", () => {
    const { fila: _f, por_fila: _p, ...comMarca } = contar(true);
    const { fila: _f2, por_fila: _p2, ...semMarca } = contar(false);
    expect(comMarca).toEqual(semMarca);
  });

  it("vale na assinatura de recorte, por número bloqueado e por setor da tela", () => {
    const dois = (bloqueados: string, canais: string) =>
      `, p_bloqueados => '${bloqueados}', p_canais => ${canais}`;
    expect(contar(true, "", dois("{}", "null"))).toMatchObject({ fila: 3 });
    expect(contar(true, "", dois(`{${OUTRO_NUMERO}}`, `'{${NUMERO}}'`))).toMatchObject({ fila: 3 });
    expect(contar(true, "", dois(`{${NUMERO}}`, "null"))).toMatchObject({ fila: 0 });
    expect(contar(true, `, p_setor => '${FILA}'`)).toMatchObject({ fila: 3 });
  });

  it("quando o cliente escreve, entra na Fila", () => {
    sql(`select public.fn_mark_conversation_message('${id("6666", 2)}', 'inbound', 'oi', now());`);
    expect(lista(`${NA_FILA} and public.cliente_ja_escreveu(c)`)).toBe("1,2,3,5");
    expect(contar(true)).toMatchObject({ fila: 4 });
  });

  it("anon não executa o campo", () => {
    expect(
      lastLine(
        sql(
          `select has_function_privilege('anon', 'public.cliente_ja_escreveu(public.conversations)', 'execute')::text;`,
        ),
      ),
    ).toBe("false");
  });

  it("tempo com 3.000 conversas, 600 sem escrever (só registra)", () => {
    sql(`
      insert into public.contacts (id, organization_id, display_name, phone_number)
        select ('90539053-5555-4000-8000-' || lpad(i::text, 12, '0'))::uuid, '${ORG}', 'Vol ' || i,
               '+55119' || lpad((90530000 + i)::text, 8, '0') from generate_series(1, 3000) i;
      insert into public.conversations (organization_id, contact_id, channel_session_id, status, last_inbound_at)
        select '${ORG}', ('90539053-5555-4000-8000-' || lpad(i::text, 12, '0'))::uuid, '${NUMERO}', 'open',
               case when i % 5 = 0 then null else now() end from generate_series(1, 3000) i;
      analyze public.conversations;`);
    const medir = (comandos: string) =>
      sql(`set jit = off; set role authenticated;
        select set_config('request.jwt.claims', '{"sub":"${GERENTE}"}', false);
        explain (analyze, timing off) select public.fn_inbox_contagens(p_org => '${ORG}',
          p_usuario => '${GERENTE}', p_comandos => '${comandos}');`).match(
        /Execution Time: [\d.]+ ms/,
      )?.[0];
    const pagina = (filtro: string) =>
      sql(`set jit = off; set role authenticated;
        select set_config('request.jwt.claims', '{"sub":"${GERENTE}"}', false);
        explain (analyze, timing off) select c.id from public.conversations c
         where c.organization_id = '${ORG}' and c.assigned_to_user_id is null
           and c.status not in ('closed','archived','resolved') and ${filtro}
         order by c.awaiting_since asc nulls last, c.id limit 51;`).match(
        /Execution Time: [\d.]+ ms/,
      )?.[0];
    for (let volta = 1; volta <= 3; volta++) {
      process.stdout.write(
        `\n[fork9053] volta ${volta} contagem sem marca: ${medir("{aguardando,ninguem}")} | com marca: ${medir("{aguardando,ninguem,so_quem_escreveu}")} | pagina sem: ${pagina(NA_FILA)} | com: ${pagina(`${NA_FILA} and public.cliente_ja_escreveu(c)`)}\n`,
      );
    }
  }, 120_000);
});
