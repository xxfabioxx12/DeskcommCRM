/**
 * Teto de UMA leitura de mídia por IA (transcrição ou visão), repetições do
 * provedor incluídas. Sem ele uma chamada passava de 11 min e a varredura de
 * linha presa (10 min, `drain.ts`) devolvia o evento para a fila com o handler
 * ainda rodando. Precisa ficar ABAIXO dela. 8 min, e não menos, porque há
 * transcrição que responde com sucesso depois de 5 min.
 */
export const LIMITE_DA_LEITURA_POR_IA_MS = 8 * 60_000;
