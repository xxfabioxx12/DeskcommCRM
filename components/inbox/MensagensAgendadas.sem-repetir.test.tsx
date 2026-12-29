import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { MensagensAgendadasBotao } from "@/components/inbox/MensagensAgendadas";

/** DC-20261228-01: com `retry: 3` próprio, a leitura de 10 s ia 4 vezes e o aviso demorava ~47 s. */
const get = vi.hoisted(() => vi.fn<(url: string) => Promise<unknown>>());
vi.mock("@/lib/api/client", () => ({ apiClient: { get, post: vi.fn(), patch: vi.fn(), delete: vi.fn() } }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (texto: string) => texto }));

afterEach(cleanup);

describe("agendadas que estouram o prazo", () => {
  it("pede cada leitura uma vez só e avisa em seguida", async () => {
    get.mockRejectedValue(new DOMException("A requisição não respondeu em 10000ms.", "TimeoutError"));
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MensagensAgendadasBotao conversationId="conversa-1" aberto onAbertoChange={vi.fn()} />
      </QueryClientProvider>,
    );
    // O diálogo aberto mostra o aviso já na primeira recusa.
    await screen.findByRole("button", { name: "Tentar novamente" });
    const vezes = new Map<string, number>();
    for (const [url] of get.mock.calls) vezes.set(url, (vezes.get(url) ?? 0) + 1);
    expect([...vezes.values()].every((n) => n === 1)).toBe(true);
  });
});
