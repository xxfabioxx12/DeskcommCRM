import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ConversationListItem } from "@/components/inbox/ConversationListItem";
import type { ConversationWithContact } from "@/hooks/inbox/useConversationsRealtime";
import { mesclarConversa } from "@/lib/inbox/atualizacao-da-lista";

/**
 * INBOX SIMPLES: a bolinha vermelha quer dizer "ninguém da equipe abriu".
 * Abrir zera o contador de não lidas, que é da conversa e vale para todos.
 * "Sem resposta há..." continua, em cinza, depois de vista.
 */
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));

afterEach(cleanup);

const AGORA = new Date("2026-12-10T12:00:00Z");

function conversa(extra: Record<string, unknown>) {
  return {
    id: "c1",
    status: "open",
    contacts: { id: "ct1", name: "Cliente Exemplo" },
    tags: [],
    unread_count_for_assignee: 0,
    awaiting_since: "2026-12-10T11:00:00Z",
    last_inbound_at: "2026-12-10T11:00:00Z",
    last_outbound_at: "2026-12-10T10:00:00Z",
    last_message_at: "2026-12-10T11:00:00Z",
    ...extra,
  } as unknown as ConversationWithContact;
}

const respondida = { last_outbound_at: "2026-12-10T11:30:00Z" };

function linha(c: ConversationWithContact, simples = true) {
  return (
    <ConversationListItem
      conversation={c}
      isSelected={false}
      onSelect={() => undefined}
      agora={AGORA}
      simples={simples}
    />
  );
}

const bolinha = () => screen.queryByRole("img", { name: "Ainda não vista" });
const nome = () => screen.getByText("Cliente Exemplo").className;
const aviso = () => screen.getByTestId("resposta-c1");

describe("bolinha = ninguém viu", () => {
  it("1. não lida e sem resposta: bolinha, negrito e aviso vermelho", () => {
    render(linha(conversa({ unread_count_for_assignee: 2 })));
    expect(bolinha()).not.toBeNull();
    expect(bolinha()?.getAttribute("title")).toBe("Ainda não vista");
    expect(nome()).toContain("font-semibold");
    expect(aviso().className).toContain("text-error-fg");
  });

  it("2. vista e sem resposta: sem bolinha, nome normal, aviso cinza", () => {
    render(linha(conversa({})));
    expect(bolinha()).toBeNull();
    expect(screen.queryByRole("img", { name: "Espera resposta" })).toBeNull();
    expect(nome()).toContain("font-medium");
    expect(aviso().textContent).toBe("Sem resposta há 1 hora");
    expect(aviso().className).toContain("text-text-muted");
    expect(aviso().className).not.toContain("text-error-fg");
  });

  it("3. o cliente escreve de novo: o tempo real traz a bolinha de volta, e abrir tira", () => {
    const vista = conversa({});
    const { rerender } = render(linha(vista));
    const escreveu = mesclarConversa(vista, { unread_count_for_assignee: 1 });
    rerender(linha(escreveu));
    expect(bolinha()).not.toBeNull();
    expect(aviso().className).toContain("text-error-fg");
    rerender(linha(mesclarConversa(escreveu, { unread_count_for_assignee: 0 })));
    expect(bolinha()).toBeNull();
    expect(aviso().className).not.toContain("text-error-fg");
  });

  it("4. não lida já respondida (marcada à mão): tem bolinha e negrito, aviso cinza", () => {
    render(linha(conversa({ ...respondida, unread_count_for_assignee: 1 })));
    expect(bolinha()).not.toBeNull();
    expect(nome()).toContain("font-semibold");
    expect(aviso().className).toContain("text-text-muted");
  });

  it("4. não lida sem nenhuma situação de resposta: a bolinha aparece mesmo assim", () => {
    const semHistorico = { awaiting_since: null, last_inbound_at: null, last_outbound_at: null };
    render(linha(conversa({ ...semHistorico, unread_count_for_assignee: 1 })));
    expect(bolinha()).not.toBeNull();
  });

  it("no Inbox oficial não há bolinha nem aviso", () => {
    render(linha(conversa({ unread_count_for_assignee: 2 }), false));
    expect(bolinha()).toBeNull();
    expect(screen.queryByTestId("resposta-c1")).toBeNull();
    expect(screen.getByText("2")).toBeTruthy();
  });
});
