"use client";
import { useState, type ReactNode, type Ref } from "react";

import { useT } from "@/hooks/i18n/useT";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { SITUACOES_SIMPLES, type SituacaoSimples } from "@/lib/inbox/inbox-simples";
import { Funnel, MagnifyingGlass, X } from "@/lib/ui/icons";
import { cn } from "@/lib/utils";
import type { InboxFiltersValue, InboxTab } from "./InboxFilters";

const ROTULO_DA_SITUACAO: Record<SituacaoSimples, string> = {
  ambos: "Ambos",
  nao_respondidos: "Não respondidos",
  atrasados: "Atrasados",
  respondidos: "Respondidos",
  fechados: "Fechados",
};

/** Guardadas em "Filtros": saem do seletor de cima enquanto não estão abertas. */
const ROTULO_DA_GUARDADA: Partial<Record<InboxTab, string>> = {
  archived: "Arquivadas",
  pessoal: "Pessoal",
};

interface Props {
  value: InboxFiltersValue;
  onChange: (next: InboxFiltersValue) => void;
  permitidas: InboxTab[];
  busca: string;
  onBusca: (texto: string) => void;
  onLimparBusca: () => void;
  campoRef: Ref<HTMLInputElement>;
  filtrosAtivos: number;
  /** Número, etiqueta, atendente e fila: os mesmos controles do Inbox oficial. */
  seletores: ReactNode;
  acaoDaBusca?: ReactNode;
}

/** O topo do Inbox simples: dois seletores, a busca e um botão com o resto. */
export function FiltrosSimples({
  value,
  onChange,
  permitidas,
  busca,
  onBusca,
  onLimparBusca,
  campoRef,
  filtrosAtivos,
  seletores,
  acaoDaBusca,
}: Props) {
  const t = useT();
  const [aberto, setAberto] = useState(false);
  const guardada = ROTULO_DA_GUARDADA[value.tab];
  const irPara = (tab: InboxTab) =>
    onChange({ ...value, tab, ...(tab === "mine" ? { assigned_to: undefined } : {}) });
  const ligados = filtrosAtivos + (guardada ? 1 : 0);

  const botao = (rotulo: string, ligado: boolean, aoClicar: () => void) => (
    <button
      type="button"
      aria-pressed={ligado}
      onClick={aoClicar}
      className={cn(
        "h-9 rounded-full border px-3 text-xs font-medium transition-colors",
        "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring",
        ligado
          ? "border-accent bg-accent text-accent-foreground"
          : "border-border text-text-muted hover:bg-surface-elevated",
      )}
    >
      {rotulo}
    </button>
  );

  return (
    <div className="space-y-2 border-b border-border bg-background px-3 py-3">
      <div className="flex gap-2">
        <Select value={value.tab} onValueChange={(v) => irPara(v as InboxTab)}>
          <SelectTrigger
            aria-label={t("De quem")}
            className="h-10 min-w-0 flex-1 rounded-full font-semibold"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("Todos")}</SelectItem>
            <SelectItem value="mine">{t("Meus chats")}</SelectItem>
            <SelectItem value="unassigned">{t("Não atribuídos")}</SelectItem>
            <SelectItem value="ai">{t("IA atendendo")}</SelectItem>
            {guardada && <SelectItem value={value.tab}>{t(ROTULO_DA_GUARDADA[value.tab]!)}</SelectItem>}
          </SelectContent>
        </Select>
        {!guardada && (
          <Select
            value={value.situacao ?? "ambos"}
            onValueChange={(v) => onChange({ ...value, situacao: v as SituacaoSimples })}
          >
            <SelectTrigger
              aria-label={t("Situação")}
              className="h-10 min-w-0 flex-1 rounded-full font-semibold"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SITUACOES_SIMPLES.map((s) => (
                <SelectItem key={s} value={s}>
                  {t(ROTULO_DA_SITUACAO[s])}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>

      <div className="flex items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <MagnifyingGlass
            size={15}
            aria-hidden
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-subtle"
          />
          <Input
            ref={campoRef}
            value={busca}
            onChange={(e) => onBusca(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && busca !== "") {
                e.stopPropagation();
                onLimparBusca();
              }
            }}
            placeholder={t("Buscar conversa")}
            aria-label={t("Buscar conversas")}
            className={cn("h-10 rounded-full pl-9", busca !== "" && "pr-10")}
          />
          {busca !== "" && (
            <button
              type="button"
              onClick={onLimparBusca}
              aria-label={t("Limpar busca")}
              className="absolute right-1 top-1/2 flex size-8 -translate-y-1/2 items-center justify-center rounded-full text-text-subtle hover:text-text focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X size={14} aria-hidden />
            </button>
          )}
        </div>
        {acaoDaBusca}
        <button
          type="button"
          data-testid="abrir-filtros"
          aria-expanded={aberto}
          aria-label={ligados > 0 ? `${t("Filtros")} (${ligados})` : t("Filtros")}
          title={t("Filtros")}
          onClick={() => setAberto((v) => !v)}
          className={cn(
            "flex h-10 min-w-10 shrink-0 items-center justify-center gap-1 rounded-full border px-2 text-xs font-semibold",
            "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring",
            ligados > 0
              ? "border-accent bg-accent text-accent-foreground"
              : "border-border text-text-muted hover:bg-surface-elevated",
          )}
        >
          <Funnel size={16} aria-hidden />
          {ligados > 0 && <span className="tabular-nums">{ligados}</span>}
        </button>
      </div>

      {aberto && (
        <div
          data-testid="filtros-guardados"
          className="space-y-2 pt-1 [&>div]:flex-wrap [&_[role=combobox]]:w-full [&_[role=combobox]]:flex-none"
        >
          {seletores}
          <div className="flex gap-2">
            {botao(t("Não lidos"), value.onlyUnread, () =>
              onChange({ ...value, onlyUnread: !value.onlyUnread }),
            )}
            {botao(t("Grupos"), value.onlyGroups ?? false, () =>
              onChange({ ...value, onlyGroups: !value.onlyGroups }),
            )}
            {(["archived", "pessoal"] as const)
              .filter((tab) => permitidas.includes(tab))
              .map((tab) => (
                <span key={tab} className="contents">
                  {botao(t(ROTULO_DA_GUARDADA[tab]!), value.tab === tab, () =>
                    irPara(value.tab === tab ? "all" : tab),
                  )}
                </span>
              ))}
          </div>
        </div>
      )}
    </div>
  );
}
