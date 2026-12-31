/**
 * Fork 9066 — atribuir conversa não apaga a marca de não vista. O contador só
 * zera quando alguém abre (mark-read) ou quando sai resposta. Dados inventados.
 */
import { beforeAll, describe, expect, it } from "vitest";

import { lastLine, sql, writeCountAs } from "./gov-helpers";

const id = (grupo: string, n: number) =>
  `90669066-${grupo}-4000-8000-${String(n).padStart(12, "0")}`;

const ORG = id("0000", 1);
const OUTRA_ORG = id("0000", 2);
const A = id("1111", 1);
const B = id("1111", 2);
const DE_FORA = id("1111", 3);
const NUMERO = id("2222", 1);
const NUMERO_OUTRA = id("2222", 2);
const NUMERO_DE_A = id("2222", 3);
const NUMERO_DE_B = id("2222", 4);
const FUNIL = id("5555", 1);
const ETAPA = id("5555", 2);
const contato = (n: number) => id("3333", n);
const conversa = (n: number) => id("4444", n);
const NEGOCIO = id("6666", 1);

const como = (usuario: string | null) =>
  usuario === null
    ? "set role service_role;"
    : `set role authenticated;
       select set_config('request.jwt.claims', '{"sub":"${usuario}"}', false);`;

function atribui(
  quem: string | null,
  n: number,
  para: string | null,
  motivo: string,
  travaSemDono = false,
  organizacao = ORG,
): void {
  sql(`${como(quem)}
    select public.fn_conversation_assign('${organizacao}', '${conversa(n)}',
      ${para ? `'${para}'` : "null"}, '${motivo}', null, ${travaSemDono});`);
}

/** contador | dono | situação | tem data de atribuição | IA calada | número */
function estado(n: number): string {
  return lastLine(
    sql(`select concat_ws('|', unread_count_for_assignee, coalesce(assigned_to_user_id::text, '-'),
                status, (assigned_at is not null)::text,
                coalesce((bot_silenced_until = 'infinity')::text, '-'), channel_session_id)
           from public.conversations where id = '${conversa(n)}';`),
  );
}

function nova(n: number, dono: string | null, naoLidas = 3, numero = NUMERO, doContato = n): void {
  sql(`
    insert into public.contacts (id, organization_id, display_name)
      values ('${contato(doContato)}', '${ORG}', 'Inv ${doContato}') on conflict (id) do nothing;
    insert into public.conversations
      (id, organization_id, contact_id, channel_session_id, status, assigned_to_user_id,
       assigned_at, unread_count_for_assignee)
    values ('${conversa(n)}', '${ORG}', '${contato(doContato)}', '${numero}',
            '${dono ? "claimed" : "open"}', ${dono ? `'${dono}', now()` : "null, null"}, ${naoLidas});`);
}

beforeAll(() => {
  const canal = (sessao: string, org: string, nome: string) =>
    `insert into public.channel_sessions (id, organization_id, provider, waha_session_name, webhook_secret_encrypted, status)
       values ('${sessao}', '${org}', 'waha', '${nome}', '\\x00'::bytea, 'WORKING');`;
  sql(`
    insert into auth.users (id, email) values
      ('${A}', 'fork9066-a@invariant.test'), ('${B}', 'fork9066-b@invariant.test'),
      ('${DE_FORA}', 'fork9066-fora@invariant.test');
    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG}', 'inv-9066', 'Inv', 'Inv'), ('${OUTRA_ORG}', 'inv-9066-outra', 'Outra', 'Outra');
    insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
      ('${A}', '${ORG}', 'agent', now()), ('${B}', '${ORG}', 'agent', now()),
      ('${DE_FORA}', '${OUTRA_ORG}', 'agent', now());
    ${canal(NUMERO, ORG, "inv9066-1")} ${canal(NUMERO_OUTRA, OUTRA_ORG, "inv9066-2")}
    ${canal(NUMERO_DE_A, ORG, "inv9066-a")} ${canal(NUMERO_DE_B, ORG, "inv9066-b")}
    insert into public.channel_routing_policies (id, organization_id, channel_session_id) values
      ('${id("7777", 1)}', '${ORG}', '${NUMERO_DE_A}'), ('${id("7777", 2)}', '${ORG}', '${NUMERO_DE_B}');
    insert into public.channel_routing_responsibles (organization_id, policy_id, user_id) values
      ('${ORG}', '${id("7777", 1)}', '${A}'), ('${ORG}', '${id("7777", 2)}', '${B}');
    insert into public.crm_pipelines (id, organization_id, name, slug)
      values ('${FUNIL}', '${ORG}', 'Inv 9066', 'inv-9066');
    insert into public.crm_stages (id, organization_id, pipeline_id, name, slug, position)
      values ('${ETAPA}', '${ORG}', '${FUNIL}', 'Novo', 'novo-9066', 1000);
    insert into public.contacts (id, organization_id, display_name)
      values ('${contato(90)}', '${OUTRA_ORG}', 'Inv outra');
    insert into public.conversations
      (id, organization_id, contact_id, channel_session_id, status, unread_count_for_assignee)
      values ('${conversa(90)}', '${OUTRA_ORG}', '${contato(90)}', '${NUMERO_OUTRA}', 'open', 3);
  `);
});

describe("fork 9066: atribuir preserva a marca de não vista", () => {
  it("atribuição automática", () => {
    nova(1, null);
    atribui(null, 1, A, "routing");
    expect(estado(1)).toBe(`3|${A}|claimed|true|-|${NUMERO}`);
  });

  it("transferência por pessoa, com o negócio aberto indo junto", () => {
    nova(2, A);
    sql(`insert into public.crm_leads
           (id, organization_id, pipeline_id, stage_id, title, contact_id, status, owner_user_id, owner_kind)
         values ('${NEGOCIO}', '${ORG}', '${FUNIL}', '${ETAPA}', 'Inv', '${contato(2)}', 'open', '${A}', 'user');`);
    atribui(A, 2, B, "transfer");
    expect(estado(2)).toBe(`3|${B}|claimed|true|true|${NUMERO}`);
    expect(
      lastLine(sql(`select owner_user_id from public.crm_leads where id = '${NEGOCIO}';`)),
    ).toBe(B);
  });

  it("Assumir", () => {
    nova(3, null);
    atribui(A, 3, A, "claim", true);
    expect(estado(3)).toBe(`3|${A}|claimed|true|true|${NUMERO}`);
  });

  it("soltar a conversa", () => {
    nova(4, A);
    atribui(A, 4, null, "release");
    expect(estado(4)).toBe(`3|-|open|false|-|${NUMERO}`);
  });

  it("o número segue o dono e a conversa que continua também preserva", () => {
    nova(5, A, 2, NUMERO_DE_A, 5);
    atribui(A, 5, B, "transfer");
    expect(estado(5)).toBe(`2|${B}|claimed|true|true|${NUMERO_DE_B}`);
    nova(6, A, 4, NUMERO_DE_A, 6);
    nova(7, null, 1, NUMERO_DE_B, 6);
    atribui(A, 6, B, "transfer");
    expect(estado(6)).toBe(`4|${B}|claimed|true|true|${NUMERO_DE_A}`);
    expect(estado(7)).toBe(`1|${B}|claimed|true|true|${NUMERO_DE_B}`);
  });

  it("conversa já vista continua sem marca", () => {
    nova(8, null, 0);
    atribui(null, 8, A, "routing");
    expect(estado(8).startsWith("0|")).toBe(true);
  });

  it("abrir (mark-read) e resposta continuam zerando", () => {
    nova(9, A);
    nova(10, A);
    expect(
      writeCountAs(
        A,
        `update public.conversations set unread_count_for_assignee = 0
                        where id = '${conversa(9)}' and organization_id = '${ORG}'`,
      ),
    ).toBe(1);
    sql(
      `select public.fn_mark_conversation_message('${conversa(10)}', 'outbound', 'resposta', now());`,
    );
    expect(estado(9).startsWith("0|")).toBe(true);
    expect(estado(10).startsWith("0|")).toBe(true);
  });

  it("uma central não mexe na conversa da outra", () => {
    const antes = estado(90);
    expect(() => atribui(A, 90, A, "claim", true, OUTRA_ORG)).toThrow();
    atribui(A, 90, A, "claim", true);
    atribui(DE_FORA, 1, DE_FORA, "claim", true, OUTRA_ORG);
    expect(estado(90)).toBe(antes);
    expect(estado(1)).toBe(`3|${A}|claimed|true|-|${NUMERO}`);
  });
});
