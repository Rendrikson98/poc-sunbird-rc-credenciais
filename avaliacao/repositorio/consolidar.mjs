// Consolida saídas do cloc/lizard/git em CSVs. Chamado por medir.sh.
// Uso: node consolidar.mjs sloc <cloc-poc.csv> <cloc-sunbird.csv> <raiz-poc>
//      node consolidar.mjs complexidade <lizard-poc.csv> <lizard-sunbird.csv>
//      node consolidar.mjs sunbird <repo-sunbird> | historico
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const R = 'resultados/';
const norm = (p) => p.replaceAll('\\', '/');
const q = (s) => (/[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s);
const gravar = (nome, linhas) => writeFileSync(R + nome, linhas.join('\n') + '\n');
const git = (...a) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 1 << 28 }).trim();
// separa uma linha CSV respeitando aspas
function csv(linha) {
  const o = []; let c = '', asp = false;
  for (let i = 0; i < linha.length; i++) {
    const ch = linha[i];
    if (asp) { if (ch === '"') { if (linha[i + 1] === '"') { c += '"'; i++; } else asp = false; } else c += ch; }
    else if (ch === '"') asp = true; else if (ch === ',') { o.push(c); c = ''; } else c += ch;
  }
  return [...o, c];
}
const ler = (f) => readFileSync(f, 'utf8').split(/\r?\n/).filter(Boolean).map(csv);

const [modo, a, b, c] = process.argv.slice(2);

if (modo === 'sloc') {
  const tipoDe = (arq, ling) => {
    if (/\.(js|mjs|ts)$/.test(arq)) return 'imperativo';
    if (/\.(json|ya?ml|html|css|prisma)$/.test(arq) || /^\.env/.test(arq.split('/').pop())) return 'declarativo';
    throw new Error(`tipo indefinido para ${arq} (${ling})`);
  };
  const mapa = new Map(ler(process.env.COMPONENTES ?? 'componentes.csv').slice(1).map(([f, k]) => [f, k]));
  const itens = [], clocTot = {};
  for (const [conjunto, f] of [['POC', a], ['SUNBIRD', b]]) {
    clocTot[conjunto] = { n: 0, code: 0, comment: 0, blank: 0 };
    for (const [ling, arq0, br, cm, cd] of ler(f).slice(1)) {
      if (ling === 'SUM') { Object.assign(clocTot[conjunto], { code: +cd, comment: +cm, blank: +br }); continue; }
      const arq = norm(arq0);
      const comp = conjunto === 'POC' ? mapa.get(arq) : arq.split('/')[1];
      // cloc rotula .hbs.html como HTML; aqui vira Handlebars
      itens.push({ conjunto, comp, arq, ling: /\.hbs\.html$/.test(arq) ? 'Handlebars' : ling, cd: +cd, cm: +cm, br: +br, tipo: tipoDe(arq, ling) });
      clocTot[conjunto].n++;
    }
  }
  // falha se algum arquivo contado do POC não estiver mapeado (nunca descartar em silêncio)
  const semMapa = itens.filter((i) => !i.comp).map((i) => i.arq);
  if (semMapa.length) { console.error('FALHA: arquivos do POC sem componente em componentes.csv:\n  ' + semMapa.join('\n  ')); process.exit(1); }
  const vistos = new Set(itens.map((i) => i.arq));
  const sobra = [...mapa.keys()].filter((k) => !vistos.has(k));
  if (sobra.length) { console.error('FALHA: entradas de componentes.csv que não foram medidas:\n  ' + sobra.join('\n  ')); process.exit(1); }

  gravar('sloc-por-arquivo.csv', ['conjunto,componente,arquivo,linguagem,codigo,comentarios,brancos,tipo',
    ...itens.map((i) => [i.conjunto, i.comp, q(i.arq), i.ling, i.cd, i.cm, i.br, i.tipo].join(','))]);

  const porComp = ['conjunto,componente,sloc_declarativo,sloc_imperativo,sloc_total,pct_declarativo,pct_imperativo'];
  let ok = true;
  for (const conj of ['POC', 'SUNBIRD']) {
    const g = new Map();
    for (const i of itens.filter((x) => x.conjunto === conj)) {
      const r = g.get(i.comp) ?? g.set(i.comp, { d: 0, i: 0, code: 0, cm: 0, br: 0 }).get(i.comp);
      r[i.tipo === 'declarativo' ? 'd' : 'i'] += i.cd; r.code += i.cd; r.cm += i.cm; r.br += i.br;
    }
    const tot = { d: 0, i: 0, code: 0, cm: 0, br: 0 };
    const lin = (nome, r) => { const t = r.d + r.i; return [conj, nome, r.d, r.i, t, (100 * r.d / t).toFixed(1), (100 * r.i / t).toFixed(1)].join(','); };
    for (const k of [...g.keys()].sort()) { porComp.push(lin(k, g.get(k))); for (const x in tot) tot[x] += g.get(k)[x]; }
    porComp.push(lin('TOTAL', tot));
    const t = clocTot[conj];
    const igual = tot.code === t.code && tot.cm === t.comment && tot.br === t.blank;
    ok &&= igual;
    console.log(`autoverificacao ${conj}: componentes=${tot.code}/${tot.cm}/${tot.br} cloc=${t.code}/${t.comment}/${t.blank} (codigo/comentarios/brancos, ${t.n} arquivos) -> ${igual ? 'OK' : 'FALHA'}`);
  }
  gravar('sloc-por-componente.csv', porComp);

  // linhas dentro de <script> inline (sem src) nas páginas HTML do POC
  const linhasIn = ['arquivo,componente,linhas_script_inline,linhas_nao_vazias'];
  const T = [0, 0];
  for (const i of itens.filter((x) => x.conjunto === 'POC' && /\.html$/.test(x.arq))) {
    let n = 0, nv = 0;
    for (const m of readFileSync(`${c}/${i.arq}`, 'utf8').matchAll(/<script(?![^>]*\ssrc\s*=)[^>]*>([\s\S]*?)<\/script>/gi)) {
      if (m[1].trim() === '') continue;
      const ls = m[1].replace(/^[ \t]*\r?\n/, '').replace(/\r?\n[ \t]*$/, '').split(/\r?\n/);
      n += ls.length; nv += ls.filter((l) => l.trim()).length;
    }
    if (n) { linhasIn.push([q(i.arq), i.comp, n, nv].join(',')); T[0] += n; T[1] += nv; }
  }
  linhasIn.push(`TOTAL,,${T[0]},${T[1]}`);
  gravar('html-script-inline.csv', linhasIn);
  console.log(`script inline total (POC): ${T[0]} linhas (${T[1]} não vazias)`);
  if (!ok) process.exit(1);
} else if (modo === 'complexidade') {
  const por = new Map(ler(R + 'sloc-por-arquivo.csv').slice(1).map(([cj, cp, ar]) => [cj + '|' + ar, cp]));
  const out = ['conjunto,componente,arquivo,funcao,ccn,nloc'];
  for (const [conj, f] of [['POC', a], ['SUNBIRD', b]]) {
    for (const l of ler(f)) { // lizard: nloc,ccn,token,param,length,location,file,function,long_name,start,end
      const arq = norm(l[6]), comp = por.get(conj + '|' + arq);
      if (!comp) throw new Error('arquivo do lizard fora da medição: ' + arq);
      out.push([conj, comp, q(arq), q(l[7]), l[1], l[0]].join(','));
    }
  }
  gravar('complexidade-funcoes.csv', out);
} else if (modo === 'sunbird') {
  const g = (...x) => git('-C', a, ...x);
  const base = g('merge-base', 'poc-local', 'origin/main'), head = g('rev-parse', 'poc-local');
  const st = new Map(g('diff', '--name-status', '--no-renames', base, head).split('\n').map((l) => l.split('\t').reverse()));
  const out = ['arquivo,status,adicionadas,removidas'];
  for (const l of g('diff', '--numstat', '--no-renames', base, head).split('\n')) {
    const [ad, rm, arq] = l.split('\t');
    out.push([q(arq), st.get(arq), ad === '-' ? 0 : ad, rm === '-' ? 0 : rm].join(','));
  }
  gravar('sunbird-modificados.csv', out);
  writeFileSync(R + 'sunbird-modificados.txt', `base_upstream=${base}\nhead_poc_local=${head}\n`);
  console.log(`sunbird: base=${base.slice(0, 8)} head=${head.slice(0, 8)} arquivos=${out.length - 1}`);
} else if (modo === 'historico') {
  const l = git('log', '--format=%aI|%ae').split('\n').map((x) => x.split('|'));
  const datas = l.map((x) => x[0].slice(0, 10)).sort(); // data de autoria no fuso do próprio commit
  const dia = (d) => Date.parse(d + 'T00:00:00Z') / 864e5;
  const iso = l.map((x) => x[0]).sort((x, y) => Date.parse(x) - Date.parse(y));
  gravar('historico.csv', ['metrica,valor',
    `primeiro_commit,${iso[0]}`, `ultimo_commit,${iso.at(-1)}`,
    `dias_corridos,${dia(datas.at(-1)) - dia(datas[0])}`, `dias_ativos,${new Set(datas).size}`,
    `commits,${l.length}`, `autores_distintos,${new Set(l.map((x) => x[1])).size}`]);
  console.log(readFileSync(R + 'historico.csv', 'utf8'));
}
