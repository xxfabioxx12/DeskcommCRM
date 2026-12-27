// GET /api/v1/links/trafego?periodo=&origem=&campanha=…: a análise de tráfego e o
// funil (fork NODZ, 9029). `tudo=1` ignora a zeragem dos contadores.
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { lerPeriodo } from "@/lib/plataformas-de-anuncio/rastreio/periodo";
import { lerFiltros } from "@/lib/plataformas-de-anuncio/rastreio/rotacao";
import { trafegoDoPeriodo } from "@/lib/plataformas-de-anuncio/rastreio/rotacao-leitura";
import { falhaDeLeitura, SEM_CACHE } from "@/lib/plataformas-de-anuncio/rastreio/resposta";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", {
    requestId,
    resource: "links_com_rodizio",
    allowPlatformAdmin: "leitura",
  });
  if (!authz.ok) return authz.response;
  const params = new URL(req.url).searchParams;
  try {
    const trafego = await trafegoDoPeriodo(
      createAdminClient(),
      authz.org.orgId,
      lerPeriodo(Object.fromEntries(params)),
      lerFiltros(params),
      params.get("tudo") === "1",
    );
    return ok(trafego, { requestId, headers: SEM_CACHE });
  } catch (e) {
    return falhaDeLeitura(e, authz.user.idioma, requestId);
  }
}
