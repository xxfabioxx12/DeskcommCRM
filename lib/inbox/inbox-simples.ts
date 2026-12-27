/**
 * O INBOX SIMPLES: uma lista só, com dois seletores (de quem, e situação).
 *
 * Opt-in por organização (`settings.inbox_simples`). Desligado, nada daqui roda
 * e o Inbox é o oficial. Ver `docs/fork/inbox-simples.md`.
 */
import { format, formatDistanceStrict, isSameDay, isValid, subDays, type Locale } from "date-fns";

import type { ConversationsFilters } from "@/hooks/inbox/useConversationsRealtime";
import { comandosDaFila, STATUS_ENCERRADOS } from "@/lib/inbox/comando-da-conversa";

/** Ausência, `false` e valor inválido mantêm o Inbox oficial. */
export function inboxSimplesLigado(settings: unknown): boolean {
  return (
    typeof settings === "object" &&
    settings !== null &&
    !Array.isArray(settings) &&
    (settings as Record<string, unknown>).inbox_simples === true
  );
}

export const SITUACOES_SIMPLES = [
  "ambos",
  "nao_respondidos",
  "atrasados",
  "respondidos",
  "fechados",
] as const;
export type SituacaoSimples = (typeof SITUACOES_SIMPLES)[number];

interface MomentosDaConversa {
  awaiting_since?: string | null;
  last_inbound_at?: string | null;
  last_outbound_at?: string | null;
  last_message_preview?: string | null;
}

/**
 * A resposta de AUSÊNCIA do WhatsApp Business: sai do celular sozinha, segundos
 * depois da mensagem do cliente, e chega ao CRM igual a uma digitada por gente.
 * O WhatsApp não a marca, então o que a identifica é o texto. As duas frases são
 * da mensagem configurada no celular; mudou lá e perdeu as duas, muda aqui.
 */
export function ehRespostaDeAusencia(texto: string | null | undefined): boolean {
  const t = (texto ?? "").replace(/\s+/g, " ").trim().toLowerCase();
  return (
    t.startsWith("olá! 👋 no momento não estou disponível") ||
    t.includes("esta é uma mensagem automática")
  );
}

/**
 * Desde quando o cliente está SEM RESPOSTA, ou `null` se ninguém deve resposta.
 *
 * `awaiting_since` sozinho não serve: ele guarda `last_inbound_at` também na
 * conversa já respondida. O que decide é ele ser posterior à última saída.
 */
export function semRespostaDesde(c: MomentosDaConversa): string | null {
  const desde = c.awaiting_since ?? c.last_inbound_at ?? null;
  const saiuPorUltimo =
    !!c.last_outbound_at &&
    (!c.last_inbound_at ||
      new Date(c.last_outbound_at).getTime() >= new Date(c.last_inbound_at).getTime());
  // A ausência não atende ninguém. Sem entrada gravada (chamada, mensagem que o
  // WhatsApp não entregou), ela mesma prova que alguém procurou, e quando.
  if (saiuPorUltimo && ehRespostaDeAusencia(c.last_message_preview)) {
    return desde ?? c.last_outbound_at ?? null;
  }
  if (!desde) return null;
  if (!c.last_outbound_at) return desde;
  return new Date(desde).getTime() > new Date(c.last_outbound_at).getTime() ? desde : null;
}

/** A conversa casa com o filtro de resposta? A MESMA régua na rota e no tempo real. */
export function casaComResposta(
  c: MomentosDaConversa,
  f: Pick<ConversationsFilters, "resposta" | "esperando_antes_de">,
): boolean {
  if (!f.resposta || f.resposta === "todas") return true;
  const desde = semRespostaDesde(c);
  if (f.resposta === "respondida") return desde === null;
  if (desde === null) return false;
  return (
    !f.esperando_antes_de || new Date(desde).getTime() < new Date(f.esperando_antes_de).getTime()
  );
}

/** Os dois seletores viram o filtro que a rota entende. */
export function filtroDoInboxSimples(
  quem: "all" | "mine" | "unassigned" | "ai",
  situacao: SituacaoSimples,
  inicioDoDia: string,
  automaticoDaOrg?: boolean,
): Partial<ConversationsFilters> {
  const fechados = situacao === "fechados";
  const dono: Partial<ConversationsFilters> =
    quem === "mine"
      ? { assigned_to: "me" }
      : quem === "ai"
        ? { comando: ["automatico"] }
        : quem === "unassigned"
          ? // Fechada não tem "quem manda": ali só resta perguntar pelo dono.
            fechados
            ? { assigned_to: "unassigned" }
            : { comando: comandosDaFila(automaticoDaOrg) }
          : {};
  if (fechados) return { ...dono, status: "closed", resposta: "todas" };
  return {
    ...dono,
    exclude_finished: true,
    resposta:
      situacao === "ambos" ? "todas" : situacao === "respondidos" ? "respondida" : "pendente",
    ...(situacao === "atrasados" ? { esperando_antes_de: inicioDoDia } : {}),
  };
}

export type SecaoDaLista = "Hoje" | "Ontem" | "Dias anteriores";

export function secaoDaLista(iso: string | null | undefined, agora: Date): SecaoDaLista {
  const quando = iso ? new Date(iso) : null;
  if (!quando || !isValid(quando)) return "Dias anteriores";
  if (isSameDay(quando, agora)) return "Hoje";
  if (isSameDay(quando, subDays(agora, 1))) return "Ontem";
  return "Dias anteriores";
}

/**
 * O que a linha diz sobre a resposta. `pendente` recebe a bolinha.
 *
 * Quem respondeu (pessoa ou IA) não está gravado na conversa, então o texto diz
 * só que houve resposta e quando.
 */
export function situacaoDaLinha(
  c: MomentosDaConversa & { status: string; service_closed_at?: string | null },
): { tipo: "pendente" | "respondida" | "enviada" | "fechada"; quando: string | null } | null {
  if (STATUS_ENCERRADOS.has(c.status)) {
    return { tipo: "fechada", quando: c.service_closed_at ?? null };
  }
  const desde = semRespostaDesde(c);
  if (desde) return { tipo: "pendente", quando: desde };
  if (!c.last_outbound_at) return null;
  // Conversa que NÓS abrimos e o cliente ainda não escreveu: não houve pergunta.
  return { tipo: c.last_inbound_at ? "respondida" : "enviada", quando: c.last_outbound_at };
}

/** "21 min", "5 horas" ou "40 dias" (nunca meses: quem atende conta em dias). */
export function tempoDeEspera(desde: string, agora: Date, locale?: Locale): string {
  const inicio = new Date(desde);
  const minutos = Math.floor((agora.getTime() - inicio.getTime()) / 60_000);
  if (minutos < 60) return `${Math.max(1, minutos)} min`;
  return formatDistanceStrict(inicio, agora, {
    locale,
    roundingMethod: "floor",
    unit: minutos < 24 * 60 ? "hour" : "day",
  });
}

/** "às 12:40", "ontem" ou "em 21/12". */
export function quandoFoi(iso: string, agora: Date, t: (texto: string) => string): string {
  const quando = new Date(iso);
  if (isSameDay(quando, agora)) return `${t("às")} ${format(quando, "HH:mm")}`;
  if (isSameDay(quando, subDays(agora, 1))) return t("ontem");
  return `${t("em")} ${format(quando, "dd/MM")}`;
}
