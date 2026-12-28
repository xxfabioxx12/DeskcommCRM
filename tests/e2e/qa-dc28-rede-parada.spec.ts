/** DC-20261228-01 · diagnóstico (não é teste): clique com a rede parada e pedidos por minuto. */
import { balao, criarMundo, itemDaLista, type Conversa, type Mundo } from "./helpers/qa-dc28";
import { test, expect, type Page, type Route } from "./helpers/test";

let mundo: Mundo;
const c: Conversa[] = [];
test.beforeAll(async () => {
  test.setTimeout(300_000);
  mundo = await criarMundo();
  for (let i = 0; i < 4; i++) c.push(await mundo.conversaNova("Comercial", `parada ${i}`));
});
test.afterAll(async () => {
  await mundo?.apagar();
});

const caminho = (u: string) => new URL(u).pathname.replace(/[0-9a-f-]{36}/g, ":id") + (u.includes("_rsc=") ? " (_rsc)" : "");
const diz = (o: unknown) => console.log(`MEDIDA ${JSON.stringify(o)}`);

async function rede(page: Page) {
  const presos: Route[] = [];
  const rotas: string[] = [];
  let parada = false;
  await page.route("**/*", async (r) => {
    if (!parada) return r.fallback();
    rotas.push(caminho(r.request().url()));
    presos.push(r);
  });
  return {
    rotas,
    parar: () => { parada = true; },
    voltar: async () => {
      parada = false;
      for (const r of presos.splice(0)) await r.fallback().catch(() => {});
    },
  };
}

async function estado(page: Page) {
  return page.evaluate(() => {
    const visto = (s: string) => [...document.querySelectorAll<HTMLElement>(s)].some((e) => e.checkVisibility({ visibilityProperty: true }));
    return {
      url: location.pathname + location.search.replace(/[0-9a-f-]{36}/g, ":id"),
      marcada: document.querySelector('[aria-current="true"][data-conversation-id]')?.getAttribute("data-conversation-id")?.slice(-4) ?? null,
      esqueleto: visto('[data-testid="chat-thread"] .animate-pulse'),
      avisoDemora: document.body.innerText.includes("As mensagens estão demorando"),
      erroChat: document.body.innerText.includes("Erro ao carregar mensagens."),
      listaDesatualizada: visto('[data-testid="lista-desatualizada"]'),
      menuCarregando: visto('nav [role="progressbar"]'),
      baloes: [...document.querySelectorAll('[data-testid="message-bubble"]')].map((e) => e.textContent?.match(/parada \d/)?.[0] ?? "?"),
    };
  });
}

async function clicar(page: Page, id: string) {
  return page.evaluate(async (id) => {
    const el = document.querySelector<HTMLElement>(`[data-conversation-id="${id}"]`);
    if (!el) return { semItem: true };
    const t0 = performance.now();
    el.click();
    while (el.getAttribute("aria-current") !== "true") {
      if (performance.now() - t0 > 30_000) return { marcouMs: null };
      await new Promise((r) => setTimeout(r, 5));
    }
    return { marcouMs: Math.round(performance.now() - t0) };
  }, id);
}

for (const largura of [1440, 375]) {
  for (const cenario of ["conversa", "depois-do-menu", "depois-da-aba"]) {
    test(`${largura} ${cenario}`, async ({ browser }) => {
      test.setTimeout(240_000);
      const page = await mundo.entrar(browser, "gerente");
      await page.setViewportSize({ width: largura, height: 812 });
      const r = await rede(page);
      await page.goto("/app/inbox?filter=all");
      await expect(itemDaLista(page, c[0]!.id)).toBeVisible({ timeout: 60_000 });
      await itemDaLista(page, c[0]!.id).click();
      await expect(balao(page, c[0]!.texto)).toBeVisible();
      if (largura === 375) await page.getByRole("button", { name: "Conversas" }).click();
      await page.waitForTimeout(3_000);
      r.parar();
      const passo: Record<string, unknown> = { largura, cenario };
      if (cenario === "depois-do-menu") {
        const link = page.locator('nav a[href^="/app/"]:not([href^="/app/inbox"])').filter({ visible: true }).first();
        await link.click({ noWaitAfter: true });
        await page.waitForTimeout(1_000);
        passo.menu = await estado(page);
      }
      if (cenario === "depois-da-aba") {
        await page.getByRole("tab", { name: /^Fila/ }).click({ noWaitAfter: true });
        await page.waitForTimeout(1_000);
        passo.aba = { ativa: await page.getByRole("tab", { name: /^Fila/ }).getAttribute("data-state"), ...(await estado(page)) };
      }
      passo.clique1 = await clicar(page, c[1]!.id);
      await page.waitForTimeout(200);
      passo.em200ms = await estado(page);
      await page.waitForTimeout(4_800);
      passo.em5s = await estado(page);
      await page.waitForTimeout(30_000);
      passo.em35s = await estado(page);
      if (largura === 375) {
        await page.getByRole("button", { name: "Conversas" }).click({ timeout: 5_000 }).catch(() => {});
        await page.waitForTimeout(500);
      }
      passo.clique2 = await clicar(page, c[2]!.id);
      await page.waitForTimeout(5_000);
      passo.segundaEm5s = await estado(page);
      passo.presos = Object.entries(r.rotas.reduce<Record<string, number>>((a, k) => ((a[k] = (a[k] ?? 0) + 1), a), {}));
      await r.voltar();
      await page.waitForTimeout(20_000);
      passo.redeVoltou20s = await estado(page);
      diz(passo);
      await page.context().close();
    });
  }
}

test("pedidos por minuto com o Inbox aberto", async ({ browser }) => {
  test.setTimeout(400_000);
  const page = await mundo.entrar(browser, "gerente");
  await page.goto("/app/inbox?filter=all");
  await itemDaLista(page, c[0]!.id).click();
  await expect(balao(page, c[0]!.texto)).toBeVisible();
  await page.waitForTimeout(20_000);
  const pedidos: Record<string, number[]> = {};
  const t0 = Date.now();
  page.on("request", (q) => {
    const u = q.url();
    if (u.includes("/api/") || u.includes("_rsc=") || u.includes("/rest/v1/") || u.includes("/auth/v1/"))
      (pedidos[`${q.method()} ${caminho(u)}`] ??= []).push(Math.round((Date.now() - t0) / 1000));
  });
  await page.waitForTimeout(240_000);
  diz({ o: "por-minuto", janelaSegundos: 240, rotas: Object.entries(pedidos).map(([k, v]) => [k, +(v.length / 4).toFixed(2), v.slice(0, 12)]) });
  await page.context().close();
});
