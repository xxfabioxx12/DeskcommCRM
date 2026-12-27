/** A leitura de `uso-na-rotacao.ts` para as rotas (fork NODZ). */
import type { SupabaseClient } from "@supabase/supabase-js";

import { estadoDaRotacao } from "./rotacao-leitura";
import { usoDoNumero, type UsoDoNumero } from "./uso-na-rotacao";

/** Lê do banco. LANÇA quando não consegue: quem remove falha fechado. */
export async function usoDoNumeroNosLinks(
  admin: SupabaseClient,
  organizationId: string,
  numeroId: string,
): Promise<UsoDoNumero[]> {
  // Empresa sem rotação para aqui, sem montar o estado inteiro do painel.
  const { count, error } = await admin
    .from("ad_rodizio_membros")
    .select("*", { count: "exact", head: true })
    .eq("organization_id", organizationId)
    .eq("numero_id", numeroId)
    .eq("removido", false);
  if (error) throw new Error(`uso_do_numero: ${error.message}`);
  if (!count) return [];
  return usoDoNumero(await estadoDaRotacao(admin, organizationId), numeroId);
}
