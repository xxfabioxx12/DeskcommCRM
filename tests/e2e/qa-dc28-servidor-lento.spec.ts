/**
 * DC-20261228-01 · QA: servidor lento ou com erro simulado no navegador.
 * Descrevem o comportamento ESPERADO depois da correção: reprovam na base.
 */
import { balao, criarMundo, db, itemDaLista, type Conversa, type Mundo } from "./helpers/qa-dc28";
import { test, expect, type Page } from "./helpers/test";

let mundo: Mundo;
let longa: Conversa, outra: Conversa;

test.beforeAll(async () => {
  test.setTimeout(180_000);
  mundo = await criarMundo();
  longa = await mundo.conversaNova("Comercial", "historico longo");
  outra = await mundo.conversaNova("Comercial", "outra conversa");
  const inicio = Date.now() - 3_600_000;
  const antigas = Array.from({ length: 70 }, (_, i) => ({
    organization_id: mundo.org,
    contact_id: longa.contato,
    conversation_id: longa.id,
    channel_session_id: mundo.numeros.Comercial.id,
    direction: "inbound",
    type: "text",
    status: "received",
    sent_via: "ai",
    body: `antiga ${i} ${mundo.marca}`,
    sent_at: new Date(inicio + i * 1_000).toISOString(),
  }));
  const { error } = await db.from("messages").insert(antigas);
  if (error) throw new Error(error.message);
});

test.afterAll(async () => {
  await mundo?.apagar();
});

const mensagensDe = (id: string) => new RegExp(`/api/v1/conversations/${id}/messages`);
const fora = { status: 503, contentType: "application/json", body: JSON.stringify({ error: { code: "upstream_unavailable", message: "simulado" } }) };

/** Atrasa só o que o Next pede ao servidor para trocar de tela (RSC). */
async function servidorLento(page: Page, ms: number) {
  await page.route("**/*", async (rota) => {
    if (!rota.request().headers()["rsc"]) return rota.fallback();
    await new Promise((r) => setTimeout(r, ms));
    await rota.fallback().catch(() => {});
  });
}

test("carregar mais antigas falhando mantém o histórico na tela", async ({ browser }) => {
  test.setTimeout(90_000);
  const page = await mundo.entrar(browser, "comercial");
  await page.goto(`/app/inbox?filter=unassigned&id=${longa.id}`);
  await expect(balao(page, longa.texto)).toBeVisible();
  let falhas = 0;
  await page.route(mensagensDe(longa.id), async (rota) => {
    if (!rota.request().url().includes("cursor=")) return rota.fallback();
    falhas++;
    await rota.fulfill(fora);
  });
  await page.getByRole("button", { name: "Carregar mais antigas" }).click();
  await expect.poll(() => falhas, { message: "o pedido de antigas não foi interceptado" }).toBeGreaterThan(0);
  await page.waitForTimeout(12_000);
  await expect(balao(page, longa.texto)).toBeVisible();
  await page.context().close();
});

test("clicar de novo na conversa em erro tenta outra vez", async ({ browser }) => {
  test.setTimeout(90_000);
  const page = await mundo.entrar(browser, "comercial");
  await page.goto("/app/inbox?filter=unassigned");
  let quebrado = true;
  let pedidos = 0;
  await page.route(mensagensDe(outra.id), async (rota) => {
    pedidos++;
    if (quebrado) return rota.fulfill(fora);
    await rota.fallback();
  });
  await itemDaLista(page, outra.id).click();
  await expect(page.getByText("Erro ao carregar mensagens.")).toBeVisible({ timeout: 45_000 });
  quebrado = false;
  const antes = pedidos;
  await itemDaLista(page, outra.id).click();
  await expect.poll(() => pedidos, { timeout: 2_000, message: "o segundo clique não fez pedido" }).toBeGreaterThan(antes);
  await expect(balao(page, outra.texto)).toBeVisible();
  await page.context().close();
});

test("aba responde na hora com o servidor lento", async ({ browser }) => {
  const page = await mundo.entrar(browser, "comercial");
  await servidorLento(page, 8_000);
  await page.goto("/app/inbox?filter=unassigned");
  await expect(itemDaLista(page, outra.id)).toBeVisible();
  const aba = page.getByRole("tab", { name: /^Minhas/ });
  await aba.click();
  await expect(aba).toHaveAttribute("data-state", "active", { timeout: 1_000 });
  await page.context().close();
});

test("menu responde na hora com o servidor lento", async ({ browser }) => {
  const page = await mundo.entrar(browser, "comercial");
  await servidorLento(page, 8_000);
  await page.goto("/app/inbox?filter=unassigned");
  await expect(itemDaLista(page, outra.id)).toBeVisible();
  await page.locator('nav a[href="/app/contacts"]').first().click();
  // Resposta = a tela de destino começou (URL) ou há um aviso de carregamento.
  await expect
    .poll(
      async () =>
        /\/app\/contacts/.test(page.url()) || (await page.locator('[role="progressbar"], [aria-busy="true"]').count()) > 0,
      { timeout: 1_000 },
    )
    .toBe(true);
  await page.context().close();
});
