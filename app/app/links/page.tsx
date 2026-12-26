// Links com rodízio (fork NODZ, migration 9019).
import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { podeAdministrarEmpresa } from "@/lib/auth/pode-administrar-empresa";
import { ROLE_RANK } from "@/lib/auth/types";
import {
  listarLinksComRodizio,
  metricasDoRodizio,
  type Periodo,
} from "@/lib/plataformas-de-anuncio/rastreio/rodizio";
import { channelBrand } from "@/lib/channels/presentation";
import { createAdminClient } from "@/lib/supabase/admin";
import { PainelDeLinks, type NumeroDoPainel } from "./_painel";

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
  const [links, metricas, sessoes] = await Promise.all([
    listarLinksComRodizio(admin, org.orgId).catch(() => null),
    metricasDoRodizio(admin, org.orgId, periodo).catch(() => null),
    admin
      .from("channel_sessions")
      .select("id,display_name,phone_number,status,provider")
      .eq("organization_id", org.orgId)
      .is("archived_at", null)
      .order("created_at", { ascending: true }),
  ]);

  // Só WhatsApp entra na fila: o destino é sempre um wa.me.
  const numeros = ((sessoes.data ?? []) as (NumeroDoPainel & { provider: string })[])
    .filter((s) => channelBrand(s) === "whatsapp")
    .map(({ id, display_name, phone_number, status }) => ({
      id,
      display_name,
      phone_number,
      status,
    }));

  return (
    <PainelDeLinks
      links={links}
      metricas={metricas}
      numeros={numeros}
      numerosIndisponiveis={Boolean(sessoes.error)}
      periodo={periodo}
      podeEditar={podeAdministrarEmpresa(user, org) && !sessoes.error}
      idioma={user.idioma}
    />
  );
}
