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
  ConversationHeader: ({ conversation }: { conversation: { assigned_to_user_id?: string } }) => (
    <>
      <h2>Cliente da lista</h2>
      <span data-testid="dono">{conversation.assigned_to_user_id}</span>
    </>
  ),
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
  lista.data = { pages: [{ data: [linha], consultaIniciadaEm: 0 }], pageParams: [undefined] };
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

    fireEvent.click(screen.getByRole("button", { name: "Fechadas" }));

    expect(document.querySelector("output")).toHaveTextContent("closed");
    expect(window.location.search).toBe(`?filter=closed&id=${id}`);
    expect(window.history.state).toBeNull();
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

  // Igual à produção: a entrada anterior do histórico é a da aba antiga.
  it("voltar do navegador depois de trocar de aba leva à aba de antes, como em produção", async () => {
    await abrirETrocarDeAba();

    window.history.back();

    await waitFor(() => expect(window.location.search).toBe("?filter=all"));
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

  // Rede parada: a aba nova não tem a conversa e a leitura avulsa não responde.
  it("a conversa aberta continua na tela quando a aba nova não a tem e a rede parou", async () => {
    qc.setQueryData(["conversations", { tab: "all" }], lista.data);
    get.mockImplementation(() => new Promise(() => {}));
    render(<QueryClientProvider client={qc}><InboxLayout /></QueryClientProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Abrir Cliente da lista" }));
    lista.data = { ...lista.data, pages: [{ data: [], consultaIniciadaEm: 0 }] };

    fireEvent.click(screen.getByRole("button", { name: "Fechadas" }));

    expect(screen.getByRole("heading", { name: "Cliente da lista" })).toBeVisible();
    expect(screen.queryByText("Selecione uma conversa")).toBeNull();
  });

  // Duas listas guardadas com a mesma conversa: vale a lida por último, não a primeira.
  it("a cópia mostrada é a da leitura mais recente", async () => {
    const lida = (dono: string, em: number) => ({
      pages: [{ data: [{ ...linha, assigned_to_user_id: dono }], consultaIniciadaEm: em }],
      pageParams: [undefined],
    });
    qc.setQueryData(["conversations", { tab: "mine" }], lida("dono-antigo", 1_000));
    qc.setQueryData(["conversations", { tab: "all" }], lida("dono-atual", 2_000));
    get.mockImplementation(() => new Promise(() => {}));
    render(<QueryClientProvider client={qc}><InboxLayout /></QueryClientProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Abrir Cliente da lista" }));
    lista.data = { ...lista.data, pages: [{ data: [], consultaIniciadaEm: 0 }] };

    fireEvent.click(screen.getByRole("button", { name: "Fechadas" }));

    expect(screen.getByTestId("dono")).toHaveTextContent("dono-atual");
  });

  // O defeito que reprovou a primeira versão: a aba de antes voltava por cima.
  const fechamentos = [
    ["voltar do navegador", () => window.history.back()],
    ["voltar da tela", () => fireEvent.click(screen.getByRole("button", { name: /Conversas/ }))],
    ["marcar como não lida", () => fireEvent.click(screen.getByRole("button", { name: "Marcar como não lida" }))],
  ] as const;

  it.each(fechamentos)("aba, menu Inbox, abrir conversa e %s: fica na Fila", async (_nome, fechar) => {
    window.history.replaceState(null, "", "/app/inbox");
    const tela = <QueryClientProvider client={qc}><InboxLayout /></QueryClientProvider>;
    const { rerender } = render(tela);
    fireEvent.click(screen.getByRole("button", { name: "Fechadas" }));
    // O link do menu para o próprio Inbox empilha o endereço e NÃO remonta a tela.
    window.history.pushState(null, "", "/app/inbox");
    rerender(<QueryClientProvider client={qc}><InboxLayout /></QueryClientProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Abrir Cliente da lista" }));
    expect(await screen.findByRole("heading", { name: "Cliente da lista" })).toBeVisible();

    fechar();

    await waitFor(() => expect(screen.queryByRole("heading", { name: "Cliente da lista" })).toBeNull());
    await new Promise((r) => setTimeout(r, 50));
    expect(window.location.search).toBe("");
  });

  it("depois de recarregar a página, marcar como não lida fica na aba nova", async () => {
    const primeira = render(<QueryClientProvider client={qc}><InboxLayout /></QueryClientProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Abrir Cliente da lista" }));
    fireEvent.click(screen.getByRole("button", { name: "Fechadas" }));
    primeira.unmount();
    render(<QueryClientProvider client={qc}><InboxLayout /></QueryClientProvider>);
    expect(await screen.findByRole("heading", { name: "Cliente da lista" })).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Marcar como não lida" }));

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
