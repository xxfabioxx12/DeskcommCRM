"use client";

// Links e Rotatividade (fork NODZ): a moldura com período e abas. Cada aba mora no
// seu arquivo.
import { useState, useSyncExternalStore } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { traduzir } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";
import type { NumeroDoCrm } from "@/lib/plataformas-de-anuncio/rastreio/numeros-do-rodizio";
import {
  diaDeSaoPaulo,
  type PedidoDePeriodo,
  type Periodo,
} from "@/lib/plataformas-de-anuncio/rastreio/periodo";
import type { LinkComRodizio } from "@/lib/plataformas-de-anuncio/rastreio/rodizio";
import type { EstadoDaRotacao } from "@/lib/plataformas-de-anuncio/rastreio/rotacao";
import { AbaAoVivo } from "./_ao-vivo";
import { CENTRAIS, SELETOR, useRotacao } from "./_comum";
import { AbaDeHistorico } from "./_historico";
import { AbaDeLinks } from "./_links";
import { AbaDeRotacao } from "./_rotacao";
import { AbaDeTrafego } from "./_trafego";

const ABAS = ["rotatividade", "links", "trafego", "ao-vivo", "historico"];
/** Endereços guardados do painel antigo. */
const ABAS_ANTIGAS: Record<string, string> = { cliques: "trafego", numeros: "rotatividade" };
const semAssinatura = () => () => {};
const unicos = (v: (string | null)[]) => [...new Set(v.filter((x): x is string => !!x))];

export function PainelDeLinks({
  links,
  estadoInicial,
  numeros,
  alheios,
  pedidoInicial,
  abaInicial = "",
  podeCuidar,
  podeZerar,
  idioma,
}: {
  links: LinkComRodizio[] | null;
  estadoInicial: EstadoDaRotacao | null;
  /** Números do CRM que a pessoa pode pôr num grupo. */
  numeros: NumeroDoCrm[];
  /** Links e grupos de outro setor: a pessoa vê, mas não muda. */
  alheios: string[];
  pedidoInicial: PedidoDePeriodo;
  abaInicial?: string;
  /** Criar e editar link, grupo e números. */
  podeCuidar: boolean;
  podeZerar: boolean;
  idioma: Idioma;
}) {
  const t = (v: string) => traduzir(v, idioma);
  const router = useRouter();
  const cliente = useQueryClient();
  const pedida = ABAS_ANTIGAS[abaInicial] ?? abaInicial;
  const [aba, setAba] = useState(ABAS.includes(pedida) ? pedida : "rotatividade");
  const [pedido, setPedido] = useState(pedidoInicial);
  const [livre, setLivre] = useState(pedidoInicial.periodo === "livre");
  const [de, setDe] = useState(pedidoInicial.de ?? diaDeSaoPaulo());
  const [ate, setAte] = useState(pedidoInicial.ate ?? diaDeSaoPaulo());
  const origin = useSyncExternalStore(
    semAssinatura,
    () => window.location.origin,
    () => "",
  );
  const rotacao = useRotacao(estadoInicial);
  const estado = rotacao.data;

  /** Depois de gravar: a página relê os links, e as consultas abertas, os números. */
  function atualizar() {
    router.refresh();
    void cliente.invalidateQueries({ queryKey: ["links"] });
  }

  function abrirAba(nova: string) {
    setAba(nova);
    window.history.replaceState(null, "", `/app/links?aba=${nova}`);
  }

  const periodos: [Periodo, string][] = [
    ["hoje", t("Hoje")],
    ["ontem", t("Ontem")],
    ["7d", t("Últimos 7 dias")],
    ["15d", t("Últimos 15 dias")],
    ["30d", t("Últimos 30 dias")],
    ["mes", t("Este mês")],
    ["mes_anterior", t("Mês anterior")],
    ["tudo", t("Todo o período")],
    ["livre", t("Escolher as datas")],
  ];

  const todos = links ?? [];
  const setores = unicos([...CENTRAIS, ...todos.map((l) => l.setor)]);
  const produtos = unicos(todos.map((l) => l.produto)).sort((a, b) => a.localeCompare(b));

  return (
    <div className="space-y-5 p-4 md:p-6" data-testid="painel-de-links">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">{t("Links e Rotatividade")}</h1>
        <p className="text-sm text-muted-foreground">
          {t(
            "Um link público por grupo: cada clique vai para o próximo número disponível. Robô, prévia e teste não contam clique.",
          )}
        </p>
      </header>

      {links === null && (
        <p role="alert">
          {t("Não foi possível ler os links. Atualize a página para tentar novamente.")}
        </p>
      )}
      {rotacao.isError && (
        <p role="alert" className="rounded-lg border bg-warning-bg p-3 text-sm text-warning-fg">
          {t("A atualização automática falhou. Tentando de novo.")}
        </p>
      )}

      <Tabs value={aba} onValueChange={abrirAba}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="max-w-full overflow-x-auto">
            <TabsList>
              <TabsTrigger value="rotatividade">{t("Rotatividade")}</TabsTrigger>
              <TabsTrigger value="links">
                {t("Links")} ({todos.length})
              </TabsTrigger>
              <TabsTrigger value="trafego">{t("Análise de Tráfego")}</TabsTrigger>
              <TabsTrigger value="ao-vivo">{t("Cliques ao vivo")}</TabsTrigger>
              <TabsTrigger value="historico">{t("Histórico")}</TabsTrigger>
            </TabsList>
          </div>
          {(aba === "links" || aba === "trafego") && (
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label={t("Período")}
                className={SELETOR}
                value={livre ? "livre" : pedido.periodo}
                onChange={(e) => {
                  const escolhido = e.target.value as Periodo;
                  setLivre(escolhido === "livre");
                  if (escolhido !== "livre") setPedido({ periodo: escolhido });
                }}
              >
                {periodos.map(([v, rotulo]) => (
                  <option key={v} value={v}>
                    {rotulo}
                  </option>
                ))}
              </select>
              {livre && (
                <form
                  className="flex flex-wrap items-center gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    setPedido({ periodo: "livre", de, ate });
                  }}
                >
                  <Input
                    type="date"
                    className="w-auto"
                    aria-label={t("De")}
                    required
                    max={ate}
                    value={de}
                    onChange={(e) => setDe(e.target.value)}
                  />
                  <Input
                    type="date"
                    className="w-auto"
                    aria-label={t("Até")}
                    required
                    min={de}
                    value={ate}
                    onChange={(e) => setAte(e.target.value)}
                  />
                  <Button type="submit" variant="outline">
                    {t("Aplicar")}
                  </Button>
                </form>
              )}
            </div>
          )}
        </div>

        <TabsContent value="rotatividade" className="mt-5">
          {estado ? (
            <AbaDeRotacao
              estado={estado}
              numeros={numeros}
              alheios={alheios}
              setores={setores}
              links={todos}
              origin={origin}
              podeCuidar={podeCuidar}
              podeZerar={podeZerar}
              onMudou={atualizar}
              t={t}
              idioma={idioma}
            />
          ) : (
            <p role="alert">
              {t("Não foi possível ler a rotação. Atualize a página para tentar novamente.")}
            </p>
          )}
        </TabsContent>
        <TabsContent value="links" className="mt-5">
          <AbaDeLinks
            links={todos}
            estado={estado}
            pedido={pedido}
            alheios={alheios}
            setores={setores}
            produtos={produtos}
            origin={origin}
            podeCuidar={podeCuidar}
            onMudou={atualizar}
            t={t}
          />
        </TabsContent>
        <TabsContent value="trafego" className="mt-5">
          <AbaDeTrafego pedido={pedido} links={todos} estado={estado} t={t} idioma={idioma} />
        </TabsContent>
        <TabsContent value="ao-vivo" className="mt-5">
          <AbaAoVivo links={todos} estado={estado} t={t} idioma={idioma} />
        </TabsContent>
        <TabsContent value="historico" className="mt-5">
          <AbaDeHistorico podeZerar={podeZerar} onMudou={atualizar} t={t} idioma={idioma} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
