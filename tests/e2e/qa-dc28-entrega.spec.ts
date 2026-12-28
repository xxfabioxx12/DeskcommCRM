/** DC-20261228-01 · QA: a mensagem chega uma vez só, inclusive com rede cortada, F5 e abas. */
import { balao, criarMundo, itemDaLista, type Conversa, type Mundo } from "./helpers/qa-dc28";
import { test, expect, type Page } from "./helpers/test";

let mundo: Mundo;
const conversas: Conversa[] = [];
let comercial: Page;

test.beforeAll(async ({ browser }) => {
  test.setTimeout(180_000);
  mundo = await criarMundo();
  for (let i = 1; i <= 6; i++) conversas.push(await mundo.conversaNova("Comercial", `assunto ${i}`));
  comercial = await mundo.entrar(browser, "comercial");
});

test.afterAll(async () => {
  await mundo?.apagar();
});

async function abrir(page: Page, c: Conversa) {
  await page.goto(`/app/inbox?filter=unassigned&id=${c.id}`);
  await expect(balao(page, c.texto)).toBeVisible();
}

test("mensagem chega sem F5, uma vez só mesmo com o aviso repetido", async ({ browser }) => {
  const c = conversas[0]!;
  const gerente = await mundo.entrar(browser, "gerente");
  await abrir(comercial, c);
  await abrir(gerente, c);
  const texto = `chegou uma vez ${mundo.marca}`;
  const id = `false_${c.telefone}@c.us_repetido-${mundo.marca}`;
  await mundo.receber("Comercial", c.telefone, texto, id);
  await mundo.receber("Comercial", c.telefone, texto, id);
  for (const page of [comercial, gerente]) await expect(balao(page, texto)).toHaveCount(1, { timeout: 30_000 });
  await comercial.waitForTimeout(3_000);
  await expect(balao(comercial, texto)).toHaveCount(1);
  expect(await mundo.quantasMensagens(texto)).toBe(1);
  await gerente.context().close();
});

test("rede cortada e religada: nada se perde nem duplica", async () => {
  test.setTimeout(150_000);
  const c = conversas[1]!;
  await abrir(comercial, c);
  await comercial.context().setOffline(true);
  const textos = [1, 2, 3].map((n) => `sem rede ${n} ${mundo.marca}`);
  for (const t of textos) await mundo.receber("Comercial", c.telefone, t);
  await comercial.waitForTimeout(3_000);
  await comercial.context().setOffline(false);
  for (const t of textos) await expect(balao(comercial, t)).toHaveCount(1, { timeout: 90_000 });
  for (const t of textos) expect(await mundo.quantasMensagens(t)).toBe(1);
  await expect(balao(comercial, c.texto)).toHaveCount(1);
});

test("F5 e 3 abas: cada aba mostra cada mensagem uma vez", async () => {
  const c = conversas[2]!;
  const abas = [comercial, await comercial.context().newPage(), await comercial.context().newPage()];
  for (const aba of abas) await abrir(aba, c);
  const texto = `tres abas ${mundo.marca}`;
  await mundo.receber("Comercial", c.telefone, texto);
  for (const aba of abas) {
    await aba.bringToFront();
    await expect(balao(aba, texto)).toHaveCount(1, { timeout: 30_000 });
  }
  for (const aba of abas) {
    await aba.reload();
    await expect(balao(aba, texto)).toHaveCount(1);
    await expect(balao(aba, c.texto)).toHaveCount(1);
  }
  await abas[1]!.close();
  await abas[2]!.close();
});

test("30 trocas rápidas de conversa: fica a última clicada, sem erro", async () => {
  const erros: string[] = [];
  comercial.on("pageerror", (e) => erros.push(e.message));
  await comercial.goto("/app/inbox?filter=unassigned");
  for (const c of conversas) await expect(itemDaLista(comercial, c.id)).toBeVisible();
  let ultima = conversas[0]!;
  for (let i = 0; i < 30; i++) {
    ultima = conversas[(i * 5 + 1) % conversas.length]!;
    await itemDaLista(comercial, ultima.id).click();
    await comercial.waitForTimeout(100);
  }
  await expect(balao(comercial, ultima.texto)).toHaveCount(1);
  for (const c of conversas.filter((x) => x.id !== ultima.id)) await expect(balao(comercial, c.texto)).toHaveCount(0);
  await expect(comercial).toHaveURL(new RegExp(`id=${ultima.id}`));
  expect(erros).toEqual([]);
});
