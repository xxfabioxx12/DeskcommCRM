"use client";

// Aba Links do painel (fork NODZ): consultar, copiar, testar, criar e editar.
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { zerarFilaDoRodizio } from "@/app/actions/settings/linksComRodizio";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { copyToClipboard } from "@/lib/clipboard";
import type { NumeroDoRodizio } from "@/lib/plataformas-de-anuncio/rastreio/numeros-do-rodizio";
import type {
  LinkComRodizio,
  MetricasRodizio,
} from "@/lib/plataformas-de-anuncio/rastreio/rodizio";
import type { NumeroDoPainel, Tradutor } from "./_comum";
import { FormularioDoLink } from "./_formulario";
import { LinkComUtm } from "./_utm";

export function AbaDeLinks({
  links,
  vazio,
  metricas,
  numeros,
  gestao,
  alheios,
  setores,
  produtos,
  origin,
  podeCuidar,
  t,
}: {
  links: LinkComRodizio[];
  /** Não existe link nenhum (diferente de o filtro esconder todos). */
  vazio: boolean;
  metricas: MetricasRodizio[] | null;
  numeros: NumeroDoPainel[];
  gestao: NumeroDoRodizio[];
  /** Links e números de outro setor: a pessoa vê, mas não muda. */
  alheios: string[];
  setores: string[];
  produtos: string[];
  origin: string;
  podeCuidar: boolean;
  t: Tradutor;
}) {
  const router = useRouter();
  const [aberto, setAberto] = useState<{ link: LinkComRodizio | null } | null>(null);
  const [comUtm, setComUtm] = useState<LinkComRodizio | null>(null);
  const [busca, setBusca] = useState("");
  const [pending, start] = useTransition();

  const cliquesDe = (l: LinkComRodizio) => metricas?.find((m) => m.link_id === l.id)?.cliques ?? 0;
  const termo = busca.trim().toLowerCase();
  // Ativo antes de desativado; dentro disso, o mais clicado do período em cima.
  const visiveis = links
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

  function zerar(l: LinkComRodizio) {
    if (!confirm(`${l.name}: ${t("voltar a fila para o 1º número? Os cliques não são apagados.")}`))
      return;
    start(async () => {
      const r = await zerarFilaDoRodizio(l.id);
      if (r.ok) toast.success(t("Fila zerada."));
      else toast.error(t(r.error));
      router.refresh();
    });
  }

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
        {podeCuidar && <Button onClick={() => setAberto({ link: null })}>{t("Novo link")}</Button>}
      </div>
      {metricas === null && !vazio && (
        <p role="alert">
          {t("As métricas estão indisponíveis. Atualize a página para tentar novamente.")}
        </p>
      )}
      {visiveis.length === 0 && (
        <p className="text-sm text-muted-foreground">
          {t(vazio ? "Nenhum link criado ainda." : "Nenhum link com esse filtro.")}
        </p>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {visiveis.map((l) => {
          const m = metricas?.find((v) => v.link_id === l.id);
          const url = origin ? `${origin}/r/${l.slug}` : `/r/${l.slug}`;
          const meu = podeCuidar && !alheios.includes(l.id);
          const fixo = l.destino_url !== null;
          const fila = [...l.numeros, ...l.avulsos].map((chave) =>
            gestao.find((g) => g.chave === chave),
          );
          const conectados = fila.filter((n) => n?.status === "WORKING").length;
          const semNumero = !fixo && conectados === 0 && l.avulsos.length === 0;
          const todosPausados = !fixo && fila.length > 0 && fila.every((n) => n?.pausado);
          const valor = (v: number | undefined) => (metricas ? (v ?? 0) : "—");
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
                          [t("Negócios"), valor(m?.negocios)],
                          [t("Vendas"), valor(m?.vendas)],
                          [t("Conectados"), `${conectados}/${fila.length}`],
                        ] as const)),
                  ] as const
                ).map(([rotulo, v]) => (
                  <div key={rotulo} className="rounded-md bg-muted/50 p-2">
                    <dt className="text-muted-foreground">{rotulo}</dt>
                    <dd className="text-base font-semibold">{v}</dd>
                  </div>
                ))}
              </dl>
              {semNumero && l.enabled && (
                <p role="alert" className="text-xs font-medium text-error-fg">
                  {t(
                    "Nenhum número deste link está conectado ao CRM. O link continua abrindo o WhatsApp, mas a conversa não chega aqui.",
                  )}
                </p>
              )}
              {todosPausados && l.enabled && (
                <p role="alert" className="text-xs font-medium text-error-fg">
                  {t(
                    "Todos os números deste link estão pausados. Para não perder clientes, ele continua usando todos.",
                  )}
                </p>
              )}
              {fixo ? (
                <p className="text-xs break-words text-muted-foreground">
                  {t("Leva para")}: {l.destino_url}
                </p>
              ) : (
                <ol className="flex flex-wrap gap-1" aria-label={t("Números do rodízio, na ordem")}>
                  {fila.map((n, i) => (
                    <li key={n?.chave ?? i}>
                      <Badge
                        variant={
                          !n || n.pausado
                            ? "warning"
                            : n.doCrm && n.status !== "WORKING"
                              ? "error"
                              : "neutral"
                        }
                      >
                        {i + 1}º{" "}
                        {n
                          ? (n.nome ??
                            (n.telefone ? `…${n.telefone.slice(-4)}` : t("Sem telefone")))
                          : t("Número removido")}
                        {n?.pausado
                          ? ` · ${t("pausado")}`
                          : n && !n.doCrm
                            ? ` · ${t("fora do CRM")}`
                            : n && n.status !== "WORKING"
                              ? ` · ${t("fora do ar")}`
                              : ""}
                      </Badge>
                    </li>
                  ))}
                </ol>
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
                {meu && !fixo && (
                  <Button variant="ghost" size="sm" disabled={pending} onClick={() => zerar(l)}>
                    {t("Zerar fila")}
                  </Button>
                )}
              </div>
            </article>
          );
        })}
      </div>

      <p className="text-xs text-muted-foreground">
        {t(
          "Cliques contam acessos repetidos. Conversas são contatos novos que o CRM ligou ao clique; vendas são compras aprovadas desses contatos depois do clique.",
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
          numeros={numeros.filter((n) => !alheios.includes(n.id))}
          setores={setores}
          produtos={produtos}
          origin={origin}
          t={t}
          onFechar={() => setAberto(null)}
        />
      )}
    </div>
  );
}
