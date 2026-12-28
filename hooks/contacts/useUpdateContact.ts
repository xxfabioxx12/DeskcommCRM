"use client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { z } from "zod";
import { apiClient } from "@/lib/api/client";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import type { Contact } from "@/lib/types/contacts";
import type { contactPatchSchemaDoPais } from "@/lib/schemas/contacts";
import { trocarTagsNaTela } from "@/lib/inbox/tags-na-tela";

type ContactPatch = z.output<ReturnType<typeof contactPatchSchemaDoPais>>;

export function useUpdateContact(id: string) {
  const qc = useQueryClient();
  return useMutation({
    // Duas gravações do mesmo contato nunca correm juntas: a última é a que fica.
    scope: { id: `contato:${id}` },
    mutationFn: async (patch: ContactPatch) =>
      apiClient.patch<{ data: Contact }>(`/api/v1/contacts/${id}`, patch),
    onMutate: async (patch: ContactPatch) =>
      patch.tags ? { desfazer: await trocarTagsNaTela(qc, { contato: id }, patch.tags) } : undefined,
    onError: (err, _patch, contexto) => {
      contexto?.desfazer();
      // A releitura diz o que o servidor de fato guardou.
      void qc.invalidateQueries({ queryKey: ["conversation"] });
      void qc.invalidateQueries({ queryKey: ["conversations"] });
      showApiError(err);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["contact", id] });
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
}
