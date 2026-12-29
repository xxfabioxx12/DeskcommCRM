/** DC-20261228-01: onde ficam os botões com e sem o aviso "quem participa". Só mede. Dado inventado. */
import { criarMundo, itemDaLista, type Conversa, type Mundo } from "./helpers/qa-dc28";
import { test, expect, type Page } from "./helpers/test";

let mundo: Mundo;
const c: Record<string, Conversa> = {};
const LARGURAS = [[375, 812], [768, 1024], [1440, 900]] as const;
test.beforeAll(async () => {
  test.setTimeout(300_000);
  mundo = await criarMundo();
  for (const [l] of LARGURAS) for (const nome of ["sem-aviso", "com-aviso"]) c[`${l}-${nome}`] = await mundo.conversaNova("Comercial", `${nome} ${l}`);
});
test.afterAll(async () => {
  await mundo?.apagar();
});

const medir = (page: Page) =>
  page.getByTestId("barra-de-acoes-do-chat").evaluate((b) => {
    const caixa = (id: string) => {
      const r = b.querySelector(`[data-testid="${id}"]`)?.getBoundingClientRect();
      return r ? [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)] : null;
    };
    return {
      barra: [b.clientWidth, b.scrollWidth, Math.round(b.getBoundingClientRect().height)],
      aviso: caixa("falha-dos-participantes"),
      assumir: caixa("acao-assumir"),
      liberar: caixa("acao-liberar"),
      transferir: caixa("acao-transferir"),
      concluir: caixa("concluir-conversa"),
      fechar: caixa("acao-fechar"),
    };
  });

/** Dez Tabs a partir da lupa: quem recebe o foco, em que x, e se está à vista. */
async function tabs(page: Page) {
  await page.getByTestId("buscar-na-conversa").focus();
  const passos: string[] = [];
  for (let i = 0; i < 7; i++) {
    await page.keyboard.press("Tab");
    passos.push(
      await page.evaluate(() => {
        const e = document.activeElement as HTMLElement;
        const r = e.getBoundingClientRect();
        const nome = e.dataset.testid ?? e.getAttribute("aria-label") ?? e.textContent?.trim().slice(0, 30);
        return `${nome}@${Math.round(r.left)}${r.left >= 0 && r.right <= innerWidth ? "" : "(fora)"}`;
      }),
    );
  }
  return passos;
}

for (const [largura, altura] of LARGURAS) {
  for (const caso of ["sem-aviso", "com-aviso"]) {
    for (const lugar of ["fila", "minha"]) {
      const nome = `${largura}-${caso}-${lugar}`;
      test(nome, async ({ browser }) => {
        test.setTimeout(120_000);
        const page = await mundo.entrar(browser, "comercial");
        await page.setViewportSize({ width: largura, height: altura });
        if (caso === "com-aviso") {
          await page.route(/\/api\/v1\/conversations\/[^/]+\/participants/, (r) =>
            r.fulfill({ status: 500, contentType: "application/json", body: "{}" }),
          );
        }
        await page.goto(`/app/inbox?filter=${lugar === "minha" ? "mine" : "unassigned"}`);
        // Em "minha", a conversa é a que o caso anterior assumiu.
        await itemDaLista(page, c[`${largura}-${caso}`]!.id).click();
        const barra = page.getByTestId("barra-de-acoes-do-chat");
        await expect(barra).toBeVisible({ timeout: 30_000 });
        if (caso === "com-aviso") await expect(page.getByTestId("falha-dos-participantes")).toBeVisible({ timeout: 15_000 });
        await page.waitForTimeout(1_500);
        console.log(`MEDIDA ${nome} ${JSON.stringify(await medir(page))}`);
        await page.screenshot({ path: `prints/${process.env.VERSAO}/${nome}.png` });
        console.log(`TABS ${nome} ${JSON.stringify(await tabs(page))}`);
        if (caso === "com-aviso") {
          const botao = page.getByTestId("falha-dos-participantes").getByRole("button", { name: "Tentar novamente" });
          // O cabeçalho redesenha sozinho a 1440 px: rola pelo próprio elemento, sem esperar "estável".
          await botao.evaluate((b) => b.scrollIntoView({ inline: "end", block: "nearest" }));
          const alcance = await botao.evaluate((b) => {
            const r = b.getBoundingClientRect();
            const aviso = b.closest('[data-testid="falha-dos-participantes"]')!.getBoundingClientRect();
            return {
              botao: [Math.round(r.left), Math.round(r.right)],
              aviso: [Math.round(aviso.left), Math.round(aviso.right)],
              naFrente: b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)),
            };
          });
          console.log(`ALCANCE ${nome} ${JSON.stringify(alcance)}`);
          await botao.click({ trial: true });
          await page.screenshot({ path: `prints/${process.env.VERSAO}/${nome}-rolado.png` });
        }
        if (lugar === "fila") {
          await barra.evaluate((b) => (b.scrollLeft = 0));
          await page.getByTestId("acao-assumir").click();
          await expect(page.getByTestId("acao-liberar")).toBeVisible({ timeout: 30_000 });
        }
        await page.context().close();
      });
    }
  }
}
