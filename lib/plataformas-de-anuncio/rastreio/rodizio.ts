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
 * Com `grupo_id` (migration 9029), a fila é a do grupo: links diferentes do mesmo
 * grupo andam juntos, número novo entra sozinho e, sem ninguém disponível, a
 * pessoa vê a página de contingência em vez de um número caído.
 *
 * Com `destino_url`, o link não reveza: leva a um endereço fixo (canal do
 * WhatsApp, página de compra) e só conta o clique.
 */
import { randomUUID } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { channelBrand } from "@/lib/channels/presentation";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import type { Contingencia } from "./contingencia";
import { mensagemDoRodizio, type LinkRastreavel } from "./contrato";
import {
  aparelhoDe,
  localDe,
  origemDe,
  parametrosDoClique,
  referenciaDe,
  visitanteDe,
  type TipoDeAcesso,
} from "./leitura-do-acesso";
import { destinoDoLink } from "./links";
import type { Intervalo } from "./periodo";
import { whatsAppUrl } from "../pagina-de-captura";

export const SLUG_DO_RODIZIO = /^[a-z0-9][a-z0-9-]{1,59}$/;

export const rodizioSchema = z
  .object({
    id: z.uuid().optional(),
    name: z.string().trim().min(1).max(100),
    slug: z.string().trim().toLowerCase().regex(SLUG_DO_RODIZIO),
    setor: z.string().trim().max(40).nullable(),
    /** Só para somar cliques por produto no painel (migration 9026). */
    produto: z.string().trim().max(60).nullable().default(null),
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
    /** Preenchido = a fila é a do grupo de rotação (migration 9029), e não a do link. */
    grupo_id: z.uuid().nullable().default(null),
  })
  .refine(
    (v) => v.destino_url !== null || v.grupo_id !== null || v.numeros.length + v.avulsos.length > 0,
  );
export type RodizioInput = z.infer<typeof rodizioSchema>;

export interface LinkComRodizio extends LinkRastreavel {
  slug: string;
  setor: string | null;
  produto: string | null;
  numeros: string[];
  avulsos: string[];
  pular_caidos: boolean;
  lote: number;
  destino_url: string | null;
  /** Com grupo, `numeros` e `avulsos` são os do grupo, na ordem dele (migration 9029). */
  grupo_id: string | null;
}

export interface MetricasRodizio {
  link_id: string;
  cliques: number;
  conversas: number;
  negocios: number;
  vendas: number;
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

export type DestinoDoAcesso =
  | { tipo: "abrir"; url: string }
  | { tipo: "contingencia"; contingencia: Contingencia }
  /** Link inexistente ou desligado. */
  | { tipo: "nada" };

/** O que a rota já sabe do acesso, antes de ir ao banco. */
export interface AcessoRecebido {
  tipo: TipoDeAcesso;
  search: URLSearchParams;
  headers: Headers;
  ip: string | null;
  /** Host deste CRM: vir dele mesmo não é origem. */
  host: string | null;
}

/** O destino de quem abriu `/r/<slug>`. Só gente anda na fila e vira clique; robô,
 * prévia, teste e excesso recebem o destino e ficam registrados à parte. LANÇA
 * quando o banco não responde: é diferente de link inexistente, e quem chama
 * precisa saber. */
export async function destinoDoRodizio(
  admin: SupabaseClient,
  slug: string,
  acesso: AcessoRecebido,
): Promise<DestinoDoAcesso> {
  const achado = await lerComNovaTentativa(() =>
    admin
      .from("ad_tracking_link_rodizio")
      .select(
        "link_id,destino_url,grupo_id,grupo:ad_rodizio_grupos(contingencia_titulo,contingencia_mensagem,contingencia_rotulo,contingencia_url)",
      )
      .eq("slug", slug)
      .maybeSingle(),
  );
  if (!achado) return { tipo: "nada" };

  const rodizio = achado as unknown as {
    link_id: string;
    destino_url: string | null;
    grupo_id: string | null;
    grupo: Record<`contingencia_${keyof Contingencia}`, string | null> | null;
  };
  const link = await lerComNovaTentativa(() =>
    admin
      .from("ad_tracking_links")
      .select(COLUNAS_DO_LINK)
      .eq("id", rodizio.link_id)
      .eq("enabled", true)
      .maybeSingle(),
  );
  if (!link) return { tipo: "nada" };

  const base = link as LinkRastreavel;
  const gente = acesso.tipo === "humano";
  // Um id só para o clique que dá a origem do contato e para o registro do acesso.
  const id = randomUUID();
  const registrar = (resultado: "redirecionado" | "contingencia", telefone: string | null) =>
    registrarAcesso(admin, acesso, {
      id,
      organization_id: base.organization_id,
      link_id: base.id,
      grupo_id: rodizio.destino_url ? null : rodizio.grupo_id,
      telefone,
      resultado,
    });

  if (rodizio.destino_url) {
    // `destinoDoLink` grava o clique; o endereço de WhatsApp que ele devolve não interessa aqui.
    await Promise.all([
      gente ? destinoDoLink(admin, base, acesso.search, acesso.headers, { id }) : null,
      registrar("redirecionado", null),
    ]);
    return { tipo: "abrir", url: rodizio.destino_url };
  }

  const { data: fila, error: erroFila } = await admin.rpc("fn_rodizio_proximo_numero", {
    p_link_id: base.id,
    p_avancar: gente,
  });
  if (erroFila) {
    logger.error("[rastreio.rodizio] fila indisponível", {
      linkId: base.id,
      detalhe: erroFila.message,
    });
    // Com grupo, o número reserva pode ser justamente o caído: a página tenta de novo sozinha.
    if (rodizio.grupo_id) throw new Error(erroFila.message);
  }
  const telefone = (fila as { telefone: string }[] | null)?.[0]?.telefone;
  if (!telefone && rodizio.grupo_id) {
    await registrar("contingencia", null);
    return {
      tipo: "contingencia",
      contingencia: {
        titulo: rodizio.grupo?.contingencia_titulo ?? null,
        mensagem: rodizio.grupo?.contingencia_mensagem ?? null,
        rotulo: rodizio.grupo?.contingencia_rotulo ?? null,
        url: rodizio.grupo?.contingencia_url ?? null,
      },
    };
  }
  const digitos = (telefone ?? base.whatsapp_e164).replace(/\D/g, "");

  // `destinoDoLink` grava o clique; o endereço que ele devolve leva o `[ref:]`, e não é usado.
  await Promise.all([
    gente
      ? destinoDoLink(
          admin,
          { ...base, whatsapp_e164: `+${digitos}` },
          acesso.search,
          acesso.headers,
          // Qual número recebeu o clique, para o painel somar por número (migration 9026).
          { id, rodizio_telefone: digitos },
        )
      : null,
    registrar("redirecionado", digitos),
  ]);
  return {
    tipo: "abrir",
    url: whatsAppUrl(`+${digitos}`, mensagemDoRodizio(base.message_template)),
  };
}

/** Falha aqui perde a estatística, nunca o cliente. */
async function registrarAcesso(
  admin: SupabaseClient,
  acesso: AcessoRecebido,
  campos: Record<string, unknown> & { organization_id: string; link_id: string },
): Promise<void> {
  const ua = acesso.headers.get("user-agent");
  const { utm, ids } = parametrosDoClique(acesso.search);
  const referencia = referenciaDe(acesso.headers, acesso.host);
  const { origem, prova } = origemDe(utm.utm_source, ids, referencia);
  const { error } = await admin.from("ad_rodizio_acessos").insert({
    ...campos,
    tipo: acesso.tipo,
    ...utm,
    ids,
    origem,
    origem_prova: prova,
    referencia,
    ...aparelhoDe(ua),
    ...localDe(acesso.headers),
    visitante: visitanteDe(env.INTERNAL_SECRET, campos.organization_id, acesso.ip, ua),
  });
  if (error)
    logger.error("[rastreio.rodizio] acesso não registrado", {
      linkId: campos.link_id,
      detalhe: error.message,
    });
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
  type Fila = Pick<
    LinkComRodizio,
    | "slug"
    | "setor"
    | "produto"
    | "numeros"
    | "avulsos"
    | "pular_caidos"
    | "lote"
    | "destino_url"
    | "grupo_id"
  > & { link_id: string };
  const [{ data: filas, error }, { data: membros, error: erroMembros }] = await Promise.all([
    admin
      .from("ad_tracking_link_rodizio")
      .select("link_id,slug,setor,produto,numeros,avulsos,pular_caidos,lote,destino_url,grupo_id")
      .eq("organization_id", org),
    admin
      .from("ad_rodizio_membros")
      .select("grupo_id,numero_id,avulso")
      .eq("organization_id", org)
      .eq("removido", false)
      .order("ordem", { ascending: true }),
  ]);
  if (error || erroMembros) throw new Error("Não foi possível ler os links.");
  const linhas = (filas ?? []) as Fila[];
  if (linhas.length === 0) return [];
  const doGrupo = (membros ?? []) as {
    grupo_id: string;
    numero_id: string | null;
    avulso: string | null;
  }[];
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
    const { link_id: _, ...fila } = r;
    if (!fila.grupo_id || fila.destino_url) return [{ ...l, ...fila }];
    const meus = doGrupo.filter((m) => m.grupo_id === fila.grupo_id);
    return [
      {
        ...l,
        ...fila,
        numeros: meus.flatMap((m) => (m.numero_id ? [m.numero_id] : [])),
        avulsos: meus.flatMap((m) => (m.avulso ? [m.avulso] : [])),
      },
    ];
  });
}

export async function metricasDoRodizio(
  admin: SupabaseClient,
  org: string,
  { inicio, fim }: Intervalo,
): Promise<MetricasRodizio[]> {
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
