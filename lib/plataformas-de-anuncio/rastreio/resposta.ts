/** O que as rotas de leitura do painel "Links e Rotatividade" têm em comum (fork NODZ). */
import { fail } from "@/lib/api/wrappers";
import { traduzir } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";
import { logger } from "@/lib/logger";

/** O próximo da fila muda a cada clique: nada no caminho pode guardar a resposta. */
export const SEM_CACHE = { "Cache-Control": "no-store" };

export function falhaDeLeitura(e: unknown, idioma: Idioma, requestId: string) {
  logger.error("[rastreio.rodizio] leitura do painel falhou", {
    requestId,
    detalhe: e instanceof Error ? e.message.slice(0, 200) : "desconhecido",
  });
  return fail(
    "internal_error",
    traduzir("Não foi possível ler agora. Tente novamente.", idioma),
    500,
    { requestId },
  );
}
