"use client";

// Monta o endereço do link com UTM para divulgar (fork NODZ). Não grava nada: o
// clique chega com a UTM e aparece em Origem dos cliques, na aba Análise de Tráfego.
import { useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { LinkComRodizio } from "@/lib/plataformas-de-anuncio/rastreio/rodizio";
import {
  enderecoComUtm,
  paraUtm,
  type UtmDoLink,
} from "@/lib/plataformas-de-anuncio/rastreio/endereco-com-utm";
import type { Tradutor } from "./_comum";

const CAMPOS: { nome: keyof UtmDoLink; rotulo: string; exemplo: string; sugestoes?: string[] }[] = [
  { nome: "utm_source", rotulo: "Origem: o setor", exemplo: "comercial" },
  {
    nome: "utm_medium",
    rotulo: "Meio: onde vai ser publicado",
    exemplo: "instagram",
    sugestoes: [
      "whatsapp",
      "instagram",
      "youtube",
      "facebook",
      "tiktok",
      "email",
      "telegram",
      "site",
    ],
  },
  { nome: "utm_campaign", rotulo: "Campanha (opcional)", exemplo: "black-friday" },
  { nome: "utm_content", rotulo: "Conteúdo: qual link ou peça", exemplo: "video-do-dia" },
];

export function LinkComUtm({
  link,
  origin,
  t,
  onCopiar,
  onFechar,
}: {
  link: LinkComRodizio;
  origin: string;
  t: Tradutor;
  onCopiar: (valor: string) => void;
  onFechar: () => void;
}) {
  // Nasce pronto no padrão dos endereços do nodz.top (setor na origem, whatsapp no
  // meio): dá para copiar sem preencher nada.
  const [utm, setUtm] = useState<UtmDoLink>({
    utm_source: paraUtm(link.setor ?? link.name),
    utm_medium: "whatsapp",
    utm_campaign: "",
    utm_content: link.slug,
  });
  const endereco = enderecoComUtm(`${origin}/r/${link.slug}`, utm);
  const pronto = paraUtm(utm.utm_source) !== "";

  return (
    <Dialog open onOpenChange={(aberto) => !aberto && onFechar()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("Copiar com UTM")}</DialogTitle>
          <DialogDescription>
            {link.name}.{" "}
            {t(
              "Já vem com o setor. Mude onde vai publicar, se quiser, e copie: a aba Análise de Tráfego separa cada origem.",
            )}
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            onCopiar(endereco);
          }}
        >
          {CAMPOS.map((c) => (
            <div key={c.nome}>
              <Label htmlFor={c.nome}>{t(c.rotulo)}</Label>
              <Input
                id={c.nome}
                maxLength={60}
                required={c.nome === "utm_source"}
                list={c.sugestoes ? `${c.nome}-sugestoes` : undefined}
                placeholder={c.exemplo}
                value={utm[c.nome]}
                onChange={(e) => setUtm({ ...utm, [c.nome]: e.target.value })}
              />
              {c.sugestoes && (
                <datalist id={`${c.nome}-sugestoes`}>
                  {c.sugestoes.map((v) => (
                    <option key={v} value={v} />
                  ))}
                </datalist>
              )}
            </div>
          ))}
          <p className="rounded-md bg-muted/50 p-3 font-mono text-xs break-all">{endereco}</p>
          <div className="flex gap-2">
            <Button type="submit" disabled={!pronto}>
              {t("Copiar link")}
            </Button>
            <Button type="button" variant="outline" onClick={onFechar}>
              {t("Fechar")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
