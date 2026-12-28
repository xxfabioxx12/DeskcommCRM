/**
 * O fato "há automático nesta central?" lido junto com a página do Inbox
 * (DC-20261228-01): na aba Fila a lista só é pedida depois dele, e pedir do
 * navegador custava uma ida ao servidor em série.
 *
 * Mesma leitura e mesma régua (`agenteAtende`) de `GET /api/v1/ai/automatico-ativo`,
 * com a sessão da pessoa (RLS). Falha devolve `undefined`: a tela pergunta como antes.
 */
import { agenteAtende } from "@/lib/ai/agents/no-ar";
import { createClient } from "@/lib/supabase/server";

export async function lerAutomaticoAtivo(orgId: string): Promise<boolean | undefined> {
  try {
    const db = await createClient();
    const { data, error } = await db
      .from("ai_agents")
      .select("kind, is_active, paused_at, published_version_id, archived_at")
      .eq("organization_id", orgId)
      .is("archived_at", null);
    if (error || !data) return undefined;
    return data.some(agenteAtende);
  } catch {
    return undefined;
  }
}

/** O valor só se já chegou: a página nunca espera a mais por ele. */
export function seJaChegou<T>(pendente: Promise<T>): Promise<T | undefined> {
  return Promise.race([pendente, Promise.resolve(undefined)]);
}
