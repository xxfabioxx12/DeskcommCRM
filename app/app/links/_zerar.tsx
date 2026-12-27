"use client";

// Zerar contadores (fork NODZ): escolhe de quando contar. Nenhum clique é apagado.
import { useState } from "react";

import { zerarContadores } from "@/app/actions/settings/gruposDeRotacao";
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
import type { Idioma } from "@/lib/i18n/idiomas";
import type { LinkComRodizio } from "@/lib/plataformas-de-anuncio/rastreio/rodizio";
import type { EstadoDaRotacao, ZeragemInput } from "@/lib/plataformas-de-anuncio/rastreio/rotacao";
import { nomesPorTelefone, SELETOR, type Tradutor } from "./_comum";
import { useGravar } from "./_gravar";

type Escopo = ZeragemInput["escopo"];

export function DialogoDeZerar({
  estado,
  links,
  onFechar,
  onMudou,
  t,
  idioma,
}: {
  estado: EstadoDaRotacao;
  links: LinkComRodizio[];
  onFechar: () => void;
  onMudou: () => void;
  t: Tradutor;
  idioma: Idioma;
}) {
  const { gravando, gravar } = useGravar(t, onMudou);
  const [escopo, setEscopo] = useState<Escopo>("todos");
  const [alvo, setAlvo] = useState("");
  const [desdeQuando, setDesdeQuando] = useState<"agora" | "data">("agora");
  const [data, setData] = useState("");
  const [ciente, setCiente] = useState(false);
  const alvos: Record<Exclude<Escopo, "todos">, (readonly [string, string])[]> = {
    grupo: estado.grupos.map((g) => [g.id, g.nome] as const),
    link: links.map((l) => [l.id, l.name] as const),
    numero: [...nomesPorTelefone(estado, t)],
  };

  return (
    <Dialog open onOpenChange={(aberto) => !aberto && onFechar()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("Zerar contadores de cliques")}</DialogTitle>
          <DialogDescription>
            {t(
              "A contagem recomeça da data escolhida. Os cliques antigos continuam guardados, aparecem em “Incluir o que foi zerado” e a zeragem pode ser desfeita no Histórico.",
            )}
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            gravar(
              () =>
                zerarContadores({
                  escopo,
                  alvo: escopo === "todos" ? null : alvo,
                  // A data digitada é a de Brasília, sem horário de verão desde 2019.
                  desde: desdeQuando === "data" ? `${data}:00-03:00` : null,
                }),
              t("Contadores zerados."),
              onFechar,
            );
          }}
        >
          <div>
            <Label htmlFor="zerar-escopo">{t("O que zerar")}</Label>
            <select
              id="zerar-escopo"
              className={`${SELETOR} w-full`}
              value={escopo}
              onChange={(e) => {
                const novo = e.target.value as Escopo;
                setEscopo(novo);
                setAlvo(novo === "todos" ? "" : (alvos[novo][0]?.[0] ?? ""));
              }}
            >
              <option value="todos">{t("Todos os contadores")}</option>
              <option value="grupo">{t("Um grupo")}</option>
              <option value="link">{t("Um link")}</option>
              <option value="numero">{t("Um número")}</option>
            </select>
          </div>
          {escopo !== "todos" && (
            <div>
              <Label htmlFor="zerar-alvo">{t("Qual")}</Label>
              <select
                id="zerar-alvo"
                required
                className={`${SELETOR} w-full`}
                value={alvo}
                onChange={(e) => setAlvo(e.target.value)}
              >
                {alvos[escopo].map(([v, nome]) => (
                  <option key={v} value={v}>
                    {nome}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div>
            <Label htmlFor="zerar-desde">{t("Contar a partir de")}</Label>
            <select
              id="zerar-desde"
              className={`${SELETOR} w-full`}
              value={desdeQuando}
              onChange={(e) => setDesdeQuando(e.target.value as "agora" | "data")}
            >
              <option value="agora">{t("Agora")}</option>
              <option value="data">{t("Uma data")}</option>
            </select>
            {desdeQuando === "data" && (
              <Input
                type="datetime-local"
                className="mt-2"
                aria-label={t("Data e hora de Brasília")}
                required
                value={data}
                onChange={(e) => setData(e.target.value)}
              />
            )}
          </div>
          <p className="text-sm">
            <a className="underline" href="/api/v1/links/relatorio?periodo=tudo" download>
              {t("Exportar os cliques antes")}
            </a>{" "}
            <span className="text-muted-foreground">
              ({estado.total.toLocaleString(idioma)} {t("cliques contados agora")})
            </span>
          </p>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-1"
              checked={ciente}
              onChange={(e) => setCiente(e.target.checked)}
            />
            {t("Quero zerar. Meu nome e o horário ficam registrados.")}
          </label>
          <div className="flex gap-2">
            <Button type="submit" variant="destructive" disabled={gravando || !ciente}>
              {t(gravando ? "Zerando…" : "Zerar")}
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
