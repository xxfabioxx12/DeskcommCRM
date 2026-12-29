/**
 * Mundo inventado das specs `qa-dc28-*`: uma organização nova, dois setores
 * (um número cada, um atendente cada) e um gerente. Nada de dado real: nomes,
 * e-mails e telefones são fictícios. As mensagens entram pelo webhook de verdade.
 */
import { randomInt, randomUUID } from "node:crypto";

import { createClient } from "@supabase/supabase-js";
import pg from "pg";

import { credenciaisSupabaseDeTeste } from "../../../scripts/lib/env-de-teste";
import { esperarARevelacaoNasCargas, expect, type Browser, type Page } from "./test";

const credenciais = credenciaisSupabaseDeTeste();
export const db = createClient(credenciais.url, credenciais.serviceRole, { auth: { persistSession: false } });
const APP_URL = `http://localhost:${process.env.E2E_PORT ?? "3001"}`;

export type Papel = "comercial" | "suporte" | "gerente" | "admin";
export type Setor = "Comercial" | "Suporte";
type Numero = { id: string; sessao: string; token: string };
export type Conversa = { id: string; contato: string; telefone: string; texto: string; setor: Setor };

async function insere(tabela: string, valores: Record<string, unknown>): Promise<Record<string, string>> {
  const { data, error } = await db.from(tabela).insert(valores).select("*").single();
  if (error) throw new Error(`${tabela}: ${error.message}`);
  return data as Record<string, string>;
}

/** As regras de responsável não têm escrita pela API, nem com a chave de serviço. */
export async function porSql(sql: string, valores: unknown[]): Promise<void> {
  const cliente = new pg.Client({ connectionString: credenciais.dbUrl });
  await cliente.connect();
  try {
    await cliente.query(sql, valores);
  } finally {
    await cliente.end();
  }
}

export async function criarMundo() {
  const marca = randomUUID().slice(0, 8);
  const senha = `Local-${randomUUID()}!`;
  const org = (
    await insere("organizations", {
      display_name: `QA ${marca}`,
      legal_name: `QA ${marca}`,
      slug: `qa-dc28-${marca}`,
      onboarded_at: new Date().toISOString(),
    })
  ).id!;

  const nomes: Record<Papel, string> = { comercial: `Ana Comercial ${marca}`, suporte: `Bia Suporte ${marca}`, gerente: `Gil Gerente ${marca}`, admin: `Ada Admin ${marca}` };
  const usuarios = {} as Record<Papel, { id: string; email: string; nome: string }>;
  for (const papel of Object.keys(nomes) as Papel[]) {
    const email = `${papel}-${marca}@qa.invalid`;
    const criado = await db.auth.admin.createUser({ email, password: senha, email_confirm: true, user_metadata: { full_name: nomes[papel] } });
    if (criado.error || !criado.data.user) throw new Error(`usuário ${papel}: ${criado.error?.message}`);
    usuarios[papel] = { id: criado.data.user.id, email, nome: nomes[papel] };
    const vinculo = await db.from("user_organizations").insert({
      organization_id: org,
      user_id: criado.data.user.id,
      role: papel === "gerente" ? "manager" : papel === "admin" ? "admin" : "agent",
      accepted_at: new Date().toISOString(),
    });
    if (vinculo.error) throw new Error(vinculo.error.message);
  }

  const numeros = {} as Record<Setor, Numero>;
  for (const [setor, dono] of [["Comercial", "comercial"], ["Suporte", "suporte"]] as const) {
    const sessao = `qa-${setor.toLowerCase()}-${marca}`;
    const linha = await insere("channel_sessions", {
      organization_id: org,
      waha_session_name: sessao,
      display_name: `${setor} · ${marca}`,
      status: "WORKING",
      webhook_secret_encrypted: "\\x00",
    });
    numeros[setor] = { id: linha.id!, sessao, token: linha.webhook_path_token! };
    await porSql(
      `with p as (insert into public.channel_routing_policies (organization_id, channel_session_id) values ($1, $2) returning id)
       insert into public.channel_routing_responsibles (organization_id, policy_id, user_id) select $1, p.id, $3 from p`,
      [org, linha.id, usuarios[dono].id],
    );
  }

  /** Entrega o mesmo evento que o WhatsApp entregaria. `idExterno` repetido = reentrega. */
  async function receber(setor: Setor, telefone: string, texto: string, idExterno = `false_${telefone}@c.us_${randomUUID()}`) {
    const resposta = await fetch(`${APP_URL}/api/v1/webhooks/waha/${numeros[setor].token}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        event: "message",
        session: numeros[setor].sessao,
        payload: { id: idExterno, from: `${telefone}@c.us`, fromMe: false, body: texto, type: "chat", timestamp: Math.floor(Date.now() / 1000) },
      }),
    });
    expect(resposta.status, await resposta.text()).toBe(200);
  }

  async function conversaNova(setor: Setor, rotulo: string): Promise<Conversa> {
    const telefone = `550090${randomInt(1_000_000, 9_999_999)}`;
    const texto = `${rotulo} ${marca}`;
    await receber(setor, telefone, texto);
    const linha = () => db.from("messages").select("conversation_id, contact_id").eq("organization_id", org).eq("body", texto).maybeSingle();
    await expect.poll(async () => (await linha()).data?.conversation_id ?? null, { timeout: 30_000 }).not.toBeNull();
    const { data } = await linha();
    return { id: data!.conversation_id as string, contato: data!.contact_id as string, telefone, texto, setor };
  }

  async function conversaNoBanco(id: string) {
    const { data, error } = await db.from("conversations").select("status, assigned_to_user_id, channel_session_id, contact_id").eq("id", id).single();
    if (error) throw new Error(error.message);
    return data as { status: string; assigned_to_user_id: string | null; channel_session_id: string; contact_id: string };
  }

  async function quantasMensagens(texto: string): Promise<number> {
    const { count, error } = await db.from("messages").select("id", { count: "exact", head: true }).eq("organization_id", org).eq("body", texto);
    if (error) throw new Error(error.message);
    return count ?? 0;
  }

  /** Cada pessoa num navegador próprio (cookies separados). */
  async function entrar(browser: Browser, papel: Papel): Promise<Page> {
    const contexto = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    contexto.on("page", esperarARevelacaoNasCargas);
    const page = await contexto.newPage();
    await page.goto("/login");
    await page.locator("#email").fill(usuarios[papel].email);
    await page.locator("#password").fill(senha);
    await page.getByRole("button", { name: "Entrar", exact: true }).click();
    await page.waitForURL(/\/app(\/|$)/, { timeout: 30_000 });
    return page;
  }

  async function apagar() {
    await db.from("organizations").delete().eq("id", org);
    for (const u of Object.values(usuarios)) await db.auth.admin.deleteUser(u.id);
  }

  return { marca, org, usuarios, numeros, receber, conversaNova, conversaNoBanco, quantasMensagens, entrar, apagar };
}

export type Mundo = Awaited<ReturnType<typeof criarMundo>>;

export const itemDaLista = (page: Page, id: string) => page.locator(`[data-conversation-id="${id}"]`);
export const balao = (page: Page, texto: string) => page.getByTestId("message-bubble").filter({ hasText: texto });
