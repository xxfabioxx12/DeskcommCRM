import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { agendarRecargaDasConversas } from "@/hooks/inbox/recargaDasConversas";
import { useMarkAsRead } from "@/hooks/inbox/useMarkAsRead";

/** DC-20261228-01: marcar como lida recarregava lista, conversa e contagens na hora. */
vi.mock("@/lib/api/client", () => ({ apiClient: { post: vi.fn(async () => ({ data: {} })) } }));
vi.mock("@/hooks/auth/AuthProvider", () => ({ useAuth: () => ({ user: { support: null } }) }));

type Lista = { pages: Array<{ data: Array<{ id: string; unread_count_for_assignee: number }> }>; pageParams: unknown[] };

const chave = ["conversations", {}];
let qc: QueryClient;

const paginas = (): Lista => ({
  pages: [
    { data: [{ id: "a", unread_count_for_assignee: 1 }] },
    { data: [{ id: "b", unread_count_for_assignee: 2 }] },
  ],
  pageParams: [undefined, "p2"],
});

async function lerConversaB() {
  renderHook(() => useMarkAsRead("b", 2), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    ),
  });
  await act(() => vi.advanceTimersByTimeAsync(1_500));
}

beforeEach(() => {
  vi.useFakeTimers();
  qc = new QueryClient();
  qc.setQueryData(chave, paginas());
  qc.setQueryData(["conversation", "b"], { id: "b", unread_count_for_assignee: 2 });
});

afterEach(() => {
  qc.clear();
  vi.useRealTimers();
});

describe("marcar como lida", () => {
  it("zera na hora e só recarrega na janela agrupada, sem encolher a lista", async () => {
    const invalidar = vi.spyOn(qc, "invalidateQueries");
    await lerConversaB();

    const lista = qc.getQueryData<Lista>(chave)!;
    expect(lista.pages[1]!.data[0]!.unread_count_for_assignee).toBe(0);
    expect(qc.getQueryData(["conversation", "b"])).toMatchObject({ unread_count_for_assignee: 0 });
    expect(invalidar).not.toHaveBeenCalled();

    await act(() => vi.advanceTimersByTimeAsync(1_500));
    expect(invalidar).toHaveBeenCalledWith({ queryKey: ["conversations"] });
    expect(qc.getQueryData<Lista>(chave)!.pages).toHaveLength(2);

    await act(() => vi.advanceTimersByTimeAsync(8_500));
    expect(invalidar).toHaveBeenCalledWith({ queryKey: ["conversation-counts"] });
  });

  it("se o tempo real pedir na mesma janela, o corte de sempre continua", async () => {
    await lerConversaB();
    agendarRecargaDasConversas(qc);
    await act(() => vi.advanceTimersByTimeAsync(1_500));
    expect(qc.getQueryData<Lista>(chave)!.pages).toHaveLength(1);
  });
});
