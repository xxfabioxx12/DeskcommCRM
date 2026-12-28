import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { InboxLayout } from "@/components/inbox/InboxLayout";

/** DC-20261228-01: na Fila, a lista esperava o navegador perguntar se há automático. */
const { orgId, id, get, lista, replace, filtros } = vi.hoisted(() => ({
  orgId: "00000000-0000-4000-8000-000000000470",
  id: "00000000-0000-4000-8000-000000000471",
  get: vi.fn<(url: string) => Promise<unknown>>(),
  lista: { data: { pages: [{ data: [] as unknown[], consultaIniciadaEm: 0 }], pageParams: [undefined] } },
  replace: vi.fn(),
  filtros: [] as Array<Record<string, unknown>>,
}));

const linha = {
  id,
  organization_id: orgId,
  contact_id: id,
  status: "open",
  tags: [],
  unread_count_for_assignee: 0,
  contacts: { id, display_name: "Cliente da lista", name: "Cliente da lista", tags: [] },
};

vi.mock("@/lib/api/client", () => ({ apiClient: { get, post: vi.fn(async () => ({ data: {} })) } }));
vi.mock("@/hooks/realtime/useRealtimeChannel", () => ({
  useRealtimeChannel: () => ({ status: "subscribed", ultimaEntrega: { current: null } }),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/app/inbox",
  useRouter: () => ({ replace, push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => ({ user: { id: "atendente", role: "admin" }, activeOrg: { orgId } }),
  usePermission: () => true,
}));
vi.mock("@/hooks/inbox/useConversationsRealtime", () => ({
  useConversationsRealtime: (f: Record<string, unknown>, _o: string, habilitada: boolean) => (filtros.push({ ...f, habilitada }), lista),
  useContatosDaBusca: () => ({ data: undefined, isPending: false, hasNextPage: false }),
}));
vi.mock("@/hooks/inbox/useMarkAsRead", () => ({ useMarkAsRead: vi.fn() }));
vi.mock("@/components/inbox/ConversationList", () => ({
  ConversationList: ({ onSelect, onMarcarLeitura }: { onSelect: (id: string) => void; onMarcarLeitura?: (id: string, naoLida: boolean) => void }) => (
    <>
      <button onClick={() => onSelect(id)}>Abrir Cliente da lista</button>
      <button onClick={() => onMarcarLeitura?.(id, true)}>Marcar como não lida</button>
    </>
  ),
}));
vi.mock("@/components/inbox/ConversationHeader", () => ({
  ConversationHeader: () => <h2>Cliente da lista</h2>,
}));
vi.mock("@/components/inbox/ChatThread", () => ({ ChatThread: () => null }));
vi.mock("@/components/inbox/Composer", () => ({ Composer: () => null }));
vi.mock("@/components/inbox/CRMSidePanel", () => ({ CRMSidePanel: () => null }));
vi.mock("@/components/inbox/InboxFilters", () => ({
  InboxFilters: ({ value, onChange }: { value: { tab: string }; onChange: (v: unknown) => void }) => (
    <>
      <output>{value.tab}</output>
      <button onClick={() => onChange({ ...value, tab: "closed" })}>Fechadas</button>
      <button onClick={() => onChange({ ...value, tab: "all" })}>Todas</button>
    </>
  ),
}));
vi.mock("@/components/inbox/PainelIniciarConversa", () => ({ BotaoIniciarConversa: () => null }));
vi.mock("@/components/inbox/RetentionNotice", () => ({ RetentionNotice: () => null }));
vi.mock("@/components/inbox/JanelaFechadaAviso", () => ({ JanelaFechadaAviso: () => null }));
vi.mock("@/components/inbox/NumeroForaDoAr", () => ({ NumeroForaDoAr: () => null }));

let qc: QueryClient;

beforeEach(() => {
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  lista.data.pages[0]!.data = [linha];
  get.mockImplementation(async (url) => {
    if (url === `/api/v1/conversations/${id}`) return { data: linha };
    if (url === "/api/v1/ai/automatico-ativo") return { data: { ativo: false } };
    return { data: [] };
  });
  window.history.replaceState(null, "", "/app/inbox");
  filtros.length = 0;
});

afterEach(() => {
  cleanup();
  qc.clear();
});

const montar = (automaticoInicial: { orgId: string; ativo: boolean } | null) =>
  render(<QueryClientProvider client={qc}><InboxLayout automaticoInicial={automaticoInicial} /></QueryClientProvider>);
const perguntou = () => get.mock.calls.some(([url]) => url === "/api/v1/ai/automatico-ativo");

describe("lista da Fila e o fato lido no servidor", () => {
  it.each([true, false])("com o valor da central ativa (%s), a lista sai no primeiro render e nada é perguntado", async (ativo) => {
    montar({ orgId, ativo });
    expect(filtros[0]).toMatchObject({ habilitada: true });
    await new Promise((r) => setTimeout(r, 30));
    expect(perguntou()).toBe(false);
  });

  it.each([null, { orgId: "outra-central", ativo: false }])("sem valor desta central (%o), fica como antes", (inicial) => {
    get.mockImplementation(() => new Promise(() => {}));
    montar(inicial);
    expect(filtros.every((f) => f.habilitada === false)).toBe(true);
    expect(perguntou()).toBe(true);
  });
});
