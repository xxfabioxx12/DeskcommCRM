import { randomUUID } from "node:crypto";
import { z } from "zod";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { requireRole } from "@/lib/auth/require-role";
import { mfaEmDivida } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { ehAdminDaInstalacao, podeReligarNumero } from "@/lib/inbox/recorte-do-setor";
import { aceiteDoRiscoRegistrado, lerConfiguracaoDoAceiteDoRiscoNoQr } from "@/lib/instalacao/aceite-do-risco-no-qr-servidor";
import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import {
  PairingCodeError,
  pairingPhoneSchema,
  requestChannelPairingCode,
} from "@/lib/channels/pairing-code";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";
const input = z
  .object({
    phone_number: pairingPhoneSchema,
    /** `true` = o operador viu o aviso de número restrito e escolheu seguir (#5892). */
    confirmar_restrito: z.boolean().optional(),
  })
  .strict();

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const headers = { "Cache-Control": "no-store, max-age=0" };
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  // Cópia NODZ: o atendente pareia os números do setor dele (ver o reconectar).
  const authz = await requireRole("agent", {
    requestId,
    resource: "channel_sessions",
    allowPlatformAdmin: true,
  });
  if (!authz.ok) return authz.response;
  if (await mfaEmDivida())
    return fail("mfa_required", "Confirme a verificação em duas etapas.", 403, {
      requestId,
      headers,
    });
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const path = z.object({ id: z.string().uuid() }).safeParse(await params);
  const body = input.safeParse(await req.json().catch(() => null));
  if (!path.success || !body.success)
    return fail(
      "validation_error",
      t("Informe o telefone completo com código do país e DDD."),
      400,
      { requestId, headers },
    );
  const admin = createAdminClient();
  const ehAdmin = authz.org.role === "admin" || ehAdminDaInstalacao(authz.user);
  if (!ehAdmin) {
    let pode = false;
    try {
      pode = await podeReligarNumero(admin, authz.org.orgId, authz.user.id, path.data.id);
    } catch {
      return fail("internal_error", t("Não foi possível conferir o setor deste número."), 503, { requestId, headers });
    }
    if (!pode) return fail("forbidden_role", t("Este número é de outro setor."), 403, { requestId, headers });
  }

  // Aceite do risco (#6286): com a exigência ligada, gerar o código também só
  // acontece depois do `channel.qr_risk_accepted` gravado para esta pessoa,
  // organização, sessão e versão do texto. Desligado (padrão), nada muda.
  // Configuração que não pôde ser lida fecha (503), nunca libera.
  const configuracaoDoAceite = await lerConfiguracaoDoAceiteDoRiscoNoQr(admin);
  if (!configuracaoDoAceite.lida)
    return fail("unavailable", t("Não foi possível conferir se esta instalação exige o aceite do risco. Tente novamente em instantes."), 503, { requestId, headers });
  if (configuracaoDoAceite.exigir) {
    const aceitou = await aceiteDoRiscoRegistrado(admin, {
      organizationId: authz.org.orgId,
      actorUserId: authz.user.id,
      sessaoId: path.data.id,
      textoHash: configuracaoDoAceite.textoHash,
    });
    if (!aceitou)
      return fail(
        "qr_risk_acceptance_required",
        t("É preciso aceitar o aviso de risco antes de gerar o código de pareamento."),
        409,
        { requestId, headers },
      );
  }

  try {
    const result = await requestChannelPairingCode(
      ehAdmin ? await createClient() : createAdminClient(),
      authz.org.orgId,
      path.data.id,
      body.data.phone_number,
      { confirmarRestrito: body.data.confirmar_restrito === true },
    );
    void audit({
      action: "channel.pairing_code_requested",
      actorUserId: authz.user.id,
      organizationId: authz.org.orgId,
      resourceType: "channel_session",
      resourceId: path.data.id,
      requestId,
    });
    return ok(result, { requestId, headers });
  } catch (error) {
    if (error instanceof PairingCodeError)
      return fail(error.code, t(error.message), error.status, {
        requestId,
        headers: { ...headers, ...(error.status === 429 ? { "Retry-After": "30" } : {}) },
        ...(error.details ? { details: error.details } : {}),
      });
    return fail(
      "pairing_unavailable",
      t("Não foi possível gerar o código. Tente novamente."),
      502,
      { requestId, headers },
    );
  }
}
