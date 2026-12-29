/**
 * O arquivo anunciado pelo webhook pode sumir do canal antes do download (o
 * canal apaga o que baixou depois de um prazo). Repetir o mesmo endereço nunca
 * resolve: é preciso pedir a mídia da mensagem de novo. Dados inventados.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const upload = vi.fn(async (..._a: unknown[]) => ({ data: {}, error: null }));
const linhas: Record<string, unknown> = {
  messages: {
    id: "msg1",
    organization_id: "org1",
    conversation_id: "conv1",
    channel_session_id: "canal1",
    contact_id: "contato1",
    external_id: "ABC123",
    type: "audio",
    media_url: "http://localhost:3000/api/files/sessao1/ABC123.oga",
    media_mime: "audio/ogg",
    media_storage_path: null,
    metadata: {},
    direction: "inbound",
    sent_via: "external_device",
  },
  channel_sessions: { provider: "waha", waha_session_name: "sessao1", metadata: { guardar_historico: true } },
  conversations: { is_group: false, group_chat_id: null },
  contacts: { phone_number: "+10000000001", wa_identity: null, wa_lid: null },
};

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (tabela: string) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const q: any = {
        select: () => q,
        update: () => q,
        eq: () => q,
        filter: () => q,
        maybeSingle: async () => ({ data: linhas[tabela], error: null }),
        then: (ok: (v: unknown) => unknown) => ok({ data: [{ id: "msg1" }], error: null }),
      };
      return q;
    },
    storage: { from: () => ({ upload, remove: async () => ({ error: null }) }) },
    rpc: async () => ({ error: null }),
  }),
}));

import { persistMessageMedia } from "@/workers/media-persist-worker";

const evento = {
  id: "ev1",
  organization_id: "org1",
  entity_id: "msg1",
  payload: { message_id: "msg1" },
  attempts: 0,
} as unknown as Parameters<typeof persistMessageMedia>[0];

let pedidos: string[] = [];
let respostaDaMensagem: unknown;
let statusDoPedido = 200;

beforeEach(() => {
  pedidos = [];
  statusDoPedido = 200;
  linhas.channel_sessions = { provider: "waha", waha_session_name: "sessao1", metadata: { guardar_historico: true } };
  upload.mockClear();
  vi.stubEnv("WAHA_API_BASE_URL", "http://waha.interno:3000");
  vi.stubEnv("WAHA_API_KEY", "chave-inventada");
  vi.stubGlobal("fetch", async (alvo: string | URL) => {
    const url = String(alvo);
    pedidos.push(url);
    if (url.includes("/messages/")) return Response.json(respostaDaMensagem, { status: statusDoPedido });
    if (url.endsWith("/ABC123.oga")) return new Response("não existe", { status: 404 });
    return new Response("bytes", { status: 200, headers: { "content-type": "audio/ogg" } });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("mídia que o canal já apagou", () => {
  it("pede a mensagem de novo ao canal e guarda o arquivo", async () => {
    respostaDaMensagem = { media: { url: "http://localhost:3000/api/files/sessao1/ABC123-novo.oga" } };
    const r = await persistMessageMedia(evento);
    expect(r.status).toBe("ok");
    expect(upload).toHaveBeenCalledTimes(1);
    expect(pedidos[1]).toBe(
      "http://waha.interno:3000/api/sessao1/chats/10000000001%40c.us/messages/ABC123?downloadMedia=true",
    );
  });

  it("quando o WhatsApp não tem mais o arquivo, o motivo diz isso", async () => {
    respostaDaMensagem = { media: { error: { message: "gone" } } };
    const r = await persistMessageMedia(evento);
    expect(r).toMatchObject({ status: "error", detail: "waha_media_indisponivel" });
    expect(upload).not.toHaveBeenCalled();
  });

  it("sem endereço novo, continua como 404 e o dreno tenta mais tarde", async () => {
    respostaDaMensagem = {};
    const r = await persistMessageMedia(evento);
    expect(r).toMatchObject({ status: "error", detail: "waha_media_404" });
  });

  it("canal responde 400 (número sem histórico): fica o 404 original e não repete", async () => {
    statusDoPedido = 400;
    const r = await persistMessageMedia(evento);
    expect(r).toMatchObject({ status: "error", detail: "waha_media_404", permanent: true });
  });

  it.each([{}, { guardar_historico: false }])("sem histórico no banco (%o): nem faz o pedido", async (metadata) => {
    linhas.channel_sessions = { provider: "waha", waha_session_name: "sessao1", metadata };
    const r = await persistMessageMedia(evento);
    expect(r).toMatchObject({ status: "error", detail: "waha_media_404", permanent: true });
    expect(pedidos).toHaveLength(1);
  });

  it("pedido que falha por outro motivo mantém o 404 e deixa o dreno tentar", async () => {
    statusDoPedido = 500;
    const r = await persistMessageMedia(evento);
    expect(r).toMatchObject({ status: "error", detail: "waha_media_404" });
    expect(r.permanent).toBeUndefined();
  });

  it("o pedido e o segundo download têm limite curto", async () => {
    const teto = vi.spyOn(AbortSignal, "timeout");
    respostaDaMensagem = { media: { url: "http://localhost:3000/api/files/sessao1/ABC123-novo.oga" } };
    await persistMessageMedia(evento);
    expect(teto.mock.calls.map(([ms]) => ms)).toEqual([30_000, 8_000, 10_000]);
    teto.mockRestore();
  });
});
