/** DC-20261228-01 · medição (não é teste): voltar a conversa já carregada e "Carregar mais antigas". */
import { criarMundo, db, type Conversa, type Mundo } from "./helpers/qa-dc28";
import { test, expect, type Page } from "./helpers/test";

let mundo: Mundo;
const conversas: Conversa[] = [];

test.beforeAll(async () => {
  test.setTimeout(300_000);
  mundo = await criarMundo();
  for (let i = 0; i < 6; i++) {
    const c = await mundo.conversaNova("Comercial", `medida ${i}`);
    conversas.push(c);
    const inicio = Date.now() - 3_600_000;
    const { error } = await db.from("messages").insert(
      Array.from({ length: i === 0 ? 260 : 30 }, (_, n) => ({
        organization_id: mundo.org, contact_id: c.contato, conversation_id: c.id,
        channel_session_id: mundo.numeros.Comercial.id, direction: "inbound", type: "text",
        status: "received", sent_via: "ai", body: `antiga ${n} de ${i} ${mundo.marca}`,
        sent_at: new Date(inicio + n * 1_000).toISOString(),
      })),
    );
    if (error) throw new Error(error.message);
  }
});
test.afterAll(async () => {
  await mundo?.apagar();
});

const q = (v: number[], p: number) => {
  const a = [...v].sort((x, y) => x - y);
  return a.length ? Math.round(a[Math.ceil(p * a.length) - 1]!) : -1;
};

/** O mesmo método do medidor do QA: clique por eventos, espera a lista de balões mudar. */
async function voltar(page: Page, id: string) {
  return page.evaluate(async (id) => {
    const $$ = (s: string) => [...document.querySelectorAll<HTMLElement>(s)];
    const assinatura = () => $$('[data-testid="message-bubble"]').map((e) => e.textContent).join("|");
    const el = document.querySelector<HTMLElement>(`[data-conversation-id="${id}"]`)!;
    const antes = assinatura();
    performance.clearResourceTimings();
    const t0 = performance.now();
    for (const t of ["pointerdown", "mousedown", "pointerup", "mouseup"]) el.dispatchEvent(new MouseEvent(t, { bubbles: true, button: 0 }));
    el.click();
    while (!(assinatura() && assinatura() !== antes)) {
      if (performance.now() - t0 > 30_000) return null;
      await new Promise((r) => setTimeout(r, 16));
    }
    const tela = performance.now() - t0;
    const pedidos = performance.getEntriesByType("resource").filter((r) => r.name.includes("/api/") && r.startTime >= t0)
      .map((r) => new URL(r.name).pathname.replace(/[0-9a-f-]{36}/g, ":id"));
    return { tela, pedidos };
  }, id);
}

async function antigas(page: Page) {
  return page.evaluate(async () => {
    const n = () => document.querySelectorAll('[data-testid="message-bubble"]').length;
    const b = [...document.querySelectorAll("button")].find((e) => e.textContent?.trim() === "Carregar mais antigas");
    if (!b) return null;
    const longas: number[] = [];
    const ob = new PerformanceObserver((l) => l.getEntries().forEach((e) => longas.push(e.duration)));
    ob.observe({ type: "longtask" });
    performance.clearResourceTimings();
    const antes = n();
    const t0 = performance.now();
    b.click();
    while (n() <= antes) {
      if (performance.now() - t0 > 30_000) return null;
      await new Promise((r) => setTimeout(r, 16));
    }
    const fim = performance.now();
    await new Promise((r) => setTimeout(r, 100));
    ob.disconnect();
    const p = performance.getEntriesByType("resource").find((r) => r.name.includes("/messages") && r.name.includes("cursor=")) as PerformanceResourceTiming | undefined;
    return {
      tela: fim - t0, ateOPedido: p ? p.startTime - t0 : -1, pedido: p ? p.duration : -1,
      depoisDaResposta: p ? fim - p.responseEnd : -1, tarefasLongas: longas.reduce((s, d) => s + d, 0), baloes: n(),
    };
  });
}

test("medir voltar e antigas", async ({ browser }) => {
  test.setTimeout(600_000);
  for (const perfil of ["sem freio", "maquina 4x mais lenta", "api com 800 ms a mais"]) {
    const page = await mundo.entrar(browser, "gerente");
    await page.goto("/app/inbox?filter=all");
    await expect(page.locator(`[data-conversation-id="${conversas[0]!.id}"]`)).toBeVisible({ timeout: 60_000 });
    for (const c of [...conversas].reverse()) {
      await voltar(page, c.id);
      await page.waitForTimeout(1_500);
    }
    const cdp = await page.context().newCDPSession(page);
    if (perfil === "maquina 4x mais lenta") await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    if (perfil === "api com 800 ms a mais") {
      await page.route("**/api/v1/**", async (rota) => {
        await new Promise((r) => setTimeout(r, 800));
        await rota.fallback().catch(() => {});
      });
    }
    const voltas: number[] = [];
    let pedidos: string[] = [];
    for (let i = 0; i < 20; i++) {
      await page.waitForTimeout(1_500);
      const r = await voltar(page, conversas[1 + (i % 2)]!.id);
      if (r) { voltas.push(r.tela); pedidos = r.pedidos; }
    }
    console.log(`MEDIDA ${JSON.stringify({ o: "voltar", perfil, n: voltas.length, mediana: q(voltas, 0.5), p95: q(voltas, 0.95), pedidosAteATela: pedidos })}`);
    await voltar(page, conversas[0]!.id);
    await page.waitForTimeout(3_000);
    const paginas = [];
    for (let i = 0; i < 4; i++) {
      const r = await antigas(page);
      if (!r) break;
      paginas.push(r);
      await page.waitForTimeout(1_500);
    }
    console.log(`MEDIDA ${JSON.stringify({ o: "antigas", perfil, paginas: paginas.map((p) => Object.fromEntries(Object.entries(p).map(([k, v]) => [k, Math.round(v)]))) })}`);
    await page.context().close();
  }
});
