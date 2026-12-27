// O que as abas de Links e Rotatividade usam em comum (fork NODZ).
import { useQuery } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";
import type { Idioma } from "@/lib/i18n/idiomas";
import type { PedidoDePeriodo } from "@/lib/plataformas-de-anuncio/rastreio/periodo";
import type {
  EstadoDaRotacao,
  Filtros,
  NumeroDaRotacao,
  RespostaDoTrafego,
} from "@/lib/plataformas-de-anuncio/rastreio/rotacao";

export type Tradutor = (v: string) => string;

export const SELETOR = "h-10 rounded-md border bg-background px-3 text-sm";

/** As centrais que a operação acompanha; as que existirem a mais entram depois. */
export const CENTRAIS = ["Comercial", "Suporte", "Área de membros", "Lives"];

/** +55 51 99999-0001 para ler; número de outro país fica como está. */
export function telefoneLegivel(digitos: string): string {
  const br = /^55(\d{2})(\d{4,5})(\d{4})$/.exec(digitos);
  return br ? `+55 ${br[1]} ${br[2]}-${br[3]}` : `+${digitos}`;
}

export function nomeDoNumero(n: Pick<NumeroDaRotacao, "nome" | "telefone">, t: Tradutor): string {
  return n.nome ?? (n.telefone ? telefoneLegivel(n.telefone) : t("Sem telefone"));
}

/** Telefone → nome para ler, de todos os grupos. */
export function nomesPorTelefone(estado: EstadoDaRotacao | undefined, t: Tradutor) {
  return new Map(
    (estado?.grupos ?? []).flatMap((g) =>
      g.numeros.flatMap((n) => (n.telefone ? [[n.telefone, nomeDoNumero(n, t)] as const] : [])),
    ),
  );
}

export function haQuanto(quando: string | null, agora: string, t: Tradutor): string {
  if (!quando) return "—";
  const s = Math.max(0, Math.round((Date.parse(agora) - Date.parse(quando)) / 1000));
  if (s < 60) return t("agora há pouco");
  const min = Math.floor(s / 60);
  const h = Math.floor(min / 60);
  if (min < 60) return t("há {n} min").replace("{n}", String(min));
  if (h < 48) return t("há {n} h").replace("{n}", String(h));
  return t("há {n} dias").replace("{n}", String(Math.floor(h / 24)));
}

export function horario(iso: string, idioma: Idioma, comSegundos = false): string {
  return new Date(iso).toLocaleString(idioma, {
    timeZone: "America/Sao_Paulo",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    ...(comSegundos ? { second: "2-digit" } : {}),
  });
}

/** Relê a fila a cada 5 s, só com a aba do navegador à vista. */
export function useRotacao(inicial?: EstadoDaRotacao | null) {
  return useQuery({
    queryKey: ["links", "rotacao"],
    queryFn: async () =>
      (await apiClient.get<{ data: EstadoDaRotacao }>("/api/v1/links/rotacao")).data,
    initialData: inicial ?? undefined,
    refetchInterval: 5_000,
    refetchIntervalInBackground: false,
    staleTime: 0,
  });
}

export function buscaDoPeriodo({ periodo, de, ate }: PedidoDePeriodo): URLSearchParams {
  const q = new URLSearchParams({ periodo });
  if (periodo === "livre" && de && ate) {
    q.set("de", de);
    q.set("ate", ate);
  }
  return q;
}

export function useTrafego(pedido: PedidoDePeriodo, filtros: Filtros, tudo: boolean) {
  const q = buscaDoPeriodo(pedido);
  for (const [k, v] of Object.entries(filtros)) q.set(k, v);
  if (tudo) q.set("tudo", "1");
  const busca = q.toString();
  return useQuery({
    queryKey: ["links", "trafego", busca],
    queryFn: async () =>
      (await apiClient.get<{ data: RespostaDoTrafego }>(`/api/v1/links/trafego?${busca}`)).data,
    refetchInterval: 60_000,
    // Trocar o filtro não apaga a tela enquanto o novo chega.
    placeholderData: (anterior) => anterior,
  });
}
