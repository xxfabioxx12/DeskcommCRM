"use client";

// Painel de Links com rodízio (fork NODZ, migration 9019).
import { useState, useSyncExternalStore, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { salvarLinkComRodizio, zerarFilaDoRodizio } from "@/app/actions/settings/linksComRodizio";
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
import { copyToClipboard } from "@/lib/clipboard";
import { traduzir } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";
import { mensagemComRef } from "@/lib/plataformas-de-anuncio/rastreio/contrato";
import { lerAvulsos } from "@/lib/plataformas-de-anuncio/rastreio/telefone-avulso";
import type {
  LinkComRodizio,
  MetricasRodizio,
  Periodo,
  RodizioInput,
} from "@/lib/plataformas-de-anuncio/rastreio/rodizio";

export interface NumeroDoPainel {
  id: string;
  display_name: string | null;
  phone_number: string | null;
  status: string;
}

const SELETOR = "h-10 rounded-md border bg-background px-3 text-sm";

const VAZIO: RodizioInput = {
  name: "",
  slug: "",
  setor: "Comercial",
  destino_url: null,
  numeros: [],
  avulsos: [],
  pular_caidos: true,
  lote: 1,
  message_template: "Olá! Gostaria de saber mais.",
  use_case: "site",
  enabled: true,
};

const subscribe = () => () => {};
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

function nomeDoNumero(n: NumeroDoPainel | undefined): string {
  if (!n) return "Número removido";
  const final = n.phone_number?.replace(/\D/g, "").slice(-4);
  if (n.display_name) return n.display_name;
  return final ? `…${final}` : "Sem telefone";
}

export function PainelDeLinks({
  links,
  metricas,
  numeros,
  numerosIndisponiveis,
  periodo,
  podeEditar,
  idioma,
}: {
  links: LinkComRodizio[] | null;
  metricas: MetricasRodizio[] | null;
  numeros: NumeroDoPainel[];
  /** A leitura falhou: editar sem a lista apagaria os números do link. */
  numerosIndisponiveis: boolean;
  periodo: Periodo;
  podeEditar: boolean;
  idioma: Idioma;
}) {
  const t = (v: string) => traduzir(v, idioma);
  const telefoneExemplo = useTelefoneExemplo();
  const periodos: [Periodo, string][] = [
    ["hoje", t("Hoje")],
    ["ontem", t("Ontem")],
    ["7d", t("Últimos 7 dias")],
    ["30d", t("Últimos 30 dias")],
    ["mes", t("Este mês")],
    ["tudo", t("Todo o período")],
  ];
  const router = useRouter();
  const [form, setForm] = useState<RodizioInput | null>(null);
  const [avulsosTexto, setAvulsosTexto] = useState("");
  const [arquivados, setArquivados] = useState(0);
  const [slugTocado, setSlugTocado] = useState(false);
  const [setorFiltro, setSetorFiltro] = useState("todos");
  const [pending, start] = useTransition();
  const origin = useSyncExternalStore(
    subscribe,
    () => window.location.origin,
    () => "",
  );

  const setores = [...new Set((links ?? []).map((l) => l.setor).filter(Boolean))] as string[];
  const cliquesDe = (l: LinkComRodizio) => metricas?.find((m) => m.link_id === l.id)?.cliques ?? 0;
  // Ativo antes de desativado; dentro disso, o mais clicado do período em cima.
  const visiveis = (links ?? [])
    .filter((l) => setorFiltro === "todos" || (l.setor ?? "") === setorFiltro)
    .sort(
      (a, b) =>
        Number(b.enabled) - Number(a.enabled) ||
        cliquesDe(b) - cliquesDe(a) ||
        a.name.localeCompare(b.name),
    );

  async function copiar(valor: string) {
    if (await copyToClipboard(valor)) toast.success(t("Copiado."));
    else toast.error(t("Não foi possível copiar — selecione e copie manualmente."));
  }

  const avulsosLidos = lerAvulsos(avulsosTexto);

  function editar(l: LinkComRodizio) {
    // Número arquivado some da tela e travaria o salvar: sai da fila na edição, com aviso.
    const vivos = l.numeros.filter((id) => numeros.some((n) => n.id === id));
    setArquivados(l.numeros.length - vivos.length);
    setSlugTocado(true);
    setAvulsosTexto(l.avulsos.map((a) => `+${a}`).join("\n"));
    setForm({
      id: l.id,
      name: l.name,
      slug: l.slug,
      setor: l.setor,
      destino_url: l.destino_url,
      numeros: vivos,
      avulsos: l.avulsos,
      pular_caidos: l.pular_caidos,
      lote: l.lote,
      message_template: l.message_template.replace(/\s*\[ref:\{token\}\]/, ""),
      use_case: l.use_case,
      enabled: l.enabled,
    });
  }

  function alternarNumero(id: string) {
    if (!form) return;
    setForm({
      ...form,
      numeros: form.numeros.includes(id)
        ? form.numeros.filter((n) => n !== id)
        : [...form.numeros, id],
    });
  }

  function mover(id: string, passo: -1 | 1) {
    if (!form) return;
    const lista = [...form.numeros];
    const i = lista.indexOf(id);
    const j = i + passo;
    if (i < 0 || j < 0 || j >= lista.length) return;
    [lista[i], lista[j]] = [lista[j]!, lista[i]!];
    setForm({ ...form, numeros: lista });
  }

  function salvar() {
    if (!form) return;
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
        setForm(null);
        router.refresh();
      } catch {
        toast.error(t("Não foi possível salvar este link. Tente novamente."));
      }
    });
  }

  function zerar(l: LinkComRodizio) {
    if (!confirm(`${l.name}: ${t("voltar a fila para o 1º número? Os cliques não são apagados.")}`))
      return;
    start(async () => {
      const r = await zerarFilaDoRodizio(l.id);
      if (r.ok) toast.success(t("Fila zerada."));
      else toast.error(t(r.error));
      router.refresh();
    });
  }

  return (
    <div className="space-y-5 p-4 md:p-6" data-testid="painel-de-links">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{t("Links")}</h1>
          <p className="text-sm text-muted-foreground">
            {t(
              "Links curtos que revezam entre os números de WhatsApp ou levam a um endereço fixo. Robô de prévia não conta clique.",
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label={t("Período")}
            className={SELETOR}
            value={periodo}
            onChange={(e) => router.push(`/app/links?periodo=${e.target.value}`)}
          >
            {periodos.map(([v, rotulo]) => (
              <option key={v} value={v}>
                {rotulo}
              </option>
            ))}
          </select>
          {setores.length > 0 && (
            <select
              aria-label={t("Setor")}
              className={SELETOR}
              value={setorFiltro}
              onChange={(e) => setSetorFiltro(e.target.value)}
            >
              <option value="todos">{t("Todos os setores")}</option>
              {setores.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          )}
          {podeEditar && (
            <Button
              onClick={() => {
                setSlugTocado(false);
                setAvulsosTexto("");
                setArquivados(0);
                setForm(VAZIO);
              }}
            >
              {t("Novo link")}
            </Button>
          )}
        </div>
      </header>

      {links === null && (
        <p role="alert">
          {t("Não foi possível ler os links. Atualize a página para tentar novamente.")}
        </p>
      )}
      {numerosIndisponiveis && (
        <p role="alert">
          {t(
            "Não foi possível ler os números do CRM, então a edição está travada. Atualize a página.",
          )}
        </p>
      )}
      {metricas === null && links !== null && (
        <p role="alert">
          {t("As métricas estão indisponíveis. Atualize a página para tentar novamente.")}
        </p>
      )}
      {links?.length === 0 && (
        <p className="text-sm text-muted-foreground">{t("Nenhum link criado ainda.")}</p>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {visiveis.map((l) => {
          const m = metricas?.find((v) => v.link_id === l.id);
          const url = origin ? `${origin}/r/${l.slug}` : `/r/${l.slug}`;
          const daFila = l.numeros.map((id) => numeros.find((n) => n.id === id));
          const conectados = daFila.filter((n) => n?.status === "WORKING").length;
          const fixo = l.destino_url !== null;
          const total = l.numeros.length + l.avulsos.length;
          const semNumero = !fixo && conectados === 0 && l.avulsos.length === 0;
          const valor = (n: number | undefined) => (metricas ? (n ?? 0) : "—");
          return (
            <article
              key={l.id}
              className={`space-y-3 rounded-lg border p-4 ${l.enabled ? "" : "opacity-50"}`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="truncate font-semibold">{l.name}</h2>
                  <p className="text-xs text-muted-foreground">
                    {l.setor ?? t("Sem setor")} · {t(l.enabled ? "Ativo" : "Desativado")}
                  </p>
                </div>
                {podeEditar && (
                  <div className="flex shrink-0 gap-1">
                    {!fixo && (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={pending}
                        onClick={() => zerar(l)}
                      >
                        {t("Zerar fila")}
                      </Button>
                    )}
                    <Button variant="outline" size="sm" onClick={() => editar(l)}>
                      {t("Editar")}
                    </Button>
                  </div>
                )}
              </div>
              <div className="flex items-center gap-2 rounded-md bg-muted/50 p-2">
                <code className="min-w-0 flex-1 truncate text-xs">{url}</code>
                <Button variant="ghost" size="sm" onClick={() => copiar(url)}>
                  {t("Copiar")}
                </Button>
              </div>
              <dl className="grid grid-cols-3 gap-2 text-xs sm:grid-cols-5">
                {(
                  [
                    [t("Cliques"), valor(m?.cliques)],
                    // Endereço fixo não passa pelo WhatsApp do CRM: só o clique existe.
                    ...(fixo
                      ? []
                      : ([
                          [t("Conversas"), valor(m?.conversas)],
                          [t("Negócios"), valor(m?.negocios)],
                          [t("Vendas"), valor(m?.vendas)],
                          [t("Conectados"), `${conectados}/${total}`],
                        ] as const)),
                  ] as const
                ).map(([rotulo, v]) => (
                  <div key={rotulo} className="rounded-md bg-muted/50 p-2">
                    <dt className="text-muted-foreground">{rotulo}</dt>
                    <dd className="text-base font-semibold">{v}</dd>
                  </div>
                ))}
              </dl>
              {semNumero && l.enabled && (
                <p role="alert" className="text-xs font-medium text-error-fg">
                  {t(
                    "Nenhum número deste link está conectado ao CRM. O link continua abrindo o WhatsApp, mas a conversa não chega aqui.",
                  )}
                </p>
              )}
              <p className="text-xs break-words text-muted-foreground">
                {fixo ? (
                  <>
                    {t("Leva para")}: {l.destino_url}
                  </>
                ) : (
                  <>
                    {t("Lote")}: {l.lote} {t("por número")} ·{" "}
                    {[
                      ...daFila.map(
                        (n) =>
                          `${nomeDoNumero(n)}${n && n.status !== "WORKING" ? ` (${t("fora do ar")})` : ""}`,
                      ),
                      ...l.avulsos.map((a) => `…${a.slice(-4)} (${t("fora do CRM")})`),
                    ].join(", ")}
                  </>
                )}
              </p>
            </article>
          );
        })}
      </div>

      <p className="text-xs text-muted-foreground">
        {t(
          "Cliques contam acessos repetidos. Conversas são contatos que mandaram a mensagem com o código; vendas são compras aprovadas desses contatos depois do clique.",
        )}
      </p>

      <Dialog
        open={form !== null && podeEditar}
        onOpenChange={(aberto) => !aberto && setForm(null)}
      >
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{t(form?.id ? "Editar link" : "Novo link")}</DialogTitle>
            <DialogDescription>
              {t("Depois de criado, o endereço do link não muda. Os números e o destino, sim.")}
            </DialogDescription>
          </DialogHeader>
          {form && (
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
                  maxLength={40}
                  value={form.setor ?? ""}
                  onChange={(e) => setForm({ ...form, setor: e.target.value || null })}
                />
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
                      {t("Prévia")}:{" "}
                      {mensagemComRef(form.message_template).replace("{token}", "ABC234")}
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
                <Button type="button" variant="outline" onClick={() => setForm(null)}>
                  {t("Cancelar")}
                </Button>
              </div>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
