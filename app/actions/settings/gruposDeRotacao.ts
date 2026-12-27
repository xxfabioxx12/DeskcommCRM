"use server";

// Grupos de rotação (fork NODZ, migration 9029): quem recebe os cliques, em que
// ordem e com que peso, a página de contingência e a zeragem dos contadores.
// Tudo passa pela mesma porta dos links (`rastreio/acesso.ts`); zerar é só do
// administrador.
import type { SupabaseClient } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { audit } from "@/lib/audit";
import type { AuditAction } from "@/lib/audit/actions";
import { quemMexeNosLinks } from "@/lib/plataformas-de-anuncio/rastreio/acesso";
import { soDigitos } from "@/lib/plataformas-de-anuncio/rastreio/numeros-do-rodizio";
import {
  linkDeOutroSetor,
  recorteDosLinks,
  type RecorteDosLinks,
} from "@/lib/plataformas-de-anuncio/rastreio/recorte";
import { numerosDeWhatsapp } from "@/lib/plataformas-de-anuncio/rastreio/rodizio";
import {
  grupoSchema,
  mudancaDeNumerosSchema,
  zeragemSchema,
  type GrupoInput,
  type MudancaDeNumeros,
  type ZeragemInput,
} from "@/lib/plataformas-de-anuncio/rastreio/rotacao";
import { createAdminClient } from "@/lib/supabase/admin";

type Resultado = { ok: true; id: string } | { ok: false; error: string };
const TELA = "/app/links";
const FALHOU = "Não foi possível salvar. Atualize a página e tente novamente.";
const DE_OUTRO_SETOR = "Este grupo é de outro setor. Peça a um administrador.";
const NUMERO_DE_OUTRO_SETOR = "Este número é de outro setor. Peça a um administrador.";

interface Membro {
  id: string;
  numero_id: string | null;
  avulso: string | null;
  ordem: number;
  peso: number;
  removido: boolean;
}
type Contexto = {
  admin: SupabaseClient;
  orgId: string;
  userId: string;
  administra: boolean;
  recorte: RecorteDosLinks;
  /** Id da conexão → telefone em dígitos. */
  fones: Map<string, string>;
};

async function abrir(): Promise<({ ok: true } & Contexto) | { ok: false; error: string }> {
  const quem = await quemMexeNosLinks();
  if (!quem.ok) return quem;
  const admin = createAdminClient();
  const numeros = await numerosDeWhatsapp(admin, quem.orgId).catch(() => null);
  if (!numeros) return { ok: false, error: FALHOU };
  return {
    ok: true,
    admin,
    orgId: quem.orgId,
    userId: quem.userId,
    administra: quem.administra,
    recorte: recorteDosLinks(quem.bloqueados, numeros),
    fones: new Map(numeros.map((n) => [n.id, soDigitos(n.phone_number)])),
  };
}

/** O grupo com os números dele, se é da empresa e do setor de quem pediu. */
async function abrirGrupo(
  ctx: Contexto,
  grupoId: string,
): Promise<{ ok: true; nome: string; membros: Membro[] } | { ok: false; error: string }> {
  const [grupo, membros] = await Promise.all([
    ctx.admin
      .from("ad_rodizio_grupos")
      .select("nome,setor")
      .eq("organization_id", ctx.orgId)
      .eq("id", grupoId)
      .maybeSingle(),
    ctx.admin
      .from("ad_rodizio_membros")
      .select("id,numero_id,avulso,ordem,peso,removido")
      .eq("organization_id", ctx.orgId)
      .eq("grupo_id", grupoId)
      .order("ordem", { ascending: true }),
  ]);
  if (grupo.error || membros.error) return { ok: false, error: FALHOU };
  if (!grupo.data) return { ok: false, error: "Este grupo não existe mais. Atualize a página." };
  const g = grupo.data as { nome: string; setor: string | null };
  const lista = (membros.data ?? []) as Membro[];
  const numeros = lista.flatMap((m) => (m.numero_id && !m.removido ? [m.numero_id] : []));
  if (linkDeOutroSetor({ numeros, setor: g.setor }, ctx.recorte))
    return { ok: false, error: DE_OUTRO_SETOR };
  return { ok: true, nome: g.nome, membros: lista };
}

async function registrar(
  ctx: Contexto,
  action: AuditAction,
  resourceType: "ad_rodizio_grupos" | "ad_rodizio_zeragens",
  id: string,
  metadata: Record<string, unknown>,
) {
  await audit({
    action,
    actorUserId: ctx.userId,
    organizationId: ctx.orgId,
    resourceType,
    resourceId: id,
    metadata,
  });
  revalidatePath(TELA);
}

export async function salvarGrupoDeRotacao(input: GrupoInput): Promise<Resultado> {
  const lido = grupoSchema.safeParse(input);
  if (!lido.success)
    return {
      ok: false,
      error: "Confira o nome e o contato alternativo: ele começa com https:// ou mailto:.",
    };
  const ctx = await abrir();
  if (!ctx.ok) return ctx;
  const { id, ...campos } = lido.data;
  if (campos.setor && ctx.recorte.setores.has(campos.setor))
    return { ok: false, error: DE_OUTRO_SETOR };
  if (id) {
    const grupo = await abrirGrupo(ctx, id);
    if (!grupo.ok) return grupo;
  }
  const { data, error } = id
    ? await ctx.admin
        .from("ad_rodizio_grupos")
        .update(campos)
        .eq("organization_id", ctx.orgId)
        .eq("id", id)
        .select("id")
        .maybeSingle()
    : await ctx.admin
        .from("ad_rodizio_grupos")
        .insert({ ...campos, organization_id: ctx.orgId })
        .select("id")
        .maybeSingle();
  if (error || !data)
    return {
      ok: false,
      error: error?.code === "23505" ? "Já existe um grupo com esse nome." : FALHOU,
    };
  const grupoId = (data as { id: string }).id;
  await registrar(
    ctx,
    id ? "ad_rodizio_grupo.updated" : "ad_rodizio_grupo.created",
    "ad_rodizio_grupos",
    grupoId,
    {
      grupo: campos.nome,
      ativo: campos.ativo,
      modo: campos.modo,
      auto_incluir: campos.auto_incluir,
      pular_caidos: campos.pular_caidos,
      fixar_dias: campos.fixar_dias,
    },
  );
  return { ok: true, id: grupoId };
}

export async function mudarNumerosDoGrupo(
  grupoId: string,
  input: MudancaDeNumeros,
): Promise<Resultado> {
  const id = z.uuid().safeParse(grupoId);
  const lido = mudancaDeNumerosSchema.safeParse(input);
  if (!id.success || !lido.success)
    return { ok: false, error: "Confira os números e os pesos (de 0 a 1000)." };
  const ctx = await abrir();
  if (!ctx.ok) return ctx;
  const grupo = await abrirGrupo(ctx, id.data);
  if (!grupo.ok) return grupo;
  const m = lido.data;
  const gravar = (campos: Partial<Membro> & { principal?: boolean; saldo?: number }) =>
    ctx.admin
      .from("ad_rodizio_membros")
      .update(campos)
      .eq("organization_id", ctx.orgId)
      .eq("grupo_id", id.data);
  const vivos = grupo.membros.filter((x) => !x.removido);
  const foneDo = (x: Membro | undefined) =>
    x ? (x.avulso ?? ctx.fones.get(x.numero_id ?? "") ?? "") : "";
  const detalhe: Record<string, unknown> = { grupo: grupo.nome, mudanca: m.tipo };

  let erro: { message: string } | null = null;
  switch (m.tipo) {
    case "adicionar": {
      // O telefone digitado que já está no CRM entra como o do CRM: aí se vê se ele cai.
      const doCrm = ctx.fones.has(m.chave)
        ? m.chave
        : [...ctx.fones].find(([, fone]) => fone === m.chave)?.[0];
      if (!doCrm && z.uuid().safeParse(m.chave).success)
        return { ok: false, error: "Este número não existe mais. Atualize a página." };
      if (doCrm && ctx.recorte.numeros.has(doCrm))
        return { ok: false, error: NUMERO_DE_OUTRO_SETOR };
      if (doCrm && !ctx.fones.get(doCrm))
        return { ok: false, error: "Este número ainda não tem telefone conectado." };
      const fone = doCrm ? ctx.fones.get(doCrm)! : m.chave;
      if (vivos.some((x) => foneDo(x) === fone))
        return { ok: false, error: "Este número já está no grupo." };
      if (vivos.length >= 60) return { ok: false, error: "Cada grupo aceita até 60 números." };
      const ordem = Math.max(0, ...vivos.map((x) => x.ordem)) + 1;
      const volta = grupo.membros.find((x) => doCrm && x.numero_id === doCrm);
      ({ error: erro } = volta
        ? await gravar({ removido: false, ordem, saldo: 0 }).eq("id", volta.id)
        : await ctx.admin.from("ad_rodizio_membros").insert({
            organization_id: ctx.orgId,
            grupo_id: id.data,
            numero_id: doCrm ?? null,
            avulso: doCrm ? null : m.chave,
            ordem,
          }));
      if (!erro && !doCrm && m.apelido)
        ({ error: erro } = await ctx.admin
          .from("ad_rodizio_numeros")
          .upsert(
            { organization_id: ctx.orgId, telefone: m.chave, apelido: m.apelido },
            { onConflict: "organization_id,telefone" },
          ));
      detalhe.final = fone.slice(-4);
      break;
    }
    case "remover": {
      const alvo = vivos.find((x) => x.id === m.membro);
      if (!alvo) return { ok: false, error: "Este número já saiu do grupo. Atualize a página." };
      ({ error: erro } = alvo.numero_id
        ? await gravar({ removido: true, principal: false, saldo: 0 }).eq("id", alvo.id)
        : await ctx.admin
            .from("ad_rodizio_membros")
            .delete()
            .eq("organization_id", ctx.orgId)
            .eq("id", alvo.id));
      detalhe.final = foneDo(alvo).slice(-4);
      break;
    }
    case "principal": {
      const alvo = vivos.find((x) => x.id === m.membro);
      if (!alvo) return { ok: false, error: "Este número já saiu do grupo. Atualize a página." };
      ({ error: erro } = await gravar({ principal: false }).eq("principal", true));
      if (!erro) ({ error: erro } = await gravar({ principal: true }).eq("id", alvo.id));
      detalhe.final = foneDo(alvo).slice(-4);
      break;
    }
    case "ordem": {
      const pedidos = new Set(m.membros);
      if (pedidos.size !== vivos.length || vivos.some((x) => !pedidos.has(x.id)))
        return { ok: false, error: "A lista de números mudou. Atualize a página e tente de novo." };
      ({ error: erro } = await ctx.admin.rpc("fn_rodizio_grupo_ordenar", {
        p_org: ctx.orgId,
        p_grupo: id.data,
        p_membros: m.membros,
      }));
      break;
    }
    case "pesos": {
      const conhecidos = m.pesos.filter((p) => vivos.some((x) => x.id === p.membro));
      if (!conhecidos.some((p) => p.peso > 0))
        return { ok: false, error: "Ao menos um número precisa de percentual maior que zero." };
      const r = await Promise.all(
        conhecidos.map((p) => gravar({ peso: p.peso, saldo: 0 }).eq("id", p.membro)),
      );
      erro = r.find((x) => x.error)?.error ?? null;
      detalhe.pesos = conhecidos.map((p) => ({
        final: foneDo(vivos.find((x) => x.id === p.membro)).slice(-4),
        peso: p.peso,
      }));
      break;
    }
  }
  if (erro) return { ok: false, error: FALHOU };
  await registrar(ctx, "ad_rodizio_grupo.numbers_updated", "ad_rodizio_grupos", id.data, detalhe);
  return { ok: true, id: id.data };
}

/** Roda a fila de verdade e desfaz: mostra a ordem dos próximos sem contar clique. */
export async function testarRotacao(
  grupoId: string,
  vezes: number,
): Promise<{ ok: true; telefones: string[] } | { ok: false; error: string }> {
  const lido = z
    .object({ grupoId: z.uuid(), vezes: z.number().int().min(1).max(50) })
    .safeParse({ grupoId, vezes });
  if (!lido.success) return { ok: false, error: FALHOU };
  const ctx = await abrir();
  if (!ctx.ok) return ctx;
  const { data, error } = await ctx.admin.rpc("fn_rodizio_simular", {
    p_org: ctx.orgId,
    p_grupo: lido.data.grupoId,
    p_vezes: lido.data.vezes,
  });
  if (error || !data) return { ok: false, error: "Não foi possível testar. Tente novamente." };
  return { ok: true, telefones: data as string[] };
}

/** Zerar = contar a partir de uma data. Nenhum clique é apagado, e dá para desfazer. */
export async function zerarContadores(input: ZeragemInput): Promise<Resultado> {
  const lido = zeragemSchema.safeParse(input);
  if (!lido.success) return { ok: false, error: "Escolha o que zerar e a data." };
  const ctx = await abrir();
  if (!ctx.ok) return ctx;
  if (!ctx.administra) return { ok: false, error: "Só um administrador pode zerar os contadores." };
  const { escopo, alvo } = lido.data;
  const desde = lido.data.desde ? new Date(lido.data.desde) : new Date();
  if (desde.getTime() > Date.now() + 60_000)
    return { ok: false, error: "A data não pode ser no futuro." };

  // Confere que o alvo é desta empresa e guarda o nome dele, que pode mudar depois.
  let nome: string | null = null;
  if (escopo === "grupo" || escopo === "link") {
    if (!z.uuid().safeParse(alvo).success) return { ok: false, error: FALHOU };
    const { data } =
      escopo === "grupo"
        ? await ctx.admin
            .from("ad_rodizio_grupos")
            .select("nome")
            .eq("organization_id", ctx.orgId)
            .eq("id", alvo!)
            .maybeSingle()
        : await ctx.admin
            .from("ad_tracking_links")
            .select("nome:name")
            .eq("organization_id", ctx.orgId)
            .eq("id", alvo!)
            .maybeSingle();
    nome = (data as { nome: string } | null)?.nome ?? null;
    if (!nome) return { ok: false, error: "Isto não existe mais. Atualize a página." };
  }
  if (escopo === "numero") nome = `…${alvo!.slice(-4)}`;

  // Sem `head`: ele viraria um GET, e o `null` chegaria ao banco como o texto "null".
  let contagem = ctx.admin
    .rpc(
      "fn_rodizio_acessos_contados",
      { p_org: ctx.orgId, p_inicio: null, p_fim: desde.toISOString(), p_tudo: false },
      { count: "exact" },
    )
    .select("id")
    .eq("tipo", "humano")
    .limit(1);
  if (escopo === "grupo") contagem = contagem.eq("grupo_id", alvo!);
  if (escopo === "link") contagem = contagem.eq("link_id", alvo!);
  if (escopo === "numero") contagem = contagem.eq("telefone", alvo!);
  const { count, error: erroContagem } = await contagem;
  if (erroContagem) return { ok: false, error: FALHOU };

  const { data, error } = await ctx.admin
    .from("ad_rodizio_zeragens")
    .insert({
      organization_id: ctx.orgId,
      escopo,
      alvo,
      alvo_nome: nome,
      desde: desde.toISOString(),
      cliques_antes: count ?? 0,
      criado_por: ctx.userId,
    })
    .select("id")
    .maybeSingle();
  if (error || !data) return { ok: false, error: FALHOU };
  const zeragemId = (data as { id: string }).id;
  await registrar(ctx, "ad_rodizio_clicks.reset", "ad_rodizio_zeragens", zeragemId, {
    escopo,
    alvo: nome,
    desde: desde.toISOString(),
    cliques_antes: count ?? 0,
  });
  return { ok: true, id: zeragemId };
}

export async function desfazerZeragem(zeragemId: string): Promise<Resultado> {
  const id = z.uuid().safeParse(zeragemId);
  if (!id.success) return { ok: false, error: FALHOU };
  const ctx = await abrir();
  if (!ctx.ok) return ctx;
  if (!ctx.administra) return { ok: false, error: "Só um administrador pode zerar os contadores." };
  const { data, error } = await ctx.admin
    .from("ad_rodizio_zeragens")
    .update({ desfeita_em: new Date().toISOString(), desfeita_por: ctx.userId })
    .eq("organization_id", ctx.orgId)
    .eq("id", id.data)
    .is("desfeita_em", null)
    .select("id,escopo,alvo_nome")
    .maybeSingle();
  if (error || !data) return { ok: false, error: FALHOU };
  const z0 = data as { escopo: string; alvo_nome: string | null };
  await registrar(ctx, "ad_rodizio_clicks.reset_undone", "ad_rodizio_zeragens", id.data, {
    escopo: z0.escopo,
    alvo: z0.alvo_nome,
  });
  return { ok: true, id: id.data };
}
