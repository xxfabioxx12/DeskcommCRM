import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render as montar, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/types";
import type { Message } from "@/lib/types/messaging";

/**
 * DC-20261228-01: "clico na conversa e as informações não aparecem".
 * Com o servidor lento, o chat ficava só no esqueleto, e uma releitura de fundo
 * que falhava apagava o histórico que já estava na tela.
 */
const estado = vi.hoisted(() => ({
  q: {} as Record<string, unknown>,
  refetch: vi.fn(),
  recomecar: vi.fn(),
}));

vi.mock("@/hooks/inbox/useMessagesRealtime", () => ({
  useMessagesRealtime: () => ({
    hasNextPage: false,
    isFetchingNextPage: false,
    fetchNextPage: vi.fn(),
    refetch: estado.refetch,
    recomecar: estado.recomecar,
    ...estado.q,
  }),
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

const render = (tela: ReactElement) =>
  montar(<QueryClientProvider client={new QueryClient()}>{tela}</QueryClientProvider>);

const carregada = () => ({
  data: { pages: [{ data: [linha()] }] },
  isLoading: false,
  isError: false,
  error: null,
});

beforeEach(() => {
  vi.useFakeTimers();
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("chat com o servidor lento ou falhando", () => {
  it("avisa que está demorando e oferece tentar de novo", () => {
    estado.q = { data: undefined, isLoading: true, isError: false, error: null };
    render(<ChatThread conversationId="c1" />);
    expect(screen.queryByRole("button", { name: "Tentar novamente" })).toBeNull();
    act(() => void vi.advanceTimersByTime(4_000));
    expect(screen.getByText("As mensagens estão demorando para carregar.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Tentar novamente" }));
    expect(estado.recomecar).toHaveBeenCalledTimes(1);
  });

  it("releitura que falha por servidor não apaga o histórico", () => {
    estado.q = {
      ...carregada(),
      isError: true,
      error: new ApiError(500, "internal_error", undefined, "r1", "x"),
    };
    render(<ChatThread conversationId="c1" />);
    expect(screen.getByTestId("balao")).toBeTruthy();
    expect(screen.getByText("Erro ao carregar mensagens.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Tentar novamente" }));
    expect(estado.refetch).toHaveBeenCalledTimes(1);
  });

  it("tempo esgotado na releitura também preserva", () => {
    estado.q = { ...carregada(), isError: true, error: new DOMException("x", "TimeoutError") };
    render(<ChatThread conversationId="c1" />);
    expect(screen.getByTestId("balao")).toBeTruthy();
  });

  it("recusa de acesso continua escondendo o histórico", () => {
    estado.q = {
      ...carregada(),
      isError: true,
      error: new ApiError(403, "forbidden", undefined, "r2", "x"),
    };
    render(<ChatThread conversationId="c1" />);
    expect(screen.queryByTestId("balao")).toBeNull();
  });
});
