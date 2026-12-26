// app/app/campaigns/new/_client.test.tsx
/**
 * O AVISO DO TETO NA PRÉVIA (#2402, #2404).
 *
 * `buscarCandidatos` devolve `truncado` quando o recorte bate o teto de 20.000
 * linhas de negócio; a tela é o ÚNICO lugar onde esse recibo vira informação
 * para o operador. Sem este teste o campo viaja do banco até aqui sem ninguém
 * conferir a última ponta — e a prévia volta a cortar calada.
 */
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// `DEFAULT_CHANNEL_PROVIDER` é o número de QR Code (não exige template), sem escrever o nome dele.
import { CHANNEL_PROVIDER_META, DEFAULT_CHANNEL_PROVIDER } from "@/lib/channels/capabilities";

import { NovaCampanha } from "./_client";

const router = vi.hoisted(() => ({ push: vi.fn() }));

const previa = vi.hoisted(() => ({
  isPending: false,
  mutate: vi.fn(),
  reset: vi.fn(),
  data: {
    total: 20_001,
    elegiveis: 500,
    excluidos: 0,
    motivos: {} as Record<string, number>,
    truncado: false,
    amostra: [] as Array<{ nome: string | null; motivo: string | null }>,
    legenda: {} as Record<string, string>,
  },
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: router.push, replace: vi.fn() }) }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (chave: string) => chave }));
const criar = vi.hoisted(() => ({ mutateAsync: vi.fn(), isPending: false }));
// O teste do oficial (#6378) chama o mesmo dublê por este nome.
const criarCampanha = criar;
vi.mock("@/hooks/campanhas/useCampanhas", () => ({
  useCriarCampanha: () => criar,
  usePreviaDaAudiencia: () => previa,
  // Número por QR: o formulário mostra o campo de texto, que é o caso deste teste.
  useModelosDaCampanha: () => ({ data: { modo: "text", modelos: [] }, isLoading: false }),
}));
const canais = vi.hoisted(() => ({ data: [] as Array<Record<string, unknown>> }));
vi.mock("@/hooks/channels/useChannelSessions", () => ({
  useChannelSessions: () => ({ data: canais.data, isLoading: false }),
  channelLabel: (c: { display_name?: string | null }) => c.display_name ?? "Número sem nome",
}));
vi.mock("@/hooks/campanhas/useDestinoDaCampanha", () => ({
  useFunis: () => ({ data: [], isLoading: false }),
  useEtapas: () => ({ data: [], isLoading: false }),
  useAgentesPublicados: () => ({ data: [], isLoading: false }),
}));
vi.mock("@/hooks/campanhas/useModeloDaCampanha", () => ({
  useModeloDaCampanha: () => ({ carregando: false, opcoes: [], atual: null, desatualizado: false, preencher: null }),
}));

const vocabulario = vi.hoisted(() => ({
  data: ["vip", "cliente ouro", "são paulo"] as string[],
  // Só a busca completa (`?busca=`) enxerga esta: a leitura sem busca corta em 200.
  completa: ["antiga"] as string[],
  isError: false,
}));

vi.mock("@/hooks/contacts/useContactTagVocabulary", () => ({
  useContactTagVocabulary: (_orgId: string | null, busca = "") => {
    const procurada = busca.trim().toLowerCase();
    if (procurada === "") return { data: vocabulario.data, isError: false };
    return {
      data: [...vocabulario.data, ...vocabulario.completa].filter((tag) =>
        tag.toLowerCase().includes(procurada),
      ),
      isError: false,
    };
  },
}));

function informarEtiqueta(rotulo: string, valor: string) {
  const campo = screen.getByLabelText(rotulo);
  fireEvent.change(campo, { target: { value: valor } });
  fireEvent.keyDown(campo, { key: "Enter" });
}

const AVISO = /bateu o teto de 20\.000 negócios desta prévia/;

describe("prévia da nova campanha: o aviso do teto de 20.000", () => {
  beforeEach(() => {
    previa.data.truncado = false;
    previa.isPending = false;
    canais.data = [];
  });

  it("recorte truncado: o operador VÊ o aviso na prévia", () => {
    previa.data.truncado = true;
    render(<NovaCampanha />);
    expect(screen.getByText(AVISO)).toBeInTheDocument();
  });

  it("recorte inteiro: nenhum aviso — o campo não vira ruído", () => {
    render(<NovaCampanha />);
    expect(screen.queryByText(AVISO)).not.toBeInTheDocument();
  });
});

describe("número que exige template", () => {
  beforeEach(() => {
    canais.data = [];
  });

  it("esconde o texto livre e mostra a explicação do número oficial", () => {
    canais.data = [{ id: "s-oficial", provider: CHANNEL_PROVIDER_META, display_name: "Oficial" }];
    render(<NovaCampanha />);
    expect(screen.getByLabelText("Texto da mensagem")).toBeInTheDocument();
    previa.reset.mockClear();
    fireEvent.change(screen.getByLabelText("Enviar pelo número"), { target: { value: "s-oficial" } });
    // A prévia pedida antes era de outro número: descartada.
    expect(previa.reset).toHaveBeenCalled();
    expect(screen.queryByLabelText("Texto da mensagem")).not.toBeInTheDocument();
    expect(screen.getByText(/Este número é oficial/)).toBeInTheDocument();
  });

  it("trocar o número principal tira dos extras os números de outro tipo", async () => {
    criar.mutateAsync.mockReset();
    criar.mutateAsync.mockResolvedValue({ id: "c-nova" });
    canais.data = [
      { id: "s-oficial", provider: CHANNEL_PROVIDER_META, display_name: "Oficial" },
      { id: "s-qr-1", provider: DEFAULT_CHANNEL_PROVIDER, display_name: "QR 1" },
      { id: "s-qr-2", provider: DEFAULT_CHANNEL_PROVIDER, display_name: "QR 2" },
    ];
    render(<NovaCampanha />);
    // Sem número principal, todos aparecem como extra: marca o oficial e o QR 2.
    fireEvent.click(screen.getByRole("checkbox", { name: "Oficial" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "QR 2" }));
    fireEvent.change(screen.getByLabelText("Enviar pelo número"), { target: { value: "s-qr-1" } });
    expect(screen.queryByRole("checkbox", { name: "Oficial" })).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Nome da campanha"), { target: { value: "Reativação" } });
    fireEvent.change(screen.getByLabelText("Com alguma destas etiquetas"), { target: { value: "vip" } });
    fireEvent.change(screen.getByLabelText("Texto da mensagem"), { target: { value: "Oi {{nome}}" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar rascunho" }));

    expect(criar.mutateAsync).toHaveBeenCalledTimes(1);
    const corpo = criar.mutateAsync.mock.calls[0]![0] as Record<string, unknown>;
    // O oficial marcado antes NÃO vai junto: o servidor recusaria (números misturados).
    expect(corpo.channel_session_ids).toEqual(["s-qr-2"]);
    expect(corpo.message_mode).toBe("text");
    expect(corpo.message_body).toBe("Oi {{nome}}");
  });
});

/**
 * #6378: quando a rota recusa a criação (ex.: 409 "Este canal não envia
 * campanhas."), a recusa JÁ aparece na tela pelo onError do hook — o que não
 * pode acontecer é a promessa rejeitada escapar do `void salvar()` como
 * rejeição não tratada (o navegador registra um `pageerror`).
 */
describe("a recusa da rota ao salvar não escapa como rejeição não tratada", () => {
  beforeEach(() => {
    router.push.mockClear();
    criarCampanha.mutateAsync.mockReset();
  });

  it("salvar com a rota recusando: não navega e o console fica limpo", async () => {
    canais.data = [{ id: "num-1", display_name: "Número 1" }];
    criarCampanha.mutateAsync.mockRejectedValue(new Error("Este canal não envia campanhas."));
    render(<NovaCampanha />);

    fireEvent.change(screen.getByLabelText("Nome da campanha"), { target: { value: "Campanha recusada" } });
    fireEvent.change(screen.getByLabelText("Enviar pelo número"), { target: { value: "num-1" } });
    fireEvent.change(screen.getByLabelText("Texto da mensagem"), { target: { value: "Olá!" } });
    informarEtiqueta("Com alguma destas etiquetas", "etiqueta");

    // Com o defeito, o flush da cadeia de promessas aqui solta a rejeição não
    // tratada e derruba esta suíte.
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Salvar rascunho" }));
    });

    expect(criarCampanha.mutateAsync).toHaveBeenCalledOnce();
    expect(router.push).not.toHaveBeenCalled();
  });
});

describe("daily sending hours", () => {
  beforeEach(() => {
    canais.data = [{ id: "num-1", display_name: "Sales" }];
    criarCampanha.mutateAsync.mockReset().mockResolvedValue({ id: "draft" });
    render(<NovaCampanha />);
    fireEvent.change(screen.getByLabelText("Nome da campanha"), { target: { value: "Demo" } });
    fireEvent.change(screen.getByLabelText("Enviar pelo número"), { target: { value: "num-1" } });
    fireEvent.change(screen.getByLabelText("Texto da mensagem"), { target: { value: "Hello" } });
    informarEtiqueta("Com alguma destas etiquetas", "demo");
  });

  it("requires both hours or neither and preserves midnight", async () => {
    const save = screen.getByRole("button", { name: "Salvar rascunho" });
    const start = screen.getByLabelText("Enviar só a partir das (hora)");
    expect(save).toBeEnabled();
    fireEvent.change(start, { target: { value: "0" } });
    expect(save).toBeDisabled();
    expect(start).toHaveAccessibleDescription(/não agenda o início da campanha/);
    fireEvent.change(screen.getByLabelText("Parar de enviar às (hora)"), { target: { value: "24" } });
    await act(async () => { fireEvent.click(save); });
    expect(criarCampanha.mutateAsync).toHaveBeenCalledWith(
      expect.objectContaining({ janela_inicio_hora: 0, janela_fim_hora: 24 }),
    );
  });
});

/**
 * #6404 — o público por etiqueta escolhe chips do vocabulário da organização em
 * vez de copiar e colar nomes separados por vírgula. O valor SALVO continua a
 * lista de nomes; o texto livre que ainda não existe continua aceito.
 */
describe("público por etiquetas: seletor de chips nas duas pontas (#6404)", () => {
  beforeEach(() => {
    router.push.mockClear();
    criarCampanha.mutateAsync.mockReset().mockResolvedValue({ id: "draft" });
    canais.data = [{ id: "num-1", display_name: "Número 1" }];
  });

  it("os dois campos são seletor com chips e busca, não input livre", () => {
    render(<NovaCampanha />);
    expect(screen.queryByPlaceholderText("separe por vírgula")).not.toBeInTheDocument();
    for (const id of ["com-tags", "sem-tags"]) {
      const campo = screen.getByTestId(`campo-${id}`);
      expect(within(campo).getByPlaceholderText("Digite para buscar etiquetas…")).toBeInTheDocument();
      expect(within(campo).getByTestId("sugestao-sao paulo")).toBeInTheDocument();
    }
  });

  it("escolher chip e digitar etiqueta nova salva a mesma lista separada por vírgula", async () => {
    render(<NovaCampanha />);
    fireEvent.change(screen.getByLabelText("Nome da campanha"), { target: { value: "Onda 6404" } });
    fireEvent.change(screen.getByLabelText("Enviar pelo número"), { target: { value: "num-1" } });
    fireEvent.change(screen.getByLabelText("Texto da mensagem"), { target: { value: "Olá!" } });

    const com = screen.getByTestId("campo-com-tags");
    fireEvent.click(within(com).getByTestId("sugestao-vip"));
    expect(within(com).getByText("vip")).toBeInTheDocument();

    informarEtiqueta("Sem nenhuma destas etiquetas", "Cliente Novo");

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Salvar rascunho" }));
    });
    expect(criarCampanha.mutateAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        audience_filter: expect.objectContaining({
          com_alguma_tag: ["vip"],
          sem_tags: ["cliente novo"],
        }),
      }),
    );
  });

  it("texto digitado sem Enter conta na prévia e no salvar — não some", async () => {
    render(<NovaCampanha />);
    fireEvent.change(screen.getByLabelText("Nome da campanha"), { target: { value: "Onda 6404" } });
    fireEvent.change(screen.getByLabelText("Enviar pelo número"), { target: { value: "num-1" } });
    fireEvent.change(screen.getByLabelText("Texto da mensagem"), { target: { value: "Olá!" } });

    fireEvent.change(screen.getByLabelText("Com alguma destas etiquetas"), {
      target: { value: "VIP" },
    });
    fireEvent.change(screen.getByLabelText("Sem nenhuma destas etiquetas"), {
      target: { value: "Cliente Novo" },
    });

    // Sem Enter ainda é rascunho: não virou chip.
    expect(screen.queryByRole("button", { name: "Remover etiqueta vip" })).toBeNull();

    previa.mutate.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Ver quantas pessoas" }));
    expect(previa.mutate).toHaveBeenCalledWith(
      expect.objectContaining({
        audience_filter: expect.objectContaining({
          com_alguma_tag: ["vip"],
          sem_tags: ["cliente novo"],
        }),
      }),
    );

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Salvar rascunho" }));
    });
    expect(criarCampanha.mutateAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        audience_filter: expect.objectContaining({
          com_alguma_tag: ["vip"],
          sem_tags: ["cliente novo"],
        }),
      }),
    );
  });

  it("nome que não existe vira chip e aparece no aviso da prévia", async () => {
    render(<NovaCampanha />);
    informarEtiqueta("Com alguma destas etiquetas", "fantasma");

    const aviso = await screen.findByTestId("aviso-etiquetas-desconhecidas");
    expect(aviso).toHaveTextContent("Estas etiquetas não existem na organização:");
    expect(aviso).toHaveTextContent("fantasma");
  });

  it("etiqueta fora das 200 da leitura sem busca NÃO aparece no aviso", async () => {
    render(<NovaCampanha />);
    // "antiga" só a busca completa (`?busca=`) devolve; a lista sem busca não a tem.
    informarEtiqueta("Com alguma destas etiquetas", "antiga");

    expect(screen.getByRole("button", { name: "Remover etiqueta antiga" })).toBeInTheDocument();
    expect(screen.queryByTestId("aviso-etiquetas-desconhecidas")).toBeNull();
  });
});
