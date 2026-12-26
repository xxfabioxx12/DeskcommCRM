/** Links com rodízio (fork NODZ, 9019) em Postgres de verdade: a fila, os limites e o funil. */
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { GOV_ORG, seedGov, sql } from "./gov-helpers";
import { motivoDoErro } from "./psql-transporte";

const LINK = "9019aaaa-0000-4000-8000-000000000001";
const OUTRA = "9019aaaa-0000-4000-8000-0000000000ff";
const S = (n: number) => `9019bbbb-0000-4000-8000-00000000000${n}`;
const FONE = (n: number) => `555199999000${n}`;

const proximo = (avancar = true) =>
  sql(`select telefone from public.fn_rodizio_proximo_numero('${LINK}', ${avancar});`).trim();
const cliques = (n: number) => Array.from({ length: n }, () => proximo());
const ajustar = (campos: string) =>
  sql(`update public.ad_tracking_link_rodizio set ${campos} where link_id = '${LINK}';`);
const status = (n: number, valor: string) =>
  sql(`update public.channel_sessions set status = '${valor}' where id = '${S(n)}';`);
function erroDe(script: string): string {
  try {
    sql(script);
    return "";
  } catch (err) {
    return motivoDoErro(err);
  }
}

beforeAll(() => {
  seedGov();
  sql(`
    insert into public.organizations(id,slug,legal_name,display_name)
      values ('${OUTRA}','rodizio-outra','Outra','Outra') on conflict do nothing;
    insert into public.channel_sessions(id,organization_id,waha_session_name,webhook_secret_encrypted,phone_number,status)
      values ${[1, 2, 3]
        .map((n) => `('${S(n)}','${GOV_ORG}','rod-${n}','\\x00','${FONE(n)}','WORKING')`)
        .join(",")},
             ('${S(9)}','${OUTRA}','rod-9','\\x00','${FONE(9)}','WORKING')
      on conflict do nothing;
    insert into public.ad_tracking_links(id,organization_id,name,whatsapp_e164,message_template,use_case)
      values ('${LINK}','${GOV_ORG}','Comercial','+${FONE(1)}','Olá','site') on conflict do nothing;
  `);
});

beforeEach(() => {
  sql(`
    update public.channel_sessions set status = 'WORKING' where id in ('${S(1)}','${S(2)}','${S(3)}');
    delete from public.ad_tracking_link_rodizio where link_id = '${LINK}';
    insert into public.ad_tracking_link_rodizio(link_id,organization_id,slug,numeros)
      values ('${LINK}','${GOV_ORG}','comercial', array['${S(1)}','${S(2)}','${S(3)}']::uuid[]);
  `);
});

describe("a fila", () => {
  it("lote 1 reveza na ordem e volta ao começo", () => {
    expect(cliques(4)).toEqual([FONE(1), FONE(2), FONE(3), FONE(1)]);
  });

  it("lote 2 entrega dois cliques a cada número", () => {
    ajustar("lote = 2");
    expect(cliques(5)).toEqual([FONE(1), FONE(1), FONE(2), FONE(2), FONE(3)]);
  });

  it("olhar sem avançar não gasta a vez", () => {
    expect([proximo(false), proximo(false), proximo()]).toEqual([FONE(1), FONE(1), FONE(1)]);
  });

  it("número caído é pulado; com todos caídos a fila segue com os parados", () => {
    status(2, "FAILED");
    expect(cliques(3)).toEqual([FONE(1), FONE(3), FONE(1)]);
    status(1, "FAILED");
    status(3, "STOPPED");
    expect(new Set(cliques(3)).size).toBe(3);
  });

  it("pular_caidos desligado mantém todos, mesmo com um só conectado", () => {
    status(1, "FAILED");
    status(2, "FAILED");
    ajustar("pular_caidos = false");
    expect(cliques(3)).toEqual([FONE(1), FONE(2), FONE(3)]);
  });

  it("número avulso entra depois dos cadastrados", () => {
    ajustar(`avulsos = array['5551988887777']`);
    expect(cliques(5)).toEqual([FONE(1), FONE(2), FONE(3), "5551988887777", FONE(1)]);
  });

  it("número de outra organização nunca sai na fila", () => {
    ajustar(`numeros = array['${S(9)}','${S(1)}']::uuid[]`);
    expect(cliques(2)).toEqual([FONE(1), FONE(1)]);
  });
});

describe("os limites da tabela", () => {
  it("recusa link sem destino, avulso com letra, endereço sem https e slug repetido", () => {
    const mudar = (c: string) =>
      erroDe(`update public.ad_tracking_link_rodizio set ${c} where link_id = '${LINK}';`);
    expect(mudar("numeros = '{}'")).toContain("tem_destino");
    expect(mudar("avulsos = array['abc']")).toContain("avulsos_check");
    expect(mudar("destino_url = 'http://x.com'")).toContain("destino_url_check");
    expect(mudar("numeros = '{}', destino_url = 'https://x.com/a'")).toBe("");
    expect(
      erroDe(`begin;
        insert into public.ad_tracking_links(id,organization_id,name,whatsapp_e164,message_template,use_case)
          values ('${S(8)}','${OUTRA}','X','+${FONE(9)}','Olá','site');
        insert into public.ad_tracking_link_rodizio(link_id,organization_id,slug,numeros)
          values ('${S(8)}','${OUTRA}','comercial', array['${S(9)}']::uuid[]); rollback;`),
    ).toContain("slug_uk");
  });

  it("ninguém logado executa as funções", () => {
    expect(
      sql(`select has_function_privilege('authenticated','public.fn_rodizio_proximo_numero(uuid,boolean)','execute'),
                  has_function_privilege('anon','public.fn_metricas_links_rodizio(uuid,timestamptz,timestamptz)','execute'),
                  has_function_privilege('service_role','public.fn_rodizio_proximo_numero(uuid,boolean)','execute');`),
    ).toBe("f|f|t");
  });
});

describe("o funil", () => {
  it("conta cliques do período e não vaza para outra organização", () => {
    const saida = sql(`begin;
      insert into public.meta_ads_click_refs(organization_id,token,tracking_link_id,utm,created_at)
        values ('${GOV_ORG}','2ABCDE','${LINK}','{"utm_source":"site"}', now()), ('${GOV_ORG}','3ABCDE','${LINK}','{"utm_source":"site"}', now() - interval '10 days');
      select cliques,conversas,vendas from public.fn_metricas_links_rodizio('${GOV_ORG}', now() - interval '1 day', null);
      select cliques from public.fn_metricas_links_rodizio('${GOV_ORG}', null, null);
      select count(*) from public.fn_metricas_links_rodizio('${OUTRA}', null, null); rollback;`);
    expect(saida).toContain("1|0|0\n2\n0");
  });
});
