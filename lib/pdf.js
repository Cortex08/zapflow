// Extrai texto de PDF sem nenhuma dependência externa.
// O projeto do ZapFlow roda sem npm, então o parser é todo nosso.
// Serve para o dono subir o "Critérios de Locação" em PDF e a IA passar a usar esse conteúdo.
//
// Como funciona: o PDF guarda o texto em "streams" comprimidos (FlateDecode). Cada página
// desenha letras com comandos (Tj/TJ). Quando a fonte é um subset com codificação própria,
// cada código precisa ser traduzido — é o que a tabela "ToUnicode" (cmap) faz.
//
// O detalhe que faz diferença: o NOME de uma fonte (ex.: "/F10") pode apontar para objetos
// DIFERENTES em páginas diferentes do mesmo PDF. Por isso as fontes são resolvidas por
// página (escopo), nunca por um mapa global — se fosse global, metade do documento sairia
// com letras trocadas (o que acontecia antes deste ajuste).
import zlib from 'node:zlib';

/* ---- cmap: traduz código da fonte -> caractere Unicode ---- */
function parseCMap(txt) {
  const mapa = new Map();
  for (const bloco of txt.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const m of bloco[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g))
      mapa.set(parseInt(m[1], 16), hexToStr(m[2]));
  }
  for (const bloco of txt.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const m of bloco[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) {
      const a = parseInt(m[1], 16), b = parseInt(m[2], 16), c = parseInt(m[3], 16);
      for (let k = a; k <= b && k - a < 65536; k++) mapa.set(k, String.fromCodePoint(c + (k - a)));
    }
  }
  return mapa;
}
function hexToStr(hex) {
  let s = '';
  for (let i = 0; i + 3 < hex.length + 1; i += 4) s += String.fromCharCode(parseInt(hex.substr(i, 4), 16));
  return s;
}

/* ---- índice de objetos do PDF ---- */
function bal(txt, i) {              // i aponta para "<<" -> devolve o dicionário balanceado
  let depth = 0;
  for (let k = i; k < txt.length - 1; k++) {
    if (txt[k] === '<' && txt[k + 1] === '<') { depth++; k++; }
    else if (txt[k] === '>' && txt[k + 1] === '>') { depth--; k++; if (!depth) return txt.slice(i, k + 1); }
  }
  return txt.slice(i);
}
function dictDe(corpo) {            // o dicionário (sem o stream) de um objeto
  const i = corpo.indexOf('<<');
  if (i < 0) return '';
  return bal(corpo, i);
}
function indexar(buf) {
  const texto = buf.toString('latin1');
  const objs = new Map();
  for (const m of texto.matchAll(/(\d+)\s+0\s+obj\b/g)) {
    const fim = texto.indexOf('endobj', m.index);
    const corpo = texto.slice(m.index, fim < 0 ? texto.length : fim);
    const dict = dictDe(corpo);
    objs.set(m[1], { id: m[1], ini: m.index, corpo, dict, stream: null });
  }
  // o stream de cada objeto (quando houver)
  for (const o of objs.values()) {
    const mm = /(?<!end)stream\r?\n/.exec(o.corpo);   // "endstream" também contém "stream"
    if (!mm) continue;
    const ini = o.ini + mm.index + mm[0].length;      // posição no arquivo (bytes == chars em latin1)
    const fim = buf.indexOf('endstream', ini);
    if (fim < 0) continue;
    const cru = buf.subarray(ini, fim);
    let d = null;
    for (const cut of [0, 1, 2]) {                    // o fim do stream costuma ter \n sobrando
      try { d = zlib.inflateSync(cru.subarray(0, cru.length - cut)); break; } catch {}
    }
    if (!d) { try { d = zlib.inflateRawSync(cru); } catch {} }
    if (!d) { try { d = zlib.unzipSync(cru)[0] || cru; } catch { d = cru; } }
    o.stream = { ini, fim, dados: d };
  }
  return { texto, objs };
}

/* ---- dicionários: pegar o valor de uma chave ---- */
function valor(dict, chave) {
  if (!dict) return null;
  const re = new RegExp('/' + chave + '(?![A-Za-z0-9])');
  const m = re.exec(dict);
  if (!m) return null;
  let k = m.index + m[0].length;
  while (k < dict.length && /\s/.test(dict[k])) k++;
  if (dict.startsWith('<<', k)) return { tipo: 'dict', valor: bal(dict, k) };
  if (dict[k] === '[') {
    let d = 0;
    for (let j = k; j < dict.length; j++) {
      if (dict[j] === '[') d++;
      else if (dict[j] === ']') { d--; if (!d) return { tipo: 'array', valor: dict.slice(k, j + 1) }; }
    }
  }
  const ref = /^(\d+)\s+(\d+)\s+R/.exec(dict.slice(k));
  if (ref) return { tipo: 'ref', num: ref[1] };
  const num = /^(\d+)/.exec(dict.slice(k));
  if (num) return { tipo: 'num', valor: num[1] };
  const nome = /^\/([^\s/[\]<>]+)/.exec(dict.slice(k));   // nome: /Type0, /Identity-H, ...
  if (nome) return { tipo: 'nome', valor: nome[1] };
  return { tipo: 'outro', valor: dict.slice(k, k + 40) };
}
function dictDeRef(ctx, num) {
  const o = ctx.objs.get(String(num));
  return o ? o.dict : null;
}
function resolver(ctx, v) {          // se for ref, devolve o dicionário do objeto
  if (!v) return null;
  if (v.tipo === 'dict') return v.valor;
  if (v.tipo === 'ref') return dictDeRef(ctx, v.num);
  return null;
}

/* ---- fontes do escopo de uma página ---- */
function mapaFontes(ctx, recursos) {
  const mapa = new Map();
  const fd = resolver(ctx, valor(recursos, 'Font'));
  if (!fd) return mapa;
  for (const m of fd.matchAll(/\/([A-Za-z0-9#+._-]+)\s+(\d+)\s+0\s+R/g)) mapa.set(m[1], m[2]);
  return mapa;
}
/* Larguras dos glifos (/W e /DW): dizem o tamanho exato de cada letra.
   Sem isso a gente chuta onde acaba uma palavra e onde comeca a outra. */
function largurasFonte(ctx, fontDict) {
  const res = { w: new Map(), dw: 1000 };
  const df = valor(fontDict, 'DescendantFonts');
  const dd = df && df.tipo === 'array' ? dictDeRef(ctx, (df.valor.match(/(\d+)\s+\d+\s+R/) || [])[1]) : null;
  if (!dd) return res;
  const dw = valor(dd, 'DW');
  if (dw && dw.tipo === 'num') res.dw = parseFloat(dw.valor) || 1000;
  const wArr = valor(dd, 'W');
  if (!wArr || wArr.tipo !== 'array') return res;
  // /W aceita duas formas:
  //   c [w1 w2 ...]  -> a partir do CID c, uma largura por CID
  //   c1 c2 w        -> do CID c1 ate o c2, todos com a largura w
  const toks = wArr.valor.match(/\[|\]|[-+]?[\d.]+/g) || [];
  let i = 0;
  while (i < toks.length) {
    if (toks[i] === '[') { i++; continue; }        // colchete solto
    if (toks[i] === ']') { i++; continue; }
    const c = parseFloat(toks[i]); i++;
    if (Number.isNaN(c)) continue;
    if (toks[i] === '[') {                          // c [w1 w2 ...]
      i++;
      let k = 0;
      while (i < toks.length && toks[i] !== ']') {
        const v = parseFloat(toks[i]);
        if (!Number.isNaN(v)) res.w.set(c + k, v);
        k++; i++;
      }
      i++;                                          // fecha ]
    } else {
      const c2 = parseFloat(toks[i]); i++;
      const v = parseFloat(toks[i]); i++;
      if (!Number.isNaN(c2) && !Number.isNaN(v)) {
        for (let k = c; k <= c2 && k - c < 65536; k++) res.w.set(k, v);
      }
    }
  }
  return res;
}
function infoFonte(ctx, objId, cache) {
  if (cache.has(objId)) return cache.get(objId);
  const o = ctx.objs.get(String(objId));
  let info = { cmap: null, doisBytes: false, larg: { w: new Map(), dw: 1000 } };
  if (o) {
    const st = valor(o.dict, 'Subtype');
    info.doisBytes = st && st.valor === 'Type0';
    const tu = valor(o.dict, 'ToUnicode');
    const tuId = tu && tu.tipo === 'ref' ? tu.num : null;
    const tuObj = tuId ? ctx.objs.get(String(tuId)) : null;
    if (tuObj && tuObj.stream) {
      try {
        const cm = parseCMap(tuObj.stream.dados.toString('latin1'));
        if (cm.size) info.cmap = cm;
      } catch {}
    }
    info.larg = largurasFonte(ctx, o.dict);
  }
  cache.set(objId, info);
  return info;
}

/* ---- texto de um conteudo (comandos Tj/TJ) ----
   O PDF posiciona o texto de tres jeitos: "Tm" (posicao absoluta), "Td" (deslocamento) e
   "cm" (matriz de transformacao, que desloca blocos inteiros). A gente acompanha a
   matriz (CTM) para saber onde cada trecho realmente cai na pagina -- sem isso, tudo
   vira uma linha so. Depois, os trechos viram linhas agrupando por altura. */
function mult(m, n) {                  // multiplica duas matrizes 2D (a.b)
  return [
    m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3],
    m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3],
    m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5],
  ];
}
function ponto(m, x, y) { return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]; }

function textoDoConteudo(conteudo, ctx, mapaFontesPagina, cacheFontes) {
  const trechos = [];
  let fonteAtual = null;            // info da fonte em uso
  let tx = 0, ty = 0;               // posicao do texto (espaco do texto)
  let lx = 0, ly = 0;               // origem da linha (para o Td)
  let tam = 12;
  let ctm = [1, 0, 0, 1, 0, 0];     // matriz de transformacao atual
  const pilha = [];

  const fonte = (nome) => {
    const id = mapaFontesPagina.get(nome);
    if (!id) { fonteAtual = null; return null; }
    fonteAtual = infoFonte(ctx, id, cacheFontes);
    return fonteAtual;
  };
  // Cada glifo vira um trecho com a posicao exata: a largura da letra vem da fonte,
  // entao sabemos onde uma palavra acaba e a outra comeca.
  const mostra = (txt, glifos) => {
    const escala = Math.sqrt(Math.abs(ctm[0] * ctm[3])) || 1;
    const larg = fonteAtual && fonteAtual.larg ? fonteAtual.larg : { w: new Map(), dw: 1000 };
    let cursor = tx;                          // cursor no espaco do texto
    const lista = glifos || [];
    lista.forEach((g, k) => {
      const [gx, gy] = ponto(ctm, cursor, ty);
      if (g.char && g.char.trim()) trechos.push({ txt: g.char, x: gx, y: gy, tam: tam * escala, w: g.w });
      cursor += g.avanco / 1000 * tam;
    });
    tx = cursor;                             // o texto avanca para o proximo
  };

  const tokens = conteudo.toString('latin1').matchAll(
    /\/([A-Za-z0-9#+._-]+)\s+([\d.]+)\s+Tf|([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+cm|q|Q|([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+Tm|([-\d.]+)\s+([-\d.]+)\s+(?:Td|TD)|(\[[^\]]*\])\s*TJ|(\((?:\\.|[^\\)])*\))\s*Tj|(<[0-9A-Fa-f\s]*>)\s*Tj|T\*/g);

  for (const t of tokens) {
    if (t[1] !== undefined) { fonte(t[1]); tam = parseFloat(t[2]) || tam; continue; }
    if (t[3] !== undefined) {                      // cm: desloca tudo o que vem depois
      ctm = mult([t[3], t[4], t[5], t[6], t[7], t[8]], ctm);
      continue;
    }
    if (t[0] === 'q') { pilha.push(ctm.slice()); continue; }
    if (t[0] === 'Q') { if (pilha.length) ctm = pilha.pop(); continue; }
    if (t[9] !== undefined) {                      // Tm: matriz do texto (posicao absoluta)
      tx = parseFloat(t[13]); ty = parseFloat(t[14]); lx = tx; ly = ty; continue;
    }
    if (t[15] !== undefined) {                     // Td/TD: deslocamento em relacao a linha
      lx += parseFloat(t[15]); ly += parseFloat(t[16]); tx = lx; ty = ly; continue;
    }
    if (t[17] !== undefined) {                     // TJ: array
      const glifos = [];
      for (const p of t[17].matchAll(/\((?:\\.|[^\\)])*\)|<[0-9A-Fa-f\s]*>|-?[\d.]+/g)) {
        const p2 = p[0];
        if (p2.startsWith('(')) glifos.push(...glifosDe(p2.slice(1, -1), fonteAtual, false));
        else if (p2.startsWith('<')) glifos.push(...glifosDe(p2.slice(1, -1), fonteAtual, true));
        else { const n = parseFloat(p2); if (n < -120) glifos.push({ char: ' ', avanco: 250, w: 250 }); }
      }
      mostra('', glifos); continue;
    }
    if (t[18] !== undefined) { mostra('', glifosDe(t[18].slice(1, -1), fonteAtual, false)); continue; }
    if (t[19] !== undefined) { mostra('', glifosDe(t[19].slice(1, -1), fonteAtual, true)); continue; }
    if (t[0] === 'T*') { ly -= tam * 1.2; lx = tx; tx = lx; ty = ly; }
  }
  return trechos;
}

/* Monta as linhas a partir dos trechos posicionados:
   agrupa por altura (mesma linha = mesmo "y"), ordena da esquerda para a direita. */
function linhasDe(trechos) {
  if (!trechos.length) return [];
  const ordenados = [...trechos].sort((a, b) => b.y - a.y || a.x - b.x);
  const linhas = [];
  let atual = null;
  for (const t of ordenados) {
    const tol = Math.max(t.tam * 0.5, 1.2);        // mesma linha se a altura e parecida
    if (!atual || Math.abs(atual.y - t.y) > tol) {
      atual = { y: t.y, tam: t.tam, itens: [t] };
      linhas.push(atual);
    } else {
      atual.itens.push(t);
      atual.tam = Math.max(atual.tam, t.tam);
      atual.y = (atual.y * (atual.itens.length - 1) + t.y) / atual.itens.length;
    }
  }
  return linhas.map(l => {
    l.itens.sort((a, b) => a.x - b.x);
    let txt = '';
    let fim = null;
    for (const it of l.itens) {
      if (fim !== null) {
        const folga = it.x - fim;
        if (folga > it.tam * 0.12) txt += ' ';    // buraco = palavra nova
      }
      txt += it.txt;
      fim = it.x + (it.w || it.tam * 0.5) / 1000 * it.tam;   // largura real do glifo
    }
    return { texto: txt.replace(/\s+/g, ' ').trim(), x: l.itens[0].x, y: l.y };
  }).filter(l => l.texto);
}

/* Quebra a string do PDF em glifos: caractere + codigo (para achar a largura). */
function glifosDe(s, fonte, ehHex) {
  const bytes = bytesDe(s, ehHex);
  const cmap = fonte && fonte.cmap;
  const larg = fonte && fonte.larg ? fonte.larg : { w: new Map(), dw: 1000 };
  const dois = !!(fonte && fonte.doisBytes);
  const saida = [];
  const passo = dois ? 2 : 1;
  for (let i = 0; i + passo <= bytes.length; i += passo) {
    const cod = dois ? ((bytes[i] << 8) | bytes[i + 1]) : bytes[i];
    const ch = cmap && cmap.size ? (cmap.get(cod) ?? '') : String.fromCharCode(cod);
    const w = larg.w.has(cod) ? larg.w.get(cod) : larg.dw;
    saida.push({ char: ch, cod, w, avanco: w });
  }
  if (bytes.length % passo) {
    const cod = bytes[bytes.length - 1];
    const w = larg.w.has(cod) ? larg.w.get(cod) : larg.dw;
    saida.push({ char: '', cod, w, avanco: w });
  }
  return saida;
}
/* Converte a string do PDF (literal ou hexadecimal) em bytes. */
function bytesDe(s, ehHex) {
  if (ehHex) {
    const hex = s.replace(/\s/g, '');
    const b = [];
    for (let i = 0; i + 2 <= hex.length; i += 2) b.push(parseInt(hex.substr(i, 2), 16));
    return b;
  }
  const bytes = [];
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '\\') {
      const n = s[++i];
      if (n === 'n') bytes.push(10); else if (n === 'r') bytes.push(13); else if (n === 't') bytes.push(9);
      else if (n === 'b') bytes.push(8); else if (n === 'f') bytes.push(12);
      else if (n === '\\') bytes.push(92); else if (n === '(') bytes.push(40); else if (n === ')') bytes.push(41);
      else if (n >= '0' && n <= '7') { let oct = n; while (oct.length < 3 && s[i + 1] >= '0' && s[i + 1] <= '7') oct += s[++i]; bytes.push(parseInt(oct, 8)); }
      else if (n === '\n') { /* ignorado */ }
      else bytes.push(n.charCodeAt(0));
    } else bytes.push(ch.charCodeAt(0));
  }
  return bytes;
}
// string do PDF -> texto
function decodifica(s, fonte, ehHex) {
  let out = '';
  const cmap = fonte && fonte.cmap;
  const doisBytes = !!(fonte && fonte.doisBytes);
  if (ehHex) {
    const hex = s.replace(/\s/g, '');
    if (cmap && cmap.size) {
      const passo = doisBytes ? 4 : 2;
      for (let i = 0; i + passo <= hex.length; i += passo) out += cmap.get(parseInt(hex.substr(i, passo), 16)) ?? '';
      return out;
    }
    for (let i = 0; i + 2 <= hex.length; i += 2) out += String.fromCharCode(parseInt(hex.substr(i, 2), 16));
    return out;
  }
  // literal: escapes do PDF
  const bytes = [];
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '\\') {
      const n = s[++i];
      if (n === 'n') bytes.push(10); else if (n === 'r') bytes.push(13); else if (n === 't') bytes.push(9);
      else if (n === 'b') bytes.push(8); else if (n === 'f') bytes.push(12);
      else if (n === '\\') bytes.push(92); else if (n === '(') bytes.push(40); else if (n === ')') bytes.push(41);
      else if (n >= '0' && n <= '7') { let oct = n; while (oct.length < 3 && s[i + 1] >= '0' && s[i + 1] <= '7') oct += s[++i]; bytes.push(parseInt(oct, 8)); }
      else if (n === '\n') { /* linha nova ignorada */ }
      else bytes.push(n.charCodeAt(0));
    } else bytes.push(ch.charCodeAt(0));
  }
  if (cmap && cmap.size) {
    const passo = doisBytes ? 2 : 1;
    for (let i = 0; i + passo <= bytes.length; i += passo) {
      const cod = passo === 2 ? (bytes[i] << 8) | bytes[i + 1] : bytes[i];
      out += cmap.get(cod) ?? '';
    }
    return out;
  }
  return Buffer.from(bytes).toString('latin1');
}

/* ---- páginas: ordem do catálogo e escopo de cada uma ---- */
function paginasOrdem(ctx) {
  // catálogo -> /Pages -> /Kids (a ordem das páginas é a ordem do PDF)
  const cat = [...ctx.objs.values()].find(o => /\/Type\s*\/Catalog/.test(o.dict));
  const raiz = cat && valor(cat.dict, 'Pages');
  const ordem = [];
  // sem detecção de ciclo nem limite de profundidade (diferente da irmã coleta(), que já tem
  // as duas coisas): um PDF malformado ou propositalmente circular (um /Kids que aponta de
  // volta pra um nó ancestral da árvore de páginas) derrubava o processo inteiro com stack
  // overflow só de tentar abrir o arquivo (caso real citado: "Critérios de Locação"; bug
  // corrigido em dez/2026)
  const vistosPg = new Set();
  const visita = (num, profundidade = 0) => {
    if (profundidade > 60 || vistosPg.has(num)) return; vistosPg.add(num);
    const d = dictDeRef(ctx, num);
    if (!d) return;
    const tipo = valor(d, 'Type');
    const kids = valor(d, 'Kids');
    if (kids && kids.tipo === 'array') {
      for (const m of kids.valor.matchAll(/(\d+)\s+(\d+)\s+R/g)) visita(m[1], profundidade + 1);
      return;
    }
    ordem.push(String(num));
  };
  if (raiz && raiz.tipo === 'ref') visita(raiz.num);
  if (!ordem.length) {
    // sem catálogo: pega as páginas pelo número do objeto (ordem de criação)
    for (const o of ctx.objs.values()) if (/\/Type\s*\/Page(?![s])/.test(o.dict)) ordem.push(o.id);
    ordem.sort((a, b) => Number(a) - Number(b));
  }
  return ordem;
}
function recursosDaPagina(ctx, num) {
  const d = dictDeRef(ctx, num);
  if (!d) return null;
  let rec = resolver(ctx, valor(d, 'Resources'));
  if (!rec) {                      // herdado do nó /Pages
    const pai = valor(d, 'Parent');
    if (pai && pai.tipo === 'ref') {
      const pd = dictDeRef(ctx, pai.num);
      rec = pd ? resolver(ctx, valor(pd, 'Resources')) : null;
    }
  }
  return rec;
}

/* ---- percorre o conteúdo de uma página (inclui formulários / XObjects) ---- */
function coleta(ctx, pagId, linhas, cache, vistos, profundidade = 0) {
  if (profundidade > 6) return;
  const d = dictDeRef(ctx, pagId);
  if (!d) return;
  const rec = recursosDaPagina(ctx, pagId);
  const fontes = mapaFontes(ctx, rec);

  // conteúdo da página
  const cont = valor(d, 'Contents');
  const ids = [];
  if (cont && cont.tipo === 'ref') ids.push(cont.num);
  else if (cont && cont.tipo === 'array') for (const m of cont.valor.matchAll(/(\d+)\s+(\d+)\s+R/g)) ids.push(m[1]);
  for (const id of ids) {
    const o = ctx.objs.get(String(id));
    if (!o || !o.stream) continue;
    const t = o.stream.dados.toString('latin1');
    if (!/BT[\s\S]*?(Tj|TJ)/.test(t)) continue;
    for (const l of linhasDe(textoDoConteudo(o.stream.dados, ctx, fontes, cache))) linhas.push(l);
  }

  // formulários (XObjects) dentro da página: podem ter texto e fontes próprias
  const xo = rec ? resolver(ctx, valor(rec, 'XObject')) : null;
  if (!xo) return;
  for (const m of xo.matchAll(/\/([A-Za-z0-9#+._-]+)\s+(\d+)\s+0\s+R/g)) {
    const oid = String(m[2]);
    if (vistos.has(oid)) continue;
    vistos.add(oid);
    const oo = ctx.objs.get(oid);
    if (!oo || !oo.stream) continue;
    const sub = valor(oo.dict, 'Subtype');
    if (!sub || sub.valor !== 'Form') continue;
    const t = oo.stream.dados.toString('latin1');
    if (/BT[\s\S]*?(Tj|TJ)/.test(t)) {
      const subRec = resolver(ctx, valor(oo.dict, 'Resources')) || rec;
      const subFontes = mapaFontes(ctx, subRec);
      for (const l of linhasDe(textoDoConteudo(oo.stream.dados, ctx, subFontes, cache))) linhas.push(l);
    }
    // formulários aninhados
    coleta(ctx, oid, linhas, cache, vistos, profundidade + 1);
  }
}

/** Extrai o texto de um PDF (Buffer). Devolve string. */
export function extrairTextoPdf(buffer) {
  if (!Buffer.isBuffer(buffer)) buffer = Buffer.from(buffer);
  const ctx = indexar(buffer);
  const cache = new Map();
  const linhas = [];
  for (const pag of paginasOrdem(ctx)) coleta(ctx, pag, linhas, cache, new Set());
  if (!linhas.length) {
    // nenhum /Type /Page encontrado: varre todos os streams com texto (último recurso)
    for (const o of ctx.objs.values()) {
      if (!o.stream) continue;
      const t = o.stream.dados.toString('latin1');
      if (!/BT[\s\S]*?(Tj|TJ)/.test(t)) continue;
      const fontes = mapaFontes(ctx, o.dict);
      for (const l of linhasDe(textoDoConteudo(o.stream.dados, ctx, fontes, cache))) linhas.push(l);
    }
  }
  return linhas.map(l => l.texto).join('\n')
    .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** Extrai e limpa para virar base de conhecimento da IA. */
export function extrairConhecimentoPdf(buffer) {
  const txt = extrairTextoPdf(buffer);
  return txt
    .split('\n').map(l => l.trim()).filter(Boolean)
    .filter(l => !/^[-–—•\s]*$/.test(l))
    .join('\n');
}
