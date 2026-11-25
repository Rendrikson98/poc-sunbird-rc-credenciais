#!/usr/bin/env node
/* server.mjs — servidor único do cenário "Sistema de Gestão Escolar" (PoC). Node puro, sem dependências.
 *
 * Serve as páginas, faz proxy para os serviços de backend, expõe a API de dados (mock do
 * Hub de dados educacionais + Módulo de Credenciais) e roda a fila de emissão de credenciais.
 *
 *   /                      portal com os links
 *   /hub-dados-educacionais/  Hub de dados educacionais (envio de planilhas)
 *   /modulo-credenciais/      Módulo de Credenciais - Hub de dados (alunos e emissão)
 *   (as rotas antigas /gestao-presente/ e /gestao-escolar/ redirecionam para estas)
 *   /jornada/              APP do Sistema Nacional de Educação (carteira)
 *   /validar/              validação pública do certificado
 *   /verificador/          portal de serviços (pede e confere apresentações)
 *   /escola/               Sistema de Gestão da Unidade de Ensino (matrícula na Escola Municipal Monteiro Lobato)
 *   /api/<svc>/...         proxy: identity, schema, credential, oid4vc
 *   /dados/...             API de dados (ver rotas abaixo)
 *
 * Uso:  node server.mjs            (porta 5070)
 *       PORT=8090 node server.mjs
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { catalogo } from './lib/catalogo.mjs';
import { TIPOS, lerCsv, colunasFaltando } from './lib/csv.mjs';
import { banco, salvar, carregar } from './lib/db.mjs';
import { aplicarLote, listarAlunos, detalheAluno, emissaoView, elegiveis } from './lib/dominio.mjs';
import * as emissao from './lib/emissao.mjs';
import * as escola from './lib/escola.mjs';

const RAIZ = path.dirname(fileURLToPath(import.meta.url));
const PORTA = Number(process.env.PORT || 5070);
const ALVOS = {
  identity: process.env.IDENTITY_URL || 'http://localhost:3332',
  schema: process.env.SCHEMA_URL || 'http://localhost:3333',
  credential: process.env.CREDENTIAL_URL || 'http://localhost:3000',
  oid4vc: process.env.OID4VC_URL || 'http://localhost:3400',
};
const PASTAS = ['hub-dados-educacionais', 'modulo-credenciais', 'jornada', 'validar', 'verificador', 'escola', 'comum'];
// Rotas antigas das páginas renomeadas: redirecionam para as novas (links e favoritos continuam valendo).
const ROTAS_ANTIGAS = { 'gestao-presente': 'hub-dados-educacionais', 'gestao-escolar': 'modulo-credenciais' };
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
};

carregar();
emissao.iniciarFila();

// ---------------------------------------------------------------------------
// Utilitários
// ---------------------------------------------------------------------------
const erro = (status, message) => Object.assign(new Error(message), { status });

function responder(res, status, corpo, cabecalhos = {}) {
  const ehObjeto = corpo !== null && typeof corpo === 'object' && !Buffer.isBuffer(corpo);
  res.writeHead(status, { ...(ehObjeto ? { 'Content-Type': 'application/json; charset=utf-8' } : {}), 'Cache-Control': 'no-cache', ...cabecalhos });
  res.end(ehObjeto ? JSON.stringify(corpo) : corpo);
}

function lerCorpo(req, limite = 8 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const partes = []; let total = 0;
    req.on('data', (c) => {
      total += c.length;
      if (total > limite) { reject(erro(413, 'Corpo grande demais.')); req.destroy(); return; }
      partes.push(c);
    });
    req.on('end', () => {
      if (!partes.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(partes).toString('utf8'))); } catch (_) { reject(erro(400, 'JSON inválido.')); }
    });
    req.on('error', reject);
  });
}

// ---------------------------------------------------------------------------
// Proxy para o backend
// ---------------------------------------------------------------------------
function proxy(req, res, servico, resto) {
  const alvo = new URL(resto || '/', ALVOS[servico]);
  const q = req.url.indexOf('?');
  if (q >= 0) alvo.search = req.url.slice(q);
  const partes = [];
  req.on('data', (c) => partes.push(c));
  req.on('end', () => {
    const headers = { ...req.headers, host: alvo.host };
    const up = http.request({ protocol: alvo.protocol, hostname: alvo.hostname, port: alvo.port, path: alvo.pathname + alvo.search, method: req.method, headers }, (r) => {
      res.writeHead(r.statusCode || 502, r.headers);
      r.pipe(res);
    });
    up.on('error', (e) => responder(res, 502, { message: `Não foi possível alcançar o serviço ${servico}: ${e.message}` }));
    const corpo = Buffer.concat(partes);
    if (corpo.length) up.write(corpo);
    up.end();
  });
}

// ---------------------------------------------------------------------------
// Arquivos estáticos
// ---------------------------------------------------------------------------
function estatico(res, rota, busca = '') {
  let rel = decodeURIComponent(rota.split('?')[0]);
  if (rel === '/') rel = '/index.html';
  const partes = rel.split('/').filter(Boolean);
  if (ROTAS_ANTIGAS[partes[0]]) {
    const destino = '/' + [ROTAS_ANTIGAS[partes[0]], ...partes.slice(1)].join('/') + (rel.endsWith('/') || partes.length === 1 ? '/' : '');
    res.writeHead(301, { Location: destino + busca }); return res.end();
  }
  // "/jornada" -> "/jornada/" (só sem a barra final, senão redireciona para si mesmo)
  if (!rel.endsWith('/') && partes.length === 1 && PASTAS.includes(partes[0])) { res.writeHead(302, { Location: `/${partes[0]}/` }); return res.end(); }
  if (rel.endsWith('/')) rel += 'index.html';
  const permitido = rel === '/index.html' || PASTAS.includes(rel.split('/')[1]);
  const arquivo = path.normalize(path.join(RAIZ, rel));
  if (!permitido || !arquivo.startsWith(RAIZ)) return responder(res, 404, 'Não encontrado.', { 'Content-Type': 'text/plain; charset=utf-8' });
  fs.readFile(arquivo, (e, dados) => {
    if (e) return responder(res, 404, 'Não encontrado.', { 'Content-Type': 'text/plain; charset=utf-8' });
    responder(res, 200, dados, { 'Content-Type': MIME[path.extname(arquivo)] || 'application/octet-stream' });
  });
}

// ---------------------------------------------------------------------------
// API de dados
// ---------------------------------------------------------------------------
const PROXIMO_TIPO = { matricula: 'escolar', concluintes: 'certificado' }; // planilha -> credencial disparada
const TIPO_VALIDO = (t) => t === 'escolar' || t === 'certificado';

// Paginação: ?pagina=1&porPagina=25 (porPagina entre 10 e 200).
function paginar(lista, consulta) {
  const porPagina = Math.min(200, Math.max(10, parseInt(consulta.get('porPagina'), 10) || 25));
  const total = lista.length;
  const paginas = Math.max(1, Math.ceil(total / porPagina));
  const pagina = Math.min(paginas, Math.max(1, parseInt(consulta.get('pagina'), 10) || 1));
  return { itens: lista.slice((pagina - 1) * porPagina, pagina * porPagina), total, pagina, paginas, porPagina };
}

function resumoConfig(db) {
  const aguardando = { escolar: elegiveis(db, 'escolar').length, certificado: elegiveis(db, 'certificado').length };
  return { chaves: db.config.chaves, aguardando };
}

async function api(req, res, rota, url) {
  const db = banco();
  const m = req.method;
  const consulta = url.searchParams;
  let g;

  // ---- catálogo e Hub de dados educacionais ----
  if (m === 'GET' && rota === '/dados/catalogo') return responder(res, 200, catalogo());
  if (m === 'GET' && rota === '/dados/gp/tipos') return responder(res, 200, TIPOS);

  if (m === 'GET' && rota === '/dados/gp/lotes') {
    return responder(res, 200, db.lotes.slice().reverse());
  }

  if (m === 'POST' && rota === '/dados/gp/lotes') {
    const b = await lerCorpo(req);
    if (!TIPOS[b.tipo]) throw erro(400, 'Tipo de planilha inválido.');
    if (typeof b.csv !== 'string' || !b.csv.trim()) throw erro(400, 'Envie o conteúdo do arquivo CSV.');
    const base = {
      id: ++db.seq.lote, tipo: b.tipo, arquivo: String(b.arquivo || 'planilha.csv').slice(0, 120),
      secretario: String(b.secretario || 'Secretário').slice(0, 80), estado: String(b.estado || '').slice(0, 2),
      em: new Date().toISOString(),
    };
    const csv = lerCsv(b.csv);
    let lote;
    if (csv.erro) {
      lote = { ...base, status: 'recusado', motivo: csv.erro, lidas: 0, aceitas: 0, rejeitadas: 0, rejeicoes: [] };
    } else {
      const falta = colunasFaltando(b.tipo, csv.colunas);
      if (falta.length) {
        lote = { ...base, status: 'recusado', motivo: `Faltam colunas obrigatórias: ${falta.join(', ')}.`, lidas: csv.linhas.length, aceitas: 0, rejeitadas: 0, rejeicoes: [] };
      } else {
        const r = aplicarLote(db, b.tipo, csv.linhas);
        lote = { ...base, status: r.rejeitadas ? (r.aceitas ? 'parcial' : 'rejeitado') : 'ok', ...r };
      }
    }
    db.lotes.push(lote);
    salvar();
    // Emissão automática (só se a chave do tipo estiver ligada e o lote aplicou algo)
    let automatica = null;
    const tipoCred = PROXIMO_TIPO[b.tipo];
    if (tipoCred && lote.aceitas > 0) automatica = emissao.dispararAutomatico(tipoCred);
    return responder(res, 201, { ...lote, emissaoAutomatica: automatica ? { tipo: tipoCred, ...automatica } : null });
  }

  // ---- Sistema da escola (matrícula) ----
  if (m === 'GET' && rota === '/dados/escola') return responder(res, 200, escola.dadosDaEscola());
  if (m === 'GET' && rota === '/dados/escola/matriculas') return responder(res, 200, escola.listarMatriculasDaEscola(db));
  if (m === 'POST' && rota === '/dados/escola/matriculas') {
    const b = await lerCorpo(req);
    return responder(res, 201, await escola.matricular(b));
  }

  // ---- Módulo de Credenciais: alunos ----
  if (m === 'GET' && rota === '/dados/ge/alunos') {
    const lista = listarAlunos(db, {
      busca: consulta.get('busca') || '', estado: consulta.get('estado') || '',
      etapa: consulta.get('etapa') || '', situacao: consulta.get('situacao') || '',
    });
    const { itens, ...pag } = paginar(lista, consulta);
    return responder(res, 200, { alunos: itens, ...pag, totalGeral: Object.keys(db.alunos).length });
  }
  if (m === 'GET' && (g = rota.match(/^\/dados\/ge\/alunos\/(\d{11})$/))) {
    const d = detalheAluno(db, g[1]);
    if (!d) throw erro(404, 'Aluno não encontrado.');
    return responder(res, 200, d);
  }

  // ---- Módulo de Credenciais: chaves e emissões ----
  if (m === 'GET' && rota === '/dados/ge/config') return responder(res, 200, resumoConfig(db));
  if (m === 'PUT' && rota === '/dados/ge/config') {
    const b = await lerCorpo(req);
    for (const k of ['escolar', 'certificado']) {
      if (b.chaves && typeof b.chaves[k] === 'boolean') db.config.chaves[k] = b.chaves[k];
    }
    salvar();
    return responder(res, 200, resumoConfig(db));
  }

  if (m === 'GET' && rota === '/dados/ge/emissoes') {
    const tipo = consulta.get('tipo');
    const lista = db.emissoes
      .filter((e) => !tipo || e.tipo === tipo)
      .sort((a, b) => (b.loteEmissao - a.loteEmissao) || (a.criadaEm < b.criadaEm ? -1 : 1));
    const contagem = { aguardando: 0, emitindo: 0, emitido: 0, falha: 0, revogada: 0 };
    for (const e of lista) {
      if (e.revogada) contagem.revogada++;
      else contagem[e.status] = (contagem[e.status] || 0) + 1;
    }
    const { itens, ...pag } = paginar(lista, consulta);
    const cache = new Map();
    return responder(res, 200, {
      emissoes: itens.map((e) => emissaoView(db, e, cache)), ...pag,
      desatualizadas: tipo ? emissao.desatualizadas(db, tipo, cache).length : 0,
      contagem, processando: contagem.aguardando + contagem.emitindo > 0, ...resumoConfig(db),
    });
  }
  if (m === 'POST' && rota === '/dados/ge/emissoes/lote') {
    const b = await lerCorpo(req);
    if (!TIPO_VALIDO(b.tipo)) throw erro(400, 'Tipo inválido.');
    const r = emissao.emitirEmLote(b.tipo);
    if (!r.total) throw erro(409, 'Não há matrículas elegíveis para este lote.');
    return responder(res, 202, r);
  }
  if (m === 'POST' && rota === '/dados/ge/emissoes/atualizar-historico') {
    const b = await lerCorpo(req);
    if (!TIPO_VALIDO(b.tipo)) throw erro(400, 'Tipo inválido.');
    return responder(res, 202, await emissao.reemitirEmLote(b.tipo));
  }
  if (m === 'POST' && rota === '/dados/ge/emissoes/reprocessar') {
    const b = await lerCorpo(req);
    if (!TIPO_VALIDO(b.tipo)) throw erro(400, 'Tipo inválido.');
    const r = emissao.reprocessarFalhas(b.tipo);
    if (!r.total) throw erro(409, 'Não há emissões em falha para reprocessar.');
    return responder(res, 202, r);
  }
  if (m === 'POST' && rota === '/dados/ge/emissoes') {
    const b = await lerCorpo(req);
    if (!TIPO_VALIDO(b.tipo)) throw erro(400, 'Tipo inválido.');
    return responder(res, 202, emissao.emitirIndividual(b.tipo, b.matriculaId));
  }
  if (m === 'POST' && (g = rota.match(/^\/dados\/ge\/emissoes\/([\w-]+)\/(revogar|reemitir)$/))) {
    return responder(res, 200, g[2] === 'revogar' ? await emissao.revogar(g[1]) : await emissao.reemitir(g[1]));
  }

  if (m === 'POST' && (g = rota.match(/^\/dados\/ge\/emissoes\/([\w-]+)\/compartilhar$/))) {
    return responder(res, 200, await emissao.compartilhar(g[1]));
  }
  if (m === 'GET' && (g = rota.match(/^\/dados\/ge\/emissoes\/([\w-]+)\/recebimento$/))) {
    return responder(res, 200, await emissao.recebimento(g[1]));
  }

  // ---- PDF do certificado (registro ou cópia da carteira) ----
  if (m === 'GET' && (g = rota.match(/^\/dados\/certificados\/([^/]+)\/pdf$/))) {
    const base = `http://${req.headers.host}/validar/certificado.html?id=`;
    const pdf = await emissao.pdfCertificado(decodeURIComponent(g[1]), base);
    return responder(res, 200, pdf, { 'Content-Type': 'application/pdf' });
  }

  // ---- APP do Sistema Nacional de Educação ----
  if (m === 'POST' && rota === '/dados/jornada/consulta') {
    const b = await lerCorpo(req);
    return responder(res, 200, emissao.listarResgates(b.cpf, b.nascimento));
  }
  if (m === 'POST' && (g = rota.match(/^\/dados\/jornada\/resgates\/([\w-]+)\/(oferta|confirmacao)$/))) {
    const b = await lerCorpo(req);
    if (g[2] === 'oferta') return responder(res, 200, await emissao.criarOferta(g[1], b.cpf, b.nascimento));
    emissao.confirmarResgate(g[1], b.cpf, b.nascimento);
    return responder(res, 200, { ok: true });
  }

  // ---- Zerar ----
  if (m === 'POST' && rota === '/dados/reset') {
    const b = await lerCorpo(req);
    if (b.confirmar !== true) throw erro(400, 'Confirme a operação.');
    return responder(res, 200, await emissao.zerarTudo());
  }

  throw erro(404, 'Rota não encontrada.');
}

// ---------------------------------------------------------------------------
const servidor = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const rota = url.pathname;
  try {
    const p = rota.match(/^\/api\/(identity|schema|credential|oid4vc)(\/.*)?$/);
    if (p) return proxy(req, res, p[1], p[2] || '/');
    if (rota.startsWith('/dados/')) return await api(req, res, rota, url);
    if (req.method !== 'GET' && req.method !== 'HEAD') return responder(res, 405, 'Método não permitido.', { 'Content-Type': 'text/plain; charset=utf-8' });
    estatico(res, rota, url.search);
  } catch (e) {
    responder(res, e.status || 500, { message: e.message || 'Erro interno.' });
  }
});

servidor.listen(PORTA, () => {
  console.log(`\n  Sistema de Gestão Escolar (PoC) em http://localhost:${PORTA}\n`);
  console.log('    /hub-dados-educacionais/  Hub de dados educacionais (planilhas)');
  console.log('    /modulo-credenciais/      Módulo de Credenciais - Hub de dados (emissão)');
  console.log('    /jornada/           APP do Sistema Nacional de Educação (carteira)');
  console.log('    /escola/            Sistema de Gestão da Unidade de Ensino');
  console.log('    /validar/certificado.html   validação pública do certificado\n');
  for (const [s, u] of Object.entries(ALVOS)) console.log(`    /api/${s}/*  ->  ${u}`);
  console.log('');
});
