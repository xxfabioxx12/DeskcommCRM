import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Message } from "@/lib/types/messaging";

/** DC-20261228-01: o clique em "Tentar novamente" tira o aviso; ele só volta após novos 4 s (hook real). */
const get = vi.hoisted(() => vi.fn<(url: string) => Promise<unknown>>());

vi.mock("@/lib/api/client", () => ({ apiClient: { get, post: vi.fn() } }));
vi.mock("@/hooks/realtime/useRealtimeChannel", () => ({
  useRealtimeChannel: () => ({ status: "subscribed", ultimaEntrega: { current: null } }),
}));
vi.mock("@/hooks/inbox/useConversationNotes", () => ({ useConversationNotes: () => [] }));
vi.mock("@/hooks/inbox/usePassagensDaConversa", () => ({ usePassagensDaConversa: () => [] }));
vi.mock("@/hooks/inbox/useClaimConversation", () => ({
  useClaimConversation: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/inbox/useDeleteNote", () => ({ useDeleteNote: () => ({ mutate: vi.fn() }) }));
vi.mock("@/hooks/ai/useDebugToggle", () => ({ useDebugToggle: () => ({ enabled: false }) }));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  useActiveOrg: () => ({ role: "agent" }),
  useUser: () => ({ id: "u-1" }),
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (texto: string) => texto }));
vi.mock("@/hooks/i18n/useLocaleDeData", () => ({ useLocaleDeData: () => undefined }));
vi.mock("@/components/inbox/MessageBubble", () => ({
  MessageBubble: ({ message }: { message: Message }) => (
    <div data-testid="balao" data-id={message.id} />
  ),
}));
vi.mock("@/components/inbox/NoteCard", () => ({ NoteCard: () => null }));
vi.mock("@/components/inbox/PassagemCard", () => ({ PassagemCard: () => null }));

import { ChatThread } from "@/components/inbox/ChatThread";

function linha(over: Partial<Message> = {}): Message {
  return {
    id: "m1",
    organization_id: "o1",
    conversation_id: "c1",
    channel_session_id: "s1",
    contact_id: "ct1",
    external_id: null,
    type: "text",
    direction: "inbound",
    status: "delivered",
    ack: null,
    error_code: null,
    error_message: null,
    body: "oi",
    media_url: null,
    media_mime: null,
    media_size_bytes: null,
    media_storage_path: null,
    sent_via: null,
    sent_by_user_id: null,
    sent_at: "2026-12-13T12:00:00.000Z",
    delivered_at: null,
    read_at: null,
    metadata: null,
    edited_at: null,
    revoked_at: null,
    reply_to_message_id: null,
    created_at: "2026-12-13T12:00:00.000Z",
    ...over,
  } as Message;
}

afterEach(cleanup);

describe("Tentar novamente com o pedido preso", () => {
  it("tira o aviso e só mostra de novo depois de outros 4 s, sem desativar o botão", async () => {
    vi.useFakeTimers();
    Element.prototype.scrollIntoView = vi.fn();
    get.mockImplementation(() => new Promise(() => {}));
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <ChatThread conversationId="c1" />
      </QueryClientProvider>,
    );
    const passar = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
    const aviso = () => screen.queryByText("As mensagens estão demorando para carregar.");

    await passar(4_000);
    const botao = screen.getByRole("button", { name: "Tentar novamente" });
    expect(botao).toBeEnabled();
    fireEvent.click(botao);
    await passar(50);
    expect(aviso()).toBeNull();
    expect(get).toHaveBeenCalledTimes(2);
    await passar(3_900);
    expect(aviso()).toBeNull();
    await passar(100);
    expect(aviso()).not.toBeNull();
    vi.useRealTimers();
  });
});
