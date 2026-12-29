// Acesso de fora do escritório pelo Cloudflare Tunnel (serviço opcional "tunnel" do docker-compose).
// Sem abrir porta no roteador; o link https://….trycloudflare.com é lido do próprio cloudflared.
const METRICS = process.env.TUNNEL_METRICS || 'http://zapflow_tunnel:2000';
let cache = { t: 0, r: null };
export async function statusRemoto(forcar = false) {
  // o teste de "o link responde?" sai pela internet e demora um pouco: guarda por 30 s
  if (!forcar && cache.r && Date.now() - cache.t < 30000) return cache.r;
  let url = '';
  try {
    const r = await fetch(METRICS + '/quicktunnel', { signal: AbortSignal.timeout(2500) });
    const d = await r.json().catch(() => ({}));
    if (!d.hostname) return (cache = { t: Date.now(), r: { ativo: false, ligando: true } }).r;
    url = 'https://' + d.hostname;
  } catch { return (cache = { t: Date.now(), r: { ativo: false } }).r; }
  /* O túnel estar no ar não quer dizer que o link FUNCIONA: às vezes a borda do
     Cloudflare não acha o túnel e o painel mostra "Ligado" com um link morto.
     Por isso o sistema pede /api/health no próprio endereço público e diz a verdade. */
  try {
    const r = await fetch(url + '/api/health', { signal: AbortSignal.timeout(9000) });
    return (cache = { t: Date.now(), r: { ativo: true, url, respondendo: !!r.ok } }).r;
  } catch {
    return (cache = { t: Date.now(), r: { ativo: true, url, respondendo: false } }).r;
  }
}
