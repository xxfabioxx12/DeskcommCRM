/**
 * DC-20261228-01: a transcrição de um áudio levou 4 a 11 minutos no provedor e, como o worker
 * trata os eventos um a um numa fila só, mensagem recebida e download de mídia esperaram junto.
 * Aqui o dreno é o de verdade; o banco e os handlers são de mentira.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Logger } from "@/lib/agent-engine/obs/logger";
import { drainEventLog } from "@/lib/event-log/drain";
import { registerHandler } from "@/lib/event-log/dispatcher";
import { runEventLogDrainLoops } from "@/lib/event-log/drain-loop";
import { _reiniciarSinalDeTrabalho, acordarLacoDeEventLog } from "@/lib/event-log/sinal-de-trabalho";

type Linha = Record<string, unknown> & { id: string; status: string; event_type: string };

const banco = vi.hoisted(() => ({ linhas: [] as unknown[] }));
const admin = vi.hoisted(() => () => ({
  from(tabela: string) {
    const filtros: Array<(l: Record<string, unknown>) => boolean> = [];
    let patch: Record<string, unknown> | null = null;
    const rodar = () => {
      if (tabela === "organizations") return [{ id: "org", status: "active" }];
      if (tabela !== "event_log") return [];
      const achadas = (banco.linhas as Array<Record<string, unknown>>).filter((l) => filtros.every((f) => f(l)));
      if (patch) for (const l of achadas) Object.assign(l, patch);
      return achadas.map((l) => ({ ...l }));
    };
    const q: object = new Proxy(
      {},
      {
        get: (_alvo, metodo) => {
          if (metodo === "then") return (ok: (v: unknown) => unknown) => Promise.resolve({ data: rodar(), error: null }).then(ok);
          if (metodo === "maybeSingle") return async () => ({ data: rodar()[0] ?? null, error: null });
          return (...a: unknown[]) => {
            const [coluna, valor] = a as [string, unknown];
            if (metodo === "update") patch = a[0] as Record<string, unknown>;
            if (metodo === "eq" && coluna !== "updated_at") filtros.push((l) => l[coluna] === valor);
            if (metodo === "in") filtros.push((l) => (valor as unknown[]).includes(l[coluna]));
            if (metodo === "lt") filtros.push((l) => String(l[coluna]) < String(valor));
            return q;
          };
        },
      },
    );
    return q;
  },
}));

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: admin }));
vi.mock("@/lib/event-log/register-handlers", () => ({ ensureHandlersRegistered: () => {} }));
vi.mock("@/lib/event-log/aviso-do-laco", () => ({ sincronizarAvisoDoLacoDeEventLog: async () => {} }));

/** A transcrição que não volta: cada chamada fica presa até o teste terminar. */
const presas: string[] = [];
const feitos: string[] = [];
for (const [key, tipo] of [
  ["derive", "media.derive_requested"],
  ["persist", "media.persist_requested"],
  ["mensagem", "message.received"],
] as const) {
  registerHandler({
    key,
    events: [tipo],
    naOrgParada: "roda",
    handle: async (row) => {
      if (key === "derive") {
        presas.push(row.id);
        await new Promise(() => {});
      }
      feitos.push(row.id);
      return { consumer_key: key, status: "ok" };
    },
  });
}

const evento = (id: string, event_type: string): Linha => ({
  id,
  event_type,
  organization_id: "org",
  status: "pending",
  attempts: 0,
  consumed_by: [],
  payload: {},
  metadata: {},
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
});
const linhas = () => banco.linhas as Linha[];
const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as unknown as Logger;

beforeEach(() => {
  presas.length = 0;
  feitos.length = 0;
  banco.linhas = [];
  _reiniciarSinalDeTrabalho();
});

describe("transcrição presa não segura o resto da fila", () => {
  it("mensagem e mídia que já estavam e as que chegam depois são tratadas", async () => {
    linhas().push(evento("audio", "media.derive_requested"), evento("msg-1", "message.received"), evento("midia-1", "media.persist_requested"));
    const parar = new AbortController();
    void runEventLogDrainLoops(
      { intervalMs: 5, idleIntervalMs: 5, idleMaxMs: 5, staleSweepMs: 60_000, batchSize: 50 },
      log,
      parar.signal,
    );
    await vi.waitFor(() => expect(presas).toEqual(["audio"]));
    await vi.waitFor(() => expect(feitos).toEqual(["msg-1", "midia-1"]));

    linhas().push(evento("msg-2", "message.received"));
    acordarLacoDeEventLog();
    await vi.waitFor(() => expect(feitos).toContain("msg-2"));
    expect(presas).toEqual(["audio"]);
    parar.abort();
  });

  it("a passada sem faixa (cron e relógio) continua pegando todos os tipos", async () => {
    linhas().push(evento("msg", "message.received"), evento("midia", "media.persist_requested"));
    await drainEventLog(admin() as never);
    expect(feitos).toEqual(["msg", "midia"]);
  });

  it("sem faixa, a leitura por IA é a última do lote, mesmo sendo a mais antiga", async () => {
    linhas().push(evento("audio", "media.derive_requested"), evento("msg", "message.received"), evento("midia", "media.persist_requested"));
    void drainEventLog(admin() as never);
    await vi.waitFor(() => expect(presas).toEqual(["audio"]));
    expect(feitos).toEqual(["msg", "midia"]);
  });
});
