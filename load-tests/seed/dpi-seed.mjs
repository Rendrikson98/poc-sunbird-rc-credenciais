#!/usr/bin/env node
// dpi-seed.mjs — prepara a Universidade DPI para os testes U1..U4 (idempotente).
//
//   node seed/dpi-seed.mjs [--alunos 100]      (a partir de load-tests/; variável DPI_URL, padrão http://localhost:5050)
//
// Faz o que credential-ui/universidade.html faz na primeira abertura (prepararEmissor + prepararDiploma), reaproveitando
// o que já existe, e grava .dados/dpi.json com ids, vct e claims de alunos fictícios.
// Os schemas e as funções montarClaims/montarClaimsDiploma são lidos do próprio universidade.js (não há cópia
// para divergir): o trecho é executado num vm, com as mesmas dependências simuladas.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const UI = path.join(RAIZ, '..', 'credential-ui');
const DPI = (process.env.DPI_URL || 'http://localhost:5050').replace(/\/$/, '');
const arg = (nome, padrao) => { const i = process.argv.indexOf('--' + nome); return i < 0 ? padrao : process.argv[i + 1]; };
const N = Number(arg('alunos', 100));

const API = { identity: DPI + '/api/identity', schema: DPI + '/api/schema' };
async function http(metodo, url, corpo) {
  const res = await fetch(url, { method: metodo, headers: corpo ? { 'Content-Type': 'application/json' } : {}, body: corpo ? JSON.stringify(corpo) : undefined });
  const txt = await res.text();
  let dados = txt; try { dados = txt ? JSON.parse(txt) : null; } catch { /* texto */ }
  if (!res.ok) throw new Error(`${metodo} ${url} -> HTTP ${res.status}: ${String(txt).slice(0, 300)}`);
  return dados;
}

// ---- código da página, extraído do universidade.js ----
const fonte = fs.readFileSync(path.join(UI, 'universidade.js'), 'utf8');
const trecho = (de, ate) => {
  const i = fonte.indexOf(de); const j = fonte.indexOf(ate, i);
  if (i < 0 || j < 0) throw new Error(`universidade.js mudou: não achei "${de}" ... "${ate}". Ajuste seed/dpi-seed.mjs.`);
  return fonte.slice(i, j);
};
const base = JSON.parse(fs.readFileSync(path.join(UI, 'alunos-dpi.json'), 'utf8'));
const pagina = vm.runInNewContext([
  fonte.slice(0, fonte.indexOf('let emissor = null;')),                  // constantes, schemas, coeficiente, fimDoSemestre, dataExtenso
  trecho('function montarClaimsDiploma(', 'function preencherModelo'),
  trecho('function montarClaims(aluno)', 'async function emitir(aluno)'),
  '({ SCHEMA_NAME, UNIVERSIDADE, CREDENCIAL_SCHEMA, DIPLOMA_SCHEMA_NAME, DIPLOMA_SCHEMA, DIPLOMA_TEMPLATE_FILE, DIPLOMA_TEMPLATE_FILE_EN, montarClaims, montarClaimsDiploma, fimDoSemestre })',
].join('\n'), { reitoria: base.reitoria, operador: () => 'Secretaria Acadêmica', I18N: {}, document: {}, sessionStorage: { getItem: () => '' } });

// ---- emissor (igual a prepararEmissor) ----
async function prepararEmissor() {
  const configs = await http('GET', API.schema + '/credential-schema/oid4vci-configs');
  let cfg = (configs || []).find((c) => c.name === pagina.SCHEMA_NAME && (c.formats || []).includes('vc+sd-jwt'));
  let criado = false;
  if (!cfg) {
    const docs = await http('POST', API.identity + '/did/generate', { content: [{ method: 'issuer', alsoKnownAs: [pagina.UNIVERSIDADE], services: [] }] });
    const issuerDid = docs[0].id;
    const c = await http('POST', API.schema + '/credential-schema', {
      schema: { type: 'https://w3c-ccg.github.io/vc-json-schemas/', version: '1.0.0', name: pagina.SCHEMA_NAME, author: issuerDid, authored: new Date().toISOString(), schema: pagina.CREDENCIAL_SCHEMA },
      tags: ['dpi'], status: 'PUBLISHED',
      oid4vciConfig: { oid4vciEnabled: true, oid4vciFormats: ['vc+sd-jwt'], display: [{ name: 'Credencial Acadêmica — Universidade DPI', locale: 'pt-BR' }] },
    });
    cfg = { schemaId: c.schema.id, version: c.schema.version, author: issuerDid }; criado = true;
  }
  return { issuerDid: cfg.author, schemaId: cfg.schemaId, version: cfg.version, criado };
}

// ---- diploma (igual a prepararDiploma) ----
const idiomaDoModelo = (html) => { const m = /<meta[^>]*name=["']doc-language["'][^>]*content=["']([a-z-]+)["']/i.exec(html || ''); return m ? m[1].toLowerCase() : 'pt'; };
async function prepararDiploma(emissor) {
  const configs = await http('GET', API.schema + '/credential-schema/oid4vci-configs');
  let cfg = (configs || []).find((c) => c.name === pagina.DIPLOMA_SCHEMA_NAME && (c.formats || []).includes('ldp_vc') && c.author === emissor.issuerDid);
  if (!cfg) {
    const c = await http('POST', API.schema + '/credential-schema', {
      schema: { type: 'https://w3c-ccg.github.io/vc-json-schemas/', version: '1.0.0', name: pagina.DIPLOMA_SCHEMA_NAME, author: emissor.issuerDid, authored: new Date().toISOString(), schema: pagina.DIPLOMA_SCHEMA },
      tags: ['dpi', 'dpi-diploma'], status: 'PUBLISHED',
      oid4vciConfig: { oid4vciEnabled: true, oid4vciFormats: ['ldp_vc'], display: [{ name: 'Diploma — Universidade DPI', locale: 'pt-BR' }] },
    });
    cfg = { schemaId: c.schema.id, version: c.schema.version };
  }
  const existentes = (await http('GET', API.schema + '/template?schemaId=' + encodeURIComponent(cfg.schemaId))) || [];
  const registrar = async (arquivo, idioma) => {
    const template = fs.readFileSync(path.join(UI, arquivo), 'utf8');
    const corpo = { schemaId: cfg.schemaId, schemaVersion: cfg.version, template, type: 'Handlebar' };
    let tpl = existentes.find((t) => idiomaDoModelo(t.template) === idioma);
    if (!tpl) tpl = (await http('POST', API.schema + '/template', corpo)).template;
    else if (tpl.template !== template) tpl = await http('PUT', API.schema + '/template/' + encodeURIComponent(tpl.templateId), corpo);
    return tpl.templateId;
  };
  const templateId = await registrar(pagina.DIPLOMA_TEMPLATE_FILE, 'pt');
  let templateIdEn = null;
  try { templateIdEn = await registrar(pagina.DIPLOMA_TEMPLATE_FILE_EN, 'en'); } catch { /* opcional, como na página */ }
  return { schemaId: cfg.schemaId, version: cfg.version, templateId, templateIdEn };
}

// ---- alunos fictícios: 8 períodos (2023.1 a 2026.2), formato de alunos-dpi.json ----
let semente = 7;
const rnd = () => { semente = (semente + 0x6D2B79F5) | 0; let t = Math.imul(semente ^ (semente >>> 15), 1 | semente); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const sorteia = (l) => l[Math.floor(rnd() * l.length)];
const PERIODOS = ['2023.1', '2023.2', '2024.1', '2024.2', '2025.1', '2025.2', '2026.1', '2026.2'];
const CURSOS = [['Sistemas de Informação', 'SI'], ['Engenharia de Software', 'ES'], ['Ciência da Computação', 'CC']];
const NOMES = ['Ana', 'Bruno', 'Carla', 'Diego', 'Elisa', 'Felipe', 'Giovana', 'Hugo', 'Iris', 'João', 'Kelly', 'Leonardo', 'Marina', 'Nelson', 'Olívia', 'Paulo'];
const SOBRE = ['Silva', 'Santos', 'Oliveira', 'Lima', 'Costa', 'Pereira', 'Almeida', 'Ribeiro', 'Gomes', 'Martins'];
const DISCIPLINAS = ['Algoritmos', 'Cálculo', 'Banco de Dados', 'Redes', 'Engenharia de Requisitos', 'Estatística', 'Sistemas Operacionais', 'Programação Web', 'Inteligência Artificial', 'Segurança da Informação'];

function cpfDe(n) { // prefixo 9, dígitos verificadores válidos (D06)
  const d = ('9' + String(n).padStart(8, '0')).split('').map(Number);
  const dv = (x) => { const s = x.reduce((a, v, i) => a + v * (x.length + 1 - i), 0); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
  d.push(dv(d)); d.push(dv(d)); return d.join('');
}
function alunoFicticio(i) {
  const [curso, sigla] = sorteia(CURSOS);
  const periodos = PERIODOS.map((periodo, k) => ({
    periodo,
    disciplinas: Array.from({ length: 4 }, (_, d) => {
      const base = { codigo: `${sigla}${k + 1}0${d + 1}`, nome: sorteia(DISCIPLINAS), cargaHoraria: 60 };
      if (k === PERIODOS.length - 1) return { ...base, situacao: 'CURSANDO' };
      const nota = Math.round((4 + rnd() * 6) * 10) / 10;
      return { ...base, nota, situacao: nota >= 6 ? 'APROVADO' : 'REPROVADO' };
    }),
  }));
  return {
    matricula: `LT${String(i).padStart(5, '0')}`, nomeCompleto: `${sorteia(NOMES)} ${sorteia(SOBRE)} ${sorteia(SOBRE)}`,
    cpf: cpfDe(20_000_000 + i), dataNascimento: `${1998 + Math.floor(rnd() * 8)}-${String(1 + Math.floor(rnd() * 12)).padStart(2, '0')}-${String(1 + Math.floor(rnd() * 28)).padStart(2, '0')}`,
    email: `lt${i}@aluno.dpi.edu.br`, curso, grau: 'Bacharelado', dataIngresso: '2023-02-06', situacaoMatricula: 'ATIVA', periodoAtual: '2026.2', periodos,
    diploma: { titulo: `Bacharel em ${curso}`, dataConclusao: '2026-12-11', dataColacao: '2027-02-19', numeroRegistro: `DPI-LT-${String(i).padStart(6, '0')}` },
  };
}

// ---- principal ----
const t0 = Date.now();
console.log(`Universidade DPI em ${DPI}`);
const emissor = await prepararEmissor();
console.log(`  emissor: ${emissor.issuerDid} ${emissor.criado ? '(criado agora)' : '(já existia)'}`);
const diploma = await prepararDiploma(emissor);
console.log(`  diploma: schema ${diploma.schemaId}, modelo ${diploma.templateId}${diploma.templateIdEn ? ', modelo EN ' + diploma.templateIdEn : ''}`);
const meta = await http('GET', DPI + '/api/oid4vc/.well-known/openid-credential-issuer');
const vct = meta.credential_configurations_supported?.[emissor.schemaId]?.vct;
if (!vct) throw new Error('vct da Credencial Acadêmica não encontrado nos metadados do emissor.');
let issuerNome = pagina.UNIVERSIDADE;
try { issuerNome = (await http('GET', API.identity + '/did/resolve/' + encodeURIComponent(emissor.issuerDid))).alsoKnownAs?.[0] || issuerNome; } catch { /* mantém */ }

const alunos = Array.from({ length: N }, (_, k) => {
  const a = alunoFicticio(k + 1);
  return { matricula: a.matricula, cpf: a.cpf, nomeCompleto: a.nomeCompleto, claims: pagina.montarClaims(a), claimsDiploma: pagina.montarClaimsDiploma(a) };
});
const saida = {
  geradoEm: new Date().toISOString(), dpiUrl: DPI,
  issuerDid: emissor.issuerDid, issuerNome,
  credencial: { schemaId: emissor.schemaId, version: emissor.version, vct, nomeSchema: pagina.SCHEMA_NAME },
  diploma: { ...diploma, nomeSchema: pagina.DIPLOMA_SCHEMA_NAME },
  validoAte: pagina.fimDoSemestre(), // as claims valem até aqui: rode o seed de novo se o semestre virar
  alunos, // { matricula, cpf, nomeCompleto, claims (montarClaims, 8 períodos), claimsDiploma (montarClaimsDiploma) }
};
fs.mkdirSync(path.join(RAIZ, '.dados'), { recursive: true });
fs.writeFileSync(path.join(RAIZ, '.dados', 'dpi.json'), JSON.stringify(saida));
console.log(`Gravado .dados/dpi.json (${alunos.length} alunos, validoAte ${saida.validoAte}) em ${((Date.now() - t0) / 1000).toFixed(1)} s.`);
