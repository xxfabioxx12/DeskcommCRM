import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CartaoDaCarteira } from "@/components/contacts/CartaoDaCarteira";
import { RoteirosDoContato } from "@/components/contacts/RoteirosDoContato";
import { ChecklistDoCard } from "@/components/inbox/ChecklistDoCard";
import { FaixaDaCarteira } from "@/components/inbox/FaixaDaCarteira";
import { FalhaDasPassagens } from "@/components/inbox/FalhaDasPassagens";
import { FollowupDoContato } from "@/components/inbox/FollowupDoContato";
import { MensagensAgendadasBotao } from "@/components/inbox/MensagensAgendadas";
import { ParticipantesDaConversa } from "@/components/inbox/ParticipantesDaConversa";
import { RetentionNotice } from "@/components/inbox/RetentionNotice";
import { TarefasDaDemanda } from "@/components/inbox/TarefasDaDemanda";
import { VendasDoNegocio } from "@/components/vendas/VendasDoNegocio";
import { usePassagensDaConversa } from "@/hooks/inbox/usePassagensDaConversa";
import { ApiError } from "@/lib/api/types";

/**
 * DC-20261228-01: bloco do Inbox cuja leitura falha avisa e deixa tentar de novo,
 * em vez de sumir ou afirmar "não há nada". 401/403/404 seguem sem aviso.
 */
const get = vi.hoisted(() => vi.fn<(url: string) => Promise<unknown>>());

vi.mock("@/lib/api/client", () => ({ apiClient: { get, post: vi.fn(), patch: vi.fn(), delete: vi.fn() } }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("@/hooks/realtime/useRealtimeChannel", () => ({
  useRealtimeChannel: () => ({ status: "subscribed", ultimaEntrega: { current: null } }),
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (texto: string) => texto }));
vi.mock("@/hooks/i18n/useLocaleDeData", () => ({
  useLocaleDeData: () => undefined,
  useTagDeIdioma: () => "pt-BR",
}));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => ({
    user: { id: "u1" },
    activeOrg: { orgId: "o1", role: "admin", modulos_ligados: ["fluxos_atendimento"] },
  }),
  useUser: () => ({ id: "u1" }),
  useActiveOrg: () => ({ orgId: "o1", role: "admin" }),
  usePermission: () => true,
}));

const falha = (status: number) => new ApiError(status, "x", undefined, "r", "x");
const resposta = (status: number, corpo: unknown = {}) =>
  new Response(JSON.stringify(corpo), { status, headers: { "Content-Type": "application/json" } });

let qc: QueryClient;
let status = 503;
const buscar = vi.fn(async (_url: string) => resposta(status));

beforeEach(() => {
  status = 503;
  qc = new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 1 } } });
  get.mockReset();
  get.mockImplementation(async () => {
    throw falha(status);
  });
  buscar.mockClear();
  vi.stubGlobal("fetch", buscar);
});
afterEach(() => {
  cleanup();
  qc.clear();
  vi.unstubAllGlobals();
});

const montar = (el: ReactElement) => render(<QueryClientProvider client={qc}>{el}</QueryClientProvider>);

function Passagens() {
  usePassagensDaConversa("c1");
  return <FalhaDasPassagens conversationId="c1" />;
}

const BLOCOS: [string, string, () => ReactElement][] = [
  ["carteira", "Não foi possível carregar a carteira deste cliente.", () => <CartaoDaCarteira contactId="ct1" />],
  ["faixa da carteira", "Não foi possível conferir de quem é este cliente.", () => <FaixaDaCarteira contactId="ct1" quemAtendeId="u1" />],
  ["roteiros", "Não foi possível carregar os roteiros de atendimento.", () => <RoteirosDoContato contactId="ct1" variante="painel" />],
  ["follow-up", "Não foi possível carregar o follow-up.", () => <FollowupDoContato contactId="ct1" somenteLeitura={false} podeParar />],
  ["participantes", "Não foi possível ver quem participa.", () => <ParticipantesDaConversa conversationId="c1" podeConvidar={false} atendenteId="u1" modo="presenca" />],
  ["passagens", "Não foi possível carregar os avisos de passagem desta conversa.", () => <Passagens />],
  ["resposta retida", "Não foi possível conferir se há resposta do assistente retida.", () => <RetentionNotice conversationId="c1" />],
  ["vendas", "Não foi possível carregar as vendas.", () => <VendasDoNegocio leadId="l1" titulo="Negócio" />],
  ["tarefas", "Não foi possível carregar as tarefas.", () => <TarefasDaDemanda contactId="ct1" leadId="l1" demandaId={null} podeEditar />],
  ["checklist", "Não foi possível carregar o checklist.", () => <ChecklistDoCard leadId="l1" podeEditar />],
];

const pedidos = () => get.mock.calls.length + buscar.mock.calls.length;

describe.each(BLOCOS)("bloco: %s", (_nome, mensagem, bloco) => {
  it("falha do servidor avisa, e o botão pede de novo", async () => {
    montar(bloco());
    expect(await screen.findByText(mensagem)).toBeTruthy();
    const antes = pedidos();
    fireEvent.click(screen.getByRole("button", { name: "Tentar novamente" }));
    await vi.waitFor(() => expect(pedidos()).toBeGreaterThan(antes));
  });

  it.each([401, 403, 404])("recusa %i não ganha aviso com botão", async (recusa) => {
    status = recusa;
    montar(bloco());
    await vi.waitFor(() => expect(pedidos()).toBeGreaterThan(0));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole("button", { name: "Tentar novamente" })).toBeNull();
  });
});

describe("mensagens agendadas", () => {
  const abrir = () =>
    montar(<MensagensAgendadasBotao conversationId="c1" aberto onAbertoChange={() => {}} />);
  const NAO_LI = "Não foi possível carregar as mensagens agendadas.";

  it("falha na leitura não afirma que não há nenhuma, nem mostra o selo como zero", async () => {
    abrir();
    expect(await screen.findByText(NAO_LI, { selector: "p" })).toBeTruthy();
    expect(screen.queryByText("Nenhuma mensagem agendada nesta conversa.")).toBeNull();
    expect(screen.getByTestId("botao-mensagens-agendadas").textContent).toBe("!");
    const antes = get.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Tentar novamente" }));
    await vi.waitFor(() => expect(get.mock.calls.length).toBeGreaterThan(antes));
  });

  it("a aba de histórico também avisa", async () => {
    abrir();
    await screen.findByText(NAO_LI, { selector: "p" });
    fireEvent.click(screen.getByRole("button", { name: "Relatório" }));
    expect(await screen.findByText(NAO_LI, { selector: "p" })).toBeTruthy();
    expect(screen.queryByText("Nenhum envio agendado saiu desta conversa ainda.")).toBeNull();
  });
});

describe("com dado já na tela, a falha mantém e marca como anterior", () => {
  it("carteira", async () => {
    get.mockImplementation(async (url) =>
      url.includes("/carteira")
        ? { data: { dono_user_id: null, qualificado: false, pode_alterar: false } }
        : { data: [] },
    );
    montar(<CartaoDaCarteira contactId="ct1" />);
    await screen.findByTestId("carteira-vazio");
    get.mockImplementation(async () => {
      throw falha(503);
    });
    await qc.refetchQueries({ queryKey: ["carteira-do-contato"] });
    expect(await screen.findByText(/Os dados abaixo são da leitura anterior/)).toBeTruthy();
    expect(screen.getByTestId("carteira-vazio")).toBeTruthy();
  });
});
