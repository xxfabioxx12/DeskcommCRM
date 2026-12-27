/**
 * Liga a conversa que chegou ao clique que a trouxe (fork NODZ, migration 9029).
 *
 * O cliente recebe a mensagem do link sem código nenhum (decisão do dono), então a
 * ligação é pelo que sobra: o mesmo número, o texto igual ao do link e poucos
 * minutos entre um e outro. É estimativa, e entra marcada como tal. Quem mudou o
 * texto fica sem ligação: melhor a menos que errado.
 *
 * Serve só à estatística do painel. A origem na ficha do contato é outra regra
 * (`lib/leads/origem-por-horario.ts`). Falha aqui é LOG: a mensagem já está gravada.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";
import { mensagemDoRodizio } from "./contrato";

export const JANELA_DA_CONVERSA_MINUTOS = 10;

const comparavel = (v: string | null | undefined) =>
  (v ?? "").replace(/\s+/g, " ").trim().toLowerCase();

export async function ligarConversaAoAcesso(
  admin: SupabaseClient,
  entrada: {
    organizationId: string;
    contactId: string;
    conversationId: string;
    messageId: string | null;
    channelSessionId: string;
    texto?: string | null;
  },
): Promise<void> {
  const texto = comparavel(entrada.texto);
  if (!entrada.messageId || !texto) return;
  try {
    const desde = new Date(Date.now() - JANELA_DA_CONVERSA_MINUTOS * 60_000).toISOString();
    const { data, error } = await admin
      .from("ad_rodizio_acessos")
      .select("id,telefone,conversation_id,link:ad_tracking_links(message_template)")
      .eq("organization_id", entrada.organizationId)
      .eq("tipo", "humano")
      .not("telefone", "is", null)
      .gte("criado_em", desde)
      .order("criado_em", { ascending: false })
      .limit(100);
    if (error) throw new Error(error.message);
    const acessos = (data ?? []) as unknown as {
      id: string;
      telefone: string;
      conversation_id: string | null;
      link: { message_template: string } | null;
    }[];
    // A mesma mensagem repetida na conversa não pega o clique de outra pessoa.
    if (acessos.some((a) => a.conversation_id === entrada.conversationId)) return;
    const doTexto = acessos.filter(
      (a) =>
        !a.conversation_id &&
        a.link &&
        comparavel(mensagemDoRodizio(a.link.message_template)) === texto,
    );
    if (doTexto.length === 0) return;

    const { data: sessao, error: erroSessao } = await admin
      .from("channel_sessions")
      .select("phone_number")
      .eq("organization_id", entrada.organizationId)
      .eq("id", entrada.channelSessionId)
      .maybeSingle();
    if (erroSessao) throw new Error(erroSessao.message);
    const fone = ((sessao as { phone_number: string | null } | null)?.phone_number ?? "").replace(
      /\D/g,
      "",
    );
    for (const a of doTexto.filter((x) => x.telefone === fone)) {
      const { data: ligado, error: erroLigar } = await admin
        .from("ad_rodizio_acessos")
        .update({
          contact_id: entrada.contactId,
          conversation_id: entrada.conversationId,
          conversa_em: new Date().toISOString(),
          conversa_prova: "horario",
        })
        .eq("id", a.id)
        .eq("organization_id", entrada.organizationId)
        // Duas conversas juntas não levam o mesmo clique: a segunda tenta o próximo.
        .is("conversation_id", null)
        .select("id")
        .maybeSingle();
      if (erroLigar) throw new Error(erroLigar.message);
      if (ligado) return;
    }
  } catch (e) {
    logger.error("[rastreio.rodizio] conversa não ligada ao clique", {
      conversationId: entrada.conversationId,
      detalhe: e instanceof Error ? e.message.slice(0, 160) : "desconhecido",
    });
  }
}
