/**
 * DC-20261228-01: o ~1,0 s do histórico aparece fora da produção? Cada pedido sozinho e os
 * 12 de uma conversa aberta ao mesmo tempo, com o `Server-Timing` de cada um.
 */
import { criarMundo, type Mundo } from "./helpers/qa-dc28";
import { expect, test, type Page } from "./helpers/test";

const RODADAS = 30;
let mundo: Mundo;

test.afterAll(async () => {
  await mundo?.apagar();
});

type Amostra = { ms: number; status: number; etapas: Record<string, number> };

async function pedir(page: Page, url: string): Promise<Amostra> {
  const inicio = performance.now();
  const r = await page.request.get(url);
  await r.body();
  const etapas = Object.fromEntries(
    (r.headers()["server-timing"] ?? "")
      .split(", ")
      .filter(Boolean)
      .map((e) => [e.split(";dur=")[0]!, Number(e.split(";dur=")[1])]),
  );
  return { ms: performance.now() - inicio, status: r.status(), etapas };
}

const quantil = (v: number[], q: number) => {
  const o = [...v].sort((a, b) => a - b);
  return Math.round(o[Math.min(o.length - 1, Math.floor(q * o.length))] ?? 0);
};

function resumo(rotulo: string, a: Amostra[]) {
  const nomes = [...new Set(a.flatMap((x) => Object.keys(x.etapas)))];
  const etapas = nomes.map((n) => `${n}=${quantil(a.map((x) => x.etapas[n] ?? 0), 0.5)}`).join(" ");
  const status = [...new Set(a.map((x) => x.status))].join("/");
  console.log(
    `TEMPO | ${rotulo} | n=${a.length} | status ${status} | mediana ${quantil(a.map((x) => x.ms), 0.5)} ms | p95 ${quantil(a.map((x) => x.ms), 0.95)} ms | ${etapas}`,
  );
}

test("tempo por etapa, sozinho e com 12 juntos", async ({ browser }) => {
  test.setTimeout(600_000);
  mundo = await criarMundo();
  const conversa = await mundo.conversaNova("Comercial", "tempo");
  for (let i = 0; i < 60; i++) await mundo.receber("Comercial", conversa.telefone, `mensagem ${i} ${mundo.marca}`);
  for (let i = 0; i < 30; i++) await mundo.conversaNova("Comercial", `lista ${i}`);

  const c = `/api/v1/conversations/${conversa.id}`;
  const k = `/api/v1/contacts/${conversa.contato}`;
  const doze = [
    `${c}/messages`, c, `${c}/notes`, `${c}/participants`, `${c}/passagens`, `${c}/retention`,
    `${c}/draft-reply`, k, `${k}/crm-summary`, `${k}/carteira`, `${k}/compras`, `${k}/roteiros`,
  ];
  const nomeDe = (url: string) => url.replace(conversa.id, ":id").replace(conversa.contato, ":id");
  const outros = [["lista", "/api/v1/conversations"], ["contagens", "/api/v1/conversations/counts"]] as const;

  for (const papel of ["gerente", "comercial"] as const) {
    const page = await mundo.entrar(browser, papel);
    // Aquece a compilação e o cache de sessão: a primeira volta não conta.
    for (const url of doze) await pedir(page, url);

    const sozinho: Amostra[] = [];
    for (let i = 0; i < RODADAS; i++) sozinho.push(await pedir(page, doze[0]!));
    expect(sozinho.every((x) => x.status === 200)).toBe(true);
    resumo(`${papel} | messages sozinho`, sozinho);
    for (const [nome, url] of outros) {
      const a: Amostra[] = [];
      for (let i = 0; i < RODADAS; i++) a.push(await pedir(page, url));
      resumo(`${papel} | ${nome} sozinho`, a);
    }

    const juntos: Amostra[][] = doze.map(() => []);
    const rodada: Amostra[] = [];
    for (let i = 0; i < RODADAS; i++) {
      const inicio = performance.now();
      const todas = await Promise.all(doze.map((url) => pedir(page, url)));
      rodada.push({ ms: performance.now() - inicio, status: 200, etapas: {} });
      todas.forEach((x, j) => juntos[j]!.push(x));
    }
    doze.forEach((url, j) => resumo(`${papel} | 12 juntos | ${nomeDe(url)}`, juntos[j]!));
    resumo(`${papel} | 12 juntos | rodada inteira`, rodada);
    await page.context().close();
  }
});
