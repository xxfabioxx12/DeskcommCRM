"use client";
import { useT } from "@/hooks/i18n/useT";
import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { atualizarInboxSimples } from "@/app/actions/settings/atualizarInboxSimples";
import { irAoDesafioDeMfa } from "@/lib/auth/ir-ao-desafio-de-mfa";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
export function ConfigurarInboxSimples({ initial }: { initial: boolean }) {
  const t = useT();
  const [ligado, setLigado] = useState(initial);
  const [pending, startTransition] = useTransition();
  const router = useRouter();
  return (
    <Card className="space-y-3 p-4">
      <h2 className="text-sm font-medium">{t("Inbox simples")}</h2>
      <p className="text-sm text-muted-foreground">
        {t("Mostra uma lista só, separada por dia, com bolinha em quem espera resposta e dois seletores no lugar das abas. Vale para toda a equipe desta organização.")}
      </p>
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={ligado}
          disabled={pending}
          onChange={(e) => setLigado(e.target.checked)}
        />{" "}
        {t("Habilitar nesta organização")}
      </label>
      <Button
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            const r = await atualizarInboxSimples(ligado);
            if (!r.ok) {
              if (r.error === "mfa_required") return irAoDesafioDeMfa();
              toast.error(
                r.error === "conflict"
                  ? t("A organização foi alterada. Recarregue a página e tente novamente.")
                  : t("Não foi possível salvar o Inbox simples."),
              );
              return;
            }
            toast.success(t("Inbox simples salvo."));
            router.refresh();
          })
        }
      >
        {t("Salvar Inbox simples")}
      </Button>
      {initial && (
        <Link href="/app/inbox" className="ml-4 text-sm underline">
          {t("Abrir conversas")}
        </Link>
      )}
    </Card>
  );
}
