"use client";
/**
 * Criar campanha (PRD §8).
 *
 * ═══ Por que SEÇÕES e não um wizard de cinco passos ═══
 *
 * O PRD recomenda o wizard; a ordem das perguntas aqui é a mesma dele
 * (Informações → Público → Mensagem → Entrega), mas numa página só. O wizard
 * acrescentaria estado de passo, navegação entre passos e rascunho parcial
 * gravado a cada etapa — máquina para um formulário que cabe numa tela. O que
 * ele daria de útil, que é não deixar apertar "enviar" antes de conferir, já
 * existe: criar uma campanha cria um RASCUNHO, e preparar/testar/iniciar são
 * ações da tela de detalhe, cada uma com sua confirmação.
 *
 * A prévia do público fica ao lado do filtro, e não depois: o número que o
 * operador precisa ver antes de apertar é "quantas pessoas isto pega".
 */
import { NativeSelect } from "@/components/ui/native-select";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";

import { CartaoDaMensagem } from "@/components/campanhas/CartaoDaMensagem";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useCriarCampanha, usePreviaDaAudiencia } from "@/hooks/campanhas/useCampanhas";
import { useModeloDaCampanha } from "@/hooks/campanhas/useModeloDaCampanha";
import { channelLabel, useChannelSessions } from "@/hooks/channels/useChannelSessions";
import { useDepoisDeMontar } from "@/hooks/ui/useDepoisDeMontar";
import { ImportContactsDialog } from "@/components/contacts/ImportContactsDialog";
import {
  acrescentarEtiqueta,
  etiquetaDaLeva as gerarEtiquetaDaLeva,
} from "@/lib/campanhas/leva-da-planilha";
import { useT } from "@/hooks/i18n/useT";
import { JanelaDeEnvio, janelaIncompleta } from "../_components/JanelaDeEnvio";
import { AvisoDeEtiquetasDesconhecidas } from "../_components/AvisoDeEtiquetasDesconhecidas";
import { EtiquetasDoPublico, etiquetasDoFiltro } from "../_components/EtiquetasDoPublico";
import {
  useAgentesPublicados,
  useEtapas,
  useFunis,
} from "@/hooks/campanhas/useDestinoDaCampanha";
import { VARIAVEIS_DA_CAMPANHA, DESCRICAO_DA_VARIAVEL } from "@/lib/campanhas/renderizador";
import {
  canalExigeTemplate,
  mensagemPronta,
  payloadDaMensagem,
  type ModeloEscolhido,
} from "@/lib/campanhas/template-da-campanha";

export function NovaCampanha() {
  const t = useT();
  const router = useRouter();
  // A lista de números vem por react-query e o SSR nunca a tem; o shell
  // (`ConnectionHealthDot`) busca a mesma consulta antes de esta página
  // hidratar. Quando ela chegava primeiro, as `<option>` nasciam num render
  // comparado com um HTML só com "Escolha um número" (React #418) — o mesmo
  // caso do seletor do Inbox (#6697). Ver `hooks/ui/useDepoisDeMontar.ts`.
  const depoisDeMontar = useDepoisDeMontar();
  const sessoes = useChannelSessions();
  const listaDeCanais = depoisDeMontar ? sessoes.data : undefined;
  const canais = { data: listaDeCanais };
  const criar = useCriarCampanha();
  const consulta = usePreviaDaAudiencia();

  const [nome, setNome] = useState("");
  const [canal, setCanal] = useState("");
  const [baseLegal, setBaseLegal] = useState<"consent" | "legitimate_interest">("consent");
  const [liaRef, setLiaRef] = useState("");
  const [comAlgumaTag, setComAlgumaTag] = useState("");
  // O texto AINDA digitado nos campos de etiquetas, sem Enter: conta na prévia e
  // no salvar, como o `<Input>` antigo em que o valor do campo era o filtro.
  const [pendenteComAlgumaTag, setPendenteComAlgumaTag] = useState<string | null>(null);
  /**
   * #5649 — a planilha de fora entra pela porta da importação de Contatos e
   * deixa em cada contato uma etiqueta única da leva; é por ela que o público
   * desta campanha é recortado. O estado fica aqui porque a leva é DA TELA: a
   * mesma etiqueta vale para todas as planilhas que a pessoa subir enquanto
   * monta esta campanha, e o resumo conta quem entrou.
   */
  const [planilhaAberta, setPlanilhaAberta] = useState(false);
  const [etiquetaDaLeva, setEtiquetaDaLeva] = useState("");
  // #6227 (oficial 1.153) — o resumo da leva mostra QUEM ENTROU na lista (ganharam a
  // etiqueta dela), e não só os contatos criados.
  const [leva, setLeva] = useState<{
    importados: number;
    jaExistiam: number;
    entraramNaLista: number;
  } | null>(null);
  const [semTags, setSemTags] = useState("");
  const [pendenteSemTags, setPendenteSemTags] = useState<string | null>(null);
  const [semInteracao, setSemInteracao] = useState("");
  const [limite, setLimite] = useState("100");
  const [texto, setTexto] = useState("");
  const [modelo, setModelo] = useState<ModeloEscolhido | null>(null);
  const [slotMap, setSlotMap] = useState<Record<string, string>>({});
  const [intervalo, setIntervalo] = useState("");
  const [intervaloMax, setIntervaloMax] = useState("");
  const [janela, setJanela] = useState({ inicio: "", fim: "" });
  const [tetoDiario, setTetoDiario] = useState("");
  const [tetoHorario, setTetoHorario] = useState("");
  const [extras, setExtras] = useState<string[]>([]);
  const [funil, setFunil] = useState("");
  const [etapa, setEtapa] = useState("");
  const [agente, setAgente] = useState("");
  const [funilDoPublico, setFunilDoPublico] = useState("");
  const [etapaDoPublico, setEtapaDoPublico] = useState("");

  const funis = useFunis();
  const etapas = useEtapas(funil || null);
  const etapasDoPublico = useEtapas(funilDoPublico || null);
  const agentes = useAgentesPublicados();

  // O NÚMERO decide o tipo de mensagem — pela capacidade do canal, nunca pelo
  // nome dele. `null` (número ainda não escolhido) mostra o texto, como hoje.
  const exigeTemplateDe = (id: string) => canalExigeTemplate((listaDeCanais ?? []).find((c) => c.id === id)?.provider);
  const exigeTemplate = exigeTemplateDe(canal);
  const modeloDaCampanha = useModeloDaCampanha(exigeTemplate ? canal : null, modelo);
  const mensagem = { texto, modelo, slotMap };

  const filtro = useMemo(
    () => ({
      com_alguma_tag: etiquetasDoFiltro(comAlgumaTag, pendenteComAlgumaTag),
      sem_tags: etiquetasDoFiltro(semTags, pendenteSemTags),
      sem_interacao_ha_dias: semInteracao ? Number(semInteracao) : null,
      funis: funilDoPublico ? [funilDoPublico] : [],
      etapas: etapaDoPublico ? [etapaDoPublico] : [],
      limite: Number(limite) || 100,
    }),
    [comAlgumaTag, semTags, pendenteComAlgumaTag, pendenteSemTags, semInteracao, funilDoPublico, etapaDoPublico, limite],
  );

  const temCriterio =
    filtro.com_alguma_tag.length > 0 ||
    filtro.sem_tags.length > 0 ||
    filtro.funis.length > 0 ||
    filtro.etapas.length > 0 ||
    filtro.sem_interacao_ha_dias !== null;

  const podeSalvar =
    !janelaIncompleta(janela) &&
    nome.trim() !== "" &&
    canal !== "" &&
    mensagemPronta(mensagem, exigeTemplate, modeloDaCampanha.preencher) &&
    temCriterio &&
    (baseLegal !== "legitimate_interest" || liaRef.trim() !== "");

  /**
   * #5649 — abre o MESMO diálogo de Contatos › Importar CSV, com a etiqueta da
   * leva. A etiqueta nasce uma vez por tela: subir uma segunda planilha soma
   * contatos à mesma lista, em vez de trocar o recorte e deixar de fora quem já
   * tinha entrado.
   */
  function abrirPlanilha() {
    setEtiquetaDaLeva((atual) => atual || gerarEtiquetaDaLeva());
    setPlanilhaAberta(true);
  }

  function aoImportarDaLeva(d: {
    importados: number;
    jaExistiam: number;
    entraramNaLista: number;
    etiqueta: string | null;
  }) {
    setLeva({ importados: d.importados, jaExistiam: d.jaExistiam, entraramNaLista: d.entraramNaLista });
    // Mesmo uma leva sem contato novo pode etiquetar quem já existia (oficial 1.153).
    consulta.reset();
    const tag = d.etiqueta ?? etiquetaDaLeva;
    // O público passa a ser a leva; o que a pessoa já tinha digitado continua
    // valendo (a lista é a UNIÃO dos critérios, então a etiqueta só acrescenta).
    if (tag) setComAlgumaTag((atual) => acrescentarEtiqueta(atual, tag));
  }

  // A prévia vale só para o pedido que a produziu (oficial 1.153, b4fe2fd8ab): mudou o
  // público ou a mensagem, a contagem antiga some em vez de enganar.
  const pedidoDaPrevia = useMemo(
    () => ({
      audience_filter: filtro,
      message_body: texto,
      ...(exigeTemplate ? { message_mode: "template" as const, template_slot_map: slotMap } : {}),
    }),
    [filtro, texto, exigeTemplate, slotMap],
  );
  const previa =
    consulta.variables && consulta.variables !== pedidoDaPrevia
      ? { isPending: false, data: undefined, reset: consulta.reset }
      : consulta;

  async function salvar() {
    let criada: Awaited<ReturnType<typeof criar.mutateAsync>>;
    try {
      criada = await criar.mutateAsync({
      name: nome.trim(),
      channel_session_id: canal,
      ...payloadDaMensagem(mensagem, exigeTemplate),
      base_legal: baseLegal,
      lia_ref: liaRef.trim() || null,
      audience_filter: filtro,
      intervalo_segundos: intervalo ? Number(intervalo) : null,
      intervalo_max_segundos: intervalo && intervaloMax ? Number(intervaloMax) : null,
      janela_inicio_hora: janela.inicio ? Number(janela.inicio) : null,
      janela_fim_hora: janela.fim ? Number(janela.fim) : null,
      teto_diario: tetoDiario ? Number(tetoDiario) : null,
      teto_horario: tetoHorario ? Number(tetoHorario) : null,
      channel_session_ids: extras,
      pipeline_id: funil || null,
      stage_id: etapa || null,
      agent_id: agente || null,
    });
    } catch {
      // A recusa já aparece na tela pelo onError do hook; aqui ela só não escapa
      // como rejeição não tratada (oficial 1.153, #6378).
      return;
    }
    router.push(`/app/campaigns/${criada.id}`);
  }

  return (
    <div className="mx-auto max-w-3xl space-y-4 p-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">{t("Nova campanha")}</h1>
        <p className="text-sm text-muted-foreground">
          {t("Isto cria um rascunho. Nada é enviado antes de você preparar a lista e iniciar.")}
        </p>
      </header>

      <Card className="space-y-4 p-4">
        <h2 className="font-medium">{t("Informações")}</h2>
        <div className="space-y-2">
          <Label htmlFor="nome">{t("Nome da campanha")}</Label>
          <Input
            id="nome"
            value={nome}
            onChange={(e) => setNome(e.target.value)}
            placeholder={t("Ex.: Reativação de clientes parados")}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="canal">{t("Enviar pelo número")}</Label>
          <NativeSelect
            id="canal"
            value={canal}
            onChange={(e) => {
              const novo = e.target.value;
              setCanal(novo);
              // Template é do NÚMERO: trocou o número, a escolha anterior não vale.
              setModelo(null);
              setSlotMap({});
              // E o rodízio não mistura tipos: extra marcado de outro tipo sai junto
              // (a lista abaixo o esconde; sem isto ele seguiria no envio e o
              // servidor recusaria a campanha por números misturados).
              const tipo = exigeTemplateDe(novo);
              // Número por template: a prévia (contagem e exemplo) era do número de antes.
              if (exigeTemplate || tipo) previa.reset();
              if (tipo !== null) setExtras((atual) => atual.filter((id) => exigeTemplateDe(id) === tipo));
            }}
          >
            <option value="">{t("Escolha um número")}</option>
            {(canais.data ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {channelLabel(c, t)}
              </option>
            ))}
          </NativeSelect>
          {canais.data?.length === 0 && (
            <p className="text-sm text-warning-fg">
              {t("Nenhum número conectado. Conecte um em Conexões antes de criar a campanha.")}
            </p>
          )}
        </div>

        {(canais.data ?? []).length > 1 && (
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">{t("Falar também por estes números")}</legend>
            <p className="text-sm text-muted-foreground">
              {t(
                "A campanha reveza entre os números marcados, escolhendo a cada envio o que tem mais folga no teto do dia. Quem já conversa com você por um deles recebe por esse mesmo, para não chegar de um número desconhecido.",
              )}
            </p>
            {(canais.data ?? [])
              .filter((c) => c.id !== canal && (exigeTemplate === null || canalExigeTemplate(c.provider) === exigeTemplate))
              .map((c) => (
                <label key={c.id} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={extras.includes(c.id)}
                    onChange={(e) =>
                      setExtras((atual) =>
                        e.target.checked ? [...atual, c.id] : atual.filter((id) => id !== c.id),
                      )
                    }
                  />
                  {channelLabel(c, t)}
                </label>
              ))}
            {extras.length > 0 && (
              <p className="text-sm text-muted-foreground">
                {t(
                  "Atenção: o intervalo e os tetos da CAMPANHA somam todos os números. Para o rodízio aumentar o volume, deixe o ritmo da campanha em branco e cada número usa o dele.",
                )}
              </p>
            )}
          </fieldset>
        )}
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">{t("Base legal do envio")}</legend>
          <p className="text-sm text-muted-foreground">
            {t(
              "Quem recebe pode perguntar por que recebeu, e a resposta precisa existir antes do envio.",
            )}
          </p>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="base-legal"
              value="consent"
              checked={baseLegal === "consent"}
              onChange={() => setBaseLegal("consent")}
            />
            {t("Consentimento — estas pessoas pediram para receber")}
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="base-legal"
              value="legitimate_interest"
              checked={baseLegal === "legitimate_interest"}
              onChange={() => setBaseLegal("legitimate_interest")}
            />
            {t("Interesse legítimo — com avaliação (LIA) registrada")}
          </label>
          {baseLegal === "legitimate_interest" && (
            <div className="space-y-2">
              <Label htmlFor="lia">{t("Referência da avaliação (LIA)")}</Label>
              <Input
                id="lia"
                value={liaRef}
                onChange={(e) => setLiaRef(e.target.value)}
                placeholder={t("Ex.: LIA-2026-01")}
              />
            </div>
          )}
        </fieldset>
      </Card>

      <Card className="space-y-4 p-4">
        <h2 className="font-medium">{t("Público")}</h2>
        <p className="text-sm text-muted-foreground">
          {t("Escolha pelo menos um critério — uma lista sem recorte ninguém confere antes de apertar.")}
        </p>
        <div
          className="space-y-2 rounded-md border border-border bg-surface p-3"
          data-testid="planilha-na-campanha"
        >
          <p className="text-sm font-medium">{t("Lista de fora? Suba a planilha aqui")}</p>
          <p className="text-sm text-muted-foreground">
            {t(
              "O CSV entra pela mesma importação de Contatos — mesma validação, telefone normalizado, sem repetir quem já existe — e estes contatos passam a ser a lista desta campanha.",
            )}
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" variant="outline" onClick={abrirPlanilha}>
              {t("Carregar planilha CSV")}
            </Button>
            {etiquetaDaLeva && (
              <span className="text-xs text-muted-foreground">
                {t("Etiqueta desta lista:")}{" "}
                <code className="rounded-sm bg-bg px-1 py-0.5 font-mono text-xs">
                  {etiquetaDaLeva}
                </code>
              </span>
            )}
          </div>
          {leva && (
            <p className="text-sm" data-testid="resumo-da-planilha">
              <strong>{leva.entraramNaLista}</strong>{" "}
              {t("contatos desta planilha entraram nesta lista")}
              {leva.jaExistiam > 0
                ? ` · ${leva.jaExistiam} ${t("já existiam no CRM e não entraram por esta lista")}`
                : ""}
            </p>
          )}
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="com-tags">{t("Com alguma destas etiquetas")}</Label>
            <EtiquetasDoPublico
              id="com-tags"
              value={comAlgumaTag}
              onChange={setComAlgumaTag}
              onPendente={setPendenteComAlgumaTag}
              rotulo={t("Com alguma destas etiquetas")}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="sem-tags">{t("Sem nenhuma destas etiquetas")}</Label>
            <EtiquetasDoPublico
              id="sem-tags"
              value={semTags}
              onChange={setSemTags}
              onPendente={setPendenteSemTags}
              rotulo={t("Sem nenhuma destas etiquetas")}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="silencio">{t("Sem falar com a gente há (dias)")}</Label>
            <Input
              id="silencio"
              type="number"
              min={1}
              value={semInteracao}
              onChange={(e) => setSemInteracao(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="pub-funil">{t("Com negócio no funil")}</Label>
            <NativeSelect
              id="pub-funil"
              value={funilDoPublico}
              onChange={(e) => {
                setFunilDoPublico(e.target.value);
                setEtapaDoPublico("");
              }}
            >
              <option value="">{t("Qualquer um")}</option>
              {(funis.data ?? []).map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="space-y-2">
            <Label htmlFor="pub-etapa">{t("Na etapa")}</Label>
            <NativeSelect
              id="pub-etapa"
              value={etapaDoPublico}
              onChange={(e) => setEtapaDoPublico(e.target.value)}
              disabled={!funilDoPublico}
            >
              <option value="">{t("Qualquer etapa")}</option>
              {(etapasDoPublico.data ?? []).map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="space-y-2">
            <Label htmlFor="limite">{t("Máximo de contatos nesta campanha")}</Label>
            <Input
              id="limite"
              type="number"
              min={1}
              max={5000}
              value={limite}
              onChange={(e) => setLimite(e.target.value)}
            />
          </div>
        </div>
        <AvisoDeEtiquetasDesconhecidas
          comAlgumaTag={comAlgumaTag}
          semTags={semTags}
          comAlgumaTagPendente={pendenteComAlgumaTag}
          semTagsPendente={pendenteSemTags}
        />
        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="button"
            variant="outline"
            disabled={!temCriterio || previa.isPending}
            onClick={() => consulta.mutate(pedidoDaPrevia)}
          >
            {previa.isPending ? t("Contando…") : t("Ver quantas pessoas")}
          </Button>
          {previa.data && (
            <p className="text-sm">
              <strong>{previa.data.elegiveis}</strong> {t("podem receber")}
              {previa.data.excluidos > 0
                ? ` · ${previa.data.excluidos} ${t("ficam de fora")}`
                : ""}
            </p>
          )}
        </div>
        {previa.data && previa.data.excluidos > 0 && (
          <ul className="space-y-1 text-sm text-muted-foreground">
            {Object.entries(previa.data.motivos).map(([motivo, quantos]) => (
              <li key={motivo}>
                {quantos} — {t(previa.data!.legenda[motivo] ?? motivo)}
              </li>
            ))}
          </ul>
        )}
        {previa.data?.truncado && (
          <p className="text-sm text-amber-600">
            {t(
              "O recorte bateu o teto de 20.000 negócios desta prévia — a lista pode estar incompleta. Refine o filtro para ver o todo.",
            )}
          </p>
        )}
      </Card>

      <CartaoDaMensagem
        exigeTemplate={exigeTemplate}
        canal={canal}
        mensagem={mensagem}
        onChange={(v) => {
          setModelo(v.modelo);
          setSlotMap(v.slotMap);
          // O exemplo da prévia foi resolvido para o template e o mapa de ANTES:
          // descartar, para a tela não mostrar um valor que não é o que vai sair.
          previa.reset();
        }}
        exemplo={previa.data?.exemplo ?? null}
        textoLivre={
          <>
            <Textarea
              rows={6}
              value={texto}
              onChange={(e) => setTexto(e.target.value)}
              placeholder={t("Escreva como você falaria com uma pessoa só.")}
              aria-label={t("Texto da mensagem")}
            />
            <div className="space-y-1 text-sm text-muted-foreground">
              <p>{t("Você pode usar:")}</p>
              <ul className="space-y-1">
                {VARIAVEIS_DA_CAMPANHA.map((v) => (
                  <li key={v}>
                    <button
                      type="button"
                      className="rounded-md bg-surface-elevated px-1 font-mono text-xs"
                      onClick={() => setTexto((atual) => `${atual}{{${v}}}`)}
                    >
                      {`{{${v}}}`}
                    </button>{" "}
                    — {t(DESCRICAO_DA_VARIAVEL[v])}
                  </li>
                ))}
              </ul>
              <p>
                {t(
                  "Quem não tiver o dado que a mensagem usa fica de fora, com o motivo na lista — mensagem com buraco não sai.",
                )}
              </p>
            </div>
          </>
        }
      />

      <Card className="space-y-4 p-4">
        <h2 className="font-medium">{t("Quem responder")}</h2>
        <p className="text-sm text-muted-foreground">
          {t("Em branco, tudo segue como hoje: o card nasce no funil do número e quem atende é o agente publicado nele.")}
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="funil">{t("Vira card no funil")}</Label>
            <NativeSelect
              id="funil"
              value={funil}
              onChange={(e) => {
                setFunil(e.target.value);
                setEtapa("");
              }}
            >
              <option value="">{t("Funil do número (padrão)")}</option>
              {(funis.data ?? []).map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="space-y-2">
            <Label htmlFor="etapa">{t("Na etapa")}</Label>
            <NativeSelect
              id="etapa"
              value={etapa}
              onChange={(e) => setEtapa(e.target.value)}
              disabled={!funil}
            >
              <option value="">{t("Primeira etapa do funil")}</option>
              {(etapas.data ?? [])
                .filter((e) => !e.is_won && !e.is_lost)
                .map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}
                  </option>
                ))}
            </NativeSelect>
          </div>
        </div>
        <div className="space-y-2">
          <Label htmlFor="agente">{t("Quem atende a resposta")}</Label>
          <NativeSelect
            id="agente"
            value={agente}
            onChange={(e) => setAgente(e.target.value)}
          >
            <option value="">{t("Agente publicado no número (padrão)")}</option>
            {(agentes.data ?? []).map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </NativeSelect>
          <p className="text-sm text-muted-foreground">
            {t("Vale só para conversas que nascem desta campanha: quem já falava com você continua com quem o atendia. Quem aborda precisa saber dizer de onde veio o contato — essa resposta tem de estar no material do agente escolhido.")}
          </p>
        </div>
      </Card>

      <Card className="space-y-4 p-4">
        <h2 className="font-medium">{t("Ritmo desta campanha")}</h2>
        <p className="text-sm text-muted-foreground">
          {t(
            "Em branco, vale o ritmo do número (Conexões › Proteção de envio). O que você puser aqui só pode deixar mais devagar.",
          )}
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="intervalo">{t("Intervalo mínimo entre mensagens (segundos)")}</Label>
            <Input
              id="intervalo"
              type="number"
              min={1}
              value={intervalo}
              onChange={(e) => setIntervalo(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="intervalo-max">{t("Intervalo máximo (segundos, opcional)")}</Label>
            <Input
              id="intervalo-max"
              type="number"
              min={1}
              value={intervaloMax}
              onChange={(e) => setIntervaloMax(e.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              {t("Com o máximo, cada envio espera um tempo entre o mínimo e o máximo, para a lista não sair em ritmo de metrônomo. Em branco, a espera é sempre o mínimo.")}
            </p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="teto">{t("Máximo por dia")}</Label>
            <Input
              id="teto"
              type="number"
              min={1}
              value={tetoDiario}
              onChange={(e) => setTetoDiario(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="teto-hora">{t("Máximo por hora")}</Label>
            <Input
              id="teto-hora"
              type="number"
              min={1}
              value={tetoHorario}
              onChange={(e) => setTetoHorario(e.target.value)}
            />
          </div>
          <JanelaDeEnvio prefixo="janela" valor={janela} onChange={setJanela} />
        </div>
      </Card>

      {planilhaAberta && <ImportContactsDialog
        open={planilhaAberta}
        onOpenChange={setPlanilhaAberta}
        etiquetaDaLeva={etiquetaDaLeva || undefined}
        aoImportar={aoImportarDaLeva}
      />}

      <div className="flex items-center justify-end gap-2">
        <Button variant="outline" onClick={() => router.push("/app/campaigns")}>
          {t("Cancelar")}
        </Button>
        <Button disabled={!podeSalvar || criar.isPending} onClick={() => void salvar()}>
          {criar.isPending ? t("Salvando…") : t("Salvar rascunho")}
        </Button>
      </div>
    </div>
  );
}
