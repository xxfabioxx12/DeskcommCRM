/**
 * DC-20261228-01: lista, mensagens e contagens dizem quanto cada etapa levou, sem dado nenhum.
 */
import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

import { GET as contagens } from "@/app/api/v1/conversations/counts/route";
import { GET as lista } from "@/app/api/v1/conversations/route";
import { GET as mensagens } from "@/app/api/v1/conversations/[id]/messages/route";
import { CABECALHO_DA_CHEGADA, cronometrar } from "@/lib/api/tempo-por-etapa";

const estado = vi.hoisted(() => ({ erro: null as null | { message: string; code: string } }));

vi.mock("@/lib/supabase/server", () => {
  const consulta: object = new Proxy(
    {},
    {
      get: (_alvo, metodo) =>
        metodo === "then"
          ? (ok: (v: unknown) => unknown) => Promise.resolve({ data: [{}], count: 0, error: estado.erro }).then(ok)
          : () => consulta,
    },
  );
  return {
    createClient: async () => ({
      auth: { getUser: async () => ({ data: { user: { id: "u" } }, error: null }) },
      from: () => consulta,
      rpc: () => consulta,
    }),
  };
});
vi.mock("@/lib/auth/server", () => ({ loadAuthUser: async () => ({ id: "u" }) }));
vi.mock("@/lib/auth/require-role", () => ({
  orgAtivaDaApi: async () => ({ ok: true, org: { orgId: "11111111-1111-4111-8111-111111111111", role: "admin" } }),
}));
vi.mock("@/lib/channels/desativado", () => ({ idsDosCanaisDesativados: async () => [] }));
vi.mock("@/lib/ai/agents/org-tem-automatico", () => ({ orgTemAutomatico: async () => false }));
vi.mock("@/lib/inbox/recorte-do-setor", () => ({
  filtroDoSetorPara: async () => null,
  idsDoSetorEscolhido: async () => null,
  exigirConversaDoSetor: async () => null,
}));
vi.mock("@/app/api/v1/conversations/_handler", async (original) => ({
  ...(await original<typeof import("@/app/api/v1/conversations/_handler")>()),
  listConversationsHandler: async () => ({ conversations: [], cursor: null, has_more: false }),
}));
vi.mock("@/app/api/v1/messages/_handler", async (original) => ({
  ...(await original<typeof import("@/app/api/v1/messages/_handler")>()),
  listMessagesHandler: async () => ({ messages: [], cursor: null, has_more: false }),
}));

const ID = "22222222-2222-4222-8222-222222222222";
const pedido = (url: string, headers?: HeadersInit) => new NextRequest(`http://localhost${url}`, { headers });
const FORMA = /^(?:(?:antes|fila|sessao|setor|consulta|nomes|total);dur=\d+\.\d(?:, |$))+$/;
const etapas = (r: Response) => (r.headers.get("Server-Timing") ?? "").split(", ").map((e) => e.split(";")[0]);

describe("Server-Timing do Inbox", () => {
  it.each([
    ["mensagens", ["antes", "fila", "sessao", "setor", "consulta", "nomes", "total"],
      (h: HeadersInit) => mensagens(pedido(`/api/v1/conversations/${ID}/messages`, h), { params: Promise.resolve({ id: ID }) })],
    ["lista", ["antes", "fila", "sessao", "setor", "consulta", "nomes", "total"],
      (h: HeadersInit) => lista(pedido("/api/v1/conversations", h))],
    ["contagens da fila", ["antes", "fila", "sessao", "setor", "total"],
      (h: HeadersInit) => contagens(pedido("/api/v1/conversations/counts?somente=fila", h))],
  ])("%s", async (_nome, esperadas, chamar) => {
    estado.erro = null;
    const r = await chamar({ [CABECALHO_DA_CHEGADA]: String(Date.now() - 20) });
    expect(r.status).toBe(200);
    expect(r.headers.get("Server-Timing")).toMatch(FORMA);
    expect(etapas(r)).toEqual(esperadas);
  });

  it("não informa tempo em resposta que não é 200", async () => {
    const tempo = await cronometrar(pedido("/x"));
    expect(tempo.anexar(new Response(null, { status: 404 })).headers.get("Server-Timing")).toBeNull();
    estado.erro = { message: "texto-do-banco", code: "57014" };
    const r = await contagens(pedido("/api/v1/conversations/counts?somente=fila"));
    expect(r.status).toBe(500);
    expect(r.headers.get("Server-Timing")).toBeNull();
  });
});
