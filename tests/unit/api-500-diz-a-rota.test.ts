/**
 * DC-20261228-01: 500 de contagens, lista, mensagens, sino e claim precisa dizer a rota e a causa
 * no log, sem copiar a mensagem do banco (pode citar dado digitado).
 */
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GET as contagens } from "@/app/api/v1/conversations/counts/route";
import { GET as lista } from "@/app/api/v1/conversations/route";
import { GET as sino } from "@/app/api/v1/ai/inbox/route";
import { GET as mensagens } from "@/app/api/v1/conversations/[id]/messages/route";
import { POST as assumir } from "@/app/api/v1/conversations/[id]/claim/route";

const ORG = "11111111-1111-4111-8111-111111111111";
const DO_BANCO = "canceling statement due to statement timeout: valor-digitado";

const estado = vi.hoisted(() => ({
  semIdentidade: false,
  erroDoAuth: null as null | { name: string; message: string },
  setorFalha: false,
  erroDoHandler: null as null | number,
}));

// Toda consulta e RPC falha como o banco falha: os handlers usados são os REAIS.
vi.mock("@/lib/supabase/server", () => {
  const consulta: object = new Proxy(
    {},
    {
      get: (_alvo, metodo) =>
        metodo === "then"
          ? (ok: (v: unknown) => unknown) => Promise.resolve({ data: null, count: null, error: { message: DO_BANCO, code: "57014" } }).then(ok)
          : () => consulta,
    },
  );
  return {
    createClient: async () => ({
      auth: { getUser: async () => ({ data: { user: { id: "u" } }, error: estado.erroDoAuth }) },
      from: () => consulta,
      rpc: () => consulta,
    }),
  };
});
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/auth/server", () => ({ loadAuthUser: async () => (estado.semIdentidade ? null : { id: "u" }) }));
vi.mock("@/lib/auth/require-role", () => ({
  orgAtivaDaApi: async () => ({ ok: true, org: { orgId: ORG, role: "admin" } }),
  requireRole: async () => ({ ok: true, org: { orgId: ORG, role: "admin" }, user: { id: "u" } }),
}));
vi.mock("@/lib/channels/desativado", () => ({ idsDosCanaisDesativados: async () => [] }));
vi.mock("@/lib/ai/agents/org-tem-automatico", () => ({ orgTemAutomatico: async () => false }));
vi.mock("@/lib/inbox/recorte-do-setor", () => ({
  filtroDoSetorPara: async () => null,
  recorteDoSetorPara: async () => ({ bloqueados: [], filtro: null }),
  idsDoSetorEscolhido: async () => null,
  avisosDoSetor: async () => null,
  exigirConversaDoSetor: async (o: { requestId: string; aoFalhar?: (e: unknown) => void }) => {
    if (!estado.setorFalha) return null;
    o.aoFalhar?.(Object.assign(new Error(DO_BANCO), { code: "57014" }));
    return new Response("{}", { status: 503, headers: { "X-Request-Id": o.requestId } });
  },
}));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: async () => null }));
// Os handlers são os reais; o caso de status os troca por um ApiError escolhido.
vi.mock("@/app/api/v1/conversations/_handler", async (original) => {
  const real = await original<typeof import("@/app/api/v1/conversations/_handler")>();
  const { ApiError } = await vi.importActual<typeof import("@/lib/api/types")>("@/lib/api/types");
  return {
    ...real,
    listConversationsHandler: (...args: Parameters<typeof real.listConversationsHandler>) => {
      if (estado.erroDoHandler) throw new ApiError(estado.erroDoHandler, "internal_error", undefined, "r", DO_BANCO);
      return real.listConversationsHandler(...args);
    },
  };
});
vi.mock("@/app/api/v1/messages/_handler", async (original) => {
  const real = await original<typeof import("@/app/api/v1/messages/_handler")>();
  const { ApiError } = await vi.importActual<typeof import("@/lib/api/types")>("@/lib/api/types");
  return {
    ...real,
    listMessagesHandler: (...args: Parameters<typeof real.listMessagesHandler>) => {
      if (estado.erroDoHandler) throw new ApiError(estado.erroDoHandler, "internal_error", undefined, "r", DO_BANCO);
      return real.listMessagesHandler(...args);
    },
  };
});
vi.mock("@/lib/ai/avisos-em-janelas", () => ({
  lerAvisosEmJanelas: async () => ({ linhas: [], completo: false, erro: DO_BANCO, codigo: "57014" }),
}));

const linhas: string[] = [];
beforeEach(() => {
  linhas.length = 0;
  Object.assign(estado, { semIdentidade: false, erroDoAuth: null, setorFalha: false, erroDoHandler: null });
  vi.spyOn(console, "error").mockImplementation((l: string) => void linhas.push(l));
});
afterEach(() => vi.restoreAllMocks());

const ID = "22222222-2222-4222-8222-222222222222";
const ctx = { params: Promise.resolve({ id: ID }) };
const pedido = (url: string, init?: ConstructorParameters<typeof NextRequest>[1]) =>
  new NextRequest(`http://localhost${url}`, init);

describe("o 500 diz de onde veio", () => {
  it.each([
    ["contagens", "GET", "/api/v1/conversations/counts",
      () => contagens(pedido("/api/v1/conversations/counts?somente=fila"))],
    ["contagens completas", "GET", "/api/v1/conversations/counts",
      () => contagens(pedido("/api/v1/conversations/counts?search=valor-digitado"))],
    ["lista", "GET", "/api/v1/conversations", () => lista(pedido("/api/v1/conversations"))],
    ["mensagens", "GET", "/api/v1/conversations/[id]/messages",
      () => mensagens(pedido(`/api/v1/conversations/${ID}/messages`), ctx)],
    ["sino", "GET", "/api/v1/ai/inbox", () => sino(pedido("/api/v1/ai/inbox"))],
    ["claim", "POST", "/api/v1/conversations/[id]/claim",
      () => assumir(pedido(`/api/v1/conversations/${ID}/claim`, { method: "POST", body: "{}" }), ctx)],
  ])("%s", async (_nome, metodo, rota, chamar) => {
    const resposta = await chamar();
    expect(resposta.status).toBe(500);
    expect(linhas).toHaveLength(1);
    expect(JSON.parse(linhas[0]!)).toMatchObject({
      metodo,
      rota,
      codigo: "57014",
      causa: "tempo_limite_da_consulta",
      duracao_ms: expect.any(Number),
      requestId: resposta.headers.get("X-Request-Id"),
    });
    expect(linhas[0]).not.toContain("valor-digitado");
    expect(linhas[0]).not.toContain(ID);
  });
});

describe("o 503 de mensagens e claim também", () => {
  const ler = () => mensagens(pedido(`/api/v1/conversations/${ID}/messages`), ctx);
  const pegar = () =>
    assumir(pedido(`/api/v1/conversations/${ID}/claim`, { method: "POST", body: "{}" }), ctx);

  it.each([
    ["mensagens: Auth fora do ar", { erroDoAuth: { name: "AuthRetryableFetchError", message: "fetch failed" } },
      ler, "/api/v1/conversations/[id]/messages", "falha_de_rede_ou_tempo"],
    ["mensagens: identidade não lida", { semIdentidade: true },
      ler, "/api/v1/conversations/[id]/messages", "identidade_indisponivel"],
    ["mensagens: setor", { setorFalha: true },
      ler, "/api/v1/conversations/[id]/messages", "tempo_limite_da_consulta"],
    ["claim: setor", { setorFalha: true },
      pegar, "/api/v1/conversations/[id]/claim", "tempo_limite_da_consulta"],
  ])("%s", async (_nome, falha, chamar, rota, causa) => {
    Object.assign(estado, falha);
    const resposta = await chamar();
    expect(resposta.status).toBe(503);
    const daRota = linhas.map((l) => JSON.parse(l)).filter((l) => l.msg === "api: falha na rota");
    expect(daRota).toHaveLength(1);
    expect(daRota[0]).toMatchObject({
      rota,
      causa,
      status: 503,
      duracao_ms: expect.any(Number),
      requestId: resposta.headers.get("X-Request-Id"),
    });
    expect(linhas).toHaveLength(1);
  });
});

describe("o status do log é o da resposta", () => {
  it.each([
    ["lista", () => lista(pedido("/api/v1/conversations"))],
    ["mensagens", () => mensagens(pedido(`/api/v1/conversations/${ID}/messages`), ctx)],
  ])("%s: 503 do handler sai como 503", async (_nome, chamar) => {
    estado.erroDoHandler = 503;
    const resposta = await chamar();
    expect(resposta.status).toBe(503);
    expect(linhas).toHaveLength(1);
    expect(JSON.parse(linhas[0]!)).toMatchObject({ status: 503 });
  });
});
