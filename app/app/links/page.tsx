// Links e Rotatividade (fork NODZ, migrations 9019, 9026 e 9029).
import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { podeAdministrarEmpresa } from "@/lib/auth/pode-administrar-empresa";
import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { capacidadesDaOrganizacao } from "@/lib/organizacao/capacidades";
import {
  numerosDeOutroSetor,
  podeCuidarDosNumeros,
} from "@/lib/plataformas-de-anuncio/rastreio/numeros-do-rodizio";
import { lerPeriodo } from "@/lib/plataformas-de-anuncio/rastreio/periodo";
import { linkDeOutroSetor, recorteDosLinks } from "@/lib/plataformas-de-anuncio/rastreio/recorte";
import {
  listarLinksComRodizio,
  numerosDeWhatsapp,
} from "@/lib/plataformas-de-anuncio/rastreio/rodizio";
import { estadoDaRotacao } from "@/lib/plataformas-de-anuncio/rastreio/rotacao-leitura";
import { createAdminClient } from "@/lib/supabase/admin";
import { PainelDeLinks } from "./_painel";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Links e Rotatividade" };

export default async function LinksPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const user = await requireAuth();
  const org = await resolveActiveOrg(user);
  if (!org) redirect("/app");
  if (!(user.is_platform_admin && !user.support) && ROLE_RANK[org.role] < ROLE_RANK.agent)
    redirect("/403");

  const params = await searchParams;
  const admin = createAdminClient();
  const [links, estado, numeros, podeCuidar, bloqueados, capacidades] = await Promise.all([
    listarLinksComRodizio(admin, org.orgId).catch(() => null),
    estadoDaRotacao(admin, org.orgId).catch(() => null),
    numerosDeWhatsapp(admin, org.orgId).catch(() => null),
    podeCuidarDosNumeros(admin, user, org),
    numerosDeOutroSetor(admin, user, org).catch(() => null),
    capacidadesDaOrganizacao(admin, org.orgId),
  ]);
  // O painel é de quem o usa. Com link criado a tela abre mesmo se a leitura da
  // capacidade falhar: esconder a rotação de quem depende dela seria pior.
  if (links?.length === 0 && !capacidades.includes("links_com_rodizio")) redirect("/app");
  const lidos = links !== null && estado !== null && numeros !== null && bloqueados !== null;
  const recorte = recorteDosLinks(bloqueados ?? [], numeros ?? []);
  const alheio = (ids: (string | null)[], setor: string | null) =>
    linkDeOutroSetor({ numeros: ids.filter((x) => x !== null), setor }, recorte);

  return (
    <PainelDeLinks
      links={links}
      estadoInicial={estado}
      numeros={(numeros ?? []).filter((n) => !recorte.numeros.has(n.id))}
      alheios={[
        ...(links ?? []).filter((l) => alheio(l.numeros, l.setor)).map((l) => l.id),
        ...(estado?.grupos ?? [])
          .filter((g) =>
            alheio(
              g.numeros.map((n) => n.numero_id),
              g.setor,
            ),
          )
          .map((g) => g.id),
      ]}
      pedidoInicial={lerPeriodo(params)}
      abaInicial={params.aba}
      podeCuidar={podeCuidar && lidos}
      podeZerar={lidos && podeAdministrarEmpresa(user, org)}
      idioma={user.idioma}
    />
  );
}
