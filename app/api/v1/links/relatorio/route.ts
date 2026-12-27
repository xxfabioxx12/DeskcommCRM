// GET /api/v1/links/relatorio?periodo=: os cliques do período em CSV (fork NODZ,
// 9029). Leva tudo, inclusive o que veio antes de uma zeragem: é a cópia para
// guardar antes de zerar. Sem IP, sem contato e sem o resumo do visitante.
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { traduzir } from "@/lib/i18n/dicionario";
import { supportWriteError } from "@/lib/impersonate/support";
import {
  diaDeSaoPaulo,
  intervaloDoPeriodo,
  lerPeriodo,
} from "@/lib/plataformas-de-anuncio/rastreio/periodo";
import {
  COLUNAS_DO_RELATORIO,
  linhasDoRelatorio,
} from "@/lib/plataformas-de-anuncio/rastreio/relatorio";
import { acessosAoVivo } from "@/lib/plataformas-de-anuncio/rastreio/rotacao-leitura";
import { falhaDeLeitura } from "@/lib/plataformas-de-anuncio/rastreio/resposta";
import { listarLinksComRodizio } from "@/lib/plataformas-de-anuncio/rastreio/rodizio";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

/** Metade do teto de linhas por leitura do banco: a página pede uma a mais para saber se há outra. */
const POR_PAGINA = 500;
/** Acima disso o arquivo não abre bem em planilha: a pessoa escolhe um período menor. */
const TETO = 50_000;

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", {
    requestId,
    resource: "links_com_rodizio",
    allowPlatformAdmin: "leitura",
  });
  if (!authz.ok) return authz.response;
  const params = new URL(req.url).searchParams;
  const pedido = lerPeriodo(Object.fromEntries(params));
  const intervalo = intervaloDoPeriodo(pedido);
  const org = authz.org.orgId;
  const admin = createAdminClient();
  try {
    const links = await listarLinksComRodizio(admin, org);
    const partes = [COLUNAS_DO_RELATORIO];
    let linhas = 0;
    let cursor: string | null = null;
    do {
      const pagina: Awaited<ReturnType<typeof acessosAoVivo>> = await acessosAoVivo(admin, org, {
        vista: "todos",
        limite: POR_PAGINA,
        cursor,
        intervalo,
      });
      linhas += pagina.acessos.length;
      if (linhas > TETO)
        return fail(
          "validation_failed",
          traduzir(
            "São cliques demais para um arquivo só. Escolha um período menor.",
            authz.user.idioma,
          ),
          422,
          { requestId },
        );
      partes.push(...linhasDoRelatorio(pagina.acessos, links));
      cursor = pagina.cursor;
    } while (cursor);
    if (!supportWriteError(authz.user.support))
      await audit({
        action: "ad_rodizio_report.exported",
        actorUserId: authz.user.id,
        organizationId: org,
        resourceType: "ad_rodizio_grupos",
        resourceId: null,
        requestId,
        metadata: { periodo: pedido.periodo, linhas },
      });
    // O BOM faz o Excel ler os acentos.
    return new Response(`\uFEFF${partes.join("\r\n")}\r\n`, {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="cliques-${pedido.periodo}-${diaDeSaoPaulo()}.csv"`,
        "Cache-Control": "no-store",
        "X-Request-Id": requestId,
      },
    });
  } catch (e) {
    return falhaDeLeitura(e, authz.user.idioma, requestId);
  }
}
