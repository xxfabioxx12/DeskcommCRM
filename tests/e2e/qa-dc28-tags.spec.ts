/** DC-20261228-02: atendente tira tags do contato, dentro e fora da lista carregada. Dado inventado. */
import { criarMundo, db, itemDaLista, type Conversa, type Mundo } from "./helpers/qa-dc28";
import { test, expect, type Page } from "./helpers/test";

let mundo: Mundo;
const c: Conversa[] = [];
test.beforeAll(async () => {
  test.setTimeout(300_000);
  mundo = await criarMundo();
  for (const nome of ["fora da lista", "na lista"]) {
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
  await page.getByRole("button", { name: "Tags do contato" }).click();
  await x(page, "alfa").click();
  await expect(x(page, "alfa")).toHaveCount(0, { timeout: 5_000 });
  await x(page, "beta").click();
  await expect(x(page, "beta")).toHaveCount(0, { timeout: 5_000 });
  await expect(x(page, "gama")).toHaveCount(1);
  await expect.poll(() => noBanco(contato), { timeout: 10_000 }).toEqual(["gama"]);
}

test("assume na Fila e tira duas tags (conversa fora da lista carregada)", async ({ browser }) => {
  test.setTimeout(120_000);
  const page = await mundo.entrar(browser, "comercial");
  await page.goto("/app/inbox?filter=unassigned");
  await itemDaLista(page, c[0]!.id).click();
  await page.getByTestId("acao-assumir").click();
  await expect(itemDaLista(page, c[0]!.id)).toHaveCount(0, { timeout: 30_000 });
  await tirarDuas(page, c[0]!.contato);
  await page.context().close();
});

test("tira duas tags com a conversa dentro da lista", async ({ browser }) => {
  test.setTimeout(120_000);
  const page = await mundo.entrar(browser, "comercial");
  await page.goto("/app/inbox?filter=unassigned");
  await itemDaLista(page, c[1]!.id).click();
  await tirarDuas(page, c[1]!.contato);
  await page.context().close();
});
