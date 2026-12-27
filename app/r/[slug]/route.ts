// GET /r/<slug> — link curto com rodízio de números (fork NODZ, migrations 9019 a 9029).
// Mesma régua da rota /api/v1/rastreio/[id]: todo caminho ruim é página neutra,
// nunca erro cru, e a organização vem da linha gravada, não da URL.
import { type NextRequest, NextResponse } from "next/server";
import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { comIdDaRequisicao } from "@/lib/api/wrappers";
import { logger } from "@/lib/logger";
import { clientIp, paginaDeSaida } from "@/lib/plataformas-de-anuncio/pagina-de-captura";
import { paginaDeContingencia } from "@/lib/plataformas-de-anuncio/rastreio/contingencia";
import {
  tipoPeloNavegador,
  type TipoDeAcesso,
} from "@/lib/plataformas-de-anuncio/rastreio/leitura-do-acesso";
import {
  destinoDoRodizio,
  SLUG_DO_RODIZIO,
  type DestinoDoAcesso,
} from "@/lib/plataformas-de-anuncio/rastreio/rodizio";
import { comTeto } from "@/lib/plataformas-de-anuncio/rastreio/vagas";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

/**
 * Pico de cliques espera aqui, na memória, e não em conexões abertas com o banco: sem
 * este teto, 1.000 cliques no mesmo instante derrubavam 1 em cada 4 (medido em 27/12/2026).
 */
const comVaga = comTeto(40);

/**
 * Verificador de links com cara de navegador abre a lista toda em segundos (72
 * cliques em 58 s em 27/12/2026). Gente não abre mais de 6 links diferentes por
 * minuto: daí em diante o acesso segue para o destino, mas não conta.
 */
async function ehVarredura(ip: string | null, slug: string, userAgent: string | null) {
  if (!ip) return false;
  const primeiraVez = (await checkRateLimit(`rodizio-visto:${slug}:${ip}`, 1, 60)).allowed;
  if (!primeiraVez || (await checkRateLimit(`rodizio-varredura:${ip}`, 6, 60)).allowed)
    return false;
  logger.warn("[rastreio.rodizio] varredura de links: acesso não contado", { slug, userAgent });
  return true;
}

/** Um cookie por grupo, só nesta rota, com o telefone do vendedor. Nada do cliente. */
const nomeDaLembranca = (grupo: string) => `atendente_${grupo.slice(0, 8)}`;

export async function GET(req: NextRequest, ctx: { params: Promise<{ slug: string }> }) {
  const slug = (await ctx.params).slug.toLowerCase();
  if (!SLUG_DO_RODIZIO.test(slug)) return comIdDaRequisicao(paginaDeSaida(null), req);
  // Dois tetos por IP: acima de 30/min a pessoa ainda chega ao WhatsApp, só não
  // conta clique nem gasta a vez de um número (rede de celular divide o IP entre
  // muita gente); acima de 300/min é abuso e a rota recusa sem ir ao banco.
  const ip = clientIp(req);
  if (ip && !(await checkRateLimit(`rodizio:${slug}:${ip}`, 300, 60)).allowed)
    return comIdDaRequisicao(
      new NextResponse(null, {
        status: 429,
        headers: { "Retry-After": "60", "Cache-Control": "no-store" },
      }),
      req,
    );
  // `?teste=1` é o botão Testar do painel: abre o destino sem contar clique nem
  // gastar a vez de um número.
  const { searchParams, host } = new URL(req.url);
  const navegador = tipoPeloNavegador(req.headers, req.method);
  let tipo: TipoDeAcesso = navegador;
  if (searchParams.get("teste") === "1") tipo = "teste";
  else if (navegador === "humano") {
    if (ip && !(await checkRateLimit(`rodizio-clique:${slug}:${ip}`, 30, 60)).allowed)
      tipo = "excesso";
    else if (await ehVarredura(ip, slug, req.headers.get("user-agent"))) tipo = "varredura";
  }
  let destino: DestinoDoAcesso;
  try {
    destino = await comVaga(() =>
      destinoDoRodizio(createAdminClient(), slug, {
        tipo,
        search: searchParams,
        headers: req.headers,
        ip,
        host: req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? host,
        lembrado: (grupo) => req.cookies.get(nomeDaLembranca(grupo))?.value ?? null,
      }),
    );
  } catch (e) {
    // Banco fora do ar não é link morto: a página tenta de novo sozinha em 3 s.
    logger.error("[rastreio.rodizio] link não resolvido: banco indisponível", {
      slug,
      detalhe: e instanceof Error ? e.message : String(e),
    });
    return comIdDaRequisicao(
      new NextResponse(
        `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Abrindo</title></head><body style="font-family:system-ui,sans-serif;padding:2rem;text-align:center"><p>Abrindo, só um instante…</p></body></html>`,
        {
          status: 503,
          headers: {
            "content-type": "text/html; charset=utf-8",
            "Cache-Control": "no-store",
            "Retry-After": "3",
            Refresh: "3",
          },
        },
      ),
      req,
    );
  }
  if (destino.tipo === "contingencia")
    return comIdDaRequisicao(paginaDeContingencia(destino.contingencia), req);
  const response = comIdDaRequisicao(
    paginaDeSaida(destino.tipo === "abrir" ? destino.url : null),
    req,
  );
  if (destino.tipo === "abrir" && destino.lembrar) {
    const { grupo, telefone, dias } = destino.lembrar;
    response.cookies.set(nomeDaLembranca(grupo), telefone, {
      path: "/r",
      maxAge: dias * 86_400,
      httpOnly: true,
      secure: true,
      sameSite: "lax",
    });
  }
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}
