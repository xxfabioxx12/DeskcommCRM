import { logger } from "@/lib/logger";

/**
 * O 500 que diz de onde veio (DC-20261228-01).
 *
 * Sem isto a única linha era a de `fail()`, sem rota nem causa. A mensagem do
 * banco NUNCA vai para o log (pode citar o valor digitado): só um rótulo fixo e
 * o código do erro (SQLSTATE ou PostgREST).
 */
const CAUSAS: ReadonlyArray<readonly [RegExp, string]> = [
  [/identidade indispon/i, "identidade_indisponivel"],
  [/statement timeout/i, "tempo_limite_da_consulta"],
  [/lock timeout/i, "tempo_limite_da_trava"],
  [/deadlock/i, "travamento_mutuo"],
  [/connection pool|too many (clients|connections)/i, "sem_conexao_livre"],
  [/fetch failed|timed? ?out|aborted|ECONN|socket/i, "falha_de_rede_ou_tempo"],
];

type Erro = string | { message?: string; code?: unknown; cause?: unknown } | null | undefined;

export function registrarErroDaRota(
  pedido: {
    metodo: string;
    /** Rota MODELO (`/api/v1/x/[id]`): nunca o endereço real, que leva ID e busca. */
    rota: string;
    requestId: string;
    inicio: number;
    status?: number;
  },
  erro: Erro,
): void {
  const mensagem = typeof erro === "string" ? erro : erro?.message;
  // `ApiError.code` é o código da API; o do banco vem em `cause`.
  const codigo =
    typeof erro === "string"
      ? undefined
      : ((erro?.cause as { code?: unknown } | undefined)?.code ?? erro?.code);
  const causa = mensagem
    ? (CAUSAS.find(([padrao]) => padrao.test(mensagem))?.[1] ?? "outra")
    : "sem_mensagem";
  logger.error("api: falha na rota", {
    requestId: pedido.requestId,
    metodo: pedido.metodo,
    rota: pedido.rota,
    status: pedido.status ?? 500,
    duracao_ms: Date.now() - pedido.inicio,
    causa,
    ...(typeof codigo === "string" && /^[A-Z0-9]{5,8}$/.test(codigo) ? { codigo } : {}),
  });
}
