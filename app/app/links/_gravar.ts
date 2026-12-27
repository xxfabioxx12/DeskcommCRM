"use client";

import { useTransition } from "react";
import { toast } from "sonner";

import type { Tradutor } from "./_comum";

/** Grava, avisa e relê. O erro da ação já vem em português e passa pelo dicionário. */
export function useGravar(t: Tradutor, onMudou: () => void) {
  const [gravando, start] = useTransition();
  function gravar<R extends { ok: true } | { ok: false; error: string }>(
    acao: () => Promise<R>,
    sucesso: string,
    depois?: (r: Extract<R, { ok: true }>) => void,
  ) {
    start(async () => {
      try {
        const r = await acao();
        if (!r.ok) {
          toast.error(t(r.error));
          return;
        }
        toast.success(sucesso);
        depois?.(r as Extract<R, { ok: true }>);
        onMudou();
      } catch {
        toast.error(t("Não foi possível salvar. Atualize a página e tente novamente."));
      }
    });
  }
  return { gravando, gravar };
}
