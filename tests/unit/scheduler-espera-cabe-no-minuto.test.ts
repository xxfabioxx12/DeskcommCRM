import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { PRAZO_DA_CHAMADA_MS } from "@/lib/channels/historico/prazo";

/**
 * O crond do scheduler não inicia uma rotina enquanto a anterior roda, e a espera
 * (`sleep`) conta como execução. Medido no busybox 1.36.1: 45 s no total roda todo
 * minuto; 52 s pula um. Este teste lê o crontab QUE O ENTRYPOINT GERA, então vale
 * também para rotina nova.
 */
const ESPERA_MAXIMA_DE_MINUTO_S = 6;
const TOTAL_MAXIMO_S = 45;

function crontabGerado(): { quando: string; atraso: number; rota: string }[] {
  const pasta = mkdtempSync(join(tmpdir(), "cron-"));
  try {
    writeFileSync(join(pasta, "crond"), "#!/bin/sh\nexit 0\n");
    chmodSync(join(pasta, "crond"), 0o755);
    const destino = join(pasta, "crontab");
    execFileSync("sh", [join(process.cwd(), "docker", "scheduler", "entrypoint.sh")], {
      env: { PATH: `${pasta}:${process.env.PATH}`, INTERNAL_SECRET: "segredo-de-teste", CRONTAB_PATH: destino, CRON_AUTH_DIR: join(pasta, "auth"), NODE_ENV: "test" },
      stdio: "pipe",
    });
    return readFileSync(destino, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((linha) => {
        const m = linha.match(/^(\S+ \S+ \S+ \S+ \S+) sleep (\d+); curl .*"http:\/\/app:3000\/(\S+?)"/);
        if (!m) throw new Error(`linha sem espera reconhecível: ${linha.slice(0, 80)}`);
        return { quando: m[1]!, atraso: Number(m[2]), rota: m[3]! };
      });
  } finally {
    rmSync(pasta, { recursive: true, force: true });
  }
}

describe("a espera do scheduler cabe no intervalo da rotina", () => {
  const linhas = crontabGerado();
  const deMinuto = linhas.filter((l) => l.quando === "* * * * *");

  it("nenhuma rotina de todo minuto espera mais que o degrau curto", () => {
    expect(deMinuto.length).toBeGreaterThan(0);
    expect(deMinuto.filter((l) => l.atraso > ESPERA_MAXIMA_DE_MINUTO_S)).toEqual([]);
  });

  // A espera curta vale só para o texto "* * * * *" (aqui e no entrypoint). Sem esta
  // lista fechada, "*/1 * * * *" ou "0-59 * * * *" pegaria o degrau longo.
  it("fora de \"* * * * *\", a rotina roda de 5 em 5 minutos ou mais espaçada", () => {
    const outras = linhas.filter((l) => l.quando !== "* * * * *");
    expect(outras.filter((l) => !/^(\d+|\*\/([5-9]|[1-5]\d)) /.test(l.quando))).toEqual([]);
  });

  it("historico-import: espera + prazo da chamada cabe no limite", () => {
    const historico = deMinuto.find((l) => l.rota === "api/v1/cron/historico-import");
    expect(historico).toBeDefined();
    expect(historico!.atraso + PRAZO_DA_CHAMADA_MS / 1000).toBeLessThanOrEqual(TOTAL_MAXIMO_S);
  });

  it("nenhuma espera passa de 39 s", () => {
    expect(linhas.filter((l) => l.atraso > 39)).toEqual([]);
  });
});
