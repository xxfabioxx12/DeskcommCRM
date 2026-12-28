/** DC-20261228-01 · medição (não é teste): o que a lista do Inbox espera, com build de produção. */
import { criarMundo, itemDaLista, type Conversa, type Mundo } from "./helpers/qa-dc28";
import { test, expect, type Page } from "./helpers/test";

let mundo: Mundo;
const conversas: Conversa[] = [];

test.beforeAll(async () => {
  test.setTimeout(300_000);
  mundo = await criarMundo();
  for (let i = 0; i < 20; i++) conversas.push(await mundo.conversaNova("Comercial", `medida ${i}`));
});
test.afterAll(async () => {
  await mundo?.apagar();
});

const mediana = (v: number[]) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)] ?? -1;

async function medir(page: Page) {
  await page.goto("/app/inbox");
  await expect(page.locator("[data-conversation-id]").first()).toBeVisible({ timeout: 60_000 });
  return page.evaluate(() => {
    const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming;
    const rec = performance.getEntriesByType("resource") as PerformanceResourceTiming[];
    const js = rec.filter((r) => r.initiatorType === "script" || r.name.endsWith(".js"));
    const lista = rec.find((r) => /\/api\/v1\/conversations\?/.test(r.name));
    const fato = rec.find((r) => r.name.includes("/api/v1/ai/automatico-ativo"));
    const tarefas = (window as unknown as { __longas: number[] }).__longas ?? [];
    return {
      htmlPrimeiroByte: nav.responseStart,
      htmlCompleto: nav.responseEnd,
      domPronto: nav.domContentLoadedEventEnd,
      jsArquivos: js.length,
      jsTransferidoKB: js.reduce((s, r) => s + r.transferSize, 0) / 1024,
      jsComprimidoKB: js.reduce((s, r) => s + r.encodedBodySize, 0) / 1024,
      jsAbertoKB: js.reduce((s, r) => s + r.decodedBodySize, 0) / 1024,
      jsUltimoChegou: Math.max(0, ...js.filter((r) => !lista || r.startTime < lista.startTime).map((r) => r.responseEnd)),
      tarefasLongasMs: tarefas.reduce((s, n) => s + n, 0),
      fatoInicio: fato?.startTime ?? -1,
      fatoDuracao: fato?.duration ?? -1,
      listaPedida: lista?.startTime ?? -1,
      listaDuracao: lista?.duration ?? -1,
      apiAntesDaLista: rec
        .filter((r) => r.name.includes("/api/") && (!lista || r.startTime < lista.startTime))
        .map((r) => `${new URL(r.name).pathname.replace(/[0-9a-f-]{36}/g, ":id")} ${Math.round(r.startTime)}+${Math.round(r.duration)}`),
    };
  });
}

test("medir o que a lista do Inbox espera", async ({ browser }) => {
  test.setTimeout(600_000);
  for (const perfil of ["sem freio", "maquina 4x mais lenta e rede 10Mbps/40ms"]) {
    for (const cache of ["vazio", "cheio"]) {
      const amostras: Awaited<ReturnType<typeof medir>>[] = [];
      let page = await mundo.entrar(browser, "gerente");
      for (let i = 0; i < 5; i++) {
        const cdp = await page.context().newCDPSession(page);
        await cdp.send("Network.enable");
        if (cache === "vazio") await cdp.send("Network.clearBrowserCache");
        if (perfil !== "sem freio") {
          await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
          await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 40, downloadThroughput: 1_250_000, uploadThroughput: 625_000 });
        }
        if (i === 0) {
          await page.addInitScript(() => {
            const w = window as unknown as { __longas: number[] };
            w.__longas = [];
            new PerformanceObserver((l) => l.getEntries().forEach((e) => w.__longas.push(e.duration))).observe({ type: "longtask", buffered: true });
          });
          if (cache === "cheio") await medir(page);
        }
        const t0 = Date.now();
        const m = await medir(page);
        amostras.push({ ...m, itemNaTela: Date.now() - t0 } as typeof m);
        await cdp.detach();
      }
      const chaves = Object.keys(amostras[0]!).filter((k) => k !== "apiAntesDaLista") as (keyof (typeof amostras)[0])[];
      const resumo = Object.fromEntries(chaves.map((k) => [k, Math.round(mediana(amostras.map((a) => a[k] as number)))]));
      console.log(`MEDIDA ${JSON.stringify({ perfil, cache, ...resumo })}`);
      console.log(`API ${perfil} | ${cache} | ${JSON.stringify(amostras[2]!.apiAntesDaLista)}`);
      await page.context().close();
    }
  }
  expect(itemDaLista).toBeTruthy();
});
