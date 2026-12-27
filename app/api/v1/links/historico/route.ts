// GET /api/v1/links/historico: quem mudou o quê e as zeragens (fork NODZ, 9029).
import { randomUUID } from "node:crypto";

import { ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { historicoDaRotacao } from "@/lib/plataformas-de-anuncio/rastreio/rotacao-leitura";
import { falhaDeLeitura, SEM_CACHE } from "@/lib/plataformas-de-anuncio/rastreio/resposta";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", {
    requestId,
    resource: "links_com_rodizio",
    allowPlatformAdmin: "leitura",
  });
  if (!authz.ok) return authz.response;
  try {
    const historico = await historicoDaRotacao(createAdminClient(), authz.org.orgId);
    return ok(historico, { requestId, headers: SEM_CACHE });
  } catch (e) {
    return falhaDeLeitura(e, authz.user.idioma, requestId);
  }
}
