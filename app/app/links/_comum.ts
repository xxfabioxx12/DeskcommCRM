// O que as abas do painel de Links usam em comum (fork NODZ).
import type { NumeroDoCrm } from "@/lib/plataformas-de-anuncio/rastreio/numeros-do-rodizio";

export type NumeroDoPainel = NumeroDoCrm;
export type Tradutor = (v: string) => string;

export const SELETOR = "h-10 rounded-md border bg-background px-3 text-sm";

/** As centrais que a operação acompanha; as que existirem a mais entram depois. */
export const CENTRAIS = ["Comercial", "Suporte", "Área de membros", "Lives"];

export function nomeDoNumero(n: NumeroDoPainel | undefined): string {
  if (!n) return "Número removido";
  const final = n.phone_number?.replace(/\D/g, "").slice(-4);
  if (n.display_name) return n.display_name;
  return final ? `…${final}` : "Sem telefone";
}

/** "Comercial · 1509" é do Comercial: a mesma regra de `setorDoNome`, que é do servidor. */
export function setorDoNumero(n: NumeroDoPainel): string | null {
  const [setor, final] = n.display_name?.split(" · ") ?? [];
  return setor && final ? setor.trim() : null;
}

/** +55 51 99999-0001 para ler; número de outro país fica como está. */
export function telefoneLegivel(digitos: string): string {
  const br = /^55(\d{2})(\d{4,5})(\d{4})$/.exec(digitos);
  return br ? `+55 ${br[1]} ${br[2]}-${br[3]}` : `+${digitos}`;
}
