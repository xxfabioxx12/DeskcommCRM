/** Painel de links completo (fork NODZ, 9026) em Postgres de verdade: a pausa e as somas. */
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { GOV_ORG, seedGov, sql } from "./gov-helpers";

const LINK = "9026aaaa-0000-4000-8000-000000000001";
const OUTRA = "9026aaaa-0000-4000-8000-0000000000ff";
const S = (n: number) => `9026bbbb-0000-4000-8000-00000000000${n}`;
const FONE = (n: number) => `555199998000${n}`;
const FORA = "5551988880000";

const proximo = () =>
  sql(`select telefone from public.fn_rodizio_proximo_numero('${LINK}', true);`)
    .trim()
    .replace(/\D/g, "");
const cliques = (n: number) => Array.from({ length: n }, proximo);
const pausar = (fone: string, org = GOV_ORG) =>
  sql(`insert into public.ad_rodizio_numeros(organization_id,telefone,pausado)
       values ('${org}','${fone}',true)
       on conflict (organization_id,telefone) do update set pausado = true;`);

beforeAll(() => {
  seedGov();
  sql(`
    insert into public.organizations(id,slug,legal_name,display_name)
      values ('${OUTRA}','painel-outra','Outra','Outra') on conflict do nothing;
    insert into public.channel_sessions(id,organization_id,waha_session_name,webhook_secret_encrypted,phone_number,status)
      values ('${S(1)}','${GOV_ORG}','pl-1','\\x00','+${FONE(1)}','WORKING'),
             ('${S(2)}','${GOV_ORG}','pl-2','\\x00','${FONE(2)}','WORKING') on conflict do nothing;
    insert into public.ad_tracking_links(id,organization_id,name,whatsapp_e164,message_template,use_case)
      values ('${LINK}','${GOV_ORG}','Painel','+${FONE(1)}','Olá','site') on conflict do nothing;
  `);
});
beforeEach(() => {
  sql(`
    update public.channel_sessions set status = 'WORKING' where id in ('${S(1)}','${S(2)}');
    delete from public.ad_rodizio_numeros where organization_id in ('${GOV_ORG}','${OUTRA}');
    delete from public.ad_tracking_link_rodizio where link_id = '${LINK}';
    insert into public.ad_tracking_link_rodizio(link_id,organization_id,slug,numeros,avulsos)
      values ('${LINK}','${GOV_ORG}','painel-teste',array['${S(1)}','${S(2)}']::uuid[],array['${FORA}']);
  `);
});

describe("a pausa", () => {
  it("tira o número da fila, do CRM ou avulso, e reativar devolve", () => {
    pausar(FONE(1)); // no CRM o telefone está com "+": a pausa compara só os dígitos
    expect(cliques(3)).toEqual([FONE(2), FORA, FONE(2)]);
    pausar(FORA);
    expect(new Set(cliques(2))).toEqual(new Set([FONE(2)]));
    sql(
      `update public.ad_rodizio_numeros set pausado = false where organization_id = '${GOV_ORG}';`,
    );
    expect(new Set(cliques(3)).size).toBe(3);
  });

  it("com todos pausados o link continua atendendo", () => {
    for (const f of [FONE(1), FONE(2), FORA]) pausar(f);
    expect(new Set(cliques(3)).size).toBe(3);
  });

  it("só sobrou caído fora da pausa: usa o caído, não o pausado", () => {
    pausar(FORA);
    pausar(FONE(1));
    sql(`update public.channel_sessions set status = 'FAILED' where id = '${S(2)}';`);
    expect(new Set(cliques(2))).toEqual(new Set([FONE(2)]));
  });

  it("pausa de outra organização não vale aqui", () => {
    pausar(FONE(1), OUTRA);
    expect(new Set(cliques(3)).size).toBe(3);
  });
});

describe("as somas", () => {
  it("dia de São Paulo, número, origem, período e organização", () => {
    const saida = sql(`begin;
      insert into public.meta_ads_click_refs(organization_id,token,tracking_link_id,utm,rodizio_telefone,created_at) values
        ('${GOV_ORG}','2ABCDE','${LINK}','{"utm_source":"site"}','${FONE(1)}','2026-12-26T01:30:00Z'),
        ('${GOV_ORG}','3ABCDE','${LINK}','{"utm_source":"site"}',null,'2026-12-26T15:00:00Z'),
        ('${GOV_ORG}','4ABCDE','${LINK}','{"utm_source":"x"}',null,'2026-11-01T15:00:00Z');
      insert into public.google_ads_click_refs(organization_id,token,tracking_link_id,gclid,query_raw,rodizio_telefone,created_at) values
        ('${GOV_ORG}','5ABCDE','${LINK}','g1','{"utm_source":"google"}','${FONE(1)}','2026-12-26T16:00:00Z');
      with p as (select public.fn_painel_de_cliques('${GOV_ORG}','2026-12-20T03:00:00Z','2026-12-27T03:00:00Z',false) j)
        select string_agg((t->>'quando') || '=' || (t->>'cliques'), ',' order by t->>'quando') from p, jsonb_array_elements(j->'tempo') t;
      with p as (select public.fn_painel_de_cliques('${GOV_ORG}','2026-12-26T03:00:00Z','2026-12-27T03:00:00Z',true) j)
        select string_agg((t->>'quando') || '=' || (t->>'cliques'), ',' order by t->>'quando') from p, jsonb_array_elements(j->'tempo') t;
      with p as (select public.fn_painel_de_cliques('${GOV_ORG}','2026-12-20T03:00:00Z',null,false) j)
        select string_agg(coalesce(t->>'telefone','-') || '=' || (t->>'cliques'), ',' order by t->>'telefone' nulls last) from p, jsonb_array_elements(j->'numero') t;
      with p as (select public.fn_painel_de_cliques('${GOV_ORG}','2026-12-20T03:00:00Z',null,false) j)
        select string_agg((t->>'source') || '=' || (t->>'cliques'), ',' order by t->>'source') from p, jsonb_array_elements(j->'origem') t;
      select public.fn_painel_de_cliques('${OUTRA}',null,null,false)->'tempo';
      rollback;`);
    expect(saida).toContain("2026-12-25=1,2026-12-26=2");
    expect(saida).toContain("2026-12-26T12=1,2026-12-26T13=1");
    expect(saida).toContain(`${FONE(1)}=2,-=1`);
    expect(saida).toContain("google=1,site=2");
    expect(saida).toContain("[]");
  });

  it("ninguém logado executa nem lê", () => {
    expect(
      sql(`select has_function_privilege('authenticated','public.fn_painel_de_cliques(uuid,timestamptz,timestamptz,boolean)','execute'),
                  has_function_privilege('anon','public.fn_painel_de_cliques(uuid,timestamptz,timestamptz,boolean)','execute'),
                  has_table_privilege('authenticated','public.ad_rodizio_numeros','select');`).trim(),
    ).toBe("f|f|f");
  });
});
