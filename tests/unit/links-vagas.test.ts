import { describe, expect, it } from "vitest";

import { comTeto } from "@/lib/plataformas-de-anuncio/rastreio/vagas";

describe("vagas do link", () => {
  it("nunca passa do teto, atende em ordem e devolve a vaga de quem falhou", async () => {
    const comVaga = comTeto(3);
    let agora = 0;
    let pico = 0;
    const ordem: number[] = [];
    const r = await Promise.allSettled(
      Array.from({ length: 20 }, (_, i) =>
        comVaga(async () => {
          ordem.push(i);
          pico = Math.max(pico, ++agora);
          await new Promise((ok) => setTimeout(ok, 1));
          agora--;
          if (i % 5 === 0) throw new Error("falhou");
        }),
      ),
    );
    expect(pico).toBe(3);
    expect(ordem).toEqual(Array.from({ length: 20 }, (_, i) => i));
    expect(r.filter((x) => x.status === "rejected")).toHaveLength(4);
  });
});
