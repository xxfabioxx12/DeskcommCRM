"use client";

// Gerar vários links de uma vez (fork NODZ): um nome por linha, todos no mesmo grupo.
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { criarLinksEmLote } from "@/app/actions/settings/linksComRodizio";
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
import { copyToClipboard } from "@/lib/clipboard";
import { paraSlug } from "@/lib/plataformas-de-anuncio/rastreio/endereco-com-utm";
import { SELETOR, type Tradutor } from "./_comum";

export function DialogoDeLote({
  grupos,
  setores,
  produtos,
  origin,
  onFechar,
  onMudou,
  t,
}: {
  grupos: { id: string; nome: string; setor: string | null }[];
  setores: string[];
  produtos: string[];
  origin: string;
  onFechar: () => void;
  onMudou: () => void;
  t: Tradutor;
}) {
  const [grupo, setGrupo] = useState(grupos[0]?.id ?? "");
  const [setor, setSetor] = useState(grupos[0]?.setor ?? "");
  const [produto, setProduto] = useState("");
  const [mensagem, setMensagem] = useState("Olá! Gostaria de saber mais.");
  const [texto, setTexto] = useState("");
  const [criados, setCriados] = useState<string[]>([]);
  const [gravando, start] = useTransition();
  const nomes = texto
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const enderecos = criados.map((s) => `${origin}/r/${s}`).join("\n");

  function criar() {
    start(async () => {
      try {
        const r = await criarLinksEmLote({
          grupo_id: grupo,
          setor: setor || null,
          produto: produto || null,
          message_template: mensagem,
          nomes,
        });
        // Os que já nasceram saem da lista: tentar de novo não os repete.
        setCriados((c) => [...c, ...r.slugs]);
        setTexto(nomes.slice(r.slugs.length).join("\n"));
        if (r.ok) toast.success(t("Links criados."));
        else toast.error(t(r.error));
        if (r.slugs.length > 0) onMudou();
      } catch {
        toast.error(t("Não foi possível salvar. Atualize a página e tente novamente."));
      }
    });
  }

  return (
    <Dialog open onOpenChange={(aberto) => !aberto && onFechar()}>
      <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("Gerar links em lote")}</DialogTitle>
          <DialogDescription>
            {t("Um nome por linha, até 50. Cada um vira um link contado à parte, na mesma fila.")}
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            criar();
          }}
        >
          <div>
            <Label htmlFor="lote-nomes">{t("Nomes")}</Label>
            <Textarea
              id="lote-nomes"
              rows={6}
              required={criados.length === 0}
              value={texto}
              onChange={(e) => setTexto(e.target.value)}
            />
            {nomes.length > 0 && (
              <p className="mt-1 text-xs break-all text-muted-foreground">
                {nomes.length} · {origin}/r/{paraSlug(nomes[0]!)}
                {nomes.length > 1 ? " …" : ""}
              </p>
            )}
          </div>
          <div>
            <Label htmlFor="lote-grupo">{t("Grupo de números")}</Label>
            <select
              id="lote-grupo"
              required
              className={`${SELETOR} w-full`}
              value={grupo}
              onChange={(e) => setGrupo(e.target.value)}
            >
              {grupos.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.nome}
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <Label htmlFor="lote-setor">{t("Setor")}</Label>
              <Input
                id="lote-setor"
                maxLength={40}
                list="lote-setores"
                value={setor}
                onChange={(e) => setSetor(e.target.value)}
              />
              <datalist id="lote-setores">
                {setores.map((s) => (
                  <option key={s} value={s} />
                ))}
              </datalist>
            </div>
            <div>
              <Label htmlFor="lote-produto">{t("Produto (opcional)")}</Label>
              <Input
                id="lote-produto"
                maxLength={60}
                list="lote-produtos"
                value={produto}
                onChange={(e) => setProduto(e.target.value)}
              />
              <datalist id="lote-produtos">
                {produtos.map((p) => (
                  <option key={p} value={p} />
                ))}
              </datalist>
            </div>
          </div>
          <div>
            <Label htmlFor="lote-mensagem">{t("Mensagem inicial")}</Label>
            <Input
              id="lote-mensagem"
              required
              maxLength={900}
              value={mensagem}
              onChange={(e) => setMensagem(e.target.value)}
            />
          </div>
          {criados.length > 0 && (
            <div className="space-y-2 rounded-lg border p-3">
              <p className="text-sm font-medium">
                {t("Links criados")} ({criados.length})
              </p>
              <pre className="max-h-40 overflow-auto text-xs">{enderecos}</pre>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={async () => {
                  if (await copyToClipboard(enderecos)) toast.success(t("Copiado."));
                  else toast.error(t("Não foi possível copiar — selecione e copie manualmente."));
                }}
              >
                {t("Copiar todos")}
              </Button>
            </div>
          )}
          <div className="flex gap-2">
            <Button type="submit" disabled={gravando || nomes.length === 0 || !grupo}>
              {t(gravando ? "Criando…" : "Criar links")}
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
