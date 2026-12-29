/** DC-20261228-02: atendente tira tags do contato, dentro e fora da lista carregada. Dado inventado. */
import { criarMundo, db, itemDaLista, type Conversa, type Mundo } from "./helpers/qa-dc28";
import { test, expect, type Page } from "./helpers/test";

let mundo: Mundo;
const c: Conversa[] = [];
test.beforeAll(async () => {
  test.setTimeout(300_000);
  mundo = await criarMundo();
  for (const nome of ["fora 1440", "lista 1440", "fora 375", "lista 375", "aviso 1440", "aviso 375"]) {
    const conversa = await mundo.conversaNova("Comercial", nome);
    c.push(conversa);
    const { error } = await db.from("contacts").update({ tags: ["alfa", "beta", "gama"] }).eq("id", conversa.contato);
    if (error) throw new Error(error.message);
  }
});
test.afterAll(async () => {
  await mundo?.apagar();
});

const x = (page: Page, tag: string) => page.getByRole("button", { name: `Remover tag ${tag}` });
const noBanco = async (id: string) => (await db.from("contacts").select("tags").eq("id", id).single()).data?.tags;

async function tirarDuas(page: Page, contato: string) {
  // Abaixo de 1280 px a ficha do contato abre por um botão do cabeçalho.
  const largura = page.viewportSize()?.width ?? 0;
  if (largura < 1280) await page.getByTestId(largura < 768 ? "ficha-no-celular" : "acao-abrir-ficha").click();
  await page.getByRole("button", { name: "Tags do contato" }).filter({ visible: true }).click();
  await x(page, "alfa").click();
  await expect(x(page, "alfa")).toHaveCount(0, { timeout: 5_000 });
  await x(page, "beta").click();
  await expect(x(page, "beta")).toHaveCount(0, { timeout: 5_000 });
  await expect(x(page, "gama")).toHaveCount(1);
  await expect.poll(() => noBanco(contato), { timeout: 10_000 }).toEqual(["gama"]);
}

async function atendente(browser: Parameters<Mundo["entrar"]>[0], largura: number) {
  const page = await mundo.entrar(browser, "comercial");
  await page.setViewportSize({ width: largura, height: 812 });
  await page.goto("/app/inbox?filter=unassigned");
  return page;
}

for (const [i, largura] of [[0, 1440], [2, 375]] as const) {
  test(`${largura}: assume na Fila e tira duas tags (conversa fora da lista carregada)`, async ({ browser }) => {
    test.setTimeout(120_000);
    const page = await atendente(browser, largura);
    await itemDaLista(page, c[i]!.id).click();
    await page.getByTestId("acao-assumir").click();
    await expect(itemDaLista(page, c[i]!.id)).toHaveCount(0, { timeout: 30_000 });
    await tirarDuas(page, c[i]!.contato);
    await page.context().close();
  });

  test(`${largura}: tira duas tags com a conversa dentro da lista`, async ({ browser }) => {
    test.setTimeout(120_000);
    const page = await atendente(browser, largura);
    await itemDaLista(page, c[i + 1]!.id).click();
    await tirarDuas(page, c[i + 1]!.contato);
    await page.context().close();
  });
}

for (const [i, largura] of [[4, 1440], [5, 375]] as const) {
  test(`${largura}: aviso de demora com o botão à vista na altura de chat curta`, async ({ browser }) => {
    test.setTimeout(90_000);
    const page = await atendente(browser, largura);
    await page.route(new RegExp(`/api/v1/conversations/${c[i]!.id}/messages`), () => {});
    await itemDaLista(page, c[i]!.id).click();
    const chat = page.getByTestId("chat-thread");
    const botao = chat.getByRole("button", { name: "Tentar novamente" });
    await expect(botao).toBeVisible({ timeout: 8_000 });
    // As duas faixas de alerta deixavam 273 px de chat a 375 (medido no print do QA).
    await chat.evaluate((e) => Object.assign((e.parentElement as HTMLElement).style, { flex: "none", height: "273px" }));
    const naFrente = await botao.evaluate((b) => {
      const r = b.getBoundingClientRect();
      const quadro = b.closest('[data-testid="chat-thread"]')!.parentElement!.getBoundingClientRect();
      return r.bottom <= quadro.bottom && document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === b;
    });
    expect(naFrente).toBe(true);
    await botao.click({ trial: true });
    await page.context().close();
  });
}
