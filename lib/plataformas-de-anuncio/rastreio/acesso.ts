import "server-only";

import { loadAuthUser, mfaEmDivida, resolveActiveOrg } from "@/lib/auth/server";
import { supportWriteError } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";
import { podeCuidarDosNumeros } from "./numeros-do-rodizio";

/**
 * A porta das ações do painel de Links (fork NODZ): criar e editar link, fila,
 * pausa e troca de número. Administrador, ou quem já conecta número em Conexões
 * (decisão do dono em 26/12/2026: quem cuida dos números também cria os links).
 */
export async function quemMexeNosLinks(): Promise<
  { ok: true; orgId: string; userId: string } | { ok: false; error: string }
> {
  const user = await loadAuthUser();
  if (!user) return { ok: false, error: "Entre novamente para salvar." };
  if (supportWriteError(user.support))
    return { ok: false, error: "Esta sessão de suporte não permite alterações." };
  const org = await resolveActiveOrg(user);
  if (!org) return { ok: false, error: "Entre novamente para salvar." };
  if (!(await podeCuidarDosNumeros(createAdminClient(), user, org)))
    return { ok: false, error: "Você não tem permissão para mudar os links desta empresa." };
  if (await mfaEmDivida()) return { ok: false, error: "Confirme a verificação em duas etapas." };
  return { ok: true, orgId: org.orgId, userId: user.id };
}
