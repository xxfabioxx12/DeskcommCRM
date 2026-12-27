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
  rodizioSchema,
  type AcessoRecebido,
} from "@/lib/plataformas-de-anuncio/rastreio/rodizio";
import {
  intervaloAnterior,
  intervaloDoPeriodo,
  lerPeriodo,
  marcasDoTempo,
  porHora,
} from "@/lib/plataformas-de-anuncio/rastreio/periodo";
import { paginaDeContingencia } from "@/lib/plataformas-de-anuncio/rastreio/contingencia";
import {
  aparelhoDe,
  origemDe,
  parametrosDoClique,
  referenciaDe,
  tipoPeloNavegador,
  visitanteDe,
} from "@/lib/plataformas-de-anuncio/rastreio/leitura-do-acesso";
import { linhasDoRelatorio } from "@/lib/plataformas-de-anuncio/rastreio/relatorio";
import {
  alertasDaRotacao,
  fatiaEsperada,
  saudeDosAlertas,
  type AcessoAoVivo,
  type EstadoDaRotacao,
  type NumeroDaRotacao,
} from "@/lib/plataformas-de-anuncio/rastreio/rotacao";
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
  const insert = vi.fn(async (_linha: Record<string, unknown>) => ({ error: null }));
  return {
    rpc,
    insert,
    from: (nome: string) => ({
      ...tabela(nome === "ad_tracking_link_rodizio" ? (opts.rodizio ?? null) : (opts.link ?? null)),
      insert,
    }),
  };
}

const HUMANO =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148";

beforeEach(() => {
  vi.clearAllMocks();
  m.rate.mockResolvedValue({ allowed: true });
  m.dest.mockResolvedValue("https://wa.me/5551999990001?text=ok");
});

const acesso = (tipo: AcessoRecebido["tipo"] = "humano", busca = ""): AcessoRecebido => ({
  tipo,
  search: new URLSearchParams(busca),
  headers: new Headers({ "user-agent": HUMANO }),
  ip: "192.0.2.1",
  host: "crm.test",
  lembrado: () => null,
});

describe("quem abriu o link", () => {
  const tipo = (ua: string | null, extra: Record<string, string> = {}, metodo = "GET") =>
    tipoPeloNavegador(new Headers({ ...(ua ? { "user-agent": ua } : {}), ...extra }), metodo);

  it("prévia, robô e gente", () => {
    expect(tipo("WhatsApp/2.23.20.0 A")).toBe("previa");
    expect(tipo("facebookexternalhit/1.1")).toBe("previa");
    expect(tipo("TelegramBot (like TwitterBot)")).toBe("previa");
    expect(tipo("curl/8.0")).toBe("robo");
    expect(tipo(null)).toBe("robo");
    expect(tipo(HUMANO, {}, "HEAD")).toBe("robo");
    expect(tipo(HUMANO, { "sec-purpose": "prefetch" })).toBe("previa");
    expect(tipo(HUMANO)).toBe("humano");
  });

  it("navegador de dentro do Telegram é gente", () => {
    expect(tipo(`${HUMANO} Telegram-Android/11.4`)).toBe("humano");
  });

  it("aparelho pelo navegador, sem inventar", () => {
    expect(aparelhoDe(HUMANO)).toEqual({ dispositivo: "celular", sistema: "iOS", navegador: null });
    expect(aparelhoDe(null)).toEqual({ dispositivo: null, sistema: null, navegador: null });
  });

  it("UTM repetida vale a última; macro de anúncio não trocada é descartada", () => {
    const { utm, ids } = parametrosDoClique(
      new URLSearchParams(
        "utm_source=nodz&utm_source=youtube&utm_campaign={campaign}&gclid=abc&utm_id=9",
      ),
    );
    expect(utm).toMatchObject({ utm_source: "youtube", utm_campaign: null, utm_id: "9" });
    expect(ids).toEqual({ gclid: "abc" });
  });

  it("a origem diz a prova dela, e sem prova é desconhecida", () => {
    expect(origemDe("Instagram", {}, null)).toEqual({ origem: "instagram", prova: "utm" });
    expect(origemDe(null, { gclid: "x" }, null)).toEqual({
      origem: "google ads",
      prova: "anuncio",
    });
    expect(origemDe(null, { fbclid: "x" }, "l.facebook.com/l.php")).toEqual({
      origem: "meta",
      prova: "anuncio",
    });
    expect(origemDe(null, {}, "m.youtube.com/watch")).toEqual({
      origem: "youtube",
      prova: "referencia",
    });
    expect(origemDe(null, {}, null)).toEqual({ origem: null, prova: null });
  });

  it("a página de onde veio perde a busca, que pode levar dado pessoal", () => {
    const h = new Headers({ referer: "https://nodz.top/oferta?email=ana@x.com" });
    expect(referenciaDe(h, "crm.test")).toBe("nodz.top/oferta");
    expect(referenciaDe(new Headers({ referer: "https://crm.test/app" }), "crm.test")).toBeNull();
  });

  it("o visitante é um resumo que muda por empresa e por mês, sem o IP", () => {
    const dia = new Date("2026-12-27T12:00:00Z");
    const v = (org: string, quando = dia) => visitanteDe("s", org, "192.0.2.1", HUMANO, quando);
    expect(v("a")).toBe(v("a"));
    expect(v("a")).not.toBe(v("b"));
    expect(v("a")).not.toBe(v("a", new Date("2027-01-27T12:00:00Z")));
    expect(v("a")).not.toContain("192");
    expect(visitanteDe("s", "a", null, HUMANO, dia)).toBeNull();
  });
});

describe("destino do rodízio", () => {
  it("humano anda a fila, usa o número que ela devolveu e fica registrado", async () => {
    const admin = adminFalso({
      rodizio: { link_id: "link-1" },
      link: LINK,
      fila: [{ numero_id: "s2", telefone: "55 51 99999-0002" }],
    });
    const destino = await destinoDoRodizio(
      admin as never,
      "comercial",
      acesso("humano", "utm_source=youtube&fbclid=f1"),
    );
    // O clique é gravado, mas o cliente vê só a mensagem: nada de `[ref:]`.
    expect(destino).toEqual({
      tipo: "abrir",
      url: `https://wa.me/5551999990002?text=${encodeURIComponent("Olá!")}`,
    });
    expect(admin.rpc).toHaveBeenCalledWith("fn_rodizio_proximo_numero", {
      p_link_id: "link-1",
      p_avancar: true,
    });
    expect(m.dest.mock.calls[0]![1].whatsapp_e164).toBe("+5551999990002");
    // O clique da origem e o registro do acesso são o mesmo, com o número que recebeu.
    const registro = admin.insert.mock.calls[0]![0];
    expect(registro).toMatchObject({
      organization_id: "org-a",
      telefone: "5551999990002",
      tipo: "humano",
      resultado: "redirecionado",
      origem: "youtube",
      ids: { fbclid: "f1" },
    });
    expect(JSON.stringify(registro)).not.toContain("192.0.2.1");
    expect(m.dest.mock.calls[0]![4]).toEqual({
      id: registro.id,
      rodizio_telefone: "5551999990002",
    });
  });

  it("robô não anda a fila nem grava clique, mas fica registrado como robô", async () => {
    const admin = adminFalso({
      rodizio: { link_id: "link-1" },
      link: LINK,
      fila: [{ numero_id: "s1", telefone: "5551999990001" }],
    });
    const destino = await destinoDoRodizio(admin as never, "comercial", acesso("robo"));
    expect(admin.rpc).toHaveBeenCalledWith("fn_rodizio_proximo_numero", {
      p_link_id: "link-1",
      p_avancar: false,
    });
    expect(m.dest).not.toHaveBeenCalled();
    expect(admin.insert.mock.calls[0]![0].tipo).toBe("robo");
    expect(destino).toMatchObject({ url: expect.stringContaining("https://wa.me/5551999990001") });
  });

  const COM_GRUPO = { link_id: "link-1", grupo_id: "g1aaaaaa-0000", grupo: { fixar_dias: 30 } };

  it("quem volta fala com o mesmo número, sem gastar a vez de ninguém", async () => {
    const admin = adminFalso({ rodizio: COM_GRUPO, link: LINK, fila: "5551999990007" });
    const volta = { ...acesso(), lembrado: () => "5551999990007" };
    expect(await destinoDoRodizio(admin as never, "comercial", volta)).toMatchObject({
      url: expect.stringContaining("https://wa.me/5551999990007"),
      lembrar: { grupo: "g1aaaaaa-0000", telefone: "5551999990007", dias: 30 },
    });
    expect(admin.rpc.mock.calls).toEqual([
      [
        "fn_rodizio_numero_de_quem_volta",
        { p_grupo: "g1aaaaaa-0000", p_telefone: "5551999990007" },
      ],
    ]);
    // Continua sendo um clique de verdade.
    expect(m.dest).toHaveBeenCalledOnce();
    expect(admin.insert.mock.calls[0]![0]).toMatchObject({ tipo: "humano", retorno: true });
  });

  it("número lembrado fora da fila: segue para o próximo; teste e valor torto nem perguntam", async () => {
    const proximo = [{ telefone: "5551999990002" }];
    const admin = adminFalso({ rodizio: COM_GRUPO, link: LINK, fila: proximo });
    admin.rpc.mockResolvedValueOnce({ data: null, error: null });
    const volta = { ...acesso(), lembrado: () => "5551999990007" };
    expect(await destinoDoRodizio(admin as never, "comercial", volta)).toMatchObject({
      lembrar: { telefone: "5551999990002" },
    });
    expect(admin.insert.mock.calls[0]![0].retorno).toBe(false);

    for (const caso of [
      { ...acesso("teste"), lembrado: () => "5551999990007" },
      { ...acesso(), lembrado: () => "x'; drop" },
    ]) {
      const outro = adminFalso({ rodizio: COM_GRUPO, link: LINK, fila: proximo });
      await destinoDoRodizio(outro as never, "comercial", caso);
      expect(outro.rpc).toHaveBeenCalledOnce();
      expect(outro.rpc).toHaveBeenCalledWith("fn_rodizio_proximo_numero", expect.anything());
    }
  });

  it("grupo sem ninguém disponível mostra a contingência, nunca o número reserva", async () => {
    const admin = adminFalso({
      rodizio: {
        link_id: "link-1",
        grupo_id: "g1",
        grupo: { contingencia_titulo: "Voltamos já", contingencia_url: "https://exemplo.com/a" },
      },
      link: LINK,
      fila: [],
    });
    expect(await destinoDoRodizio(admin as never, "comercial", acesso())).toEqual({
      tipo: "contingencia",
      contingencia: {
        titulo: "Voltamos já",
        mensagem: null,
        rotulo: null,
        url: "https://exemplo.com/a",
      },
    });
    expect(m.dest).not.toHaveBeenCalled();
    expect(admin.insert.mock.calls[0]![0].resultado).toBe("contingencia");
  });

  it("fila fora do ar: link sem grupo usa a reserva; com grupo, tenta de novo", async () => {
    const semFila = { link: LINK, erroFila: { message: "boom" } };
    expect(
      await destinoDoRodizio(
        adminFalso({ ...semFila, rodizio: { link_id: "link-1" } }) as never,
        "comercial",
        acesso(),
      ),
    ).toMatchObject({ url: expect.stringContaining("https://wa.me/5551000000000") });
    const admin = adminFalso({ ...semFila, rodizio: { link_id: "link-1", grupo_id: "g1" } });
    await expect(destinoDoRodizio(admin as never, "comercial", acesso())).rejects.toThrow("boom");
    expect(admin.insert.mock.calls[0]![0].resultado).toBe("falha");
  });

  it("endereço fixo conta o clique e não toca na fila", async () => {
    const fixo = { link_id: "link-1", destino_url: "https://whatsapp.com/channel/abc" };
    const admin = adminFalso({ rodizio: fixo, link: LINK });
    const url = { tipo: "abrir", url: "https://whatsapp.com/channel/abc" };
    expect(await destinoDoRodizio(admin as never, "avisos", acesso())).toEqual(url);
    expect(m.dest).toHaveBeenCalledTimes(1);
    expect(await destinoDoRodizio(admin as never, "avisos", acesso("teste"))).toEqual(url);
    expect(m.dest).toHaveBeenCalledTimes(1);
    expect(admin.rpc).not.toHaveBeenCalled();
  });

  it("slug inexistente ou link desligado não redireciona", async () => {
    for (const admin of [adminFalso({}), adminFalso({ rodizio: { link_id: "link-1" } })])
      expect(await destinoDoRodizio(admin as never, "x1", acesso())).toEqual({ tipo: "nada" });
  });
});

describe("página de contingência", () => {
  it("escapa o que a empresa escreveu e só aceita https ou mailto no botão", async () => {
    const r = paginaDeContingencia({
      titulo: "<script>",
      mensagem: null,
      rotulo: "Falar",
      url: "javascript:alert(1)",
    });
    const html = await r.text();
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("javascript:");
    expect(html).not.toContain("wa.me");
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

  it("guarda no navegador só o número do vendedor, e só para esta rota", async () => {
    m.admin.mockReturnValue(
      adminFalso({
        rodizio: { link_id: "link-1", grupo_id: "abcdef12-0000", grupo: { fixar_dias: 7 } },
        link: LINK,
        fila: [{ telefone: "5551999990001" }],
      }),
    );
    const r = await GET(req("comercial"), { params: Promise.resolve({ slug: "comercial" }) });
    const cookie = r.headers.get("set-cookie")!;
    expect(cookie).toContain("atendente_abcdef12=5551999990001;");
    for (const parte of ["Path=/r", "Max-Age=604800", "HttpOnly", "Secure", "SameSite=lax"])
      expect(cookie).toContain(parte);
    const teste = await GET(req("comercial?teste=1"), {
      params: Promise.resolve({ slug: "comercial" }),
    });
    expect(teste.headers.get("set-cookie")).toBeNull();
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
    grupo_id: null,
    message_template: "Olá!",
    use_case: "site",
    enabled: true,
  };
  const aceita = (v: object) => rodizioSchema.safeParse({ ...base, ...v }).success;
  it("exige um grupo ou um endereço fixo", () => {
    expect(aceita({})).toBe(false);
    expect(aceita({ grupo_id: "9029cccc-0000-4000-8000-000000000001" })).toBe(true);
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
    expect(intervaloDoPeriodo({ periodo: "15d" }, agora).inicio).toBe("2026-11-12T03:00:00.000Z");
    expect(intervaloDoPeriodo({ periodo: "mes_anterior" }, agora)).toEqual({
      inicio: "2026-10-01T03:00:00.000Z",
      fim: "2026-11-01T03:00:00.000Z",
    });
    expect(
      intervaloDoPeriodo({ periodo: "mes_anterior" }, new Date("2027-01-15T12:00:00Z")).inicio,
    ).toBe("2026-12-01T03:00:00.000Z");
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

const numero = (n: string, extra: Partial<NumeroDaRotacao> = {}): NumeroDaRotacao => ({
  membro_id: n,
  numero_id: n,
  telefone: `555199999000${n}`,
  nome: `Comercial ${n}`,
  ordem: Number(n),
  peso: 1,
  principal: false,
  conectado: true,
  pausado: false,
  disponivel: true,
  motivo: null,
  desde: "2026-11-01T00:00:00Z",
  cliques: 0,
  hoje: 0,
  dia: 0,
  ultimo: null,
  entrou_em: "2026-11-01T00:00:00Z",
  ...extra,
});
const caido = { conectado: false, disponivel: false, motivo: "desconectado" } as const;

function estado(
  numeros: NumeroDaRotacao[],
  recentes: Partial<EstadoDaRotacao["recentes"]> = {},
  modo: "igual" | "ponderado" = "igual",
): EstadoDaRotacao {
  return {
    agora: "2026-11-26T12:00:00Z",
    total: 0,
    hoje: 0,
    unicos: 0,
    sem_visitante: 0,
    zerado_em: null,
    recentes: {
      hora: 0,
      semana: 0,
      primeiro: null,
      dia: 0,
      dia_no_crm: 0,
      dia_conversas: 0,
      dia_sem_utm: 0,
      falhas: 0,
      contingencias: 0,
      ...recentes,
    },
    grupos: [
      {
        id: "g",
        nome: "Comercial",
        ativo: true,
        modo,
        links: [{ ativo: true }],
        numeros,
      } as unknown as EstadoDaRotacao["grupos"][number],
    ],
  };
}

describe("alertas e saúde da rotação", () => {
  const textos = (e: EstadoDaRotacao) => alertasDaRotacao(e).map((a) => a.texto);
  const saude = (e: EstadoDaRotacao) => saudeDosAlertas(alertasDaRotacao(e));

  it("tudo conectado e equilibrado é operação normal", () => {
    expect(saude(estado([numero("1", { dia: 10 }), numero("2", { dia: 10 })]))).toBe("normal");
  });

  it("um caiu: atenção, e avisa que só resta um", () => {
    const e = estado([numero("1", { dia: 10 }), numero("2", caido)]);
    expect(textos(e)).toEqual([
      "Só um número disponível: ele recebe todos os cliques.",
      "Número desconectado.",
    ]);
    expect(saude(e)).toBe("atencao");
  });

  it("todos caíram, ou falhou um redirecionamento: crítico", () => {
    expect(saude(estado([numero("1", caido), numero("2", caido)]))).toBe("critico");
    expect(saude(estado([numero("1")], { falhas: 1 }))).toBe("critico");
  });

  it("desequilíbrio e número esquecido, só entre quem ficou o dia todo na fila", () => {
    expect(textos(estado([numero("1", { dia: 30 }), numero("2", { dia: 5 })]))).toEqual([
      "Distribuição desequilibrada nas últimas 24 horas.",
    ]);
    expect(textos(estado([numero("1", { dia: 30 }), numero("2")]))).toEqual([
      "Número conectado sem receber cliques há 24 horas.",
    ]);
    const voltou = numero("2", { desde: "2026-11-26T11:00:00Z" });
    expect(textos(estado([numero("1", { dia: 30 }), voltou]))).toEqual([]);
  });

  it("pico, cliques sem conversa e campanha sem UTM", () => {
    expect(
      textos(
        estado([numero("1")], {
          hora: 60,
          semana: 168,
          primeiro: "2026-11-01T00:00:00Z",
          dia: 60,
          dia_no_crm: 60,
          dia_conversas: 1,
          dia_sem_utm: 40,
        }),
      ),
    ).toEqual([
      "Aumento anormal de cliques na última hora.",
      "Muitos cliques e quase nenhuma conversa nas últimas 24 horas.",
      "Mais da metade dos cliques das últimas 24 horas chegou sem UTM.",
    ]);
  });

  it("no ponderado, a parte de quem caiu vai para os outros na proporção", () => {
    const g = (extra: Partial<NumeroDaRotacao>) =>
      estado(
        [numero("1", { peso: 50 }), numero("2", { peso: 30 }), numero("3", { peso: 20, ...extra })],
        {},
        "ponderado",
      ).grupos[0]!;
    expect([...fatiaEsperada(g({})).values()]).toEqual([50, 30, 20]);
    const fatias = fatiaEsperada(g(caido));
    expect(fatias.get("1")).toBeCloseTo(62.5);
    expect(fatias.get("2")).toBeCloseTo(37.5);
    expect(fatias.get("3") ?? 0).toBe(0);
  });
});

describe("relatório em CSV", () => {
  it("não deixa a UTM virar fórmula e diz desconhecida quando não sabe a origem", () => {
    const [linha] = linhasDoRelatorio(
      [
        {
          id: "c1",
          criado_em: "2026-11-26T02:30:00Z",
          tipo: "humano",
          resultado: "redirecionado",
          link_id: "x",
          origem: null,
          utm_campaign: "=1+1",
          ids: {},
          conversation_id: null,
        } as unknown as AcessoAoVivo,
      ],
      [],
    );
    expect(linha).toContain("2026-11-25 23:30:00");
    expect(linha).toContain("desconhecida");
    expect(linha).toContain("não identificada");
    expect(linha).not.toMatch(/(^|,)=1/);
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
