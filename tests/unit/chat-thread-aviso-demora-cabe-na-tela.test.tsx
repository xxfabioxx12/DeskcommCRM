import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen } from "@testing-library/react";
import { writeFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * DC-20261228-01: a 375 px com as faixas de alerta, "Tentar novamente" ficava atrás da
 * caixa de digitar. O jsdom não mede altura: aqui fica o contrato de layout (quem
 * encolhe são os esqueletos; o aviso não encolhe e o bloco rola).
 */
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

import { ChatThread } from "@/components/inbox/ChatThread";

afterEach(cleanup);

describe("aviso de demora em tela baixa", () => {
  it("o bloco respeita a altura do chat e só os esqueletos encolhem", async () => {
    vi.useFakeTimers();
    get.mockImplementation(() => new Promise(() => {}));
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ChatThread conversationId="c1" />
      </QueryClientProvider>,
    );
    await act(() => vi.advanceTimersByTimeAsync(4_000));
    const bloco = screen.getByTestId("chat-thread");
    if (process.env.DC28_HTML) writeFileSync(process.env.DC28_HTML, bloco.outerHTML);
    expect(bloco).toHaveClass("flex", "h-full", "min-h-0", "flex-col", "overflow-y-auto");
    expect(screen.getByRole("status")).toHaveClass("shrink-0");
    expect(bloco.firstElementChild).toHaveClass("min-h-0", "overflow-hidden");
    vi.useRealTimers();
  });
});
