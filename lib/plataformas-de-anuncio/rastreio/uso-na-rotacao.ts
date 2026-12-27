/**
 * Quais links e grupos de rotação dependem de um número (fork NODZ). A tela de
 * Conexões mostra antes de desconectar ou remover, e a rota de remoção confere de
 * novo: as duas usam esta conta.
 */
import type { EstadoDaRotacao } from "./rotacao";

export interface UsoDoNumero {
  grupo_id: string;
  grupo: string;
  /** Só os links ligados: desligado não recebe clique. */
  links: { nome: string; slug: string }[];
  /** Quantos OUTROS números do grupo podem receber clique agora. */
  outros_disponiveis: number;
}

export function usoDoNumero(
  estado: Pick<EstadoDaRotacao, "grupos">,
  numeroId: string,
): UsoDoNumero[] {
  return estado.grupos.flatMap((g) => {
    const meu = g.numeros.find((n) => n.numero_id === numeroId);
    if (!meu) return [];
    return [
      {
        grupo_id: g.id,
        grupo: g.nome,
        links: g.links.filter((l) => l.ativo).map(({ nome, slug }) => ({ nome, slug })),
        outros_disponiveis: g.numeros.filter((n) => n !== meu && n.disponivel).length,
      },
    ];
  });
}

/** Os grupos em que, sem este número, quem clica cai na página de contingência. */
export const gruposQueFicamSemNumero = (uso: readonly UsoDoNumero[]) =>
  uso.filter((u) => u.links.length > 0 && u.outros_disponiveis === 0);
