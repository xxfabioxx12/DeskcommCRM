"use client";

import { useCallback, useContext, useSyncExternalStore } from "react";
import { QueryClientContext } from "@tanstack/react-query";

import { FalhaDoBloco } from "@/components/feedback/FalhaDoBloco";
import { useT } from "@/hooks/i18n/useT";
import { ehRecusaDeAcesso } from "@/lib/api/recusa-de-acesso";

/**
 * Os cartões de passagem somem da conversa quando a leitura falha. Só OBSERVA a
 * consulta de `usePassagensDaConversa` no cache: não dispara pedido próprio.
 */
export function FalhaDasPassagens({ conversationId }: { conversationId: string }) {
  const t = useT();
  // Pelo contexto, e não `useQueryClient`: sem cache não há o que observar (nem o que quebrar).
  const qc = useContext(QueryClientContext);
  const assinar = useCallback((avisar: () => void) => qc?.getQueryCache().subscribe(avisar) ?? (() => {}), [qc]);
  const ler = () => qc?.getQueryState(["passagens", conversationId]);
  const estado = useSyncExternalStore(assinar, ler, () => undefined);
  if (!qc || estado?.status !== "error" || ehRecusaDeAcesso(estado.error)) return null;
  return (
    <FalhaDoBloco
      testid="falha-das-passagens"
      className="mx-4 my-1"
      mensagem={t("Não foi possível carregar os avisos de passagem desta conversa.")}
      desatualizado={estado.data !== undefined}
      onTentar={() => void qc.refetchQueries({ queryKey: ["passagens", conversationId], exact: true })}
    />
  );
}
