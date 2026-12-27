/** Os cliques em CSV (fork NODZ, migration 9029). Contas puras. */
import { neutralizarFormula } from "@/lib/csv/neutralizar-formula";
import type { LinkComRodizio } from "./rodizio";
import type { AcessoAoVivo } from "./rotacao";

const CAMPOS: [string, (a: AcessoAoVivo, l: LinkComRodizio | undefined) => string | null][] = [
  ["data_hora_brasilia", (a) => horaDeBrasilia(a.criado_em)],
  ["id_do_clique", (a) => a.id],
  ["tipo", (a) => a.tipo],
  ["resultado", (a) => a.resultado],
  ["link", (_, l) => l?.name ?? null],
  ["endereco", (_, l) => (l ? `/r/${l.slug}` : null)],
  ["setor", (_, l) => l?.setor ?? null],
  ["produto", (_, l) => l?.produto ?? null],
  ["numero", (a) => a.telefone],
  ["origem", (a) => a.origem ?? "desconhecida"],
  ["utm_source", (a) => a.utm_source],
  ["utm_medium", (a) => a.utm_medium],
  ["utm_campaign", (a) => a.utm_campaign],
  ["utm_content", (a) => a.utm_content],
  ["utm_term", (a) => a.utm_term],
  ["utm_id", (a) => a.utm_id],
  ["gclid", (a) => a.ids.gclid ?? null],
  ["gbraid", (a) => a.ids.gbraid ?? null],
  ["wbraid", (a) => a.ids.wbraid ?? null],
  ["fbclid", (a) => a.ids.fbclid ?? null],
  ["veio_de", (a) => a.referencia],
  ["dispositivo", (a) => a.dispositivo],
  ["sistema", (a) => a.sistema],
  ["navegador", (a) => a.navegador],
  ["pais", (a) => a.pais],
  ["estado", (a) => a.estado],
  ["cidade", (a) => a.cidade],
  [
    "conversa",
    (a) =>
      !a.conversation_id
        ? "não identificada"
        : a.conversa_prova === "codigo"
          ? "confirmada"
          : "estimada",
  ],
];

export function horaDeBrasilia(iso: string): string {
  return new Date(iso).toLocaleString("sv-SE", { timeZone: "America/Sao_Paulo" });
}

function celula(valor: string | null): string {
  if (!valor) return "";
  const s = neutralizarFormula(valor);
  return /[",;\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export const COLUNAS_DO_RELATORIO = CAMPOS.map(([nome]) => nome).join(",");

export function linhasDoRelatorio(acessos: AcessoAoVivo[], links: LinkComRodizio[]): string[] {
  const porId = new Map(links.map((l) => [l.id, l]));
  return acessos.map((a) =>
    CAMPOS.map(([, ler]) => celula(ler(a, porId.get(a.link_id)))).join(","),
  );
}
