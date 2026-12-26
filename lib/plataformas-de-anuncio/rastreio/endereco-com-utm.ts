// O endereço de divulgação de um link com rodízio (fork NODZ).

export interface UtmDoLink {
  utm_source: string;
  utm_medium: string;
  utm_campaign: string;
  utm_content: string;
}

/** "Área de membros" → "area-de-membros": grafias diferentes não viram duas origens no painel. */
export function paraUtm(valor: string): string {
  return valor
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function enderecoComUtm(url: string, utm: UtmDoLink): string {
  const busca = Object.entries(utm)
    .map(([nome, valor]) => [nome, paraUtm(valor)] as const)
    .filter(([, valor]) => valor)
    .map(([nome, valor]) => `${nome}=${valor}`)
    .join("&");
  return busca ? `${url}?${busca}` : url;
}
