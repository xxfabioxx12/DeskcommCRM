/**
 * O período do painel de Links (fork NODZ), sempre no dia de São Paulo: "hoje"
 * é o dia de quem lê a tela. Sem banco aqui: a página e os testes usam a mesma conta.
 */
export const PERIODOS = [
  "hoje",
  "ontem",
  "7d",
  "15d",
  "30d",
  "mes",
  "mes_anterior",
  "tudo",
  "livre",
] as const;
export type Periodo = (typeof PERIODOS)[number];
export interface Intervalo {
  inicio: string | null;
  fim: string | null;
}
export interface PedidoDePeriodo {
  periodo: Periodo;
  /** Só no período livre: AAAA-MM-DD, os dois dias inclusive. */
  de?: string;
  ate?: string;
}

const DIA_MS = 86_400_000;
const DIA = /^\d{4}-\d{2}-\d{2}$/;

export function diaDeSaoPaulo(quando = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(quando);
}

// Brasil sem horário de verão desde 2019: meia-noite de SP = 03:00 UTC.
const meiaNoite = (dia: string) => new Date(`${dia}T03:00:00.000Z`);

function diaValido(v: string | undefined): v is string {
  if (!v || !DIA.test(v)) return false;
  const d = new Date(`${v}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

/** O que veio da URL vira um pedido possível: data torta ou invertida cai em "hoje". */
export function lerPeriodo(params: Record<string, string | undefined>): PedidoDePeriodo {
  const periodo = params.periodo as Periodo | undefined;
  if (!periodo || !PERIODOS.includes(periodo)) return { periodo: "hoje" };
  if (periodo !== "livre") return { periodo };
  const { de, ate } = params;
  if (!diaValido(de) || !diaValido(ate) || de > ate) return { periodo: "hoje" };
  return { periodo, de, ate };
}

export function intervaloDoPeriodo(pedido: PedidoDePeriodo, agora = new Date()): Intervalo {
  if (pedido.periodo === "tudo") return { inicio: null, fim: null };
  const dia = diaDeSaoPaulo(agora);
  const hoje = meiaNoite(dia);
  const menosDias = (n: number) => new Date(hoje.getTime() - n * DIA_MS).toISOString();
  const amanha = menosDias(-1);
  switch (pedido.periodo) {
    case "hoje":
      return { inicio: hoje.toISOString(), fim: amanha };
    case "ontem":
      return { inicio: menosDias(1), fim: hoje.toISOString() };
    case "7d":
      return { inicio: menosDias(6), fim: amanha };
    case "15d":
      return { inicio: menosDias(14), fim: amanha };
    case "30d":
      return { inicio: menosDias(29), fim: amanha };
    case "mes":
      return { inicio: meiaNoite(`${dia.slice(0, 7)}-01`).toISOString(), fim: amanha };
    case "mes_anterior": {
      const [ano, mes] = dia.split("-").map(Number) as [number, number];
      const anterior = new Date(Date.UTC(ano, mes - 2, 1)).toISOString().slice(0, 10);
      return {
        inicio: meiaNoite(anterior).toISOString(),
        fim: meiaNoite(`${dia.slice(0, 7)}-01`).toISOString(),
      };
    }
    case "livre":
      return {
        inicio: meiaNoite(pedido.de!).toISOString(),
        fim: new Date(meiaNoite(pedido.ate!).getTime() + DIA_MS).toISOString(),
      };
  }
}

/**
 * O mesmo tanto de dias, logo antes. Se o período ainda não acabou, o anterior
 * é cortado na mesma hora: hoje às 10h se compara com ontem até as 10h, senão
 * toda manhã pareceria uma queda. `null` = não há com o que comparar.
 */
export function intervaloAnterior(
  { inicio, fim }: Intervalo,
  agora = new Date(),
): Intervalo | null {
  if (!inicio || !fim) return null;
  const de = new Date(inicio).getTime();
  const ate = new Date(fim).getTime();
  if (de >= agora.getTime()) return null;
  const passo = ate - de;
  return {
    inicio: new Date(de - passo).toISOString(),
    fim: new Date(Math.min(ate, agora.getTime()) - passo).toISOString(),
  };
}

/** Um dia só se lê por hora; mais que isso, por dia. */
export function porHora({ inicio, fim }: Intervalo): boolean {
  return !!inicio && !!fim && new Date(fim).getTime() - new Date(inicio).getTime() <= DIA_MS;
}

/**
 * As marcas do eixo, com os vazios: dia sem clique aparece como zero. O futuro
 * fica de fora. No "todo o período" a linha começa no primeiro clique.
 */
export function marcasDoTempo(
  intervalo: Intervalo,
  existentes: string[],
  agora = new Date(),
): string[] {
  const passo = porHora(intervalo) ? DIA_MS / 24 : DIA_MS;
  const primeira = [...existentes].sort()[0];
  const inicio = intervalo.inicio
    ? new Date(intervalo.inicio).getTime()
    : primeira
      ? meiaNoite(primeira).getTime()
      : null;
  if (inicio === null) return [];
  const fim = Math.min(
    intervalo.fim ? new Date(intervalo.fim).getTime() : Infinity,
    agora.getTime(),
  );
  const marcas: string[] = [];
  for (let t = inicio; t < fim && marcas.length < 1100; t += passo) {
    const local = new Date(t - 3 * 3_600_000).toISOString();
    marcas.push(passo === DIA_MS ? local.slice(0, 10) : local.slice(0, 13));
  }
  return marcas;
}
