"use client";

import { useLinkStatus } from "next/link";

import { useT } from "@/hooks/i18n/useT";

/**
 * Marca o item de menu clicado enquanto o servidor não responde a tela.
 *
 * Os links do menu não prefetcham sozinhos (#3170), então o `loading.tsx` não
 * está no navegador na hora do clique e a tela antiga fica parada. Vai DENTRO
 * do `<Link>` (é assim que o `useLinkStatus` sabe qual foi clicado), e o link
 * precisa ser `relative`: o sinal é sobreposto, sem mexer no layout.
 */
export function SinalDoClique() {
  const { pending } = useLinkStatus();
  const t = useT();
  if (!pending) return null;
  return (
    <span
      role="progressbar"
      aria-label={t("Carregando…")}
      className="pointer-events-none absolute inset-0 rounded-md bg-accent/40 ring-1 ring-inset ring-primary/60"
    >
      <span className="absolute right-1 top-1 size-3 animate-spin rounded-full border-2 border-primary border-t-transparent motion-reduce:animate-none" />
    </span>
  );
}
