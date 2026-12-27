import { CHANNEL_PROVIDER_WAHA } from "./capabilities";

/** A conexão nasceu de um QR lido no celular (e pode voltar do mesmo jeito)? */
export const ehConexaoPorQr = (provider: string | null | undefined) =>
  provider === CHANNEL_PROVIDER_WAHA;
