// Links com rodízio (fork NODZ, migrations 9019 e 9026).
import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import {
  fichasDosNumeros,
  montarNumeros,
  numerosDeOutroSetor,
  podeCuidarDosNumeros,
} from "@/lib/plataformas-de-anuncio/rastreio/numeros-do-rodizio";
import { cliquesDoPeriodo } from "@/lib/plataformas-de-anuncio/rastreio/painel-de-cliques";
import {
  intervaloAnterior,
  intervaloDoPeriodo,
  lerPeriodo,
  marcasDoTempo,
} from "@/lib/plataformas-de-anuncio/rastreio/periodo";
import {
  listarLinksComRodizio,
  metricasDoRodizio,
  numerosDeWhatsapp,
} from "@/lib/plataformas-de-anuncio/rastreio/rodizio";
import { linkDeOutroSetor, recorteDosLinks } from "@/lib/plataformas-de-anuncio/rastreio/recorte";
import { capacidadesDaOrganizacao } from "@/lib/organizacao/capacidades";
import { createAdminClient } from "@/lib/supabase/admin";
import { PainelDeLinks } from "./_painel";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Links" };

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
  const pedido = lerPeriodo(params);
  const agora = new Date();
  const intervalo = intervaloDoPeriodo(pedido, agora);
  const antes = intervaloAnterior(intervalo, agora);
  const admin = createAdminClient();
  const [
    links,
    metricas,
    cliques,
    cliquesAntes,
    numeros,
    fichas,
    podeCuidar,
    bloqueados,
    capacidades,
  ] = await Promise.all([
    listarLinksComRodizio(admin, org.orgId).catch(() => null),
    metricasDoRodizio(admin, org.orgId, intervalo).catch(() => null),
    cliquesDoPeriodo(admin, org.orgId, intervalo).catch(() => null),
    antes ? cliquesDoPeriodo(admin, org.orgId, antes).catch(() => null) : null,
    numerosDeWhatsapp(admin, org.orgId).catch(() => null),
    fichasDosNumeros(admin, org.orgId).catch(() => null),
    podeCuidarDosNumeros(admin, user, org),
    numerosDeOutroSetor(admin, user, org).catch(() => null),
    capacidadesDaOrganizacao(admin, org.orgId),
  ]);
  // O painel é de quem o usa. Com link criado a tela abre mesmo se a leitura da
  // capacidade falhar: esconder o rodízio de quem depende dele seria pior.
  if (links?.length === 0 && !capacidades.includes("links_com_rodizio")) redirect("/app");
  const lidos = numeros !== null && fichas !== null && bloqueados !== null;
  const recorte = recorteDosLinks(bloqueados ?? [], numeros ?? []);
  const linksAlheios = (links ?? []).filter((l) => linkDeOutroSetor(l, recorte));

  return (
    <PainelDeLinks
      links={links}
      metricas={metricas}
      cliques={cliques}
      cliquesAntes={cliquesAntes}
      marcas={marcasDoTempo(intervalo, cliques?.tempo.map((c) => c.quando) ?? [], agora)}
      numeros={numeros ?? []}
      gestao={lidos ? montarNumeros(numeros, links ?? [], fichas) : []}
      alheios={[...recorte.numeros, ...linksAlheios.flatMap((l) => [l.id, ...l.avulsos])]}
      numerosIndisponiveis={!lidos}
      pedido={pedido}
      abaInicial={params.aba}
      podeCuidar={podeCuidar && lidos && links !== null}
      idioma={user.idioma}
    />
  );
}
