"use client";

// Aba Histórico (fork NODZ): quem mudou a rotação e quando, e as zeragens.
import { useQuery } from "@tanstack/react-query";

import { desfazerZeragem } from "@/app/actions/settings/gruposDeRotacao";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { apiClient } from "@/lib/api/client";
import type { Idioma } from "@/lib/i18n/idiomas";
import type {
  MudancaRegistrada,
  Zeragem,
} from "@/lib/plataformas-de-anuncio/rastreio/rotacao-leitura";
import { horario, type Tradutor } from "./_comum";
import { useGravar } from "./_gravar";

const ESCOPO: Record<Zeragem["escopo"], string> = {
  todos: "Todos os contadores",
  grupo: "Um grupo",
  link: "Um link",
  numero: "Um número",
};
const ACAO: Record<string, string> = {
  "ad_tracking_link.saved": "Salvou um link",
  "ad_tracking_link_rodizio.saved": "Salvou um link",
  "ad_tracking_link_rodizio.reset": "Voltou a fila de um link ao início",
  "ad_rodizio_numero.updated": "Mudou um número",
  "ad_rodizio_numero.replaced": "Trocou um número por outro",
  "ad_rodizio_grupo.created": "Criou um grupo",
  "ad_rodizio_grupo.updated": "Configurou um grupo",
  "ad_rodizio_grupo.numbers_updated": "Mudou os números de um grupo",
  "ad_rodizio_clicks.reset": "Zerou contadores",
  "ad_rodizio_clicks.reset_undone": "Desfez uma zeragem",
  "ad_rodizio_report.exported": "Exportou os cliques",
};
const MUDANCA: Record<string, string> = {
  adicionar: "adicionou",
  remover: "tirou",
  principal: "definiu como principal",
  ordem: "mudou a ordem",
  pesos: "mudou os percentuais",
};

function detalheDe(m: MudancaRegistrada, t: Tradutor): string {
  const d = m.metadata as Record<string, string | number | boolean | undefined>;
  return [
    d.grupo ?? d.link ?? d.slug,
    typeof d.mudanca === "string" ? t(MUDANCA[d.mudanca] ?? d.mudanca) : null,
    d.final && `…${d.final}`,
    d.de && d.para && `…${d.de} → …${d.para}`,
    typeof d.pausado === "boolean" ? t(d.pausado ? "pausado" : "reativado") : null,
    typeof d.pular_caidos === "boolean"
      ? t(d.pular_caidos ? "desconectado sai da fila" : "desconectado continua recebendo")
      : null,
    typeof d.ativo === "boolean" ? t(d.ativo ? "rotação ligada" : "rotação desligada") : null,
    typeof d.linhas === "number" ? `${d.linhas} ${t("cliques")}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

export function AbaDeHistorico({
  podeZerar,
  onMudou,
  t,
  idioma,
}: {
  podeZerar: boolean;
  onMudou: () => void;
  t: Tradutor;
  idioma: Idioma;
}) {
  const { gravando, gravar } = useGravar(t, onMudou);
  const consulta = useQuery({
    queryKey: ["links", "historico"],
    queryFn: async () =>
      (
        await apiClient.get<{ data: { zeragens: Zeragem[]; mudancas: MudancaRegistrada[] } }>(
          "/api/v1/links/historico",
        )
      ).data,
  });
  if (consulta.isError)
    return <p role="alert">{t("Não foi possível ler agora. Tente novamente.")}</p>;
  if (!consulta.data) return <p className="text-sm">{t("Carregando…")}</p>;
  const { zeragens, mudancas } = consulta.data;

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">{t("Zeragens de contadores")}</CardTitle>
        </CardHeader>
        <CardContent>
          {zeragens.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {t("Nenhum contador foi zerado até hoje.")}
            </p>
          ) : (
            <Table className="min-w-[640px]">
              <TableHeader>
                <TableRow>
                  <TableHead>{t("Quando")}</TableHead>
                  <TableHead>{t("Quem")}</TableHead>
                  <TableHead>{t("O que")}</TableHead>
                  <TableHead>{t("Conta desde")}</TableHead>
                  <TableHead className="text-right">{t("Cliques antes")}</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {zeragens.map((z) => (
                  <TableRow key={z.id}>
                    <TableCell>{horario(z.criado_em, idioma)}</TableCell>
                    <TableCell>{z.quem ?? "—"}</TableCell>
                    <TableCell>
                      {t(ESCOPO[z.escopo])}
                      {z.alvo_nome ? `: ${z.alvo_nome}` : ""}
                    </TableCell>
                    <TableCell>{horario(z.desde, idioma)}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {z.cliques_antes.toLocaleString(idioma)}
                    </TableCell>
                    <TableCell className="text-right">
                      {z.desfeita_em ? (
                        <Badge variant="neutral">{t("Desfeita")}</Badge>
                      ) : (
                        podeZerar && (
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={gravando}
                            onClick={() => {
                              if (
                                confirm(
                                  t("Desfazer? A contagem volta a incluir os cliques antigos."),
                                )
                              )
                                gravar(() => desfazerZeragem(z.id), t("Zeragem desfeita."));
                            }}
                          >
                            {t("Desfazer")}
                          </Button>
                        )
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">{t("Últimas 100 alterações")}</CardTitle>
        </CardHeader>
        <CardContent>
          {mudancas.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("Nenhuma alteração ainda.")}</p>
          ) : (
            <Table className="min-w-[560px]">
              <TableHeader>
                <TableRow>
                  <TableHead>{t("Quando")}</TableHead>
                  <TableHead>{t("Quem")}</TableHead>
                  <TableHead>{t("O que")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {mudancas.map((m) => (
                  <TableRow key={m.id}>
                    <TableCell className="whitespace-nowrap">
                      {horario(m.created_at, idioma)}
                    </TableCell>
                    <TableCell>{m.quem ?? "—"}</TableCell>
                    <TableCell>
                      {t(ACAO[m.action] ?? m.action)}
                      <span className="block text-xs text-muted-foreground">{detalheDe(m, t)}</span>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
