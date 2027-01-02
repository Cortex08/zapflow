// Chamadas para endereços que a EMPRESA escolhe (CRM dela, IA na nuvem dela, foto de imóvel).
//
// O cadastro de empresa é aberto: sem este filtro, qualquer conta nova podia apontar o "CRM" para
// dentro da rede do servidor (Evolution, banco, painel de outra empresa) e ler a resposta pelo
// painel dela. A empresa dona do servidor não passa pelo filtro: os serviços dela moram na rede
// interna do Docker.
import dns from 'node:dns/promises';
import net from 'node:net';
import { currentCompanyId, DEFAULT_COMPANY_ID } from './tenancy.js';

const INTERNO = new net.BlockList();
for (const [r, p] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4]]) INTERNO.addSubnet(r, p, 'ipv4');
for (const [r, p] of [['::', 128], ['::1', 128], ['64:ff9b::', 96], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]]) INTERNO.addSubnet(r, p, 'ipv6');
const daCasa = () => currentCompanyId() === DEFAULT_COMPANY_ID;

/** Recusa endereço que não seja da internet pública (só para empresas que não são donas do servidor). */
export async function garantirPublico(endereco) {
  if (daCasa()) return;
  let u; try { u = new URL(String(endereco)); } catch { throw new Error('Endereço inválido'); }
  if (!/^https?:$/.test(u.protocol)) throw new Error('O endereço precisa começar com http:// ou https://');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const ips = net.isIP(host) ? [host] : (await dns.lookup(host, { all: true }).catch(() => [])).map(x => x.address);
  if (!ips.length) throw new Error(`Não encontrei o endereço ${host}`);
  if (ips.some(ip => INTERNO.check(ip, net.isIPv6(ip) ? 'ipv6' : 'ipv4'))) throw new Error(`O endereço ${host} não pode ser usado aqui`);
}
/** fetch() para endereço escolhido pela empresa: confere antes e não segue redirecionamento. */
export async function buscaExterna(endereco, opcoes = {}) {
  if (daCasa()) return fetch(endereco, opcoes);
  await garantirPublico(endereco);
  return fetch(endereco, { ...opcoes, redirect: 'error' });
}
