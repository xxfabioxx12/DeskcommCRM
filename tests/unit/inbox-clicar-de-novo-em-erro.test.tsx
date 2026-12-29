import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { InboxLayout } from "@/components/inbox/InboxLayout";

/** DC-20261228-01: clicar de novo na conversa em erro não fazia pedido nenhum. */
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
  useConversationsRealtime: (f: Record<string, unknown>) => (filtros.push(f), lista),
  useContatosDaBusca: () => ({ data: undefined, isPending: false, hasNextPage: false }),
}));
vi.mock("@/hooks/inbox/useMarkAsRead", () => ({ useMarkAsRead: vi.fn() }));
vi.mock("@/components/inbox/ConversationList", () => ({
  ConversationList: ({ onSelect }: { onSelect: (id: string) => void }) => (
    <button onClick={() => onSelect(id)}>Abrir Cliente da lista</button>
  ),
}));
vi.mock("@/components/inbox/ConversationHeader", () => ({
  ConversationHeader: () => <h2>Cliente da lista</h2>,
}));
vi.mock("@/components/inbox/ChatThread", () => ({
  ChatThread: ({ conversationId }: { conversationId: string }) => {
    const q = useQuery({
      queryKey: ["messages", conversationId],
      queryFn: () => get(`/mensagens/${conversationId}`),
    });
    return <p>{q.isError ? "erro nas mensagens" : q.isSuccess ? "mensagens na tela" : "lendo"}</p>;
  },
}));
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
  window.history.replaceState(null, "", "/app/inbox?filter=all");
});

afterEach(() => {
  cleanup();
  qc.clear();
});

const pedidosDeMensagens = () => get.mock.calls.filter(([url]) => url.startsWith("/mensagens/")).length;
const abrir = () => fireEvent.click(screen.getByRole("button", { name: "Abrir Cliente da lista" }));
const montar = () => render(<QueryClientProvider client={qc}><InboxLayout /></QueryClientProvider>);

describe("clicar de novo na conversa já selecionada", () => {
  it("em erro, tenta de novo", async () => {
    let falhar = true;
    get.mockImplementation(async (url) => {
      if (url.startsWith("/mensagens/") && falhar) throw new Error("503");
      if (url === `/api/v1/conversations/${id}`) return { data: linha };
      return { data: [] };
    });
    montar();
    abrir();
    expect(await screen.findByText("erro nas mensagens")).toBeVisible();
    const antes = pedidosDeMensagens();

    falhar = false;
    abrir();

    expect(await screen.findByText("mensagens na tela")).toBeVisible();
    expect(pedidosDeMensagens()).toBe(antes + 1);
  });

  it("carregada e sem erro, não faz pedido", async () => {
    montar();
    abrir();
    expect(await screen.findByText("mensagens na tela")).toBeVisible();
    const antes = get.mock.calls.length;

    abrir();
    await new Promise((r) => setTimeout(r, 50));

    expect(get.mock.calls.length).toBe(antes);
  });
});
