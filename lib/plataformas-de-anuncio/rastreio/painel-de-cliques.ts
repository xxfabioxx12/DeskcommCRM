/**
 * Os números do painel de cliques (fork NODZ, migration 9026). O banco devolve
 * as somas por link; aqui elas viram o que a tela mostra, já com o filtro de
 * setor e produto. Só CLIQUES: conversa e venda vêm de `metricasDoRodizio`.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import type { LinkComRodizio } from "./rodizio";
import { porHora, type Intervalo } from "./periodo";

export interface CliquesDoPeriodo {
  tempo: { link_id: string; quando: string; cliques: number }[];
  /** `telefone` nulo: destino fixo, ou clique anterior à 9026, que não guardava o número. */
  numero: { link_id: string; telefone: string | null; cliques: number }[];
  origem: {
    link_id: string;
    source: string | null;
    medium: string | null;
    campaign: string | null;
    cliques: number;
  }[];
}

export async function cliquesDoPeriodo(
  admin: SupabaseClient,
  org: string,
  intervalo: Intervalo,
): Promise<CliquesDoPeriodo> {
  const { data, error } = await admin.rpc("fn_painel_de_cliques", {
    p_org: org,
    p_inicio: intervalo.inicio,
    p_fim: intervalo.fim,
    p_por_hora: porHora(intervalo),
  });
  if (error || !data) throw new Error("Não foi possível ler os cliques.");
  return data as CliquesDoPeriodo;
}

export interface Fatia {
  chave: string;
  cliques: number;
  anterior: number;
}
type LinkDoResumo = Pick<
  LinkComRodizio,
  "id" | "name" | "setor" | "produto" | "enabled" | "destino_url"
>;

const somar = <T extends { cliques: number }>(linhas: T[], chave: (l: T) => string) => {
  const mapa = new Map<string, number>();
  for (const l of linhas) mapa.set(chave(l), (mapa.get(chave(l)) ?? 0) + l.cliques);
  return mapa;
};

function fatias(atual: Map<string, number>, antes: Map<string, number>): Fatia[] {
  return [...new Set([...atual.keys(), ...antes.keys()])]
    .map((chave) => ({ chave, cliques: atual.get(chave) ?? 0, anterior: antes.get(chave) ?? 0 }))
    .sort(
      (a, b) => b.cliques - a.cliques || b.anterior - a.anterior || a.chave.localeCompare(b.chave),
    );
}

export const SEM_NOME = "";
/** Chaves de quem não é telefone na soma por número. */
export const DESTINO_FIXO = "fixo";
export const NUMERO_NAO_REGISTRADO = "sem";

/** Tudo o que a aba de cliques mostra, para os links que passaram no filtro. */
export function resumirCliques(
  links: LinkDoResumo[],
  atual: CliquesDoPeriodo,
  anterior: CliquesDoPeriodo | null,
  marcas: string[],
) {
  const porId = new Map(links.map((l) => [l.id, l]));
  const meus = <T extends { link_id: string }>(linhas: T[] | undefined) =>
    (linhas ?? []).filter((l) => porId.has(l.link_id));
  const agora = meus(atual.tempo);
  const antes = meus(anterior?.tempo);
  const total = (linhas: { cliques: number }[]) => linhas.reduce((s, l) => s + l.cliques, 0);
  const por = (chave: (l: { link_id: string }) => string) =>
    fatias(somar(agora, chave), somar(antes, chave));
  const doNumero = (l: { link_id: string; telefone: string | null }) =>
    l.telefone ?? (porId.get(l.link_id)!.destino_url ? DESTINO_FIXO : NUMERO_NAO_REGISTRADO);
  const quando = somar(agora, (l) => l.quando);
  const comClique = new Set(agora.map((l) => l.link_id));

  return {
    total: total(agora),
    anterior: anterior ? total(antes) : null,
    porLink: por((l) => l.link_id),
    porSetor: por((l) => porId.get(l.link_id)!.setor ?? SEM_NOME),
    porProduto: por((l) => porId.get(l.link_id)!.produto ?? SEM_NOME),
    porNumero: fatias(somar(meus(atual.numero), doNumero), somar(meus(anterior?.numero), doNumero)),
    evolucao: marcas.map((m) => ({ quando: m, cliques: quando.get(m) ?? 0 })),
    semAcesso: links.filter((l) => l.enabled && !comClique.has(l.id)),
    origens: [
      ...somar(meus(atual.origem), (l) =>
        JSON.stringify([l.source ?? "", l.medium ?? "", l.campaign ?? ""]),
      ),
    ]
      .map(([chave, cliques]) => {
        const [source, medium, campaign] = JSON.parse(chave) as [string, string, string];
        return { source, medium, campaign, cliques };
      })
      .sort((a, b) => b.cliques - a.cliques),
  };
}
export type ResumoDeCliques = ReturnType<typeof resumirCliques>;

/** Variação em %, inteira. `null` quando não há base: de zero para algo não é porcentagem. */
export function variacao(cliques: number, anterior: number | null): number | null {
  if (!anterior) return null;
  return Math.round(((cliques - anterior) / anterior) * 100);
}
