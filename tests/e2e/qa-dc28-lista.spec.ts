/** DC-20261228-01: rolando até o fim, a lista entrega também as conversas sem data de ordem. */
import { criarMundo, db, type Mundo } from "./helpers/qa-dc28";
import { expect, test } from "./helpers/test";

let mundo: Mundo;

test.afterAll(async () => {
  await mundo?.apagar();
});

test("Fila e demais abas: total percorrido igual à contagem, sem repetir", async ({ browser }) => {
  test.setTimeout(300_000);
  mundo = await criarMundo();
  const ids: string[] = [];
  for (let i = 0; i < 11; i++) ids.push((await mundo.conversaNova("Comercial", `pagina ${i}`)).id);
  const vazias = ids.slice(6);
  const gravar = async (quais: string[], valores: Record<string, unknown>) => {
    const { error } = await db.from("conversations").update(valores).in("id", quais);
    if (error) throw new Error(error.message);
  };
  // Empate entre duas preenchidas e cinco vazias nas duas colunas de ordem.
  await gravar(ids.slice(0, 2), { awaiting_since: "2026-12-01T10:00:00.123456+00:00", last_message_at: "2026-12-01T10:00:00.123456+00:00" });
  await gravar(vazias, { awaiting_since: null, last_message_at: null });

  const page = await mundo.entrar(browser, "gerente");
  const percorrer = async (filtro: string) => {
    const vistos: string[] = [];
    let cursor: string | null = null;
    do {
      const url: string = `/api/v1/conversations?${filtro}${cursor ? `&cursor=${cursor}` : ""}`;
      const r = await page.request.get(url);
      expect(r.status(), url).toBe(200);
      const corpo = (await r.json()) as { data: { id: string }[]; meta: { cursor: string | null } };
      vistos.push(...corpo.data.map((c) => c.id));
      cursor = corpo.meta.cursor;
    } while (cursor && vistos.length < 100);
    return vistos;
  };

  const abas = [
    "comando=aguardando,automatico,ninguem",
    "comando=aguardando,automatico,ninguem&ordem_fila=recentes",
    "exclude_archived=true",
    "resposta=pendente",
  ];
  for (const aba of abas) {
    for (const limit of [2, 3, 5]) {
      const vistos = await percorrer(`${aba}&limit=${limit}`);
      expect(new Set(vistos).size, `${aba} ${limit}`).toBe(vistos.length);
      expect([...vistos].sort(), `${aba} ${limit}`).toEqual([...ids].sort());
      if (!aba.startsWith("resposta")) expect(vistos.slice(-5).sort()).toEqual([...vazias].sort());
    }
  }
});
