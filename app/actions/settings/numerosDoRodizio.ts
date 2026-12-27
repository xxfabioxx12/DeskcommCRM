"use server";

// Pausar e reativar um número (fork NODZ, migration 9026). Vale pelo telefone, em
// todos os grupos e links; o resto da fila é de `gruposDeRotacao.ts`.
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { quemMexeNosLinks } from "@/lib/plataformas-de-anuncio/rastreio/acesso";
import { soDigitos } from "@/lib/plataformas-de-anuncio/rastreio/numeros-do-rodizio";
import { linkDeOutroSetor, recorteDosLinks } from "@/lib/plataformas-de-anuncio/rastreio/recorte";
import {
  listarLinksComRodizio,
  numerosDeWhatsapp,
} from "@/lib/plataformas-de-anuncio/rastreio/rodizio";
import { TELEFONE } from "@/lib/plataformas-de-anuncio/rastreio/rotacao";
import { createAdminClient } from "@/lib/supabase/admin";

type Resultado = { ok: true } | { ok: false; error: string };
const FALHOU = "Não foi possível salvar. Atualize a página e tente novamente.";

export async function pausarNumeroDoRodizio(fone: string, pausado: boolean): Promise<Resultado> {
  const lido = z.string().regex(TELEFONE).safeParse(fone);
  if (!lido.success || typeof pausado !== "boolean") return { ok: false, error: FALHOU };
  const quem = await quemMexeNosLinks();
  if (!quem.ok) return quem;
  const admin = createAdminClient();
  try {
    const [links, numeros] = await Promise.all([
      listarLinksComRodizio(admin, quem.orgId),
      numerosDeWhatsapp(admin, quem.orgId),
    ]);
    const recorte = recorteDosLinks(quem.bloqueados, numeros);
    // Pelo telefone: digitar o número do suporte não pode pausar o suporte.
    const alheio =
      numeros.some((n) => soDigitos(n.phone_number) === lido.data && recorte.numeros.has(n.id)) ||
      links.some((l) => l.avulsos.includes(lido.data) && linkDeOutroSetor(l, recorte));
    if (alheio)
      return { ok: false, error: "Este número é de outro setor. Peça a um administrador." };
    const { error } = await admin
      .from("ad_rodizio_numeros")
      .upsert(
        { organization_id: quem.orgId, telefone: lido.data, pausado },
        { onConflict: "organization_id,telefone" },
      );
    if (error) return { ok: false, error: FALHOU };
  } catch {
    return { ok: false, error: FALHOU };
  }
  await audit({
    action: "ad_rodizio_numero.updated",
    actorUserId: quem.userId,
    organizationId: quem.orgId,
    resourceType: "ad_rodizio_numeros",
    resourceId: null,
    metadata: { final: lido.data.slice(-4), pausado },
  });
  revalidatePath("/app/links");
  return { ok: true };
}
