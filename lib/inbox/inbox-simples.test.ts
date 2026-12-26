import { describe, expect, it } from "vitest";
import { ptBR } from "date-fns/locale";
import {
  casaComResposta,
  filtroDoInboxSimples,
  inboxSimplesLigado,
  quandoFoi,
  secaoDaLista,
  semRespostaDesde,
  situacaoDaLinha,
  tempoDeEspera,
} from "./inbox-simples";
import { ehAFila } from "./comando-da-conversa";

const agora = new Date(2026, 11, 26, 15, 0);
const em = (dia: number, hora: number) => new Date(2026, 11, dia, hora).toISOString();

describe("Inbox simples", () => {
  it("só liga por booleano explícito", () => {
    for (const s of [undefined, null, [], {}, { inbox_simples: "true" }, { chat_barbearia: true }])
      expect(inboxSimplesLigado(s)).toBe(false);
    expect(inboxSimplesLigado({ inbox_simples: true })).toBe(true);
  });

  it("awaiting_since preenchido em conversa respondida não é espera", () => {
    const respondida = { awaiting_since: em(26, 9), last_inbound_at: em(26, 9), last_outbound_at: em(26, 10) };
    expect(semRespostaDesde(respondida)).toBeNull();
    expect(semRespostaDesde({ ...respondida, last_outbound_at: em(26, 8) })).toBe(em(26, 9));
    expect(semRespostaDesde({ awaiting_since: em(26, 9), last_outbound_at: null })).toBe(em(26, 9));
    expect(semRespostaDesde({ last_outbound_at: em(26, 9) })).toBeNull();
  });

  it("compara instantes, não textos com fusos diferentes", () => {
    expect(
      semRespostaDesde({
        awaiting_since: "2026-12-26T12:00:00+00:00",
        last_outbound_at: "2026-12-26T09:30:00-03:00",
      }),
    ).toBeNull();
  });

  it("atrasada é quem espera desde antes de hoje, mesmo insistindo hoje", () => {
    const insistiu = { awaiting_since: em(23, 9), last_inbound_at: em(26, 14), last_outbound_at: em(22, 9) };
    const f = { resposta: "pendente", esperando_antes_de: new Date(2026, 11, 26).toISOString() } as const;
    expect(casaComResposta(insistiu, f)).toBe(true);
    expect(casaComResposta({ ...insistiu, awaiting_since: em(26, 1) }, f)).toBe(false);
    expect(casaComResposta(insistiu, { resposta: "respondida" })).toBe(false);
  });

  it("os seletores viram filtro, sempre por conversa recente e não por ordem de fila", () => {
    const dia = "2026-12-26T03:00:00.000Z";
    expect(filtroDoInboxSimples("all", "ambos", dia)).toEqual({ exclude_finished: true, resposta: "todas" });
    expect(filtroDoInboxSimples("mine", "atrasados", dia)).toEqual({
      assigned_to: "me", exclude_finished: true, resposta: "pendente", esperando_antes_de: dia,
    });
    expect(filtroDoInboxSimples("unassigned", "fechados", dia)).toEqual({
      assigned_to: "unassigned", status: "closed", resposta: "todas",
    });
    expect(ehAFila(filtroDoInboxSimples("unassigned", "ambos", dia))).toBe(false);
    expect(ehAFila(filtroDoInboxSimples("unassigned", "fechados", dia))).toBe(false);
  });

  it("a espera é contada em minutos, horas e dias, nunca em meses", () => {
    const ha = (min: number) => new Date(agora.getTime() - min * 60_000).toISOString();
    expect([0, 21, 107, 26 * 60, 40 * 24 * 60].map((m) => tempoDeEspera(ha(m), agora, ptBR))).toEqual([
      "1 min", "21 min", "1 hora", "1 dia", "40 dias",
    ]);
  });

  it("seções e textos", () => {
    expect([em(26, 1), em(25, 23), em(24, 9), null].map((x) => secaoDaLista(x, agora))).toEqual([
      "Hoje", "Ontem", "Dias anteriores", "Dias anteriores",
    ]);
    const t = (x: string) => x;
    expect(quandoFoi(em(26, 12), agora, t)).toBe("às 12:00");
    expect(quandoFoi(em(25, 12), agora, t)).toBe("ontem");
    expect(quandoFoi(em(21, 12), agora, t)).toBe("em 21/12");
    expect(situacaoDaLinha({ status: "open", last_outbound_at: em(26, 9) })?.tipo).toBe("enviada");
    expect(situacaoDaLinha({ status: "closed", awaiting_since: em(26, 9) })?.tipo).toBe("fechada");
  });
});
