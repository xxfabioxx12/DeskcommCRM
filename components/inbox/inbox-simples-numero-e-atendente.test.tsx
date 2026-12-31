import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * INBOX SIMPLES COM MAIS DE UM NÚMERO: a linha mostra por qual número o cliente
 * entrou e quem atende. Com um número só, e no Inbox oficial, nada muda.
 * Lista e linha reais; a resposta da lista e os canais são dublês.
 */

let canais: { id: string }[] = [];
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("@/hooks/channels/useChannelSessions", () => ({ useChannelSessions: () => ({ data: canais }) }));
vi.mock("@/hooks/ai/useAutomaticoAtivo", () => ({ useAutomaticoAtivo: () => ({ data: false }) }));
vi.mock("@/hooks/inbox/useMarcarComoExemplo", () => ({
  useMarcarComoExemplo: () => ({ alternar: () => undefined, salvando: false }),
}));

const { ConversationList } = await import("@/components/inbox/ConversationList");

type Props = Parameters<typeof ConversationList>[0];

function conversa(id: string, dono: string | null) {
  return {
    id,
    status: "open",
    assigned_to_user_id: dono,
    assigned_to_user_name: dono ? "Ana Exemplo" : null,
    channel_session_id: "canal-1",
    channel_sessions: { display_name: "Vendas Exemplo", phone_number: null },
    contacts: { id: `contato-${id}`, name: `Cliente ${id}`, tags: ["etiqueta-exemplo"] },
    tags: [],
    unread_count_for_assignee: 2,
    last_message_at: "2026-12-10T10:00:00Z",
    usable_for_rag: true,
  };
}

function montar({
  simples,
  numeros,
  filters = {},
}: {
  simples: boolean;
  numeros: number;
  filters?: Props["filters"];
}) {
  canais = Array.from({ length: numeros }, (_, i) => ({ id: `canal-${i + 1}` }));
  // Um só dono na lista carregada, e uma conversa sem atendente.
  const data = [conversa("com-dono", "usuario-1"), conversa("sem-dono", null)];
  const listQuery = {
    data: { pages: [{ data, meta: { has_more: false } }] },
    isPending: false,
    isError: false,
  } as unknown as Props["listQuery"];
  render(
    <ConversationList
      listQuery={listQuery}
      filters={filters}
      selectedId={null}
      onSelect={() => undefined}
      simples={simples}
    />,
  );
}

const linha = (id: string) =>
  document.querySelector<HTMLElement>(`[data-conversation-id="${id}"]`)!;
const atendente = (id: string) => within(linha(id)).queryByLabelText("Responsável: Ana Exemplo");
const numero = (id: string) => within(linha(id)).queryByTestId("canal-da-conversa-linha");

afterEach(cleanup);

describe("simples com mais de um número", () => {
  it("mostra o número em toda linha e o atendente, mesmo com um só dono", () => {
    montar({ simples: true, numeros: 2 });
    expect(numero("com-dono")?.textContent).toBe("Vendas Exemplo");
    expect(numero("sem-dono")?.textContent).toBe("Vendas Exemplo");
    expect(atendente("com-dono")).not.toBeNull();
    expect(atendente("sem-dono")).toBeNull();
  });

  it("filtrando por outro atendente, o nome continua na linha", () => {
    montar({ simples: true, numeros: 2, filters: { assigned_to: "usuario-1" } });
    expect(atendente("com-dono")).not.toBeNull();
  });

  it("em Meus chats o atendente fica oculto e o número continua", () => {
    montar({ simples: true, numeros: 2, filters: { assigned_to: "me" } });
    expect(atendente("com-dono")).toBeNull();
    expect(numero("com-dono")).not.toBeNull();
  });

  it("etiquetas, não lidas e exemplo para a IA seguem fora", () => {
    montar({ simples: true, numeros: 2 });
    expect(screen.queryByTestId("faixa-de-etiquetas")).toBeNull();
    expect(screen.queryByTestId("selo-exemplo-ia")).toBeNull();
    expect(within(linha("com-dono")).queryByText("2")).toBeNull();
  });
});

describe("o que não muda", () => {
  it("simples com um número só: sem número e sem atendente", () => {
    montar({ simples: true, numeros: 1 });
    expect(numero("com-dono")).toBeNull();
    expect(atendente("com-dono")).toBeNull();
    expect(screen.queryByTestId("faixa-de-etiquetas")).toBeNull();
  });

  it("oficial: atendente só com mais de um dono; número, etiquetas e exemplo como antes", () => {
    montar({ simples: false, numeros: 2 });
    expect(atendente("com-dono")).toBeNull();
    expect(numero("com-dono")).not.toBeNull();
    expect(screen.getAllByTestId("faixa-de-etiquetas")).toHaveLength(2);
    expect(screen.getAllByTestId("selo-exemplo-ia")).toHaveLength(2);
  });
});
