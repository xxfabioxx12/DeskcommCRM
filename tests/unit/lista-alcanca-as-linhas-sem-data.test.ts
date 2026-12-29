/**
 * DC-20261228-01: conversa com a coluna de ordem vazia vem depois das preenchidas e aparece
 * em alguma página. O dublê aplica os filtros do PostgREST de verdade, inclusive o `or=`.
 */
import { describe, expect, it, vi } from "vitest";

import { listConversationsHandler } from "@/app/api/v1/conversations/_handler";

vi.mock("@/lib/channels/desativado", () => ({ idsDosCanaisDesativados: async () => [] }));

type Linha = Record<string, unknown> & { id: string };
type Teste = (l: Linha) => boolean;

/** `a.eq.1,and(b.gt.2,id.lt.x),c.is.null` → predicado. */
function ou(expressao: string): Teste {
  const partes: string[] = [];
  let fundo = 0;
  let inicio = 0;
  [...expressao].forEach((ch, i) => {
    if (ch === "(") fundo++;
    if (ch === ")") fundo--;
    if (ch === "," && fundo === 0) {
      partes.push(expressao.slice(inicio, i));
      inicio = i + 1;
    }
  });
  partes.push(expressao.slice(inicio));
  const testes = partes.map((p): Teste => {
    if (p.startsWith("and(")) {
      const todos = p.slice(4, -1).split(",").map(ou);
      return (l) => todos.every((t) => t(l));
    }
    const [coluna = "", op = "", ...resto] = p.split(".");
    return (l) => compara(l[coluna], op, resto.join("."));
  });
  return (l) => testes.some((t) => t(l));
}

function compara(tem: unknown, op: string, valor: unknown): boolean {
  if (op === "is") return (tem ?? null) === null;
  // Como no SQL: comparação com nulo nunca passa.
  if (tem === null || tem === undefined) return false;
  if (op === "eq") return String(tem) === String(valor);
  if (op === "gt") return String(tem) > String(valor);
  if (op === "lt") return String(tem) < String(valor);
  throw new Error(`operador não modelado: ${op}`);
}

function banco(linhas: Linha[], pedidosOr: string[] = []) {
  // Cada `from()` é uma consulta nova, com os próprios filtros.
  const nova = () => {
  const filtros: Teste[] = [];
  const ordens: Array<[string, boolean]> = [];
  let limite = 1000;
  const consulta: Record<string, unknown> = {
    select: () => consulta,
    order: (coluna: string, o: { ascending: boolean }) => (ordens.push([coluna, o.ascending]), consulta),
    limit: (n: number) => ((limite = n), consulta),
    eq: (c: string, v: unknown) => (c === "organization_id" || c === "contato_pessoal" || filtros.push((l) => compara(l[c], "eq", v)), consulta),
    gt: (c: string, v: unknown) => (filtros.push((l) => compara(l[c], "gt", v)), consulta),
    lt: (c: string, v: unknown) => (filtros.push((l) => compara(l[c], "lt", v)), consulta),
    gte: (c: string, v: unknown) => (filtros.push((l) => compara(l[c], "eq", v) || compara(l[c], "gt", v)), consulta),
    lte: (c: string, v: unknown) => (filtros.push((l) => compara(l[c], "eq", v) || compara(l[c], "lt", v)), consulta),
    is: (c: string) => (filtros.push((l) => compara(l[c], "is", null)), consulta),
    // Só o `not ... is null` importa aqui; o recorte de status não muda estas linhas.
    not: (c: string, op: string) => (op === "is" && filtros.push((l) => (l[c] ?? null) !== null), consulta),
    in: () => consulta,
    neq: () => consulta,
    or: (e: string) => (pedidosOr.push(e), filtros.push(ou(e)), consulta),
    then: (ok: (v: unknown) => unknown) => {
      const data = linhas.filter((l) => filtros.every((f) => f(l)));
      data.sort((a, b) => {
        for (const [c, sobe] of ordens) {
          const x = a[c] as string | null;
          const y = b[c] as string | null;
          if (x === y) continue;
          if (x === null) return 1; // nulls last, nos dois sentidos
          if (y === null) return -1;
          return (x < y ? -1 : 1) * (sobe ? 1 : -1);
        }
        return 0;
      });
      return Promise.resolve({ data: data.slice(0, limite), error: null }).then(ok);
    },
  };
  return consulta;
  };
  return { from: nova, rpc: async () => ({ data: [], error: null }) };
}

const dia = (n: number) => `2026-12-${String(n).padStart(2, "0")}T10:00:00+00:00`;
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
/** `cheias` com data (com empate de duas em duas) e `vazias` sem data. */
function conversas(coluna: string, cheias: number, vazias: number): Linha[] {
  return Array.from({ length: cheias + vazias }, (_, i) => ({
    id: id(i + 1),
    [coluna]: i < cheias ? dia(1 + (Math.floor(i / 2) % 28)) : null,
    last_outbound_at: dia(1),
    last_inbound_at: null,
    // Sem data de ordem e ainda na Fila: quem só reagiu.
    cliente_ja_escreveu: true,
  }));
}

async function percorrer(linhas: Linha[], q: Record<string, unknown>) {
  const vistos: string[] = [];
  let cursor: string | undefined;
  for (let pagina = 0; pagina < 500; pagina++) {
    const r = await listConversationsHandler(
      // Um cliente por página, como na rota.
      banco(linhas) as never,
      { organization_id: id(999), actor: { type: "user", id: id(998) }, requestId: "r" },
      { ...q, cursor } as never,
    );
    vistos.push(...r.conversations.map((c) => c.id));
    if (!r.cursor) return vistos;
    cursor = r.cursor;
  }
  throw new Error("a paginação não termina");
}

describe("a lista alcança as conversas sem data de ordem", () => {
  const casos = [
    ["Fila, quem espera há mais tempo", "awaiting_since", { comando: ["aguardando"] }],
    ["Fila, mais recentes", "awaiting_since", { comando: ["aguardando"], ordem_fila: "recentes" }],
    ["demais abas", "last_message_at", {}],
  ] as const;

  // Página que termina na última preenchida, no meio de um empate e já nas vazias.
  it.each(casos)("%s: cada conversa uma vez, vazias no fim", async (_nome, coluna, q) => {
    const linhas = conversas(coluna, 6, 5);
    for (const limit of [1, 2, 3, 5, 6, 7]) {
      const vistos = await percorrer(linhas, { ...q, limit });
      expect(new Set(vistos).size, `limite ${limit}`).toBe(vistos.length);
      expect(vistos.length, `limite ${limit}`).toBe(11);
      expect(vistos.slice(-5).sort(), `limite ${limit}`).toEqual(linhas.slice(6).map((l) => l.id));
    }
  });

  it("o cursor com valor não pede as vazias no mesmo filtro (índice)", async () => {
    const pedidos: string[] = [];
    const linhas = conversas("awaiting_since", 6, 5);
    await listConversationsHandler(
      banco(linhas, pedidos) as never,
      { organization_id: id(999), actor: { type: "user", id: id(998) }, requestId: "r" },
      { limit: 2, comando: ["aguardando"], cursor: Buffer.from(JSON.stringify({ sort: dia(1), id: id(1) })).toString("base64url") } as never,
    );
    expect(pedidos.length).toBeGreaterThan(0);
    expect(pedidos.join()).not.toContain("is.null");
  });

  it("varredura do Inbox simples (mais de um lote): passa das preenchidas para as vazias", async () => {
    const linhas = conversas("last_message_at", 250, 60);
    const vistos = await percorrer(linhas, { resposta: "respondida", limit: 100 });
    expect(new Set(vistos).size).toBe(vistos.length);
    expect(vistos.length).toBe(310);
  });
});
