"use client";

/**
 * Cópia NODZ: no cartão do número, de quais grupos de links ele participa, e a pausa
 * só nos links. É a "desativação temporária" segura: ele para de receber clique novo
 * e as conversas dele seguem na caixa de entrada (a pausa do canal inteiro as esconde).
 */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useTransition } from "react";
import { toast } from "sonner";

import { pausarNumeroDoRodizio } from "@/app/actions/settings/numerosDoRodizio";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import type { EstadoDaRotacao } from "@/lib/plataformas-de-anuncio/rastreio/rotacao";
import {
  usoDoNumero,
  type UsoDoNumero,
} from "@/lib/plataformas-de-anuncio/rastreio/uso-na-rotacao";

/** Mesma chave do painel de Links: as duas telas dividem a leitura. */
export function useRotacaoDosNumeros() {
  return useQuery({
    queryKey: ["links", "rotacao"],
    queryFn: async () =>
      (await apiClient.get<{ data: EstadoDaRotacao }>("/api/v1/links/rotacao")).data,
    refetchInterval: 15_000,
    retry: false,
  });
}

export function NumeroNosLinks({
  numeroId,
  estado,
}: {
  numeroId: string;
  estado: EstadoDaRotacao | undefined;
}) {
  const t = useT();
  const qc = useQueryClient();
  const [gravando, start] = useTransition();
  if (!estado?.grupos?.length) return null;
  const uso = usoDoNumero(estado, numeroId);
  if (uso.length === 0)
    return (
      <p className="text-xs text-muted-foreground">{t("Não recebe cliques de nenhum link.")}</p>
    );
  const eu = estado.grupos.flatMap((g) => g.numeros).find((n) => n.numero_id === numeroId);
  const pausado = eu?.pausado ?? false;
  const telefone = eu?.telefone ?? null;

  function alternar() {
    if (!telefone) return;
    start(async () => {
      const r = await pausarNumeroDoRodizio(telefone, !pausado).catch(() => null);
      if (!r?.ok) {
        toast.error(t(r?.error ?? "Não foi possível salvar. Atualize a página e tente novamente."));
        return;
      }
      toast.success(t(pausado ? "Número reativado nos links." : "Número pausado nos links."));
      void qc.invalidateQueries({ queryKey: ["links"] });
    });
  }

  return (
    <div className="space-y-2 rounded-md border p-3 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{t("Nos links")}</span>
        {pausado && <Badge variant="warning">{t("Pausado nos links")}</Badge>}
      </div>
      <ListaDeUso uso={uso} />
      <div className="flex flex-wrap gap-2">
        {telefone && (
          <Button variant="outline" size="sm" disabled={gravando} onClick={alternar}>
            {t(pausado ? "Voltar a receber cliques" : "Pausar só nos links")}
          </Button>
        )}
        <Button variant="ghost" size="sm" asChild>
          <Link href="/app/links?aba=rotatividade">{t("Abrir Rotatividade")}</Link>
        </Button>
      </div>
    </div>
  );
}

/** Um grupo por linha, com os links que dependem dele. */
export function ListaDeUso({ uso }: { uso: readonly UsoDoNumero[] }) {
  const t = useT();
  return (
    <ul className="space-y-1">
      {uso.map((u) => (
        <li key={u.grupo_id}>
          <details>
            <summary className="cursor-pointer">
              {t("Grupo")} {u.grupo}: {u.links.length} {t(u.links.length === 1 ? "link" : "links")},{" "}
              {u.outros_disponiveis}{" "}
              {t(
                u.outros_disponiveis === 1
                  ? "outro número disponível"
                  : "outros números disponíveis",
              )}
            </summary>
            <ul className="mt-1 list-disc pl-5 text-muted-foreground">
              {u.links.map((l) => (
                <li key={l.slug} className="break-all">
                  {l.nome} (/r/{l.slug})
                </li>
              ))}
            </ul>
          </details>
        </li>
      ))}
    </ul>
  );
}

/** O aviso dos diálogos de desconectar e remover. `null` = a leitura falhou. */
export function AvisoDosLinks({ uso }: { uso: readonly UsoDoNumero[] | null | undefined }) {
  const t = useT();
  if (uso === undefined) return null;
  if (uso === null) return <p>{t("Não foi possível conferir quais links usam este número.")}</p>;
  if (uso.length === 0) return <p>{t("Nenhum link usa este número.")}</p>;
  const criticos = uso.filter((u) => u.links.length > 0 && u.outros_disponiveis === 0);
  return (
    <div className="space-y-2">
      <p>{t("Ele sai da distribuição destes links:")}</p>
      <ListaDeUso uso={uso} />
      {criticos.length > 0 && (
        <p role="alert" className="rounded-md bg-error-bg p-3 text-error-fg">
          {t("Atenção: é o último número disponível do grupo")}{" "}
          <strong>{criticos.map((u) => u.grupo).join(", ")}</strong>.{" "}
          {t("Quem clicar vai ver a página de contingência até outro número entrar.")}
        </p>
      )}
    </div>
  );
}
