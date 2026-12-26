"use client";

// Aba Cliques do painel de Links (fork NODZ). Uma cor só: tudo aqui é a mesma
// medida, clique. Quem distingue as linhas é o rótulo, não a cor.
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { Idioma } from "@/lib/i18n/idiomas";
import type { NumeroDoRodizio } from "@/lib/plataformas-de-anuncio/rastreio/numeros-do-rodizio";
import {
  DESTINO_FIXO,
  NUMERO_NAO_REGISTRADO,
  SEM_NOME,
  variacao,
  type Fatia,
  type ResumoDeCliques,
} from "@/lib/plataformas-de-anuncio/rastreio/painel-de-cliques";
import type { LinkComRodizio } from "@/lib/plataformas-de-anuncio/rastreio/rodizio";
import { CENTRAIS, telefoneLegivel, type Tradutor } from "./_comum";

/** "2026-12-26" → 26/12; "2026-12-26T14" → 14h. */
function rotuloDoTempo(quando: string): string {
  if (quando.length > 10) return `${quando.slice(11)}h`;
  return `${quando.slice(8, 10)}/${quando.slice(5, 7)}`;
}

function Variacao({
  cliques,
  anterior,
  t,
}: {
  cliques: number;
  anterior: number | null;
  t: Tradutor;
}) {
  if (anterior === null) return null;
  const v = variacao(cliques, anterior);
  if (v === null)
    return cliques > 0 ? (
      <span className="text-xs text-muted-foreground">{t("antes: nenhum")}</span>
    ) : null;
  const seta = v > 0 ? "▲" : v < 0 ? "▼" : "";
  return (
    <span className="text-xs whitespace-nowrap text-muted-foreground">
      {seta} {v > 0 ? "+" : ""}
      {v}% ({t("antes")}: {anterior})
    </span>
  );
}

function Barras({
  titulo,
  fatias,
  total,
  nome,
  temAnterior,
  nota,
  t,
}: {
  titulo: string;
  fatias: Fatia[];
  total: number;
  nome: (chave: string) => string;
  temAnterior: boolean;
  nota?: string;
  t: Tradutor;
}) {
  const comClique = fatias.filter((f) => f.cliques > 0);
  const maior = Math.max(1, ...comClique.map((f) => f.cliques));
  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">{titulo}</CardTitle>
      </CardHeader>
      <CardContent>
        {comClique.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("Nenhum clique no período.")}</p>
        ) : (
          <ol className="space-y-3">
            {comClique.map((f) => (
              <li key={f.chave || "sem-nome"} className="text-sm">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="min-w-0 truncate" title={nome(f.chave)}>
                    {nome(f.chave)}
                  </span>
                  <span className="shrink-0 tabular-nums">
                    <strong>{f.cliques}</strong>{" "}
                    <span className="text-xs text-muted-foreground">
                      {Math.round((f.cliques / Math.max(1, total)) * 100)}%
                    </span>
                  </span>
                </div>
                <div className="mt-1 flex items-center gap-3">
                  <div className="h-2 flex-1 rounded-r-sm bg-surface-elevated" aria-hidden>
                    <div
                      className="h-2 rounded-r-sm bg-accent"
                      style={{ width: `${(f.cliques / maior) * 100}%` }}
                    />
                  </div>
                  <Variacao cliques={f.cliques} anterior={temAnterior ? f.anterior : null} t={t} />
                </div>
              </li>
            ))}
          </ol>
        )}
        {nota && <p className="mt-3 text-xs text-muted-foreground">{nota}</p>}
      </CardContent>
    </Card>
  );
}

export function AbaDeCliques({
  resumo,
  links,
  gestao,
  filtrado,
  t,
  idioma,
}: {
  resumo: ResumoDeCliques;
  links: LinkComRodizio[];
  gestao: NumeroDoRodizio[];
  filtrado: boolean;
  t: Tradutor;
  idioma: Idioma;
}) {
  const temAnterior = resumo.anterior !== null;
  const n = (v: number) => v.toLocaleString(idioma);
  const doSetor = (s: string) => resumo.porSetor.find((f) => f.chave === s);
  const nomeDoLink = (id: string) => links.find((l) => l.id === id)?.name ?? id;
  const nomeDoTelefone = (chave: string) => {
    if (chave === DESTINO_FIXO) return t("Links de endereço fixo");
    if (chave === NUMERO_NAO_REGISTRADO) return t("Número não registrado");
    const numero = gestao.find((g) => g.telefone === chave);
    if (!numero?.nome) return telefoneLegivel(chave);
    const final = chave.slice(-4);
    return numero.nome.includes(final) ? numero.nome : `${numero.nome} (…${final})`;
  };
  const semRegistro = resumo.porNumero.some(
    (f) => f.chave === NUMERO_NAO_REGISTRADO && f.cliques > 0,
  );
  const porHora = (resumo.evolucao[0]?.quando.length ?? 0) > 10;

  return (
    <div className="space-y-4">
      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {[
          { rotulo: t("Total de cliques"), cliques: resumo.total, anterior: resumo.anterior },
          ...(filtrado ? [] : CENTRAIS).map((s) => ({
            rotulo: s,
            cliques: doSetor(s)?.cliques ?? 0,
            anterior: temAnterior ? (doSetor(s)?.anterior ?? 0) : null,
          })),
        ].map((c, i) => (
          <div
            key={c.rotulo}
            className={`rounded-lg border bg-surface p-4 ${i === 0 ? "col-span-2 lg:col-span-1" : ""}`}
          >
            <dt className="text-sm text-muted-foreground">{c.rotulo}</dt>
            <dd className="mt-1">
              <span className="block text-3xl font-semibold">{n(c.cliques)}</span>
              <Variacao cliques={c.cliques} anterior={c.anterior} t={t} />
            </dd>
          </div>
        ))}
      </dl>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">
            {t(porHora ? "Cliques por hora" : "Cliques por dia")}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {resumo.total === 0 ? (
            <p className="text-sm text-muted-foreground">{t("Nenhum clique no período.")}</p>
          ) : (
            <>
              <div className="h-56 w-full" aria-hidden>
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={resumo.evolucao}
                    margin={{ top: 4, right: 8, bottom: 0, left: 0 }}
                  >
                    <CartesianGrid vertical={false} className="stroke-border/50" />
                    <XAxis
                      dataKey="quando"
                      tickFormatter={rotuloDoTempo}
                      tick={{ fontSize: 11 }}
                      tickLine={false}
                      axisLine={false}
                      interval="preserveStartEnd"
                    />
                    <YAxis
                      tick={{ fontSize: 11 }}
                      tickLine={false}
                      axisLine={false}
                      allowDecimals={false}
                      width={40}
                    />
                    <Tooltip
                      cursor={{ fill: "var(--color-surface-elevated)" }}
                      formatter={(v) => [n(Number(v)), t("Cliques")]}
                      labelFormatter={(v) => rotuloDoTempo(String(v))}
                      contentStyle={{
                        borderRadius: "8px",
                        fontSize: "12px",
                        border: "1px solid var(--color-border)",
                        background: "var(--color-surface)",
                      }}
                    />
                    <Bar
                      dataKey="cliques"
                      fill="var(--color-accent)"
                      radius={[4, 4, 0, 0]}
                      maxBarSize={28}
                      isAnimationActive={false}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <details className="mt-2 text-sm">
                <summary className="cursor-pointer text-xs text-muted-foreground">
                  {t("Ver em tabela")}
                </summary>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t(porHora ? "Hora" : "Dia")}</TableHead>
                      <TableHead className="text-right">{t("Cliques")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {resumo.evolucao.map((e) => (
                      <TableRow key={e.quando}>
                        <TableCell>{rotuloDoTempo(e.quando)}</TableCell>
                        <TableCell className="text-right tabular-nums">{n(e.cliques)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </details>
            </>
          )}
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Barras
          titulo={t("Links mais acessados")}
          fatias={resumo.porLink}
          total={resumo.total}
          nome={nomeDoLink}
          temAnterior={temAnterior}
          t={t}
        />
        <Barras
          titulo={t("Por produto")}
          fatias={resumo.porProduto}
          total={resumo.total}
          nome={(c) => (c === SEM_NOME ? t("Sem produto") : c)}
          temAnterior={temAnterior}
          t={t}
        />
        <Barras
          titulo={t("Por número do rodízio")}
          fatias={resumo.porNumero}
          total={resumo.total}
          nome={nomeDoTelefone}
          temAnterior={temAnterior}
          nota={
            semRegistro
              ? t("Cliques antigos não guardavam qual número recebeu a pessoa.")
              : undefined
          }
          t={t}
        />
        <Barras
          titulo={t("Por setor")}
          fatias={resumo.porSetor}
          total={resumo.total}
          nome={(c) => (c === SEM_NOME ? t("Sem setor") : c)}
          temAnterior={temAnterior}
          t={t}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">{t("Origem dos cliques (UTM)")}</CardTitle>
          </CardHeader>
          <CardContent>
            {resumo.origens.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("Nenhum clique no período.")}</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("Origem")}</TableHead>
                    <TableHead>{t("Meio")}</TableHead>
                    <TableHead>{t("Campanha")}</TableHead>
                    <TableHead className="text-right">{t("Cliques")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {resumo.origens.slice(0, 30).map((o) => (
                    <TableRow key={`${o.source}|${o.medium}|${o.campaign}`}>
                      <TableCell>{o.source || t("Sem origem")}</TableCell>
                      <TableCell>{o.medium || "—"}</TableCell>
                      <TableCell className="break-words">{o.campaign || "—"}</TableCell>
                      <TableCell className="text-right tabular-nums">{n(o.cliques)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">
              {t("Links ativos sem acesso no período")} ({resumo.semAcesso.length})
            </CardTitle>
          </CardHeader>
          <CardContent>
            {resumo.semAcesso.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {t("Todos os links ativos receberam clique.")}
              </p>
            ) : (
              <ul className="space-y-1 text-sm">
                {resumo.semAcesso.map((l) => (
                  <li key={l.id} className="flex justify-between gap-3">
                    <span className="min-w-0 truncate">{l.name}</span>
                    <span className="shrink-0 text-muted-foreground">
                      {l.setor ?? t("Sem setor")}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      <p className="text-xs text-muted-foreground">
        {t(
          "Clique é a abertura do link, com repetição, no horário de Brasília e sem os robôs conhecidos. Não é conversa iniciada nem atendimento. A comparação é com o mesmo tanto de tempo logo antes.",
        )}
      </p>
    </div>
  );
}
