/** DC-20261228-01: o número de cada aba é o tamanho da lista, no recorte de cada pessoa. */
import { randomUUID } from "node:crypto";

import { criarMundo, db, type Conversa, type Mundo } from "./helpers/qa-dc28";
import { expect, test, type Page } from "./helpers/test";

let mundo: Mundo;
let semSetorId: string;
const paginas: Record<string, Page> = {};

test.beforeAll(async ({ browser }) => {
  test.setTimeout(180_000);
  mundo = await criarMundo();
  const c1 = await mundo.conversaNova("Comercial", "recorte um");
  await mundo.conversaNova("Comercial", "recorte dois");
  const s1 = await mundo.conversaNova("Suporte", "recorte tres");
  const s2 = await mundo.conversaNova("Suporte", "recorte quatro");

  const gravar = async (c: Conversa, valores: Record<string, unknown>) => {
    const { error } = await db.from("conversations").update(valores).eq("id", c.id);
    if (error) throw new Error(error.message);
  };
  await gravar(c1, { tags: ["qa"] });
  await gravar(s1, { tags: ["qa"] });
  // Dono fora do setor: a conversa do Suporte é da atendente do Comercial.
  await gravar(s2, { assigned_to_user_id: mundo.usuarios.comercial.id, status: "claimed" });

  for (const papel of ["comercial", "suporte", "gerente"] as const) {
    paginas[papel] = await mundo.entrar(browser, papel);
  }

  // Atendente sem setor: não responde por número nenhum.
  const email = `semsetor-${mundo.marca}@qa.invalid`;
  const senha = `Local-${randomUUID()}!`;
  const criado = await db.auth.admin.createUser({ email, password: senha, email_confirm: true });
  if (criado.error || !criado.data.user) throw new Error(criado.error?.message);
  semSetorId = criado.data.user.id;
  const vinculo = await db.from("user_organizations").insert({
    organization_id: mundo.org,
    user_id: semSetorId,
    role: "agent",
    accepted_at: new Date().toISOString(),
  });
  if (vinculo.error) throw new Error(vinculo.error.message);
  const contexto = await browser.newContext();
  const page = await contexto.newPage();
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(senha);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await page.waitForURL(/\/app(\/|$)/, { timeout: 30_000 });
  paginas.semsetor = page;
});

test.afterAll(async () => {
  await mundo?.apagar();
  if (semSetorId) await db.auth.admin.deleteUser(semSetorId);
});

async function dados<T>(page: Page, url: string): Promise<T> {
  const r = await page.request.get(url);
  expect(r.status(), url).toBe(200);
  return ((await r.json()) as { data: T }).data;
}

async function numeros(page: Page, filtro: string) {
  const c = await dados<{ fila: number; mine: number; all: number }>(
    page,
    `/api/v1/conversations/counts?${filtro}`,
  );
  return { fila: c.fila, mine: c.mine, all: c.all };
}

async function listas(page: Page, filtro: string) {
  const tamanho = async (aba: string) =>
    (await dados<unknown[]>(page, `/api/v1/conversations?limit=100&${aba}&${filtro}`)).length;
  return {
    fila: await tamanho("comando=aguardando,automatico,ninguem"),
    mine: await tamanho("assigned_to=me&exclude_finished=true"),
    all: await tamanho("exclude_archived=true"),
  };
}

/**
 * [fila, minhas, todas]. Atendente não vê conversa que já é de outra pessoa (regra de
 * acesso): por isso o Suporte e quem não tem setor contam uma a menos que o gerente.
 */
const ESPERADO: Record<string, Record<string, [number, number, number]>> = {
  "": { gerente: [3, 0, 4], semsetor: [3, 0, 3], comercial: [2, 1, 3], suporte: [1, 0, 1] },
  "setor=Comercial": { gerente: [2, 0, 2], semsetor: [2, 0, 2], comercial: [2, 0, 2], suporte: [0, 0, 0] },
  "setor=Suporte": { gerente: [1, 0, 2], semsetor: [1, 0, 1], comercial: [0, 1, 1], suporte: [1, 0, 1] },
  "tag=qa": { gerente: [2, 0, 2], semsetor: [2, 0, 2], comercial: [1, 0, 1], suporte: [1, 0, 1] },
  "tag=qa&setor=Suporte": { gerente: [1, 0, 1], semsetor: [1, 0, 1], comercial: [0, 0, 0], suporte: [1, 0, 1] },
};

for (const [filtro, porPessoa] of Object.entries(ESPERADO)) {
  test(`número igual à lista (${filtro || "sem filtro"})`, async () => {
    for (const [pessoa, [fila, mine, all]] of Object.entries(porPessoa)) {
      const page = paginas[pessoa]!;
      expect.soft(await listas(page, filtro), `lista de ${pessoa}`).toEqual({ fila, mine, all });
      expect.soft(await numeros(page, filtro), `número de ${pessoa}`).toEqual({ fila, mine, all });
    }
  });
}
