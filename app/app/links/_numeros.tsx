"use client";

// Aba Números do painel de Links (fork NODZ): o mesmo rodízio, visto pelo número.
// Conectar e ler o QR continua em Conexões; aqui só se leva até lá.
import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import {
  definirLinksDoNumero,
  pausarNumeroDoRodizio,
  pularDesconectadosEmTodos,
  substituirNumeroDoRodizio,
} from "@/app/actions/settings/numerosDoRodizio";
import { Badge } from "@/components/ui/badge";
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
import { useTelefoneExemplo } from "@/hooks/contacts/useTelefoneExemplo";
import type { NumeroDoRodizio } from "@/lib/plataformas-de-anuncio/rastreio/numeros-do-rodizio";
import type { CliquesDoPeriodo } from "@/lib/plataformas-de-anuncio/rastreio/painel-de-cliques";
import type { LinkComRodizio } from "@/lib/plataformas-de-anuncio/rastreio/rodizio";
import { lerAvulsos } from "@/lib/plataformas-de-anuncio/rastreio/telefone-avulso";
import { SELETOR, telefoneLegivel, type Tradutor } from "./_comum";

type Resposta = { ok: true; mudados: number } | { ok: false; error: string };
type Dialogo =
  { tipo: "links"; numero: NumeroDoRodizio | null } | { tipo: "trocar"; numero: NumeroDoRodizio };

const tituloDo = (n: NumeroDoRodizio, t: Tradutor) =>
  n.nome ?? (n.telefone ? telefoneLegivel(n.telefone) : t("Sem telefone"));

/** Lê o que foi digitado; `null` quando não é um telefone só, com DDD. */
function umTelefone(texto: string): string | null {
  const lido = lerAvulsos(texto);
  return lido.invalidos.length === 0 && lido.numeros.length === 1 ? lido.numeros[0]! : null;
}

export function AbaDeNumeros({
  gestao,
  alheios,
  links,
  cliques,
  podeCuidar,
  t,
}: {
  gestao: NumeroDoRodizio[];
  /** Links e números de outro setor: a pessoa vê, mas não muda. */
  alheios: string[];
  links: LinkComRodizio[];
  cliques: CliquesDoPeriodo | null;
  podeCuidar: boolean;
  t: Tradutor;
}) {
  const router = useRouter();
  const [dialogo, setDialogo] = useState<Dialogo | null>(null);
  const [pending, start] = useTransition();
  const deRodizio = links.filter((l) => !l.destino_url && !alheios.includes(l.id));
  const emUso = gestao.filter((n) => n.links.length > 0);
  const ordenados = [...gestao].sort(
    (a, b) => Number(b.links.length > 0) - Number(a.links.length > 0),
  );
  const caidos = emUso.filter((n) => n.doCrm && n.status !== "WORKING");
  const pulando = deRodizio.length > 0 && deRodizio.every((l) => l.pular_caidos);

  function fazer(acao: () => Promise<Resposta>, sucesso: string, depois?: () => void) {
    start(async () => {
      try {
        const r = await acao();
        if (!r.ok) {
          toast.error(t(r.error));
          return;
        }
        toast.success(sucesso);
        depois?.();
        router.refresh();
      } catch {
        toast.error(t("Não foi possível salvar. Atualize a página e tente novamente."));
      }
    });
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {podeCuidar && (
          <>
            <Button asChild>
              <Link href="/app/connections">{t("Conectar número por QR")}</Link>
            </Button>
            <Button variant="outline" onClick={() => setDialogo({ tipo: "links", numero: null })}>
              {t("Adicionar número externo")}
            </Button>
          </>
        )}
      </div>

      {caidos.length > 0 && (
        <p role="alert" className="rounded-lg border bg-warning-bg p-3 text-sm text-warning-fg">
          {caidos.length}{" "}
          {t(
            pulando
              ? "número(s) do rodízio sem conexão. Os cliques estão indo para os outros números de cada link."
              : "número(s) do rodízio sem conexão, e ainda recebendo cliques. A conversa deles não chega ao CRM.",
          )}
        </p>
      )}

      {podeCuidar && deRodizio.length > 0 && (
        <label className="flex items-start gap-2 rounded-lg border bg-surface p-3 text-sm">
          <input
            type="checkbox"
            className="mt-1"
            checked={pulando}
            disabled={pending}
            onChange={(e) => {
              const pular = e.target.checked;
              fazer(() => pularDesconectadosEmTodos(pular), t("Salvo."));
            }}
          />
          <span>
            {t("Quando um número cair, mandar os cliques só para os outros")}
            <span className="block text-xs text-muted-foreground">
              {t(
                "Vale para todos os links. Deixe desmarcado enquanto algum número atende pelo celular sem estar conectado aqui. Número externo nunca é pulado: o CRM não sabe se ele caiu.",
              )}
            </span>
          </span>
        </label>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-3">
        {ordenados.map((n) => {
          const recebidos = (cliques?.numero ?? [])
            .filter((c) => n.telefone && c.telefone === n.telefone)
            .reduce((s, c) => s + c.cliques, 0);
          const conectado = n.status === "WORKING";
          const meu = podeCuidar && !alheios.includes(n.chave);
          return (
            <article key={n.chave} className="space-y-3 rounded-lg border bg-surface p-4">
              <div>
                <h2 className="truncate font-semibold">{tituloDo(n, t)}</h2>
                {n.nome && n.telefone && (
                  <p className="text-xs text-muted-foreground">{telefoneLegivel(n.telefone)}</p>
                )}
                <div className="mt-2 flex flex-wrap gap-1">
                  {n.doCrm ? (
                    <Badge variant={conectado ? "success" : "error"}>
                      {t(conectado ? "Conectado" : "Desconectado")}
                    </Badge>
                  ) : (
                    <Badge variant="neutral">{t("Externo")}</Badge>
                  )}
                  {n.pausado && <Badge variant="warning">{t("Pausado")}</Badge>}
                </div>
              </div>
              <p className="text-sm text-muted-foreground">
                {n.links.length} {t(n.links.length === 1 ? "link" : "links")} ·{" "}
                {cliques ? recebidos : "—"} {t("cliques no período")}
              </p>
              {podeCuidar && !meu && (
                <p className="text-xs text-muted-foreground">
                  {t("De outro setor: só um administrador muda.")}
                </p>
              )}
              {meu && (
                <div className="flex flex-wrap gap-2">
                  {n.doCrm && !conectado && (
                    <Button size="sm" asChild>
                      <Link href={`/app/connections?qr=${n.chave}`}>{t("Reconectar por QR")}</Link>
                    </Button>
                  )}
                  {n.telefone && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={pending}
                      onClick={() =>
                        fazer(
                          () => pausarNumeroDoRodizio(n.chave, !n.pausado),
                          n.pausado ? t("Número reativado.") : t("Número pausado."),
                        )
                      }
                    >
                      {t(n.pausado ? "Reativar" : "Pausar")}
                    </Button>
                  )}
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setDialogo({ tipo: "links", numero: n })}
                  >
                    {t("Escolher links")}
                  </Button>
                  {n.links.length > 0 && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setDialogo({ tipo: "trocar", numero: n })}
                    >
                      {t("Substituir")}
                    </Button>
                  )}
                </div>
              )}
            </article>
          );
        })}
      </div>
      {gestao.length === 0 && (
        <p className="text-sm text-muted-foreground">
          {t("Nenhum número conectado nesta organização.")}
        </p>
      )}

      {dialogo?.tipo === "links" && (
        <DialogoDeLinks
          numero={dialogo.numero}
          links={deRodizio}
          pending={pending}
          t={t}
          onFechar={() => setDialogo(null)}
          onSalvar={(v) =>
            fazer(
              () => definirLinksDoNumero(v),
              t("Número salvo."),
              () => setDialogo(null),
            )
          }
        />
      )}
      {dialogo?.tipo === "trocar" && (
        <DialogoDeTroca
          numero={dialogo.numero}
          outros={gestao.filter(
            (g) => g.chave !== dialogo.numero.chave && g.telefone && !alheios.includes(g.chave),
          )}
          pending={pending}
          t={t}
          onFechar={() => setDialogo(null)}
          onSalvar={(para) =>
            fazer(
              () => substituirNumeroDoRodizio(dialogo.numero.chave, para),
              t("Número substituído."),
              () => setDialogo(null),
            )
          }
        />
      )}
    </div>
  );
}

function DialogoDeLinks({
  numero,
  links,
  pending,
  t,
  onFechar,
  onSalvar,
}: {
  /** `null` = número externo novo. */
  numero: NumeroDoRodizio | null;
  links: LinkComRodizio[];
  pending: boolean;
  t: Tradutor;
  onFechar: () => void;
  onSalvar: (v: { chave: string; apelido: string | null; links: string[] }) => void;
}) {
  const exemplo = useTelefoneExemplo();
  const [texto, setTexto] = useState("");
  const [apelido, setApelido] = useState(numero?.nome ?? "");
  const [marcados, setMarcados] = useState<string[]>(numero?.links ?? []);
  const setores = [...new Set(links.map((l) => l.setor ?? ""))];
  const alternar = (ids: string[], marcar: boolean) =>
    setMarcados((m) => (marcar ? [...new Set([...m, ...ids])] : m.filter((x) => !ids.includes(x))));

  function salvar() {
    const chave = numero?.chave ?? umTelefone(texto);
    if (!chave) {
      toast.error(t("Confira o número, com DDD."));
      return;
    }
    onSalvar({ chave, apelido: apelido.trim() || null, links: marcados });
  }

  return (
    <Dialog open onOpenChange={(aberto) => !aberto && onFechar()}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{numero ? tituloDo(numero, t) : t("Adicionar número externo")}</DialogTitle>
          <DialogDescription>
            {t(
              numero
                ? "Marque os links em que este número atende. Ele entra no fim da fila de cada um."
                : "Para um WhatsApp que não está conectado ao CRM. Ele recebe os cliques, mas a conversa não aparece aqui.",
            )}
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            salvar();
          }}
        >
          {!numero && (
            <div>
              <Label htmlFor="numero-telefone">{t("Número, com DDD")}</Label>
              <Input
                id="numero-telefone"
                required
                inputMode="tel"
                placeholder={exemplo}
                value={texto}
                onChange={(e) => setTexto(e.target.value)}
              />
            </div>
          )}
          {!numero?.doCrm && (
            <div>
              <Label htmlFor="numero-apelido">{t("Nome (opcional)")}</Label>
              <Input
                id="numero-apelido"
                maxLength={60}
                value={apelido}
                onChange={(e) => setApelido(e.target.value)}
              />
            </div>
          )}
          {setores.map((s) => {
            const doSetor = links.filter((l) => (l.setor ?? "") === s);
            const ids = doSetor.map((l) => l.id);
            const todos = ids.every((id) => marcados.includes(id));
            return (
              <fieldset key={s || "sem-setor"} className="space-y-2">
                <legend className="flex w-full items-center justify-between text-sm font-medium">
                  {s || t("Sem setor")}
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => alternar(ids, !todos)}
                  >
                    {t(todos ? "Desmarcar todos" : "Marcar todos")}
                  </Button>
                </legend>
                {doSetor.map((l) => (
                  <label key={l.id} className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={marcados.includes(l.id)}
                      onChange={(e) => alternar([l.id], e.target.checked)}
                    />
                    {l.name}
                  </label>
                ))}
              </fieldset>
            );
          })}
          <div className="flex gap-2">
            <Button type="submit" disabled={pending}>
              {t(pending ? "Salvando…" : "Salvar")}
            </Button>
            <Button type="button" variant="outline" onClick={onFechar}>
              {t("Cancelar")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function DialogoDeTroca({
  numero,
  outros,
  pending,
  t,
  onFechar,
  onSalvar,
}: {
  numero: NumeroDoRodizio;
  outros: NumeroDoRodizio[];
  pending: boolean;
  t: Tradutor;
  onFechar: () => void;
  onSalvar: (para: string) => void;
}) {
  const exemplo = useTelefoneExemplo();
  const [para, setPara] = useState(outros[0]?.chave ?? "novo");
  const [texto, setTexto] = useState("");

  function salvar() {
    const chave = para === "novo" ? umTelefone(texto) : para;
    if (!chave) {
      toast.error(t("Confira o número, com DDD."));
      return;
    }
    onSalvar(chave);
  }

  return (
    <Dialog open onOpenChange={(aberto) => !aberto && onFechar()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {t("Substituir")} {tituloDo(numero, t)}
          </DialogTitle>
          <DialogDescription>
            {t("O novo número entra no lugar deste em todos os links dele")} ({numero.links.length}
            ).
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
            <Label htmlFor="troca-para">{t("Trocar por")}</Label>
            <select
              id="troca-para"
              className={`${SELETOR} w-full`}
              value={para}
              onChange={(e) => setPara(e.target.value)}
            >
              {outros.map((o) => (
                <option key={o.chave} value={o.chave}>
                  {tituloDo(o, t)}
                  {o.doCrm && o.status !== "WORKING" ? ` (${t("fora do ar")})` : ""}
                  {o.doCrm ? "" : ` (${t("Externo")})`}
                </option>
              ))}
              <option value="novo">{t("Outro número, digitado aqui")}</option>
            </select>
          </div>
          {para === "novo" && (
            <div>
              <Label htmlFor="troca-telefone">{t("Número, com DDD")}</Label>
              <Input
                id="troca-telefone"
                required
                inputMode="tel"
                placeholder={exemplo}
                value={texto}
                onChange={(e) => setTexto(e.target.value)}
              />
            </div>
          )}
          <div className="flex gap-2">
            <Button type="submit" disabled={pending}>
              {t(pending ? "Salvando…" : "Substituir")}
            </Button>
            <Button type="button" variant="outline" onClick={onFechar}>
              {t("Cancelar")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
