/**
 * O atendente cuida dos links e números do setor dele (fork NODZ): o comercial
 * não mexe no suporte. O dono do setor é o mesmo da Inbox (`recorte-do-setor`);
 * administrador não tem bloqueio nenhum. Contas puras: a leitura é de quem chama.
 */
import { setorDoNome } from "@/lib/inbox/recorte-do-setor";
import type { NumeroDoCrm } from "./numeros-do-rodizio";
import type { LinkComRodizio } from "./rodizio";

export interface RecorteDosLinks {
  /** Conexões de outro setor. */
  numeros: ReadonlySet<string>;
  /** Nomes de setor que só têm número de outros. */
  setores: ReadonlySet<string>;
}

export function recorteDosLinks(
  bloqueados: readonly string[],
  numeros: Pick<NumeroDoCrm, "id" | "display_name">[],
): RecorteDosLinks {
  const fora = new Set(bloqueados);
  const nomes = (lista: typeof numeros) =>
    lista.map((n) => setorDoNome(n.display_name)).filter((s) => s !== null);
  const meus = new Set(nomes(numeros.filter((n) => !fora.has(n.id))));
  return {
    // Só os números de hoje: o arquivado que ficou numa fila não tranca o link.
    numeros: new Set(numeros.filter((n) => fora.has(n.id)).map((n) => n.id)),
    setores: new Set(
      nomes(numeros.filter((n) => fora.has(n.id))).filter((setor) => !meus.has(setor)),
    ),
  };
}

export function linkDeOutroSetor(
  link: Pick<LinkComRodizio, "numeros"> & { setor?: string | null },
  recorte: RecorteDosLinks,
): boolean {
  return link.numeros.some((n) => recorte.numeros.has(n)) || recorte.setores.has(link.setor ?? "");
}
