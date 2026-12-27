"use client";

// Do clique ao atendimento, com cada tipo de acesso separado (fork NODZ). A aba
// Rotatividade escolhe o período e o grupo aqui mesmo; a de Tráfego usa os dela.
import { useState } from "react";

import type { Idioma } from "@/lib/i18n/idiomas";
import type { Periodo } from "@/lib/plataformas-de-anuncio/rastreio/periodo";
import type { GrupoDaRotacao, Trafego } from "@/lib/plataformas-de-anuncio/rastreio/rotacao";
import { SELETOR, useTrafego, type Tradutor } from "./_comum";

export function QuadroDeAcessos({
  dados,
  t,
  idioma,
}: {
  dados: Trafego;
  t: Tradutor;
  idioma: Idioma;
}) {
  const n = (v: number) => v.toLocaleString(idioma);
  const soma = (eixo: "tipo" | "resultado", ...chaves: string[]) =>
    (dados.cortes[eixo] ?? [])
      .filter((f) => chaves.includes(f.chave))
      .reduce((s, f) => s + f.cliques, 0);
  const itens: { rotulo: string; valor: number; nota: string }[] = [
    { rotulo: t("Cliques reais"), valor: dados.cliques, nota: t("aberturas por pessoas") },
    {
      rotulo: t("Cliques únicos"),
      valor: dados.unicos,
      nota:
        dados.sem_visitante > 0
          ? `${n(dados.sem_visitante)} ${t("cliques antigos sem essa medida")}`
          : t("pessoas diferentes, estimativa"),
    },
    {
      rotulo: t("Redirecionados"),
      valor: dados.funil.redirecionamentos,
      nota: t("chegaram ao destino"),
    },
    {
      rotulo: t("Falhas"),
      valor: soma("resultado", "falha"),
      nota: `${n(soma("resultado", "contingencia"))} ${t("na página de contingência")}`,
    },
    {
      rotulo: t("Conversas iniciadas"),
      valor: dados.funil.conversas,
      nota: t("estimativa, só números do CRM"),
    },
    { rotulo: t("Atendidos"), valor: dados.funil.atendimentos, nota: t("receberam resposta") },
    { rotulo: t("Testes"), valor: soma("tipo", "teste"), nota: t("fora da conta") },
    {
      rotulo: t("Automáticos"),
      valor: soma("tipo", "robo", "previa", "varredura", "excesso"),
      nota: t("robôs e prévias, fora da conta"),
    },
  ];
  return (
    <dl className="grid grid-cols-2 gap-3 md:grid-cols-4" data-testid="quadro-de-acessos">
      {itens.map((i) => (
        <div key={i.rotulo} className="min-w-0 rounded-md bg-muted/50 p-3">
          <dt className="text-xs text-muted-foreground">{i.rotulo}</dt>
          <dd className="text-xl font-semibold tabular-nums">
            {n(i.valor)}
            <span className="block text-xs font-normal text-muted-foreground">{i.nota}</span>
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function ResumoDoAtendimento({
  grupos,
  t,
  idioma,
}: {
  grupos: GrupoDaRotacao[];
  t: Tradutor;
  idioma: Idioma;
}) {
  const [periodo, setPeriodo] = useState<Periodo>("hoje");
  const [grupo, setGrupo] = useState("");
  const periodos: [Periodo, string][] = [
    ["hoje", t("Hoje")],
    ["ontem", t("Ontem")],
    ["7d", t("Últimos 7 dias")],
    ["30d", t("Últimos 30 dias")],
  ];
  const consulta = useTrafego({ periodo }, grupo ? { grupo } : {}, false);
  return (
    <section className="space-y-3 rounded-lg border bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-semibold">{t("Do clique ao atendimento")}</h2>
        <div className="flex flex-wrap gap-2">
          <select
            aria-label={t("Período")}
            className={SELETOR}
            value={periodo}
            onChange={(e) => setPeriodo(e.target.value as Periodo)}
          >
            {periodos.map(([v, rotulo]) => (
              <option key={v} value={v}>
                {rotulo}
              </option>
            ))}
          </select>
          <select
            aria-label={t("Grupo")}
            className={SELETOR}
            value={grupo}
            onChange={(e) => setGrupo(e.target.value)}
          >
            <option value="">{t("Todos os grupos")}</option>
            {grupos.map((g) => (
              <option key={g.id} value={g.id}>
                {g.nome}
              </option>
            ))}
          </select>
        </div>
      </div>
      {consulta.data ? (
        <QuadroDeAcessos dados={consulta.data.atual} t={t} idioma={idioma} />
      ) : (
        <p className="text-sm text-muted-foreground" role={consulta.isError ? "alert" : undefined}>
          {t(consulta.isError ? "Não foi possível ler agora. Tente novamente." : "Carregando…")}
        </p>
      )}
    </section>
  );
}
