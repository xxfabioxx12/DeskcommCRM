import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

/** DC-20261228-01: com a primeira leitura presa, "Tentar novamente" pede de novo. */
const get = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/client", () => ({ apiClient: { get } }));
vi.mock("@/hooks/realtime/useRealtimeChannel", () => ({
  useRealtimeChannel: () => ({ status: "subscribed", ultimaEntrega: { current: null } }),
}));
vi.mock("@/hooks/realtime/useRefetchDeSeguranca", () => ({
  useRefetchDeSeguranca: () => ({ divergencias: 0 }),
}));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));

import { useMessagesRealtime } from "@/hooks/inbox/useMessagesRealtime";

describe("recomecar", () => {
  it("cancela o pedido preso e faz outro", async () => {
    const sinais: AbortSignal[] = [];
    get.mockImplementation((_url: string, opts: { signal: AbortSignal }) => {
      sinais.push(opts.signal);
      return sinais.length === 1 ? new Promise(() => {}) : Promise.resolve({ data: [] });
    });
    const qc = new QueryClient();
    const { result } = renderHook(() => useMessagesRealtime("c1"), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={qc}>{children}</QueryClientProvider>
      ),
    });
    await waitFor(() => expect(sinais).toHaveLength(1));
    await act(() => result.current.recomecar());
    expect(sinais).toHaveLength(2);
    expect(sinais[0]!.aborted).toBe(true);
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
  });
});
