/**
 * LINKS COM RODÍZIO (fork NODZ, migration 9019).
 *
 * Um link curto `/r/<slug>` que reveza entre vários números de WhatsApp. Por
 * baixo, cada um é um `ad_tracking_links` do núcleo: o clique é gravado do mesmo
 * jeito (via `destinoDoLink`) e o número do link no núcleo vira só a reserva
 * quando a fila não devolve nada.
 *
 * O cliente vê SÓ a mensagem do link, sem o `[ref:]` (pedido do dono, 26/12/2026).
 * A origem chega ao contato pelo horário do clique e pelo texto da mensagem
 * (`lib/leads/origem-por-horario.ts`), quando a empresa liga essa opção.
 *
 * A fila mora no banco (`fn_rodizio_proximo_numero`, com FOR UPDATE): cliques
 * simultâneos não pegam a mesma posição, e número caído ou arquivado sai da
 * fila na hora, sem cron.
 *
 * Com `destino_url`, o link não reveza: leva a um endereço fixo (canal do
 * WhatsApp, página de compra) e só conta o clique.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { channelBrand } from "@/lib/channels/presentation";
import { logger } from "@/lib/logger";
import { mensagemDoRodizio, type LinkRastreavel } from "./contrato";
import { destinoDoLink } from "./links";
import { whatsAppUrl } from "../pagina-de-captura";

export const SLUG_DO_RODIZIO = /^[a-z0-9][a-z0-9-]{1,59}$/;

export const rodizioSchema = z
  .object({
    id: z.uuid().optional(),
    name: z.string().trim().min(1).max(100),
    slug: z.string().trim().toLowerCase().regex(SLUG_DO_RODIZIO),
    setor: z.string().trim().max(40).nullable(),
    /** Preenchido = link de endereço fixo, sem rodízio. Só https: é para onde o cliente vai. */
    destino_url: z
      .url({ protocol: /^https$/ })
      .max(2000)
      // A mesma forma do CHECK do banco: `https:/x` passa no parser de URL e não aqui.
      .regex(/^https:\/\/\S+$/)
      .nullable(),
    numeros: z
      .array(z.uuid())
      .max(30)
      .refine((v) => new Set(v).size === v.length),
    /** Telefones fora do CRM, só dígitos com o código do país. */
    avulsos: z
      .array(z.string().regex(/^[1-9][0-9]{7,14}$/))
      .max(30)
      .refine((v) => new Set(v).size === v.length),
    pular_caidos: z.boolean(),
    lote: z.number().int().min(1).max(1000),
    message_template: z.string().trim().min(1).max(900),
    use_case: z.enum(["site", "anuncio", "organico"]),
    enabled: z.boolean(),
  })
  .refine((v) => v.destino_url !== null || v.numeros.length + v.avulsos.length > 0);
export type RodizioInput = z.infer<typeof rodizioSchema>;

export interface LinkComRodizio extends LinkRastreavel {
  slug: string;
  setor: string | null;
  numeros: string[];
  avulsos: string[];
  pular_caidos: boolean;
  lote: number;
  destino_url: string | null;
}

export interface MetricasRodizio {
  link_id: string;
  cliques: number;
  conversas: number;
  negocios: number;
  vendas: number;
}

/** Robôs que abrem o link só para montar a prévia (WhatsApp, Facebook, Telegram...).
 * Não contam clique nem andam na fila — senão cada link colado num grupo
 * gastaria a vez de um número. Telegram, Slack e Discord se anunciam como "...Bot"
 * na prévia; o nome sozinho é o navegador de dentro do aplicativo, que é gente. */
const ROBO =
  /bot\b|crawl|spider|preview|facebookexternalhit|meta-externalagent|whatsapp\/|curl\/|wget|python-requests|headless/i;
export function ehRobo(userAgent: string | null): boolean {
  return !userAgent || ROBO.test(userAgent);
}

const COLUNAS_DO_LINK =
  "id,organization_id,name,whatsapp_e164,message_template,use_case,utm,enabled";

/** Falha momentânea do banco não pode custar um cliente: tenta de novo antes de desistir. */
async function lerComNovaTentativa<T>(
  ler: () => PromiseLike<{ data: T | null; error: { message: string } | null }>,
): Promise<T | null> {
  for (let tentativa = 1; ; tentativa++) {
    const { data, error } = await ler();
    if (!error) return data;
    if (tentativa === 3) throw new Error(error.message);
    await new Promise((r) => setTimeout(r, 150 * tentativa));
  }
}

/** O destino de quem abriu `/r/<slug>`. `null` = link inexistente ou desligado.
 * `semContar` (robô de prévia, ou acima do limite) recebe o destino sem gravar
 * clique nem andar na fila. LANÇA quando o banco não responde: é diferente de
 * link inexistente, e quem chama precisa saber. */
export async function destinoDoRodizio(
  admin: SupabaseClient,
  slug: string,
  search: URLSearchParams,
  semContar: boolean,
  headers?: Headers,
): Promise<string | null> {
  const rodizio = await lerComNovaTentativa(() =>
    admin
      .from("ad_tracking_link_rodizio")
      .select("link_id,destino_url")
      .eq("slug", slug)
      .maybeSingle(),
  );
  if (!rodizio) return null;

  const { link_id: linkId, destino_url: destinoFixo } = rodizio as {
    link_id: string;
    destino_url: string | null;
  };
  const link = await lerComNovaTentativa(() =>
    admin
      .from("ad_tracking_links")
      .select(COLUNAS_DO_LINK)
      .eq("id", linkId)
      .eq("enabled", true)
      .maybeSingle(),
  );
  if (!link) return null;

  const base = link as LinkRastreavel;
  if (destinoFixo) {
    // `destinoDoLink` grava o clique; o endereço de WhatsApp que ele devolve não interessa aqui.
    if (!semContar) await destinoDoLink(admin, base, search, headers);
    return destinoFixo;
  }
  const { data: fila, error: erroFila } = await admin.rpc("fn_rodizio_proximo_numero", {
    p_link_id: base.id,
    p_avancar: !semContar,
  });
  if (erroFila) {
    logger.error("[rastreio.rodizio] fila indisponível; usando o número reserva", {
      linkId: base.id,
      detalhe: erroFila.message,
    });
  }
  const telefone = (fila as { telefone: string }[] | null)?.[0]?.telefone;
  const numero = telefone ? `+${telefone.replace(/\D/g, "")}` : base.whatsapp_e164;

  // `destinoDoLink` grava o clique; o endereço que ele devolve leva o `[ref:]`, e não é usado.
  if (!semContar) await destinoDoLink(admin, { ...base, whatsapp_e164: numero }, search, headers);
  return whatsAppUrl(numero, mensagemDoRodizio(base.message_template));
}

/** Período do painel em horário de São Paulo, como o Robson lê ("hoje" é o dia dele). */
export type Periodo = "tudo" | "hoje" | "ontem" | "7d" | "30d" | "mes";
export function intervaloDoPeriodo(
  periodo: Periodo,
  agora = new Date(),
): { inicio: string | null; fim: string | null } {
  if (periodo === "tudo") return { inicio: null, fim: null };
  const dia = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(agora);
  // Brasil sem horário de verão desde 2019: meia-noite de SP = 03:00 UTC.
  const meiaNoite = (d: string) => new Date(`${d}T03:00:00.000Z`);
  const hoje = meiaNoite(dia);
  const menosDias = (n: number) => new Date(hoje.getTime() - n * 86_400_000).toISOString();
  const amanha = new Date(hoje.getTime() + 86_400_000).toISOString();
  switch (periodo) {
    case "hoje":
      return { inicio: hoje.toISOString(), fim: amanha };
    case "ontem":
      return { inicio: menosDias(1), fim: hoje.toISOString() };
    case "7d":
      return { inicio: menosDias(6), fim: amanha };
    case "30d":
      return { inicio: menosDias(29), fim: amanha };
    case "mes":
      return { inicio: meiaNoite(`${dia.slice(0, 7)}-01`).toISOString(), fim: amanha };
  }
}

/**
 * Os números que podem entrar na fila: da organização, não arquivados e só
 * WhatsApp, porque o destino é sempre um wa.me. A tela e a gravação usam esta
 * mesma leitura. Lança quando o banco falha: lista vazia diria "não há número".
 */
export async function numerosDeWhatsapp(admin: SupabaseClient, orgId: string) {
  const { data, error } = await admin
    .from("channel_sessions")
    .select("id,display_name,phone_number,status,provider")
    .eq("organization_id", orgId)
    .is("archived_at", null)
    .order("created_at", { ascending: true });
  if (error) throw new Error(`rodizio_numeros: ${error.message}`);
  type Linha = {
    id: string;
    display_name: string | null;
    phone_number: string | null;
    status: string;
    provider: string;
  };
  return ((data ?? []) as Linha[])
    .filter((s) => channelBrand(s) === "whatsapp")
    .map(({ id, display_name, phone_number, status }) => ({
      id,
      display_name,
      phone_number,
      status,
    }));
}

export async function listarLinksComRodizio(
  admin: SupabaseClient,
  org: string,
): Promise<LinkComRodizio[]> {
  const { data: filas, error } = await admin
    .from("ad_tracking_link_rodizio")
    .select("link_id,slug,setor,numeros,avulsos,pular_caidos,lote,destino_url")
    .eq("organization_id", org);
  if (error) throw new Error("Não foi possível ler os links.");
  const linhas = (filas ?? []) as {
    link_id: string;
    slug: string;
    setor: string | null;
    numeros: string[];
    avulsos: string[];
    pular_caidos: boolean;
    lote: number;
    destino_url: string | null;
  }[];
  if (linhas.length === 0) return [];
  const { data: links, error: erroLinks } = await admin
    .from("ad_tracking_links")
    .select(COLUNAS_DO_LINK)
    .eq("organization_id", org)
    .in(
      "id",
      linhas.map((l) => l.link_id),
    )
    .order("created_at", { ascending: true });
  if (erroLinks) throw new Error("Não foi possível ler os links.");
  return ((links ?? []) as LinkRastreavel[]).flatMap((l) => {
    const r = linhas.find((x) => x.link_id === l.id);
    if (!r) return [];
    const { slug, setor, numeros, avulsos, pular_caidos, lote, destino_url } = r;
    return [{ ...l, slug, setor, numeros, avulsos, pular_caidos, lote, destino_url }];
  });
}

export async function metricasDoRodizio(
  admin: SupabaseClient,
  org: string,
  periodo: Periodo,
): Promise<MetricasRodizio[]> {
  const { inicio, fim } = intervaloDoPeriodo(periodo);
  const { data, error } = await admin.rpc("fn_metricas_links_rodizio", {
    p_org: org,
    p_inicio: inicio,
    p_fim: fim,
  });
  if (error) throw new Error("Não foi possível ler as métricas dos links.");
  return ((data ?? []) as MetricasRodizio[]).map((m) => ({
    link_id: m.link_id,
    cliques: Number(m.cliques),
    conversas: Number(m.conversas),
    negocios: Number(m.negocios),
    vendas: Number(m.vendas),
  }));
}
