/** DC-20261228-01: aba, menu "Inbox", abrir conversa e voltar não pode devolver à aba de antes. */
import { balao, criarMundo, itemDaLista, type Conversa, type Mundo } from "./helpers/qa-dc28";
import { test, expect, type Page } from "./helpers/test";

let mundo: Mundo;
let conversa: Conversa;

test.beforeAll(async () => {
  test.setTimeout(180_000);
  mundo = await criarMundo();
  conversa = await mundo.conversaNova("Comercial", "conversa da fila");
});

test.afterAll(async () => {
  await mundo?.apagar();
});

const aba = (page: Page) => new URL(page.url()).searchParams.get("filter");

for (const [nome, largura] of [["voltar do navegador", 1440], ["botão ‹ Conversas", 375]] as const) {
  test(`aba, menu Inbox, abrir conversa e ${nome}: continua na Fila`, async ({ browser }) => {
    test.setTimeout(90_000);
    const page = await mundo.entrar(browser, "comercial");
    await page.setViewportSize({ width: largura, height: 900 });
    await page.goto("/app/inbox");
    await page.getByRole("tab", { name: /^Fechadas/ }).click();
    await expect.poll(() => aba(page)).toBe("closed");
    await page.locator('nav a[href="/app/inbox"]').filter({ visible: true }).first().click();
    await expect.poll(() => aba(page)).toBeNull();
    await itemDaLista(page, conversa.id).click();
    await expect(balao(page, conversa.texto)).toBeVisible();
    if (largura === 375) await page.getByRole("button", { name: "Conversas" }).click();
    else await page.goBack();
    await expect(itemDaLista(page, conversa.id)).toBeVisible();
    await page.waitForTimeout(3_000);
    expect(aba(page)).toBeNull();
    await expect(page.getByRole("tab", { name: /^Fila/ })).toHaveAttribute("data-state", "active");
    await page.context().close();
  });
}
