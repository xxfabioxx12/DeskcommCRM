/**
 * GET   /api/v1/campaigns/:id — a campanha, com os números do snapshot.
 * PATCH /api/v1/campaigns/:id — edita o RASCUNHO.
 *
 * Só rascunho aceita edição: depois da preparação, cada destinatário carrega o
 * texto congelado com que foi preparado, e mudar a campanha ali faria a tela
 * mostrar um texto e a fila enviar outro. Para editar, volta-se ao rascunho
 * (o que invalida a lista) — e isso só vale enquanto nada saiu.
 */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";

import { resolveAuthDual, tetoDeEscritaDoToken } from "@/lib/api/auth-dual";
import { fail, ok } from "@/lib/api/wrappers";
import { carregarCampanha } from "@/lib/campanhas/acoes";
import {
  colunasDoConteudo,
  conferirConteudoDaCampanha,
  conteudoDaLinha,
  conteudoDoTemplateMudou,
  conteudoMesclado,
  type ConferenciaDoConteudo,
} from "@/lib/campanhas/conferir-template";
import { avisoDoModoDeTesteDoCanal } from "@/lib/campanhas/modo-de-teste-do-canal";
import { TETO_DE_LEGENDA_DA_CAMPANHA } from "@/lib/campanhas/midia";
import { ehEditavel, ehTerminal } from "@/lib/campanhas/maquina-de-estados";
import { gravarPool, lerPoolExtra } from "@/lib/campanhas/pool-de-numeros";
import { editarCampanhaSchema } from "@/lib/campanhas/schemas";
import { IDIOMA_PADRAO } from "@/lib/i18n/idiomas";
import { traduzir } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const COLUNAS =
  "id, name, description, status, channel_session_id, message_body, email_subject, base_legal, lia_ref, " +
  "audience_filter, audience_version, content_version, snapshot_total, snapshot_eligible, " +
  "snapshot_excluded, scheduled_at, prepared_at, started_at, paused_at, completed_at, " +
  "cancelled_at, failure_code, intervalo_segundos, janela_inicio_hora, janela_fim_hora, " +
  "teto_diario, teto_horario, pipeline_id, stage_id, agent_id, created_at, created_by, " +
  "provider_template_name, provider_template_language, provider_template_variables, " +
  "message_mode, template_name, template_language, template_contract_hash, template_slot_map";

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const authz = await resolveAuthDual(req, {
    requestId,
    resource: "campaigns",
    role: "manager",
    scope: "mcp:read",
  });
  if (!authz.ok) return authz.response;
  const teto = await tetoDeEscritaDoToken(authz, "campaigns_detalhe", requestId);
  if (teto) return teto;
  const t = (texto: string) => traduzir(texto, authz.idioma ?? IDIOMA_PADRAO);
  const org = { orgId: authz.organizationId };
  const { id } = await ctx.params;

  const supabase = authz.supabase;
  const { data } = await supabase
    .from("campaigns")
    .select(COLUNAS)
    .eq("organization_id", org.orgId)
    .eq("id", id)
    .maybeSingle();
  if (!data) return fail("campanha_nao_encontrada", t("Campanha não encontrada."), 404, { requestId });

  // O pool vem junto: a tela precisa dele para mostrar por quantos números a
  // campanha fala, e uma segunda chamada para isso seria round-trip à toa.
  const extras = await lerPoolExtra(createAdminClient(), org.orgId, id);
  // O aviso ANTES de "Iniciar envio" (#5386, saída 2): com o número em modo de
  // teste, a lista quase inteira falha. Só é calculado onde as ações existem
  // ("ready" tem Iniciar e Enviar teste) — a contagem lê a fila, e não vale
  // pagá-la numa campanha concluída que ninguém vai iniciar.
  const status = (data as { status?: string }).status;
  const modoDeTeste =
    status === "ready"
      ? await avisoDoModoDeTesteDoCanal(createAdminClient(), {
          organizationId: org.orgId,
          channelSessionId: (data as { channel_session_id?: string | null }).channel_session_id ?? null,
          campaignId: id,
        })
      : null;
  return ok({ ...(data as object), channel_session_ids: extras, modo_de_teste: modoDeTeste }, { requestId });
}

export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const negado = await requireSupportWrite();
  if (negado) return negado;

  const requestId = randomUUID();
  const authz = await resolveAuthDual(req, {
    requestId,
    resource: "campaigns",
    role: "manager",
    scope: "mcp:write",
  });
  if (!authz.ok) return authz.response;
  const teto = await tetoDeEscritaDoToken(authz, "campaigns_editar", requestId);
  if (teto) return teto;
  const t = (texto: string) => traduzir(texto, authz.idioma ?? IDIOMA_PADRAO);
  const org = { orgId: authz.organizationId };
  // Autor só quando é uma pessoa logada; o token entra como NULL.
  const autor = authz.actor.type === "user" ? authz.actor.id : null;
  const { id } = await ctx.params;

  const parsed = editarCampanhaSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", t("Dados inválidos."), 422, {
      requestId,
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
    });
  }
  const entrada = parsed.data;

  // Client ADMIN na escrita (ver o comentário em `campaigns/route.ts`): o papel
  // `authenticated` só tem SELECT. O GET acima segue na sessão de propósito —
  // ali a RLS é a segunda tranca, de graça.
  const supabase = createAdminClient();
  const carregada = await carregarCampanha(supabase, org.orgId, id);
  if (!carregada.ok) {
    return fail(carregada.codigo, t(carregada.mensagem), carregada.status, { requestId });
  }
  const campanha = carregada.campanha;
  if (campanha.midia_storage_path && entrada.message_body && entrada.message_body.length > TETO_DE_LEGENDA_DA_CAMPANHA) {
    return fail("campanha_midia_invalida", t("Com imagem, vídeo ou PDF o texto vira legenda e cabe em 1024 caracteres."), 422, { requestId });
  }

  // Um PATCH apenas de texto pode ter vindo de uma tela que ainda não viu a
  // troca para template. Edição explícita dos campos do modelo usa a regra NODZ.
  if (campanha.message_mode === "template" && entrada.message_body != null &&
      ["message_mode", "channel_session_id", "template_slot_map", "template_name",
       "template_language", "template_contract_hash"].every((campo) => !(campo in entrada))) {
    return fail("campanha_modo_do_canal",
      t("Esta campanha passou a usar modelo aprovado. Recarregue a tela para editar o modelo."),
      422, { requestId });
  }

  // ═══ Duas classes de campo, duas permissões ═══
  //
  // CONTEÚDO e PÚBLICO só mudam em rascunho: depois da preparação cada
  // destinatário carrega o texto congelado, e editar ali faria a tela mostrar um
  // texto e a fila enviar outro.
  //
  // RITMO muda em qualquer estado vivo, e isso é deliberado: quem vê a campanha
  // andando rápido demais precisa poder desacelerá-la AGORA. Obrigar a duplicar
  // a campanha para trocar um intervalo é obrigar a recomeçar o envio — ou, pior,
  // a deixar correndo do jeito errado porque recomeçar custa caro.
  const CAMPOS_DE_RITMO = [
    "channel_session_ids",
    "intervalo_segundos",
    "janela_inicio_hora",
    "janela_fim_hora",
    "teto_diario",
    "teto_horario",
  ] as const;
  const mexeEmConteudo = Object.entries(entrada).some(
    ([campo, valor]) =>
      valor !== undefined && !(CAMPOS_DE_RITMO as readonly string[]).includes(campo),
  );

  if (ehTerminal(campanha.status)) {
    return fail(
      "campanha_nao_editavel",
      t("Campanha concluída ou cancelada não muda mais. Duplique para mandar de novo."),
      409,
      { requestId },
    );
  }
  if (mexeEmConteudo && !ehEditavel(campanha.status)) {
    return fail(
      "campanha_nao_editavel",
      t("Só um rascunho aceita mudar o texto e o público. O ritmo você pode ajustar a qualquer momento."),
      409,
      { requestId },
    );
  }



  const baseLegal = entrada.base_legal ?? campanha.base_legal;
  const liaRef = entrada.lia_ref === undefined ? campanha.lia_ref : entrada.lia_ref;
  if (baseLegal === "legitimate_interest" && (liaRef ?? "").trim() === "") {
    return fail(
      "campanha_base_legal_invalida",
      t("Interesse legítimo exige a referência da avaliação (LIA)."),
      422,
      { requestId },
    );
  }

  // Funil e etapa são um par: uma etapa do funil antigo não pode ser gravada num
  // funil novo (o card de resposta nasceria com um destino impossível).
  if (entrada.pipeline_id !== undefined || entrada.stage_id !== undefined) {
    const pipelineAlvo = entrada.pipeline_id !== undefined ? entrada.pipeline_id : campanha.pipeline_id ?? null;
    const etapaAlvo = entrada.stage_id !== undefined ? entrada.stage_id : campanha.stage_id ?? null;
    if (etapaAlvo !== null && pipelineAlvo === null) {
      return fail("campanha_estado_invalido", t("Escolha o funil antes da etapa."), 422, { requestId });
    }
    if (etapaAlvo !== null && pipelineAlvo !== null) {
      const { data: etapa } = await supabase
        .from("crm_stages")
        .select("id")
        .eq("organization_id", org.orgId)
        .eq("id", etapaAlvo)
        .eq("pipeline_id", pipelineAlvo)
        .maybeSingle();
      if (!etapa) {
        return fail(
          "campanha_estado_invalido",
          t("A etapa escolhida não pertence ao funil atual da campanha. Recarregue a tela."),
          409,
          { requestId },
        );
      }
    }
  }

  const mudanca: Record<string, unknown> = { updated_by: autor };
  for (const campo of [
    "name",
    "description",
    "message_body",
    "audience_filter",
    "intervalo_segundos",
    "janela_inicio_hora",
    "janela_fim_hora",
    "teto_diario",
    "teto_horario",
    "channel_session_id",
    "pipeline_id",
    "stage_id",
    "agent_id",
  ] as const) {
    if (entrada[campo] !== undefined) mudanca[campo] = entrada[campo];
  }
  if (entrada.base_legal !== undefined) mudanca.base_legal = entrada.base_legal;
  if (entrada.lia_ref !== undefined) mudanca.lia_ref = entrada.lia_ref;
  // O conteúdo do TEMPLATE é conteúdo como o texto: trocar o template, o idioma,
  // o carimbo ou uma expressão do mapa muda o que cada pessoa recebe. O pedido é
  // juntado à linha salva ANTES de conferir (mapa enviado substitui, não mescla).
  const conteudoAntes = conteudoDaLinha(campanha);
  const conteudoDepois = conteudoMesclado(conteudoAntes, entrada);
  const CAMPOS_DA_MENSAGEM = [
    "channel_session_id",
    "channel_session_ids",
    "message_mode",
    "template_name",
    "template_language",
    "template_contract_hash",
    "template_slot_map",
  ] as const;
  const mexeNaMensagem = CAMPOS_DA_MENSAGEM.some((campo) => entrada[campo] !== undefined);
  if (mexeNaMensagem) Object.assign(mudanca, colunasDoConteudo(conteudoDepois));
  // Em template o texto livre não existe (como no POST), mesmo que o pedido traga um.
  const emTemplate = conteudoDepois.messageMode === "template";
  if (emTemplate) mudanca.message_body = null;

  // Mexer no TEXTO (ou no template) sobe a versão do conteúdo: é ela que o
  // destinatário carrega, e é por ela que se sabe se a mensagem preparada é a
  // mensagem de hoje.
  if (
    (!emTemplate && entrada.message_body !== undefined && entrada.message_body !== campanha.message_body) ||
    conteudoDoTemplateMudou(conteudoAntes, conteudoDepois)
  ) {
    mudanca.content_version = campanha.content_version + 1;
  }

  if (entrada.channel_session_id !== undefined) {
    const { data: canal } = await supabase
      .from("channel_sessions")
      .select("id")
      .eq("organization_id", org.orgId)
      .eq("id", entrada.channel_session_id)
      .maybeSingle();
    if (!canal) {
      return fail(
        "campanha_canal_indisponivel",
        t("Escolha uma conexão de WhatsApp desta organização."),
        409,
        { requestId },
      );
    }
  }

  // O número (ou o rodízio) e a mensagem precisam combinar: conferido no
  // servidor sempre que um dos dois muda.
  if (mexeNaMensagem) {
    let conferencia: ConferenciaDoConteudo;
    try {
      const extras = entrada.channel_session_ids ?? (await lerPoolExtra(supabase, org.orgId, id));
      conferencia = await conferirConteudoDaCampanha(supabase, {
        organizationId: org.orgId,
        channelSessionIds: [entrada.channel_session_id ?? campanha.channel_session_id, ...extras],
        conteudo: conteudoDepois,
      });
    } catch (err) {
      return fail("internal_error", err instanceof Error ? err.message : String(err), 500, { requestId });
    }
    if (!conferencia.ok) {
      return fail(conferencia.codigo, t(conferencia.mensagem), conferencia.status, { requestId });
    }
  }

  // O compare-and-set prende o estado que foi CONFERIDO acima — não o literal
  // `draft`: ajuste de ritmo numa campanha `running` tem de passar, e continua
  // recusando se o estado mudou entre a conferência e a escrita.
  const { data, error } = await supabase
    .from("campaigns")
    .update(mudanca)
    .eq("organization_id", org.orgId)
    .eq("id", id)
    .eq("status", campanha.status)
    .select(COLUNAS)
    .maybeSingle();
  if (error) return fail("internal_error", error.message, 500, { requestId });
  if (!data) {
    return fail(
      "campanha_nao_editavel",
      t("O estado da campanha mudou enquanto esta edição era salva. Recarregue a tela."),
      409,
      { requestId },
    );
  }

  if (entrada.channel_session_ids !== undefined) {
    const r = await gravarPool(supabase, {
      organizationId: org.orgId,
      campanhaId: id,
      principal: (data as unknown as { channel_session_id: string }).channel_session_id,
      extras: entrada.channel_session_ids,
    });
    if (!r.ok) {
      return fail(
        "campanha_canal_indisponivel",
        t("Um dos números escolhidos não é uma conexão desta organização."),
        409,
        { requestId },
      );
    }
  }

  // Editar rascunho NÃO audita: nada saiu dele, e auditar cada tecla encheria o
  // log com o que não tem consequência. Quem audita são as mudanças de estado.
  return ok({ ...(data as object), channel_session_ids: await lerPoolExtra(supabase, org.orgId, id) }, { requestId });
}
