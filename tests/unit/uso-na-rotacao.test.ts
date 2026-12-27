/** Cópia NODZ: o que a tela de Conexões promete antes de tirar um número. */
import { describe, expect, it } from "vitest";

import type { EstadoDaRotacao } from "@/lib/plataformas-de-anuncio/rastreio/rotacao";
import {
  gruposQueFicamSemNumero,
  usoDoNumero,
} from "@/lib/plataformas-de-anuncio/rastreio/uso-na-rotacao";

const estado = (disponiveis: Record<string, boolean>, linkAtivo = true) =>
  ({
    grupos: [
      {
        id: "g1",
        nome: "Comercial",
        numeros: Object.entries(disponiveis).map(([numero_id, disponivel]) => ({
          numero_id,
          disponivel,
        })),
        links: [
          { nome: "Site", slug: "site", ativo: linkAtivo },
          { nome: "Velho", slug: "velho", ativo: false },
        ],
      },
    ],
  }) as unknown as Pick<EstadoDaRotacao, "grupos">;

describe("usoDoNumero", () => {
  it("conta só os OUTROS disponíveis e só os links ligados", () => {
    const uso = usoDoNumero(estado({ a: true, b: true, c: false }), "a");
    expect(uso).toEqual([
      {
        grupo_id: "g1",
        grupo: "Comercial",
        links: [{ nome: "Site", slug: "site" }],
        outros_disponiveis: 1,
      },
    ]);
    expect(gruposQueFicamSemNumero(uso)).toEqual([]);
  });

  it("avisa quando é o último disponível, mesmo havendo outro caído no grupo", () => {
    expect(
      gruposQueFicamSemNumero(usoDoNumero(estado({ a: true, c: false }), "a")),
    ).toHaveLength(1);
  });

  it("grupo sem link ligado não pede confirmação; número fora de grupo não usa nada", () => {
    expect(gruposQueFicamSemNumero(usoDoNumero(estado({ a: true }, false), "a"))).toEqual([]);
    expect(usoDoNumero(estado({ a: true }), "z")).toEqual([]);
  });
});
