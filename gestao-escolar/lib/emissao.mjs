// emissao.mjs — emissão de credenciais pelo Sistema de Gestão Escolar.
//
// Fala com os serviços de backend já existentes (identity, credential-schema, credential, oid4vc)
// e mantém a fila de emissão. Cada emissão passa por:
//   aguardando -> emitindo -> emitido | falha
//
// O que "emitido" significa:
//  - Certificado de Conclusão (ldp_vc): o credential-service assina e registra na hora; o PDF e a
//    validação já funcionam.
//  - Credencial Escolar (vc+sd-jwt): o SD-JWT só pode ser assinado com a chave do aluno, que só
//    existe na carteira. "Emitido" = pronta para resgate: o conteúdo fica congelado e a assinatura
//    acontece no resgate, quando se cria a oferta OID4VCI.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { banco, salvar, zerarBanco } from './db.mjs';
import { claimsEscolar, claimsCertificado, elegiveis, matriculaPorId, emissaoView } from './dominio.mjs';

const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const EMISSOR_NOME = 'Sistema de Gestão Escolar';
const NOME_ESCOLAR = 'CredencialEscolar';
const NOME_CERTIFICADO = 'CertificadoConclusao';
const ARQUIVO_MODELO = path.join(RAIZ, 'modelos', 'certificado-conclusao.hbs.html');
const ATRASO_MS = Number(process.env.GE_DELAY_MS ?? 500); // pausa máxima entre emissões, para o status ser visível
const DURACAO_ALVO_MS = 20000; // lotes grandes: encurta a pausa para o lote todo levar cerca de 20 s
let atrasoAtual = ATRASO_MS;

const BACK = {
  identity: process.env.IDENTITY_URL || 'http://localhost:3332',
  schema: process.env.SCHEMA_URL || 'http://localhost:3333',
  credential: process.env.CREDENTIAL_URL || 'http://localhost:3000',
  oid4vc: process.env.OID4VC_URL || 'http://localhost:3400',
};

const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const agora = () => new Date().toISOString();
const enc = encodeURIComponent;

// ---------------------------------------------------------------------------
// Chamadas HTTP aos serviços (Node 16 não tem fetch)
// ---------------------------------------------------------------------------
function chamar(servico, metodo, rota, { body, headers, binario } = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(rota, BACK[servico]);
    const dados = body !== undefined ? Buffer.from(JSON.stringify(body)) : null;
    const req = http.request(url, {
      method: metodo,
      headers: { ...(dados ? { 'Content-Type': 'application/json', 'Content-Length': dados.length } : {}), ...headers },
      timeout: 45000,
    }, (res) => {
      const partes = [];
      res.on('data', (c) => partes.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(partes);
        if (binario && res.statusCode < 300) return resolve({ status: res.statusCode, buf });
        const txt = buf.toString('utf8');
        let resp = txt;
        try { resp = txt ? JSON.parse(txt) : null; } catch (_) { /* texto cru */ }
        if (res.statusCode >= 300) {
          const msg = resp && (resp.message || resp.error) ? (resp.message || resp.error) : `HTTP ${res.statusCode}`;
          return reject(Object.assign(new Error(typeof msg === 'string' ? msg : JSON.stringify(msg)), { status: res.statusCode }));
        }
        resolve({ status: res.statusCode, data: resp });
      });
    });
    req.on('timeout', () => req.destroy(new Error('Tempo esgotado ao chamar o serviço.')));
    req.on('error', (e) => reject(new Error(`Serviço indisponível (${servico}): ${e.message}`)));
    if (dados) req.write(dados);
    req.end();
  });
}

// O identity-service às vezes falha ao gerar o DID de uma credencial ("socket hang up").
async function comRetentativa(fn, vezes = 3) {
  let erro;
  for (let i = 0; i < vezes; i++) {
    try { return await fn(); } catch (e) {
      erro = e;
      if (!/generating DID|socket hang up|ECONNRESET|HTTP 5/i.test(e.message)) break;
      await dormir(800);
    }
  }
  throw erro;
}

// ---------------------------------------------------------------------------
// Schemas das credenciais (sem "format": a validação do credential-service não aceita)
// ---------------------------------------------------------------------------
const DATA = '^[0-9]{4}-[0-9]{2}-[0-9]{2}$';
const DATA_HORA = '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+Z$';

const HISTORICO = {
  type: 'array',
  items: {
    type: 'object',
    properties: {
      anoLetivo: { type: 'integer' },
      etapa: { type: 'string' },
      serie: { type: 'string' },
      escola: { type: 'string' },
      disciplinas: {
        type: 'array',
        items: {
          type: 'object',
          properties: { disciplina: { type: 'string' }, nota: { type: 'number' } },
          required: ['disciplina', 'nota'],
          additionalProperties: false,
        },
      },
    },
    required: ['anoLetivo', 'serie', 'escola', 'disciplinas'],
    additionalProperties: false,
  },
};

const PESSOA_E_MATRICULA = {
  id: { type: 'string' },
  numeroMatricula: { type: 'string' },
  nomeCompleto: { type: 'string' },
  cpf: { type: 'string', pattern: '^[0-9]{11}$' },
  dataNascimento: { type: 'string', pattern: DATA },
  escola: { type: 'string' },
  municipio: { type: 'string' },
  estado: { type: 'string' },
  etapa: { type: 'string' },
  serie: { type: 'string' },
  turma: { type: 'string' },
  historicoConsolidadoEm: { type: 'string', pattern: DATA_HORA },
  historico: HISTORICO,
};

const SCHEMA_ESCOLAR = {
  $id: NOME_ESCOLAR,
  $schema: 'https://json-schema.org/draft/2019-09/schema',
  description: 'Credencial Escolar: matrícula ativa e histórico escolar até o momento da emissão',
  type: 'object',
  properties: {
    ...PESSOA_E_MATRICULA,
    turno: { type: 'string' },
    anoLetivo: { type: 'integer' },
    situacaoMatricula: { type: 'string', enum: ['ATIVA', 'TRANSFERIDA', 'CANCELADA', 'CONCLUIDA'] },
    validoAte: { type: 'string', pattern: DATA },
  },
  required: ['numeroMatricula', 'nomeCompleto', 'cpf', 'escola', 'etapa', 'serie', 'turma', 'anoLetivo', 'situacaoMatricula', 'validoAte', 'historicoConsolidadoEm', 'historico'],
  additionalProperties: false,
};

const SCHEMA_CERTIFICADO = {
  $id: NOME_CERTIFICADO,
  $schema: 'https://json-schema.org/draft/2019-09/schema',
  description: 'Certificado de Conclusão de ano letivo do ensino básico, com o histórico até o momento da emissão',
  type: 'object',
  properties: {
    ...PESSOA_E_MATRICULA,
    instituicao: { type: 'string' },
    anoLetivoConcluido: { type: 'integer' },
    dataConclusao: { type: 'string', pattern: DATA },
    numeroRegistro: { type: 'string' },
  },
  required: ['numeroMatricula', 'nomeCompleto', 'cpf', 'escola', 'etapa', 'serie', 'turma', 'anoLetivoConcluido', 'dataConclusao', 'numeroRegistro', 'historicoConsolidadoEm', 'historico'],
  additionalProperties: false,
};

// ---------------------------------------------------------------------------
// Emissor: DID + schemas + modelo do PDF. Preparado uma vez e reaproveitado.
// ---------------------------------------------------------------------------
let emissorPromise = null;
export function prepararEmissor() {
  if (!emissorPromise) emissorPromise = prepararDeVerdade().catch((e) => { emissorPromise = null; throw e; });
  return emissorPromise;
}

async function prepararDeVerdade() {
  const configs = (await chamar('schema', 'GET', '/credential-schema/oid4vci-configs')).data || [];
  let esc = configs.find((c) => c.name === NOME_ESCOLAR && (c.formats || []).includes('vc+sd-jwt'));
  let cert = configs.find((c) => c.name === NOME_CERTIFICADO && (c.formats || []).includes('ldp_vc'));

  let issuerDid = (esc && esc.author) || (cert && cert.author);
  if (!issuerDid) {
    const docs = (await comRetentativa(() => chamar('identity', 'POST', '/did/generate', {
      body: { content: [{ method: 'issuer', alsoKnownAs: [EMISSOR_NOME], services: [] }] },
    }))).data;
    issuerDid = docs[0].id;
  }

  const criar = async (nome, schema, formato, exibicao) => {
    const c = (await chamar('schema', 'POST', '/credential-schema', {
      body: {
        schema: {
          type: 'https://w3c-ccg.github.io/vc-json-schemas/',
          version: '1.0.0', name: nome, author: issuerDid, authored: agora(), schema,
        },
        tags: ['gestao-escolar'],
        status: 'PUBLISHED',
        oid4vciConfig: { oid4vciEnabled: true, oid4vciFormats: [formato], display: [{ name: exibicao, locale: 'pt-BR' }] },
      },
    })).data;
    return { schemaId: c.schema.id, version: c.schema.version };
  };
  esc = esc ? { schemaId: esc.schemaId, version: esc.version } : await criar(NOME_ESCOLAR, SCHEMA_ESCOLAR, 'vc+sd-jwt', 'Credencial Escolar');
  cert = cert ? { schemaId: cert.schemaId, version: cert.version } : await criar(NOME_CERTIFICADO, SCHEMA_CERTIFICADO, 'ldp_vc', 'Certificado de Conclusão');

  // Modelo do PDF do certificado: cadastra ou atualiza (mesmo templateId).
  const template = fs.readFileSync(ARQUIVO_MODELO, 'utf8');
  const corpo = { schemaId: cert.schemaId, schemaVersion: cert.version, template, type: 'Handlebar' };
  const existentes = (await chamar('schema', 'GET', '/template?schemaId=' + enc(cert.schemaId))).data || [];
  let tpl = existentes[0];
  if (!tpl) tpl = (await chamar('schema', 'POST', '/template', { body: corpo })).data.template;
  else if (tpl.template !== template) tpl = (await chamar('schema', 'PUT', '/template/' + enc(tpl.templateId), { body: corpo })).data;
  cert.templateId = tpl.templateId;

  return { issuerDid, escolar: esc, certificado: cert };
}

// ---------------------------------------------------------------------------
// Fila de emissão
// ---------------------------------------------------------------------------
const fila = [];
let trabalhando = false;

export function iniciarFila() {
  // Reiniciar no meio de um lote deixa emissões presas: marca como falha.
  const db = banco();
  let ajustadas = 0;
  for (const e of db.emissoes) {
    if (e.status === 'aguardando' || e.status === 'emitindo') {
      e.status = 'falha'; e.motivo = 'Interrompido pela reinicialização do servidor.'; e.atualizadaEm = agora(); ajustadas++;
    }
  }
  if (ajustadas) salvar();
}

// Cria as emissões em "aguardando" e acorda o trabalhador. Reaproveita o registro de quem falhou.
export function criarLote(tipo, matriculas) {
  const db = banco();
  db.seq.emissao += 1;
  const lote = db.seq.emissao;
  const ids = [];
  for (const m of matriculas) {
    let e = db.emissoes.find((x) => x.tipo === tipo && x.matriculaId === m.id && x.status === 'falha' && !x.revogada);
    if (!e) {
      e = { id: crypto.randomUUID(), tipo, matriculaId: m.id, cpf: m.cpf, criadaEm: agora() };
      db.emissoes.push(e);
    }
    Object.assign(e, { status: 'aguardando', motivo: null, loteEmissao: lote, atualizadaEm: agora() });
    if (tipo === 'escolar' && e.ofertada === undefined) e.ofertada = false;
    ids.push(e.id);
  }
  salvar();
  fila.push(...ids);
  atrasoAtual = Math.max(0, Math.min(ATRASO_MS, Math.round(DURACAO_ALVO_MS / fila.length)));
  trabalhar();
  return { lote, total: ids.length, ids };
}

async function trabalhar() {
  if (trabalhando) return;
  trabalhando = true;
  try {
    while (fila.length) await processar(fila.shift());
  } finally {
    trabalhando = false;
  }
}

async function processar(id) {
  const db = banco();
  const e = db.emissoes.find((x) => x.id === id);
  if (!e || e.status !== 'aguardando') return;
  e.status = 'emitindo'; e.atualizadaEm = agora();
  if (atrasoAtual) await dormir(atrasoAtual);
  try {
    const m = matriculaPorId(db, e.matriculaId);
    if (!m) throw new Error('Matrícula não encontrada.');
    const emissor = await prepararEmissor();

    if (e.tipo === 'escolar') {
      if (m.situacao !== 'ativa') throw new Error('A matrícula não está ativa.');
      const r = claimsEscolar(db, m);
      e.snapshot = r.claims;
      e.historicoHash = r.historicoHash;
    } else {
      if (m.situacao !== 'concluida') throw new Error('A matrícula não está concluída.');
      const ano = new Date().getFullYear();
      const numeroRegistro = `CC-${ano}-${String(db.seq.registro + 1).padStart(6, '0')}`;
      const r = claimsCertificado(db, m, numeroRegistro);
      const claims = { ...r.claims, instituicao: EMISSOR_NOME };
      const res = await comRetentativa(() => chamar('credential', 'POST', '/credentials/issue', {
        body: {
          credential: {
            '@context': ['https://www.w3.org/2018/credentials/v1', { '@vocab': 'https://gestao-escolar.example/vocab#' }],
            type: ['VerifiableCredential', NOME_CERTIFICADO],
            issuer: emissor.issuerDid,
            issuanceDate: agora(),
            credentialSubject: { id: `urn:ge:matricula:${m.numero}`, ...claims },
          },
          credentialSchemaId: emissor.certificado.schemaId,
          credentialSchemaVersion: emissor.certificado.version,
          tags: ['ge', 'ge-reg-' + numeroRegistro, 'ge-ce-' + e.id],
        },
      }));
      db.seq.registro += 1; // só consome o número quando a emissão deu certo
      e.credencialId = res.data.credential.id;
      e.numeroRegistro = numeroRegistro;
      e.snapshot = claims;
      e.historicoHash = r.historicoHash;
    }
    e.status = 'emitido';
    e.motivo = null;
  } catch (err) {
    e.status = 'falha';
    e.motivo = err.message;
  }
  e.atualizadaEm = agora();
  salvar();
  if (e.tipo === 'certificado' && e.status === 'emitido') await revogarEscolarDoConcluinte(db, e);
}

// Concluinte com certificado emitido: a Credencial Escolar da mesma matrícula deixa de valer.
// (Matrículas de outros anos do mesmo aluno não são afetadas.)
async function revogarEscolarDoConcluinte(db, cert) {
  const alvo = db.emissoes.filter((x) => x.tipo === 'escolar' && x.matriculaId === cert.matriculaId && !x.revogada && x.status === 'emitido');
  for (const x of alvo) {
    try {
      await revogarCredenciais(x);
      x.revogada = true; x.revogadaEm = agora();
      x.revogacaoMotivo = `Revogada automaticamente: Certificado de Conclusão ${cert.numeroRegistro} emitido.`;
      x.revogacaoPendente = null;
    } catch (err) {
      x.revogacaoPendente = `A revogação automática falhou (${err.message}). Revogue manualmente.`;
    }
    x.atualizadaEm = agora();
  }
  if (alvo.length) salvar();
}

// ---------------------------------------------------------------------------
// Operações pedidas pelas telas
// ---------------------------------------------------------------------------
export function emitirEmLote(tipo) {
  return criarLote(tipo, elegiveis(banco(), tipo));
}

// Emissão automática: só se a chave do tipo estiver ligada.
export function dispararAutomatico(tipo) {
  const db = banco();
  if (!db.config.chaves[tipo]) return null;
  const lista = elegiveis(db, tipo);
  return lista.length ? criarLote(tipo, lista) : null;
}

export function emitirIndividual(tipo, matriculaId) {
  const db = banco();
  const m = matriculaPorId(db, matriculaId);
  if (!m) throw Object.assign(new Error('Matrícula não encontrada.'), { status: 404 });
  if (!elegiveis(db, tipo).some((x) => x.id === m.id)) {
    throw Object.assign(new Error('Esta matrícula não pode receber a emissão agora (já tem uma vigente ou não é elegível).'), { status: 409 });
  }
  return criarLote(tipo, [m]);
}

export function reprocessarFalhas(tipo) {
  const db = banco();
  const ms = db.emissoes.filter((e) => e.tipo === tipo && e.status === 'falha' && !e.revogada)
    .map((e) => matriculaPorId(db, e.matriculaId)).filter(Boolean);
  return criarLote(tipo, ms);
}

async function idsPorTag(tag) {
  const lista = (await chamar('credential', 'GET', `/credentials?tags=${enc(tag)}&page=1&limit=50`)).data || [];
  return lista.map((c) => c.id || c.credentialId).filter(Boolean);
}

// Revoga no backend tudo que a emissão gerou (registro e cópias na carteira).
async function revogarCredenciais(e) {
  const ids = new Set();
  // Credencial Escolar: só existe no backend se alguma oferta foi criada (resgate ou QR).
  if (e.tipo === 'escolar') { if (e.ofertada === false) return 0; (await idsPorTag('ge-em-' + e.id)).forEach((i) => ids.add(i)); }
  else {
    // Registro assinado (pelo id) e cópias resgatadas pelas carteiras (tag com o id desta emissão).
    // Não usar o número de registro: ele se repete depois de "Zerar dados" e entre bancos diferentes,
    // e revogaria certificados de outras emissões.
    if (e.credencialId) ids.add(e.credencialId);
    (await idsPorTag('ge-cp-' + e.id)).forEach((i) => ids.add(i));
  }
  let revogadas = 0;
  for (const id of ids) {
    try { await chamar('credential', 'DELETE', '/credentials/' + enc(id)); revogadas++; } catch (err) {
      if (!/revoked|already|not found/i.test(err.message)) throw err;
    }
  }
  return revogadas;
}

export async function revogar(emissaoId) {
  const db = banco();
  const e = db.emissoes.find((x) => x.id === emissaoId);
  if (!e) throw Object.assign(new Error('Emissão não encontrada.'), { status: 404 });
  if (e.revogada) return emissaoView(db, e);
  if (e.status === 'aguardando' || e.status === 'emitindo') throw Object.assign(new Error('Aguarde o fim da emissão.'), { status: 409 });
  if (e.status === 'emitido') await revogarCredenciais(e);
  e.revogada = true; e.revogadaEm = agora(); e.atualizadaEm = agora();
  salvar();
  return emissaoView(db, e);
}

// Transferência: a matrícula de origem deixa de valer e sua Credencial Escolar é revogada.
export async function encerrarPorTransferencia(matriculaId, motivo) {
  const db = banco();
  const m = matriculaPorId(db, matriculaId);
  if (!m) return { revogadas: 0, falha: null };
  m.situacao = 'transferida'; m.atualizadaEm = agora();
  let revogadas = 0; let falha = null;
  for (const x of db.emissoes.filter((e) => e.tipo === 'escolar' && e.matriculaId === m.id && !e.revogada && e.status === 'emitido')) {
    try {
      await revogarCredenciais(x);
      x.revogada = true; x.revogadaEm = agora(); x.revogacaoMotivo = motivo; x.revogacaoPendente = null;
      revogadas++;
    } catch (err) {
      x.revogacaoPendente = `A revogação na transferência falhou (${err.message}). Revogue manualmente.`;
      falha = err.message;
    }
    x.atualizadaEm = agora();
  }
  salvar();
  return { revogadas, falha };
}

// Emissões vigentes do tipo cujo histórico mudou desde a emissão.
export function desatualizadas(db, tipo, cache = new Map()) {
  return db.emissoes.filter((e) => e.tipo === tipo && e.status === 'emitido' && !e.revogada && emissaoView(db, e, cache).desatualizada);
}

// Atualização em lote: revoga cada emissão com histórico desatualizado e emite todas de novo
// num único lote, com o histórico atual.
let atualizandoLote = false;
export async function reemitirEmLote(tipo) {
  if (atualizandoLote) throw Object.assign(new Error('Já existe uma atualização em lote em andamento.'), { status: 409 });
  const db = banco();
  const alvo = desatualizadas(db, tipo);
  if (!alvo.length) throw Object.assign(new Error('Não há emissões com histórico desatualizado.'), { status: 409 });
  atualizandoLote = true;
  const falhas = [];
  const matriculas = [];
  try {
    for (const e of alvo) {
      try {
        await revogarCredenciais(e);
        e.revogada = true; e.revogadaEm = agora(); e.atualizadaEm = agora();
        e.revogacaoMotivo = 'Substituída na atualização em lote (histórico atualizado).';
        const m = matriculaPorId(db, e.matriculaId);
        if (m) matriculas.push(m);
      } catch (err) {
        falhas.push(`${e.numeroRegistro || e.cpf}: ${err.message}`);
      }
    }
    salvar();
  } finally {
    atualizandoLote = false;
  }
  const eleg = new Set(elegiveis(db, tipo).map((m) => m.id));
  const novas = matriculas.filter((m) => eleg.has(m.id));
  const r = novas.length ? criarLote(tipo, novas) : { lote: null, total: 0, ids: [] };
  return { ...r, revogadas: matriculas.length, falhas };
}

// Histórico desatualizado: revoga a vigente e emite outra com o histórico atual.
export async function reemitir(emissaoId) {
  const db = banco();
  const e = db.emissoes.find((x) => x.id === emissaoId);
  if (!e) throw Object.assign(new Error('Emissão não encontrada.'), { status: 404 });
  const m = matriculaPorId(db, e.matriculaId);
  await revogar(emissaoId);
  if (!elegiveis(db, e.tipo).some((x) => x.id === m.id)) {
    throw Object.assign(new Error('A emissão anterior foi revogada, mas a matrícula não pode receber outra agora.'), { status: 409 });
  }
  return criarLote(e.tipo, [m]);
}

// ---------------------------------------------------------------------------
// Resgate pela carteira (APP do Sistema Nacional de Educação)
// ---------------------------------------------------------------------------
const TITULO = { escolar: 'Credencial Escolar', certificado: 'Certificado de Conclusão' };

function conferirAluno(db, cpf, nascimento) {
  const c = String(cpf || '').replace(/\D/g, '');
  const aluno = db.alunos[c];
  if (!aluno || !nascimento || aluno.nascimento !== String(nascimento).trim()) {
    throw Object.assign(new Error('CPF ou data de nascimento não conferem.'), { status: 401 });
  }
  return c;
}

export function listarResgates(cpf, nascimento) {
  const db = banco();
  const c = conferirAluno(db, cpf, nascimento);
  return {
    nome: db.alunos[c].nome,
    itens: db.emissoes
      .filter((e) => e.cpf === c && e.status === 'emitido' && !e.revogada)
      .sort((a, b) => (a.criadaEm < b.criadaEm ? 1 : -1))
      .map((e) => {
        const m = matriculaPorId(db, e.matriculaId);
        const v = emissaoView(db, e);
        return {
          id: e.id, tipo: e.tipo, titulo: TITULO[e.tipo],
          numeroMatricula: m.numero, escola: e.snapshot.escola, serie: e.snapshot.serie,
          anoLetivo: e.tipo === 'escolar' ? e.snapshot.anoLetivo : e.snapshot.anoLetivoConcluido,
          numeroRegistro: e.numeroRegistro || null,
          resgatada: !!e.resgatada, desatualizada: v.desatualizada,
          emitidaEm: e.atualizadaEm,
        };
      }),
  };
}

// Cria a oferta OID4VCI (vale 10 min), com o conteúdo congelado na emissão.
async function ofertaDe(e) {
  const emissor = await prepararEmissor();
  e.ofertada = true; salvar();
  const corpo = e.tipo === 'escolar'
    ? { credential_configuration_id: emissor.escolar.schemaId, format: 'vc+sd-jwt', claims: e.snapshot, tags: ['ge', 'ge-em-' + e.id] }
    : { credential_configuration_id: emissor.certificado.schemaId, format: 'ldp_vc', claims: e.snapshot, tags: ['ge', 'ge-reg-' + e.numeroRegistro, 'ge-cp-' + e.id] };
  return (await comRetentativa(() => chamar('oid4vc', 'POST', '/oid4vc/offer', { body: corpo }))).data;
}

// Resgate pelo aluno na carteira (CPF + nascimento).
export async function criarOferta(emissaoId, cpf, nascimento) {
  const db = banco();
  const c = conferirAluno(db, cpf, nascimento);
  const e = db.emissoes.find((x) => x.id === emissaoId && x.cpf === c);
  if (!e || e.status !== 'emitido' || e.revogada) throw Object.assign(new Error('Esta credencial não está disponível para resgate.'), { status: 404 });
  return ofertaDe(e);
}

// Compartilhamento pelo operador (QR ou link): não exige CPF, pois quem escaneia
// é quem está com o aparelho do aluno.
export async function compartilhar(emissaoId) {
  const db = banco();
  const e = db.emissoes.find((x) => x.id === emissaoId);
  if (!e || e.status !== 'emitido' || e.revogada) throw Object.assign(new Error('Esta credencial não está disponível para compartilhar.'), { status: 404 });
  // Cópias já resgatadas antes deste QR: a tela detecta o recebimento deste QR pelo aumento.
  const copiasAntes = e.ofertada ? (await idsPorTag(tagDaCopia(e))).length : 0;
  const oferta = await ofertaDe(e);
  return { qr_data: oferta.qr_data, titulo: TITULO[e.tipo], nome: db.alunos[e.cpf] ? db.alunos[e.cpf].nome : null, emissaoId: e.id, copiasAntes };
}
const tagDaCopia = (e) => (e.tipo === 'escolar' ? 'ge-em-' : 'ge-cp-') + e.id;

// A credencial só passa a existir no credential-service quando a carteira a resgata.
export async function recebimento(emissaoId) {
  const db = banco();
  const e = db.emissoes.find((x) => x.id === emissaoId);
  if (!e) throw Object.assign(new Error('Emissão não encontrada.'), { status: 404 });
  const ids = await idsPorTag(tagDaCopia(e));
  if (ids.length && !e.resgatada) { e.resgatada = true; e.resgatadaEm = agora(); salvar(); }
  return { recebida: ids.length > 0, copias: ids.length };
}

export function confirmarResgate(emissaoId, cpf, nascimento) {
  const db = banco();
  const c = conferirAluno(db, cpf, nascimento);
  const e = db.emissoes.find((x) => x.id === emissaoId && x.cpf === c);
  if (!e) throw Object.assign(new Error('Emissão não encontrada.'), { status: 404 });
  e.resgatada = true; e.resgatadaEm = agora();
  salvar();
}

// ---------------------------------------------------------------------------
// PDF do certificado (registro ou cópia da carteira)
// ---------------------------------------------------------------------------
export async function pdfCertificado(credencialId, validacaoBase) {
  const emissor = await prepararEmissor();
  const cred = (await chamar('credential', 'GET', '/credentials/' + enc(credencialId))).data;
  const tipos = Array.isArray(cred && cred.type) ? cred.type : [cred && cred.type];
  if (!tipos.includes(NOME_CERTIFICADO)) throw Object.assign(new Error('Esta credencial não é um Certificado de Conclusão.'), { status: 404 });
  const r = await chamar('credential', 'GET', '/credentials/' + enc(credencialId), {
    headers: { Accept: 'application/pdf', templateid: emissor.certificado.templateId, validationurl: validacaoBase },
    binario: true,
  });
  return r.buf;
}

// ---------------------------------------------------------------------------
// Zerar: revoga o que foi emitido e apaga os dados (mantém catálogo e chaves)
// ---------------------------------------------------------------------------
export async function zerarTudo() {
  const db = banco();
  fila.length = 0;
  const resumo = {
    apagado: {
      lotes: db.lotes.length, alunos: Object.keys(db.alunos).length, matriculas: db.matriculas.length,
      frequencias: db.frequencias.length, notas: db.notas.length, conclusoes: db.conclusoes.length,
      emissoes: db.emissoes.length,
    },
    credenciaisRevogadas: 0,
    falhasNaRevogacao: [],
  };
  for (const e of db.emissoes) {
    if (e.revogada || e.status !== 'emitido') continue;
    try { resumo.credenciaisRevogadas += await revogarCredenciais(e); } catch (err) {
      resumo.falhasNaRevogacao.push(`${TITULO[e.tipo]} ${e.numeroRegistro || e.id.slice(0, 8)}: ${err.message}`);
    }
  }
  zerarBanco();
  return resumo;
}
