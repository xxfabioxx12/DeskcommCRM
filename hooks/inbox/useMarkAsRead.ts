"use client";
import { useAuth } from "@/hooks/auth/AuthProvider";
import { useEffect, useRef } from "react";
import { useMutation, useQueryClient, type InfiniteData } from "@tanstack/react-query";
import {
  agendarAtualizacaoDasContagens,
  agendarRecargaDasConversas,
} from "@/hooks/inbox/recargaDasConversas";
import { apiClient } from "@/lib/api/client";

const DEBOUNCE_MS = 1500;

type Conversa = { id: string; unread_count_for_assignee?: number | null };
const lida = (c: Conversa): Conversa => ({ ...c, unread_count_for_assignee: 0 });

/**
 * Marca a conversa como lida após permanecer em foco (EPIC-03 S-03.10).
 * Só chama a API quando unread > 0 para evitar writes desnecessários.
 */
export function useMarkAsRead(conversationId: string | null, unread: number) {
  const { user } = useAuth();
  const readonly = user.support?.access_mode === "support_readonly";
  const qc = useQueryClient();
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const { mutate } = useMutation({
    mutationFn: (id: string) =>
      apiClient.post<{ data: unknown }>(`/api/v1/conversations/${id}/mark-read`, {}),
    onSuccess: (_data, id) => {
      // Zera na tela sem esperar o servidor; o resto vem na recarga agrupada.
      qc.setQueriesData<InfiniteData<{ data: Conversa[] }>>({ queryKey: ["conversations"] }, (lista) =>
        lista?.pages && {
          ...lista,
          pages: lista.pages.map((p) => ({ ...p, data: p.data.map((c) => (c.id === id ? lida(c) : c)) })),
        },
      );
      qc.setQueryData<Conversa>(["conversation", id], (c) => c && lida(c));
      agendarRecargaDasConversas(qc, { manterPaginas: true });
      // A família inteira `["conversation-counts", …]` (#998): o número do topo
      // e o da Fila acompanham, na janela das contagens.
      agendarAtualizacaoDasContagens(qc);
    },
  });

  useEffect(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }

    if (readonly || !conversationId || unread <= 0) return;

    timerRef.current = setTimeout(() => {
      mutate(conversationId);
    }, DEBOUNCE_MS);

    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [conversationId, unread, mutate, readonly]);
}
