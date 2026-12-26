/**
 * Uma RODADA de campanha: no máximo um envio por NÚMERO, e só se o ritmo
 * permitir.
 *
 * ═══ Por que um por número, e não um lote ═══
 *
 * O ritmo é o produto. Quem dispara 500 de uma vez queima o número, e número
 * queimado não volta em dias — volta em semanas de warm-up, com o cliente sem
 * canal. A rodada pergunta ao motor de pacing (o MESMO do agente, não um espelho)
 * se pode enviar AGORA, envia um, registra no `pacing_ledger`, e acabou. A
 * cadência real é a do cron × a do throttle, o que for mais lento.
 *
 * Um por NÚMERO e não um por instalação: duas conexões diferentes não disputam
 * ritmo entre si — o `pacing_ledger` é por `channel_session_id` —, e serializar
 * tudo faria a campanha de um cliente esperar a do outro.
 *
 * ═══ Por que o motor de pacing do AGENTE ═══
 *
 * `lib/automation/throttle.ts` espaça por um `Map` de módulo (não sobrevive a
 * restart nem a dois processos) e o cap diário dele lê `channel_session_warmup`,
 * tabela sem escritor — o ramo nunca dispara (medido; está escrito no cabeçalho
 * de lá). Campanha é exatamente o caso que estoura número: precisa do contador
 * real (`pacing_ledger`) e do mesmo lock por número que a cadeia de envio usa,
 * para campanha e agente não furarem o ritmo um do outro.
 *
 * ═══ Por que a rodada vazia não audita ═══
 *
 * Regra do `CLAUDE.md`: rodada de cron que não fez nada NÃO é mutação. Numa
 * instalação sem campanha rodando, auditar cada tique encheria o audit log — foi
 * o achado 17 do mapa de jornadas (95% do audit log de uma VPS era batida de
 * cron vazia).
 *
 * Nunca lança para o cron: uma campanha quebrada não pode derrubar a rodada.
 */
import { randomUUID } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";

import { sendMessageHandler } from "@/app/api/v1/messages/_handler";
import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { dayStartInTz } from "@/lib/agent-engine/pacing/engine";
import { loadChannelKnobs, recordSend } from "@/lib/agent-engine/pacing/store";
import { beginServiceAtOrigin } from "@/lib/atendimento/origem";
import { linhaDoEspelho } from "@/lib/channels/linha-do-espelho";
import { logger } from "@/lib/logger";
import { OrgNaoOperanteError, STATUS_OPERANTE, ehOperante, statusDaOrgEmbutida } from "@/lib/organizacao/operante";

import { motivoParaExcluir, recusouMarketing, statusDaSaida } from "./elegibilidade";
import { COLUNAS_DO_MODELO, type LinhaDoModelo } from "./conferir-template";
import {
  falhaDoEnvioParaACampanha,
  montarEnvioDoTemplate,
  pausarACampanha,
  type EnvioDoTemplate,
} from "./envio-por-template";
import { hashDoEndereco } from "./exclusoes";
import { renderizar } from "./renderizador";
import { escolherNumero, poolDaCampanha, type NumeroDisponivel } from "./rodizio";
import { lerNumero, type KnobsDoNumero } from "./numero-disponivel";
import { podeMandarAgora, proximaTentativa, type RitmoDaCampanha } from "./ritmo";
import {
  lerValoresPreparados,
  limparMapaDeSlots,
} from "./template-da-campanha";
import { nomeDoContato } from "@/lib/contacts/rotulo-do-contato";
import { TEXTO_DA_EXCLUSAO } from "./tipos";

export interface ResultadoDaRodada {
  /** Mensagens que saíram de fato. */
  enviadas: number;
  /** Destinatários marcados como excluídos nesta rodada (veto revalidado). */
  pulados: number;
  /** Campanhas que terminaram. */
  concluidas: number;
  /** Campanhas agendadas que viraram `running` porque a hora chegou. */
  promovidas: number;
  detalhe: string;
}

const VAZIA: ResultadoDaRodada = {
  enviadas: 0,
  pulados: 0,
  concluidas: 0,
  promovidas: 0,
  detalhe: "nada_a_fazer",
};

/** Teto de números atendidos por rodada — a rodada é de um minuto, não de um dia. */
export const NUMEROS_POR_RODADA = 10;

/**
 * Campanhas por PÁGINA da varredura — o mesmo 3× o teto de números que a janela
 * única lia de uma vez. O que muda (#4495) é que a página deixou de ser a
 * varredura inteira: quem não ocupa número não pode consumir a vez de quem vem
 * depois.
 */
export const CAMPANHAS_POR_PAGINA = NUMEROS_POR_RODADA * 3;

/**
 * Orçamento de varredura: páginas lidas por rodada, no máximo, quando as
 * anteriores não preenchem o teto de números. Cada campanha lida custa as
 * leituras dela (ritmo, fila) — sem este teto, uma instalação com centenas de
 * campanhas paradas no próprio ritmo transformaria o tique de um minuto numa
 * varredura sem fim, e o custo cairia justamente em quem tem fila grande.
 *
 * 10 × 30 = 300 campanhas por tique. Saúde normal nem chega à segunda página
 * (a primeira preenche os 10 números e a rodada sai); quem chega ao teto ganha
 * `varredura:orcamento` no detalhe, para o operador saber que a fila foi lida
 * até o limite — e não que acabou.
 */
export const PAGINAS_POR_RODADA = 10;

/**
 * O CURSOR ENTRE TIQUES (#4495, a segunda metade).
 *
 * O orçamento de páginas é o custo máximo de UM tique; sem memória, ele também
 * é o fim da fila para quem está depois dele: a varredura recomeçava sempre na
 * campanha mais antiga, então a 301ª (com 300 paradas no próprio ritmo) não era
 * lida em tique nenhum — o mesmo defeito da janela de 30, só 10× mais longe.
 *
 * Quem para no orçamento grava aqui o cursor `(started_at, id)` da última linha
 * lida, e o tique seguinte continua dali. Quem para por qualquer outro motivo —
 * fim da lista (página vazia), teto de números preenchido — APAGA o cursor, e o
 * tique seguinte volta a começar pela mais antiga: a antiguidade manda sempre
 * que há número para atender, e a rotação só existe enquanto a janela inteira
 * está parada no ritmo dela. A volta completa em `ceil(campanhas / 300)` tiques.
 *
 * A tabela é a `watchdog_cursors` — cursor durável de plataforma, par
 * (`timestamptz`, `uuid`), RLS sem policy (só service role), que este repo já
 * tem e nenhum TS consumia. Duas colunas de cursor não pagam uma tabela nova; a
 * chave `consumer` é que separa quem escreve. Falha de leitura ou de escrita é
 * ABERTA: a varredura recomeça pela mais antiga (o comportamento anterior) em
 * vez de a rodada inteira cair.
 */
const CONSUMIDOR_DO_CURSOR = "campanha:rodada";
/** `epoch` + uuid zero = "começa do início": é o default da tabela e o que se grava ao fechar a volta. */
const CURSOR_DO_COMECO = "1970-01-01T00:00:00.000Z";
const ID_DO_COMECO = "00000000-0000-0000-0000-000000000000";

interface CursorDaVarredura {
  startedAt: string;
  id: string;
}

/** Teto de agendadas promovidas por rodada: a sobra vira `running` no minuto seguinte. */
const PROMOVIDAS_POR_RODADA = 100;

interface CampanhaRow {
  id: string;
  organization_id: string;
  /** O número PRINCIPAL. O pool efetivo inclui os vinculados (migration 0377). */
  channel_session_id: string;
  name: string;
  message_body: string | null;
  content_version: number;
  /** Migration 9001: `template` manda a definição aprovada em vez do texto. */
  message_mode: string;
  template_name: string | null;
  template_language: string | null;
  template_contract_hash: string | null;
  template_slot_map: unknown;
  intervalo_segundos: number | null;
  intervalo_max_segundos: number | null;
  janela_inicio_hora: number | null;
  janela_fim_hora: number | null;
  teto_diario: number | null;
  teto_horario: number | null;
  /** Início (ou última retomada): o disjuntor de falhas seguidas só conta daqui em diante. */
  started_at: string | null;
}

const COLUNAS_DA_CAMPANHA =
  "id, organization_id, channel_session_id, name, message_body, content_version, " +
  "message_mode, template_name, template_language, template_contract_hash, template_slot_map, " +
  "intervalo_segundos, intervalo_max_segundos, janela_inicio_hora, janela_fim_hora, teto_diario, teto_horario, started_at";

/** Falhas seguidas que pausam a campanha num número que exige template. */
export const FALHAS_SEGUIDAS_QUE_PAUSAM = 5;

/**
 * O status da organização embutido com `!inner` no `select`, e filtrado na
 * própria consulta (`organizations.status`): o corte sai no banco, ANTES do
 * `limit`. Filtrar só em memória deixaria a campanha da org parada ocupar a
 * janela — ela nunca conclui, e a ordem por `started_at` a mantém no topo. Nunca
 * se trafega a lista de ids das paradas numa `in (...)` da URL: ela cresce sem
 * teto e corta em `max_rows` sem aviso (issue #2015).
 */
const COLUNAS_DA_CAMPANHA_COM_EMBED = `${COLUNAS_DA_CAMPANHA}, organizations:organization_id!inner(status)`;

/** De onde a varredura deste tique começa. `null` = da campanha mais antiga. */
async function lerCursorDaVarredura(admin: SupabaseClient): Promise<CursorDaVarredura | null> {
  const { data, error } = await admin
    .from("watchdog_cursors")
    .select("last_created_at, last_event_id")
    .eq("consumer", CONSUMIDOR_DO_CURSOR)
    .maybeSingle();
  if (error) {
    logger.warn("[campanha] cursor da varredura não pôde ser lido; varrendo desde a mais antiga", {
      motivo: error.message,
    });
    return null;
  }
  const linha = data as { last_created_at?: string | null; last_event_id?: string | null } | null;
  if (!linha?.last_created_at || !linha.last_event_id) return null;
  // `epoch` é o "começa do início": default da coluna e o que se grava ao fechar
  // a volta. Comparar por data, e não por string: o PostgREST devolve o fuso
  // como `+00:00` e o default do schema pode vir sem o `.000`.
  if (new Date(linha.last_created_at).getTime() <= 0) return null;
  return { startedAt: linha.last_created_at, id: linha.last_event_id };
}

/** Grava (ou apaga, com `null`) o cursor entre tiques. Nunca lança: é memória, não efeito. */
async function gravarCursorDaVarredura(
  admin: SupabaseClient,
  cursor: CursorDaVarredura | null,
): Promise<void> {
  const { error } = await admin.from("watchdog_cursors").upsert(
    {
      consumer: CONSUMIDOR_DO_CURSOR,
      last_created_at: cursor?.startedAt ?? CURSOR_DO_COMECO,
      last_event_id: cursor?.id ?? ID_DO_COMECO,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "consumer" },
  );
  if (error) {
    logger.warn("[campanha] cursor da varredura não pôde ser gravado; o próximo tique recomeça do início", {
      motivo: error.message,
    });
  }
}

export async function rodarUmaRodadaDeCampanha(
  admin: SupabaseClient,
  agora: Date = new Date(),
): Promise<ResultadoDaRodada> {
  // Organização que não OPERA (suspensa, redigida ou arquivada) não dispara
  // campanha: disparo em massa custa ao dono da instalação e sai para fora. A
  // régua é a única do produto, `lib/organizacao/operante.ts`. O comentário que
  // morava aqui dizia que `= 'suspended'` era "a mesma decisão da fila do
  // agente"; a fila nunca filtrou status (o `CLAIM_SQL` de
  // `lib/agent-engine/queue/queue.ts` não olha `organizations`), e quem fecha a
  // fila é `fn_suspender_organizacao`, que falha os jobs pendentes.
  const promovidas = await promoverAgendadas(admin, agora);

  // ─── A varredura: PÁGINAS, e não uma janela única (#4495) ───
  //
  // A leitura era `order(started_at asc).limit(30)`, e a decisão `ocupaONumero`
  // vinha DEPOIS do corte. Trinta campanhas paradas no próprio ritmo (teto
  // diário, janela, intervalo) não ocupam número nenhum — mas consumiam a janela
  // inteira, e a 31ª não era lida em tique nenhum: nem para despachar, nem para
  // revalidar o contato que pediu bloqueio.
  //
  // A paginação é por CURSOR `(started_at, id)`, não por `range()`: campanha que
  // conclui ou é pausada sai do conjunto DURANTE a varredura, e um deslocamento
  // numérico deslizaria e pularia a seguinte. A varredura para em três lugares:
  // no teto de números (o anti-ban de sempre), na página VAZIA (fim provado) e
  // no orçamento de páginas, que é o custo máximo por tique.
  //
  // O cursor atravessa o TIQUE (ver `CONSUMIDOR_DO_CURSOR`): quem para no
  // orçamento deixa gravado onde parou, e o tique seguinte continua dali em vez
  // de reler as mesmas 300 e nunca chegar à 301ª. Quem para no teto de números
  // ou no fim da lista apaga o cursor, e a próxima rodada volta a começar pela
  // campanha mais antiga.
  const principaisOcupados = new Set<string>();
  const total: ResultadoDaRodada = { ...VAZIA, promovidas, detalhe: "" };
  const detalhes: string[] = [];

  const cursorLido = await lerCursorDaVarredura(admin);
  let cursor: CursorDaVarredura | null = cursorLido;
  let paginas = 0;
  let ultimaPaginaCheia = false;

  while (paginas < PAGINAS_POR_RODADA) {
    let consulta = admin
      .from("campaigns")
      .select(COLUNAS_DA_CAMPANHA_COM_EMBED)
      .eq("status", "running")
      .eq("organizations.status", STATUS_OPERANTE)
      .order("started_at", { ascending: true })
      .order("id", { ascending: true })
      .limit(CAMPANHAS_POR_PAGINA);
    if (cursor) {
      consulta = consulta.or(
        `started_at.gt.${cursor.startedAt},and(started_at.eq.${cursor.startedAt},id.gt.${cursor.id})`,
      );
    }
    const { data: campanhas, error: falhaDaBusca } = await consulta;
    if (falhaDaBusca) {
      // Sem isto a falha virava "nada_a_fazer": indistinguível de rodada vazia.
      logger.warn("[campanha] busca das campanhas em andamento falhou", { motivo: falhaDaBusca.message });
      return { ...VAZIA, promovidas, detalhe: "busca_falhou" };
    }
    // `as unknown as`: a lista de colunas é montada por concatenação, e o tipo
    // gerado do PostgREST só sabe inferir literal — o mesmo caminho que
    // `lib/asaas/*` já usa para tabela que ainda não está em `database.types.ts`.
    const linhas = (campanhas ?? []) as unknown as Array<
      CampanhaRow & { organizations?: { status?: string | null } | Array<{ status?: string | null }> | null }
    >;
    if (linhas.length === 0) {
      // Fim provado por página VAZIA — o mesmo critério de `lib/supabase/pagina.ts`.
      // Página curta não serve: se `max_rows` for menor que a página, ela vem
      // curta sem que a tabela tenha acabado.
      ultimaPaginaCheia = false;
      break;
    }
    paginas += 1;
    ultimaPaginaCheia = linhas.length === CAMPANHAS_POR_PAGINA;
    const ultimaDaLinha = linhas[linhas.length - 1];
    cursor = ultimaDaLinha?.started_at ? { startedAt: ultimaDaLinha.started_at, id: ultimaDaLinha.id } : null;

    // ponytail: o `ehOperante` aqui é cinto — o banco já cortou; ele só segura o
    // dia em que alguém tirar o filtro da consulta.
    const emExecucao = linhas.filter((campanha) => ehOperante(statusDaOrgEmbutida(campanha.organizations)));

    for (const campanha of emExecucao) {
      // Um número, uma mensagem por rodada. A campanha mais antiga do número ganha
      // a vez: sem isso, a última criada poderia monopolizar a fila para sempre.
      if (principaisOcupados.has(campanha.channel_session_id)) continue;
      if (principaisOcupados.size >= NUMEROS_POR_RODADA) break;

      try {
        const r = await rodarUmaCampanha(admin, campanha, agora);
        total.enviadas += r.enviadas;
        total.pulados += r.pulados;
        total.concluidas += r.concluidas;
        detalhes.push(`${campanha.id.slice(0, 8)}:${r.detalhe}`);
        // Só ocupa o número quem usou o número ou foi vetado pelo CANAL (#3102,
        // `ocupaONumero`): parar no próprio ritmo ou concluir deixa o número livre.
        if (ocupaONumero(r)) principaisOcupados.add(campanha.channel_session_id);
      } catch (err) {
        const motivo = err instanceof Error ? err.message : String(err);
        logger.warn("[campanha] rodada falhou", { campanha: campanha.id, motivo });
        detalhes.push(`${campanha.id.slice(0, 8)}:erro`);
        principaisOcupados.add(campanha.channel_session_id);
      }
    }

    if (principaisOcupados.size >= NUMEROS_POR_RODADA) break;
    // Sem `started_at` não há chave para a página seguinte: o cursor não anda, e
    // insistir devolveria as mesmas linhas.
    if (!cursor) break;
  }

  const parouNoOrcamento =
    paginas >= PAGINAS_POR_RODADA && ultimaPaginaCheia && principaisOcupados.size < NUMEROS_POR_RODADA;

  if (parouNoOrcamento) {
    // A fila foi lida até o limite do tique, e não até o fim. Dizer isso é o que
    // impede o operador de concluir que não havia mais campanha.
    logger.warn("[campanha] varredura parou no orçamento de páginas", { paginas, campanhas: detalhes.length });
    detalhes.push("varredura:orcamento");
  }

  // Quem continua de onde parou: só quem parou no orçamento E tem chave para a
  // próxima página. Qualquer outro desfecho (teto de números, fim da lista,
  // última linha sem `started_at`) devolve a varredura à campanha mais antiga no
  // tique seguinte — é assim que a antiguidade volta a mandar.
  const proximoCursor = parouNoOrcamento && cursor ? cursor : null;
  if (proximoCursor?.startedAt !== cursorLido?.startedAt || proximoCursor?.id !== cursorLido?.id) {
    await gravarCursorDaVarredura(admin, proximoCursor);
  }

  total.detalhe = detalhes.join(" ") || (promovidas > 0 ? "promovidas" : "nada_a_fazer");
  return total;
}

/**
 * A campanha avaliada nesta rodada ocupa o número para as seguintes?
 *
 * Só ocupa quem usou o número (enviou, ou pulou um destinatário no caminho) ou
 * foi vetado pelo CANAL: a seguinte do mesmo número receberia o mesmo veto, e
 * ocupar economiza a consulta. NÃO ocupa quem parou pelo ritmo DELA (`ritmo:*`
 * — teto diário/horário, intervalo, janela da campanha), quem só está
 * esperando `next_attempt_at` (`aguardando`) nem quem concluiu: nesses casos o
 * número segue livre, e a campanha seguinte tem o próprio ritmo.
 *
 * Até a #3102 a regra era `concluidas === 0`, e o comentário já dizia isto:
 * a campanha mais antiga batia o teto do dia às 9h37 e a seguinte do mesmo
 * número não mandava nada até a primeira terminar — dias depois.
 */
export function ocupaONumero(r: { concluidas: number; detalhe: string }): boolean {
  if (r.concluidas > 0) return false;
  if (r.detalhe.startsWith("ritmo:")) return false;
  if (r.detalhe === "aguardando" || r.detalhe === "ja_concluida") return false;
  return true;
}

/**
 * `scheduled` cuja hora chegou vira `running` — só de org operante, em dois
 * passos limitados. O PostgREST filtra por recurso EMBUTIDO, e um `update` não
 * embute: `organizations.status` ali ou dá erro ou não corta nada. Por isso:
 * (a) escolhe os ids no banco, com o embed `!inner` e o corte antes do
 * `limit`; (b) promove só esses ids, e só se ainda estão `scheduled` (outra
 * rodada concorrente não promove duas vezes). A lista que vai na URL é a das
 * campanhas a promover, com teto — nunca a das orgs paradas, que não tem teto.
 */
async function promoverAgendadas(
  admin: SupabaseClient,
  agora: Date,
): Promise<number> {
  const { data: vencidas, error: falhaDaEscolha } = await admin
    .from("campaigns")
    .select("id, organizations:organization_id!inner(status)")
    .eq("status", "scheduled")
    .lte("scheduled_at", agora.toISOString())
    .eq("organizations.status", STATUS_OPERANTE)
    .order("scheduled_at", { ascending: true })
    .limit(PROMOVIDAS_POR_RODADA);
  if (falhaDaEscolha) {
    logger.warn("[campanha] promoção de agendadas falhou", { motivo: falhaDaEscolha.message });
    return 0;
  }
  const ids = ((vencidas ?? []) as Array<{ id: string }>).map((c) => c.id);
  if (ids.length === 0) return 0;
  const { data, error } = await admin
    .from("campaigns")
    .update({ status: "running", started_at: agora.toISOString() })
    .in("id", ids)
    .eq("status", "scheduled")
    .select("id");
  if (error) {
    logger.warn("[campanha] promoção de agendadas falhou", { motivo: error.message });
    return 0;
  }
  return (data ?? []).length;
}

interface DestinatarioRow {
  id: string;
  contact_id: string;
  recipient_address: string | null;
  rendered_body: string | null;
  /** `{ nome, template_values }` em template (preparação); `{ nome }` em texto. */
  variables: unknown;
  contacts: {
    id: string;
    name: string | null;
    display_name: string | null;
    phone_number: string | null;
    is_blocked: boolean;
    is_personal: boolean;
    is_anonymized: boolean;
    consent: unknown;
  } | null;
}

async function rodarUmaCampanha(
  admin: SupabaseClient,
  campanha: CampanhaRow,
  agora: Date,
): Promise<{ enviadas: number; pulados: number; concluidas: number; detalhe: string }> {
  const { data: fila } = await admin
    .from("campaign_recipients")
    .select(
      "id, contact_id, recipient_address, rendered_body, variables, " +
        "contacts(id, name, display_name, phone_number, is_blocked, is_personal, is_anonymized, consent)",
    )
    .eq("campaign_id", campanha.id)
    .eq("status", "pending")
    .or(`next_attempt_at.is.null,next_attempt_at.lte.${agora.toISOString()}`)
    .order("created_at", { ascending: true })
    .limit(1);
  const alvo = (fila ?? [])[0] as DestinatarioRow | undefined;

  if (!alvo) {
    // Nada pendente AGORA não é o mesmo que nada pendente: pode haver gente
    // esperando `next_attempt_at`. Só conclui quem não tem mais nenhum em voo.
    const { count } = await admin
      .from("campaign_recipients")
      .select("id", { count: "exact", head: true })
      .eq("campaign_id", campanha.id)
      .in("status", ["pending", "queued", "sending"]);
    if ((count ?? 0) > 0) return { enviadas: 0, pulados: 0, concluidas: 0, detalhe: "aguardando" };

    const { data } = await admin
      .from("campaigns")
      .update({ status: "completed", completed_at: agora.toISOString() })
      .eq("id", campanha.id)
      .eq("status", "running")
      .select("id");
    return {
      enviadas: 0,
      pulados: 0,
      concluidas: (data ?? []).length,
      detalhe: (data ?? []).length > 0 ? "concluida" : "ja_concluida",
    };
  }

  // ─── Os vetos por PESSOA, revalidados ───
  // Vêm ANTES do ritmo de propósito: pular não gasta janela de envio, e uma fila
  // cheia de bloqueados não pode consumir o teto diário do número. E são
  // revalidados porque entre a preparação e agora a pessoa pode ter pedido para
  // parar — honrar o pedido com um dia de atraso é o mesmo que não honrar.
  const contato = alvo.contacts;
  const motivo = motivoParaExcluir({
    contactId: alvo.contact_id,
    telefone: contato?.phone_number ?? alvo.recipient_address,
    bloqueado: !!contato?.is_blocked,
    pessoal: !!contato?.is_personal,
    anonimizado: !!contato?.is_anonymized,
    recusouMarketing: recusouMarketing(contato?.consent),
  });
  if (motivo) {
    await admin
      .from("campaign_recipients")
      .update({
        status: statusDaSaida(motivo),
        eligibility_status: "excluded",
        exclusion_reason: motivo,
        opted_out_at: motivo === "opt_out" ? agora.toISOString() : null,
      })
      .eq("id", alvo.id)
      .eq("status", "pending");
    return { enviadas: 0, pulados: 1, concluidas: 0, detalhe: `pulado:${motivo}` };
  }

  // A lista de exclusão da operação, revalidada AQUI e não só na preparação:
  // ela pode ter crescido depois do snapshot, e o ponto dela é impedir o envio.
  const enderecoAtual = (contato?.phone_number ?? alvo.recipient_address ?? "").trim();
  if (enderecoAtual !== "") {
    const { data: suprimido } = await admin
      .from("campaign_suppressions")
      .select("id")
      .eq("organization_id", campanha.organization_id)
      .eq("recipient_address_hash", hashDoEndereco(enderecoAtual))
      .maybeSingle();
    if (suprimido) {
      await admin
        .from("campaign_recipients")
        .update({
          status: "skipped",
          eligibility_status: "excluded",
          exclusion_reason: "suprimido",
        })
        .eq("id", alvo.id)
        .eq("status", "pending");
      return { enviadas: 0, pulados: 1, concluidas: 0, detalhe: "pulado:suprimido" };
    }
  }

  // ─── O ritmo da CAMPANHA, que vale para ela inteira ───
  //
  // Antes do rodízio de propósito: o intervalo e o teto da campanha somam TODOS
  // os números dela. Quem quer que o rodízio aumente o volume deixa o ritmo da
  // campanha em branco e herda o de cada número; quem põe 60s aqui manda uma a
  // cada 60s no total, com um número ou com cinco.
  const pool = getRequestPool();
  const ritmo: RitmoDaCampanha = {
    intervaloSegundos: campanha.intervalo_segundos,
    intervaloMaxSegundos: campanha.intervalo_max_segundos,
    semente: campanha.id,
    janelaInicioHora: campanha.janela_inicio_hora,
    janelaFimHora: campanha.janela_fim_hora,
    tetoDiario: campanha.teto_diario,
    tetoHorario: campanha.teto_horario,
  };
  const numeros = await numerosDaCampanha(admin, campanha);
  // O fuso da janela da campanha é o do número PRINCIPAL: ela é uma decisão da
  // campanha, e precisa de um relógio só — três números em fusos diferentes
  // fariam a mesma campanha abrir e fechar a janela três vezes.
  const knobsDoPrincipal = await loadChannelKnobs(pool, campanha.organization_id, campanha.channel_session_id);
  // ⚠️ O estado do ritmo é lido DEPOIS dos knobs porque precisa do MESMO fuso
  // que a janela usa. Com `setUTCHours`, o "dia" virava 21h no horário de
  // Brasília — DENTRO da janela de envio —, e uma campanha que já tinha batido
  // o teto diário voltava a enviar com uma hora de janela pela frente.
  const estado = await estadoDeEnvio(admin, campanha.id, agora, knobsDoPrincipal.knobs.timezone);
  const doRitmo = podeMandarAgora(ritmo, estado, agora, knobsDoPrincipal.knobs.timezone);
  if (!doRitmo.pode) {
    // Espera não é falha: grava QUANDO tentar de novo para a fila não ser varrida
    // a cada tique por uma campanha que só volta amanhã.
    const proxima = proximaTentativa(doRitmo, agora);
    if (proxima) {
      await admin
        .from("campaign_recipients")
        .update({ next_attempt_at: proxima.toISOString() })
        .eq("id", alvo.id)
        .eq("status", "pending");
    }
    return { enviadas: 0, pulados: 0, concluidas: 0, detalhe: `ritmo:${doRitmo.motivo}` };
  }

  // ─── O RODÍZIO: qual número fala com esta pessoa ───
  const disponiveis: NumeroDisponivel[] = [];
  const knobsPorNumero = new Map<string, KnobsDoNumero>();
  const exigeTemplatePorNumero = new Map<string, boolean>();
  for (const sessionId of numeros) {
    // A leitura de cada número mora em `numero-disponivel.ts`: a entrada das
    // vendas (Parte 2 §4) escolhe o número de saída pela MESMA régua.
    const leitura = await lerNumero(
      admin,
      pool,
      campanha.organization_id,
      sessionId,
      agora,
      sessionId === campanha.channel_session_id ? knobsDoPrincipal : undefined,
    );
    // Número fora do ar não entra no rodízio: mandar por ele seria fabricar uma
    // mensagem presa em `sending` que o recovery depois marca como falha.
    if (!leitura) continue;
    knobsPorNumero.set(sessionId, leitura.knobs);
    exigeTemplatePorNumero.set(sessionId, leitura.exigeTemplate);
    disponiveis.push(leitura.numero);
  }

  const escolha = escolherNumero(disponiveis, await numeroDoHistorico(admin, campanha, alvo.contact_id));
  if (!escolha) {
    // Nenhum número pode agora. Não é falha do destinatário: é o ritmo dos
    // números. Volta para a fila e tenta no próximo tique.
    return { enviadas: 0, pulados: 0, concluidas: 0, detalhe: "canal:sem_numero_livre" };
  }
  const sessionEscolhida = escolha.sessionId;
  const knobs = knobsPorNumero.get(sessionEscolhida)!.knobs;

  // ─── O disjuntor, num número que exige template ───
  // Template, ou texto de campanha antiga num número oficial. Cinco falhas
  // seguidas (síncronas ou vindas do webhook, qualquer código) dizem que o
  // problema não é da pessoa: seguir só queima a lista. Número por QR Code não
  // entra — o comportamento dele não muda.
  const exigeTemplate = campanha.message_mode === "template" || exigeTemplatePorNumero.get(sessionEscolhida) === true;
  if (exigeTemplate && (await ultimasFalharamTodas(admin, campanha))) {
    await pausarACampanha(
      admin,
      campanha.id,
      "falhas_seguidas",
      `as últimas ${FALHAS_SEGUIDAS_QUE_PAUSAM} mensagens falharam`,
      agora,
    );
    return { enviadas: 0, pulados: 0, concluidas: 0, detalhe: "pausada:falhas_seguidas" };
  }

  // ─── Campanha por template: a definição é conferida ANTES de reservar ───
  // No número ESCOLHIDO (cada número do rodízio tem o seu espelho). Sumiu,
  // pausou ou mudou: a campanha pausa com o motivo e a pessoa fica na fila — sem
  // isso cada rodada queimaria mais um destinatário com a mesma recusa.
  let envioDoTemplate: EnvioDoTemplate | null = null;
  if (campanha.message_mode === "template") {
    const { data: modelo, error: erroDoModelo } = await linhaDoEspelho<LinhaDoModelo>(admin, COLUNAS_DO_MODELO, {
      organizationId: campanha.organization_id,
      name: campanha.template_name ?? "",
      language: campanha.template_language ?? "",
      channelSessionId: sessionEscolhida,
    });
    if (erroDoModelo) {
      return { enviadas: 0, pulados: 0, concluidas: 0, detalhe: `erro_no_modelo:${erroDoModelo.message.slice(0, 40)}` };
    }
    const montagem = montarEnvioDoTemplate({
      campanha: {
        templateName: campanha.template_name,
        templateLanguage: campanha.template_language,
        templateContractHash: campanha.template_contract_hash,
        slotMap: limparMapaDeSlots(campanha.template_slot_map),
      },
      linha: modelo,
      preparados: lerValoresPreparados(alvo.variables),
      nome: nomeDoContato(contato),
      quando: { agora, fuso: knobs.timezone },
    });
    if (!montagem.ok && montagem.alcance === "pessoa") {
      // Só ESTA pessoa ficou sem valor: ela falha sem ser reservada (nada sai com
      // o slot em branco) e sai da fila — a campanha segue com a próxima.
      await admin
        .from("campaign_recipients")
        .update({ status: "failed", last_error_code: "valores_faltando", last_error_detail: montagem.detalhe })
        .eq("id", alvo.id)
        .eq("status", "pending");
      return { enviadas: 0, pulados: 0, concluidas: 0, detalhe: "falhou:valores_faltando" };
    }
    if (!montagem.ok) {
      await pausarACampanha(admin, campanha.id, montagem.falha, montagem.detalhe, agora);
      return { enviadas: 0, pulados: 0, concluidas: 0, detalhe: `pausada:${montagem.falha}` };
    }
    envioDoTemplate = montagem.envio;
  }

  // ─── O envio ───
  // O id da mensagem nasce AQUI, e não do insert: com ele, o destinatário já
  // aponta para a mensagem antes de ela existir, e o trigger de ack sempre
  // encontra a linha. É também a chave de idempotência do `sendMessageHandler` —
  // uma repetição depois de queda relê a linha em vez de mandar de novo.
  const messageId = randomUUID();
  const reserva = await reservarDestinatario(admin, alvo.id, agora);
  if (!reserva.reservado) {
    return {
      enviadas: 0,
      pulados: 0,
      concluidas: 0,
      detalhe: reserva.erro ? `erro_na_reserva:${reserva.erro.slice(0, 40)}` : "ja_reservado",
    };
  }

  // O corpo é montado DEPOIS do ritmo: a saudação ("bom dia" × "boa tarde") tem
  // de ser a do instante em que a mensagem SAI, no fuso do canal. Montá-la na
  // preparação produziria "bom dia" numa mensagem enviada à tarde — foi o
  // defeito do primeiro piloto.
  const congelado = alvo.rendered_body ?? campanha.message_body ?? "";
  const corpo = envioDoTemplate
    ? envioDoTemplate.body
    : renderizar(
        congelado,
        { nome: nomeDoContato(contato) },
        { agora, fuso: knobs.timezone },
      ).texto;
  const metadata = {
    source: "campaign",
    campaign_id: campanha.id,
    campaign_recipient_id: alvo.id,
    campaign_content_version: campanha.content_version,
    idempotency_key: `campaign:${alvo.id}`,
  };

  try {
    const boundary = await beginServiceAtOrigin(
      admin,
      campanha.organization_id,
      alvo.contact_id,
      sessionEscolhida,
    );
    await admin
      .from("campaign_recipients")
      .update({ conversation_id: boundary.conversation_id, channel_session_id: sessionEscolhida })
      .eq("id", alvo.id);

    const mensagem = await sendMessageHandler(
      admin,
      {
        organization_id: campanha.organization_id,
        serviceBoundary: boundary,
        proactiveContext: { organizationId: campanha.organization_id, contactId: alvo.contact_id },
        actor: { type: "webhook_source", id: `campaign:${campanha.id}` },
        requestId: `campaign:${campanha.id}:${alvo.id}`,
        internalMessageId: messageId,
      } as Parameters<typeof sendMessageHandler>[1],
      (envioDoTemplate
        ? { conversation_id: boundary.conversation_id, ...envioDoTemplate, metadata }
        : { conversation_id: boundary.conversation_id, type: "text", body: corpo, metadata }) as Parameters<
        typeof sendMessageHandler
      >[2],
    );
    await recordSend(pool, campanha.organization_id, sessionEscolhida, agora);

    // O desfecho vem do ESTADO da mensagem, nunca da ausência de exceção — o
    // handler marca `failed` e devolve normalmente.
    const status = (mensagem as { status?: string }).status;
    const falhou = status === "failed";
    const erroDoEnvio = mensagem as { error_code?: string | null; error_message?: string | null };

    // Template parado ou desatualizado, ou a CONTA do número com problema
    // (bloqueio, pagamento, spam — também no texto de campanha antiga num número
    // oficial), na hora do envio: a campanha PAUSA, em vez de falhar cliente por
    // cliente pelo resto da lista — e esta pessoa VOLTA à fila (`pending`),
    // porque o problema não era dela: na retomada ela recebe. A mensagem que
    // falhou não fica ligada a ela; o reenvio nasce com outro id.
    const falhaDaCampanha =
      falhou && exigeTemplate
        ? falhaDoEnvioParaACampanha(erroDoEnvio.error_code ?? null, erroDoEnvio.error_message ?? null)
        : null;
    if (falhaDaCampanha) {
      await pausarACampanha(admin, campanha.id, falhaDaCampanha, erroDoEnvio.error_message ?? falhaDaCampanha, agora);
      await admin
        .from("campaign_recipients")
        .update({
          status: "pending",
          sending_at: null,
          last_error_code: "send_failed",
          last_error_detail: (erroDoEnvio.error_message ?? falhaDaCampanha).slice(0, 300),
        })
        .eq("id", alvo.id)
        .eq("status", "sending");
      return { enviadas: 0, pulados: 0, concluidas: 0, detalhe: `pausada:${falhaDaCampanha}` };
    }

    // `.eq("status","sending")` porque o ack pode ter chegado ANTES desta linha:
    // o trigger já teria avançado o destinatário para `sent`/`delivered`, e
    // escrever por cima o rebaixaria.
    await admin
      .from("campaign_recipients")
      .update({
        status: falhou ? "failed" : "sent",
        sent_at: falhou ? null : agora.toISOString(),
        last_error_code: falhou ? "send_failed" : null,
        // O texto da recusa vai junto: é dele que a tela tira o código da
        // plataforma e a frase em português (`erros-para-operador.ts`).
        last_error_detail: falhou && erroDoEnvio.error_message ? erroDoEnvio.error_message.slice(0, 300) : null,
        // O `message_id` só pode ser gravado AQUI: a coluna tem FK para
        // `messages`, e a linha da mensagem só existe depois do envio. Gravá-lo
        // antes — que era o desenho original, para o trigger de ack sempre achar
        // o destinatário — viola a FK e a reserva falha inteira.
        message_id: (mensagem as { id?: string }).id ?? messageId,
      })
      .eq("id", alvo.id)
      .eq("status", "sending");

    return {
      enviadas: falhou ? 0 : 1,
      pulados: 0,
      concluidas: 0,
      detalhe: `enviado:${status ?? "?"}:${escolha.motivo}`,
    };
  } catch (err) {
    logger.warn("[campanha] envio falhou", { campanha: campanha.id, destinatario: alvo.id });
    return { enviadas: 0, pulados: 0, concluidas: 0, detalhe: await registrarExcecaoDoEnvio(admin, alvo.id, err) };
  }
}

/**
 * O que a exceção do envio faz com o destinatário já reservado (`sending`).
 * Exportada para o teste: o caminho inteiro da rodada precisa de ritmo, canal
 * e pool.
 *
 * Organização parada entre a leitura da rodada e o envio (`OrgNaoOperanteError`
 * da porta de saída) NÃO é falha do destinatário: ele volta a `pending` e sai
 * na reativação, no ritmo da campanha. Marcar `send_exception` o tiraria da
 * campanha para sempre por algo que não é dele.
 */
export async function registrarExcecaoDoEnvio(
  admin: SupabaseClient,
  destinatarioId: string,
  err: unknown,
): Promise<string> {
  if (err instanceof OrgNaoOperanteError) {
    await admin
      .from("campaign_recipients")
      .update({ status: "pending", sending_at: null })
      .eq("id", destinatarioId)
      .eq("status", "sending");
    return "org_nao_operante";
  }
  const motivoErro = err instanceof Error ? err.message : String(err);
  await admin
    .from("campaign_recipients")
    .update({
      status: "failed",
      last_error_code: "send_exception",
      last_error_detail: motivoErro.slice(0, 300),
    })
    .eq("id", destinatarioId)
    .eq("status", "sending");
  return "falhou";
}

/**
 * Reserva o destinatário para ESTA rodada: `pending` → `sending`, em
 * compare-and-set.
 *
 * ═══ Por que o erro é devolvido, e não engolido ═══
 *
 * A primeira versão lia só o `data` do update. Qualquer falha dura — e houve
 * uma, a FK de `message_id` — virava "zero linhas", que o chamador lia como
 * "outro worker ganhou a corrida". Resultado medido em produção: a campanha
 * ficava `running` para sempre, o destinatário `pending` com zero tentativas, e
 * o cron respondia `ja_reservado` a cada minuto. Um erro disfarçado de
 * concorrência é a pior espécie: ele descreve um sistema saudável.
 */
export async function reservarDestinatario(
  admin: SupabaseClient,
  destinatarioId: string,
  agora: Date,
): Promise<{ reservado: boolean; erro?: string }> {
  const { data, error } = await admin
    .from("campaign_recipients")
    .update({
      status: "sending",
      sending_at: agora.toISOString(),
      last_attempt_at: agora.toISOString(),
      attempt_count: 1,
    })
    .eq("id", destinatarioId)
    .eq("status", "pending")
    .select("id");
  if (error) {
    logger.warn("[campanha] reserva do destinatário falhou", {
      destinatario: destinatarioId,
      motivo: error.message,
    });
    return { reservado: false, erro: error.message };
  }
  return { reservado: (data ?? []).length > 0 };
}

/**
 * As últimas `FALHAS_SEGUIDAS_QUE_PAUSAM` pessoas processadas (pela hora da
 * reserva) desde o início ou a última retomada falharam TODAS? Uma consulta só,
 * no índice `idx_campaign_recipients_ultimos_processados`. Quem nunca foi
 * reservado (valor que faltava só para a pessoa) não conta: não houve envio.
 * Erro do banco não pausa: na dúvida, segue.
 */
async function ultimasFalharamTodas(admin: SupabaseClient, campanha: CampanhaRow): Promise<boolean> {
  let consulta = admin
    .from("campaign_recipients")
    .select("status")
    .eq("organization_id", campanha.organization_id)
    .eq("campaign_id", campanha.id)
    .not("sending_at", "is", null);
  if (campanha.started_at) consulta = consulta.gte("sending_at", campanha.started_at);
  const { data, error } = await consulta
    .order("sending_at", { ascending: false })
    .limit(FALHAS_SEGUIDAS_QUE_PAUSAM);
  if (error) {
    logger.warn("[campanha] conferência de falhas seguidas falhou", { campanha: campanha.id, motivo: error.message });
    return false;
  }
  const ultimas = (data ?? []) as Array<{ status: string }>;
  return ultimas.length >= FALHAS_SEGUIDAS_QUE_PAUSAM && ultimas.every((l) => l.status === "failed");
}

/**
 * Os números que esta campanha pode usar: o principal mais os vinculados.
 *
 * Falha ABERTA no principal: se a consulta dos vinculados quebrar, a campanha
 * segue falando pelo número principal em vez de parar. Rodízio é otimização;
 * parar de enviar por causa dela seria o remédio pior que a doença.
 */
async function numerosDaCampanha(admin: SupabaseClient, campanha: CampanhaRow): Promise<string[]> {
  const { data, error } = await admin
    .from("campaign_channel_sessions")
    .select("channel_session_id")
    .eq("organization_id", campanha.organization_id)
    .eq("campaign_id", campanha.id);
  if (error) {
    logger.warn("[campanha] pool de números falhou; seguindo pelo principal", {
      campanha: campanha.id,
      motivo: error.message,
    });
    return [campanha.channel_session_id];
  }
  return poolDaCampanha(
    campanha.channel_session_id,
    (data ?? []).map((l) => (l as { channel_session_id: string }).channel_session_id),
  );
}

/**
 * O número em que esta pessoa JÁ conversa, se houver.
 *
 * A conversa mais recente ganha: se ela falou com dois números da empresa, o
 * último é o que ela tem na cabeça.
 */
async function numeroDoHistorico(
  admin: SupabaseClient,
  campanha: CampanhaRow,
  contactId: string,
): Promise<string | null> {
  const { data } = await admin
    .from("conversations")
    .select("channel_session_id, last_message_at")
    .eq("organization_id", campanha.organization_id)
    .eq("contact_id", contactId)
    .order("last_message_at", { ascending: false, nullsFirst: false })
    .limit(1);
  const linha = (data ?? [])[0] as { channel_session_id: string } | undefined;
  return linha?.channel_session_id ?? null;
}

/** Quantas saíram hoje e na última hora, mais o último envio — o estado do ritmo. */
export async function estadoDeEnvio(
  admin: SupabaseClient,
  campanhaId: string,
  agora: Date,
  fuso: string,
): Promise<{ ultimoEnvio: Date | null; enviadasHoje: number; enviadasNaUltimaHora: number }> {
  // O dia do teto diário é o dia DO CLIENTE, como o resto do ritmo. Ver a nota
  // no chamador: `setUTCHours` fazia o dia virar 21h em `America/Sao_Paulo`.
  const inicioDoDia = dayStartInTz(agora, fuso);
  const { data } = await admin
    .from("campaign_recipients")
    .select("sent_at")
    .eq("campaign_id", campanhaId)
    .not("sent_at", "is", null)
    .gte("sent_at", inicioDoDia.toISOString())
    .order("sent_at", { ascending: false });

  const enviados = (data ?? []).map((r) => new Date((r as { sent_at: string }).sent_at));
  const umaHoraAtras = agora.getTime() - 3_600_000;
  return {
    ultimoEnvio: enviados[0] ?? null,
    enviadasHoje: enviados.length,
    enviadasNaUltimaHora: enviados.filter((d) => d.getTime() >= umaHoraAtras).length,
  };
}

/** Exportado só para a tela e o teste lerem a mesma frase do motivo. */
export { TEXTO_DA_EXCLUSAO };
