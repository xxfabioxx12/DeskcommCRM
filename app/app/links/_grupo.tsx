"use client";

// Os diálogos de um grupo de rotação (fork NODZ): configurar, pôr número e testar.
import { useEffect, useState } from "react";
import { toast } from "sonner";

import {
  mudarNumerosDoGrupo,
  salvarGrupoDeRotacao,
  testarRotacao,
} from "@/app/actions/settings/gruposDeRotacao";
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
import { CONTINGENCIA_PADRAO } from "@/lib/plataformas-de-anuncio/rastreio/contingencia";
import type { NumeroDoCrm } from "@/lib/plataformas-de-anuncio/rastreio/numeros-do-rodizio";
import type { GrupoDaRotacao, GrupoInput } from "@/lib/plataformas-de-anuncio/rastreio/rotacao";
import { lerAvulsos } from "@/lib/plataformas-de-anuncio/rastreio/telefone-avulso";
import { nomeDoNumero, SELETOR, type Tradutor } from "./_comum";
import { useGravar } from "./_gravar";

interface Comum {
  onFechar: () => void;
  onMudou: () => void;
  t: Tradutor;
}

function Opcao({
  marcado,
  onMudar,
  titulo,
  ajuda,
}: {
  marcado: boolean;
  onMudar: (v: boolean) => void;
  titulo: string;
  ajuda: string;
}) {
  return (
    <label className="flex items-start gap-2 text-sm">
      <input
        type="checkbox"
        className="mt-1"
        checked={marcado}
        onChange={(e) => onMudar(e.target.checked)}
      />
      <span>
        {titulo}
        <span className="block text-xs text-muted-foreground">{ajuda}</span>
      </span>
    </label>
  );
}

export function DialogoDoGrupo({
  grupo,
  setores,
  onFechar,
  onMudou,
  t,
}: Comum & {
  /** `null` = grupo novo. */
  grupo: GrupoDaRotacao | null;
  setores: string[];
}) {
  const { gravando, gravar } = useGravar(t, onMudou);
  const [form, setForm] = useState<GrupoInput>({
    id: grupo?.id,
    nome: grupo?.nome ?? "",
    setor: grupo?.setor ?? null,
    ativo: grupo?.ativo ?? true,
    modo: grupo?.modo ?? "igual",
    auto_incluir: grupo?.auto_incluir ?? true,
    pular_caidos: grupo?.pular_caidos ?? true,
    fixar_dias: grupo?.fixar_dias ?? 30,
    contingencia_titulo: grupo?.contingencia_titulo ?? null,
    contingencia_mensagem: grupo?.contingencia_mensagem ?? null,
    contingencia_rotulo: grupo?.contingencia_rotulo ?? null,
    contingencia_url: grupo?.contingencia_url ?? null,
  });
  const [pesos, setPesos] = useState<Record<string, number>>(() =>
    Object.fromEntries((grupo?.numeros ?? []).map((n) => [n.membro_id, n.peso])),
  );
  const soma = Object.values(pesos).reduce((s, v) => s + v, 0);

  function salvar() {
    gravar(
      async () => {
        const r = await salvarGrupoDeRotacao(form);
        if (!r.ok || !grupo || form.modo !== "ponderado" || grupo.numeros.length === 0) return r;
        return mudarNumerosDoGrupo(grupo.id, {
          tipo: "pesos",
          pesos: Object.entries(pesos).map(([membro, peso]) => ({ membro, peso })),
        });
      },
      t("Grupo salvo."),
      onFechar,
    );
  }

  return (
    <Dialog open onOpenChange={(aberto) => !aberto && onFechar()}>
      <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{grupo ? grupo.nome : t("Novo grupo")}</DialogTitle>
          <DialogDescription>
            {t("Todos os links do grupo dividem a mesma fila de números.")}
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
            <Label htmlFor="grupo-nome">{t("Nome")}</Label>
            <Input
              id="grupo-nome"
              required
              maxLength={60}
              value={form.nome}
              onChange={(e) => setForm({ ...form, nome: e.target.value })}
            />
          </div>
          <div>
            <Label htmlFor="grupo-setor">{t("Setor dos números")}</Label>
            <Input
              id="grupo-setor"
              maxLength={40}
              list="grupo-setores"
              value={form.setor ?? ""}
              onChange={(e) => setForm({ ...form, setor: e.target.value || null })}
            />
            <datalist id="grupo-setores">
              {setores.map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
            <p className="mt-1 text-xs text-muted-foreground">
              {t(
                "É o começo do nome da conexão: em “Comercial · 1509”, o setor é Comercial. Grupos de setores diferentes não se misturam.",
              )}
            </p>
          </div>
          <Opcao
            marcado={form.auto_incluir}
            onMudar={(v) => setForm({ ...form, auto_incluir: v })}
            titulo={t("Incluir número novo sozinho")}
            ajuda={t("Quem for conectado por QR com o nome deste setor entra no fim da fila.")}
          />
          <Opcao
            marcado={form.pular_caidos}
            onMudar={(v) => setForm({ ...form, pular_caidos: v })}
            titulo={t("Tirar da fila o número desconectado")}
            ajuda={t(
              "Ele volta sozinho ao reconectar. Número externo nunca sai: o CRM não sabe se ele caiu.",
            )}
          />
          <Opcao
            marcado={form.ativo}
            onMudar={(v) => setForm({ ...form, ativo: v })}
            titulo={t("Rotação ligada")}
            ajuda={t("Desligada, todos os cliques vão para o número principal.")}
          />
          <div>
            <Label htmlFor="grupo-fixar">{t("Quem volta fala com o mesmo número por")}</Label>
            <select
              id="grupo-fixar"
              className={`${SELETOR} w-full`}
              value={form.fixar_dias}
              onChange={(e) => setForm({ ...form, fixar_dias: Number(e.target.value) })}
            >
              <option value={0}>{t("Não lembrar: sempre o próximo da fila")}</option>
              {[...new Set([1, 7, 30, 90, form.fixar_dias])]
                .filter((d) => d > 0)
                .sort((a, b) => a - b)
                .map((d) => (
                  <option key={d} value={d}>
                    {d} {t(d === 1 ? "dia" : "dias")}
                  </option>
                ))}
            </select>
            <p className="mt-1 text-xs text-muted-foreground">
              {t(
                "Vale no mesmo navegador. Se o número estiver fora da fila, a pessoa vai para o próximo. Para ver a rotação andar, use Testar rotatividade.",
              )}
            </p>
          </div>
          <div>
            <Label htmlFor="grupo-modo">{t("Como distribuir")}</Label>
            <select
              id="grupo-modo"
              className={`${SELETOR} w-full`}
              value={form.modo}
              onChange={(e) => setForm({ ...form, modo: e.target.value as GrupoInput["modo"] })}
            >
              <option value="igual">{t("Um para cada, em ordem (padrão)")}</option>
              <option value="ponderado">{t("Por percentual")}</option>
            </select>
          </div>
          {form.modo === "ponderado" && grupo && (
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">{t("Quanto cada número recebe")}</legend>
              {grupo.numeros.map((n) => (
                <div key={n.membro_id} className="flex items-center gap-2 text-sm">
                  <label htmlFor={`peso-${n.membro_id}`} className="min-w-0 flex-1 truncate">
                    {nomeDoNumero(n, t)}
                  </label>
                  <Input
                    id={`peso-${n.membro_id}`}
                    type="number"
                    className="w-24"
                    min={0}
                    max={1000}
                    value={pesos[n.membro_id] ?? 0}
                    onChange={(e) =>
                      setPesos({
                        ...pesos,
                        [n.membro_id]: Math.max(0, Math.trunc(Number(e.target.value)) || 0),
                      })
                    }
                  />
                  <span className="w-12 text-right tabular-nums">
                    {soma > 0 ? Math.round(((pesos[n.membro_id] ?? 0) / soma) * 100) : 0}%
                  </span>
                </div>
              ))}
              <p className="text-xs text-muted-foreground">
                {t(
                  "Se um número sair, a parte dele é dividida entre os outros na proporção de cada um.",
                )}
              </p>
            </fieldset>
          )}
          <fieldset className="space-y-3 rounded-lg border p-3">
            <legend className="px-1 text-sm font-medium">{t("Página de contingência")}</legend>
            <p className="text-xs text-muted-foreground">
              {t("O que a pessoa vê quando nenhum número está disponível.")}
            </p>
            <div>
              <Label htmlFor="cont-titulo">{t("Título")}</Label>
              <Input
                id="cont-titulo"
                maxLength={120}
                placeholder={CONTINGENCIA_PADRAO.titulo}
                value={form.contingencia_titulo ?? ""}
                onChange={(e) => setForm({ ...form, contingencia_titulo: e.target.value })}
              />
            </div>
            <div>
              <Label htmlFor="cont-mensagem">{t("Mensagem")}</Label>
              <Textarea
                id="cont-mensagem"
                rows={3}
                maxLength={600}
                placeholder={CONTINGENCIA_PADRAO.mensagem}
                value={form.contingencia_mensagem ?? ""}
                onChange={(e) => setForm({ ...form, contingencia_mensagem: e.target.value })}
              />
            </div>
            <div>
              <Label htmlFor="cont-url">{t("Contato alternativo (opcional)")}</Label>
              <Input
                id="cont-url"
                maxLength={2000}
                pattern="(https://|mailto:).+"
                placeholder="https:// ou mailto:"
                value={form.contingencia_url ?? ""}
                onChange={(e) => setForm({ ...form, contingencia_url: e.target.value })}
              />
            </div>
            <div>
              <Label htmlFor="cont-rotulo">{t("Texto do botão")}</Label>
              <Input
                id="cont-rotulo"
                maxLength={60}
                placeholder={CONTINGENCIA_PADRAO.rotulo}
                value={form.contingencia_rotulo ?? ""}
                onChange={(e) => setForm({ ...form, contingencia_rotulo: e.target.value })}
              />
            </div>
          </fieldset>
          <div className="flex gap-2">
            <Button type="submit" disabled={gravando}>
              {t(gravando ? "Salvando…" : "Salvar")}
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

export function DialogoDeNumero({
  grupo,
  numeros,
  onFechar,
  onMudou,
  t,
}: Comum & { grupo: GrupoDaRotacao; numeros: NumeroDoCrm[] }) {
  const { gravando, gravar } = useGravar(t, onMudou);
  const exemplo = useTelefoneExemplo();
  const livres = numeros.filter(
    (n) => n.phone_number && !grupo.numeros.some((x) => x.numero_id === n.id),
  );
  const [chave, setChave] = useState(livres[0]?.id ?? "externo");
  const [texto, setTexto] = useState("");
  const [apelido, setApelido] = useState("");

  function salvar() {
    let escolhido = chave;
    if (chave === "externo") {
      const lido = lerAvulsos(texto);
      if (lido.invalidos.length > 0 || lido.numeros.length !== 1) {
        toast.error(t("Confira o número, com DDD."));
        return;
      }
      escolhido = lido.numeros[0]!;
    }
    gravar(
      () => mudarNumerosDoGrupo(grupo.id, { tipo: "adicionar", chave: escolhido, apelido }),
      t("Número adicionado."),
      onFechar,
    );
  }

  return (
    <Dialog open onOpenChange={(aberto) => !aberto && onFechar()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {t("Adicionar número")}: {grupo.nome}
          </DialogTitle>
          <DialogDescription>{t("Ele entra no fim da fila.")}</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            salvar();
          }}
        >
          <div>
            <Label htmlFor="numero-chave">{t("Número")}</Label>
            <select
              id="numero-chave"
              className={`${SELETOR} w-full`}
              value={chave}
              onChange={(e) => setChave(e.target.value)}
            >
              {livres.map((n) => (
                <option key={n.id} value={n.id}>
                  {[n.display_name, n.phone_number].find(Boolean)}
                  {n.status === "WORKING" ? "" : ` (${t("Desconectado")})`}
                </option>
              ))}
              <option value="externo">{t("Outro número, fora do CRM")}</option>
            </select>
          </div>
          {chave === "externo" && (
            <>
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
                <p className="mt-1 text-xs text-muted-foreground">
                  {t(
                    "Para um WhatsApp que não está conectado ao CRM. Ele recebe os cliques, mas a conversa não aparece aqui.",
                  )}
                </p>
              </div>
              <div>
                <Label htmlFor="numero-apelido">{t("Nome (opcional)")}</Label>
                <Input
                  id="numero-apelido"
                  maxLength={60}
                  value={apelido}
                  onChange={(e) => setApelido(e.target.value)}
                />
              </div>
            </>
          )}
          <div className="flex gap-2">
            <Button type="submit" disabled={gravando}>
              {t(gravando ? "Salvando…" : "Adicionar")}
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

const QUANTOS = 20;

export function DialogoDeTeste({
  grupo,
  onFechar,
  t,
}: {
  grupo: GrupoDaRotacao;
  onFechar: () => void;
  t: Tradutor;
}) {
  const [resposta, setResposta] = useState<Awaited<ReturnType<typeof testarRotacao>> | null>(null);
  useEffect(() => {
    let vivo = true;
    testarRotacao(grupo.id, QUANTOS)
      .catch(() => ({ ok: false as const, error: "Não foi possível testar. Tente novamente." }))
      .then((r) => vivo && setResposta(r));
    return () => {
      vivo = false;
    };
  }, [grupo.id]);
  const nome = (fone: string) => {
    const n = grupo.numeros.find((x) => x.telefone === fone);
    return n ? nomeDoNumero(n, t) : fone;
  };
  const fones = resposta?.ok ? resposta.telefones : [];
  const contagem = [...new Set(fones)].map(
    (f) => [f, fones.filter((x) => x === f).length] as const,
  );

  return (
    <Dialog open onOpenChange={(aberto) => !aberto && onFechar()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {t("Testar rotatividade")}: {grupo.nome}
          </DialogTitle>
          <DialogDescription>
            {t(
              "Para onde iriam os próximos 20 cliques, se nada mudar. Nenhum clique é contado e a fila não anda.",
            )}
          </DialogDescription>
        </DialogHeader>
        {!resposta && <p className="text-sm">{t("Testando…")}</p>}
        {resposta && !resposta.ok && <p role="alert">{t(resposta.error)}</p>}
        {resposta?.ok && fones.length === 0 && (
          <p role="alert">
            {t("Nenhum número disponível. Quem clica vê a página de contingência.")}
          </p>
        )}
        {fones.length > 0 && (
          <div className="space-y-3" data-testid="resultado-do-teste">
            <ul className="space-y-1 text-sm">
              {contagem.map(([f, n]) => (
                <li key={f} className="flex justify-between">
                  <span>{nome(f)}</span>
                  <strong className="tabular-nums">
                    {n} ({Math.round((n / fones.length) * 100)}%)
                  </strong>
                </li>
              ))}
            </ul>
            <ol className="grid grid-cols-1 gap-1 border-t pt-3 text-xs sm:grid-cols-2">
              {fones.map((f, i) => (
                <li key={i}>
                  {i + 1}. {nome(f)}
                </li>
              ))}
            </ol>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
