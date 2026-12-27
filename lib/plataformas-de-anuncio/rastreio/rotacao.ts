/**
 * A rotação vista pela tela (fork NODZ, migration 9029): o que o banco devolve,
 * o que o painel pode mandar gravar e os alertas. Sem banco aqui: a página, as
 * rotas, as ações e os testes usam o mesmo arquivo.
 */
import { z } from "zod";

export interface NumeroDaRotacao {
  membro_id: string;
  /** `null` = número externo, que o CRM não vê se está conectado. */
  numero_id: string | null;
  telefone: string | null;
  nome: string | null;
  ordem: number;
  peso: number;
  principal: boolean;
  conectado: boolean;
  pausado: boolean;
  disponivel: boolean;
  motivo:
    "arquivado" | "sem_telefone" | "repetido" | "pausado" | "desligado" | "desconectado" | null;
  /** Desde quando está no status atual. */
  desde: string | null;
  cliques: number;
  hoje: number;
  dia: number;
  ultimo: string | null;
  entrou_em: string;
}

/** O texto que a tela mostra (passa por `t()`) para quem está fora da fila. */
export const MOTIVO_DE_ESTAR_FORA: Record<NonNullable<NumeroDaRotacao["motivo"]>, string> = {
  arquivado: "Fora: conexão arquivada",
  sem_telefone: "Fora: ainda sem telefone conectado",
  repetido: "Fora: o mesmo telefone já está na fila",
  pausado: "Fora: pausado",
  desligado: "Fora: desligado em Conexões",
  desconectado: "Fora: desconectado, volta sozinho ao reconectar",
};

export interface GrupoDaRotacao {
  id: string;
  nome: string;
  setor: string | null;
  ativo: boolean;
  modo: "igual" | "ponderado";
  auto_incluir: boolean;
  pular_caidos: boolean;
  /** Por quantos dias quem volta fala com o mesmo número (migration 9030). 0 = sempre o próximo. */
  fixar_dias: number;
  contingencia_titulo: string | null;
  contingencia_mensagem: string | null;
  contingencia_rotulo: string | null;
  contingencia_url: string | null;
  ultimo_membro_id: string | null;
  ultimo_em: string | null;
  proximo_membro_id: string | null;
  cliques: number;
  hoje: number;
  contingencias_hoje: number;
  links: { id: string; nome: string; slug: string; ativo: boolean }[];
  numeros: NumeroDaRotacao[];
}

export interface EstadoDaRotacao {
  agora: string;
  total: number;
  hoje: number;
  unicos: number;
  sem_visitante: number;
  zerado_em: string | null;
  recentes: {
    hora: number;
    semana: number;
    primeiro: string | null;
    dia: number;
    dia_no_crm: number;
    dia_conversas: number;
    dia_sem_utm: number;
    falhas: number;
    contingencias: number;
  };
  grupos: GrupoDaRotacao[];
}

const texto = (teto: number) =>
  z
    .string()
    .trim()
    .max(teto)
    .nullable()
    .transform((v) => v || null);

export const grupoSchema = z.object({
  id: z.uuid().optional(),
  nome: z.string().trim().min(1).max(60),
  setor: texto(40),
  ativo: z.boolean(),
  modo: z.enum(["igual", "ponderado"]),
  auto_incluir: z.boolean(),
  pular_caidos: z.boolean(),
  fixar_dias: z.number().int().min(0).max(365),
  contingencia_titulo: texto(120),
  contingencia_mensagem: texto(600),
  contingencia_rotulo: texto(60),
  contingencia_url: texto(2000).refine(
    (v) => v === null || /^(https:\/\/\S+|mailto:[^\s@]+@[^\s@]+)$/.test(v),
  ),
});
export type GrupoInput = z.input<typeof grupoSchema>;

export const TELEFONE = /^[1-9][0-9]{7,14}$/;
export const mudancaDeNumerosSchema = z.discriminatedUnion("tipo", [
  z.object({
    tipo: z.literal("adicionar"),
    /** Conexão do CRM (id) ou telefone de fora, só dígitos. */
    chave: z.union([z.uuid(), z.string().regex(TELEFONE)]),
    apelido: texto(60),
  }),
  z.object({ tipo: z.literal("remover"), membro: z.uuid() }),
  z.object({ tipo: z.literal("principal"), membro: z.uuid() }),
  z.object({ tipo: z.literal("ordem"), membros: z.array(z.uuid()).min(1).max(200) }),
  z.object({
    tipo: z.literal("pesos"),
    pesos: z
      .array(z.object({ membro: z.uuid(), peso: z.number().int().min(0).max(1000) }))
      .max(200),
  }),
]);
export type MudancaDeNumeros = z.input<typeof mudancaDeNumerosSchema>;

export const zeragemSchema = z
  .object({
    escopo: z.enum(["todos", "grupo", "link", "numero"]),
    alvo: z.string().min(1).max(64).nullable(),
    /** De quando contar. `null` = agora. */
    desde: z.iso.datetime({ offset: true }).nullable(),
  })
  .refine((v) => (v.escopo === "todos") === (v.alvo === null));
export type ZeragemInput = z.infer<typeof zeragemSchema>;

export interface Alerta {
  nivel: "atencao" | "critico";
  /** Texto do dicionário; `quem` e `numero` ficam fora dele. */
  texto: string;
  quem?: string;
  desde?: string | null;
}
export type Saude = "normal" | "atencao" | "critico";

const DIA_MS = 86_400_000;
const nomeDe = (n: NumeroDaRotacao) => n.nome ?? (n.telefone ? `…${n.telefone.slice(-4)}` : "—");

/** O que pede atenção agora. Grupo sem link ativo não recebe clique, e não alerta. */
export function alertasDaRotacao(estado: EstadoDaRotacao): Alerta[] {
  const agora = Date.parse(estado.agora);
  const alertas: Alerta[] = [];
  const antigo = (n: NumeroDaRotacao) =>
    agora - Math.max(Date.parse(n.desde ?? "") || 0, Date.parse(n.entrou_em)) > DIA_MS;

  for (const g of estado.grupos.filter((x) => x.links.some((l) => l.ativo))) {
    const bons = g.numeros.filter((n) => n.disponivel);
    if (bons.length === 0)
      alertas.push({
        nivel: "critico",
        texto: g.numeros.some((n) => n.motivo === "desconectado")
          ? "Todos os números estão desconectados. Quem clica vê a página de contingência."
          : "Nenhum número disponível. Quem clica vê a página de contingência.",
        quem: g.nome,
      });
    else if (bons.length === 1 && g.numeros.length > 1)
      alertas.push({
        nivel: "atencao",
        texto: "Só um número disponível: ele recebe todos os cliques.",
        quem: g.nome,
      });
    for (const n of g.numeros.filter((x) => !x.conectado && x.motivo !== "repetido"))
      alertas.push({
        nivel: "atencao",
        texto: "Número desconectado.",
        quem: nomeDe(n),
        desde: n.desde,
      });

    // Só compara quem ficou o dia inteiro na fila: quem voltou agora tem menos cliques mesmo.
    const firmes = bons.filter(antigo);
    const soma = firmes.reduce((s, n) => s + n.dia, 0);
    if (!g.ativo || g.modo !== "igual" || firmes.length < 2 || soma < firmes.length * 4) continue;
    const zerados = firmes.filter((n) => n.dia === 0);
    for (const n of zerados)
      alertas.push({
        nivel: "atencao",
        texto: "Número conectado sem receber cliques há 24 horas.",
        quem: nomeDe(n),
      });
    const valores = firmes.map((n) => n.dia);
    const media = soma / firmes.length;
    if (
      zerados.length === 0 &&
      Math.max(...valores) - Math.min(...valores) > Math.max(3, media * 0.25)
    )
      alertas.push({
        nivel: "atencao",
        texto: "Distribuição desequilibrada nas últimas 24 horas.",
        quem: g.nome,
      });
  }

  const r = estado.recentes;
  if (r.falhas > 0)
    alertas.push({
      nivel: "critico",
      texto: "Falhas de redirecionamento nas últimas 24 horas.",
      quem: String(r.falhas),
    });
  if (r.contingencias > 0)
    alertas.push({
      nivel: "atencao",
      texto: "Cliques que caíram na página de contingência nas últimas 24 horas.",
      quem: String(r.contingencias),
    });
  const horas = r.primeiro
    ? Math.min(167, Math.max(1, (agora - Date.parse(r.primeiro)) / 3_600_000 - 1))
    : 1;
  if (r.hora >= 30 && r.semana > 0 && r.hora > (r.semana / horas) * 5)
    alertas.push({
      nivel: "atencao",
      texto: "Aumento anormal de cliques na última hora.",
      quem: String(r.hora),
    });
  if (r.dia_no_crm >= 30 && r.dia_conversas / r.dia_no_crm < 0.05)
    alertas.push({
      nivel: "atencao",
      texto: "Muitos cliques e quase nenhuma conversa nas últimas 24 horas.",
    });
  if (r.dia >= 10 && r.dia_sem_utm / r.dia > 0.5)
    alertas.push({
      nivel: "atencao",
      texto: "Mais da metade dos cliques das últimas 24 horas chegou sem UTM.",
    });
  return alertas.sort((a, b) => Number(b.nivel === "critico") - Number(a.nivel === "critico"));
}

export function saudeDosAlertas(alertas: Alerta[]): Saude {
  if (alertas.some((a) => a.nivel === "critico")) return "critico";
  return alertas.length > 0 ? "atencao" : "normal";
}

/** Quanto cabe a cada número disponível agora, em %. Quem está fora fica com zero. */
export function fatiaEsperada(grupo: GrupoDaRotacao): Map<string, number> {
  const bons = grupo.numeros.filter((n) => n.disponivel);
  if (!grupo.ativo)
    return new Map(
      grupo.numeros.map((n) => [n.membro_id, n.membro_id === grupo.proximo_membro_id ? 100 : 0]),
    );
  const soma = bons.reduce((s, n) => s + n.peso, 0);
  const pondera = grupo.modo === "ponderado" && soma > 0;
  return new Map(
    grupo.numeros.map((n) => [
      n.membro_id,
      !n.disponivel ? 0 : pondera ? (n.peso / soma) * 100 : 100 / bons.length,
    ]),
  );
}

// ── Análise de tráfego e cliques ao vivo ────────────────────────────────────

export const FILTROS = [
  "produto",
  "campanha",
  "conteudo",
  "origem",
  "link",
  "telefone",
  "setor",
  "grupo",
] as const;
export type Filtros = Partial<Record<(typeof FILTROS)[number], string>>;

/** Só os filtros conhecidos; vazio é um valor ("sem origem"), ausente é "todos". */
export function lerFiltros(params: URLSearchParams): Filtros {
  return Object.fromEntries(
    FILTROS.flatMap((f) => {
      const v = params.get(f);
      return v === null ? [] : [[f, v.slice(0, 200)]];
    }),
  );
}

export interface Fatia {
  chave: string;
  cliques: number;
  conversas: number | null;
  leads: number | null;
  vendas: number | null;
}
export type Eixo =
  | "origem"
  | "campanha"
  | "conteudo"
  | "produto"
  | "link"
  | "telefone"
  | "setor"
  | "dispositivo"
  | "navegador"
  | "local"
  | "hora"
  | "semana"
  | "tempo"
  | "tipo"
  | "resultado";

export interface Trafego {
  cliques: number;
  unicos: number;
  sem_visitante: number;
  com_utm: number;
  funil: {
    cliques: number;
    redirecionamentos: number;
    conversas: number;
    confirmadas: number;
    estimadas: number;
    leads: number;
    atendimentos: number;
    vendas: number;
    resposta_seg: number | null;
    respostas_medidas: number;
  };
  cortes: Partial<Record<Eixo, Fatia[]>>;
}

export interface RespostaDoTrafego {
  atual: Trafego;
  anterior: Trafego | null;
  /** Os dias (ou horas) do período, inclusive os sem clique. */
  marcas: string[];
  /** Os valores que existem no período sem filtro, para montar os filtros. */
  opcoes: Partial<Record<Eixo, string[]>>;
}

export interface AcessoAoVivo {
  id: string;
  link_id: string;
  grupo_id: string | null;
  telefone: string | null;
  tipo: string;
  resultado: "redirecionado" | "contingencia" | "falha";
  /** Voltou para o mesmo número, sem gastar a vez de ninguém. */
  retorno: boolean;
  origem: string | null;
  origem_prova: string | null;
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  utm_content: string | null;
  utm_term: string | null;
  utm_id: string | null;
  ids: Record<string, string>;
  referencia: string | null;
  dispositivo: string | null;
  sistema: string | null;
  navegador: string | null;
  pais: string | null;
  estado: string | null;
  cidade: string | null;
  conversation_id: string | null;
  conversa_em: string | null;
  conversa_prova: string | null;
  criado_em: string;
}

/** Variação em %, inteira. `null` quando não há base: de zero para algo não é porcentagem. */
export function variacao(agora: number, antes: number | null): number | null {
  if (!antes) return null;
  return Math.round(((agora - antes) / antes) * 100);
}
