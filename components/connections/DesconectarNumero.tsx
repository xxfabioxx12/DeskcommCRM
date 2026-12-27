"use client";

/** Cópia NODZ: confirma antes de tirar o CRM do aparelho. O número continua na lista. */
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { channelLabel, type ChannelSession } from "@/hooks/channels/useChannelSessions";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";
import type { UsoDoNumero } from "@/lib/plataformas-de-anuncio/rastreio/uso-na-rotacao";
import { AvisoDosLinks } from "./NumeroNosLinks";

export function DesconectarNumero({
  canal,
  uso,
  onFechar,
  onDesconectado,
}: {
  canal: ChannelSession;
  uso: readonly UsoDoNumero[] | null | undefined;
  onFechar: () => void;
  onDesconectado: () => void;
}) {
  const t = useT();
  const [ocupado, setOcupado] = useState(false);

  async function desconectar() {
    setOcupado(true);
    try {
      await apiClient.post(`/api/v1/channel-sessions/${canal.id}/disconnect`, {});
      toast.success(t("Número desconectado. Para voltar, leia o QR de novo."));
      onDesconectado();
    } catch (err) {
      toast.error(
        t(
          err instanceof ApiError && err.message
            ? err.message
            : "Não foi possível desconectar o número.",
        ),
      );
      setOcupado(false);
    }
  }

  return (
    <AlertDialog open onOpenChange={(aberto) => !aberto && !ocupado && onFechar()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {t("Desconectar")} {channelLabel(canal, t)}?
          </AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="space-y-2">
              <p>
                {t(
                  "O CRM sai deste WhatsApp: ele deixa de receber e enviar mensagens por aqui. As conversas ficam guardadas e o número continua na lista.",
                )}
              </p>
              <AvisoDosLinks uso={uso} />
              <p>{t("Para voltar, será preciso ler o QR com o celular do número.")}</p>
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={ocupado}>{t("Cancelar")}</AlertDialogCancel>
          <Button variant="destructive" disabled={ocupado} onClick={() => void desconectar()}>
            {t("Desconectar")}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
