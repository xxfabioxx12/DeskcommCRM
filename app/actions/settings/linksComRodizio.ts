"use server";

// Links com rodízio (fork NODZ, migration 9019). Mesma porta de entrada do
// `linksRastreaveis.ts` do núcleo: só administrador da organização grava.
// Não há "excluir": os cliques guardam a chave do link (FK sem cascata), e
// apagar quebraria o histórico de origem. Desligar é o caminho.
import { revalidatePath } from "next/cache";
import { audit } from "@/lib/audit";
import { loadAuthUser, mfaEmDivida, resolveActiveOrg } from "@/lib/auth/server";
import { podeAdministrarEmpresa } from "@/lib/auth/pode-administrar-empresa";
import { channelBrand } from "@/lib/channels/presentation";
import { supportWriteError } from "@/lib/impersonate/support";
import { rodizioSchema, type RodizioInput } from "@/lib/plataformas-de-anuncio/rastreio/rodizio";
import { createAdminClient } from "@/lib/supabase/admin";

type Resultado = { ok: true; id: string } | { ok: false; error: string };
const TELA = "/app/links";

async function orgDoAdministrador(): Promise<
  { ok: true; orgId: string; userId: string } | { ok: false; error: string }
> {
  const user = await loadAuthUser();
  if (!user) return { ok: false, error: "Entre novamente para salvar." };
  if (supportWriteError(user.support))
    return { ok: false, error: "Esta sessão de suporte não permite alterações." };
  const org = await resolveActiveOrg(user);
  if (!org || !podeAdministrarEmpresa(user, org))
    return { ok: false, error: "Somente administradores podem alterar os links." };
  if (await mfaEmDivida()) return { ok: false, error: "Confirme a verificação em duas etapas." };
  return { ok: true, orgId: org.orgId, userId: user.id };
}

export async function salvarLinkComRodizio(input: RodizioInput): Promise<Resultado> {
  const parsed = rodizioSchema.safeParse(input);
  if (!parsed.success)
    return {
      ok: false,
      error:
        "Confira o nome, o endereço (letras minúsculas, números e hífen), o lote e escolha ao menos um número ou um destino que comece com https://.",
    };
  const quem = await orgDoAdministrador();
  if (!quem.ok) return quem;
  const { id, slug, setor, numeros, avulsos, pular_caidos, lote, destino_url, ...campos } =
    parsed.data;
  const admin = createAdminClient();

  // Só números da própria organização, não arquivados. O primeiro com telefone
  // vira o número reserva do link (o núcleo exige um, mesmo no destino fixo).
  const { data: sessoes, error: erroSessoes } = await admin
    .from("channel_sessions")
    .select("id,phone_number,provider")
    .eq("organization_id", quem.orgId)
    .is("archived_at", null)
    .order("created_at", { ascending: true });
  const lidas = (
    (sessoes ?? []) as { id: string; phone_number: string | null; provider: string }[]
  ).filter((s) => channelBrand(s) === "whatsapp");
  if (erroSessoes || numeros.some((n) => !lidas.some((s) => s.id === n)))
    return { ok: false, error: "Algum número escolhido não existe mais. Atualize a página." };
  const telefoneDe = (id: string) =>
    lidas.find((s) => s.id === id)?.phone_number?.replace(/\D/g, "");
  if (avulsos.some((a) => numeros.some((n) => telefoneDe(n) === a)))
    return { ok: false, error: "Um dos números avulsos já está marcado na lista do CRM." };
  const candidatos = destino_url ? lidas.map((s) => s.id) : numeros;
  const reserva = [...candidatos.map(telefoneDe), ...avulsos].find(
    (t) => t && /^[1-9][0-9]{7,14}$/.test(t),
  );
  if (!reserva)
    return {
      ok: false,
      error: destino_url
        ? "Conecte ao menos um número de WhatsApp antes de criar links."
        : "Nenhum número escolhido tem telefone conectado ainda.",
    };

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
      .select("slug")
      .eq("organization_id", quem.orgId)
      .eq("link_id", id)
      .maybeSingle();
    if (!atual) return { ok: false, error: "Este link não existe mais. Atualize a página." };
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
    // Com endereço fixo a fila fica guardada: voltar ao rodízio não perde os números.
    numeros,
    avulsos,
    pular_caidos,
    lote,
    destino_url,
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
      lote,
      numeros: fila.numeros.length,
      avulsos: fila.avulsos.length,
      destino_url,
      enabled: campos.enabled,
    },
  });
  revalidatePath(TELA);
  return { ok: true, id: linkId };
}

/** Volta a fila para o 1º número, como o "Zerar contador" do Krysan. Não apaga cliques. */
export async function zerarFilaDoRodizio(linkId: string): Promise<Resultado> {
  const quem = await orgDoAdministrador();
  if (!quem.ok) return quem;
  const { data, error } = await createAdminClient()
    .from("ad_tracking_link_rodizio")
    .update({ posicao: 0, no_lote: 0 })
    .eq("organization_id", quem.orgId)
    .eq("link_id", linkId)
    .select("link_id")
    .maybeSingle();
  if (error || !data) return { ok: false, error: "Não foi possível zerar a fila deste link." };
  await audit({
    action: "ad_tracking_link_rodizio.reset",
    actorUserId: quem.userId,
    organizationId: quem.orgId,
    resourceType: "ad_tracking_links",
    resourceId: linkId,
    metadata: {},
  });
  revalidatePath(TELA);
  return { ok: true, id: linkId };
}
