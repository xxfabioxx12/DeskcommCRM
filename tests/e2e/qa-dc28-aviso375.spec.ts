/** DC-20261228-01: a 375 px, o aviso "quem participa" tira Transferir e Concluir da tela? Só mede. Dado inventado. */
import { criarMundo, itemDaLista, type Conversa, type Mundo } from "./helpers/qa-dc28";
import { test, expect } from "./helpers/test";

let mundo: Mundo;
const c: Conversa[] = [];
test.beforeAll(async () => {
  test.setTimeout(300_000);
  mundo = await criarMundo();
  for (const nome of ["sem aviso", "com aviso"]) c.push(await mundo.conversaNova("Comercial", nome));
});
test.afterAll(async () => {
  await mundo?.apagar();
});

for (const [i, caso] of ["sem-aviso", "com-aviso"].entries()) {
  for (const assumida of [false, true]) {
    const nome = `${caso}-${assumida ? "minha" : "fila"}`;
    test(`375: ${nome}`, async ({ browser }) => {
      test.setTimeout(120_000);
      const page = await mundo.entrar(browser, "comercial");
      await page.setViewportSize({ width: 375, height: 812 });
      if (caso === "com-aviso") {
        await page.route(/\/api\/v1\/conversations\/[^/]+\/participants/, (r) =>
          r.fulfill({ status: 500, contentType: "application/json", body: "{}" }),
        );
      }
      await page.goto(`/app/inbox?filter=${assumida ? "mine" : "unassigned"}`);
      // Em "minha", a conversa é a que o caso anterior assumiu.
      await itemDaLista(page, c[i]!.id).click();
      const barra = page.getByTestId("barra-de-acoes-do-chat");
      await expect(barra).toBeVisible({ timeout: 30_000 });
      if (caso === "com-aviso") await expect(page.getByTestId("falha-dos-participantes")).toBeVisible({ timeout: 15_000 });
      await page.waitForTimeout(1_000);
      const medida = await barra.evaluate((b) => {
        const caixa = (id: string) => {
          const r = b.querySelector(`[data-testid="${id}"]`)?.getBoundingClientRect();
          return r ? [Math.round(r.left), Math.round(r.right), Math.round(r.height)] : null;
        };
        return {
          barra: [b.clientWidth, b.scrollWidth, Math.round(b.getBoundingClientRect().height)],
          aviso: caixa("falha-dos-participantes"),
          assumir: caixa("acao-assumir"),
          liberar: caixa("acao-liberar"),
          transferir: caixa("acao-transferir"),
          concluir: caixa("concluir-conversa"),
        };
      });
      console.log(`MEDIDA ${nome} ${JSON.stringify(medida)}`);
      await page.screenshot({ path: `prints/${nome}.png` });
      if (!assumida) {
        await page.getByTestId("acao-assumir").click();
        await expect(page.getByTestId("acao-liberar")).toBeVisible({ timeout: 30_000 });
      }
      await page.context().close();
    });
  }
}
