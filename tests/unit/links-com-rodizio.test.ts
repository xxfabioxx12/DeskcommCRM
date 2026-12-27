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
  rodizioSchema,
} from "@/lib/plataformas-de-anuncio/rastreio/rodizio";
import {
  intervaloAnterior,
  intervaloDoPeriodo,
  lerPeriodo,
  marcasDoTempo,
  porHora,
} from "@/lib/plataformas-de-anuncio/rastreio/periodo";
import { resumirCliques, variacao } from "@/lib/plataformas-de-anuncio/rastreio/painel-de-cliques";
import {
  comNumero,
  montarNumeros,
  semNumero,
  trocarNumero,
} from "@/lib/plataformas-de-anuncio/rastreio/numeros-do-rodizio";
import { enderecoComUtm } from "@/lib/plataformas-de-anuncio/rastreio/endereco-com-utm";
import { linkDeOutroSetor, recorteDosLinks } from "@/lib/plataformas-de-anuncio/rastreio/recorte";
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
    // O número que recebeu fica no clique, para o painel somar por número.
    expect(m.dest.mock.calls[0]![4]).toEqual({ rodizio_telefone: "5551999990002" });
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

  it("o botão Testar abre o destino sem contar clique nem gastar a vez", async () => {
    const admin = adminFalso({
      rodizio: { link_id: "link-1" },
      link: LINK,
      fila: [{ telefone: "5551999990001" }],
    });
    m.admin.mockReturnValue(admin);
    const r = await GET(req("comercial?teste=1"), {
      params: Promise.resolve({ slug: "comercial" }),
    });
    expect(r.headers.get("location")).toContain("https://wa.me/5551999990001");
    expect(admin.rpc).toHaveBeenCalledWith("fn_rodizio_proximo_numero", {
      p_link_id: "link-1",
      p_avancar: false,
    });
    expect(m.dest).not.toHaveBeenCalled();
  });

  it("quem abre a lista toda em um minuto chega ao destino, sem contar", async () => {
    m.rate.mockImplementation(async (balde: string) => ({
      allowed: !balde.startsWith("rodizio-varredura:"),
    }));
    m.admin.mockReturnValue(
      adminFalso({
        rodizio: { link_id: "link-1" },
        link: LINK,
        fila: [{ telefone: "5551999990001" }],
      }),
    );
    const r = await GET(req("comercial"), { params: Promise.resolve({ slug: "comercial" }) });
    expect(r.headers.get("location")).toContain("https://wa.me/5551999990001");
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
    expect(intervaloDoPeriodo({ periodo: "hoje" }, agora)).toEqual({
      inicio: "2026-11-26T03:00:00.000Z",
      fim: "2026-11-27T03:00:00.000Z",
    });
  });
  it("ontem, mês e tudo", () => {
    expect(intervaloDoPeriodo({ periodo: "ontem" }, agora).inicio).toBe("2026-11-25T03:00:00.000Z");
    expect(intervaloDoPeriodo({ periodo: "mes" }, agora).inicio).toBe("2026-11-01T03:00:00.000Z");
    expect(intervaloDoPeriodo({ periodo: "tudo" }, agora)).toEqual({ inicio: null, fim: null });
  });
});

describe("período livre e comparação", () => {
  const agora = new Date("2026-12-26T13:00:00.000Z"); // 10h em São Paulo

  it("datas escolhidas valem inteiras; data torta cai em hoje", () => {
    const livre = lerPeriodo({ periodo: "livre", de: "2026-12-01", ate: "2026-12-03" });
    expect(intervaloDoPeriodo(livre, agora)).toEqual({
      inicio: "2026-12-01T03:00:00.000Z",
      fim: "2026-12-04T03:00:00.000Z",
    });
    for (const torto of [
      { periodo: "livre", de: "2026-02-31", ate: "2026-03-03" },
      { periodo: "livre", de: "2026-12-09", ate: "2026-12-03" },
      { periodo: "livre" },
      { periodo: "xyz" },
    ])
      expect(lerPeriodo(torto)).toEqual({ periodo: "hoje" });
  });

  it("hoje às 10h se compara com ontem até as 10h", () => {
    expect(intervaloAnterior(intervaloDoPeriodo({ periodo: "hoje" }, agora), agora)).toEqual({
      inicio: "2026-12-25T03:00:00.000Z",
      fim: "2026-12-25T13:00:00.000Z",
    });
    expect(intervaloAnterior({ inicio: null, fim: null }, agora)).toBeNull();
  });

  it("um dia se lê por hora, com os vazios e sem o futuro", () => {
    const hoje = intervaloDoPeriodo({ periodo: "hoje" }, agora);
    expect(porHora(hoje)).toBe(true);
    expect(marcasDoTempo(hoje, [], agora)).toHaveLength(10);
    expect(marcasDoTempo(hoje, [], agora)[0]).toBe("2026-12-26T00");
    const semana = marcasDoTempo(intervaloDoPeriodo({ periodo: "7d" }, agora), [], agora);
    expect(semana).toHaveLength(7);
    expect(semana.at(-1)).toBe("2026-12-26");
    expect(marcasDoTempo({ inicio: null, fim: null }, ["2026-12-25"], agora)).toEqual([
      "2026-12-25",
      "2026-12-26",
    ]);
  });
});

describe("resumo dos cliques", () => {
  const link = (id: string, extra: object) => ({
    id,
    name: id,
    setor: "Comercial",
    produto: null,
    enabled: true,
    destino_url: null,
    ...extra,
  });
  const links = [
    link("a", { produto: "Super Links" }),
    link("b", { setor: "Suporte" }),
    link("c", { setor: "Lives", destino_url: "https://x.com/a" }),
    link("d", {}),
  ];
  const utm = { source: "site", medium: "link", campaign: "x" };
  const atual = {
    tempo: [
      { link_id: "a", quando: "2026-12-25", cliques: 3 },
      { link_id: "a", quando: "2026-12-26", cliques: 2 },
      { link_id: "b", quando: "2026-12-26", cliques: 4 },
      { link_id: "c", quando: "2026-12-26", cliques: 1 },
    ],
    numero: [
      { link_id: "a", telefone: "5551999990001", cliques: 4 },
      { link_id: "a", telefone: null, cliques: 1 },
      { link_id: "b", telefone: "5551999990001", cliques: 4 },
      { link_id: "c", telefone: null, cliques: 1 },
    ],
    origem: [
      { link_id: "a", ...utm, cliques: 5 },
      { link_id: "b", ...utm, cliques: 4 },
    ],
  };
  const antes = {
    tempo: [{ link_id: "a", quando: "2026-12-23", cliques: 10 }],
    numero: [],
    origem: [],
  };

  it("soma por link, setor, produto, número e origem", () => {
    const r = resumirCliques(links, atual, antes, ["2026-12-24", "2026-12-25", "2026-12-26"]);
    expect([r.total, r.anterior]).toEqual([10, 10]);
    expect(r.porLink[0]).toEqual({ chave: "a", cliques: 5, anterior: 10 });
    expect(r.porSetor.map((f) => [f.chave, f.cliques])).toEqual([
      ["Comercial", 5],
      ["Suporte", 4],
      ["Lives", 1],
    ]);
    expect(r.porNumero.map((f) => [f.chave, f.cliques])).toEqual([
      ["5551999990001", 8],
      ["fixo", 1],
      ["sem", 1],
    ]);
    expect(r.evolucao.map((e) => e.cliques)).toEqual([0, 3, 7]);
    expect(r.semAcesso.map((l) => l.id)).toEqual(["d"]);
    expect(r.origens).toEqual([{ ...utm, cliques: 9 }]);
  });

  it("o filtro tira tudo o que é dos outros links", () => {
    const r = resumirCliques([links[1]!], atual, antes, []);
    expect([r.total, r.anterior, r.porNumero.length]).toEqual([4, 0, 1]);
  });

  it("de zero para algo não é porcentagem", () => {
    expect([variacao(5, 10), variacao(5, 0), variacao(5, null)]).toEqual([-50, null, null]);
  });
});

describe("números do rodízio", () => {
  const S1 = "11111111-1111-4111-8111-111111111111";
  const S2 = "22222222-2222-4222-8222-222222222222";
  const FORA = "5551988887777";
  const fila = { id: "l1", numeros: [S1, S2], avulsos: [FORA] };

  it("troca no mesmo lugar, e entre tipos vai para o fim da outra lista", () => {
    const S3 = "33333333-3333-4333-8333-333333333333";
    expect(trocarNumero(fila, S1, S3).numeros).toEqual([S3, S2]);
    expect(trocarNumero(fila, FORA, S3)).toEqual({ ...fila, numeros: [S1, S2, S3], avulsos: [] });
    // Quem já está na fila não entra duas vezes.
    expect(trocarNumero(fila, S1, S2).numeros).toEqual([S2]);
    expect(trocarNumero(fila, S3, S1)).toBe(fila);
  });

  it("entra no fim e sai sem deixar rastro", () => {
    expect(comNumero(fila, "5551977776666").avulsos).toEqual([FORA, "5551977776666"]);
    expect(comNumero(fila, S1)).toBe(fila);
    expect(semNumero(fila, FORA).avulsos).toEqual([]);
  });

  it("junta conexões, avulsos e pausas pelo telefone", () => {
    const crm = [
      { id: S1, display_name: "Comercial", phone_number: "+55 51 99999-0001", status: "WORKING" },
    ];
    const r = montarNumeros(
      crm,
      [fila],
      [
        { telefone: "5551999990001", apelido: null, pausado: true },
        { telefone: FORA, apelido: "Reserva", pausado: false },
      ],
    );
    expect(r).toHaveLength(2);
    expect(r[0]).toMatchObject({ chave: S1, doCrm: true, pausado: true, links: ["l1"] });
    expect(r[1]).toMatchObject({ chave: FORA, doCrm: false, nome: "Reserva", links: ["l1"] });
  });
});

describe("endereço com UTM", () => {
  it("normaliza a grafia e pula campo vazio", () => {
    expect(
      enderecoComUtm("https://crm.exemplo.com/r/comercial", {
        utm_source: " Área de membros ",
        utm_medium: "Instagram",
        utm_campaign: "",
        utm_content: "vídeo & 1",
      }),
    ).toBe(
      "https://crm.exemplo.com/r/comercial?utm_source=area-de-membros&utm_medium=instagram&utm_content=video-1",
    );
  });
});

describe("cada atendente no seu setor", () => {
  const numeros = [
    { id: "c1", display_name: "Comercial · 1509" },
    { id: "s1", display_name: "Suporte · 2233" },
  ];
  it("o comercial não muda link nem número do suporte", () => {
    const r = recorteDosLinks(["s1", "arquivado"], numeros);
    expect(linkDeOutroSetor({ numeros: ["c1"], setor: "Comercial" }, r)).toBe(false);
    expect(linkDeOutroSetor({ numeros: ["c1"], setor: "Área de membros" }, r)).toBe(false);
    expect(linkDeOutroSetor({ numeros: ["c1", "arquivado"], setor: null }, r)).toBe(false);
    expect(linkDeOutroSetor({ numeros: ["c1", "s1"], setor: "Comercial" }, r)).toBe(true);
    expect(linkDeOutroSetor({ numeros: [], setor: "Suporte" }, r)).toBe(true);
  });
  it("administrador, sem bloqueio, muda tudo", () => {
    const r = recorteDosLinks([], numeros);
    expect(linkDeOutroSetor({ numeros: ["s1"], setor: "Suporte" }, r)).toBe(false);
  });
});
