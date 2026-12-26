/**
 * Telefones digitados à mão no painel de Links (fork NODZ, migration 9019).
 *
 * O que sai daqui vai direto para o `wa.me`: um número lido errado manda o
 * cliente para um desconhecido. Por isso o que não dá para ler com certeza
 * volta em `invalidos` e a tela não salva, em vez de adivinhar.
 */
export interface AvulsosLidos {
  /** Só dígitos, com o código do país, sem repetição. */
  numeros: string[];
  /** Os trechos recusados, como a pessoa digitou. */
  invalidos: string[];
}

/** Com `+` (ou `00`) o país é o que foi escrito; sem ele, é do Brasil e precisa do DDD. */
function lerUm(texto: string): string | null {
  if (/[^\d\s()+.-]/.test(texto)) return null;
  const digitos = texto.replace(/\D/g, "");
  const internacional = texto.startsWith("+") || digitos.startsWith("00");
  if (internacional) {
    const numero = digitos.replace(/^00/, "");
    if (numero.startsWith("55")) return doBrasil(numero.slice(2));
    return /^[1-9]\d{7,14}$/.test(numero) ? numero : null;
  }
  const semZero = digitos.replace(/^0/, "");
  const comPais = semZero.length >= 12 && semZero.startsWith("55");
  return doBrasil(comPais ? semZero.slice(2) : semZero);
}

/** DDD (dois dígitos, nunca com zero) mais fixo de 8 ou celular de 9 dígitos. */
function doBrasil(numero: string): string | null {
  return /^[1-9]{2}(9\d{8}|\d{8})$/.test(numero) ? `55${numero}` : null;
}

/** Um telefone por linha, vírgula ou ponto e vírgula. */
export function lerAvulsos(texto: string): AvulsosLidos {
  const numeros = new Set<string>();
  const invalidos: string[] = [];
  for (const trecho of texto.split(/[\n,;]+/).map((v) => v.trim())) {
    if (!trecho) continue;
    const lido = lerUm(trecho);
    if (lido) numeros.add(lido);
    else invalidos.push(trecho);
  }
  return { numeros: [...numeros], invalidos };
}
