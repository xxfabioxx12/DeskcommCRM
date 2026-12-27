"use client";

// Criar e editar link no painel de Links (fork NODZ).
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { salvarLinkComRodizio } from "@/app/actions/settings/linksComRodizio";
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
import { mensagemDoRodizio } from "@/lib/plataformas-de-anuncio/rastreio/contrato";
import { paraSlug } from "@/lib/plataformas-de-anuncio/rastreio/endereco-com-utm";
import type { LinkComRodizio, RodizioInput } from "@/lib/plataformas-de-anuncio/rastreio/rodizio";
import { SELETOR } from "./_comum";

const VAZIO: RodizioInput = {
  name: "",
  slug: "",
  setor: "Comercial",
  produto: null,
  destino_url: null,
  grupo_id: null,
  message_template: "Olá! Gostaria de saber mais.",
  use_case: "site",
  enabled: true,
};

function doLink(l: LinkComRodizio): RodizioInput {
  return {
    id: l.id,
    name: l.name,
    slug: l.slug,
    setor: l.setor,
    produto: l.produto,
    destino_url: l.destino_url,
    grupo_id: l.grupo_id,
    message_template: l.message_template.replace(/\s*\[ref:\{token\}\]/, ""),
    use_case: l.use_case,
    enabled: l.enabled,
  };
}

export function FormularioDoLink({
  link,
  grupos,
  setores,
  produtos,
  origin,
  t,
  onFechar,
  onMudou,
}: {
  /** `null` = link novo. */
  link: LinkComRodizio | null;
  /** Os grupos em que a pessoa pode pôr link. */
  grupos: { id: string; nome: string }[];
  setores: string[];
  produtos: string[];
  origin: string;
  t: (v: string) => string;
  onFechar: () => void;
  onMudou: () => void;
}) {
  const [form, setForm] = useState<RodizioInput>(() => ({
    ...(link ? doLink(link) : VAZIO),
    grupo_id: link?.grupo_id ?? grupos[0]?.id ?? null,
  }));
  const [slugTocado, setSlugTocado] = useState(link !== null);
  const [pending, start] = useTransition();

  function salvar() {
    start(async () => {
      try {
        const r = await salvarLinkComRodizio({
          ...form,
          slug: paraSlug(form.slug),
          destino_url: form.destino_url?.trim() ?? null,
        });
        if (!r.ok) {
          toast.error(t(r.error));
          return;
        }
        toast.success(t("Link salvo."));
        onFechar();
        onMudou();
      } catch {
        toast.error(t("Não foi possível salvar este link. Tente novamente."));
      }
    });
  }

  return (
    <Dialog open onOpenChange={(aberto) => !aberto && onFechar()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t(form.id ? "Editar link" : "Novo link")}</DialogTitle>
          <DialogDescription>
            {t("Depois de criado, o endereço do link não muda. O grupo e o destino, sim.")}
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            salvar();
          }}
        >
          <div>
            <Label htmlFor="rodizio-nome">{t("Nome")}</Label>
            <Input
              id="rodizio-nome"
              required
              maxLength={100}
              placeholder={t("Ex.: Botão WhatsApp Super Presell")}
              value={form.name}
              onChange={(e) =>
                setForm({
                  ...form,
                  name: e.target.value,
                  slug: slugTocado ? form.slug : paraSlug(e.target.value),
                })
              }
            />
          </div>
          <div>
            <Label htmlFor="rodizio-slug">{t("Endereço")}</Label>
            <Input
              id="rodizio-slug"
              required
              readOnly={Boolean(form.id)}
              className={form.id ? "bg-muted text-muted-foreground" : undefined}
              pattern="[a-z0-9][a-z0-9\-]{1,59}"
              value={form.slug}
              onChange={(e) => {
                setSlugTocado(true);
                setForm({ ...form, slug: paraSlug(e.target.value, false) });
              }}
            />
            <p className="mt-1 text-xs break-all text-muted-foreground">
              {origin}/r/{form.slug || "…"}
            </p>
          </div>
          <div>
            <Label htmlFor="rodizio-setor">{t("Setor")}</Label>
            <Input
              id="rodizio-setor"
              list="rodizio-setores"
              maxLength={40}
              value={form.setor ?? ""}
              onChange={(e) => setForm({ ...form, setor: e.target.value || null })}
            />
          </div>
          <datalist id="rodizio-setores">
            {setores.map((v) => (
              <option key={v} value={v} />
            ))}
          </datalist>
          <div>
            <Label htmlFor="rodizio-produto">{t("Produto (opcional)")}</Label>
            <Input
              id="rodizio-produto"
              maxLength={60}
              list="rodizio-produtos"
              placeholder={t("Ex.: Super Presell")}
              value={form.produto ?? ""}
              onChange={(e) => setForm({ ...form, produto: e.target.value || null })}
            />
            <datalist id="rodizio-produtos">
              {produtos.map((v) => (
                <option key={v} value={v} />
              ))}
            </datalist>
            <p className="mt-1 text-xs text-muted-foreground">
              {t("Separa os cliques por produto na Análise de Tráfego.")}
            </p>
          </div>
          <div>
            <Label htmlFor="rodizio-tipo">{t("Para onde o link leva")}</Label>
            <select
              id="rodizio-tipo"
              className={`${SELETOR} w-full`}
              value={form.destino_url === null ? "rodizio" : "fixo"}
              onChange={(e) =>
                setForm({ ...form, destino_url: e.target.value === "fixo" ? "" : null })
              }
            >
              <option value="rodizio">{t("WhatsApp, revezando entre os números")}</option>
              <option value="fixo">{t("Um endereço fixo (canal, página de compra)")}</option>
            </select>
          </div>
          {form.destino_url !== null && (
            <div>
              <Label htmlFor="rodizio-destino">{t("Endereço de destino")}</Label>
              <Input
                id="rodizio-destino"
                type="url"
                required
                maxLength={2000}
                pattern="https://.+"
                placeholder="https://"
                value={form.destino_url}
                onChange={(e) => setForm({ ...form, destino_url: e.target.value })}
              />
            </div>
          )}
          {form.destino_url === null && (
            <>
              <div>
                <Label htmlFor="rodizio-grupo">{t("Grupo de números")}</Label>
                <select
                  id="rodizio-grupo"
                  required
                  className={`${SELETOR} w-full`}
                  value={form.grupo_id ?? ""}
                  onChange={(e) => setForm({ ...form, grupo_id: e.target.value || null })}
                >
                  {grupos.length === 0 && (
                    <option value="">{t("Crie um grupo na aba Rotatividade")}</option>
                  )}
                  {grupos.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.nome}
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-xs text-muted-foreground">
                  {t("Os números, a ordem e a contingência são os do grupo.")}
                </p>
              </div>
              <div>
                <Label htmlFor="rodizio-mensagem">{t("Mensagem inicial")}</Label>
                <Input
                  id="rodizio-mensagem"
                  required
                  maxLength={900}
                  value={form.message_template}
                  onChange={(e) => setForm({ ...form, message_template: e.target.value })}
                />
                <p className="mt-1 text-xs break-words text-muted-foreground">
                  {t("Prévia")}: {mensagemDoRodizio(form.message_template)}
                </p>
              </div>
            </>
          )}
          <div>
            <Label htmlFor="rodizio-uso">{t("Onde será usado")}</Label>
            <select
              id="rodizio-uso"
              className={`${SELETOR} w-full`}
              value={form.use_case}
              onChange={(e) =>
                setForm({ ...form, use_case: e.target.value as RodizioInput["use_case"] })
              }
            >
              <option value="site">{t("Site")}</option>
              <option value="anuncio">{t("Anúncio")}</option>
              <option value="organico">{t("Orgânico")}</option>
            </select>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={form.enabled}
              onChange={(e) => setForm({ ...form, enabled: e.target.checked })}
            />
            {t("Link ativo")}
          </label>
          <div className="flex gap-2">
            <Button type="submit" disabled={pending}>
              {t(pending ? "Salvando…" : "Salvar link")}
            </Button>
            <Button type="button" variant="outline" onClick={() => onFechar()}>
              {t("Cancelar")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
