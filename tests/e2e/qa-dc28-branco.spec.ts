/**
 * DC-20261228-01: o Inbox prende sozinho? A = 60 cargas sem comando durante a carga (30 após troca
 * de central); B = as mesmas com evaluate/snapshot durante a carga; B2 = B com interceptação de
 * pedidos; C = folha de estilo atrasada e muda. Presa = documento não terminou em 20 s.
 */
import { expect, test, type BrowserContext, type Page, type Request } from "@playwright/test";

import { criarMundo, db, type Mundo } from "./helpers/qa-dc28";

const BASE = `http://localhost:${process.env.E2E_PORT ?? "3001"}`;
const INBOX = `${BASE}/app/inbox`;
const LIMITE = 20_000;
const pausa = (ms: number) => new Promise((r) => setTimeout(r, ms));
let mundo: Mundo;
let outra: string;

test.afterAll(async () => {
  await mundo?.apagar();
  if (outra) await db.from("organizations").delete().eq("id", outra);
});

/** Espera o PRÓXIMO documento do Inbox terminar, só ouvindo a rede (nenhum comando na página). */
function proximoDocumento(page: Page) {
  const inicio = Date.now();
  return new Promise<{ fim: "ok" | "falhou" | "presa"; ms: number; erro?: string }>((resolve) => {
    const e = (r: Request) => r.isNavigationRequest() && r.frame() === page.mainFrame() && r.url().startsWith(INBOX);
    const acabar = (fim: "ok" | "falhou" | "presa", erro?: string) => {
      clearTimeout(relogio);
      page.off("requestfinished", ok);
      page.off("requestfailed", falha);
      resolve({ fim, ms: Date.now() - inicio, erro });
    };
    const ok = (r: Request) => e(r) && acabar("ok");
    const falha = (r: Request) => e(r) && acabar("falhou", r.failure()?.errorText);
    const relogio = setTimeout(() => acabar("presa"), LIMITE);
    page.on("requestfinished", ok);
    page.on("requestfailed", falha);
  });
}

const estado = (page: Page) =>
  Promise.race([
    page.evaluate(() => ({
      readyState: document.readyState,
      corpo: !!document.body,
      dom: document.documentElement.outerHTML.length,
      documentoResponseEnd: Math.round((performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming).responseEnd),
      estilos: [...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')].map((l) => (l.sheet ? "ok" : "pendente")).join(","),
    })),
    pausa(5_000).then(() => "sem resposta"),
  ]).catch((e: Error) => `erro: ${e.message.split("\n")[0]}`);

async function cutucar(page: Page) {
  const fim = Date.now() + 1_500;
  let n = 0;
  while (Date.now() < fim && n < 12) {
    await page.evaluate(() => (document.body ? document.body.innerText.length : -1)).catch(() => null);
    if (n % 3 === 0) await page.locator("body").ariaSnapshot({ timeout: 500 }).catch(() => null);
    if (n % 5 === 0) await page.screenshot({ timeout: 1_000 }).catch(() => null);
    n++;
    await pausa(Math.random() * 120);
  }
}

test("o Inbox prende sozinho?", async ({ browser }) => {
  test.setTimeout(45 * 60_000);
  mundo = await criarMundo();
  for (let i = 0; i < 40; i++) await mundo.conversaNova(i % 2 ? "Comercial" : "Suporte", `carga${i}`);
  const slug = `qa-branco-${mundo.marca}`;
  const nova = await db.from("organizations").insert({ display_name: slug, legal_name: slug, slug, onboarded_at: new Date().toISOString() }).select("id").single();
  if (nova.error) throw new Error(nova.error.message);
  outra = nova.data.id as string;
  const vinculo = await db.from("user_organizations").insert({ organization_id: outra, user_id: mundo.usuarios.gerente.id, role: "manager", accepted_at: new Date().toISOString() });
  if (vinculo.error) throw new Error(vinculo.error.message);

  // Sessão do gerente sem o embrulho da suíte, que consulta a página durante a carga.
  const molde = await mundo.entrar(browser, "gerente");
  const sessao = await molde.context().storageState();
  await molde.context().close();

  const novoContexto = async (): Promise<[BrowserContext, Page]> => {
    const ctx = await browser.newContext({ storageState: sessao, viewport: { width: 1440, height: 900 }, baseURL: BASE });
    const page = await ctx.newPage();
    const primeira = proximoDocumento(page);
    await page.goto(INBOX, { waitUntil: "commit" });
    expect((await primeira).fim).toBe("ok");
    return [ctx, page];
  };

  for (const fase of ["A sem comando", "B com evaluate/snapshot", "B2 com interceptação e evaluate"]) {
    const [ctx, page] = await novoContexto();
    const comComando = !fase.startsWith("A");
    if (fase.startsWith("B2")) await page.route("**/*", (r) => (r.request().method() === "POST" && r.request().url().includes("presence") ? undefined : r.continue()));
    let central = mundo.org;
    const resultados: Array<{ i: number; como: string; fim: string; ms: number; erro?: string }> = [];
    const total = fase.startsWith("B2") ? 30 : 60;
    for (let i = 0; i < total; i++) {
      await pausa(1_500);
      const troca = i % 2 === 1;
      let carga;
      if (troca) {
        const alvo = central === mundo.org ? outra : mundo.org;
        await page.getByTestId("tenant-switcher").click({ timeout: 15_000 });
        carga = proximoDocumento(page);
        await page.getByTestId(`tenant-switcher-item-${alvo}`).click({ noWaitAfter: true, timeout: 15_000 });
        central = alvo;
      } else {
        carga = proximoDocumento(page);
        await page.goto(INBOX, { waitUntil: "commit" }).catch(() => null);
      }
      if (comComando) void cutucar(page);
      const r = await carga;
      resultados.push({ i, como: troca ? "troca" : "carga", ...r });
      if (r.fim !== "ok") {
        console.log(`[${fase}] ${i} ${r.fim} ${r.erro ?? ""} ${JSON.stringify(await estado(page))}`);
        await page.goto(INBOX, { waitUntil: "commit" }).catch(() => null);
        await pausa(5_000);
      }
    }
    const tempos = resultados.map((r) => r.ms).sort((a, b) => a - b);
    console.log(
      `[${fase}] cargas=${resultados.length} trocas=${resultados.filter((r) => r.como === "troca").length} ok=${resultados.filter((r) => r.fim === "ok").length} presas=${resultados.filter((r) => r.fim === "presa").length} falhas=${resultados.filter((r) => r.fim === "falhou").length} mediana_ms=${tempos[tempos.length >> 1]} max_ms=${tempos.at(-1)}`,
    );
    await ctx.close();
  }

  for (const [nome, atraso] of [["C estilo atrasado 8 s", 8_000], ["C estilo mudo", 0]] as const) {
    const [ctx0, p0] = await novoContexto();
    await ctx0.close();
    void p0;
    const ctx = await browser.newContext({ storageState: sessao, viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    await page.route("**/*.css", async (r) => {
      if (!atraso) return;
      await pausa(atraso);
      await r.continue().catch(() => null);
    });
    const carga = proximoDocumento(page);
    await page.goto(INBOX, { waitUntil: "commit" });
    await pausa(3_000);
    console.log(`[${nome}] aos 3 s ${JSON.stringify(await estado(page))}`);
    const r = await carga;
    await pausa(Math.max(0, 22_000 - r.ms));
    console.log(`[${nome}] documento=${r.fim} em ${r.ms} ms; aos 22 s ${JSON.stringify(await estado(page))}`);
    // Outro pedido do mesmo endereço, na mesma aba, enquanto o estilo não chega.
    const outro = await page.evaluate(async () => (await (await fetch(location.href)).text()).length).catch(() => -1);
    console.log(`[${nome}] outro pedido na mesma aba: ${outro} caracteres`);
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await ctx.close();
  }
});
