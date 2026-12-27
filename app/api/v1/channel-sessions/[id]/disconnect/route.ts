/**
 * POST /api/v1/channel-sessions/[id]/disconnect: tira o CRM do aparelho sem remover
 * o número da lista (fork NODZ). Conversas, links e configuração ficam; para voltar,
 * é ler o QR de novo.
 *
 * É logout, não stop: a sessão só parada é religada sozinha pelo reconciliador
 * (`session-reconciler.ts`), e o número "desconectado" voltaria em minutos.
 *
 * Administrador, ou quem responde pelo setor do número. A organização vem da sessão.
 */
import { randomUUID } from "node:crypto";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { mfaEmDivida } from "@/lib/auth/server";
import { assertWahaConnectionIdle, ChannelConnectionError } from "@/lib/channels/connect-waha";
import { ehConexaoPorQr } from "@/lib/channels/conexao-por-qr";
import { traduzir } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { exigirGestaoDoNumero } from "@/lib/inbox/gestao-do-numero";
import { createAdminClient } from "@/lib/supabase/admin";
import { getWahaClient, wahaFriendlyError } from "@/lib/waha/client";

export const dynamic = "force-dynamic";

export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  const requestId = randomUUID();
  const authz = await requireRole("agent", {
    requestId,
    resource: "channel_sessions",
    allowPlatformAdmin: true,
  });
  if (!authz.ok) return authz.response;
  const { user, org } = authz;
  const t = (texto: string) => traduzir(texto, user.idioma);
  if (await mfaEmDivida())
    return fail("mfa_required", t("Confirme a verificação em duas etapas."), 403, { requestId });
  const { id } = await params;
  if (!z.uuid().safeParse(id).success)
    return fail("validation_failed", t("Canal não encontrado."), 422, { requestId });
  const negado = await exigirGestaoDoNumero({ user, org, sessaoId: id, requestId });
  if (negado) return negado;

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("channel_sessions")
    .select("id, provider, waha_session_name, phone_number")
    .eq("organization_id", org.orgId)
    .eq("id", id)
    .is("archived_at", null)
    .maybeSingle();
  if (error)
    return fail("internal_error", t("Não foi possível desconectar o número."), 500, { requestId });
  if (!data) return fail("not_found", t("Canal não encontrado."), 404, { requestId });
  if (!ehConexaoPorQr(data.provider) || !data.waha_session_name)
    return fail(
      "channel_without_session",
      t("Este número não usa QR: ele não tem aparelho para desconectar."),
      422,
      { requestId },
    );
  const waha = getWahaClient();
  if (!waha)
    return fail(
      "waha_not_configured",
      t("O serviço do WhatsApp não está configurado."),
      503,
      { requestId },
    );

  try {
    await assertWahaConnectionIdle(admin, org.orgId, id);
    await waha.logoutSession(data.waha_session_name);
  } catch (err) {
    if (err instanceof ChannelConnectionError)
      return fail(
        err.code,
        t("Uma conexão está em andamento. Aguarde e tente novamente."),
        err.status,
        { requestId },
      );
    return fail("waha_error", wahaFriendlyError(err), 502, { requestId });
  }

  // O logout sobe a sessão de novo, já sem o aparelho: o estado real é "leia o QR".
  const agora = new Date().toISOString();
  const { error: erroAoGravar } = await admin
    .from("channel_sessions")
    .update({ status: "SCAN_QR_CODE", status_reason: null, last_status_change_at: agora })
    .eq("organization_id", org.orgId)
    .eq("id", id);
  if (erroAoGravar)
    return fail(
      "connection_sync_failed",
      t("O número saiu do WhatsApp, mas o CRM não gravou o novo estado. Use Atualizar saúde."),
      500,
      { requestId },
    );
  void audit({
    action: "channel.disconnected",
    actorUserId: user.id,
    organizationId: org.orgId,
    resourceType: "channel_session",
    resourceId: id,
    requestId,
    metadata: { waha_session_name: data.waha_session_name, phone_number: data.phone_number },
  });
  return ok({ id, status: "SCAN_QR_CODE" }, { requestId });
}
