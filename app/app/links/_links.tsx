"use client";

// Aba Links do painel (fork NODZ): consultar, copiar, testar, criar e editar.
import { useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { copyToClipboard } from "@/lib/clipboard";
import type { PedidoDePeriodo } from "@/lib/plataformas-de-anuncio/rastreio/periodo";
import type { LinkComRodizio } from "@/lib/plataformas-de-anuncio/rastreio/rodizio";
import type { EstadoDaRotacao } from "@/lib/plataformas-de-anuncio/rastreio/rotacao";
import { nomeDoNumero, SELETOR, useTrafego, type Tradutor } from "./_comum";
import { FormularioDoLink } from "./_formulario";
import { DialogoDeLote } from "./_lote";
import { LinkComUtm } from "./_utm";

export function AbaDeLinks({
  links: todos,
  estado,
  pedido,
  alheios,
  setores,
  produtos,
  origin,
  podeCuidar,
  onMudou,
  t,
}: {
  links: LinkComRodizio[];
  estado: EstadoDaRotacao | undefined;
  pedido: PedidoDePeriodo;
  /** Links e grupos de outro setor: a pessoa vê, mas não muda. */
  alheios: string[];
  setores: string[];
  produtos: string[];
  origin: string;
  podeCuidar: boolean;
  onMudou: () => void;
  t: Tradutor;
}) {
  const trafego = useTrafego(pedido, {}, false);
  const metricas = trafego.data?.atual.cortes.link ?? (trafego.data ? [] : null);
  const [setor, setSetor] = useState("todos");
  const [produto, setProduto] = useState("todos");
  const [emLote, setEmLote] = useState(false);
  const [aberto, setAberto] = useState<{ link: LinkComRodizio | null } | null>(null);
  const [comUtm, setComUtm] = useState<LinkComRodizio | null>(null);
  const [busca, setBusca] = useState("");

  const cliquesDe = (l: LinkComRodizio) => metricas?.find((m) => m.chave === l.id)?.cliques ?? 0;
  const termo = busca.trim().toLowerCase();
  // Ativo antes de desativado; dentro disso, o mais clicado do período em cima.
  const visiveis = todos
    .filter(
      (l) =>
        (setor === "todos" || l.setor === setor) && (produto === "todos" || l.produto === produto),
    )
    .filter((l) => !termo || `${l.name} ${l.slug} ${l.produto ?? ""}`.toLowerCase().includes(termo))
    .sort(
      (a, b) =>
        Number(b.enabled) - Number(a.enabled) ||
        cliquesDe(b) - cliquesDe(a) ||
        a.name.localeCompare(b.name),
    );

  async function copiar(valor: string) {
    if (await copyToClipboard(valor)) toast.success(t("Copiado."));
    else toast.error(t("Não foi possível copiar — selecione e copie manualmente."));
  }

  const grupos = (estado?.grupos ?? []).filter((g) => !alheios.includes(g.id));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          type="search"
          className="max-w-xs"
          aria-label={t("Buscar link")}
          placeholder={t("Buscar link")}
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
        />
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
        {podeCuidar && (
          <>
            <Button onClick={() => setAberto({ link: null })}>{t("Novo link")}</Button>
            <Button variant="outline" onClick={() => setEmLote(true)}>
              {t("Gerar links em lote")}
            </Button>
          </>
        )}
      </div>
      {trafego.isError && (
        <p role="alert">
          {t("As métricas estão indisponíveis. Atualize a página para tentar novamente.")}
        </p>
      )}
      {visiveis.length === 0 && (
        <p className="text-sm text-muted-foreground">
          {t(todos.length === 0 ? "Nenhum link criado ainda." : "Nenhum link com esse filtro.")}
        </p>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {visiveis.map((l) => {
          const m = metricas?.find((v) => v.chave === l.id);
          const url = origin ? `${origin}/r/${l.slug}` : `/r/${l.slug}`;
          const meu = podeCuidar && !alheios.includes(l.id);
          const fixo = l.destino_url !== null;
          const grupo = estado?.grupos.find((g) => g.id === l.grupo_id);
          const disponiveis = grupo?.numeros.filter((n) => n.disponivel).length ?? 0;
          const proximo = grupo?.numeros.find((n) => n.membro_id === grupo.proximo_membro_id);
          const valor = (v: number | null | undefined) => (metricas ? (v ?? 0) : "—");
          return (
            <article
              key={l.id}
              className={`space-y-3 rounded-lg border bg-surface p-4 ${l.enabled ? "" : "opacity-60"}`}
            >
              <div className="min-w-0">
                <h2 className="truncate font-semibold">{l.name}</h2>
                <div className="mt-1 flex flex-wrap gap-1">
                  <Badge variant="neutral">{l.setor ?? t("Sem setor")}</Badge>
                  {l.produto && <Badge variant="neutral">{l.produto}</Badge>}
                  <Badge variant={l.enabled ? "success" : "neutral"}>
                    {t(l.enabled ? "Ativo" : "Desativado")}
                  </Badge>
                </div>
              </div>
              <div className="flex items-center gap-1 rounded-md bg-muted/50 p-2">
                <code className="min-w-0 flex-1 truncate text-xs">{url}</code>
                <Button variant="ghost" size="sm" onClick={() => copiar(url)}>
                  {t("Copiar")}
                </Button>
                <Button variant="ghost" size="sm" asChild>
                  <a href={`/r/${l.slug}?teste=1`} target="_blank" rel="noreferrer">
                    {t("Testar")}
                  </a>
                </Button>
              </div>
              <dl className="grid grid-cols-3 gap-2 text-xs sm:grid-cols-5">
                {(
                  [
                    [t("Cliques"), valor(m?.cliques)],
                    // Endereço fixo não passa pelo WhatsApp do CRM: só o clique existe.
                    ...(fixo
                      ? []
                      : ([
                          [t("Conversas"), valor(m?.conversas)],
                          [t("Negócios"), valor(m?.leads)],
                          [t("Vendas"), valor(m?.vendas)],
                          [
                            t("Disponíveis"),
                            grupo ? `${disponiveis}/${grupo.numeros.length}` : "—",
                          ],
                        ] as const)),
                  ] as const
                ).map(([rotulo, v]) => (
                  <div key={rotulo} className="rounded-md bg-muted/50 p-2">
                    <dt className="text-muted-foreground">{rotulo}</dt>
                    <dd className="text-base font-semibold">{v}</dd>
                  </div>
                ))}
              </dl>
              {grupo && disponiveis === 0 && l.enabled && (
                <p role="alert" className="text-xs font-medium text-error-fg">
                  {t("Nenhum número disponível. Quem clica vê a página de contingência.")}
                </p>
              )}
              {fixo ? (
                <p className="text-xs break-words text-muted-foreground">
                  {t("Leva para")}: {l.destino_url}
                </p>
              ) : (
                <p className="text-xs text-muted-foreground">
                  {t("Grupo")}: {grupo?.nome ?? "—"}
                  {proximo && ` · ${t("próximo")}: ${nomeDoNumero(proximo, t)}`}
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" onClick={() => setComUtm(l)}>
                  {t("Copiar com UTM")}
                </Button>
                {meu && (
                  <Button variant="outline" size="sm" onClick={() => setAberto({ link: l })}>
                    {t("Editar")}
                  </Button>
                )}
              </div>
            </article>
          );
        })}
      </div>

      <p className="text-xs text-muted-foreground">
        {t(
          "Cliques contam acessos repetidos. Conversas são estimadas pelo horário, número e texto da mensagem; vendas são compras aprovadas desses contatos depois do clique.",
        )}
      </p>

      {comUtm && (
        <LinkComUtm
          link={comUtm}
          origin={origin}
          t={t}
          onCopiar={copiar}
          onFechar={() => setComUtm(null)}
        />
      )}
      {aberto && (
        <FormularioDoLink
          link={aberto.link}
          grupos={grupos}
          setores={setores}
          produtos={produtos}
          origin={origin}
          t={t}
          onFechar={() => setAberto(null)}
          onMudou={onMudou}
        />
      )}
      {emLote && (
        <DialogoDeLote
          grupos={grupos}
          setores={setores}
          produtos={produtos}
          origin={origin}
          onFechar={() => setEmLote(false)}
          onMudou={onMudou}
          t={t}
        />
      )}
    </div>
  );
}
