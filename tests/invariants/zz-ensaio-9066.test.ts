import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { lastLine, sql } from "./gov-helpers";

const F = "'public.fn_conversation_assign(uuid,uuid,uuid,text,uuid,boolean,uuid,boolean)'::regprocedure";
const ANTES = "d3a5eca21bdb90af82d3637a8c0f8f69";
const DEPOIS = "0fefffddf468af6bb49fed009b359c72";
const md5 = () => lastLine(sql(`select md5(pg_get_functiondef(${F}));`));
const meta = () =>
  lastLine(sql(`select concat_ws(' ', pg_get_userbyid(proowner), prosecdef, proconfig::text, proacl::text) from pg_proc where oid = ${F};`));
const roda = (nome: string) => sql(readFileSync(`scripts/dc31/${nome}.sql`, "utf8"));

describe("ensaio do pacote 9066", () => {
  it("aplica, volta, repete e para quando a função mudou", () => {
    const m = meta();
    console.log("baseline", md5(), m);
    expect(md5()).toBe(DEPOIS);
    for (const [passo, esperado] of [
      ["voltar", ANTES], ["voltar", ANTES], ["aplicar", DEPOIS], ["aplicar", DEPOIS],
      ["voltar", ANTES], ["aplicar", DEPOIS],
    ] as const) {
      roda(passo);
      console.log(passo, md5(), meta() === m);
      expect(md5()).toBe(esperado);
      expect(meta()).toBe(m);
    }
    sql(sql(`select pg_get_functiondef(${F});`).replaceAll("support_readonly", "support_readonly_x") + ";");
    const mudada = md5();
    for (const passo of ["aplicar", "voltar"]) {
      expect(() => roda(passo)).toThrow(/PARE/);
      expect(md5()).toBe(mudada);
      console.log("guarda", passo, "parou");
    }
  });
});
