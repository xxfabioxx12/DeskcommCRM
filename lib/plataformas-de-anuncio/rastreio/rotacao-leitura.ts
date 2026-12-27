/** As leituras do painel "Links e Rotatividade" (fork NODZ, migration 9029). Toda
 * leitura recebe a organização de quem está na sessão, nunca da requisição. */
import type { SupabaseClient } from "@supabase/supabase-js";

import { nomesDosAtendentesCom } from "@/lib/users/nome-do-atendente";
import { decodeAuditCursor, encodeAuditCursor } from "@/lib/schemas/audit";
import {
  intervaloAnterior,
  intervaloDoPeriodo,
  marcasDoTempo,
  porHora,
  type Intervalo,
  type PedidoDePeriodo,
} from "./periodo";
import type { AcessoAoVivo, EstadoDaRotacao, Filtros, RespostaDoTrafego, Trafego } from "./rotacao";

export async function estadoDaRotacao(
  admin: SupabaseClient,
  org: string,
): Promise<EstadoDaRotacao> {
  const { data, error } = await admin.rpc("fn_rodizio_estado", { p_org: org });
  if (error || !data) throw new Error(`rodizio_estado: ${error?.message ?? "vazio"}`);
  return data as EstadoDaRotacao;
}

export async function trafegoDoPeriodo(
  admin: SupabaseClient,
  org: string,
  pedido: PedidoDePeriodo,
  filtros: Filtros,
  /** Conta também o que veio antes da última zeragem. */
  tudo: boolean,
  agora = new Date(),
): Promise<RespostaDoTrafego> {
  const intervalo = intervaloDoPeriodo(pedido, agora);
  const antes = intervaloAnterior(intervalo, agora);
  const ler = async (i: Intervalo, f: Filtros) => {
    const { data, error } = await admin.rpc("fn_rodizio_trafego", {
      p_org: org,
      p_inicio: i.inicio,
      p_fim: i.fim,
      p_filtros: f,
      p_por_hora: porHora(i),
      p_tudo: tudo,
    });
    if (error || !data) throw new Error(`rodizio_trafego: ${error?.message ?? "vazio"}`);
    return data as Trafego;
  };
  const filtrado = Object.keys(filtros).length > 0;
  const [atual, anterior, geral] = await Promise.all([
    ler(intervalo, filtros),
    antes ? ler(antes, filtros) : null,
    filtrado ? ler(intervalo, {}) : null,
  ]);
  const chaves = (eixo: keyof Trafego["cortes"]) =>
    ((geral ?? atual).cortes[eixo] ?? []).map((f) => f.chave);
  return {
    atual,
    anterior,
    marcas: marcasDoTempo(intervalo, chaves("tempo"), agora),
    opcoes: {
      origem: chaves("origem"),
      campanha: chaves("campanha"),
      conteudo: chaves("conteudo"),
      produto: chaves("produto"),
      link: chaves("link"),
      telefone: chaves("telefone"),
      setor: chaves("setor"),
    },
  };
}

const COLUNAS =
  "id,link_id,grupo_id,telefone,tipo,resultado,retorno,origem,origem_prova,utm_source,utm_medium,utm_campaign,utm_content,utm_term,utm_id,ids,referencia,dispositivo,sistema,navegador,pais,estado,cidade,conversation_id,conversa_em,conversa_prova,criado_em";

export const VISTAS_AO_VIVO = ["gente", "falhas", "automaticos", "testes", "todos"] as const;
export type VistaAoVivo = (typeof VISTAS_AO_VIVO)[number];
const TIPOS: Record<VistaAoVivo, string[] | null> = {
  gente: ["humano"],
  falhas: ["humano"],
  automaticos: ["robo", "previa", "varredura", "excesso"],
  testes: ["teste"],
  todos: null,
};

/** Uma página de acessos, do mais novo para o mais velho. LANÇA com cursor torto. */
export async function acessosAoVivo(
  admin: SupabaseClient,
  org: string,
  pedido: {
    vista: VistaAoVivo;
    limite: number;
    cursor?: string | null;
    intervalo?: Intervalo;
  },
): Promise<{ acessos: AcessoAoVivo[]; cursor: string | null }> {
  let q = admin
    .from("ad_rodizio_acessos")
    .select(COLUNAS)
    .eq("organization_id", org)
    .order("criado_em", { ascending: false })
    .order("id", { ascending: false })
    .limit(pedido.limite + 1);
  const tipos = TIPOS[pedido.vista];
  if (tipos) q = q.in("tipo", tipos);
  if (pedido.vista === "falhas") q = q.neq("resultado", "redirecionado");
  if (pedido.intervalo?.inicio) q = q.gte("criado_em", pedido.intervalo.inicio);
  if (pedido.intervalo?.fim) q = q.lt("criado_em", pedido.intervalo.fim);
  if (pedido.cursor) {
    const c = decodeAuditCursor(pedido.cursor);
    if (!c || Number.isNaN(Date.parse(c.created_at)) || !/^[0-9a-f-]{36}$/.test(c.id))
      throw new Error("cursor_invalido");
    q = q.or(`criado_em.lt.${c.created_at},and(criado_em.eq.${c.created_at},id.lt.${c.id})`);
  }
  const { data, error } = await q;
  if (error) throw new Error(`rodizio_acessos: ${error.message}`);
  const linhas = (data ?? []) as AcessoAoVivo[];
  const pagina = linhas.slice(0, pedido.limite);
  const ultima = pagina.at(-1);
  return {
    acessos: pagina,
    cursor:
      linhas.length > pedido.limite && ultima
        ? encodeAuditCursor({ created_at: ultima.criado_em, id: ultima.id })
        : null,
  };
}

export interface Zeragem {
  id: string;
  escopo: "todos" | "grupo" | "link" | "numero";
  alvo_nome: string | null;
  desde: string;
  cliques_antes: number;
  criado_em: string;
  desfeita_em: string | null;
  quem: string | null;
}
export interface MudancaRegistrada {
  id: string;
  action: string;
  created_at: string;
  metadata: Record<string, unknown>;
  quem: string | null;
}

/** O que as ações do painel registram em `api_audit_log`. */
const RECURSOS = [
  "ad_rodizio_grupos",
  "ad_rodizio_numeros",
  "ad_tracking_links",
  "ad_rodizio_zeragens",
];

export async function historicoDaRotacao(
  admin: SupabaseClient,
  org: string,
): Promise<{ zeragens: Zeragem[]; mudancas: MudancaRegistrada[] }> {
  const [z, m] = await Promise.all([
    admin
      .from("ad_rodizio_zeragens")
      .select("id,escopo,alvo_nome,desde,cliques_antes,criado_em,desfeita_em,criado_por")
      .eq("organization_id", org)
      .order("criado_em", { ascending: false })
      .limit(100),
    admin
      .from("api_audit_log")
      .select("id,action,created_at,metadata,actor_user_id")
      .eq("organization_id", org)
      .in("resource_type", RECURSOS)
      .order("created_at", { ascending: false })
      .limit(100),
  ]);
  if (z.error || m.error) throw new Error(`rodizio_historico: ${(z.error ?? m.error)!.message}`);
  type LinhaZ = Zeragem & { criado_por: string | null };
  type LinhaM = MudancaRegistrada & { actor_user_id: string | null };
  const zs = (z.data ?? []) as unknown as LinhaZ[];
  const ms = (m.data ?? []) as unknown as LinhaM[];
  const ids = [...new Set([...zs.map((x) => x.criado_por), ...ms.map((x) => x.actor_user_id)])];
  const nomes = await nomesDosAtendentesCom(admin, org, ids);
  return {
    zeragens: zs.map(({ criado_por, ...x }) => ({
      ...x,
      quem: nomes.get(criado_por ?? "") ?? null,
    })),
    mudancas: ms.map(({ actor_user_id, ...x }) => ({
      ...x,
      metadata: x.metadata ?? {},
      quem: nomes.get(actor_user_id ?? "") ?? null,
    })),
  };
}
