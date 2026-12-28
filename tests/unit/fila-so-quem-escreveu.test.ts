/**
 * DC-20261228-01: a aba Fila e o número dela pedem só quem já escreveu. As demais abas e a
 * busca não. (Os números sem etiqueta vêm da função do banco: prova em `tests/invariants`.)
 */
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { listConversationsHandler } from "@/app/api/v1/conversations/_handler";
import { GET as contagens } from "@/app/api/v1/conversations/counts/route";

const consultas = vi.hoisted(() => [] as string[][]);
const rpcs = vi.hoisted(() => [] as Array<Record<string, unknown>>);
const consulta = vi.hoisted(() => () => {
  const passos: string[] = [];
  consultas.push(passos);
  const q: object = new Proxy(
    {},
    {
      get: (_alvo, metodo) =>
        metodo === "then"
          ? (ok: (v: unknown) => unknown) =>
              Promise.resolve({ data: [{ id: "fila-1" }], count: 0, error: null }).then(ok)
          : (...args: unknown[]) => (passos.push(`${String(metodo)} ${args.map(String).join(" ")}`), q),
    },
  );
  return q;
});

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "u" } }, error: null }) },
    from: consulta,
    rpc: async (_nome: string, argumentos: Record<string, unknown>) => {
      rpcs.push(argumentos);
      return {
        data: { fila: 0, automatico: 0, mine: 0, all: 0, closed: 0, archived: 0, pessoal: 0, por_fila: {} },
        error: null,
      };
    },
  }),
}));
vi.mock("@/lib/auth/server", () => ({ loadAuthUser: async () => ({ id: "u" }) }));
vi.mock("@/lib/auth/require-role", () => ({
  orgAtivaDaApi: async () => ({ ok: true, org: { orgId: "org", role: "admin" } }),
}));
vi.mock("@/lib/channels/desativado", () => ({ idsDosCanaisDesativados: async () => [] }));
vi.mock("@/lib/ai/agents/org-tem-automatico", () => ({ orgTemAutomatico: async () => false }));

const FILTRO = "eq cliente_ja_escreveu true";
/** As consultas que pedem a Fila (por comando) têm de levar o filtro; as outras, não. */
const daFila = () => consultas.filter((p) => p.some((x) => x.startsWith("in comando_da_conversa")));

async function listar(q: Record<string, unknown>) {
  await listConversationsHandler(
    { from: consulta, rpc: async () => ({ data: [], error: null }) } as never,
    { organization_id: "org", actor: { type: "user", id: "u" }, requestId: "r" },
    { limit: 20, ...q } as never,
  );
  return consultas.flat();
}

beforeEach(() => {
  consultas.length = 0;
  rpcs.length = 0;
});

describe("a Fila mostra só quem já escreveu", () => {
  it.each([
    ["Fila", { comando: ["aguardando", "ninguem"] }],
    ["Fila, recentes", { comando: ["aguardando", "ninguem", "automatico"], ordem_fila: "recentes" }],
  ])("%s: filtra", async (_nome, q) => {
    expect(await listar(q)).toContain(FILTRO);
  });

  it.each([
    ["Todas", { exclude_archived: true }],
    ["Automático", { comando: ["automatico"] }],
    ["Minhas", { assigned_to: "me" }],
    ["fechadas sem dono", { assigned_to: "unassigned", status: ["closed"] }],
    ["busca dentro da Fila", { comando: ["aguardando", "ninguem"], search: "ana" }],
    ["conversas do contato", { contact_id: "c" }],
  ])("%s: não filtra", async (_nome, q) => {
    expect(await listar(q)).not.toContain(FILTRO);
  });

  it("número sem etiqueta: a função recebe a marca, e o pré-filtro continua ligado", async () => {
    const r = await contagens(new NextRequest("http://localhost/api/v1/conversations/counts"));
    expect(r.status).toBe(200);
    expect(rpcs.at(-1)!.p_comandos).toContain("so_quem_escreveu");
    expect(rpcs.at(-1)!.p_prefiltro).toBe(true);
  });

  it.each(["?somente=fila", "?tag=vip"])("número da Fila %s: toda consulta da Fila filtra", async (busca) => {
    const r = await contagens(new NextRequest(`http://localhost/api/v1/conversations/counts${busca}`));
    expect(r.status).toBe(200);
    // O número da aba Automático usa `eq comando_da_conversa`, e fica como está.
    expect(daFila().length).toBeGreaterThan(0);
    for (const passos of daFila()) expect(passos).toContain(FILTRO);
  });
});
