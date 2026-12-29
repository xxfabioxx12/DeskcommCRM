"use client";
import { useCallback } from "react";
import { useMutation, useQueryClient, type MutateOptions } from "@tanstack/react-query";
import type { z } from "zod";
import { apiClient } from "@/lib/api/client";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import type { Contact } from "@/lib/types/contacts";
import type { contactPatchSchemaDoPais } from "@/lib/schemas/contacts";
import { trocarTagsNaTela } from "@/lib/inbox/tags-na-tela";

type ContactPatch = z.output<ReturnType<typeof contactPatchSchemaDoPais>>;

/**
 * O id do contato viaja COM o pedido, preso no momento do clique (DC-20261228-02).
 * O React Query troca as funções de uma gravação em andamento pelas do último
 * desenho da tela: um `id` lido lá dentro pode já ser o de outro cliente.
 */
type Gravacao = { contato: string; patch: ContactPatch };
type Opcoes = MutateOptions<{ data: Contact }, Error, Gravacao, { desfazer: () => void } | undefined>;

export function useUpdateContact(id: string) {
  const qc = useQueryClient();
  const { mutate, mutateAsync, ...gravacao } = useMutation({
    mutationFn: async ({ contato, patch }: Gravacao) =>
      apiClient.patch<{ data: Contact }>(`/api/v1/contacts/${contato}`, patch),
    onMutate: async ({ contato, patch }: Gravacao) =>
      patch.tags ? { desfazer: await trocarTagsNaTela(qc, { contato }, patch.tags) } : undefined,
    onError: (err: Error, _gravacao, contexto) => {
      contexto?.desfazer();
      // A releitura diz o que o servidor de fato guardou.
      void qc.invalidateQueries({ queryKey: ["conversation"] });
      void qc.invalidateQueries({ queryKey: ["conversations"] });
      showApiError(err);
    },
    onSuccess: (_resposta, { contato }) => {
      qc.invalidateQueries({ queryKey: ["contact", contato] });
      qc.invalidateQueries({ queryKey: ["contacts"] });
      // O Inbox (CRMSidePanel) lê o contato via conversation.contacts, não via
      // ["contact", id] — sem isto, editar tags/nome do contato por aqui não
      // refletia na tela até trocar de conversa (parecia "não fez nada").
      qc.invalidateQueries({ queryKey: ["conversations"] });
      // Fora das páginas carregadas da lista o painel lê a conversa avulsa
      // (DC-20261228-02): sem isto a tag tirada continuava na tela.
      qc.invalidateQueries({ queryKey: ["conversation"] });
      // As tags do contato ALIMENTAM a lista de sugestões do editor
      // (`useContactTagVocabulary`, staleTime de 5min). Sem isto, a tag criada
      // digitando só virava sugestão para os outros contatos até cinco minutos
      // depois, e o chip recém-aplicado sumia da tela pelo filtro local, não
      // porque a lista tivesse sido relida. Sem `orgId`: casa por prefixo.
      qc.invalidateQueries({ queryKey: ["contact-tag-vocabulary"] });
    },
  });
  return {
    ...gravacao,
    mutate: useCallback(
      (patch: ContactPatch, opcoes?: Opcoes) => mutate({ contato: id, patch }, opcoes),
      [mutate, id],
    ),
    mutateAsync: useCallback(
      (patch: ContactPatch, opcoes?: Opcoes) => mutateAsync({ contato: id, patch }, opcoes),
      [mutateAsync, id],
    ),
  };
}
