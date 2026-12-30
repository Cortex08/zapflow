// Evolution API simulada, só para testar o ZapFlow sem celular. Uso: node dev/mock-evolution.js
// Controle: POST /mock/scan/:instancia  (simula leitura do QR)  |  POST /mock/inbound/:instancia {from,text}
import http from 'node:http';
const PORT = +process.env.MOCK_PORT || 8080, KEY = process.env.MOCK_KEY || 'test-key';
const inst = new Map(); let qrN = 0;
const historico = new Map(); // nome|remoteJid -> lista de registros (para testar "buscar histórico")
const historicoTotal = new Map(); // nome|remoteJid -> total "real" que a Evolution alega ter (pode ser > que os registros simulados)
const historicoPresa = new Set(); // nome|remoteJid -> simula uma Evolution que ignora o "page" e sempre devolve a página 1
const findMessagesCalls = { n: 0 };
const avatarCalls = { n: 0 };
const HIST_PAGE = 2; // registros por página, só pra simular paginação de verdade no teste
const svg = n => 'data:image/svg+xml;base64,' + Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><rect width="200" height="200" fill="#fff"/><text x="100" y="100" text-anchor="middle" font-size="14">QR ${n}</text></svg>`).toString('base64');
const hook = async (name, event, data) => { const i = inst.get(name); if (!i?.url) return; try { await fetch(i.url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ event, instance: name, data, apikey: KEY }) }); } catch (e) { console.log('hook falhou', e.message); } };
// foto falsa (JPEG 1x1) para simular o cliente mandando a foto do imóvel
const FOTO_B64 = '/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==';
export const sent = [];
const jidLegado = new Set();   // números cujo WhatsApp responde sem o 9 (ver /mock/jidlegado)

// ---- Places API (New) simulada: 150 empresas, máx. 60 por consulta (como no Google) ----
const PLACES = Array.from({ length: 150 }, (_, i) => {
  const mobile = i % 3 !== 0, none = i % 7 === 0, n7 = String(2000000 + i * 131).padStart(7, '0'), n8 = '9' + String(20000000 + i * 131).padStart(8, '0');
  const w = (x) => ({ id: 'P' + i, displayName: { text: 'Papelaria ' + i }, formattedAddress: `Rua ${i}, ${100 + i} - Campinas - SP`, businessStatus: i % 25 === 5 ? 'CLOSED_PERMANENTLY' : 'OPERATIONAL', rating: 4 + (i % 10) / 10, userRatingCount: 10 + i, googleMapsUri: 'https://maps.google.com/?cid=' + i, location: { latitude: -23.0 + Math.floor(i / 15) * 0.02 + (i % 4) * 0.003, longitude: -47.2 + (i % 15) * 0.02 + (i % 3) * 0.004 }, ...x });
  return w(none ? {} : mobile ? { nationalPhoneNumber: `(19) ${n8.slice(0, 5)}-${n8.slice(5)}`, internationalPhoneNumber: `+55 19 ${n8.slice(0, 5)}-${n8.slice(5)}` } : { nationalPhoneNumber: `(19) 3${n7.slice(0, 3)}-${n7.slice(3)}`, internationalPhoneNumber: `+55 19 3${n7.slice(0, 3)}-${n7.slice(3)}` });
});
export const placesCalls = { n: 0 };

const srv = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x'); const send = (s, d) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(d)); };
  let body = {}; try { const c = []; for await (const x of req) c.push(x); body = JSON.parse(Buffer.concat(c).toString() || '{}'); } catch {}
  if (u.pathname === '/') return send(200, { status: 200, message: 'Welcome to the Evolution API, it is working!', version: '2.2.3-mock' });
  if (u.pathname === '/v1/places:searchText') {
    placesCalls.n++; if (req.headers['x-goog-api-key'] !== 'AIzaSy-mock-key-1234567890') return send(403, { error: { code: 403, message: 'API key not valid. Please pass a valid API key.', status: 'PERMISSION_DENIED' } });
    const r = body.locationRestriction?.rectangle;
    if (!r) return send(200, { places: [{ id: 'CITY', displayName: { text: body.textQuery }, location: { latitude: -22.85, longitude: -47.05 }, viewport: { low: { latitude: -23.05, longitude: -47.25 }, high: { latitude: -22.65, longitude: -46.85 } } }] });
    const inside = PLACES.filter(p => p.location.latitude >= r.low.latitude && p.location.latitude <= r.high.latitude && p.location.longitude >= r.low.longitude && p.location.longitude <= r.high.longitude).slice(0, 60);
    const off = Number(body.pageToken) || 0, size = body.pageSize || 20;
    return send(200, { places: inside.slice(off, off + size), ...(off + size < inside.length ? { nextPageToken: String(off + size) } : {}) });
  }
  if (!u.pathname.startsWith('/mock/') && req.headers.apikey !== KEY) return send(401, { status: 401, error: 'Unauthorized', response: { message: 'Unauthorized' } });
  const m = u.pathname.match(/^\/([a-z]+)\/([A-Za-z0-9]+)(?:\/([^/]+))?$/i) || []; const [, g, act, name] = m; const I = name && inst.get(decodeURIComponent(name));
  if (u.pathname === '/instance/create') { const n = body.instanceName; inst.set(n, { state: 'close', url: body.webhook?.url, owner: null }); return send(201, { instance: { instanceName: n, status: 'created' }, hash: 'x', qrcode: { base64: svg(++qrN) } }); }
  if (u.pathname === '/instance/fetchInstances') { const n = u.searchParams.get('instanceName'); return send(200, [...inst].filter(([k]) => !n || k === n).map(([k, v]) => ({ name: k, connectionStatus: v.state, ownerJid: v.owner, profileName: v.owner ? 'Perfil ' + k : null }))); }
  if (g === 'instance' && act === 'connectionState') return I ? send(200, { instance: { instanceName: name, state: I.state } }) : send(404, { status: 404, error: 'Not Found', response: { message: `The "${name}" instance does not exist` } });
  if (g === 'instance' && act === 'connect') { if (!I) return send(404, { response: { message: 'not found' } }); return send(200, { pairingCode: u.searchParams.get('number') ? 'ABCD-1234' : null, code: '2@x', base64: svg(++qrN), count: qrN }); }
  if (g === 'instance' && act === 'logout') { if (!I) return send(404, { response: { message: 'not found' } }); I.state = 'close'; I.owner = null; return send(200, { status: 'SUCCESS' }); }
  if (g === 'instance' && act === 'delete') { inst.delete(decodeURIComponent(name)); return send(200, { status: 'SUCCESS' }); }
  if (g === 'webhook' && act === 'set') { if (I) I.url = body.webhook?.url; return send(200, { webhook: body.webhook }); }
  if (g === 'group' && act === 'fetchAllGroups') { if (!I || I.state !== 'open') return send(400, { response: { message: ['Connection Closed'] } }); return send(200, Array.from({ length: 5 }, (_, k) => ({ id: `1203630000000${k}@g.us`, subject: `Grupo ${name}-${k + 1}`, size: 3, owner: '5511900000001@s.whatsapp.net', creation: 1700000000 + k, announce: k === 1 }))); }
  if (g === 'group' && act === 'participants') { const gj = u.searchParams.get('groupJid') || ''; const n = gj.slice(-7, -5); return send(200, { participants: [{ id: '55119000000' + n + '1@s.whatsapp.net', admin: 'admin', name: 'Ana' }, { id: '55119000000' + n + '2@s.whatsapp.net', admin: null }, { id: '99999@lid', phoneNumber: '55119000000' + n + '3@s.whatsapp.net', admin: null }, { id: '1234@lid', admin: null }] }); }
  if (g === 'chat' && act === 'getBase64FromMediaMessage') { const mid = body.message?.key?.id || body.key?.id; if (!mid) return send(400, { response: { message: ['key.id'] } }); if (body.message?.imageMessage || body.imageMessage) return send(200, { mediaType: 'imageMessage', mimetype: 'image/jpeg', base64: FOTO_B64 }); return send(200, { mediaType: 'audioMessage', mimetype: 'audio/ogg; codecs=opus', base64: Buffer.from('OggS-audio-falso-' + mid).toString('base64') }); }
  // termina em 0000: nunca tem WhatsApp (nenhuma variante). termina em 3333: simula celular antigo que
  // só o WhatsApp reconhece na variante SEM o 9 (12 dígitos) — serve pra testar o fallback do worker.js.
  if (g === 'chat' && act === 'whatsappNumbers') return send(200, (body.numbers || []).map(n => { const s = String(n); const exists = s.endsWith('0000') ? false : s.endsWith('3333') ? s.length === 12 : true; return { exists, jid: s + '@s.whatsapp.net', number: s }; }));
  // foto de perfil fake: número terminado em 9 simula "sem foto" (privado/não tem); os demais ganham uma URL previsível pro teste conferir
  if (g === 'chat' && act === 'fetchProfilePictureUrl') { avatarCalls.n++; return send(200, String(body.number).endsWith('9') ? { wuid: body.number + '@s.whatsapp.net', profilePictureUrl: null } : { wuid: body.number + '@s.whatsapp.net', profilePictureUrl: `https://mock.local/avatar/${body.number}.jpg` }); }
  // simula o que a Evolution guardou de histórico — para testar "buscar histórico antigo".
  // pagina de verdade (HIST_PAGE por vez) e informa o total, pra testar a porcentagem.
  if (g === 'chat' && act === 'findMessages') {
    findMessagesCalls.n++;
    const jid = body.where?.key?.remoteJid || '', chave = decodeURIComponent(name) + '|' + jid;
    const regs = historico.get(chave) || []; const total = historicoTotal.get(chave) ?? regs.length;
    // simula uma Evolution que ignora o "page" pedido e sempre devolve a primeira página —
    // mesmo assim informando pages>1 (pra testar que o ZapFlow não fica martelando ela)
    const page = historicoPresa.has(chave) ? 1 : (body.page || 1), start = (page - 1) * HIST_PAGE;
    return send(200, { messages: { records: regs.slice(start, start + HIST_PAGE), total, pages: Math.max(1, Math.ceil(total / HIST_PAGE)), currentPage: page } });
  }
  if (g === 'mock' && act === 'seedhistorico') {
    const jid = body.from + '@s.whatsapp.net', chave = decodeURIComponent(name) + '|' + jid;
    const regs = (body.msgs || []).map(x => ({ key: { remoteJid: jid, fromMe: !!x.fromMe, id: x.id || ('OLD' + Math.random().toString(36).slice(2, 9)) }, pushName: body.pushName || 'Contato Antigo', message: { conversation: x.text }, messageTimestamp: x.ts }));
    historico.set(chave, regs);
    // `totalReal` simula a Evolution alegando um total maior do que ela de fato devolve
    // nas páginas (ex.: sincronização incompleta do lado dela) — pra testar % parcial.
    historicoTotal.set(chave, body.totalReal || regs.length);
    if (body.presa) historicoPresa.add(chave); else historicoPresa.delete(chave);
    return send(200, { ok: true, total: regs.length });
  }
  if (g === 'message') {
    if (!I || I.state !== 'open') return send(400, { status: 400, error: 'Bad Request', response: { message: ['Connection Closed'] } });
    const number = body.number || ''; if (String(number).endsWith('9999')) return send(400, { status: 400, error: 'Bad Request', response: { message: [{ jid: number + '@s.whatsapp.net', exists: false, number }] } });
    // termina em 3333 (mesma regra do mock de whatsappNumbers acima): celular antigo que o
    // WhatsApp só reconhece SEM o 9 — a Evolution recusa o ENVIO de verdade (não só a checagem em
    // massa) quando chega com o 9 (13 dígitos). Serve pra testar o fallback em instances.js
    // (sendText/sendMedia), que é um bug separado do fallback já testado em worker.js.
    if (String(number).endsWith('3333') && String(number).length === 13) return send(400, { status: 400, error: 'Bad Request', response: { message: [{ jid: number + '@s.whatsapp.net', exists: false, number }] } });
    const id = 'MOCK' + Math.random().toString(36).slice(2, 10).toUpperCase(); sent.push({ name: decodeURIComponent(name), act, number, text: body.text || body.caption || '', id });
    setTimeout(() => hook(decodeURIComponent(name), 'messages.update', { keyId: id, remoteJid: number + '@s.whatsapp.net', fromMe: true, status: 'DELIVERY_ACK' }), 200);
    setTimeout(() => hook(decodeURIComponent(name), 'messages.update', { keyId: id, remoteJid: number + '@s.whatsapp.net', fromMe: true, status: 'READ' }), 600);
    // como a Evolution real: ecoa a mensagem enviada (send.message), às vezes ANTES de quem enviou gravar o id
    // celular antigo: o WhatsApp devolve o número SEM o 9 (55 11 8888-7777), e o eco chega
    // DEPOIS de quem mandou já ter gravado com o número com 9 (ver /mock/jidlegado)
    const legado = jidLegado.has(String(number)), jidEco = legado ? String(number).slice(0, 4) + String(number).slice(5) : number;
    setTimeout(() => hook(decodeURIComponent(name), 'send.message', { key: { remoteJid: jidEco + '@s.whatsapp.net', fromMe: true, id }, message: body.text ? { conversation: body.text } : { imageMessage: { caption: body.caption || '' } }, messageTimestamp: Math.floor(Date.now() / 1000) }), legado ? 1500 : 5);
    return send(201, { key: { remoteJid: number + '@s.whatsapp.net', fromMe: true, id }, status: 'PENDING', message: { conversation: body.text } });
  }
  if (g === 'mock' && act === 'scan') { if (!I) return send(404, {}); I.state = 'open'; I.owner = (body.number || '5511900000' + String(Math.floor(Math.random() * 900 + 100))) + '@s.whatsapp.net'; await hook(decodeURIComponent(name), 'connection.update', { instance: name, state: 'open', statusReason: 200 }); return send(200, { ok: true, owner: I.owner }); }
  if (g === 'mock' && act === 'drop') { if (!I) return send(404, {}); I.state = 'close'; await hook(decodeURIComponent(name), 'connection.update', { instance: name, state: 'close' }); return send(200, { ok: true }); }
  if (g === 'mock' && act === 'inbound') { await hook(decodeURIComponent(name), 'messages.upsert', { key: { remoteJid: body.from + '@s.whatsapp.net', fromMe: false, id: 'IN' + Math.random().toString(36).slice(2, 9) }, pushName: body.pushName || 'Contato Teste', message: { conversation: body.text }, messageTimestamp: Math.floor(Date.now() / 1000) }); return send(200, { ok: true }); }
  if (g === 'mock' && act === 'presence') { const jid = body.from + '@s.whatsapp.net'; await hook(decodeURIComponent(name), 'presence.update', { id: jid, presences: { [jid]: { lastKnownPresence: body.state || 'composing' } } }); return send(200, { ok: true }); }
  // Mensagem escrita há horas, mas entregue só agora (o WhatsApp entrega a fila quando o chip volta)
  if (g === 'mock' && act === 'atrasada') { const atraso = (+body.minutes || 180) * 60; await hook(decodeURIComponent(name), 'messages.upsert', { key: { remoteJid: body.from + '@s.whatsapp.net', fromMe: false, id: 'LT' + Math.random().toString(36).slice(2, 9) }, pushName: body.pushName || 'Contato Teste', message: { conversation: body.text }, messageTimestamp: Math.floor(Date.now() / 1000) - atraso }); return send(200, { ok: true }); }
  if (g === 'mock' && act === 'jidlegado') { jidLegado.add(String(body.number)); return send(200, { ok: true }); }
  if (g === 'mock' && act === 'human') { await hook(decodeURIComponent(name), 'messages.upsert', { key: { remoteJid: body.to + '@s.whatsapp.net', fromMe: true, id: 'HUM' + Math.random().toString(36).slice(2, 9) }, message: { conversation: body.text }, messageTimestamp: Math.floor(Date.now() / 1000) }); return send(200, { ok: true }); }
  if (g === 'mock' && act === 'audio') { await hook(decodeURIComponent(name), 'messages.upsert', { key: { remoteJid: body.from + '@s.whatsapp.net', fromMe: false, id: 'AU' + Math.random().toString(36).slice(2, 9) }, pushName: body.pushName || 'Contato Teste', message: { audioMessage: { seconds: body.seconds || 6, ptt: true, mimetype: 'audio/ogg; codecs=opus' } }, messageTimestamp: Math.floor(Date.now() / 1000) }); return send(200, { ok: true }); }
  // FOTO DO IMÓVEL: o cliente manda a foto da casa que viu no anúncio
  if (g === 'mock' && act === 'foto') { await hook(decodeURIComponent(name), 'messages.upsert', { key: { remoteJid: body.from + '@s.whatsapp.net', fromMe: false, id: 'FT' + Math.random().toString(36).slice(2, 9) }, pushName: body.pushName || 'Cliente Foto', message: { imageMessage: { mimetype: 'image/jpeg', caption: body.caption || '', ...(body.base64 ? { base64: body.base64 } : {}) } }, messageTimestamp: Math.floor(Date.now() / 1000) }); return send(200, { ok: true }); }
  // a foto mas SEM base64 no payload: o ZapFlow tem de pedir o arquivo à Evolution
  if (g === 'mock' && act === 'fotosembase64') { await hook(decodeURIComponent(name), 'messages.upsert', { key: { remoteJid: body.from + '@s.whatsapp.net', fromMe: false, id: 'FB' + Math.random().toString(36).slice(2, 9) }, pushName: body.pushName || 'Cliente Foto', message: { imageMessage: { mimetype: 'image/jpeg', caption: body.caption || '' } }, messageTimestamp: Math.floor(Date.now() / 1000) }); return send(200, { ok: true }); }
  if (g === 'mock' && act === 'places') return send(200, { calls: placesCalls.n });
  if (g === 'mock' && act === 'sent') return send(200, sent);
  if (g === 'mock' && act === 'findmessagescalls') return send(200, { calls: findMessagesCalls.n });
  if (g === 'mock' && act === 'avatarcalls') return send(200, { calls: avatarCalls.n });
  send(404, { error: 'mock: rota não implementada ' + u.pathname });
});
srv.listen(PORT, () => console.log(`Evolution simulada em http://localhost:${PORT} (apikey: ${KEY})`));
