"use client";

// Aba Cliques ao vivo (fork NODZ): cada acesso, com gente separada de robô, prévia
// e teste. A primeira página se atualiza sozinha; "Ver mais" segue pelo cursor.
import { useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
import type { LinkComRodizio } from "@/lib/plataformas-de-anuncio/rastreio/rodizio";
import type { AcessoAoVivo, EstadoDaRotacao } from "@/lib/plataformas-de-anuncio/rastreio/rotacao";
import { horario, nomesPorTelefone, SELETOR, telefoneLegivel, type Tradutor } from "./_comum";

const TIPO: Record<string, string> = {
  humano: "Pessoa",
  robo: "Robô",
  previa: "Prévia de link",
  teste: "Teste interno",
  varredura: "Verificador automático",
  excesso: "Repetição em excesso",
};
const RESULTADO: Record<AcessoAoVivo["resultado"], string> = {
  redirecionado: "Foi para o WhatsApp",
  contingencia: "Viu a contingência",
  falha: "Falhou",
};

export function AbaAoVivo({
  links,
  estado,
  t,
  idioma,
}: {
  links: LinkComRodizio[];
  estado: EstadoDaRotacao | undefined;
  t: Tradutor;
  idioma: Idioma;
}) {
  const [vista, setVista] = useState("gente");
  const [aberto, setAberto] = useState<AcessoAoVivo | null>(null);
  const consulta = useInfiniteQuery({
    queryKey: ["links", "cliques", vista],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) =>
      apiClient.get<{ data: AcessoAoVivo[]; meta?: { cursor?: string | null } }>(
        `/api/v1/links/cliques?vista=${vista}${pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ""}`,
      ),
    getNextPageParam: (p) => p.meta?.cursor ?? null,
    // Com páginas antigas abertas, reler tudo a cada 5 s seria caro e moveria a lista.
    refetchInterval: (q) => ((q.state.data?.pages.length ?? 0) > 1 ? false : 5_000),
    refetchIntervalInBackground: false,
  });
  const acessos = consulta.data?.pages.flatMap((p) => p.data) ?? [];
  const nomes = nomesPorTelefone(estado, t);
  const linkDe = (id: string) => links.find((l) => l.id === id);
  const destino = (a: AcessoAoVivo) =>
    a.telefone
      ? (nomes.get(a.telefone) ?? telefoneLegivel(a.telefone))
      : a.resultado === "redirecionado"
        ? t("Endereço fixo")
        : "—";
  const resultado = (a: AcessoAoVivo) =>
    a.conversation_id
      ? t("Abriu conversa")
      : a.resultado === "redirecionado" && !a.telefone
        ? t("Foi para o endereço fixo")
        : t(RESULTADO[a.resultado]);
  const detalhes = (a: AcessoAoVivo): [string, string | null | undefined][] => [
    [t("Tipo de acesso"), t(TIPO[a.tipo] ?? a.tipo)],
    [t("Link"), linkDe(a.link_id)?.name],
    [t("Produto"), linkDe(a.link_id)?.produto],
    [t("Destino"), destino(a)],
    [t("Resultado"), resultado(a)],
    [t("Voltou ao mesmo número"), a.retorno ? t("Sim") : null],
    [t("Origem"), a.origem ?? t("Desconhecida")],
    ["utm_source", a.utm_source],
    ["utm_medium", a.utm_medium],
    ["utm_campaign", a.utm_campaign],
    ["utm_content", a.utm_content],
    ["utm_term", a.utm_term],
    ["utm_id", a.utm_id],
    ...Object.entries(a.ids),
    [t("Veio da página"), a.referencia],
    [t("Dispositivo"), [a.dispositivo, a.sistema, a.navegador].filter(Boolean).join(" · ")],
    [t("Local"), [a.cidade, a.estado, a.pais].filter(Boolean).join(" · ")],
    [
      t("Conversa"),
      a.conversation_id
        ? `${t(a.conversa_prova === "codigo" ? "Confirmada" : "Estimada")}${a.conversa_em ? ` · ${horario(a.conversa_em, idioma, true)}` : ""}`
        : t("Não identificada"),
    ],
    [t("Código do clique"), a.id],
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <select
          aria-label={t("Mostrar")}
          className={SELETOR}
          value={vista}
          onChange={(e) => setVista(e.target.value)}
        >
          <option value="gente">{t("Só pessoas")}</option>
          <option value="falhas">{t("Falhas e contingência")}</option>
          <option value="automaticos">{t("Robôs e prévias")}</option>
          <option value="testes">{t("Testes internos")}</option>
          <option value="todos">{t("Tudo")}</option>
        </select>
        <p className="text-sm text-muted-foreground">
          {t("Atualiza sozinho a cada 5 segundos. Horário de Brasília.")}
        </p>
      </div>
      {consulta.isError && <p role="alert">{t("Não foi possível ler agora. Tente novamente.")}</p>}
      {consulta.isSuccess && acessos.length === 0 && (
        <p className="text-sm text-muted-foreground">{t("Nenhum acesso ainda.")}</p>
      )}
      {acessos.length > 0 && (
        <div className="overflow-x-auto rounded-lg border bg-surface">
          <Table className="min-w-[760px]">
            <TableHeader>
              <TableRow>
                <TableHead>{t("Horário")}</TableHead>
                <TableHead>{t("Origem")}</TableHead>
                <TableHead>{t("Produto")}</TableHead>
                <TableHead>{t("Destino")}</TableHead>
                <TableHead>{t("Resultado")}</TableHead>
                <TableHead className="text-right">{t("Detalhes")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {acessos.map((a) => {
                const link = linkDe(a.link_id);
                return (
                  <TableRow key={a.id}>
                    <TableCell className="whitespace-nowrap tabular-nums">
                      {horario(a.criado_em, idioma, true)}
                    </TableCell>
                    <TableCell>
                      {a.origem ?? t("Desconhecida")}
                      {a.utm_campaign && (
                        <span className="block max-w-56 truncate text-xs text-muted-foreground">
                          {a.utm_campaign}
                        </span>
                      )}
                    </TableCell>
                    <TableCell>
                      {link?.produto ?? t("Sem produto")}
                      <span className="block max-w-56 truncate text-xs text-muted-foreground">
                        {link?.name}
                      </span>
                    </TableCell>
                    <TableCell>{destino(a)}</TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        {a.tipo !== "humano" && (
                          <Badge variant="neutral">{t(TIPO[a.tipo] ?? a.tipo)}</Badge>
                        )}
                        <Badge
                          variant={
                            a.conversation_id
                              ? "success"
                              : a.resultado === "redirecionado"
                                ? "neutral"
                                : "warning"
                          }
                        >
                          {resultado(a)}
                        </Badge>
                      </div>
                    </TableCell>
                    <TableCell className="text-right">
                      <Button variant="ghost" size="sm" onClick={() => setAberto(a)}>
                        {t("Ver")}
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
      {consulta.hasNextPage && (
        <Button
          variant="outline"
          disabled={consulta.isFetchingNextPage}
          onClick={() => void consulta.fetchNextPage()}
        >
          {t(consulta.isFetchingNextPage ? "Carregando…" : "Ver mais")}
        </Button>
      )}

      {aberto && (
        <Dialog open onOpenChange={(v) => !v && setAberto(null)}>
          <DialogContent className="max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>{horario(aberto.criado_em, idioma, true)}</DialogTitle>
              <DialogDescription>
                {t("O endereço IP não é guardado aqui. O que não veio no clique fica em branco.")}
              </DialogDescription>
            </DialogHeader>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
              {detalhes(aberto).map(([rotulo, v]) => (
                <div key={rotulo} className="contents">
                  <dt className="text-muted-foreground">{rotulo}</dt>
                  <dd className="break-all">{v || "—"}</dd>
                </div>
              ))}
            </dl>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
