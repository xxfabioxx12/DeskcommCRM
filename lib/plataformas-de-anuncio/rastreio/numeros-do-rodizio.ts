/**
 * Os números do rodízio vistos por NÚMERO, não por link (fork NODZ, migration
 * 9026): em quais links cada um está, se está pausado, e a troca de um por outro.
 * As contas são puras; quem grava é `app/actions/settings/numerosDoRodizio.ts`.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { podeAdministrarEmpresa } from "@/lib/auth/pode-administrar-empresa";
import type { ActiveOrg, AuthUser } from "@/lib/auth/types";
import { nomeDoNumeroNovoDoAtendente, numerosBloqueadosPara } from "@/lib/inbox/recorte-do-setor";
import type { LinkComRodizio, numerosDeWhatsapp } from "./rodizio";

export type NumeroDoCrm = Awaited<ReturnType<typeof numerosDeWhatsapp>>[number];

/** O que o banco guarda por telefone, além do que `channel_sessions` já sabe. */
export interface FichaDoNumero {
  telefone: string;
  apelido: string | null;
  pausado: boolean;
}

/** Quem aparece na aba Números: um do CRM (`id`) ou um avulso (só telefone). */
export interface NumeroDoRodizio {
  /** O id da conexão, ou o telefone quando é avulso. É a chave usada nas ações. */
  chave: string;
  doCrm: boolean;
  nome: string | null;
  telefone: string | null;
  status: string | null;
  pausado: boolean;
  links: string[];
}

export const soDigitos = (v: string | null | undefined) => (v ?? "").replace(/\D/g, "");

export async function fichasDosNumeros(
  admin: SupabaseClient,
  orgId: string,
): Promise<FichaDoNumero[]> {
  const { data, error } = await admin
    .from("ad_rodizio_numeros")
    .select("telefone,apelido,pausado")
    .eq("organization_id", orgId);
  if (error) throw new Error(`rodizio_fichas: ${error.message}`);
  return (data ?? []) as FichaDoNumero[];
}

type FilaDoLink = Pick<LinkComRodizio, "id" | "numeros" | "avulsos">;

export function montarNumeros(
  doCrm: NumeroDoCrm[],
  links: FilaDoLink[],
  fichas: FichaDoNumero[],
): NumeroDoRodizio[] {
  const ficha = new Map(fichas.map((f) => [f.telefone, f]));
  const conhecidos = new Set(doCrm.map((n) => soDigitos(n.phone_number)).filter(Boolean));
  const avulsos = new Set([
    ...links.flatMap((l) => l.avulsos),
    ...fichas.map((f) => f.telefone).filter((f) => !conhecidos.has(f)),
  ]);
  return [
    ...doCrm.map((n) => {
      const telefone = soDigitos(n.phone_number) || null;
      return {
        chave: n.id,
        doCrm: true,
        nome: n.display_name,
        telefone,
        status: n.status,
        pausado: telefone ? (ficha.get(telefone)?.pausado ?? false) : false,
        links: links.filter((l) => l.numeros.includes(n.id)).map((l) => l.id),
      };
    }),
    ...[...avulsos].sort().map((telefone) => ({
      chave: telefone,
      doCrm: false,
      nome: ficha.get(telefone)?.apelido ?? null,
      telefone,
      status: null,
      pausado: ficha.get(telefone)?.pausado ?? false,
      links: links.filter((l) => l.avulsos.includes(telefone)).map((l) => l.id),
    })),
  ];
}

const ehAvulso = (chave: string) => /^[1-9][0-9]{7,14}$/.test(chave);

export function comNumero<T extends FilaDoLink>(fila: T, chave: string): T {
  if (fila.numeros.includes(chave) || fila.avulsos.includes(chave)) return fila;
  return ehAvulso(chave)
    ? { ...fila, avulsos: [...fila.avulsos, chave] }
    : { ...fila, numeros: [...fila.numeros, chave] };
}

export function semNumero<T extends FilaDoLink>(fila: T, chave: string): T {
  return {
    ...fila,
    numeros: fila.numeros.filter((n) => n !== chave),
    avulsos: fila.avulsos.filter((n) => n !== chave),
  };
}

/** Troca `de` por `para`, no mesmo lugar da fila quando os dois são do mesmo tipo. */
export function trocarNumero<T extends FilaDoLink>(fila: T, de: string, para: string): T {
  if (!fila.numeros.includes(de) && !fila.avulsos.includes(de)) return fila;
  if (fila.numeros.includes(para) || fila.avulsos.includes(para)) return semNumero(fila, de);
  if (ehAvulso(de) !== ehAvulso(para)) return comNumero(semNumero(fila, de), para);
  const trocar = (lista: string[]) => lista.map((n) => (n === de ? para : n));
  return { ...fila, numeros: trocar(fila.numeros), avulsos: trocar(fila.avulsos) };
}

/**
 * Quem cuida dos números: o administrador, ou o atendente que já pode conectar
 * número novo em Conexões (responde pelo setor padrão). É a mesma régua de lá de
 * propósito: quem conecta o número é quem o põe para atender. Falha vira não.
 */
export async function podeCuidarDosNumeros(
  admin: SupabaseClient,
  user: AuthUser,
  org: ActiveOrg,
): Promise<boolean> {
  if (podeAdministrarEmpresa(user, org)) return true;
  if (org.role !== "agent") return false;
  return Boolean(await nomeDoNumeroNovoDoAtendente(admin, org.orgId, user.id).catch(() => null));
}

/** Os números que não são do setor da pessoa. Lança quando não consegue ler: a ação falha fechada. */
export async function numerosDeOutroSetor(
  admin: SupabaseClient,
  user: AuthUser,
  org: ActiveOrg,
): Promise<string[]> {
  if (podeAdministrarEmpresa(user, org)) return [];
  return numerosBloqueadosPara(admin, org.orgId, user.id, org.role);
}
