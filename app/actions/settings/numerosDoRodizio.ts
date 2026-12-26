"use server";

// Os números do rodízio (fork NODZ, migration 9026): pausar, trocar, escolher em
// quais links cada um atende. Muda só a fila: nome, mensagem e destino do link
// são de `linksComRodizio.ts`.
import type { SupabaseClient } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { quemMexeNosLinks } from "@/lib/plataformas-de-anuncio/rastreio/acesso";
import {
  comNumero,
  semNumero,
  soDigitos,
  trocarNumero,
} from "@/lib/plataformas-de-anuncio/rastreio/numeros-do-rodizio";
import {
  linkDeOutroSetor,
  recorteDosLinks,
  type RecorteDosLinks,
} from "@/lib/plataformas-de-anuncio/rastreio/recorte";
import {
  listarLinksComRodizio,
  numerosDeWhatsapp,
  type LinkComRodizio,
} from "@/lib/plataformas-de-anuncio/rastreio/rodizio";
import { createAdminClient } from "@/lib/supabase/admin";

type Resultado = { ok: true; mudados: number } | { ok: false; error: string };
const TELA = "/app/links";
const FALHOU = "Não foi possível salvar. Atualize a página e tente novamente.";

const DE_OUTRO_SETOR = "Este número é de outro setor. Peça a um administrador.";

const telefone = z.string().regex(/^[1-9][0-9]{7,14}$/);
/** Conexão do CRM (id) ou número avulso (telefone). */
const chave = z.union([z.uuid(), telefone]);

type Contexto = {
  admin: SupabaseClient;
  orgId: string;
  userId: string;
  /** Só os que a pessoa pode mudar: os de outro setor ficam como estão. */
  links: LinkComRodizio[];
  alheios: LinkComRodizio[];
  recorte: RecorteDosLinks;
  /** Id da conexão → telefone em dígitos. */
  fones: Map<string, string>;
};

async function abrir(): Promise<({ ok: true } & Contexto) | { ok: false; error: string }> {
  const quem = await quemMexeNosLinks();
  if (!quem.ok) return quem;
  const admin = createAdminClient();
  try {
    const [links, numeros] = await Promise.all([
      listarLinksComRodizio(admin, quem.orgId),
      numerosDeWhatsapp(admin, quem.orgId),
    ]);
    const fones = new Map(numeros.map((n) => [n.id, soDigitos(n.phone_number)]));
    const recorte = recorteDosLinks(quem.bloqueados, numeros);
    const alheios = links.filter((l) => linkDeOutroSetor(l, recorte));
    return {
      ok: true,
      admin,
      orgId: quem.orgId,
      userId: quem.userId,
      links: links.filter((l) => !alheios.includes(l)),
      alheios,
      recorte,
      fones,
    };
  } catch {
    return { ok: false, error: FALHOU };
  }
}

/** O avulso que é, na verdade, um número do CRM vira o do CRM: senão atenderia duas vezes. */
function canonica(ctx: Contexto, valor: string): string | null {
  if (ctx.fones.has(valor)) return valor;
  if (!telefone.safeParse(valor).success) return null;
  return [...ctx.fones].find(([, fone]) => fone === valor)?.[0] ?? valor;
}

/** Número de conexão de outro setor, ou externo que atende num link de outro setor. */
const numeroAlheio = (ctx: Contexto, chave: string) =>
  ctx.recorte.numeros.has(chave) || ctx.alheios.some((l) => l.avulsos.includes(chave));

/** Grava a fila e o número reserva do link (o que atende se a fila falhar). */
async function gravarFila(
  ctx: Contexto,
  link: LinkComRodizio,
  campos: Partial<Pick<LinkComRodizio, "numeros" | "avulsos" | "pular_caidos" | "lote">>,
): Promise<boolean> {
  const nova = { ...link, ...campos };
  const { data, error } = await ctx.admin
    .from("ad_tracking_link_rodizio")
    .update(campos)
    .eq("organization_id", ctx.orgId)
    .eq("link_id", link.id)
    .select("link_id")
    .maybeSingle();
  if (error || !data) return false;
  const reserva = [...nova.numeros.map((id) => ctx.fones.get(id)), ...nova.avulsos].find(
    (f) => f && telefone.safeParse(f).success,
  );
  if (!reserva || `+${reserva}` === link.whatsapp_e164) return true;
  const { error: erroReserva } = await ctx.admin
    .from("ad_tracking_links")
    .update({ whatsapp_e164: `+${reserva}` })
    .eq("organization_id", ctx.orgId)
    .eq("id", link.id);
  return !erroReserva;
}

/** Aplica a mudança nos links que mudaram. Repetir depois de uma falha no meio é seguro. */
async function gravarFilas(ctx: Contexto, novas: LinkComRodizio[]): Promise<Resultado> {
  const antes = new Map(ctx.links.map((l) => [l.id, l]));
  const mudaram = novas.filter((n) => {
    const a = antes.get(n.id)!;
    return a.numeros.join() !== n.numeros.join() || a.avulsos.join() !== n.avulsos.join();
  });
  const vazio = mudaram.find((n) => !n.destino_url && n.numeros.length + n.avulsos.length === 0);
  if (vazio)
    return {
      ok: false,
      error: "Um dos links ficaria sem nenhum número. Coloque outro número nele antes.",
    };
  if (mudaram.some((n) => n.numeros.length > 30 || n.avulsos.length > 30))
    return { ok: false, error: "Cada link aceita até 30 números." };
  for (const n of mudaram) {
    const l = antes.get(n.id)!;
    if (!(await gravarFila(ctx, l, { numeros: n.numeros, avulsos: n.avulsos })))
      return { ok: false, error: FALHOU };
  }
  return { ok: true, mudados: mudaram.length };
}

async function gravarFicha(
  ctx: Contexto,
  fone: string,
  campos: { apelido?: string | null; pausado?: boolean },
): Promise<boolean> {
  const { error } = await ctx.admin
    .from("ad_rodizio_numeros")
    .upsert(
      { organization_id: ctx.orgId, telefone: fone, ...campos },
      { onConflict: "organization_id,telefone" },
    );
  return !error;
}

async function registrar(
  ctx: Contexto,
  action: "ad_rodizio_numero.updated" | "ad_rodizio_numero.replaced",
  metadata: Record<string, unknown>,
) {
  await audit({
    action,
    actorUserId: ctx.userId,
    organizationId: ctx.orgId,
    resourceType: "ad_rodizio_numeros",
    resourceId: null,
    metadata,
  });
  revalidatePath(TELA);
}

/** Pausa ou reativa em TODOS os links. O número continua nas filas, só não recebe clique. */
export async function pausarNumeroDoRodizio(valor: string, pausado: boolean): Promise<Resultado> {
  const lido = chave.safeParse(valor);
  if (!lido.success || typeof pausado !== "boolean") return { ok: false, error: FALHOU };
  const ctx = await abrir();
  if (!ctx.ok) return ctx;
  // Pelo telefone também: digitar o número do suporte não pode pausar o suporte.
  if (numeroAlheio(ctx, canonica(ctx, lido.data) ?? lido.data))
    return { ok: false, error: DE_OUTRO_SETOR };
  const fone = ctx.fones.get(lido.data) ?? lido.data;
  if (!telefone.safeParse(fone).success)
    return { ok: false, error: "Este número ainda não tem telefone conectado." };
  if (!(await gravarFicha(ctx, fone, { pausado }))) return { ok: false, error: FALHOU };
  await registrar(ctx, "ad_rodizio_numero.updated", { final: fone.slice(-4), pausado });
  return { ok: true, mudados: 1 };
}

const colocarSchema = z.object({
  chave,
  /** Só para número avulso: o do CRM tem o nome dele em Conexões. */
  apelido: z.string().trim().max(60).nullable(),
  links: z.array(z.uuid()).max(500),
});

/** Põe o número exatamente nestes links: entra no fim da fila dos novos, sai dos outros. */
export async function definirLinksDoNumero(
  input: z.infer<typeof colocarSchema>,
): Promise<Resultado> {
  const lido = colocarSchema.safeParse(input);
  if (!lido.success) return { ok: false, error: "Confira o número, com DDD." };
  const ctx = await abrir();
  if (!ctx.ok) return ctx;
  const numero = canonica(ctx, lido.data.chave);
  if (!numero) return { ok: false, error: "Este número não existe mais. Atualize a página." };
  if (numeroAlheio(ctx, numero)) return { ok: false, error: DE_OUTRO_SETOR };
  const pedidos = new Set(lido.data.links);
  const r = await gravarFilas(
    ctx,
    ctx.links.map((l) => {
      if (l.destino_url) return l;
      // O mesmo telefone digitado como avulso sai junto: um número, uma vez na fila.
      const fone = ctx.fones.get(numero);
      const limpo = fone ? { ...l, avulsos: l.avulsos.filter((a) => a !== fone) } : l;
      return pedidos.has(l.id) ? comNumero(limpo, numero) : semNumero(limpo, numero);
    }),
  );
  if (!r.ok) return r;
  if (
    !ctx.fones.has(numero) &&
    !(await gravarFicha(ctx, numero, { apelido: lido.data.apelido || null }))
  )
    return { ok: false, error: FALHOU };
  await registrar(ctx, "ad_rodizio_numero.updated", {
    final: (ctx.fones.get(numero) ?? numero).slice(-4),
    links: pedidos.size,
    mudados: r.mudados,
  });
  return r;
}

/** Troca um número por outro em todos os links onde ele está, no mesmo lugar da fila. */
export async function substituirNumeroDoRodizio(de: string, para: string): Promise<Resultado> {
  const lido = z.tuple([chave, chave]).safeParse([de, para]);
  if (!lido.success) return { ok: false, error: "Confira o número, com DDD." };
  const ctx = await abrir();
  if (!ctx.ok) return ctx;
  const novo = canonica(ctx, lido.data[1]);
  if (!novo) return { ok: false, error: "Este número não existe mais. Atualize a página." };
  if (numeroAlheio(ctx, lido.data[0]) || numeroAlheio(ctx, novo))
    return { ok: false, error: DE_OUTRO_SETOR };
  if (novo === lido.data[0]) return { ok: false, error: "Escolha um número diferente." };
  if (ctx.fones.has(novo) && !ctx.fones.get(novo))
    return { ok: false, error: "Este número ainda não tem telefone conectado." };
  const r = await gravarFilas(
    ctx,
    ctx.links.map((l) => trocarNumero(l, lido.data[0], novo)),
  );
  if (!r.ok) return r;
  await registrar(ctx, "ad_rodizio_numero.replaced", {
    de: (ctx.fones.get(lido.data[0]) ?? lido.data[0]).slice(-4),
    para: (ctx.fones.get(novo) ?? novo).slice(-4),
    mudados: r.mudados,
  });
  return r;
}

/** Liga ou desliga "pular número desconectado" em todos os links que a pessoa cuida. */
export async function pularDesconectadosEmTodos(pular: boolean): Promise<Resultado> {
  if (typeof pular !== "boolean") return { ok: false, error: FALHOU };
  const ctx = await abrir();
  if (!ctx.ok) return ctx;
  const { data, error } = await ctx.admin
    .from("ad_tracking_link_rodizio")
    .update({ pular_caidos: pular })
    .eq("organization_id", ctx.orgId)
    .is("destino_url", null)
    .in(
      "link_id",
      ctx.links.map((l) => l.id),
    )
    .neq("pular_caidos", pular)
    .select("link_id");
  if (error) return { ok: false, error: FALHOU };
  const mudados = data?.length ?? 0;
  await registrar(ctx, "ad_rodizio_numero.updated", { pular_caidos: pular, mudados });
  return { ok: true, mudados };
}
