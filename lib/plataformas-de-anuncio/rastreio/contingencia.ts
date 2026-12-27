/**
 * A página de quem clicou quando nenhum número do grupo pode atender (fork NODZ,
 * migration 9029). Nunca leva sozinha a um número caído: mostra a alternativa que
 * a empresa configurou e deixa a pessoa tentar de novo.
 */
export interface Contingencia {
  titulo: string | null;
  mensagem: string | null;
  rotulo: string | null;
  url: string | null;
}

/** O que aparece quando a empresa não escreveu nada. */
export const CONTINGENCIA_PADRAO = {
  titulo: "Atendimento indisponível no momento",
  mensagem: "Nosso WhatsApp está fora do ar agora. Tente de novo em alguns minutos.",
  rotulo: "Falar por outro canal",
};

const escapar = (v: string) =>
  v.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );

export function paginaDeContingencia(c: Contingencia): Response {
  const url = c.url && /^(https:\/\/|mailto:)\S+$/.test(c.url) ? c.url : null;
  const botao = url
    ? `<a class="b" href="${escapar(url)}">${escapar(c.rotulo || CONTINGENCIA_PADRAO.rotulo)}</a>`
    : "";
  const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${escapar(c.titulo || CONTINGENCIA_PADRAO.titulo)}</title><style>:root{color-scheme:light dark}body{font-family:system-ui,sans-serif;margin:0;min-height:100vh;display:grid;place-items:center;padding:1.5rem;box-sizing:border-box}main{max-width:26rem;text-align:center;line-height:1.5}h1{font-size:1.4rem}p{white-space:pre-line}a{display:block;margin:.75rem 0;padding:.85rem 1rem;border-radius:.6rem;text-decoration:none;color:inherit;border:1px solid #8886}a.b{background:#128c4a;border-color:#128c4a;color:#fff;font-weight:600}</style></head><body><main><h1>${escapar(c.titulo || CONTINGENCIA_PADRAO.titulo)}</h1><p>${escapar(c.mensagem || CONTINGENCIA_PADRAO.mensagem)}</p>${botao}<a href="">Tentar de novo</a></main></body></html>`;
  return new Response(html, {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });
}
