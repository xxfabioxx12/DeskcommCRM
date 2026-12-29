/**
 * DC-20261228-01: a Fila mostra só quem já escreveu. Teste de TELA, com dado
 * 100% inventado, em Supabase local do CI. A mesma spec roda no ramo e na base:
 * a expectativa é sempre a da regra nova, então a base reprova onde há mudança.
 */
import { mkdirSync, writeFileSync } from "node:fs";

import pg from "pg";

import { credenciaisSupabaseDeTeste } from "../../scripts/lib/env-de-teste";
import { criarMundo, db, porSql, type Conversa, type Mundo } from "./helpers/qa-dc28";
import { expect, test, type Page } from "./helpers/test";

type Papel = "admin" | "comercial";
type Largura = 1440 | 375;
const CELULAS: Array<[Papel, Largura]> = [["admin", 1440], ["admin", 375], ["comercial", 1440], ["comercial", 375]];
const ETIQUETA = "qa-etq";
const NOME_DO_SETOR = "Setor QA";
const PRINTS = "qa-prints";

const resultados: string[] = [];
function anotar(item: string, papel: string, largura: number | string, status: "PASSOU" | "FALHOU" | "INFO" | "NAO_RODOU", detalhe: string) {
  const linha = `QA|${item}|${papel}|${largura}|${status}|${detalhe.replace(/\s+/g, " ").slice(0, 600)}`;
  resultados.push(linha);
  console.log(linha);
}

/** Cada verificação é isolada: uma falha não esconde as seguintes. */
async function checar(item: string, papel: string, largura: number, fn: () => Promise<[boolean, string]>) {
  try {
    const [ok, detalhe] = await fn();
    anotar(item, papel, largura, ok ? "PASSOU" : "FALHOU", detalhe);
  } catch (e) {
    anotar(item, papel, largura, "FALHOU", `erro na verificação: ${(e as Error).message.split("\n").slice(0, 4).join(" / ")}`);
  }
}

async function semear(mundo: Mundo, setor: string) {
  const grupos = [
    // prefixo do nome, quantos, número, escreveu, com data de espera, com etiqueta, não lidas, no setor
    { nome: "Escreveu", n: 130, num: "Comercial", escreveu: true, espera: true, etq: 8, lidas: 7, set: 9, base: 1000 },
    { nome: "Semdata", n: 40, num: "Comercial", escreveu: true, espera: false, etq: 4, lidas: 3, set: 3, base: 2000 },
    { nome: "Nunquinha", n: 40, num: "Comercial", escreveu: false, espera: false, etq: 6, lidas: 5, set: 4, base: 3000 },
    { nome: "Apoio", n: 12, num: "Suporte", escreveu: true, espera: true, etq: 0, lidas: 0, set: 0, base: 4000 },
    { nome: "Apoiomudo", n: 5, num: "Suporte", escreveu: false, espera: false, etq: 0, lidas: 0, set: 0, base: 5000 },
  ] as const;
  for (const g of grupos) {
    await porSql(
      `with c as (
         insert into public.contacts (organization_id, display_name, name, phone_number)
         select $1, $2 || ' ' || lpad(i::text, 3, '0'), $2 || ' ' || lpad(i::text, 3, '0'), '+55009' || lpad(($3::int + i)::text, 7, '0')
         from generate_series(1, $4::int) i
         returning id, display_name)
       insert into public.conversations (organization_id, contact_id, channel_session_id, status, last_inbound_at, awaiting_since,
         last_outbound_at, last_message_at, last_message_preview, tags, unread_count_for_assignee, sector_id)
       select $1, c.id, $5, 'open',
         case when $6 then now() - (right(c.display_name, 3)::int || ' minutes')::interval - interval '1 hour' end,
         case when $7 then now() - (right(c.display_name, 3)::int || ' minutes')::interval - interval '1 hour' end,
         case when $6 then null else now() - (right(c.display_name, 3)::int || ' minutes')::interval - interval '2 hours' end,
         now() - (right(c.display_name, 3)::int || ' minutes')::interval - interval '1 hour',
         'mensagem inventada',
         case when right(c.display_name, 3)::int <= $8 then array[$11]::text[] else '{}'::text[] end,
         case when right(c.display_name, 3)::int <= $9 then 1 else 0 end,
         case when right(c.display_name, 3)::int <= $10 then $12::uuid end
       from c`,
      [mundo.org, g.nome, g.base, g.n, mundo.numeros[g.num].id, g.escreveu, g.espera, g.etq, g.lidas, g.set, ETIQUETA, setor],
    );
  }
}

type Linha = { id: string; numero: string; escreveu: boolean; etiqueta: boolean; naoLida: boolean; setor: string | null };
/** A verdade, lida do banco na hora (vale depois de mensagem nova e de "Assumir"). */
async function abertasSemDono(mundo: Mundo): Promise<Linha[]> {
  const c = new pg.Client({ connectionString: credenciaisSupabaseDeTeste().dbUrl });
  await c.connect();
  try {
    const r = await c.query(
      `select c.id, c.channel_session_id as numero, c.sector_id as setor,
         (c.last_inbound_at is not null or exists (select 1 from public.messages m where m.conversation_id = c.id and m.direction = 'inbound')) as escreveu,
         ($2 = any(c.tags)) as etiqueta, (c.unread_count_for_assignee > 0) as "naoLida"
       from public.conversations c where c.organization_id = $1 and c.status = 'open' and c.assigned_to_user_id is null`,
      [mundo.org, ETIQUETA],
    );
    return r.rows as Linha[];
  } finally {
    await c.end();
  }
}

const idsNaTela = (page: Page) =>
  page.locator("[data-conversation-id]").evaluateAll((els) =>
    els.filter((e) => (e as HTMLElement).offsetParent !== null).map((e) => e.getAttribute("data-conversation-id")!),
  );

/** Espera a lista parar de mudar. */
async function assentar(page: Page) {
  let antes = "";
  let iguais = 0;
  for (let i = 0; i < 60 && iguais < 4; i++) {
    await page.waitForTimeout(500);
    const agora = (await idsNaTela(page)).join();
    iguais = agora === antes ? iguais + 1 : 0;
    antes = agora;
  }
}

/** Aperta "Carregar mais" até o fim; devolve ids e quantas páginas. */
async function listaInteira(page: Page) {
  await assentar(page);
  let paginas = 1;
  for (let i = 0; i < 30; i++) {
    const mais = page.getByRole("button", { name: "Carregar mais", exact: true }).first();
    if (!(await mais.isVisible().catch(() => false))) break;
    const antes = (await idsNaTela(page)).length;
    await mais.click();
    await expect.poll(async () => (await idsNaTela(page)).length, { timeout: 20_000 }).toBeGreaterThan(antes);
    paginas++;
    await assentar(page);
  }
  return { ids: await idsNaTela(page), paginas };
}

async function numeroDaFila(page: Page): Promise<number> {
  const selo = page.getByRole("tab", { name: /^Fila/ }).getByTestId("contador-da-aba");
  return (await selo.count()) === 0 ? 0 : Number((await selo.innerText()).replace(/\D/g, ""));
}
/** O número estabilizado; espera até 20 s ele chegar ao esperado. */
async function numeroEsperando(page: Page, esperado: number) {
  await expect.poll(() => numeroDaFila(page), { timeout: 20_000 }).toBe(esperado).catch(() => {});
  return numeroDaFila(page);
}

function comparar(tela: string[], esperado: string[]) {
  const unicos = new Set(tela);
  const quer = new Set(esperado);
  const repetidos = tela.length - unicos.size;
  const faltando = esperado.filter((id) => !unicos.has(id)).length;
  const sobrando = [...unicos].filter((id) => !quer.has(id)).length;
  return { ok: !repetidos && !faltando && !sobrando, texto: `lista=${tela.length} esperado=${esperado.length} repetidos=${repetidos} faltando=${faltando} sobrando=${sobrando}` };
}

async function abrir(page: Page, url: string) {
  await page.goto("/app");
  await page.evaluate(() => window.localStorage.clear());
  await page.goto(url);
  await page.locator("[data-conversation-id]").first().waitFor({ timeout: 30_000 });
  await assentar(page);
}

async function comFiltro(page: Page, largura: Largura, acao: () => Promise<void>) {
  if (largura === 375) {
    await page.getByTestId("abrir-filtros").click();
    await page.getByTestId("gaveta-de-filtros").waitFor();
  }
  await acao();
  if (largura === 375) {
    await page.keyboard.press("Escape");
    await page.getByTestId("gaveta-de-filtros").waitFor({ state: "hidden" });
  }
  await assentar(page);
}

async function print(page: Page, nome: string) {
  await page.screenshot({ path: `${PRINTS}/${nome}.png` }).catch(() => {});
}

test("QA tela da Fila: itens 1 a 7", async ({ browser }) => {
  test.setTimeout(45 * 60_000);
  mkdirSync(PRINTS, { recursive: true });
  const mundo = await criarMundo();

  // Setores ligados, para o filtro "Todas as filas" aparecer.
  for (const chave of ["MODULO_SETORES", "MODULO_PAINEL_ATENDIMENTO"]) {
    const r = await db.from("platform_config").upsert({ chave, valor: "ligado", eh_segredo: false, semeado_do_env: false }, { onConflict: "chave" });
    if (r.error) throw new Error(r.error.message);
  }
  const s = await db.from("attendant_sectors").insert({ organization_id: mundo.org, name: NOME_DO_SETOR }).select("id").single();
  if (s.error) throw new Error(s.error.message);
  const setor = s.data.id as string;
  const m = await db.from("attendant_sector_members").insert({ organization_id: mundo.org, sector_id: setor, user_id: mundo.usuarios.comercial.id });
  if (m.error) throw new Error(m.error.message);

  await semear(mundo, setor);

  // "Só reagiu": há mensagem recebida, mas sem data da última recebida (estado imitado no banco).
  const reagiu = await mundo.conversaNova("Comercial", "reacao inventada");
  await porSql(`update public.conversations set last_inbound_at = null, awaiting_since = null where id = $1`, [reagiu.id]);
  const paraAssumir: Conversa[] = [];
  for (let i = 0; i < CELULAS.length; i++) paraAssumir.push(await mundo.conversaNova("Comercial", `assumir ${i}`));

  const erros: string[] = [];
  const paginas = {} as Record<Papel, Page>;
  for (const papel of ["admin", "comercial"] as const) {
    const page = await mundo.entrar(browser, papel);
    page.setDefaultTimeout(15_000);
    page.on("pageerror", (e) => erros.push(`${papel} js: ${e.message.slice(0, 160)} em ${new URL(page.url()).pathname}`));
    page.on("response", (r) => {
      if (r.status() >= 400) erros.push(`${papel} ${r.status()} ${r.request().method()} ${new URL(r.url()).pathname.replace(/[0-9a-f-]{36}/g, ":id")}`);
    });
    paginas[papel] = page;
  }

  const escopo = (papel: Papel, linhas: Linha[]) => (papel === "admin" ? linhas : linhas.filter((l) => l.numero === mundo.numeros.Comercial.id));
  const ids = (l: Linha[]) => l.map((x) => x.id);
  const viewport = async (papel: Papel, largura: Largura) => {
    const page = paginas[papel];
    await page.setViewportSize(largura === 1440 ? { width: 1440, height: 900 } : { width: 375, height: 812 });
    return page;
  };

  // ── Parte A: só leitura (itens 1, 2, 5, 6) ────────────────────────────────
  for (const [papel, largura] of CELULAS) {
    const page = await viewport(papel, largura);
    const todas = escopo(papel, await abertasSemDono(mundo));
    const fila = todas.filter((l) => l.escreveu);
    const nunca = todas.filter((l) => !l.escreveu);
    anotar("0", papel, largura, "INFO", `banco: abertas sem dono=${todas.length} escreveram=${fila.length} nunca=${nunca.length}`);

    await checar("1-fila", papel, largura, async () => {
      await abrir(page, "/app/inbox?filter=unassigned");
      await print(page, `${papel}-${largura}-fila`);
      const { ids: tela } = await listaInteira(page);
      const vazou = nunca.filter((l) => tela.includes(l.id)).length;
      const temReagiu = tela.includes(reagiu.id);
      return [vazou === 0 && temReagiu, `quem nunca escreveu na Fila=${vazou} de ${nunca.length}; quem só reagiu na Fila=${temReagiu ? "sim" : "não"}`];
    });

    for (const ordem of ["espera", "recentes"] as const) {
      await checar(`2-${ordem}`, papel, largura, async () => {
        await abrir(page, "/app/inbox?filter=unassigned");
        await page.getByTestId(`ordem-da-fila-${ordem}`).click();
        const { ids: tela, paginas: n } = await listaInteira(page);
        const selo = await numeroEsperando(page, fila.length);
        const c = comparar(tela, ids(fila));
        return [c.ok && selo === tela.length && n > 3, `numero=${selo} ${c.texto} paginas=${n}`];
      });
    }

    await checar("1-todas", papel, largura, async () => {
      await abrir(page, "/app/inbox?filter=all");
      const aba = await page.getByRole("tab", { name: /^Todas/ }).isVisible();
      const { ids: tela } = await listaInteira(page);
      const faltam = nunca.filter((l) => !tela.includes(l.id)).length;
      await print(page, `${papel}-${largura}-todas`);
      return [faltam === 0, `quem nunca escreveu em Todas=${nunca.length - faltam} de ${nunca.length}; aba Todas visível=${aba ? "sim" : "não (aberta pelo endereço)"}; lista=${tela.length}`];
    });

    const filtros: Array<[string, Linha[], () => Promise<void>]> = [
      ["5-numero", fila.filter((l) => l.numero === mundo.numeros.Comercial.id), async () => {
        await page.getByRole("combobox", { name: "Filtrar por número de WhatsApp" }).click();
        await page.getByRole("option", { name: /Comercial/ }).click();
      }],
      ["5-setor", fila.filter((l) => l.setor === setor), async () => {
        await page.getByRole("combobox", { name: "Filtrar por fila" }).click();
        await page.getByRole("option", { name: new RegExp(NOME_DO_SETOR) }).click();
      }],
      ["5-etiqueta", fila.filter((l) => l.etiqueta), async () => {
        await page.getByRole("button", { name: "Filtrar por tag" }).click();
        await page.getByRole("menuitemcheckbox", { name: ETIQUETA }).click();
        await page.keyboard.press("Escape");
      }],
      ["5-nao-lidos", fila.filter((l) => l.naoLida), async () => {
        await page.getByRole("button", { name: "Não lidos", exact: true }).click();
      }],
    ];
    for (const [item, esperado, ligar] of filtros) {
      await checar(item, papel, largura, async () => {
        await abrir(page, "/app/inbox?filter=unassigned");
        await comFiltro(page, largura, ligar);
        const { ids: tela } = await listaInteira(page);
        const selo = await numeroEsperando(page, esperado.length);
        await print(page, `${papel}-${largura}-${item}`);
        const c = comparar(tela, ids(esperado));
        return [c.ok && selo === tela.length, `numero=${selo} ${c.texto}`];
      });
    }

    for (const termo of ["Nunquinha", "Semdata"]) {
      await checar(`5-busca-${termo}`, papel, largura, async () => {
        await abrir(page, "/app/inbox?filter=unassigned");
        const antes = await numeroDaFila(page);
        await page.getByRole("textbox", { name: "Buscar conversas" }).or(page.getByRole("searchbox", { name: "Buscar conversas" })).fill(termo);
        await page.waitForTimeout(2500);
        const { ids: tela } = await listaInteira(page);
        const depois = await numeroDaFila(page);
        const u = new Set(tela);
        const deNunca = nunca.filter((l) => u.has(l.id)).length;
        await print(page, `${papel}-${largura}-busca-${termo}`);
        anotar(`5-busca-${termo}`, papel, largura, "INFO", `vê ${u.size} conversas (de quem nunca escreveu: ${deNunca}); número da Fila antes=${antes} durante a busca=${depois}`);
        return [u.size > 0 && tela.length === u.size, `busca trouxe ${u.size}, repetidas=${tela.length - u.size}`];
      });
    }

    await checar("6-painel", papel, largura, async () => {
      await page.goto("/app/painel");
      await page.getByRole("heading", { name: "Aguardando atendimento" }).waitFor({ timeout: 30_000 });
      await page.waitForTimeout(5000);
      const colunas: string[] = [];
      for (const nome of ["Aguardando atendimento", "Em atendimento", "Atendidos hoje"]) {
        const sec = page.locator("section").filter({ has: page.getByRole("heading", { name: nome }) });
        const txt = (await sec.first().innerText()).split("\n").map((t) => t.trim()).filter(Boolean);
        colunas.push(`${nome}=${txt.find((t) => /^\d+$/.test(t)) ?? "?"}`);
      }
      await print(page, `${papel}-${largura}-painel`);
      return [true, colunas.join("; ")];
    });

    await checar("6-simples", papel, largura, async () => {
      const liga = async (v: boolean) => {
        const r = await db.from("organizations").update({ settings: { inbox_simples: v } }).eq("id", mundo.org);
        if (r.error) throw new Error(r.error.message);
      };
      await liga(true);
      try {
        await abrir(page, "/app/inbox?filter=unassigned");
        const rotulo = (await page.getByRole("combobox", { name: "De quem" }).innerText()).trim();
        const { ids: tela } = await listaInteira(page);
        await print(page, `${papel}-${largura}-simples-sem-dono`);
        const c = comparar(tela, ids(fila));
        return [c.ok, `seletor="${rotulo}" ${c.texto}`];
      } finally {
        await liga(false);
      }
    });
  }

  // ── Parte B: muda dados (itens 3 e 4) ─────────────────────────────────────
  for (const [i, [papel, largura]] of CELULAS.entries()) {
    const page = await viewport(papel, largura);

    await checar("3-escreveu-com-tela-aberta", papel, largura, async () => {
      const telefone = `55009${String(3000 + 10 + i).padStart(7, "0")}`;
      const alvo = await db.from("contacts").select("id").eq("organization_id", mundo.org).eq("phone_number", `+${telefone}`).single();
      const conv = await db.from("conversations").select("id").eq("contact_id", alvo.data!.id).single();
      const id = conv.data!.id as string;
      await abrir(page, "/app/inbox?filter=unassigned");
      await page.getByTestId("ordem-da-fila-recentes").click();
      await assentar(page);
      const antesEstava = (await idsNaTela(page)).includes(id);
      const antes = await numeroDaFila(page);
      await page.evaluate(() => ((window as unknown as { semRecarga: boolean }).semRecarga = true));
      await page.waitForTimeout(3000);
      await mundo.receber("Comercial", telefone, `primeira mensagem ${i} ${mundo.marca}`);
      const inicio = Date.now();
      await expect.poll(async () => (await idsNaTela(page)).includes(id) && (await numeroDaFila(page)) === antes + 1, { timeout: 30_000 }).toBe(true).catch(() => {});
      const seg = ((Date.now() - inicio) / 1000).toFixed(1);
      const entrou = (await idsNaTela(page)).includes(id);
      const depois = await numeroDaFila(page);
      const semRecarga = await page.evaluate(() => (window as unknown as { semRecarga?: boolean }).semRecarga === true);
      const msg = await db.from("messages").select("conversation_id").eq("organization_id", mundo.org).eq("body", `primeira mensagem ${i} ${mundo.marca}`).single();
      await print(page, `${papel}-${largura}-escreveu`);
      return [!antesEstava && entrou && depois === antes + 1 && semRecarga && msg.data?.conversation_id === id,
        `antes na Fila=${antesEstava ? "sim" : "não"}; depois=${entrou ? "sim" : "não"}; número ${antes}→${depois}; sem recarregar=${semRecarga}; mesma conversa=${msg.data?.conversation_id === id}; ${seg}s`];
    });

    await checar("4-assumir", papel, largura, async () => {
      const alvo = paraAssumir[i]!;
      await abrir(page, "/app/inbox?filter=unassigned");
      await page.getByTestId("ordem-da-fila-recentes").click();
      await assentar(page);
      const item = page.locator(`[data-conversation-id="${alvo.id}"]`);
      await item.waitFor();
      const antes = await numeroDaFila(page);
      await item.click();
      await page.getByRole("button", { name: "Assumir", exact: true }).first().click();
      await expect.poll(async () => (await mundo.conversaNoBanco(alvo.id)).assigned_to_user_id, { timeout: 20_000 }).toBe(mundo.usuarios[papel].id);
      if (largura === 375) await page.getByRole("button", { name: "Conversas" }).first().click();
      await expect.poll(async () => (await idsNaTela(page)).includes(alvo.id), { timeout: 20_000 }).toBe(false).catch(() => {});
      const depois = await numeroEsperando(page, antes - 1);
      const ficou = (await idsNaTela(page)).includes(alvo.id);
      await print(page, `${papel}-${largura}-assumiu`);
      return [!ficou && depois === antes - 1, `saiu da Fila=${ficou ? "não" : "sim"}; número ${antes}→${depois}`];
    });
  }

  // ── Item 7 ────────────────────────────────────────────────────────────────
  const contagem = new Map<string, number>();
  for (const e of erros) contagem.set(e, (contagem.get(e) ?? 0) + 1);
  anotar("7-erros", "todos", "-", contagem.size === 0 ? "PASSOU" : "FALHOU",
    contagem.size === 0 ? "0 erro de JavaScript, 0 resposta 4xx/5xx" : [...contagem].map(([k, n]) => `${n}x ${k}`).join(" ; "));
  writeFileSync(`${PRINTS}/resultado.txt`, resultados.join("\n") + "\n");
  expect(resultados.filter((r) => r.includes("|FALHOU|"))).toEqual([]);
});
