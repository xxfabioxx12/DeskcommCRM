/**
 * O que dá para saber de quem abriu um link, só pela requisição (fork NODZ,
 * migration 9029). Contas puras, sem banco. A régua é não inventar: o que a
 * requisição não prova fica `null`, e a tela diz "Desconhecida".
 */
import { createHmac } from "node:crypto";

export type TipoDeAcesso = "humano" | "robo" | "previa" | "teste" | "varredura" | "excesso";

/** Quem abre o link só para montar a prévia da conversa ou do post. Telegram, Slack e
 * Discord se anunciam como "...Bot"; o nome sozinho é o navegador de dentro do
 * aplicativo, que é gente. */
const PREVIA =
  /facebookexternalhit|facebookcatalog|meta-externalagent|whatsapp\/|telegrambot|slackbot|discordbot|twitterbot|linkedinbot|skypeuripreview|pinterestbot|preview/i;
const ROBO =
  /bot\b|crawl|spider|curl\/|wget|python-|httpx|aiohttp|go-http-client|java\/|okhttp|axios|node-fetch|undici|postman|headless|lighthouse|monitor|uptime|scan/i;

/** Robô e prévia não contam clique nem gastam a vez de um número. */
export function tipoPeloNavegador(headers: Headers, metodo = "GET"): "humano" | "robo" | "previa" {
  const ua = headers.get("user-agent") ?? "";
  // Navegador que adianta a página antes do toque: a pessoa ainda não clicou.
  const adiantada = `${headers.get("sec-purpose") ?? ""} ${headers.get("purpose") ?? ""} ${headers.get("x-moz") ?? ""}`;
  if (PREVIA.test(ua) || /prefetch|preview|prerender/i.test(adiantada)) return "previa";
  if (!ua || metodo === "HEAD" || ROBO.test(ua)) return "robo";
  return "humano";
}

export interface Aparelho {
  dispositivo: "celular" | "tablet" | "computador" | null;
  sistema: string | null;
  navegador: string | null;
}

const achar = (ua: string, lista: [RegExp, string][]) =>
  lista.find(([r]) => r.test(ua))?.[1] ?? null;

export function aparelhoDe(userAgent: string | null): Aparelho {
  const ua = userAgent ?? "";
  const sistema = achar(ua, [
    [/iPhone|iPad|iPod/, "iOS"],
    [/Android/i, "Android"],
    [/Windows NT/, "Windows"],
    [/CrOS/, "ChromeOS"],
    [/Macintosh/, "macOS"],
    [/Linux|X11/, "Linux"],
  ]);
  // A ordem importa: todo navegador do Android também diz "Chrome" e "Safari".
  const navegador = achar(ua, [
    [/Instagram/, "Instagram"],
    [/FBAN|FBAV|FB_IAB/, "Facebook"],
    [/TikTok|musical_ly|BytedanceWebview/i, "TikTok"],
    [/com\.google\.android\.youtube|YouTube/i, "YouTube"],
    [/Telegram/i, "Telegram"],
    [/EdgA?\/|EdgiOS/, "Edge"],
    [/OPR\/|OPiOS|Opera/, "Opera"],
    [/SamsungBrowser/, "Samsung Internet"],
    [/FxiOS|Firefox\//, "Firefox"],
    [/CriOS|Chrome\//, "Chrome"],
    [/Safari\//, "Safari"],
  ]);
  const dispositivo = /iPad|Tablet|Android(?!.*Mobile)/i.test(ua)
    ? "tablet"
    : /iPhone|iPod|Android|Mobile/i.test(ua)
      ? "celular"
      : /Windows NT|Macintosh|X11|CrOS|Linux/.test(ua)
        ? "computador"
        : null;
  return { dispositivo, sistema, navegador };
}

const CAMPOS_UTM = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_content",
  "utm_term",
  "utm_id",
] as const;
const IDS_DE_ANUNCIO = ["gclid", "gbraid", "wbraid", "fbclid"] as const;

/** Só os nomes conhecidos, aparados. Macro de anúncio que não foi trocada (`{campaign}`) é lixo. */
export function parametrosDoClique(search: URLSearchParams) {
  const ler = (nome: string, teto: number) => {
    // O Super Links junta a UTM dele com a de quem divulgou: vale a última, que é a da divulgação.
    const valor = search.getAll(nome).at(-1)?.trim().slice(0, teto);
    return valor && !/[{}<>\u0000-\u001f]/.test(valor) ? valor : null;
  };
  return {
    utm: Object.fromEntries(CAMPOS_UTM.map((c) => [c, ler(c, 200)])) as Record<
      (typeof CAMPOS_UTM)[number],
      string | null
    >,
    ids: Object.fromEntries(
      IDS_DE_ANUNCIO.flatMap((c) => {
        const valor = ler(c, 500);
        return valor ? [[c, valor]] : [];
      }),
    ) as Record<string, string>,
  };
}

/** De onde a pessoa vinha: endereço sem a busca, que pode levar dado pessoal. */
export function referenciaDe(headers: Headers, proprio: string | null): string | null {
  try {
    const url = new URL(headers.get("referer") ?? "");
    if (!/^(https?|android-app):$/.test(url.protocol) || url.host === proprio) return null;
    const caminho = url.pathname === "/" ? "" : url.pathname;
    return `${url.host}${caminho}`.slice(0, 300) || null;
  } catch {
    return null;
  }
}

const SITES: [RegExp, string][] = [
  [/(^|\.)(youtube\.com|youtu\.be)$|com\.google\.android\.youtube/, "youtube"],
  [/(^|\.)instagram\.com$|com\.instagram/, "instagram"],
  [/(^|\.)(facebook\.com|fb\.me|fb\.com)$|com\.facebook/, "facebook"],
  [/(^|\.)tiktok\.com$/, "tiktok"],
  [/(^|\.)(t\.me|telegram\.org)$|org\.telegram/, "telegram"],
  [/(^|\.)linkedin\.com$/, "linkedin"],
  [/(^|\.)(twitter\.com|x\.com|t\.co)$/, "x"],
  [/^mail\.|(^|\.)(outlook\.live\.com|outlook\.office\.com)$|com\.google\.android\.gm/, "email"],
  [/(^|\.)google\.[a-z.]+$|googlequicksearchbox/, "google"],
  [/(^|\.)bing\.com$/, "bing"],
];

export interface OrigemDoAcesso {
  origem: string | null;
  prova: "utm" | "anuncio" | "referencia" | null;
}

/** UTM primeiro, depois o código de anúncio, depois o site de onde veio. Nada disso: desconhecida. */
export function origemDe(
  utmSource: string | null,
  ids: Record<string, string>,
  referencia: string | null,
): OrigemDoAcesso {
  if (utmSource) return { origem: utmSource.toLowerCase(), prova: "utm" };
  if (ids.gclid || ids.gbraid || ids.wbraid) return { origem: "google ads", prova: "anuncio" };
  // O `fbclid` também entra em post comum: prova a Meta, não prova anúncio pago.
  if (ids.fbclid) return { origem: "meta", prova: "anuncio" };
  if (!referencia) return { origem: null, prova: null };
  const host = referencia.split("/")[0]!.toLowerCase();
  const site = SITES.find(([r]) => r.test(host))?.[1];
  return { origem: site ?? host.replace(/^www\./, ""), prova: "referencia" };
}

/** País e cidade só quando o proxy da frente informa. O CRM não consulta terceiros com o IP de ninguém. */
export function localDe(headers: Headers) {
  const ler = (...nomes: string[]) => {
    for (const nome of nomes) {
      try {
        const valor = decodeURIComponent(headers.get(nome) ?? "").trim();
        if (valor && valor !== "XX" && valor.length <= 80) return valor;
      } catch {
        // cabeçalho corrompido: sem local
      }
    }
    return null;
  };
  return {
    pais: ler("cf-ipcountry", "x-vercel-ip-country"),
    estado: ler("cf-region", "x-vercel-ip-country-region"),
    cidade: ler("cf-ipcity", "x-vercel-ip-city"),
  };
}

/**
 * Para estimar pessoas diferentes sem guardar o IP: resumo com a chave do
 * servidor, a empresa e o mês. Trocando o mês, a mesma pessoa vira outro código:
 * dá para contar, não dá para acompanhar ninguém.
 */
export function visitanteDe(
  segredo: string,
  orgId: string,
  ip: string | null,
  userAgent: string | null,
  agora = new Date(),
): string | null {
  if (!ip) return null;
  return createHmac("sha256", segredo)
    .update(`${orgId}|${agora.toISOString().slice(0, 7)}|${ip}|${userAgent ?? ""}`)
    .digest("hex")
    .slice(0, 24);
}
