"use client";

// Painel de Links (fork NODZ): cliques, links e números. A moldura: período,
// filtros e abas. Cada aba mora no seu arquivo.
import { useEffect, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { traduzir } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";
import type { NumeroDoRodizio } from "@/lib/plataformas-de-anuncio/rastreio/numeros-do-rodizio";
import {
  resumirCliques,
  type CliquesDoPeriodo,
} from "@/lib/plataformas-de-anuncio/rastreio/painel-de-cliques";
import {
  diaDeSaoPaulo,
  type PedidoDePeriodo,
  type Periodo,
} from "@/lib/plataformas-de-anuncio/rastreio/periodo";
import type {
  LinkComRodizio,
  MetricasRodizio,
} from "@/lib/plataformas-de-anuncio/rastreio/rodizio";
import { AbaDeCliques } from "./_cliques";
import { CENTRAIS, SELETOR, type NumeroDoPainel } from "./_comum";
import { AbaDeLinks } from "./_links";
import { AbaDeNumeros } from "./_numeros";

const ABAS = ["cliques", "links", "numeros"];
const subscribe = () => () => {};
const unicos = (v: (string | null)[]) => [...new Set(v.filter((x): x is string => !!x))];

export function PainelDeLinks({
  links,
  metricas,
  cliques,
  cliquesAntes,
  marcas,
  numeros,
  gestao,
  alheios,
  numerosIndisponiveis,
  pedido,
  abaInicial,
  podeCuidar,
  idioma,
}: {
  links: LinkComRodizio[] | null;
  metricas: MetricasRodizio[] | null;
  cliques: CliquesDoPeriodo | null;
  cliquesAntes: CliquesDoPeriodo | null;
  /** Os dias (ou horas) do período, inclusive os sem clique. */
  marcas: string[];
  numeros: NumeroDoPainel[];
  gestao: NumeroDoRodizio[];
  /** Links e números de outro setor: a pessoa vê, mas não muda. */
  alheios: string[];
  /** A leitura falhou: editar sem a lista apagaria os números do link. */
  numerosIndisponiveis: boolean;
  pedido: PedidoDePeriodo;
  abaInicial?: string;
  /** Criar e editar link, fila e números. */
  podeCuidar: boolean;
  idioma: Idioma;
}) {
  const t = (v: string) => traduzir(v, idioma);
  const router = useRouter();
  const [aba, setAba] = useState(ABAS.includes(abaInicial ?? "") ? abaInicial! : "cliques");
  const [setor, setSetor] = useState("todos");
  const [produto, setProduto] = useState("todos");
  const [livre, setLivre] = useState(pedido.periodo === "livre");
  const [de, setDe] = useState(pedido.de ?? diaDeSaoPaulo());
  const [ate, setAte] = useState(pedido.ate ?? diaDeSaoPaulo());
  const origin = useSyncExternalStore(
    subscribe,
    () => window.location.origin,
    () => "",
  );

  // Clique e queda de número chegam sozinhos: relê a cada minuto, só com a aba à vista.
  useEffect(() => {
    const id = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, 60_000);
    return () => clearInterval(id);
  }, [router]);

  const irPara = (query: string) => router.push(`/app/links?${query}&aba=${aba}`);
  const periodos: [Periodo, string][] = [
    ["hoje", t("Hoje")],
    ["ontem", t("Ontem")],
    ["7d", t("Últimos 7 dias")],
    ["30d", t("Últimos 30 dias")],
    ["mes", t("Este mês")],
    ["tudo", t("Todo o período")],
    ["livre", t("Escolher as datas")],
  ];

  const todos = links ?? [];
  const setores = unicos([...CENTRAIS, ...todos.map((l) => l.setor)]);
  const produtos = unicos(todos.map((l) => l.produto)).sort((a, b) => a.localeCompare(b));
  const visiveis = todos.filter(
    (l) =>
      (setor === "todos" || l.setor === setor) && (produto === "todos" || l.produto === produto),
  );
  const resumo = cliques && links ? resumirCliques(visiveis, cliques, cliquesAntes, marcas) : null;

  return (
    <div className="space-y-5 p-4 md:p-6" data-testid="painel-de-links">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">{t("Links")}</h1>
        <p className="text-sm text-muted-foreground">
          {t(
            "Links curtos que revezam entre os números de WhatsApp ou levam a um endereço fixo. Robô de prévia não conta clique.",
          )}
        </p>
      </header>

      {links === null && (
        <p role="alert">
          {t("Não foi possível ler os links. Atualize a página para tentar novamente.")}
        </p>
      )}
      {numerosIndisponiveis && (
        <p role="alert">
          {t(
            "Não foi possível ler os números do CRM, então a edição está travada. Atualize a página.",
          )}
        </p>
      )}

      <Tabs value={aba} onValueChange={setAba}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <TabsList>
            <TabsTrigger value="cliques">{t("Cliques")}</TabsTrigger>
            <TabsTrigger value="links">
              {t("Links")} ({todos.length})
            </TabsTrigger>
            <TabsTrigger value="numeros">
              {t("Números")} ({gestao.length})
            </TabsTrigger>
          </TabsList>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label={t("Período")}
              className={SELETOR}
              value={livre ? "livre" : pedido.periodo}
              onChange={(e) => {
                const escolhido = e.target.value;
                setLivre(escolhido === "livre");
                if (escolhido !== "livre") irPara(`periodo=${escolhido}`);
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
                className="flex items-center gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  irPara(`periodo=livre&de=${de}&ate=${ate}`);
                }}
              >
                <Input
                  type="date"
                  aria-label={t("De")}
                  required
                  max={ate}
                  value={de}
                  onChange={(e) => setDe(e.target.value)}
                />
                <Input
                  type="date"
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
            {/* Número atende vários links: setor e produto não o filtram. */}
            {aba !== "numeros" && (
              <>
                {" "}
                <select
                  aria-label={t("Setor")}
                  className={SELETOR}
                  value={setor}
                  onChange={(e) => setSetor(e.target.value)}
                >
                  <option value="todos">{t("Todos os setores")}</option>
                  {setores.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
                {produtos.length > 0 && (
                  <select
                    aria-label={t("Produto")}
                    className={SELETOR}
                    value={produto}
                    onChange={(e) => setProduto(e.target.value)}
                  >
                    <option value="todos">{t("Todos os produtos")}</option>
                    {produtos.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                )}
              </>
            )}
          </div>
        </div>

        <TabsContent value="cliques" className="mt-5">
          {resumo ? (
            <AbaDeCliques
              resumo={resumo}
              links={visiveis}
              gestao={gestao}
              filtrado={setor !== "todos" || produto !== "todos"}
              t={t}
              idioma={idioma}
            />
          ) : (
            links !== null && (
              <p role="alert">
                {t("Não foi possível ler os cliques. Atualize a página para tentar novamente.")}
              </p>
            )
          )}
        </TabsContent>
        <TabsContent value="links" className="mt-5">
          <AbaDeLinks
            links={visiveis}
            vazio={links?.length === 0}
            metricas={metricas}
            numeros={numeros}
            gestao={gestao}
            alheios={alheios}
            setores={setores}
            produtos={produtos}
            origin={origin}
            podeCuidar={podeCuidar}
            t={t}
          />
        </TabsContent>
        <TabsContent value="numeros" className="mt-5">
          <AbaDeNumeros
            gestao={gestao}
            alheios={alheios}
            links={todos}
            cliques={cliques}
            podeCuidar={podeCuidar}
            t={t}
          />
        </TabsContent>
      </Tabs>
    </div>
  );
}
