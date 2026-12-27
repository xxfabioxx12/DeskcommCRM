"use client";

// Aba Rotatividade (fork NODZ): quem está na fila, quem recebeu o último clique e
// quem recebe o próximo. Relê sozinha a cada poucos segundos.
import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";

import { mudarNumerosDoGrupo } from "@/app/actions/settings/gruposDeRotacao";
import { pausarNumeroDoRodizio } from "@/app/actions/settings/numerosDoRodizio";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { copyToClipboard } from "@/lib/clipboard";
import type { Idioma } from "@/lib/i18n/idiomas";
import type { NumeroDoCrm } from "@/lib/plataformas-de-anuncio/rastreio/numeros-do-rodizio";
import type { LinkComRodizio } from "@/lib/plataformas-de-anuncio/rastreio/rodizio";
import {
  alertasDaRotacao,
  MOTIVO_DE_ESTAR_FORA,
  fatiaEsperada,
  saudeDosAlertas,
  type EstadoDaRotacao,
  type GrupoDaRotacao,
  type NumeroDaRotacao,
  type Saude,
} from "@/lib/plataformas-de-anuncio/rastreio/rotacao";
import { haQuanto, horario, nomeDoNumero, telefoneLegivel, type Tradutor } from "./_comum";
import { useGravar } from "./_gravar";
import { DialogoDeNumero, DialogoDeTeste, DialogoDoGrupo } from "./_grupo";
import { ResumoDoAtendimento } from "./_resumo";
import { DialogoDeZerar } from "./_zerar";

const SAUDE: Record<Saude, { icone: string; rotulo: string }> = {
  normal: { icone: "🟢", rotulo: "Operação normal" },
  atencao: { icone: "🟡", rotulo: "Atenção necessária" },
  critico: { icone: "🔴", rotulo: "Operação comprometida" },
};

type Dialogo =
  | { tipo: "grupo"; grupo: GrupoDaRotacao | null }
  | { tipo: "numero"; grupo: GrupoDaRotacao }
  | { tipo: "teste"; grupo: GrupoDaRotacao }
  | { tipo: "zerar" };

export function AbaDeRotacao({
  estado,
  numeros,
  alheios,
  setores,
  links,
  origin,
  podeCuidar,
  podeZerar,
  onMudou,
  t,
  idioma,
}: {
  estado: EstadoDaRotacao;
  numeros: NumeroDoCrm[];
  alheios: string[];
  setores: string[];
  links: LinkComRodizio[];
  origin: string;
  podeCuidar: boolean;
  podeZerar: boolean;
  onMudou: () => void;
  t: Tradutor;
  idioma: Idioma;
}) {
  const [dialogo, setDialogo] = useState<Dialogo | null>(null);
  const alertas = alertasDaRotacao(estado);
  const saude = SAUDE[saudeDosAlertas(alertas)];
  const n = (v: number) => v.toLocaleString(idioma);

  // O mesmo telefone em dois grupos é um número só.
  const unicos = [
    ...new Map(
      estado.grupos.flatMap((g) => g.numeros.map((x) => [x.telefone ?? x.membro_id, x] as const)),
    ).values(),
  ];
  const doCrm = unicos.filter((x) => x.numero_id);
  const conectados = doCrm.filter((x) => x.conectado).length;
  const externos = unicos.length - doCrm.length;
  const ativos = estado.grupos.filter((g) => g.ativo && g.links.some((l) => l.ativo));
  const recente = [...estado.grupos]
    .filter((g) => g.ultimo_em)
    .sort((a, b) => Date.parse(b.ultimo_em!) - Date.parse(a.ultimo_em!))[0];
  const doGrupo = (g: GrupoDaRotacao | undefined, id: string | null | undefined) => {
    const achado = g?.numeros.find((x) => x.membro_id === id);
    return achado ? nomeDoNumero(achado, t) : "—";
  };
  const cartoes: { rotulo: string; valor: string; nota?: string }[] = [
    {
      rotulo: t("Total de cliques"),
      valor: n(estado.total),
      nota: estado.zerado_em
        ? `${t("contando desde")} ${horario(estado.zerado_em, idioma)}`
        : undefined,
    },
    { rotulo: t("Cliques hoje"), valor: n(estado.hoje) },
    {
      rotulo: t("Pessoas (estimativa)"),
      valor: n(estado.unicos),
      nota:
        estado.sem_visitante > 0
          ? `${n(estado.sem_visitante)} ${t("cliques antigos sem essa medida")}`
          : undefined,
    },
    { rotulo: t("Números cadastrados"), valor: n(unicos.length) },
    {
      rotulo: t("Conectados"),
      valor: n(conectados),
      nota: externos > 0 ? `+ ${externos} ${t("externo, que o CRM não verifica")}` : undefined,
    },
    { rotulo: t("Desconectados"), valor: n(doCrm.length - conectados) },
    { rotulo: t("Pausados"), valor: n(unicos.filter((x) => x.pausado).length) },
    { rotulo: t("Grupos de rotação ativos"), valor: n(ativos.length) },
    { rotulo: t("Links ativos"), valor: n(links.filter((l) => l.enabled).length) },
    {
      rotulo: t("Média de cliques por número"),
      valor: unicos.length > 0 ? n(Math.round(estado.total / unicos.length)) : "—",
    },
    {
      rotulo: t("Último número usado"),
      valor: doGrupo(recente, recente?.ultimo_membro_id),
      nota: recente ? haQuanto(recente.ultimo_em, estado.agora, t) : undefined,
    },
    {
      rotulo: t("Próximo número previsto"),
      valor: doGrupo(recente ?? ativos[0], (recente ?? ativos[0])?.proximo_membro_id),
      nota: (recente ?? ativos[0])?.nome,
    },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-lg font-semibold" role="status" data-testid="saude-da-rotacao">
          <span aria-hidden>{saude.icone}</span> {t(saude.rotulo)}
        </p>
        <div className="flex flex-wrap gap-2">
          {podeCuidar && (
            <>
              <Button onClick={() => setDialogo({ tipo: "grupo", grupo: null })}>
                {t("Novo grupo")}
              </Button>
              <Button variant="outline" asChild>
                <Link href="/app/connections">{t("Conectar número por QR")}</Link>
              </Button>
            </>
          )}
          <Button variant="outline" asChild>
            <a href="/api/v1/links/relatorio?periodo=tudo" download>
              {t("Exportar cliques")}
            </a>
          </Button>
          {podeZerar && (
            <Button variant="outline" onClick={() => setDialogo({ tipo: "zerar" })}>
              {t("Zerar contadores de cliques")}
            </Button>
          )}
        </div>
      </div>

      {alertas.length > 0 && (
        <ul className="space-y-2" aria-label={t("Alertas")}>
          {alertas.map((a, i) => (
            <li
              key={i}
              className={`rounded-lg border p-3 text-sm ${a.nivel === "critico" ? "bg-error-bg text-error-fg" : "bg-warning-bg text-warning-fg"}`}
            >
              <span aria-hidden>{a.nivel === "critico" ? "🔴" : "🟡"}</span>{" "}
              {a.quem && <strong>{a.quem}: </strong>}
              {t(a.texto)}
              {a.desde && ` ${t("Desde")} ${horario(a.desde, idioma)}.`}
            </li>
          ))}
        </ul>
      )}

      <dl className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        {cartoes.map((c) => (
          <div key={c.rotulo} className="min-w-0 rounded-lg border bg-surface p-4">
            <dt className="text-xs text-muted-foreground">{c.rotulo}</dt>
            <dd className="mt-1 text-xl font-semibold break-words">
              {c.valor}
              {c.nota && (
                <span className="block text-xs font-normal text-muted-foreground">{c.nota}</span>
              )}
            </dd>
          </div>
        ))}
      </dl>

      <ResumoDoAtendimento grupos={estado.grupos} t={t} idioma={idioma} />

      {estado.grupos.length === 0 && (
        <p className="text-sm text-muted-foreground">
          {t("Nenhum grupo ainda. Crie um grupo, ponha os números nele e gere os links.")}
        </p>
      )}
      {estado.grupos.map((g) => (
        <CartaoDoGrupo
          key={g.id}
          grupo={g}
          agora={estado.agora}
          meu={podeCuidar && !alheios.includes(g.id)}
          origin={origin}
          onAbrir={setDialogo}
          onMudou={onMudou}
          t={t}
          idioma={idioma}
        />
      ))}

      {dialogo?.tipo === "grupo" && (
        <DialogoDoGrupo
          grupo={dialogo.grupo}
          setores={setores}
          onFechar={() => setDialogo(null)}
          onMudou={onMudou}
          t={t}
        />
      )}
      {dialogo?.tipo === "numero" && (
        <DialogoDeNumero
          grupo={dialogo.grupo}
          numeros={numeros}
          onFechar={() => setDialogo(null)}
          onMudou={onMudou}
          t={t}
        />
      )}
      {dialogo?.tipo === "teste" && (
        <DialogoDeTeste grupo={dialogo.grupo} onFechar={() => setDialogo(null)} t={t} />
      )}
      {dialogo?.tipo === "zerar" && (
        <DialogoDeZerar
          estado={estado}
          links={links}
          onFechar={() => setDialogo(null)}
          onMudou={onMudou}
          t={t}
          idioma={idioma}
        />
      )}
    </div>
  );
}

function CartaoDoGrupo({
  grupo: g,
  agora,
  meu,
  origin,
  onAbrir,
  onMudou,
  t,
  idioma,
}: {
  grupo: GrupoDaRotacao;
  agora: string;
  meu: boolean;
  origin: string;
  onAbrir: (d: Dialogo) => void;
  onMudou: () => void;
  t: Tradutor;
  idioma: Idioma;
}) {
  const { gravando, gravar } = useGravar(t, onMudou);
  const esperada = fatiaEsperada(g);
  const recebidos = g.numeros.reduce((s, x) => s + x.cliques, 0);
  const mudar = (m: Parameters<typeof mudarNumerosDoGrupo>[1], sucesso = t("Salvo.")) =>
    gravar(() => mudarNumerosDoGrupo(g.id, m), sucesso);

  function mover(i: number, passo: -1 | 1) {
    const ids = g.numeros.map((x) => x.membro_id);
    [ids[i], ids[i + passo]] = [ids[i + passo]!, ids[i]!];
    mudar({ tipo: "ordem", membros: ids });
  }
  function remover(x: NumeroDaRotacao) {
    const aviso =
      g.numeros.length === 1
        ? t("É o último número do grupo: quem clicar vai ver a página de contingência.")
        : t("Ele para de receber cliques deste grupo. O histórico fica.");
    if (confirm(`${t("Tirar")} ${nomeDoNumero(x, t)}? ${aviso}`))
      mudar({ tipo: "remover", membro: x.membro_id }, t("Número tirado do grupo."));
  }
  async function copiar(slug: string) {
    if (await copyToClipboard(`${origin}/r/${slug}`)) toast.success(t("Copiado."));
    else toast.error(t("Não foi possível copiar — selecione e copie manualmente."));
  }

  return (
    <section className="rounded-lg border bg-surface" data-testid={`grupo-${g.nome}`}>
      <div className="flex flex-wrap items-start justify-between gap-3 border-b p-4">
        <div className="min-w-0">
          <h2 className="font-semibold">{g.nome}</h2>
          <div className="mt-1 flex flex-wrap gap-1">
            <Badge variant={g.ativo ? "success" : "warning"}>
              {t(g.ativo ? "Rotação ligada" : "Rotação desligada: tudo no principal")}
            </Badge>
            {g.ativo && (
              <Badge variant="neutral">
                {t(g.modo === "igual" ? "Um para cada, em ordem" : "Por percentual")}
              </Badge>
            )}
            {g.auto_incluir && g.setor && (
              <Badge variant="neutral">
                {t("Número novo entra sozinho")}: {g.setor}
              </Badge>
            )}
            {g.ativo && g.fixar_dias > 0 && (
              <Badge variant="neutral">
                {t("Quem volta fala com o mesmo número")}: {g.fixar_dias}{" "}
                {t(g.fixar_dias === 1 ? "dia" : "dias")}
              </Badge>
            )}
            {!g.pular_caidos && (
              <Badge variant="warning">{t("Desconectado continua recebendo")}</Badge>
            )}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={!meu}
            onClick={() => onAbrir({ tipo: "teste", grupo: g })}
          >
            {t("Testar rotatividade")}
          </Button>
          {meu && (
            <>
              <Button
                variant="outline"
                size="sm"
                onClick={() => onAbrir({ tipo: "numero", grupo: g })}
              >
                {t("Adicionar número")}
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => onAbrir({ tipo: "grupo", grupo: g })}
              >
                {t("Configurar")}
              </Button>
            </>
          )}
        </div>
      </div>

      <div className="overflow-x-auto">
        <Table className="min-w-[860px]">
          <TableHeader>
            <TableRow>
              <TableHead>{t("Número")}</TableHead>
              <TableHead>{t("Status")}</TableHead>
              <TableHead className="text-right">{t("Cliques")}</TableHead>
              <TableHead className="w-44">{t("Distribuição")}</TableHead>
              <TableHead>{t("Último clique")}</TableHead>
              <TableHead>{t("Rotação")}</TableHead>
              {meu && <TableHead className="text-right">{t("Ações")}</TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody>
            {g.numeros.map((x, i) => {
              const parte = recebidos > 0 ? (x.cliques / recebidos) * 100 : 0;
              const previsto = Math.round(esperada.get(x.membro_id) ?? 0);
              return (
                <TableRow key={x.membro_id}>
                  <TableCell>
                    <span className="font-medium">
                      {i + 1}º · {nomeDoNumero(x, t)}
                    </span>
                    {x.principal && (
                      <Badge variant="neutral" className="ml-2">
                        {t("Principal")}
                      </Badge>
                    )}
                    {x.nome && x.telefone && (
                      <span className="block text-xs text-muted-foreground">
                        {telefoneLegivel(x.telefone)}
                      </span>
                    )}
                  </TableCell>
                  <TableCell>
                    {x.numero_id ? (
                      <Badge variant={x.conectado ? "success" : "error"}>
                        {t(x.conectado ? "Conectado" : "Desconectado")}
                      </Badge>
                    ) : (
                      <Badge variant="neutral">{t("Externo, sem verificação")}</Badge>
                    )}
                    {x.pausado && (
                      <Badge variant="warning" className="ml-1">
                        {t("Pausado")}
                      </Badge>
                    )}
                    {x.numero_id && !x.conectado && x.desde && (
                      <span className="block text-xs text-muted-foreground">
                        {haQuanto(x.desde, agora, t)}
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    <strong>{x.cliques.toLocaleString(idioma)}</strong>
                    <span className="block text-xs text-muted-foreground">
                      {x.hoje.toLocaleString(idioma)} {t("hoje")}
                    </span>
                  </TableCell>
                  <TableCell>
                    <div className="h-2 rounded-r-sm bg-surface-elevated" aria-hidden>
                      <div className="h-2 rounded-r-sm bg-accent" style={{ width: `${parte}%` }} />
                    </div>
                    <span className="text-xs text-muted-foreground">
                      {Math.round(parte)}% {t("dos cliques")} · {t("agora recebe")} {previsto}%
                    </span>
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    {haQuanto(x.ultimo, agora, t)}
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap gap-1">
                      {x.membro_id === g.proximo_membro_id && (
                        <Badge variant="default">{t("Próximo")}</Badge>
                      )}
                      {x.membro_id === g.ultimo_membro_id && (
                        <Badge variant="neutral">{t("Recebeu o último")}</Badge>
                      )}
                    </div>
                    <span className="text-xs text-muted-foreground">
                      {t(x.motivo ? MOTIVO_DE_ESTAR_FORA[x.motivo] : "Na fila")}
                    </span>
                  </TableCell>
                  {meu && (
                    <TableCell className="text-right">
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={gravando}
                            aria-label={`${t("Ações")}: ${nomeDoNumero(x, t)}`}
                          >
                            ⋯
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          {x.numero_id && !x.conectado && (
                            <DropdownMenuItem asChild>
                              <Link href={`/app/connections?qr=${x.numero_id}`}>
                                {t("Reconectar por QR")}
                              </Link>
                            </DropdownMenuItem>
                          )}
                          {x.telefone && (
                            <DropdownMenuItem
                              onSelect={() =>
                                gravar(
                                  () => pausarNumeroDoRodizio(x.telefone!, !x.pausado),
                                  x.pausado ? t("Número reativado.") : t("Número pausado."),
                                )
                              }
                            >
                              {t(x.pausado ? "Reativar" : "Pausar")}
                            </DropdownMenuItem>
                          )}
                          {!x.principal && (
                            <DropdownMenuItem
                              onSelect={() => mudar({ tipo: "principal", membro: x.membro_id })}
                            >
                              {t("Definir como principal")}
                            </DropdownMenuItem>
                          )}
                          {i > 0 && (
                            <DropdownMenuItem onSelect={() => mover(i, -1)}>
                              {t("Subir na ordem")}
                            </DropdownMenuItem>
                          )}
                          {i < g.numeros.length - 1 && (
                            <DropdownMenuItem onSelect={() => mover(i, 1)}>
                              {t("Descer na ordem")}
                            </DropdownMenuItem>
                          )}
                          <DropdownMenuItem onSelect={() => remover(x)}>
                            {t("Tirar do grupo")}
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </TableCell>
                  )}
                </TableRow>
              );
            })}
            {g.numeros.length === 0 && (
              <TableRow>
                <TableCell colSpan={7} className="text-muted-foreground">
                  {t("Nenhum número neste grupo. Quem clica vê a página de contingência.")}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>

      <details className="border-t p-4 text-sm">
        <summary className="cursor-pointer">
          {t("Links públicos deste grupo")} ({g.links.length})
        </summary>
        <ul className="mt-2 space-y-1">
          {g.links.map((l) => (
            <li key={l.id} className="flex items-center gap-2">
              <code className="min-w-0 flex-1 truncate text-xs">
                {origin}/r/{l.slug}
              </code>
              {!l.ativo && <Badge variant="neutral">{t("Desativado")}</Badge>}
              <Button variant="ghost" size="sm" onClick={() => copiar(l.slug)}>
                {t("Copiar")}
              </Button>
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}
