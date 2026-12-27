"use client";

// Aba Análise de Tráfego (fork NODZ). Uma cor só: tudo aqui é a mesma medida,
// clique. Quem distingue as linhas é o rótulo, não a cor.
import { useState } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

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
import type { Idioma } from "@/lib/i18n/idiomas";
import type { PedidoDePeriodo } from "@/lib/plataformas-de-anuncio/rastreio/periodo";
import type { LinkComRodizio } from "@/lib/plataformas-de-anuncio/rastreio/rodizio";
import {
  variacao,
  type Eixo,
  type EstadoDaRotacao,
  type Fatia,
  type Filtros,
} from "@/lib/plataformas-de-anuncio/rastreio/rotacao";
import {
  buscaDoPeriodo,
  nomesPorTelefone,
  SELETOR,
  telefoneLegivel,
  useTrafego,
  type Tradutor,
} from "./_comum";
import { QuadroDeAcessos } from "./_resumo";

const DIAS = ["Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado", "Domingo"];
const APARELHO: Record<string, string> = {
  celular: "Celular",
  computador: "Computador",
  tablet: "Tablet",
};

/** "2026-12-26" → 26/12; "2026-12-26T14" → 14h. */
function rotuloDoTempo(quando: string): string {
  if (quando.length > 10) return `${quando.slice(11)}h`;
  return `${quando.slice(8, 10)}/${quando.slice(5, 7)}`;
}

function duracao(segundos: number): string {
  if (segundos < 60) return `${segundos} s`;
  const min = Math.round(segundos / 60);
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`;
}

function Variacao({ agora, antes, t }: { agora: number; antes: number | null; t: Tradutor }) {
  if (antes === null) return null;
  const v = variacao(agora, antes);
  if (v === null)
    return agora > 0 ? (
      <span className="text-xs text-muted-foreground">{t("antes: nenhum")}</span>
    ) : null;
  return (
    <span className="text-xs whitespace-nowrap text-muted-foreground">
      {v > 0 ? "▲ +" : v < 0 ? "▼ " : ""}
      {v}% ({t("antes")}: {antes})
    </span>
  );
}

function Colunas({
  titulo,
  coluna,
  dados,
  t,
  idioma,
}: {
  titulo: string;
  /** O nome da primeira coluna da tabela. */
  coluna: string;
  dados: { rotulo: string; cliques: number }[];
  t: Tradutor;
  idioma: Idioma;
}) {
  const n = (v: number) => v.toLocaleString(idioma);
  const pico = dados.reduce((a, b) => (b.cliques > a.cliques ? b : a), { rotulo: "", cliques: 0 });
  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">{titulo}</CardTitle>
        {pico.cliques > 0 && (
          <p className="text-xs text-muted-foreground">
            {t("Pico")}: {pico.rotulo} ({n(pico.cliques)})
          </p>
        )}
      </CardHeader>
      <CardContent>
        {pico.cliques === 0 ? (
          <p className="text-sm text-muted-foreground">{t("Nenhum clique no período.")}</p>
        ) : (
          <>
            <div className="h-56 w-full" aria-hidden>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={dados} margin={{ top: 4, right: 8, bottom: 0, left: 0 }}>
                  <CartesianGrid vertical={false} className="stroke-border/50" />
                  <XAxis
                    dataKey="rotulo"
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
                    <TableHead>{coluna}</TableHead>
                    <TableHead className="text-right">{t("Cliques")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {dados.map((d, i) => (
                    <TableRow key={i}>
                      <TableCell>{d.rotulo}</TableCell>
                      <TableCell className="text-right tabular-nums">{n(d.cliques)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </details>
          </>
        )}
      </CardContent>
    </Card>
  );
}

const NO_RANKING = 10;

function Ranking({
  titulo,
  fatias,
  antes,
  total,
  nome,
  comConversas = false,
  nota,
  t,
}: {
  titulo: string;
  fatias: Fatia[];
  antes: Fatia[] | null;
  total: number;
  nome: (chave: string) => string;
  /** Mostra também as conversas e vendas de cada linha. */
  comConversas?: boolean;
  nota?: string;
  t: Tradutor;
}) {
  const [inteiro, setInteiro] = useState(false);
  const maior = Math.max(1, ...fatias.map((f) => f.cliques));
  const visiveis = inteiro ? fatias : fatias.slice(0, NO_RANKING);
  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">{titulo}</CardTitle>
      </CardHeader>
      <CardContent>
        {fatias.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("Nenhum clique no período.")}</p>
        ) : (
          <ol className="space-y-3">
            {visiveis.map((f) => (
              <li key={f.chave || "vazio"} className="text-sm">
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
                  <Variacao
                    agora={f.cliques}
                    antes={antes ? (antes.find((a) => a.chave === f.chave)?.cliques ?? 0) : null}
                    t={t}
                  />
                </div>
                {comConversas && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    {f.conversas ?? 0} {t("conversas")} · {f.vendas ?? 0} {t("vendas")}
                  </p>
                )}
              </li>
            ))}
          </ol>
        )}
        {fatias.length > NO_RANKING && (
          <Button variant="ghost" size="sm" className="mt-2" onClick={() => setInteiro(!inteiro)}>
            {inteiro ? t("Mostrar menos") : `${t("Ver todos")} (${fatias.length})`}
          </Button>
        )}
        {nota && <p className="mt-3 text-xs text-muted-foreground">{nota}</p>}
      </CardContent>
    </Card>
  );
}

export function AbaDeTrafego({
  pedido,
  links,
  estado,
  t,
  idioma,
}: {
  pedido: PedidoDePeriodo;
  links: LinkComRodizio[];
  estado: EstadoDaRotacao | undefined;
  t: Tradutor;
  idioma: Idioma;
}) {
  const [filtros, setFiltros] = useState<Filtros>({});
  const [tudo, setTudo] = useState(false);
  const consulta = useTrafego(pedido, filtros, tudo);
  if (consulta.isError && !consulta.data)
    return (
      <p role="alert">
        {t("Não foi possível ler os cliques. Atualize a página para tentar novamente.")}
      </p>
    );
  if (!consulta.data) return <p className="text-sm">{t("Carregando…")}</p>;

  const { atual, anterior, marcas, opcoes } = consulta.data;
  const n = (v: number) => v.toLocaleString(idioma);
  const nomes = nomesPorTelefone(estado, t);
  const corte = (eixo: Eixo) => atual.cortes[eixo] ?? [];
  const antes = (eixo: Eixo) => (anterior ? (anterior.cortes[eixo] ?? []) : null);
  const nome: Partial<Record<Eixo, (c: string) => string>> = {
    origem: (c) => c || t("Desconhecida"),
    campanha: (c) => c || t("Sem campanha"),
    conteudo: (c) => c || t("Sem página informada"),
    produto: (c) => c || t("Sem produto"),
    link: (c) => links.find((l) => l.id === c)?.name ?? c,
    telefone: (c) =>
      c
        ? (nomes.get(c) ?? telefoneLegivel(c))
        : t("Sem número: fixo, contingência ou clique antigo"),
    setor: (c) => c || t("Sem setor"),
    dispositivo: (c) => (c ? t(APARELHO[c] ?? c) : t("Não informado")),
    navegador: (c) => c || t("Não informado"),
    local: (c) => c || t("Não informado"),
  };
  const f = atual.funil;
  const taxa = (parte: number, todo: number) =>
    todo > 0
      ? `${((parte / todo) * 100).toLocaleString(idioma, { maximumFractionDigits: 1 })}%`
      : "—";
  const etapas: { rotulo: string; valor: number; de: number | null }[] = [
    { rotulo: t("Cliques"), valor: f.cliques, de: null },
    { rotulo: t("Foram para o destino"), valor: f.redirecionamentos, de: f.cliques },
    { rotulo: t("Conversas"), valor: f.conversas, de: f.redirecionamentos },
    { rotulo: t("Negócios no funil"), valor: f.leads, de: f.conversas },
    { rotulo: t("Atendidos"), valor: f.atendimentos, de: f.conversas },
    { rotulo: t("Vendas"), valor: f.vendas, de: f.conversas },
  ];
  const porChave = (eixo: Eixo) => new Map(corte(eixo).map((x) => [x.chave, x.cliques]));
  const tempo = porChave("tempo");
  const hora = porChave("hora");
  const semana = porChave("semana");
  const porHora = (marcas[0]?.length ?? 0) > 10;
  const automaticos = corte("tipo").filter((x) => x.chave !== "humano");
  const FILTRAVEIS: [keyof Filtros & Eixo, string][] = [
    ["origem", t("Origem")],
    ["campanha", t("Campanha")],
    ["conteudo", t("Página")],
    ["produto", t("Produto")],
    ["link", t("Link")],
    ["telefone", t("Número")],
    ["setor", t("Departamento")],
  ];

  /** O último campo diz se a linha mostra também conversas e vendas. */
  const rankings: [Eixo, string, boolean][] = [
    ["origem", t("Por origem"), true],
    ["campanha", t("Por campanha"), true],
    ["conteudo", t("Por página"), true],
    ["produto", t("Por produto"), false],
    ["link", t("Links mais acessados"), true],
    ["telefone", t("Por número"), true],
    ["setor", t("Por departamento"), false],
    ["dispositivo", t("Por dispositivo"), false],
    ["navegador", t("Por navegador"), false],
    ["local", t("Por localização"), false],
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {FILTRAVEIS.map(([eixo, rotulo]) => (
          <select
            key={eixo}
            aria-label={rotulo}
            className={`${SELETOR} max-w-52`}
            value={filtros[eixo] === undefined ? "__todos" : `=${filtros[eixo]}`}
            onChange={(e) => {
              const { [eixo]: _, ...resto } = filtros;
              setFiltros(
                e.target.value === "__todos"
                  ? resto
                  : { ...resto, [eixo]: e.target.value.slice(1) },
              );
            }}
          >
            <option value="__todos">
              {rotulo}: {t("todos")}
            </option>
            {[...new Set([...(opcoes[eixo] ?? []), ...(filtros[eixo] ? [filtros[eixo]] : [])])].map(
              (v) => (
                <option key={v} value={`=${v}`}>
                  {nome[eixo]!(v)}
                </option>
              ),
            )}
          </select>
        ))}
        {Object.keys(filtros).length > 0 && (
          <Button variant="ghost" size="sm" onClick={() => setFiltros({})}>
            {t("Limpar filtros")}
          </Button>
        )}
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={tudo} onChange={(e) => setTudo(e.target.checked)} />
          {t("Incluir o que foi zerado")}
        </label>
        <Button variant="outline" size="sm" asChild>
          <a href={`/api/v1/links/relatorio?${buscaDoPeriodo(pedido)}`} download>
            {t("Exportar este período")}
          </a>
        </Button>
      </div>

      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          {
            rotulo: t("Cliques"),
            valor: n(atual.cliques),
            agora: atual.cliques,
            antes: anterior?.cliques ?? null,
          },
          {
            rotulo: t("Pessoas (estimativa)"),
            valor: n(atual.unicos),
            agora: atual.unicos,
            antes: anterior?.unicos ?? null,
          },
          {
            rotulo: t("Com UTM"),
            valor: taxa(atual.com_utm, atual.cliques),
            agora: 0,
            antes: null,
          },
          {
            rotulo: t("Conversas por clique"),
            valor: taxa(f.conversas, f.cliques),
            agora: 0,
            antes: null,
          },
        ].map((c) => (
          <div key={c.rotulo} className="rounded-lg border bg-surface p-4">
            <dt className="text-sm text-muted-foreground">{c.rotulo}</dt>
            <dd className="mt-1">
              <span className="block text-2xl font-semibold">{c.valor}</span>
              <Variacao agora={c.agora} antes={c.antes} t={t} />
            </dd>
          </div>
        ))}
      </dl>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">{t("Tipos de acesso")}</CardTitle>
        </CardHeader>
        <CardContent>
          <QuadroDeAcessos dados={atual} t={t} idioma={idioma} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">{t("Do clique à venda")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <ol className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            {etapas.map((e) => (
              <li key={e.rotulo} className="rounded-md bg-muted/50 p-3">
                <p className="text-xs text-muted-foreground">{e.rotulo}</p>
                <p className="text-xl font-semibold tabular-nums">{n(e.valor)}</p>
                {e.de !== null && (
                  <p className="text-xs text-muted-foreground">{taxa(e.valor, e.de)}</p>
                )}
              </li>
            ))}
          </ol>
          <p className="text-sm">
            {t("Tempo médio da primeira resposta")}:{" "}
            <strong>{f.resposta_seg === null ? "—" : duracao(f.resposta_seg)}</strong>
            {f.respostas_medidas > 0 && (
              <span className="text-muted-foreground">
                {" "}
                ({n(f.respostas_medidas)} {t("conversas medidas")})
              </span>
            )}
          </p>
          <p className="text-xs text-muted-foreground">
            {t("Conversas confirmadas por código")}: {n(f.confirmadas)} · {t("estimadas")}:{" "}
            {n(f.estimadas)} · {t("cliques sem conversa identificada")}:{" "}
            {n(f.cliques - f.conversas)}.{" "}
            {t(
              "Clique não é conversa. A estimativa junta o número, o texto igual ao do link e até 10 minutos entre o clique e a mensagem. A conversa de número externo não chega ao CRM.",
            )}
          </p>
        </CardContent>
      </Card>

      <Colunas
        titulo={t(porHora ? "Cliques por hora" : "Cliques por dia")}
        coluna={t(porHora ? "Hora" : "Dia")}
        dados={marcas.map((m) => ({ rotulo: rotuloDoTempo(m), cliques: tempo.get(m) ?? 0 }))}
        t={t}
        idioma={idioma}
      />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Colunas
          titulo={t("Por horário do dia")}
          coluna={t("Hora")}
          dados={Array.from({ length: 24 }, (_, h) => {
            const chave = String(h).padStart(2, "0");
            return { rotulo: `${chave}h`, cliques: hora.get(chave) ?? 0 };
          })}
          t={t}
          idioma={idioma}
        />
        <Colunas
          titulo={t("Por dia da semana")}
          coluna={t("Dia")}
          dados={DIAS.map((_, i) => ({
            rotulo: t(DIAS[i]!),
            cliques: semana.get(String(i + 1)) ?? 0,
          }))}
          t={t}
          idioma={idioma}
        />
        {rankings.map(([eixo, titulo, comConversas]) => (
          <Ranking
            key={eixo}
            titulo={titulo}
            fatias={corte(eixo)}
            antes={antes(eixo)}
            total={atual.cliques}
            nome={nome[eixo]!}
            comConversas={comConversas}
            nota={
              eixo === "local"
                ? t(
                    "O país e a cidade só aparecem quando o servidor da frente informa. O CRM não consulta outro serviço com o endereço de ninguém.",
                  )
                : undefined
            }
            t={t}
          />
        ))}
      </div>

      <p className="text-xs text-muted-foreground">
        {t(
          "Clique é a abertura do link por uma pessoa, com repetição, no horário de Brasília. A comparação é com o mesmo tanto de tempo logo antes.",
        )}{" "}
        {automaticos.length > 0 &&
          `${t("Fora da conta: robôs, prévias e testes")} (${n(automaticos.reduce((s, x) => s + x.cliques, 0))}).`}
      </p>
    </div>
  );
}
