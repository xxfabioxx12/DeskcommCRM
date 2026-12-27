import { beforeEach, describe, expect, it, vi } from "vitest";

import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { podeReligarNumero } from "@/lib/inbox/recorte-do-setor";
import { createAdminClient } from "@/lib/supabase/admin";
import { getWahaClient } from "@/lib/waha/client";

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/auth/server", () => ({ mfaEmDivida: vi.fn(async () => false) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/channels/connect-waha", () => ({
  assertWahaConnectionIdle: vi.fn(async () => undefined),
  ChannelConnectionError: class extends Error {},
}));
vi.mock("@/lib/inbox/recorte-do-setor", () => ({
  ehAdminDaInstalacao: () => false,
  podeReligarNumero: vi.fn(),
}));
vi.mock("@/lib/waha/client", () => ({
  getWahaClient: vi.fn(),
  wahaFriendlyError: () => "falhou",
}));

const ORG = "22222222-2222-4222-8222-222222222222";
const CANAL = "44444444-4444-4444-8444-444444444444";
const gravados: { patch: unknown; filtros: [string, unknown][] }[] = [];

function banco(linha: Record<string, unknown> | null) {
  const from = () => {
    const filtros: [string, unknown][] = [];
    const q: Record<string, unknown> = {
      select: () => q,
      eq: (c: string, v: unknown) => (filtros.push([c, v]), q),
      is: () => q,
      maybeSingle: async () => ({ data: linha, error: null }),
      update: (patch: unknown) => (gravados.push({ patch, filtros }), q),
      then: (ok: (v: unknown) => unknown) => Promise.resolve({ error: null }).then(ok),
    };
    return q;
  };
  vi.mocked(createAdminClient).mockReturnValue({ from } as never);
}

function cenario(papel: "admin" | "agent", doSetor: boolean, provider = "waha") {
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: "u1", idioma: "pt-BR", is_platform_admin: false },
    org: { orgId: ORG, name: "Org", role: papel },
  } as never);
  vi.mocked(podeReligarNumero).mockResolvedValue(doSetor);
  banco({
    id: CANAL,
    provider,
    waha_session_name: provider === "waha" ? "s1" : null,
    phone_number: "+5511900000000",
  });
  const waha = {
    logoutSession: vi.fn(async () => undefined),
    stopSession: vi.fn(),
    deleteSession: vi.fn(),
  };
  vi.mocked(getWahaClient).mockReturnValue(waha as never);
  return waha;
}

const chamar = async () => {
  const { POST } = await import("./route");
  return POST(new Request("http://localhost", { method: "POST" }), {
    params: Promise.resolve({ id: CANAL }),
  });
};

beforeEach(() => {
  vi.clearAllMocks();
  gravados.length = 0;
});

describe("POST /channel-sessions/[id]/disconnect", () => {
  it("responsável do setor: desloga (não só para), grava e audita", async () => {
    const waha = cenario("agent", true);
    expect((await chamar()).status).toBe(200);
    // Parada, a sessão seria religada sozinha pelo reconciliador.
    expect(waha.logoutSession).toHaveBeenCalledWith("s1");
    expect(waha.stopSession).not.toHaveBeenCalled();
    expect(waha.deleteSession).not.toHaveBeenCalled();
    expect(gravados[0]?.patch).toMatchObject({ status: "SCAN_QR_CODE" });
    expect(gravados[0]?.filtros).toContainEqual(["organization_id", ORG]);
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "channel.disconnected" }));
  });

  it("outro setor → 403, sem tocar no aparelho", async () => {
    const waha = cenario("agent", false);
    expect((await chamar()).status).toBe(403);
    expect(waha.logoutSession).not.toHaveBeenCalled();
  });

  it("número oficial → recusa para o atendente (403) e para o admin (422: não há aparelho)", async () => {
    cenario("agent", true, "meta_cloud");
    expect((await chamar()).status).toBe(403);
    cenario("admin", true, "meta_cloud");
    expect((await chamar()).status).toBe(422);
    expect(gravados).toEqual([]);
  });

  it("o WhatsApp não respondeu → 502 e o estado não muda", async () => {
    const waha = cenario("admin", true);
    waha.logoutSession.mockRejectedValue(new Error("fora"));
    expect((await chamar()).status).toBe(502);
    expect(gravados).toEqual([]);
  });
});
