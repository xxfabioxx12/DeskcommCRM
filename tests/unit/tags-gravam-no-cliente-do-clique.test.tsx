import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ContactTagsEditor } from "@/components/inbox/ContactTagsEditor";
import { useUpdateContact } from "@/hooks/contacts/useUpdateContact";

/** DC-20261228-02: a gravação que esperava saía para o cliente aberto depois. Dados inventados. */
const { patch, erro } = vi.hoisted(() => ({
  patch: vi.fn<(url: string, corpo: Record<string, unknown>) => Promise<unknown>>(),
  erro: vi.fn(),
}));
vi.mock("@/lib/api/client", () => ({ apiClient: { get: vi.fn(async () => ({ data: [] })), patch, post: vi.fn() } }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: erro }));
vi.mock("@/hooks/auth/AuthProvider", () => ({ useAuth: () => ({ activeOrg: { role: "agent" } }) }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (texto: string) => texto }));

const linha = (id: string, tags: string[]) => ({ id: `conv-${id}`, contacts: { id, tags } });
let qc: QueryClient;
type Lista = { pages: Array<{ data: Array<ReturnType<typeof linha>> }> };
const tagsDe = (id: string) =>
  qc.getQueryData<Lista>(["conversations", {}])!.pages[0]!.data.find((c) => c.contacts.id === id)!.contacts.tags;

/** O painel: o editor do cliente aberto, e a anotação gravada pelo mesmo gancho. */
function Painel({ aberto, comKey }: { aberto: "k1" | "k2"; comKey: boolean }) {
  const anotacao = useUpdateContact(aberto);
  return (
    <>
      <button onClick={() => anotacao.mutate({ custom_fields: { nota: "x" } })}>Salvar anotação</button>
      <ContactTagsEditor key={comKey ? aberto : "mesmo"} entityId={aberto} orgId="o1" tags={tagsDe(aberto)} />
    </>
  );
}

function abrir(comKey: boolean) {
  const tela = (aberto: "k1" | "k2") => (
    <QueryClientProvider client={qc}><Painel aberto={aberto} comKey={comKey} /></QueryClientProvider>
  );
  const r = render(tela("k1"));
  return { ir: (aberto: "k1" | "k2") => r.rerender(tela(aberto)) };
}

beforeEach(() => {
  qc = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  qc.setQueryData(["conversations", {}], {
    pages: [{ data: [linha("k1", ["um", "dois", "tres"]), linha("k2", ["outra"])] }],
  });
});
afterEach(() => {
  cleanup();
  qc.clear();
  onlineManager.setOnline(true);
  vi.clearAllMocks();
});

const tirar = (tag: string) => screen.getByRole("button", { name: `Remover tag ${tag}` });
const gravacoesDeTags = () => patch.mock.calls.filter(([, corpo]) => "tags" in corpo);

// Sem `key` a raiz tem de aguentar sozinha.
describe.each([true, false])("o pedido leva o cliente do clique (key=%s)", (comKey) => {
  it("anotação lenta, tirar tag e trocar de cliente", async () => {
    let soltar!: () => void;
    patch.mockImplementation((_url, corpo) =>
      "tags" in corpo ? Promise.resolve({ data: {} }) : new Promise((ok) => (soltar = () => ok({ data: {} }))));
    const tela = abrir(comKey);
    fireEvent.click(screen.getByRole("button", { name: "Salvar anotação" }));
    await waitFor(() => expect(patch).toHaveBeenCalledTimes(1));
    fireEvent.click(tirar("um"));
    tela.ir("k2");
    await act(async () => soltar());
    await waitFor(() => expect(gravacoesDeTags()).toHaveLength(1));
    expect(gravacoesDeTags()[0]).toEqual(["/api/v1/contacts/k1", { tags: ["dois", "tres"] }]);
    expect(tagsDe("k2")).toEqual(["outra"]);
  });

  it("sem internet no clique, a gravação sai depois para o mesmo cliente", async () => {
    patch.mockResolvedValue({ data: {} });
    const tela = abrir(comKey);
    onlineManager.setOnline(false);
    fireEvent.click(tirar("um"));
    await waitFor(() => expect(tagsDe("k1")).toEqual(["dois", "tres"]));
    tela.ir("k2");
    await act(async () => onlineManager.setOnline(true));
    await waitFor(() => expect(patch).toHaveBeenCalledTimes(1));
    expect(patch.mock.calls[0]![0]).toBe("/api/v1/contacts/k1");
  });

  it("falha depois de trocar de cliente devolve a tag ao cliente do clique", async () => {
    let recusar!: () => void;
    patch.mockImplementation(() => new Promise((_ok, nao) => (recusar = () => nao(new Error("falhou")))));
    const tela = abrir(comKey);
    fireEvent.click(tirar("um"));
    await waitFor(() => expect(tagsDe("k1")).toEqual(["dois", "tres"]));
    tela.ir("k2");
    await act(async () => recusar());
    await waitFor(() => expect(tagsDe("k1")).toEqual(["um", "dois", "tres"]));
    expect(tagsDe("k2")).toEqual(["outra"]);
    expect(erro).toHaveBeenCalledTimes(1);
  });
});

describe("duas remoções com respostas fora de ordem", () => {
  it("a segunda não leva a primeira de volta, nem na tela", async () => {
    const soltar: Array<() => void> = [];
    patch.mockImplementation(() => new Promise((ok) => soltar.push(() => ok({ data: {} }))));
    const tela = abrir(true);
    fireEvent.click(tirar("um"));
    await waitFor(() => expect(patch).toHaveBeenCalledTimes(1));
    // Ir a outro cliente e voltar recria o editor: o botão está livre de novo.
    tela.ir("k2");
    tela.ir("k1");
    fireEvent.click(tirar("dois"));
    await waitFor(() => expect(patch).toHaveBeenCalledTimes(2));
    expect(patch.mock.calls.map(([url, corpo]) => [url, corpo])).toEqual([
      ["/api/v1/contacts/k1", { tags: ["dois", "tres"] }],
      ["/api/v1/contacts/k1", { tags: ["tres"] }],
    ]);
    await act(async () => soltar[1]!());
    await act(async () => soltar[0]!());
    expect(tagsDe("k1")).toEqual(["tres"]);
  });
});
