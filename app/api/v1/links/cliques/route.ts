// GET /api/v1/links/cliques?vista=&cursor=: os acessos, do mais novo para o mais
// velho, com gente, robô, prévia e teste separados (fork NODZ, 9029).
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { traduzir } from "@/lib/i18n/dicionario";
import {
  acessosAoVivo,
  VISTAS_AO_VIVO,
} from "@/lib/plataformas-de-anuncio/rastreio/rotacao-leitura";
import { falhaDeLeitura, SEM_CACHE } from "@/lib/plataformas-de-anuncio/rastreio/resposta";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const querySchema = z.object({
  vista: z.enum(VISTAS_AO_VIVO).default("gente"),
  cursor: z.string().max(200).optional(),
  limite: z.coerce.number().int().min(1).max(100).default(30),
});

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", {
    requestId,
    resource: "links_com_rodizio",
    allowPlatformAdmin: "leitura",
  });
  if (!authz.ok) return authz.response;
  const lido = querySchema.safeParse(Object.fromEntries(new URL(req.url).searchParams));
  if (!lido.success)
    return fail("validation_failed", traduzir("Query inválida.", authz.user.idioma), 422, {
      requestId,
    });
  try {
    const { acessos, cursor } = await acessosAoVivo(
      createAdminClient(),
      authz.org.orgId,
      lido.data,
    );
    return ok(acessos, {
      requestId,
      headers: SEM_CACHE,
      meta: { cursor, has_more: cursor !== null },
    });
  } catch (e) {
    if (e instanceof Error && e.message === "cursor_invalido")
      return fail("invalid_cursor", traduzir("Cursor inválido.", authz.user.idioma), 400, {
        requestId,
      });
    return falhaDeLeitura(e, authz.user.idioma, requestId);
  }
}
