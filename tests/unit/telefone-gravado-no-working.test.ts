import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));

import { dispatchWahaEvent, type WahaEnvelope } from "@/lib/waha/ingest";

/**
 * A conexão pareada com a tela fechada ficava sem `phone_number`: só a rota da
 * tela gravava. O `session.status` WORKING traz o `me` — o primeiro número é
 * gravado ali. Números inventados.
 */
const NUMERO = "5500000000001";

let linha: Record<string, unknown>;
let erroDoNumero: { code: string; message: string } | null;
let gravacoesDeNumero: Array<{ filtros: unknown[][] }>;

function chain(op: string, payload?: Record<string, unknown>) {
  const filtros: unknown[][] = [];
  const ehNumero = op === "update" && !!payload && "phone_number" in payload;
  if (ehNumero) gravacoesDeNumero.push({ filtros });
  const proxy: Record<string, unknown> = new Proxy(
    {},
    {
      get(_alvo, prop) {
        if (prop === "maybeSingle") return async () => ({ data: { ...linha }, error: null });
        if (prop === "then")
          return (ok: (v: unknown) => unknown) => {
            const error = ehNumero ? erroDoNumero : null;
            if (op === "update" && payload && !error) Object.assign(linha, payload);
            return ok({ data: null, error });
          };
        return (...args: unknown[]) => {
          filtros.push([String(prop), ...args]);
          return proxy;
        };
      },
    },
  );
  return proxy;
}

const admin = {
  from: () => ({
    select: () => chain("select"),
    update: (p: Record<string, unknown>) => chain("update", p),
    insert: (p: Record<string, unknown>) => chain("insert", p),
    upsert: (p: Record<string, unknown>) => chain("upsert", p),
  }),
  rpc: async () => ({ data: null, error: null }),
} as never;

async function evento(status: string, me?: unknown) {
  const envelope = { event: "session.status", session: "s", me, payload: { status } };
  await dispatchWahaEvent(admin, { ...linha } as never, envelope as WahaEnvelope, "req");
}

beforeEach(() => {
  linha = {
    id: "sess-1",
    organization_id: "org-1",
    status: "STARTING",
    display_name: "Comercial · novo",
    phone_number: null,
    warmup_started_at: null,
    is_warmup_complete: true,
  };
  erroDoNumero = null;
  gravacoesDeNumero = [];
});

describe("número da conexão gravado no session.status WORKING", () => {
  it("grava o primeiro número, só na coluna vazia, sem tocar no aquecimento", async () => {
    await evento("WORKING", { id: `${NUMERO}@c.us` });
    expect(linha.phone_number).toBe(NUMERO);
    expect(linha.status).toBe("WORKING");
    expect(gravacoesDeNumero).toHaveLength(1);
    expect(gravacoesDeNumero[0]?.filtros).toContainEqual(["is", "phone_number", null]);
    expect(gravacoesDeNumero[0]?.filtros).toContainEqual(["eq", "organization_id", "org-1"]);
    expect(linha.warmup_started_at).toBeNull();
  });

  it("evento repetido não grava de novo", async () => {
    await evento("WORKING", { id: `${NUMERO}@c.us` });
    await evento("WORKING", { id: `${NUMERO}@c.us` });
    expect(gravacoesDeNumero).toHaveLength(1);
  });

  it("número diferente já gravado fica como está: a troca é da rota", async () => {
    linha.phone_number = NUMERO;
    await evento("WORKING", { id: "5500000000002@c.us" });
    expect(linha.phone_number).toBe(NUMERO);
    expect(gravacoesDeNumero).toHaveLength(0);
  });

  it.each([
    ["sem me", undefined],
    ["me nulo", null],
    ["id ausente", {}],
    ["id que não é texto", { id: 123 }],
    ["id sem número", { id: "@c.us" }],
    ["id que não é telefone", { id: "abc@c.us" }],
  ])("WORKING %s: grava o status e não grava número", async (_nome, me) => {
    await evento("WORKING", me);
    expect(linha.status).toBe("WORKING");
    expect(linha.phone_number).toBeNull();
    expect(gravacoesDeNumero).toHaveLength(0);
  });

  it.each(["STARTING", "SCAN_QR_CODE", "STOPPED"])("%s com me não grava", async (status) => {
    await evento(status, { id: `${NUMERO}@c.us` });
    expect(gravacoesDeNumero).toHaveLength(0);
  });

  it("número já usado em outra conexão (23505): sem erro e o status fica", async () => {
    erroDoNumero = { code: "23505", message: "duplicate key" };
    await expect(evento("WORKING", { id: `${NUMERO}@c.us` })).resolves.toBeUndefined();
    expect(linha.status).toBe("WORKING");
    expect(linha.phone_number).toBeNull();
  });
});
