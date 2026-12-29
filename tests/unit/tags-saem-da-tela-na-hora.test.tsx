import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ContactTagsEditor } from "@/components/inbox/ContactTagsEditor";
import { ConversationTagsEditor } from "@/components/inbox/ConversationTagsEditor";
import { useConversation } from "@/hooks/inbox/useConversation";

/** DC-20261228-02: fora da lista, a tag tirada continuava na tela do atendente. */
const { get, patch, erro } = vi.hoisted(() => ({
  get: vi.fn<(url: string) => Promise<unknown>>(),
  patch: vi.fn<(url: string, corpo: { tags: string[] }) => Promise<unknown>>(),
  erro: vi.fn(),
}));
vi.mock("@/lib/api/client", () => ({ apiClient: { get, patch, post: vi.fn() } }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: erro }));
vi.mock("@/hooks/auth/AuthProvider", () => ({ useAuth: () => ({ activeOrg: { role: "agent" } }) }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (texto: string) => texto }));

let servidor: string[];
let qc: QueryClient;
let releituraPresa: boolean;

function Painel({ alvo }: { alvo: "contato" | "conversa" }) {
  const { data } = useConversation("c1", true);
  if (!data) return null;
  return alvo === "contato" ? (
    <ContactTagsEditor entityId="k1" orgId="o1" tags={data.contacts?.tags ?? []} />
  ) : (
    <ConversationTagsEditor conversationId="c1" orgId="o1" tags={data.tags ?? []} />
  );
}

beforeEach(() => {
  servidor = ["um", "dois", "tres"];
  releituraPresa = false;
  qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  get.mockImplementation(async (url) => {
    if (url !== "/api/v1/conversations/c1") return { data: [] };
    if (releituraPresa) return new Promise(() => {});
    return { data: { id: "c1", tags: servidor, contacts: { id: "k1", tags: servidor } } };
  });
});
afterEach(() => {
  cleanup();
  qc.clear();
  vi.clearAllMocks();
});

const tirar = (tag: string) => screen.getByRole("button", { name: `Remover tag ${tag}` });
const naTela = (tag: string) => screen.queryByRole("button", { name: `Remover tag ${tag}` });

describe.each(["contato", "conversa"] as const)("tags do %s na conversa lida avulsa", (alvo) => {
  async function abrir() {
    render(<QueryClientProvider client={qc}><Painel alvo={alvo} /></QueryClientProvider>);
    await screen.findByRole("button", { name: "Remover tag um" });
  }

  it("sai no clique, antes de o servidor responder", async () => {
    patch.mockImplementation(() => new Promise(() => {}));
    await abrir();
    fireEvent.click(tirar("um"));
    await waitFor(() => expect(naTela("um")).toBeNull());
    expect(naTela("dois")).not.toBeNull();
  });

  it("gravou, mas a releitura demora: a segunda remoção não devolve a primeira", async () => {
    patch.mockImplementation(async (_url, corpo) => {
      servidor = corpo.tags;
      releituraPresa = true;
      return { data: {} };
    });
    await abrir();
    fireEvent.click(tirar("um"));
    await waitFor(() => expect(patch).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(tirar("dois")).toBeEnabled());
    fireEvent.click(tirar("dois"));
    await waitFor(() => expect(patch).toHaveBeenCalledTimes(2));
    expect(patch.mock.calls[1]![1]).toEqual({ tags: ["tres"] });
  });

  it("gravação recusada: a tag volta e a pessoa é avisada", async () => {
    let recusar!: (e: Error) => void;
    patch.mockImplementation(() => new Promise((_ok, nao) => (recusar = nao)));
    await abrir();
    releituraPresa = true;
    fireEvent.click(tirar("um"));
    await waitFor(() => expect(naTela("um")).toBeNull());
    recusar(new Error("falhou"));
    await waitFor(() => expect(naTela("um")).not.toBeNull());
    expect(erro).toHaveBeenCalled();
  });
});
