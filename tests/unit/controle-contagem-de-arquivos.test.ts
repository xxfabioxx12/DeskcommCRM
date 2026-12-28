import { expect, it } from "vitest";

// Só para o controle do CI ter o mesmo número de arquivos de teste do ramo medido.
it("controle: arquivo sem efeito", () => {
  expect(true).toBe(true);
});
