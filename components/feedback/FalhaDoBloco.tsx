"use client";

import { Button } from "@/components/ui/button";
import { useT } from "@/hooks/i18n/useT";
import { cn } from "@/lib/utils";

/**
 * "Não consegui ler este bloco" com saída: o mesmo quadro do aviso de dado
 * desatualizado do painel do contato (#4508). `desatualizado` = o que está na
 * tela é da leitura anterior e continua lá. `mensagem` já vem traduzida.
 */
export function FalhaDoBloco({
  mensagem,
  onTentar,
  desatualizado = false,
  testid = "falha-do-bloco",
  className,
}: {
  mensagem: string;
  onTentar: () => void;
  desatualizado?: boolean;
  testid?: string;
  className?: string;
}) {
  const t = useT();
  return (
    <div
      data-testid={testid}
      role="status"
      className={cn("flex shrink-0 flex-col gap-1 rounded-md border border-warning-border bg-warning-bg/40 p-2 text-xs", className)}
    >
      <p className="text-foreground">
        {mensagem}
        {desatualizado ? ` ${t("Os dados abaixo são da leitura anterior.")}` : ""}
      </p>
      <Button type="button" size="sm" variant="outline" className="mt-1 self-start" onClick={onTentar}>
        {t("Tentar novamente")}
      </Button>
    </div>
  );
}
