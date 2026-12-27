// GET /api/v1/links/rotacao: o estado da rotação (fork NODZ, 9029). O painel relê a
// cada poucos segundos: a fila, quem está no ar e quem recebe o próximo clique.
import { randomUUID } from "node:crypto";

import { ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { estadoDaRotacao } from "@/lib/plataformas-de-anuncio/rastreio/rotacao-leitura";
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
    const estado = await estadoDaRotacao(createAdminClient(), authz.org.orgId);
    return ok(estado, { requestId, headers: SEM_CACHE });
  } catch (e) {
    return falhaDeLeitura(e, authz.user.idioma, requestId);
  }
}
