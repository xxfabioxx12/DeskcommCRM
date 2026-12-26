// Links com rodízio (fork NODZ, migration 9019).
import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { podeAdministrarEmpresa } from "@/lib/auth/pode-administrar-empresa";
import { ROLE_RANK } from "@/lib/auth/types";
import {
  listarLinksComRodizio,
  metricasDoRodizio,
  numerosDeWhatsapp,
  type Periodo,
} from "@/lib/plataformas-de-anuncio/rastreio/rodizio";
import { createAdminClient } from "@/lib/supabase/admin";
import { PainelDeLinks } from "./_painel";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Links" };

const PERIODOS: Periodo[] = ["hoje", "ontem", "7d", "30d", "mes", "tudo"];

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

  const pedido = (await searchParams).periodo as Periodo | undefined;
  const periodo: Periodo = pedido && PERIODOS.includes(pedido) ? pedido : "hoje";
  const admin = createAdminClient();
  const [links, metricas, numeros] = await Promise.all([
    listarLinksComRodizio(admin, org.orgId).catch(() => null),
    metricasDoRodizio(admin, org.orgId, periodo).catch(() => null),
    numerosDeWhatsapp(admin, org.orgId).catch(() => null),
  ]);

  return (
    <PainelDeLinks
      links={links}
      metricas={metricas}
      numeros={numeros ?? []}
      numerosIndisponiveis={numeros === null}
      periodo={periodo}
      podeEditar={podeAdministrarEmpresa(user, org) && numeros !== null}
      idioma={user.idioma}
    />
  );
}
