/**
 * 401, 403 e 404: a pessoa não tem (ou perdeu) acesso. Os blocos do Inbox não
 * avisam falha nesses casos, para não revelar que existe algo ali (DC-20261228-01).
 */
export function ehRecusaDeAcesso(err: unknown): boolean {
  const status = (err as { status?: unknown } | null | undefined)?.status;
  return status === 401 || status === 403 || status === 404;
}
