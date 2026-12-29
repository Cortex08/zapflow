// Downloads embutidos: o painel entrega o próprio projeto (.zip), os instaladores, o compose e um .env pronto.
// Sem dependências: o .zip é montado aqui mesmo (zlib + CRC-32).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TOP = ['server.js', 'package.json', 'Dockerfile', 'docker-compose.yml', 'docker-compose.gpu.yml', 'docker-compose.msn.yml', '.dockerignore', '.env.example', 'README.md', 'INSTALAR-ZAPFLOW.bat', 'APLICAR-CORRECOES.bat', 'VERIFICAR-CANAIS.bat', 'instalar.ps1', 'abrir.bat', 'ligar-acesso-remoto.bat', 'desligar-acesso-remoto.bat', 'ligar-acesso-remoto.sh', 'desligar-acesso-remoto.sh', 'iniciar.bat', 'iniciar.sh', 'parar.bat', 'parar.sh'];
const DIRS = ['lib', 'public', 'ig', 'msn', 'dev'];
const SKIP = new Set(['node_modules', 'data', '.git', '__pycache__', '.env', 'crm_token.txt', 'instalar.log', '.gpu', 'backups']);

const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = buf => { if (zlib.crc32) return zlib.crc32(buf) >>> 0; let c = 0xFFFFFFFF; for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };

function walk(rel, out) {
  const abs = path.join(ROOT, rel); let st; try { st = fs.statSync(abs); } catch { return; }
  if (st.isDirectory()) { for (const n of fs.readdirSync(abs).sort()) if (!SKIP.has(n)) walk(path.posix.join(rel, n), out); }
  else if (st.isFile()) out.push({ rel, abs, mode: st.mode & 0o111 ? 0o755 : 0o644, mtime: st.mtime });
}
export function projectFiles() { const out = []; for (const f of TOP) walk(f, out); for (const d of DIRS) walk(d, out); return out; }

/** .zip (deflate, UTF-8, com permissões Unix para o iniciar.sh ficar executável). */
export function buildZip(prefix = 'zapflow/') {
  const parts = [], central = []; let offset = 0;
  for (const f of projectFiles()) {
    const name = Buffer.from(prefix + f.rel, 'utf8'), data = fs.readFileSync(f.abs), comp = zlib.deflateRawSync(data, { level: 9 }), useComp = comp.length < data.length;
    const body = useComp ? comp : data, crc = crc32(data), d = f.mtime;
    const dosT = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), dosD = (Math.max(0, d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0800, 6); h.writeUInt16LE(useComp ? 8 : 0, 8); h.writeUInt16LE(dosT, 10); h.writeUInt16LE(dosD, 12); h.writeUInt32LE(crc, 14); h.writeUInt32LE(body.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(name.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(0x031E, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8); c.writeUInt16LE(useComp ? 8 : 0, 10); c.writeUInt16LE(dosT, 12); c.writeUInt16LE(dosD, 14); c.writeUInt32LE(crc, 16); c.writeUInt32LE(body.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(name.length, 28); c.writeUInt32LE(((0o100000 | f.mode) << 16) >>> 0, 38); c.writeUInt32LE(offset, 42);
    parts.push(h, name, body); central.push(Buffer.concat([c, name])); offset += 30 + name.length + body.length;
  }
  const cd = Buffer.concat(central), end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(central.length, 8); end.writeUInt16LE(central.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, end]);
}

const hex = n => crypto.randomBytes(n).toString('hex');
/** .env novo, com senhas aleatórias (nunca expõe as senhas do servidor que está rodando). */
export function freshEnv() {
  const t = fs.readFileSync(path.join(ROOT, '.env.example'), 'utf8');
  const ig = hex(16);
  return t.replace(/^EVOLUTION_API_KEY=.*$/m, 'EVOLUTION_API_KEY=' + hex(24)).replace(/^POSTGRES_PASSWORD=.*$/m, 'POSTGRES_PASSWORD=' + hex(16)).replace(/^IG_API_KEY=.*$/m, 'IG_API_KEY=' + ig).replace(/^MSN_API_KEY=.*$/m, 'MSN_API_KEY=' + ig).replace(/^ADMIN_PASS=.*$/m, 'ADMIN_PASS=' + hex(6));
}

const FILES = {
  'zapflow.zip': { label: 'Projeto completo', file: 'zapflow.zip', type: 'application/zip', build: () => buildZip() },
  'iniciar.bat': { label: 'Instalador Windows', file: 'iniciar.bat', type: 'application/octet-stream', build: () => fs.readFileSync(path.join(ROOT, 'iniciar.bat')) },
  'iniciar.sh': { label: 'Instalador Linux / Mac', file: 'iniciar.sh', type: 'application/x-sh', build: () => fs.readFileSync(path.join(ROOT, 'iniciar.sh')) },
  'docker-compose.yml': { label: 'docker-compose.yml', file: 'docker-compose.yml', type: 'text/yaml; charset=utf-8', build: () => fs.readFileSync(path.join(ROOT, 'docker-compose.yml')) },
  'docker-compose.msn.yml': { label: 'docker-compose.msn.yml', file: 'docker-compose.msn.yml', type: 'text/yaml; charset=utf-8', build: () => fs.readFileSync(path.join(ROOT, 'docker-compose.msn.yml')) },
  'zapflow.env': { label: '.env pronto', file: 'zapflow.env', type: 'text/plain; charset=utf-8', build: () => Buffer.from(freshEnv()) },
};
export const setupNames = () => Object.keys(FILES);
export function setupFile(name) { const f = FILES[name]; if (!f) return null; const buf = f.build(); return { buf, type: f.type, file: f.file }; }
let zipSize = { at: 0, n: 0 };
export function setupInfo() {
  return Object.entries(FILES).map(([name, f]) => { let size = null; try { if (name === 'zapflow.zip') { if (Date.now() - zipSize.at > 60e3) zipSize = { at: Date.now(), n: f.build().length }; size = zipSize.n; } else size = f.build().length; } catch {} return { name, label: f.label, file: f.file, size }; });
}
