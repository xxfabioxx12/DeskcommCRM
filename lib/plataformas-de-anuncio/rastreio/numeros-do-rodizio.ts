/** Quem cuida dos números da rotação, e de quais (fork NODZ, migration 9026). */
import type { SupabaseClient } from "@supabase/supabase-js";

import { podeAdministrarEmpresa } from "@/lib/auth/pode-administrar-empresa";
import type { ActiveOrg, AuthUser } from "@/lib/auth/types";
import { nomeDoNumeroNovoDoAtendente, numerosBloqueadosPara } from "@/lib/inbox/recorte-do-setor";
import type { numerosDeWhatsapp } from "./rodizio";

export type NumeroDoCrm = Awaited<ReturnType<typeof numerosDeWhatsapp>>[number];

export const soDigitos = (v: string | null | undefined) => (v ?? "").replace(/\D/g, "");

/**
 * Quem cuida dos números: o administrador, ou o atendente que já pode conectar
 * número novo em Conexões (responde pelo setor padrão). É a mesma régua de lá de
 * propósito: quem conecta o número é quem o põe para atender. Falha vira não.
 */
export async function podeCuidarDosNumeros(
  admin: SupabaseClient,
  user: AuthUser,
  org: ActiveOrg,
): Promise<boolean> {
  if (podeAdministrarEmpresa(user, org)) return true;
  if (org.role !== "agent") return false;
  return Boolean(await nomeDoNumeroNovoDoAtendente(admin, org.orgId, user.id).catch(() => null));
}

/** Os números que não são do setor da pessoa. Lança quando não consegue ler: a ação falha fechada. */
export async function numerosDeOutroSetor(
  admin: SupabaseClient,
  user: AuthUser,
  org: ActiveOrg,
): Promise<string[]> {
  if (podeAdministrarEmpresa(user, org)) return [];
  return numerosBloqueadosPara(admin, org.orgId, user.id, org.role);
}
