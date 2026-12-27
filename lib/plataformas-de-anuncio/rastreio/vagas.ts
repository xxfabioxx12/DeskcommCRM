/** Deixa no máximo `teto` tarefas rodando ao mesmo tempo; as outras esperam em ordem de chegada. */
export function comTeto(teto: number): <T>(tarefa: () => Promise<T>) => Promise<T> {
  let livres = teto;
  const espera: (() => void)[] = [];
  return async (tarefa) => {
    if (livres > 0) livres--;
    else await new Promise<void>((entrar) => espera.push(entrar));
    try {
      return await tarefa();
    } finally {
      // Quem sai passa a vaga direto a quem espera; sem ninguém, ela volta a ficar livre.
      const proximo = espera.shift();
      if (proximo) proximo();
      else livres++;
    }
  };
}
