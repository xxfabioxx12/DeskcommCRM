/**
 * DC-20261228-01: nenhuma leitura de mídia por IA tinha teto, e uma transcrição ficava mais de
 * 11 min presa. O teto precisa chegar à chamada e ficar abaixo da varredura de 10 min do dreno.
 */
import type * as Ai from "ai";
import { afterEach, describe, expect, it, vi } from "vitest";

const chamadas = vi.hoisted(() => [] as Array<{ abortSignal?: AbortSignal }>);
vi.mock("ai", async (original) => ({
  ...(await original<typeof Ai>()),
  generateText: async (args: { abortSignal?: AbortSignal }) => {
    chamadas.push(args);
    return { text: "ok", usage: { inputTokens: 1, outputTokens: 1, inputTokenDetails: {} } };
  },
}));

import { transcricaoPeloModelo } from "@/lib/messaging/media/escada-de-transcricao";
import { LIMITE_DA_LEITURA_POR_IA_MS } from "@/lib/messaging/media/limite-da-leitura";
import { apiTranscriptionProvider } from "@/lib/messaging/media/transcription";
import { elevenLabsTranscriptionProvider } from "@/lib/messaging/media/transcription-elevenlabs";

afterEach(() => vi.restoreAllMocks());

const teto = () => {
  const sinal = new AbortController().signal;
  const spy = vi.spyOn(AbortSignal, "timeout").mockReturnValue(sinal);
  return { sinal, spy };
};
const audio = Buffer.from("x");

describe("leitura por IA tem limite de tempo", () => {
  it("fica abaixo da varredura de linha presa do dreno (10 min)", () => {
    expect(LIMITE_DA_LEITURA_POR_IA_MS).toBeLessThan(10 * 60_000);
  });

  it("transcrição pelo modelo da organização", async () => {
    const { sinal, spy } = teto();
    await transcricaoPeloModelo({ provider: "google", modelId: "m", apiKey: "k" }).transcribe(audio, "audio/ogg");
    expect(spy).toHaveBeenCalledWith(LIMITE_DA_LEITURA_POR_IA_MS);
    expect(chamadas.at(-1)!.abortSignal).toBe(sinal);
  });

  it.each([
    ["API compatível com OpenAI", (f: typeof fetch) => apiTranscriptionProvider({ apiKey: "k" }, f)],
    ["ElevenLabs", (f: typeof fetch) => elevenLabsTranscriptionProvider({ apiKey: "k" }, f)],
  ])("transcrição por %s", async (_nome, provedor) => {
    const { sinal, spy } = teto();
    const fetchFalso = vi.fn(async () => new Response(JSON.stringify({ text: "ok" })));
    await provedor(fetchFalso as unknown as typeof fetch).transcribe(audio, "audio/ogg");
    expect(spy).toHaveBeenCalledWith(LIMITE_DA_LEITURA_POR_IA_MS);
    expect((fetchFalso.mock.calls[0] as unknown as [string, RequestInit])[1].signal).toBe(sinal);
  });
});
