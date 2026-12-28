/**
 * DC-20261228-01: os números do Inbox usam o MESMO recorte de setor da lista.
 * Sem etiqueta a rota conta por `fn_inbox_contagens`, que só corta o que recebe.
 */
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { GET } from "@/app/api/v1/conversations/counts/route";
import type * as Recorte_ from "@/lib/inbox/recorte-do-setor";

type Recorte = typeof Recorte_;

const ORG = "11111111-1111-4111-8111-111111111111";
const EU = "22222222-2222-4222-8222-222222222222";
const NUMERO_DE_FORA = "33333333-3333-4333-8333-333333333333";
const MEU_NUMERO = "44444444-4444-4444-8444-444444444444";
const CONVIDADA = "55555555-5555-4555-8555-555555555555";

const estado = vi.hoisted(() => ({
  bloqueados: [] as string[],
  doSetorEscolhido: null as string[] | null,
  participadas: [] as string[],
  rpc: [] as Array<Record<string, unknown>>,
  filtros: [] as string[],
  erro: null as null | { message: string; code: string },
}));

vi.mock("@/lib/supabase/server", () => {
  const consulta = (tabela: string): object =>
    new Proxy(
      {},
      {
        get: (_alvo, metodo) => {
          if (metodo === "then") {
            const data =
              tabela === "conversation_participants"
                ? estado.participadas.map((conversation_id) => ({ conversation_id }))
                : [];
            return (ok: (v: unknown) => unknown) => Promise.resolve({ data, count: 0, error: null }).then(ok);
          }
          return (...args: unknown[]) => {
            if (tabela === "conversations" && (metodo === "or" || metodo === "in")) {
              estado.filtros.push(args.map(String).join(" "));
            }
            return consulta(tabela);
          };
        },
      },
    );
  return {
    createClient: async () => ({
      auth: { getUser: async () => ({ data: { user: { id: EU } }, error: null }) },
      from: consulta,
      rpc: async (_nome: string, argumentos: Record<string, unknown>) => {
        estado.rpc.push(argumentos);
        return {
          data: { fila: 0, automatico: 0, mine: 0, all: 0, closed: 0, archived: 0, pessoal: 0, por_fila: {} },
          error: estado.erro,
        };
      },
    }),
  };
});
vi.mock("@/lib/auth/server", () => ({ loadAuthUser: async () => ({ id: EU }) }));
vi.mock("@/lib/auth/require-role", () => ({
  orgAtivaDaApi: async () => ({ ok: true, org: { orgId: ORG, role: "agent" } }),
}));
vi.mock("@/lib/channels/desativado", () => ({ idsDosCanaisDesativados: async () => [] }));
vi.mock("@/lib/ai/agents/org-tem-automatico", () => ({ orgTemAutomatico: async () => false }));
vi.mock("@/lib/inbox/recorte-do-setor", async () => {
  const { predicadoDoSetor } = await vi.importActual<Recorte>("@/lib/inbox/recorte-do-setor");
  return {
    recorteDoSetorPara: async () => ({
      bloqueados: estado.bloqueados,
      filtro: predicadoDoSetor(estado.bloqueados, EU, estado.participadas),
    }),
    idsDoSetorEscolhido: async () => estado.doSetorEscolhido,
  };
});

async function contar(busca = "") {
  const resposta = await GET(new NextRequest(`http://localhost/api/v1/conversations/counts${busca}`));
  expect(resposta.status).toBe(200);
}
const enviado = () => estado.rpc.at(-1)!;

beforeEach(() => {
  Object.assign(estado, { bloqueados: [], doSetorEscolhido: null, participadas: [], rpc: [], filtros: [], erro: null });
});

describe("contagens no recorte de setor", () => {
  it("atendente com setor: a função recebe os números bloqueados e os convites", async () => {
    estado.bloqueados = [NUMERO_DE_FORA];
    estado.participadas = [CONVIDADA];
    await contar();
    expect(enviado()).toMatchObject({
      p_bloqueados: [NUMERO_DE_FORA],
      p_participadas: [CONVIDADA],
      p_usuario: EU,
      p_canais: null,
    });
  });

  it("gerente e atendente sem setor: chamada igual à de antes", async () => {
    await contar();
    expect(enviado()).not.toHaveProperty("p_bloqueados");
    expect(enviado()).not.toHaveProperty("p_canais");
  });

  it("setor escolhido na tela vai para a função; setor inexistente vai como lista vazia", async () => {
    estado.doSetorEscolhido = [MEU_NUMERO];
    await contar("?setor=Comercial");
    // A função nova exige os dois: sem número bloqueado vai lista vazia.
    expect(enviado()).toMatchObject({ p_bloqueados: [], p_canais: [MEU_NUMERO] });
    estado.doSetorEscolhido = [];
    await contar("?setor=Nenhum");
    expect(enviado()).toMatchObject({ p_canais: [] });
  });

  it("banco sem a função nova: erro registrado com rota e causa, nunca o número sem recorte", async () => {
    const linhas: string[] = [];
    vi.spyOn(console, "error").mockImplementation((l: string) => void linhas.push(l));
    estado.bloqueados = [NUMERO_DE_FORA];
    estado.erro = { message: "Could not find the function: valor-digitado", code: "PGRST202" };
    const resposta = await GET(new NextRequest("http://localhost/api/v1/conversations/counts"));
    expect(resposta.status).toBe(500);
    expect(estado.rpc).toHaveLength(1);
    const registro = linhas.join("\n");
    expect(registro).toContain("/api/v1/conversations/counts");
    expect(registro).toContain("PGRST202");
    expect(registro).not.toContain("valor-digitado");
    vi.restoreAllMocks();
  });

  it.each(["?tag=vip", "?somente=fila"])("%s: toda consulta leva o recorte e o setor", async (busca) => {
    estado.bloqueados = [NUMERO_DE_FORA];
    estado.participadas = [CONVIDADA];
    estado.doSetorEscolhido = [MEU_NUMERO];
    await contar(busca);
    const recorte = estado.filtros.filter((f) => f.startsWith("channel_session_id.is.null"));
    expect(recorte.length).toBeGreaterThan(0);
    for (const f of recorte) {
      expect(f).toContain(`not.in.(${NUMERO_DE_FORA})`);
      expect(f).toContain(`id.in.(${CONVIDADA})`);
    }
    expect(estado.filtros).toContain(`channel_session_id ${MEU_NUMERO}`);
  });
});
