/** DC-20261228-01 · QA: dois setores e um gerente, cada um na própria sessão. */
import { balao, criarMundo, itemDaLista, type Conversa, type Mundo } from "./helpers/qa-dc28";
import { test, expect, type Page } from "./helpers/test";

let mundo: Mundo;
let c1: Conversa, c2: Conversa, s1: Conversa;
let comercial: Page, suporte: Page, gerente: Page;

test.beforeAll(async ({ browser }) => {
  test.setTimeout(180_000);
  mundo = await criarMundo();
  c1 = await mundo.conversaNova("Comercial", "orcamento um");
  c2 = await mundo.conversaNova("Comercial", "orcamento dois");
  s1 = await mundo.conversaNova("Suporte", "ajuda um");
  comercial = await mundo.entrar(browser, "comercial");
  suporte = await mundo.entrar(browser, "suporte");
  gerente = await mundo.entrar(browser, "gerente");
});

test.afterAll(async () => {
  await mundo?.apagar();
});

const fila = async (page: Page) => page.goto("/app/inbox?filter=unassigned");

test("lista: cada atendente vê só o seu setor; o gerente vê os dois", async () => {
  await fila(comercial);
  await expect(itemDaLista(comercial, c1.id)).toBeVisible();
  await expect(itemDaLista(comercial, c2.id)).toBeVisible();
  await expect(itemDaLista(comercial, s1.id)).toHaveCount(0);
  await fila(suporte);
  await expect(itemDaLista(suporte, s1.id)).toBeVisible();
  await expect(itemDaLista(suporte, c1.id)).toHaveCount(0);
  await fila(gerente);
  for (const c of [c1, c2, s1]) await expect(itemDaLista(gerente, c.id)).toBeVisible();
});

test("contagem: o número da fila é o do setor de cada um", async () => {
  const contar = async (page: Page) => {
    const r = await page.request.get("/api/v1/conversations/counts");
    expect(r.status()).toBe(200);
    return ((await r.json()) as { data: { fila: number } }).data.fila;
  };
  expect({ comercial: await contar(comercial), suporte: await contar(suporte), gerente: await contar(gerente) }).toEqual({
    comercial: 2,
    suporte: 1,
    gerente: 3,
  });
});

test("link direto: conversa de outro setor não abre nem devolve mensagens", async () => {
  expect((await suporte.request.get(`/api/v1/conversations/${c1.id}`)).status()).toBe(404);
  const mensagens = await suporte.request.get(`/api/v1/conversations/${c1.id}/messages`);
  expect(mensagens.status()).not.toBe(200);
  await suporte.goto(`/app/inbox?id=${c1.id}`);
  await suporte.waitForTimeout(4_000);
  await expect(suporte.getByText(c1.texto)).toHaveCount(0);
  await gerente.goto(`/app/inbox?id=${c1.id}`);
  await expect(balao(gerente, c1.texto)).toBeVisible();
});

async function assumir(page: Page, c: Conversa, usuario: string) {
  await page.goto(`/app/inbox?filter=unassigned&id=${c.id}`);
  await expect(balao(page, c.texto)).toBeVisible();
  await page.getByTestId("acao-assumir").click();
  await expect.poll(async () => (await mundo.conversaNoBanco(c.id)).assigned_to_user_id).toBe(usuario);
}

test("assumir: passa a ser do atendente, sai da fila e o outro setor não vê", async () => {
  await assumir(comercial, c1, mundo.usuarios.comercial.id);
  await comercial.goto("/app/inbox?filter=mine");
  await expect(itemDaLista(comercial, c1.id)).toBeVisible();
  await fila(gerente);
  await expect(itemDaLista(gerente, c2.id)).toBeVisible();
  await expect(itemDaLista(gerente, c1.id)).toHaveCount(0);
  expect((await suporte.request.get(`/api/v1/conversations/${c1.id}`)).status()).toBe(404);
});

test("transferir: o destino recebe e a origem deixa de ter como sua", async () => {
  await assumir(comercial, c2, mundo.usuarios.comercial.id);
  await comercial.getByTestId("acao-transferir").click();
  const dialogo = comercial.getByRole("dialog");
  await dialogo.locator("#reassign-target").click();
  await comercial.getByRole("option", { name: new RegExp(mundo.usuarios.suporte.nome) }).click();
  await dialogo.getByRole("button", { name: "Transferir", exact: true }).click();
  await expect.poll(async () => (await mundo.conversaNoBanco(c2.id)).assigned_to_user_id).toBe(mundo.usuarios.suporte.id);
  await suporte.goto("/app/inbox?filter=mine");
  await expect(itemDaLista(suporte, c2.id)).toBeVisible();
  await comercial.goto("/app/inbox?filter=mine");
  await expect(itemDaLista(comercial, c1.id)).toBeVisible();
  await expect(itemDaLista(comercial, c2.id)).toHaveCount(0);
});

test("concluir e reabrir: sai das abertas e a mensagem nova traz de volta, uma vez só", async () => {
  await assumir(suporte, s1, mundo.usuarios.suporte.id);
  const abertas = ["open", "pending", "claimed", "ai_handling"];
  await suporte.getByTestId("concluir-conversa").click();
  const confirmar = suporte.getByRole("alertdialog").getByRole("button", { name: /Concluir/ });
  if (await confirmar.isVisible({ timeout: 2_000 }).catch(() => false)) await confirmar.click();
  await expect.poll(async () => abertas.includes((await mundo.conversaNoBanco(s1.id)).status)).toBe(false);

  const texto = `voltei ${mundo.marca}`;
  await mundo.receber("Suporte", s1.telefone, texto);
  await expect.poll(() => mundo.quantasMensagens(texto), { timeout: 30_000 }).toBe(1);
  await expect.poll(async () => abertas.includes((await mundo.conversaNoBanco(s1.id)).status), { timeout: 30_000 }).toBe(true);
  await gerente.goto("/app/inbox?filter=all");
  await expect(itemDaLista(gerente, s1.id)).toHaveCount(1);
  await gerente.goto(`/app/inbox?filter=all&id=${s1.id}`);
  await expect(balao(gerente, texto)).toHaveCount(1);
});
