/**
 * DC-20261228-02: a tag tirada sai da tela no clique, em TODA cópia que o Inbox
 * guarda: as páginas da lista e a conversa lida avulsa (`["conversation", id]`,
 * usada quando ela não está na lista, como logo depois de assumir na Fila).
 */
import type { QueryClient } from "@tanstack/react-query";

type Linha = { id?: string; tags?: string[] | null; contacts?: { id?: string; tags?: string[] | null } | null };
type Dado = Linha | { pages: Array<{ data: Linha[] }> } | undefined;

const CHAVES = [["conversations"], ["conversation"]] as const;

function emCadaLinha(dado: Dado, f: (l: Linha) => Linha): Dado {
  if (!dado) return dado;
  if ("pages" in dado) return { ...dado, pages: dado.pages.map((p) => ({ ...p, data: p.data.map(f) })) };
  return f(dado);
}

export type AlvoDasTags = { contato: string } | { conversa: string };

/** Troca as tags nas telas abertas e devolve como desfazer (se a gravação falhar). */
export async function trocarTagsNaTela(qc: QueryClient, alvo: AlvoDasTags, tags: string[]): Promise<() => void> {
  // Uma releitura que já estava no ar traria a lista antiga por cima.
  await Promise.all(CHAVES.map((queryKey) => qc.cancelQueries({ queryKey })));
  let antes: string[] | undefined;
  const escrever = (novas: string[]) => (l: Linha): Linha => {
    if ("conversa" in alvo) {
      if (l.id !== alvo.conversa) return l;
      antes ??= l.tags ?? [];
      return { ...l, tags: novas };
    }
    if (l.contacts?.id !== alvo.contato) return l;
    antes ??= l.contacts.tags ?? [];
    return { ...l, contacts: { ...l.contacts, tags: novas } };
  };
  const aplicar = (novas: string[]) => {
    for (const queryKey of CHAVES) qc.setQueriesData<Dado>({ queryKey }, (d) => emCadaLinha(d, escrever(novas)));
  };
  aplicar(tags);
  const anteriores = antes;
  return () => {
    if (anteriores) aplicar(anteriores);
  };
}
