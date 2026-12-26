// Links com rodízio (fork NODZ, migration 9019).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({ admin: vi.fn(), rate: vi.fn(), dest: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: m.admin }));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({ checkRateLimit: m.rate }));
vi.mock("@/lib/plataformas-de-anuncio/rastreio/links", () => ({ destinoDoLink: m.dest }));

import { GET } from "@/app/r/[slug]/route";
import { isPublicPath } from "@/lib/auth/public-paths";
import {
  destinoDoRodizio,
  ehRobo,
  intervaloDoPeriodo,
  rodizioSchema,
} from "@/lib/plataformas-de-anuncio/rastreio/rodizio";
import { lerAvulsos } from "@/lib/plataformas-de-anuncio/rastreio/telefone-avulso";

const LINK = {
  id: "link-1",
  organization_id: "org-a",
  name: "Comercial",
  whatsapp_e164: "+5551000000000",
  message_template: "Olá!",
  use_case: "site",
  utm: {},
  enabled: true,
};

function adminFalso(opts: {
  rodizio?: unknown;
  link?: unknown;
  fila?: unknown;
  erroFila?: unknown;
}) {
  const tabela = (dado: unknown) => {
    const q = {
      select: vi.fn(() => q),
      eq: vi.fn(() => q),
      maybeSingle: vi.fn(async () => ({ data: dado, error: null })),
    };
    return q;
  };
  const rpc = vi.fn(async () => ({ data: opts.fila ?? null, error: opts.erroFila ?? null }));
  return {
    rpc,
    from: (nome: string) =>
      tabela(nome === "ad_tracking_link_rodizio" ? (opts.rodizio ?? null) : (opts.link ?? null)),
  };
}

const HUMANO =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148";

beforeEach(() => {
  vi.clearAllMocks();
  m.rate.mockResolvedValue({ allowed: true });
  m.dest.mockResolvedValue("https://wa.me/5551999990001?text=ok");
});

describe("detector de robô", () => {
  it("prévia do WhatsApp e do Facebook não é gente", () => {
    expect(ehRobo("WhatsApp/2.23.20.0 A")).toBe(true);
    expect(ehRobo("facebookexternalhit/1.1")).toBe(true);
    expect(ehRobo(null)).toBe(true);
    expect(ehRobo("TelegramBot (like TwitterBot)")).toBe(true);
    expect(ehRobo(HUMANO)).toBe(false);
  });

  it("navegador de dentro do Telegram é gente", () => {
    expect(ehRobo(`${HUMANO} Telegram-Android/11.4`)).toBe(false);
  });
});

describe("destino do rodízio", () => {
  it("humano anda a fila e usa o número que ela devolveu", async () => {
    const admin = adminFalso({
      rodizio: { link_id: "link-1" },
      link: LINK,
      fila: [{ numero_id: "s2", telefone: "55 51 99999-0002" }],
    });
    const url = await destinoDoRodizio(admin as never, "comercial", new URLSearchParams(), false);
    // O clique é gravado, mas o cliente vê só a mensagem: nada de `[ref:]`.
    expect(url).toBe(`https://wa.me/5551999990002?text=${encodeURIComponent("Olá!")}`);
    expect(admin.rpc).toHaveBeenCalledWith("fn_rodizio_proximo_numero", {
      p_link_id: "link-1",
      p_avancar: true,
    });
    expect(m.dest.mock.calls[0]![1].whatsapp_e164).toBe("+5551999990002");
  });

  it("robô não anda a fila nem grava clique", async () => {
    const admin = adminFalso({
      rodizio: { link_id: "link-1" },
      link: LINK,
      fila: [{ numero_id: "s1", telefone: "5551999990001" }],
    });
    const url = await destinoDoRodizio(admin as never, "comercial", new URLSearchParams(), true);
    expect(admin.rpc).toHaveBeenCalledWith("fn_rodizio_proximo_numero", {
      p_link_id: "link-1",
      p_avancar: false,
    });
    expect(m.dest).not.toHaveBeenCalled();
    expect(url).toContain("https://wa.me/5551999990001");
    expect(url).not.toContain("ref");
  });

  it("fila fora do ar cai no número reserva, sem perder o lead", async () => {
    const admin = adminFalso({
      rodizio: { link_id: "link-1" },
      link: LINK,
      erroFila: { message: "boom" },
    });
    const url = await destinoDoRodizio(admin as never, "comercial", new URLSearchParams(), false);
    expect(m.dest).toHaveBeenCalledTimes(1);
    expect(url).toContain("https://wa.me/5551000000000");
  });

  it("endereço fixo conta o clique e não toca na fila", async () => {
    const fixo = { link_id: "link-1", destino_url: "https://whatsapp.com/channel/abc" };
    const admin = adminFalso({ rodizio: fixo, link: LINK });
    const ir = (semContar: boolean) =>
      destinoDoRodizio(admin as never, "avisos", new URLSearchParams(), semContar);
    expect(await ir(false)).toBe("https://whatsapp.com/channel/abc");
    expect(m.dest).toHaveBeenCalledTimes(1);
    expect(await ir(true)).toBe("https://whatsapp.com/channel/abc");
    expect(m.dest).toHaveBeenCalledTimes(1);
    expect(admin.rpc).not.toHaveBeenCalled();
  });

  it("slug inexistente ou link desligado não redireciona", async () => {
    expect(
      await destinoDoRodizio(adminFalso({}) as never, "x1", new URLSearchParams(), false),
    ).toBeNull();
    expect(
      await destinoDoRodizio(
        adminFalso({ rodizio: { link_id: "link-1" } }) as never,
        "x1",
        new URLSearchParams(),
        false,
      ),
    ).toBeNull();
  });
});

describe("rota /r/<slug>", () => {
  const req = (slug: string) =>
    new NextRequest(`https://crm.test/r/${slug}`, {
      headers: { "x-forwarded-for": "192.0.2.1", "user-agent": HUMANO },
    });

  it("é pública e responde sem cache", async () => {
    expect(isPublicPath("/r/comercial")).toBe(true);
    expect(isPublicPath("/r/comercial/outra")).toBe(false);
    m.admin.mockReturnValue(
      adminFalso({
        rodizio: { link_id: "link-1" },
        link: LINK,
        fila: [{ telefone: "5551999990001" }],
      }),
    );
    const r = await GET(req("comercial"), { params: Promise.resolve({ slug: "comercial" }) });
    expect(r.status).toBe(302);
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(r.headers.get("location")).toContain("https://wa.me/");
  });

  it("slug inválido não consulta o banco", async () => {
    const r = await GET(req("..%2Fx"), { params: Promise.resolve({ slug: "../x" }) });
    expect(r.status).toBe(404);
    expect(m.admin).not.toHaveBeenCalled();
  });

  it("acima do teto de cliques a pessoa ainda chega ao WhatsApp, sem contar", async () => {
    m.rate.mockImplementation(async (balde: string) => ({
      allowed: !balde.startsWith("rodizio-clique:"),
    }));
    const admin = adminFalso({
      rodizio: { link_id: "link-1" },
      link: LINK,
      fila: [{ telefone: "5551999990001" }],
    });
    m.admin.mockReturnValue(admin);
    const r = await GET(req("comercial"), { params: Promise.resolve({ slug: "comercial" }) });
    expect(r.headers.get("location")).toContain("https://wa.me/5551999990001");
    expect(admin.rpc).toHaveBeenCalledWith("fn_rodizio_proximo_numero", {
      p_link_id: "link-1",
      p_avancar: false,
    });
    expect(m.dest).not.toHaveBeenCalled();
  });

  it("banco fora do ar não vira link morto: tenta de novo e a página recarrega sozinha", async () => {
    let falhas = 2;
    const fixo = { link_id: "link-1", destino_url: "https://exemplo.com/a" };
    const bom = adminFalso({ rodizio: fixo, link: LINK });
    const q = {
      select: () => q,
      eq: () => q,
      maybeSingle: async () =>
        falhas-- > 0 ? { data: null, error: { message: "timeout" } } : { data: fixo, error: null },
    };
    const from = (nome: string) => (nome === "ad_tracking_link_rodizio" ? q : bom.from(nome));
    m.admin.mockReturnValue({ ...bom, from });
    const abrir = () => GET(req("avisos"), { params: Promise.resolve({ slug: "avisos" }) });
    expect((await abrir()).headers.get("location")).toBe("https://exemplo.com/a");
    falhas = 99;
    const r = await abrir();
    expect(r.status).toBe(503);
    expect(r.headers.get("refresh")).toBe("3");
  });

  it("abuso é recusado antes da consulta", async () => {
    m.rate.mockResolvedValue({ allowed: false });
    const r = await GET(req("comercial"), { params: Promise.resolve({ slug: "comercial" }) });
    expect(r.status).toBe(429);
    expect(m.admin).not.toHaveBeenCalled();
  });
});

describe("o que o painel aceita gravar", () => {
  const base = {
    name: "Comercial",
    slug: "comercial",
    setor: null,
    destino_url: null,
    numeros: [] as string[],
    avulsos: [] as string[],
    pular_caidos: true,
    lote: 1,
    message_template: "Olá!",
    use_case: "site",
    enabled: true,
  };
  const aceita = (v: object) => rodizioSchema.safeParse({ ...base, ...v }).success;
  it("exige um número, um avulso ou um endereço fixo", () => {
    expect(aceita({})).toBe(false);
    expect(aceita({ avulsos: ["5551999990001"] })).toBe(true);
    expect(aceita({ destino_url: "https://exemplo.com/a" })).toBe(true);
  });
  it("endereço fixo só em https", () => {
    expect(aceita({ destino_url: "http://exemplo.com" })).toBe(false);
    expect(aceita({ destino_url: "javascript:alert(1)" })).toBe(false);
    expect(aceita({ destino_url: "https:/exemplo.com" })).toBe(false);
  });
  it("lê o avulso com certeza ou recusa, nunca adivinha", () => {
    const certo = "5551999990000";
    for (const v of ["51 99999-0000", "(051) 99999-0000", "+55 51 99999-0000", certo])
      expect(lerAvulsos(v)).toEqual({ numeros: [certo], invalidos: [] });
    expect(lerAvulsos("+34 612 345 678").numeros).toEqual(["34612345678"]);
    expect(lerAvulsos("0034 612 345 678").numeros).toEqual(["34612345678"]);
    for (const v of ["99999-0000", "+55 99999-0000", "34 612 345 6789", "51 9999x0000"])
      expect(lerAvulsos(v)).toEqual({ numeros: [], invalidos: [v] });
    expect(lerAvulsos(`${certo}\n51999990000, 51 3333-4444`).numeros).toEqual([
      certo,
      "555133334444",
    ]);
  });
});

describe("período do painel em horário de São Paulo", () => {
  // 27/11/2026 01:30 UTC = 26/11 22:30 em São Paulo: "hoje" ainda é dia 26.
  const agora = new Date("2026-11-27T01:30:00.000Z");
  it("hoje começa à meia-noite de SP", () => {
    expect(intervaloDoPeriodo("hoje", agora)).toEqual({
      inicio: "2026-11-26T03:00:00.000Z",
      fim: "2026-11-27T03:00:00.000Z",
    });
  });
  it("ontem, mês e tudo", () => {
    expect(intervaloDoPeriodo("ontem", agora).inicio).toBe("2026-11-25T03:00:00.000Z");
    expect(intervaloDoPeriodo("mes", agora).inicio).toBe("2026-11-01T03:00:00.000Z");
    expect(intervaloDoPeriodo("tudo", agora)).toEqual({ inicio: null, fim: null });
  });
});
