/**
 * Fork 9044 — a leitura de GET /api/v1/contact-tags com e sem o índice, em cerca
 * de 100 mil contatos inventados, COM RLS. Tudo dentro de uma transação desfeita.
 */
import { describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";

const ORG = "90449044-0000-4000-8000-000000000001";
const OUTRA = "90449044-0000-4000-8000-000000000002";
const GERENTE = "90449044-1111-4000-8000-000000000001";

const LEITURA = `select tags from public.contacts
   where organization_id = '${ORG}' and tags <> '{}'
   order by updated_at desc limit 1000`;

describe("índice das etiquetas recentes", () => {
  it("é usado com RLS e não muda o resultado", () => {
    const saida = sql(`
      begin;
      insert into auth.users (id, email) values ('${GERENTE}', 'fork9044@invariant.test');
      insert into public.organizations (id, slug, legal_name, display_name) values
        ('${ORG}', 'inv-9044', 'Inv', 'Inv'), ('${OUTRA}', 'inv-9044-b', 'Inv B', 'Inv B');
      insert into public.user_organizations (user_id, organization_id, role, accepted_at)
        values ('${GERENTE}', '${ORG}', 'manager', now());
      insert into public.contacts (organization_id, display_name, tags, updated_at)
        select case when i % 20 = 0 then '${OUTRA}'::uuid else '${ORG}'::uuid end, 'Inv ' || i,
               case when i % 9 = 0 then '{}'::text[] else array['inv-' || (i % 40)] end,
               now() - (i * interval '1 second')
          from generate_series(1, 105000) i;
      analyze public.contacts;

      set local role authenticated;
      select set_config('request.jwt.claims', '{"sub":"${GERENTE}"}', true);
      select 'COM|' || md5(string_agg(tags::text, ',')) || '|' || count(*) from (${LEITURA}) x;
      select '=== COM indice';
      explain (analyze, buffers) ${LEITURA};
      select '=== COM indice, volta 2';
      explain (analyze, buffers) ${LEITURA};
      select 'ALHEIA|' || count(*) from public.contacts where organization_id = '${OUTRA}';
      reset role;

      select 'TAMANHO|' || pg_size_pretty(pg_relation_size('public.idx_contacts_org_tags_recentes'));
      drop index public.idx_contacts_org_tags_recentes;
      set local role authenticated;
      select 'SEM|' || md5(string_agg(tags::text, ',')) || '|' || count(*) from (${LEITURA}) x;
      select '=== SEM indice';
      explain (analyze, buffers) ${LEITURA};
      select '=== SEM indice, volta 2';
      explain (analyze, buffers) ${LEITURA};
      rollback;
    `);
    process.stdout.write(`\n[fork9044]\n${saida}\n`);
    const linha = (prefixo: string) =>
      saida
        .split("\n")
        .find((l) => l.startsWith(prefixo))
        ?.slice(prefixo.length);
    expect(linha("COM|")).toBe(linha("SEM|"));
    expect(linha("COM|")).toMatch(/\|1000$/);
    expect(linha("ALHEIA|")).toBe("0");
    expect(saida.split("=== SEM indice")[0]).toContain("idx_contacts_org_tags_recentes");
  }, 600_000);
});
