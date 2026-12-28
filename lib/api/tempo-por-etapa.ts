/**
 * Cabeçalho `Server-Timing` das rotas do Inbox (DC-20261228-01): quanto cada etapa levou.
 *
 * Só sai nome desta lista e duração. Nada de id, usuário, central ou texto do banco.
 * Só vai na resposta 200: tempo de recusa (401/404) não vira pista.
 */

/** O proxy grava aqui a hora em que o pedido chegou (sempre sobrescreve o que vier de fora). */
export const CABECALHO_DA_CHEGADA = "x-dc-chegada";

export type Etapa =
  /** Da entrada no proxy até a rota começar: sessão no proxy e despacho do Next. */
  | "antes"
  /** Espera por uma volta do laço de eventos: fila dentro do processo do app. */
  | "fila"
  | "sessao"
  | "setor"
  | "consulta"
  | "nomes"
  | "total";

export interface Cronometro {
  medir<T>(etapa: Etapa, passo: () => PromiseLike<T> | T): Promise<T>;
  anexar<R extends Response>(resposta: R): R;
}

const agora = () => performance.now();

export async function cronometrar(req: Request): Promise<Cronometro> {
  const duracoes = new Map<Etapa, number>();
  const somar = (etapa: Etapa, ms: number) => duracoes.set(etapa, (duracoes.get(etapa) ?? 0) + ms);

  const chegada = Number(req.headers.get(CABECALHO_DA_CHEGADA));
  if (Number.isFinite(chegada) && chegada > 0) somar("antes", Math.max(0, Date.now() - chegada));

  const inicio = agora();
  await new Promise<void>((pronto) => setImmediate(pronto));
  somar("fila", agora() - inicio);

  return {
    async medir(etapa, passo) {
      const t = agora();
      try {
        return await passo();
      } finally {
        somar(etapa, agora() - t);
      }
    },
    anexar(resposta) {
      if (resposta.status === 200) {
        somar("total", agora() - inicio);
        resposta.headers.set(
          "Server-Timing",
          [...duracoes].map(([etapa, ms]) => `${etapa};dur=${ms.toFixed(1)}`).join(", "),
        );
      }
      return resposta;
    },
  };
}
