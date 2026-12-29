// @vitest-environment node
/** DC-20261228-01: a página entrega o fato "há automático?" sem nunca esperar por ele. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";

const h = vi.hoisted(() => ({
  cookie: undefined as string | undefined,
  settings: {} as Record<string, unknown>,
  role: "agent",
  agentes: (() => Promise.resolve({ data: [], error: null })) as () => Promise<unknown>,
  consultas: 0,
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (nome: string) =>
      nome === "inbox_painel_recolhido" && h.cookie !== undefined ? { value: h.cookie } : undefined,
  }),
}));
vi.mock("next/navigation", () => ({
  redirect: () => {
    throw new Error("NEXT_REDIRECT");
  },
}));
vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: async () => ({ id: "user-1", idioma: "pt-BR" }),
  resolveActiveOrg: async () => ({ orgId: "org-1", role: h.role }),
}));
vi.mock("@/components/inbox/InboxLayout", () => ({ InboxLayout: () => null }));
vi.mock("@/components/shell/AvisoSemOrganizacao", () => ({ AvisoSemOrganizacao: () => null }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (tabela: string) => ({
      select: () => tabela === "ai_agents"
        ? { eq: () => ({ is: () => ((h.consultas += 1), h.agentes()) }) }
        : ({
        eq: () => ({ maybeSingle: async () => ({ data: { settings: h.settings }, error: null }) }),
      }),
    }),
  }),
}));
vi.mock("@/lib/inbox/rascunho-sugerido", () => ({ lerRascunho: async () => null }));
vi.mock("@/app/actions/inbox/modulosDaLateral", () => ({
  carregarModulosDaLateral: async () => ({ modulos: [] }),
}));
vi.mock("@/app/actions/inbox/abasDaInbox", () => ({
  carregarAbasDaInbox: async () => ({ abas: [] }),
}));
vi.mock("@/lib/extensions/layout-da-organizacao", () => ({
  lerLayoutDaExtensaoDaOrganizacao: async () => "inbox-em-trilho",
}));

import InboxPage from "@/app/app/inbox/page";

const valor = async () => {
  const el = (await InboxPage({ searchParams: Promise.resolve({}) })) as ReactElement<{ automaticoInicial: unknown }>;
  return el.props.automaticoInicial;
};

beforeEach(() => {
  h.role = "agent";
  h.consultas = 0;
  h.agentes = () => Promise.resolve({ data: [], error: null });
});

describe("fato do automático na página do Inbox", () => {
  it("entrega o valor com a central de que ele é", async () => {
    expect(await valor()).toEqual({ orgId: "org-1", ativo: false });
  });
  it.each([
    ["erro do banco", () => Promise.resolve({ data: null, error: { message: "x" } })],
    ["consulta que rejeita", () => Promise.reject(new Error("x"))],
    ["consulta que não responde", () => new Promise(() => {})],
  ])("%s: a página sai sem o valor", async (_n, agentes) => {
    h.agentes = agentes;
    expect(await valor()).toBeNull();
  });
  it("quem só lê não consulta", async () => {
    h.role = "viewer";
    expect(await valor()).toBeNull();
    expect(h.consultas).toBe(0);
  });
});
