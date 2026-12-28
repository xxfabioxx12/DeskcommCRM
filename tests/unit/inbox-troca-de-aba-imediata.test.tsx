import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { InboxLayout } from "@/components/inbox/InboxLayout";

/** DC-20261228-01: clicar na aba esperava o servidor responder a página. */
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
  window.history.replaceState(null, "", "/app/inbox?filter=all");
});

afterEach(() => {
  cleanup();
  qc.clear();
});

describe("trocar de aba", () => {
  it("muda na hora, sem pedir a página, e mantém a conversa aberta", async () => {
    render(<QueryClientProvider client={qc}><InboxLayout /></QueryClientProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Abrir Cliente da lista" }));
    const marca = window.history.state;

    fireEvent.click(screen.getByRole("button", { name: "Fechadas" }));

    expect(document.querySelector("output")).toHaveTextContent("closed");
    expect(window.location.search).toBe(`?filter=closed&id=${id}`);
    expect(window.history.state).toEqual(marca);
    expect(filtros.at(-1)).toMatchObject({ status: "closed" });
    expect(replace).not.toHaveBeenCalled();
    expect(await screen.findByRole("heading", { name: "Cliente da lista" })).toBeVisible();
  });

  it("duas trocas seguidas terminam na última", () => {
    render(<QueryClientProvider client={qc}><InboxLayout /></QueryClientProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Todas" }));
    fireEvent.click(screen.getByRole("button", { name: "Fechadas" }));
    expect(document.querySelector("output")).toHaveTextContent("closed");
    expect(window.location.search).toBe("?filter=closed");
    expect(filtros.at(-1)).toMatchObject({ status: "closed" });
  });

  // Antes esperava `?filter=all` (a aba antiga). Trocar de aba não é um passo
  // do histórico: voltar fecha a conversa e a pessoa continua na aba escolhida.
  it("voltar do navegador depois de trocar de aba fecha a conversa e fica na aba nova", async () => {
    await abrirETrocarDeAba();

    window.history.back();

    await conversaFechadaNaAbaNova();

    window.history.forward();
    expect(await screen.findByRole("heading", { name: "Cliente da lista" })).toBeVisible();
    expect(window.location.search).toBe(`?filter=closed&id=${id}`);
  });

  it("marcar como não lida depois de trocar de aba não devolve à aba antiga", async () => {
    await abrirETrocarDeAba();
    fireEvent.click(screen.getByRole("button", { name: "Marcar como não lida" }));
    await conversaFechadaNaAbaNova();
  });

  it("o voltar da tela (celular) depois de trocar de aba fica na aba nova", async () => {
    await abrirETrocarDeAba();
    fireEvent.click(screen.getByRole("button", { name: /Conversas/ }));
    await conversaFechadaNaAbaNova();
  });
});

async function abrirETrocarDeAba() {
  render(<QueryClientProvider client={qc}><InboxLayout /></QueryClientProvider>);
  fireEvent.click(screen.getByRole("button", { name: "Abrir Cliente da lista" }));
  fireEvent.click(screen.getByRole("button", { name: "Fechadas" }));
  expect(await screen.findByRole("heading", { name: "Cliente da lista" })).toBeVisible();
}

async function conversaFechadaNaAbaNova() {
  await waitFor(() => expect(screen.queryByRole("heading", { name: "Cliente da lista" })).toBeNull());
  await waitFor(() => expect(window.location.search).toBe("?filter=closed"));
  expect(document.querySelector("output")).toHaveTextContent("closed");
}
