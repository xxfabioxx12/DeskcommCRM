"use server";

// Links com rodízio (fork NODZ, migration 9019). Quem grava: administrador ou
// quem cuida dos números (`rastreio/acesso.ts`).
// Não há "excluir": os cliques guardam a chave do link (FK sem cascata), e
// apagar quebraria o histórico de origem. Desligar é o caminho.
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { quemMexeNosLinks } from "@/lib/plataformas-de-anuncio/rastreio/acesso";
import { paraSlug } from "@/lib/plataformas-de-anuncio/rastreio/endereco-com-utm";
import {
  numerosDeWhatsapp,
  rodizioSchema,
  type RodizioInput,
} from "@/lib/plataformas-de-anuncio/rastreio/rodizio";
import { linkDeOutroSetor, recorteDosLinks } from "@/lib/plataformas-de-anuncio/rastreio/recorte";
import { createAdminClient } from "@/lib/supabase/admin";

type Resultado = { ok: true; id: string } | { ok: false; error: string };
const TELA = "/app/links";
const DE_OUTRO_SETOR = "Este link é de outro setor. Peça a um administrador.";

export async function salvarLinkComRodizio(input: RodizioInput): Promise<Resultado> {
  const parsed = rodizioSchema.safeParse(input);
  if (!parsed.success)
    return {
      ok: false,
      error:
        "Confira o nome, o endereço (letras minúsculas, números e hífen) e escolha um grupo de números ou um destino que comece com https://.",
    };
  const quem = await quemMexeNosLinks();
  if (!quem.ok) return quem;
  const { id, slug, setor, produto, destino_url, grupo_id: grupoPedido, ...campos } = parsed.data;
  // Endereço fixo não reveza: fora do grupo.
  const grupo_id = destino_url ? null : grupoPedido;
  const admin = createAdminClient();

  const lidas = await numerosDeWhatsapp(admin, quem.orgId).catch(() => null);
  if (!lidas) return { ok: false, error: "Não foi possível salvar este link. Tente novamente." };
  const recorte = recorteDosLinks(quem.bloqueados, lidas);
  const telefoneDe = (id: string) =>
    lidas.find((s) => s.id === id)?.phone_number?.replace(/\D/g, "");

  // Os números vêm do grupo, que tem de ser desta empresa. A cópia no link é a volta:
  // a versão anterior do painel lê a fila dali.
  let numeros: string[] = [];
  let avulsos: string[] = [];
  if (grupo_id) {
    const { data: membros, error: erroMembros } = await admin
      .from("ad_rodizio_grupos")
      .select("id,setor,ad_rodizio_membros(numero_id,avulso,removido,ordem)")
      .eq("organization_id", quem.orgId)
      .eq("id", grupo_id)
      .maybeSingle();
    const grupo = membros as {
      setor: string | null;
      ad_rodizio_membros: {
        numero_id: string | null;
        avulso: string | null;
        removido: boolean;
        ordem: number;
      }[];
    } | null;
    if (erroMembros || !grupo)
      return { ok: false, error: "Este grupo não existe mais. Atualize a página." };
    const vivos = grupo.ad_rodizio_membros
      .filter((m) => !m.removido)
      .sort((a, b) => a.ordem - b.ordem);
    numeros = vivos.flatMap((m) => (m.numero_id ? [m.numero_id] : [])).slice(0, 30);
    avulsos = vivos.flatMap((m) => (m.avulso ? [m.avulso] : [])).slice(0, 30);
    if (linkDeOutroSetor({ numeros, setor: grupo.setor }, recorte))
      return { ok: false, error: DE_OUTRO_SETOR };
  }
  if (linkDeOutroSetor({ numeros: [], setor }, recorte))
    return { ok: false, error: DE_OUTRO_SETOR };
  // O núcleo exige um número no link, mesmo no destino fixo: vale o primeiro com telefone.
  const candidatos = numeros.length + avulsos.length > 0 ? numeros : lidas.map((s) => s.id);
  const reserva = [...candidatos.map(telefoneDe), ...avulsos].find(
    (t) => t && /^[1-9][0-9]{7,14}$/.test(t),
  );
  if (!reserva)
    return { ok: false, error: "Conecte ao menos um número de WhatsApp antes de criar links." };

  const { data: dono } = await admin
    .from("ad_tracking_link_rodizio")
    .select("link_id,organization_id")
    .eq("slug", slug)
    .maybeSingle();
  const doSlug = dono as { link_id: string; organization_id: string } | null;
  if (doSlug && doSlug.link_id !== id)
    return { ok: false, error: "Já existe um link com esse endereço. Escolha outro." };

  if (id) {
    const { data: atual } = await admin
      .from("ad_tracking_link_rodizio")
      .select("slug,numeros,setor")
      .eq("organization_id", quem.orgId)
      .eq("link_id", id)
      .maybeSingle();
    if (!atual) return { ok: false, error: "Este link não existe mais. Atualize a página." };
    if (linkDeOutroSetor(atual as { numeros: string[]; setor: string | null }, recorte))
      return { ok: false, error: DE_OUTRO_SETOR };
    // O endereço já está publicado em botão, vídeo e anúncio: trocar mataria todos.
    if ((atual as { slug: string }).slug !== slug)
      return { ok: false, error: "O endereço não muda depois de criado. Crie outro link." };
  }

  const linha = {
    ...campos,
    organization_id: quem.orgId,
    whatsapp_e164: `+${reserva}`,
    // utm_content = o slug: é o que diz, no card do lead, por qual botão a pessoa veio.
    utm: { utm_medium: "link", utm_content: slug },
  };
  const gravado = id
    ? await admin
        .from("ad_tracking_links")
        .update(linha)
        .eq("organization_id", quem.orgId)
        .eq("id", id)
        .select("id")
        .maybeSingle()
    : await admin.from("ad_tracking_links").insert(linha).select("id").maybeSingle();
  const linkId = (gravado.data as { id: string } | null)?.id;
  if (gravado.error || !linkId)
    return { ok: false, error: "Não foi possível salvar este link. Tente novamente." };

  const fila = {
    slug,
    setor: setor || null,
    produto: produto || null,
    // Com endereço fixo a fila antiga fica guardada.
    ...(grupo_id ? { numeros, avulsos } : {}),
    destino_url,
    grupo_id,
  };
  const { error: erroFila } = id
    ? await admin
        .from("ad_tracking_link_rodizio")
        .update(fila)
        .eq("organization_id", quem.orgId)
        .eq("link_id", linkId)
    : await admin
        .from("ad_tracking_link_rodizio")
        .insert({ ...fila, link_id: linkId, organization_id: quem.orgId });
  if (erroFila) {
    // Link novo sem fila seria um link rastreável solto: desfaz (ainda sem clique).
    if (!id)
      await admin
        .from("ad_tracking_links")
        .delete()
        .eq("organization_id", quem.orgId)
        .eq("id", linkId);
    return {
      ok: false,
      error:
        erroFila.code === "23505"
          ? "Já existe um link com esse endereço. Escolha outro."
          : "Não foi possível salvar o rodízio deste link. Tente novamente.",
    };
  }

  await audit({
    action: "ad_tracking_link_rodizio.saved",
    actorUserId: quem.userId,
    organizationId: quem.orgId,
    resourceType: "ad_tracking_links",
    resourceId: linkId,
    metadata: {
      slug,
      link: campos.name,
      grupo_id,
      destino_url,
      enabled: campos.enabled,
    },
  });
  revalidatePath(TELA);
  return { ok: true, id: linkId };
}

const loteSchema = z.object({
  grupo_id: z.uuid(),
  setor: z.string().trim().max(40).nullable(),
  produto: z.string().trim().max(60).nullable(),
  message_template: z.string().trim().min(1).max(900),
  nomes: z.array(z.string().trim().min(1).max(100)).min(1).max(50),
});

/** Um link por nome, todos no mesmo grupo. Para no primeiro erro e diz quantos já nasceram. */
export async function criarLinksEmLote(
  input: z.infer<typeof loteSchema>,
): Promise<{ ok: true; slugs: string[] } | { ok: false; error: string; slugs: string[] }> {
  const lido = loteSchema.safeParse(input);
  if (!lido.success)
    return { ok: false, error: "Escreva um nome por linha, até 50 por vez.", slugs: [] };
  const { nomes, ...comum } = lido.data;
  const slugs: string[] = [];
  for (const name of nomes) {
    const slug = paraSlug(name);
    const r = await salvarLinkComRodizio({
      ...comum,
      name,
      slug,
      destino_url: null,
      use_case: "site",
      enabled: true,
    });
    if (!r.ok) return { ok: false, error: r.error, slugs };
    slugs.push(slug);
  }
  return { ok: true, slugs };
}
