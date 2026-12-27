"use client";

// Criar e editar link no painel de Links (fork NODZ).
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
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
import { Textarea } from "@/components/ui/textarea";
import { useTelefoneExemplo } from "@/hooks/contacts/useTelefoneExemplo";
import { mensagemDoRodizio } from "@/lib/plataformas-de-anuncio/rastreio/contrato";
import type { LinkComRodizio, RodizioInput } from "@/lib/plataformas-de-anuncio/rastreio/rodizio";
import { lerAvulsos } from "@/lib/plataformas-de-anuncio/rastreio/telefone-avulso";
import { nomeDoNumero, SELETOR, setorDoNumero, type NumeroDoPainel } from "./_comum";

const VAZIO: RodizioInput = {
  name: "",
  slug: "",
  setor: "Comercial",
  produto: null,
  destino_url: null,
  numeros: [],
  avulsos: [],
  pular_caidos: true,
  lote: 1,
  message_template: "Olá! Gostaria de saber mais.",
  use_case: "site",
  enabled: true,
};

const paraSlug = (v: string, aparar = true) => {
  const s = v
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+/, "")
    .slice(0, 60);
  // No campo o hífen do fim fica (senão não dá para digitar "black-friday"); o salvar apara.
  return aparar ? s.replace(/-+$/, "") : s;
};

function doLink(l: LinkComRodizio, numeros: string[]): RodizioInput {
  return {
    id: l.id,
    name: l.name,
    slug: l.slug,
    setor: l.setor,
    produto: l.produto,
    destino_url: l.destino_url,
    numeros,
    avulsos: l.avulsos,
    pular_caidos: l.pular_caidos,
    lote: l.lote,
    message_template: l.message_template.replace(/\s*\[ref:\{token\}\]/, ""),
    use_case: l.use_case,
    enabled: l.enabled,
  };
}

export function FormularioDoLink({
  link,
  numeros,
  setores,
  produtos,
  origin,
  t,
  onFechar,
}: {
  /** `null` = link novo. */
  link: LinkComRodizio | null;
  numeros: NumeroDoPainel[];
  setores: string[];
  produtos: string[];
  origin: string;
  t: (v: string) => string;
  onFechar: () => void;
}) {
  const router = useRouter();
  const telefoneExemplo = useTelefoneExemplo();
  // Número arquivado some da tela e travaria o salvar: sai da fila na edição, com aviso.
  const [vivos] = useState(() =>
    (link?.numeros ?? []).filter((id) => numeros.some((n) => n.id === id)),
  );
  const arquivados = (link?.numeros.length ?? 0) - vivos.length;
  const [form, setForm] = useState<RodizioInput>(() => (link ? doLink(link, vivos) : VAZIO));
  const [avulsosTexto, setAvulsosTexto] = useState(
    () => link?.avulsos.map((a) => `+${a}`).join("\n") ?? "",
  );
  const [slugTocado, setSlugTocado] = useState(link !== null);
  const [pending, start] = useTransition();
  const avulsosLidos = lerAvulsos(avulsosTexto);

  function alternarNumero(id: string) {
    setForm({
      ...form,
      numeros: form.numeros.includes(id)
        ? form.numeros.filter((n) => n !== id)
        : [...form.numeros, id],
    });
  }

  function marcarSetor(setor: string) {
    const ids = numeros.filter((n) => setorDoNumero(n) === setor).map((n) => n.id);
    setForm({ ...form, numeros: [...new Set([...form.numeros, ...ids])] });
  }

  function mover(id: string, passo: -1 | 1) {
    const lista = [...form.numeros];
    const i = lista.indexOf(id);
    const j = i + passo;
    if (i < 0 || j < 0 || j >= lista.length) return;
    [lista[i], lista[j]] = [lista[j]!, lista[i]!];
    setForm({ ...form, numeros: lista });
  }

  function salvar() {
    if (avulsosLidos.invalidos.length > 0) {
      toast.error(`${t("Confira estes números, com DDD")}: ${avulsosLidos.invalidos.join(", ")}`);
      return;
    }
    start(async () => {
      try {
        const r = await salvarLinkComRodizio({
          ...form,
          slug: paraSlug(form.slug),
          avulsos: avulsosLidos.numeros,
          destino_url: form.destino_url?.trim() ?? null,
        });
        if (!r.ok) {
          toast.error(t(r.error));
          return;
        }
        toast.success(t("Link salvo."));
        onFechar();
        router.refresh();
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
            {t("Depois de criado, o endereço do link não muda. Os números e o destino, sim.")}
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
              {t("Soma os cliques por produto na aba Cliques.")}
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
              <fieldset className="space-y-2">
                <legend className="text-sm font-medium">
                  {t("Números do rodízio, na ordem")} ({form.numeros.length})
                </legend>
                {arquivados > 0 && (
                  <p role="alert" className="text-xs font-medium text-error-fg">
                    {arquivados}{" "}
                    {t(
                      "número(s) deste link não existem mais no CRM e vão sair da fila ao salvar.",
                    )}
                  </p>
                )}
                <div className="flex flex-wrap gap-2">
                  {[...new Set(numeros.map((n) => setorDoNumero(n)).filter((s) => s !== null))].map(
                    (s) => (
                      <Button
                        key={s}
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => marcarSetor(s)}
                      >
                        {t("Marcar todos")}: {s}
                      </Button>
                    ),
                  )}
                </div>
                {numeros.length === 0 && (
                  <p className="text-sm text-muted-foreground">
                    {t("Nenhum número conectado nesta organização.")}
                  </p>
                )}
                {[
                  ...form.numeros.map((id) => numeros.find((n) => n.id === id)).filter(Boolean),
                  ...numeros.filter((n) => !form.numeros.includes(n.id)),
                ].map((n) => {
                  const numero = n as NumeroDoPainel;
                  const pos = form.numeros.indexOf(numero.id);
                  return (
                    <div key={numero.id} className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        id={`numero-${numero.id}`}
                        checked={pos >= 0}
                        onChange={() => alternarNumero(numero.id)}
                      />
                      <label htmlFor={`numero-${numero.id}`} className="flex-1">
                        {pos >= 0 ? `${pos + 1}º · ` : ""}
                        {nomeDoNumero(numero)}
                        {numero.status !== "WORKING" ? ` (${t("fora do ar")})` : ""}
                      </label>
                      {pos >= 0 && (
                        <>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            aria-label={t("Subir")}
                            onClick={() => mover(numero.id, -1)}
                          >
                            ↑
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            aria-label={t("Descer")}
                            onClick={() => mover(numero.id, 1)}
                          >
                            ↓
                          </Button>
                        </>
                      )}
                    </div>
                  );
                })}
              </fieldset>
              <div>
                <Label htmlFor="rodizio-avulsos">
                  {t("Números que não estão no CRM (opcional)")}
                </Label>
                <Textarea
                  id="rodizio-avulsos"
                  rows={3}
                  placeholder={telefoneExemplo}
                  value={avulsosTexto}
                  onChange={(e) => setAvulsosTexto(e.target.value)}
                />
                <p className="mt-1 text-xs text-muted-foreground">
                  {t(
                    "Um por linha, com DDD. De outro país, comece com +. Entram na fila depois dos marcados acima, e a conversa deles não aparece no CRM.",
                  )}
                </p>
                {avulsosLidos.numeros.length > 0 && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    {t("Vai abrir o WhatsApp de")}:{" "}
                    {avulsosLidos.numeros.map((n) => `+${n}`).join(", ")}
                  </p>
                )}
                {avulsosLidos.invalidos.length > 0 && (
                  <p role="alert" className="mt-1 text-xs font-medium text-error-fg">
                    {t("Confira estes números, com DDD")}: {avulsosLidos.invalidos.join(", ")}
                  </p>
                )}
              </div>
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={form.pular_caidos}
                  onChange={(e) => setForm({ ...form, pular_caidos: e.target.checked })}
                />
                <span>
                  {t("Pular número desconectado do CRM")}
                  <span className="block text-xs text-muted-foreground">
                    {t(
                      "Desmarque se o número continua atendendo pelo celular mesmo sem conexão com o CRM.",
                    )}
                  </span>
                </span>
              </label>
              <div>
                <Label htmlFor="rodizio-lote">{t("Tamanho do lote")}</Label>
                <Input
                  id="rodizio-lote"
                  type="number"
                  min={1}
                  max={1000}
                  required
                  value={form.lote}
                  onChange={(e) => setForm({ ...form, lote: Number(e.target.value) || 1 })}
                />
                <p className="mt-1 text-xs text-muted-foreground">
                  {t("Quantos cliques cada número recebe antes de passar para o próximo.")}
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
