/**
 * Cópia NODZ: quem pode desconectar e remover um número. Administrador, qualquer
 * um; quem responde pelo setor (o Robson no Comercial), só os do setor dele e só os
 * pareados por QR. O número oficial da empresa não tem QR para voltar: fica com o
 * administrador, mesmo quando o setor padrão o põe na conta do Comercial.
 */
import { fail } from "@/lib/api/wrappers";
import { ehConexaoPorQr } from "@/lib/channels/conexao-por-qr";
import { traduzir } from "@/lib/i18n/dicionario";
import type { AuthUser } from "@/lib/auth/types";
import { createAdminClient } from "@/lib/supabase/admin";
import { ehAdminDaInstalacao, podeReligarNumero } from "./recorte-do-setor";

export const administraNumeros = (user: AuthUser, papel: string) =>
  papel === "admin" || ehAdminDaInstalacao(user);

/** A resposta de recusa, ou `null` para seguir. Falha de leitura recusa. */
export async function exigirGestaoDoNumero(opts: {
  user: AuthUser;
  org: { orgId: string; role: string };
  sessaoId: string;
  requestId: string;
}): Promise<Response | null> {
  const { user, org, sessaoId, requestId } = opts;
  if (administraNumeros(user, org.role)) return null;
  const t = (texto: string) => traduzir(texto, user.idioma);
  const admin = createAdminClient();
  try {
    const { data, error } = await admin
      .from("channel_sessions")
      .select("id, provider")
      .eq("organization_id", org.orgId)
      .eq("id", sessaoId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) return fail("not_found", t("Canal não encontrado."), 404, { requestId });
    if (!(await podeReligarNumero(admin, org.orgId, user.id, sessaoId)))
      return fail("forbidden_role", t("Este número é de outro setor."), 403, { requestId });
    if (!ehConexaoPorQr((data as { provider: string }).provider))
      return fail(
        "forbidden_role",
        t("Este é o número oficial da empresa. Só um administrador pode mexer nele."),
        403,
        { requestId },
      );
    return null;
  } catch {
    return fail("internal_error", t("Não foi possível conferir o setor deste número."), 503, {
      requestId,
    });
  }
}
