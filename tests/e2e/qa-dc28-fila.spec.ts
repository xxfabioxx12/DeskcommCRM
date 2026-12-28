/** DC-20261228-01: a Fila e o número dela mostram só quem já escreveu; o resto não muda. */
import { criarMundo, db, type Conversa, type Mundo } from "./helpers/qa-dc28";
import { expect, test, type Page } from "./helpers/test";

let mundo: Mundo;

test.afterAll(async () => {
  await mundo?.apagar();
});

async function dados<T>(page: Page, url: string): Promise<T> {
  const r = await page.request.get(url);
  expect(r.status(), url).toBe(200);
  return ((await r.json()) as { data: T }).data;
}

const ids = async (page: Page, filtro: string) =>
  (await dados<{ id: string }[]>(page, `/api/v1/conversations?limit=100&${filtro}`)).map((c) => c.id).sort();

test("quem nunca escreveu sai da Fila, fica em Todas e volta quando escreve", async ({ browser }) => {
  test.setTimeout(300_000);
  mundo = await criarMundo();
  const escreveu = await mundo.conversaNova("Comercial", "escreveu");
  const soReagiu = await mundo.conversaNova("Comercial", "so reagiu");
  const nunca = await mundo.conversaNova("Comercial", "nunca");
  const gravar = async (c: Conversa, valores: Record<string, unknown>) => {
    const { error } = await db.from("conversations").update(valores).eq("id", c.id);
    if (error) throw new Error(error.message);
  };
  for (const c of [escreveu, soReagiu, nunca]) await gravar(c, { tags: ["qa"] });
  // Reação: há mensagem recebida, mas a coluna não foi marcada.
  await gravar(soReagiu, { last_inbound_at: null, awaiting_since: null });
  await gravar(nunca, { last_inbound_at: null, awaiting_since: null });
  const apagadas = await db.from("messages").delete().eq("conversation_id", nunca.id);
  if (apagadas.error) throw new Error(apagadas.error.message);

  const doPainel = "comando=aguardando,automatico,ninguem";
  const fila = `${doPainel}&so_quem_escreveu=true`;
  const conferir = async (page: Page, esperadas: string[], rotulo: string) => {
    for (const recorte of ["", "&setor=Comercial", "&tag=qa"]) {
      expect(await ids(page, `${fila}${recorte}`), `lista ${rotulo} ${recorte}`).toEqual([...esperadas].sort());
      const n = await dados<{ fila: number }>(page, `/api/v1/conversations/counts?${recorte.slice(1)}`);
      expect(n.fila, `número ${rotulo} ${recorte}`).toBe(esperadas.length);
    }
    const leve = await dados<{ fila: number }>(page, "/api/v1/conversations/counts?somente=fila");
    expect(leve.fila, `crachá ${rotulo}`).toBe(esperadas.length);
  };

  for (const papel of ["gerente", "comercial"] as const) {
    const page = await mundo.entrar(browser, papel);
    await conferir(page, [escreveu.id, soReagiu.id], papel);
    expect(await ids(page, "exclude_archived=true")).toEqual([escreveu.id, soReagiu.id, nunca.id].sort());
    expect(await ids(page, `${fila}&search=nunca`)).toContain(nunca.id);
    // Painel e integrações não mandam a marca: continuam vendo as três.
    expect(await ids(page, doPainel)).toEqual([escreveu.id, soReagiu.id, nunca.id].sort());
    await page.context().close();
  }

  await mundo.receber("Comercial", nunca.telefone, `agora escrevi ${mundo.marca}`);
  const page = await mundo.entrar(browser, "comercial");
  await expect
    .poll(async () => (await ids(page, fila)).includes(nunca.id), { timeout: 30_000 })
    .toBe(true);
  expect(await ids(page, fila)).toHaveLength(3);
  expect((await dados<{ fila: number }>(page, "/api/v1/conversations/counts")).fila).toBe(3);
});
