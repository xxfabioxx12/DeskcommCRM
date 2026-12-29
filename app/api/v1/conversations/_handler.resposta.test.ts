/**
 * O filtro "sem resposta" compara duas colunas e por isso é varrido em lotes.
 * Aqui o cliente é o supabase-js de verdade, contra um PostgREST de mentira que
 * só honra o cursor e o limite: é o que prova que o MESMO pedido anda de lote em
 * lote sem repetir nem pular conversa.
 */
import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

import { listConversationsQuerySchema } from "@/lib/schemas";
import { listConversationsHandler } from "./_handler";

const ORG = "11111111-1111-4111-8111-111111111111";
type Linha = {
  id: string;
  status: string;
  last_message_at: string;
  awaiting_since: string | null;
  last_inbound_at: string | null;
  last_outbound_at: string | null;
};

/** Da mais nova para a mais antiga; `pendente(i)` diz se a i-ésima espera resposta. */
function base(total: number, pendente: (i: number) => boolean): Linha[] {
  return Array.from({ length: total }, (_, i) => {
    const t = Date.UTC(2026, 11, 26, 12) - i * 60_000;
    const entrada = new Date(t).toISOString();
    return {
      id: `c${String(total - i).padStart(6, "0")}`,
      status: "open",
      last_message_at: entrada,
      awaiting_since: entrada,
      last_inbound_at: entrada,
      last_outbound_at: new Date(t + (pendente(i) ? -1000 : 1000)).toISOString(),
    };
  });
}

function banco(linhas: Linha[]) {
  const pedidos: URL[] = [];
  const falso = (async (entrada: string | URL | Request) => {
    const url = new URL(entrada instanceof Request ? entrada.url : String(entrada));
    if (!url.pathname.endsWith("/conversations")) return Response.json([]);
    pedidos.push(url);
    let visiveis = linhas;
    // A lista pede, além do cursor, o limite da coluna de ordem e, no fim das datadas,
    // as linhas sem data (`is.null`). Filtro desconhecido reprova em vez de ser ignorado.
    for (const filtro of url.searchParams.getAll("last_message_at")) {
      const [op, ...valor] = filtro.split(".");
      if (filtro === "is.null") visiveis = visiveis.filter((l) => l.last_message_at === null);
      else if (op === "lte") visiveis = visiveis.filter((l) => l.last_message_at <= valor.join("."));
      else throw new Error(`filtro inesperado: ${filtro}`);
    }
    for (const cursor of url.searchParams.getAll("or")) {
      const m = /^\(last_message_at\.lt\.([^,]+),/.exec(cursor);
      if (!m) throw new Error(`or inesperado: ${cursor}`);
      visiveis = visiveis.filter((l) => l.last_message_at < m[1]!);
    }
    return Response.json(visiveis.slice(0, Number(url.searchParams.get("limit"))));
  }) as typeof fetch;
  return {
    pedidos,
    cliente: createClient("http://banco.test", "chave", { global: { fetch: falso } }),
  };
}

const listar = (cliente: ReturnType<typeof banco>["cliente"], q: Record<string, unknown>) =>
  listConversationsHandler(
    cliente as unknown as Parameters<typeof listConversationsHandler>[0],
    {
      organization_id: ORG,
      actor: { type: "user", id: ORG },
      requestId: "r",
    } as unknown as Parameters<typeof listConversationsHandler>[1],
    listConversationsQuerySchema.parse(q),
  );

describe("GET /conversations?resposta=", () => {
  it("percorre todas as páginas sem repetir nem pular", async () => {
    const linhas = base(1000, (i) => i % 7 === 0);
    const { cliente } = banco(linhas);
    const vistos: string[] = [];
    let cursor: string | undefined;
    do {
      const r = await listar(cliente, { resposta: "pendente", limit: "50", cursor });
      vistos.push(...r.conversations.map((c) => c.id));
      expect(r.has_more).toBe(r.cursor !== null);
      cursor = r.cursor ?? undefined;
    } while (cursor);
    expect(vistos).toEqual(linhas.filter((_, i) => i % 7 === 0).map((l) => l.id));
  });

  it("respondidas são o complemento", async () => {
    const { cliente } = banco(base(30, (i) => i < 10));
    const r = await listar(cliente, { resposta: "respondida", limit: "50" });
    expect(r.conversations).toHaveLength(20);
    expect(r.has_more).toBe(false);
  });

  it("no teto da varredura avisa que há mais e continua de onde parou", async () => {
    const linhas = base(2300, (i) => i === 2250);
    const { cliente, pedidos } = banco(linhas);
    const primeira = await listar(cliente, { resposta: "pendente", limit: "50" });
    expect(pedidos).toHaveLength(10);
    expect(primeira).toMatchObject({ conversations: [], has_more: true });
    const segunda = await listar(cliente, {
      resposta: "pendente",
      limit: "50",
      cursor: primeira.cursor,
    });
    expect(segunda.conversations.map((c) => c.id)).toEqual([linhas[2250]!.id]);
    expect(segunda.has_more).toBe(false);
  });

  it("sem o filtro, um pedido só, com o limite de sempre e a organização", async () => {
    const { cliente, pedidos } = banco(base(80, () => true));
    const r = await listar(cliente, { limit: "50" });
    expect(r.conversations).toHaveLength(50);
    expect(pedidos).toHaveLength(1);
    expect(pedidos[0]!.searchParams.get("limit")).toBe("51");
    expect(pedidos[0]!.searchParams.get("organization_id")).toBe(`eq.${ORG}`);
  });
});
