/* universidade.js — Sistema da Secretaria Acadêmica da Universidade DPI (POC).
 *
 * Papel: EMISSOR. Um operador (login simulado) escolhe um aluno da base
 * simulada (alunos-dpi.json), revisa os dados, certifica que estão corretos e
 * emite a Credencial Acadêmica via OID4VCI (QR code para a carteira do aluno).
 *
 * Uma credencial única, em SD-JWT (vc+sd-jwt): cada campo de primeiro nível
 * (nome, matrícula, curso, situação, histórico...) é uma "revelação" separada,
 * então cada verificador recebe só o que pedir (o restaurante, só o vínculo;
 * o estágio, nome + curso + histórico).
 *
 * Todas as chamadas usam o proxy do serve.mjs (/api/*), na mesma origem.
 */
'use strict';

const API = {
  identity: '/api/identity',
  schema: '/api/schema',
  credential: '/api/credential',
  oid4vc: '/api/oid4vc',
};

const UNIVERSIDADE = 'Universidade DPI';
// Nome do schema = tipo da credencial. O vct do SD-JWT é derivado dele pelo
// oid4vc-service (<PUBLIC_URL>/vct/credencialacademicadpi), e os verificadores
// usam esse vct para pedir exatamente esta credencial.
const SCHEMA_NAME = 'CredencialAcademicaDPI';
const OFFER_TTL_S = 600; // OFFER_TTL padrão do oid4vc-service

const $ = (id) => document.getElementById(id);

// ---------------------------------------------------------------------------
// Utilitários
// ---------------------------------------------------------------------------
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

async function http(url, { method = 'GET', body } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(url, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let data = text;
  try { data = text ? JSON.parse(text) : null; } catch (_) { /* texto cru */ }
  if (!res.ok) {
    const detail = data && (data.message || data.error) ? JSON.stringify(data.message || data.error) : `HTTP ${res.status}`;
    throw new Error(detail);
  }
  return data;
}

let toastTimer;
function toast(msg, kind) {
  const t = $('toast');
  t.textContent = msg;
  t.className = 'toast show ' + (kind || '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = 'toast ' + (kind || ''); }, 3500);
}

function fmtDate(iso) {
  return I18N.date(iso) || '—';
}
function fmtCpf(cpf) {
  return cpf && cpf.length === 11 ? `${cpf.slice(0, 3)}.${cpf.slice(3, 6)}.${cpf.slice(6, 9)}-${cpf.slice(9)}` : cpf;
}
function fmtNota(n) {
  return I18N.num(n, 1);
}
const SITUACAO_LABEL = { ATIVA: 'Ativa', TRANCADA: 'Trancada', CONCLUIDA: 'Concluída', CANCELADA: 'Cancelada' };

// Coeficiente de rendimento: média das notas ponderada pela carga horária,
// considerando só disciplinas já encerradas (aprovadas ou reprovadas).
function coeficiente(aluno) {
  let soma = 0, ch = 0;
  for (const p of aluno.periodos || []) {
    for (const d of p.disciplinas || []) {
      if (typeof d.nota === 'number' && d.situacao !== 'CURSANDO') {
        soma += d.nota * d.cargaHoraria;
        ch += d.cargaHoraria;
      }
    }
  }
  return ch ? Math.round((soma / ch) * 100) / 100 : null;
}

// A credencial afirma a situação da matrícula "até o fim do semestre atual".
// Depois disso o verificador deve recusá-la e o aluno precisa de uma nova.
function fimDoSemestre(hoje = new Date()) {
  const y = hoje.getFullYear();
  return hoje.getMonth() < 6 ? `${y}-06-30` : `${y}-12-31`;
}

// ---------------------------------------------------------------------------
// Schema da Credencial Acadêmica (JSON Schema do credentialSubject)
// Sem "format" (a validação do credential-service não aceita) — datas e
// períodos são validados por "pattern". "id" é o DID do aluno (titular).
// ---------------------------------------------------------------------------
const DATE = '^[0-9]{4}-[0-9]{2}-[0-9]{2}$';
const PERIODO = '^[0-9]{4}\\.[12]$';

const DISCIPLINA_SCHEMA = {
  type: 'object',
  properties: {
    codigo: { type: 'string' },
    nome: { type: 'string' },
    cargaHoraria: { type: 'integer' },
    nota: { type: 'number' },
    situacao: { type: 'string', enum: ['APROVADO', 'REPROVADO', 'CURSANDO'] },
  },
  required: ['codigo', 'nome', 'cargaHoraria', 'situacao'],
  additionalProperties: false,
};

const CREDENCIAL_SCHEMA = {
  $id: SCHEMA_NAME,
  $schema: 'https://json-schema.org/draft/2019-09/schema',
  description: 'Credencial Acadêmica da Universidade DPI: vínculo de matrícula e histórico escolar',
  type: 'object',
  properties: {
    id: { type: 'string' },
    nomeCompleto: { type: 'string' },
    cpf: { type: 'string', pattern: '^[0-9]{11}$' },
    dataNascimento: { type: 'string', pattern: DATE },
    email: { type: 'string' },
    matricula: { type: 'string' },
    curso: { type: 'string' },
    grau: { type: 'string' },
    dataIngresso: { type: 'string', pattern: DATE },
    situacaoMatricula: { type: 'string', enum: ['ATIVA', 'TRANCADA', 'CONCLUIDA', 'CANCELADA'] },
    periodoAtual: { type: 'string', pattern: PERIODO },
    validoAte: { type: 'string', pattern: DATE },
    coeficienteRendimento: { type: 'number' },
    periodos: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          periodo: { type: 'string', pattern: PERIODO },
          disciplinas: { type: 'array', items: DISCIPLINA_SCHEMA },
        },
        required: ['periodo', 'disciplinas'],
        additionalProperties: false,
      },
    },
  },
  required: ['nomeCompleto', 'matricula', 'curso', 'situacaoMatricula', 'validoAte'],
  additionalProperties: false,
};

// ---------------------------------------------------------------------------
// Schema do Diploma (credencial separada, em ldp_vc)
// O diploma é um documento para ser mostrado inteiro, então não precisa de
// revelação seletiva; em ldp_vc o credential-service consegue preenchê-lo num
// modelo HTML e gerar o PDF (com SD-JWT, não: a credencial fica "envelopada").
// Os campos *Extenso existem porque o modelo Handlebars do serviço não tem
// helpers para formatar datas.
// ---------------------------------------------------------------------------
const DIPLOMA_SCHEMA_NAME = 'DiplomaDPI';
const DIPLOMA_TEMPLATE_FILE = 'diploma-dpi.hbs.html';
const DIPLOMA_TEMPLATE_FILE_EN = 'diploma-dpi.en.hbs.html';

const DIPLOMA_SCHEMA = {
  $id: DIPLOMA_SCHEMA_NAME,
  $schema: 'https://json-schema.org/draft/2019-09/schema',
  description: 'Diploma de graduação da Universidade DPI',
  type: 'object',
  properties: {
    id: { type: 'string' },
    nomeCompleto: { type: 'string' },
    cpf: { type: 'string', pattern: '^[0-9]{11}$' },
    dataNascimento: { type: 'string', pattern: DATE },
    matricula: { type: 'string' },
    curso: { type: 'string' },
    grau: { type: 'string' },
    titulo: { type: 'string' },
    dataIngresso: { type: 'string', pattern: DATE },
    dataConclusao: { type: 'string', pattern: DATE },
    dataConclusaoExtenso: { type: 'string' },
    dataColacao: { type: 'string', pattern: DATE },
    dataColacaoExtenso: { type: 'string' },
    numeroRegistro: { type: 'string' },
    instituicao: { type: 'string' },
    local: { type: 'string' },
    reitor: { type: 'string' },
    secretarioAcademico: { type: 'string' },
  },
  required: ['nomeCompleto', 'cpf', 'curso', 'grau', 'titulo', 'dataConclusao', 'dataColacao', 'numeroRegistro', 'instituicao'],
  additionalProperties: false,
};

const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
function dataExtenso(iso) {
  const [y, m, d] = String(iso || '').split('-').map(Number);
  if (!y || !m || !d) return '';
  return `${d === 1 ? '1º' : d} de ${MESES[m - 1]} de ${y}`;
}

// ---------------------------------------------------------------------------
// Emissor: DID da universidade + schema, criados uma única vez e reutilizados.
// A procura é feita no backend (lista de schemas habilitados para OID4VCI),
// então vale para qualquer navegador, não só para este.
// ---------------------------------------------------------------------------
let emissor = null; // { issuerDid, schemaId, version, nome }

async function prepararEmissor() {
  const configs = await http(API.schema + '/credential-schema/oid4vci-configs');
  let cfg = (configs || []).find((c) => c.name === SCHEMA_NAME && (c.formats || []).includes('vc+sd-jwt'));

  if (!cfg) {
    // Primeira execução: cria a identidade digital da universidade...
    const docs = await http(API.identity + '/did/generate', {
      method: 'POST',
      body: { content: [{ method: 'issuer', alsoKnownAs: [UNIVERSIDADE], services: [] }] },
    });
    const issuerDid = docs[0].id;
    // ...e o schema da credencial, publicado e habilitado para OID4VCI (SD-JWT).
    const created = await http(API.schema + '/credential-schema', {
      method: 'POST',
      body: {
        schema: {
          type: 'https://w3c-ccg.github.io/vc-json-schemas/',
          version: '1.0.0',
          name: SCHEMA_NAME,
          author: issuerDid,
          authored: new Date().toISOString(),
          schema: CREDENCIAL_SCHEMA,
        },
        tags: ['dpi'],
        status: 'PUBLISHED',
        oid4vciConfig: {
          oid4vciEnabled: true,
          oid4vciFormats: ['vc+sd-jwt'],
          display: [{ name: 'Credencial Acadêmica — Universidade DPI', locale: 'pt-BR' }],
        },
      },
    });
    cfg = { schemaId: created.schema.id, version: created.schema.version, author: issuerDid };
  }

  // Confere o nome público da identidade emissora (alsoKnownAs do DID).
  let nome = UNIVERSIDADE;
  try {
    const doc = await http(API.identity + '/did/resolve/' + encodeURIComponent(cfg.author));
    nome = (doc.alsoKnownAs && doc.alsoKnownAs[0]) || nome;
  } catch (_) { /* mantém o nome padrão */ }

  emissor = { issuerDid: cfg.author, schemaId: cfg.schemaId, version: cfg.version, nome };
  return emissor;
}

// Diploma: schema (ldp_vc, mesmo DID emissor) + modelo HTML cadastrado no
// credential-schema. O modelo é lido de diploma-dpi.hbs.html; se o arquivo
// mudou, o modelo cadastrado é atualizado (PUT), mantendo o mesmo templateId.
let diploma = null; // { schemaId, version, templateId, template, templateIdEn }

async function prepararDiploma() {
  if (!emissor) throw new Error('Emissor não preparado.');
  const configs = await http(API.schema + '/credential-schema/oid4vci-configs');
  let cfg = (configs || []).find((c) => c.name === DIPLOMA_SCHEMA_NAME
    && (c.formats || []).includes('ldp_vc') && c.author === emissor.issuerDid);
  if (!cfg) {
    const created = await http(API.schema + '/credential-schema', {
      method: 'POST',
      body: {
        schema: {
          type: 'https://w3c-ccg.github.io/vc-json-schemas/',
          version: '1.0.0',
          name: DIPLOMA_SCHEMA_NAME,
          author: emissor.issuerDid,
          authored: new Date().toISOString(),
          schema: DIPLOMA_SCHEMA,
        },
        tags: ['dpi', 'dpi-diploma'],
        status: 'PUBLISHED',
        oid4vciConfig: {
          oid4vciEnabled: true,
          oid4vciFormats: ['ldp_vc'],
          display: [{ name: 'Diploma — Universidade DPI', locale: 'pt-BR' }],
        },
      },
    });
    cfg = { schemaId: created.schema.id, version: created.schema.version };
  }

  // Dois modelos para o mesmo schema: o original em português e a versão
  // internacional em inglês. Cada um declara o idioma no meta doc-language.
  const existentes = (await http(API.schema + '/template?schemaId=' + encodeURIComponent(cfg.schemaId))) || [];
  const registrar = async (arquivo, idioma, obrigatorio) => {
    const res = await fetch(arquivo, { cache: 'no-store' });
    if (!res.ok) {
      if (obrigatorio) throw new Error('Modelo do diploma não encontrado (' + arquivo + ').');
      return null; // a versão internacional é opcional: sem o arquivo, só não há botão EN
    }
    const template = await res.text();
    const body = { schemaId: cfg.schemaId, schemaVersion: cfg.version, template, type: 'Handlebar' };
    let tpl = existentes.find((t) => idiomaDoModelo(t.template) === idioma);
    if (!tpl) {
      tpl = (await http(API.schema + '/template', { method: 'POST', body })).template;
    } else if (tpl.template !== template) {
      tpl = await http(API.schema + '/template/' + encodeURIComponent(tpl.templateId), { method: 'PUT', body });
    }
    return { templateId: tpl.templateId, template };
  };
  const pt = await registrar(DIPLOMA_TEMPLATE_FILE, 'pt', true);
  let en = null;
  try { en = await registrar(DIPLOMA_TEMPLATE_FILE_EN, 'en', false); } catch (err) { console.warn('Versão internacional do diploma indisponível:', err.message); }
  diploma = {
    schemaId: cfg.schemaId, version: cfg.version,
    templateId: pt.templateId, template: pt.template, // português (original; usado também na prévia)
    templateIdEn: en ? en.templateId : null, // internacional (inglês)
  };
  return diploma;
}

// Idioma de um modelo, pelo meta doc-language (sem o meta, é o original em português).
// O meta precisa trazer name antes de content.
function idiomaDoModelo(html) {
  const m = /<meta[^>]*name=["']doc-language["'][^>]*content=["']([a-z-]+)["']/i.exec(html || '');
  return m ? m[1].toLowerCase() : 'pt';
}

// Os mesmos dados que a credencial vai carregar (e que o modelo usa).
function montarClaimsDiploma(aluno) {
  const d = aluno.diploma;
  const claims = {
    nomeCompleto: aluno.nomeCompleto,
    cpf: aluno.cpf,
    dataNascimento: aluno.dataNascimento,
    matricula: aluno.matricula,
    curso: aluno.curso,
    grau: aluno.grau,
    titulo: d.titulo,
    dataIngresso: aluno.dataIngresso,
    dataConclusao: d.dataConclusao,
    dataConclusaoExtenso: dataExtenso(d.dataConclusao),
    dataColacao: d.dataColacao,
    dataColacaoExtenso: dataExtenso(d.dataColacao),
    numeroRegistro: d.numeroRegistro,
    instituicao: UNIVERSIDADE,
    local: reitoria.local,
    reitor: reitoria.reitor,
    secretarioAcademico: operador(),
  };
  for (const k of Object.keys(claims)) if (claims[k] === undefined || claims[k] === '') delete claims[k];
  return claims;
}

// Pré-visualização local: resolve {{#if x}}…{{else}}…{{/if}} (sem aninhar) e
// substitui as variáveis simples, como o Handlebars do credential-service
// faria (com escape de HTML).
function preencherModelo(template, dados) {
  const comIf = template.replace(/{{#if\s+([\w.]+)\s*}}([\s\S]*?){{\/if}}/g, (_, k, corpo) => {
    const [sim, nao = ''] = corpo.split(/{{else}}/);
    return dados[k] ? sim : nao;
  });
  return comIf.replace(/{{\s*([\w.]+)\s*}}/g, (_, k) => esc(dados[k] ?? ''));
}

// Na prévia o diploma ainda não existe: o QR e o código de validação são
// gerados pelo credential-service no PDF. Mostra um marcador no lugar.
const QR_MARCADOR = 'data:image/svg+xml,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect x="2" y="2" width="96" height="96" fill="#f3f5f9" stroke="#94a3b8" stroke-width="3" stroke-dasharray="8 6"/>'
  + '<text x="50" y="46" text-anchor="middle" font-family="Arial" font-size="13" fill="#64708a">QR de</text>'
  + '<text x="50" y="64" text-anchor="middle" font-family="Arial" font-size="13" fill="#64708a">validação</text></svg>');
function dadosPrevia(aluno) {
  return {
    ...montarClaimsDiploma(aluno),
    credentialId: '(gerado na emissão)',
    validationPage: location.host + '/validar-diploma.html',
    validationQr: QR_MARCADOR,
  };
}

function renderEmissor(state, msg) {
  const dot = $('issuer-dot');
  dot.className = 'dot ' + (state === 'ok' ? 'ok' : state === 'err' ? 'err' : '');
  $('issuer-txt').textContent = msg;
}

// ---------------------------------------------------------------------------
// Base simulada de alunos
// ---------------------------------------------------------------------------
let alunos = [];
let reitoria = {};
let selecionado = null;

async function carregarAlunos() {
  const data = await http('alunos-dpi.json');
  alunos = data.alunos || [];
  reitoria = data.reitoria || {};
}

function renderLista() {
  const q = $('search').value.trim().toLowerCase();
  const lista = alunos.filter((a) => !q || a.nomeCompleto.toLowerCase().includes(q) || a.matricula.includes(q));
  $('student-list').innerHTML = lista.map((a) => `
    <li data-mat="${esc(a.matricula)}" class="${selecionado && selecionado.matricula === a.matricula ? 'active' : ''}" tabindex="0">
      <div>
        <div class="nm">${esc(a.nomeCompleto)}</div>
        <div class="meta">${esc(a.matricula)} · ${esc(a.curso)}</div>
      </div>
      <span class="pill ${esc(a.situacaoMatricula)}">${esc(SITUACAO_LABEL[a.situacaoMatricula] || a.situacaoMatricula)}</span>
    </li>`).join('') || '<li class="muted">Nenhum aluno encontrado.</li>';
}

// ---------------------------------------------------------------------------
// Detalhe do aluno: revisão + certificação + emissão
// ---------------------------------------------------------------------------
function iniciais(nome) {
  return nome.split(' ').filter(Boolean).map((p) => p[0]).slice(0, 2).join('').toUpperCase();
}

function renderDetalhe(aluno) {
  diplomasDoAluno = { registros: [], copias: [] }; // o do aluno anterior não vale aqui
  const cr = coeficiente(aluno);
  const validade = fimDoSemestre();
  const periodos = (aluno.periodos || []).map((p) => `
    <div class="period">
      <div class="period-title">Período ${esc(p.periodo)}</div>
      <table>
        <thead><tr><th>Código</th><th>Disciplina</th><th class="num">CH</th><th class="num">Nota</th><th>Situação</th></tr></thead>
        <tbody>
          ${p.disciplinas.map((d) => `
            <tr>
              <td class="mono">${esc(d.codigo)}</td>
              <td>${esc(d.nome)}</td>
              <td class="num">${esc(d.cargaHoraria)}h</td>
              <td class="num">${fmtNota(d.nota)}</td>
              <td><span class="pill ${esc(d.situacao)}">${esc(d.situacao)}</span></td>
            </tr>`).join('')}
        </tbody>
      </table>
    </div>`).join('');

  $('detail').innerHTML = `
    <div class="student-head">
      <div class="avatar" aria-hidden="true">${esc(iniciais(aluno.nomeCompleto))}</div>
      <div style="flex:1">
        <h2>${esc(aluno.nomeCompleto)}</h2>
        <div class="meta">Matrícula ${esc(aluno.matricula)} · ${esc(aluno.curso)} (${esc(aluno.grau)})</div>
      </div>
      <span class="pill ${esc(aluno.situacaoMatricula)}" style="font-size:13px">${esc(SITUACAO_LABEL[aluno.situacaoMatricula])}</span>
    </div>

    <div class="section">
      <h3>Dados cadastrais</h3>
      <div class="fields">
        <div class="field"><div class="k">Nome completo</div><div class="v">${esc(aluno.nomeCompleto)}</div></div>
        <div class="field"><div class="k">CPF</div><div class="v">${esc(fmtCpf(aluno.cpf))}</div></div>
        <div class="field"><div class="k">Data de nascimento</div><div class="v">${esc(fmtDate(aluno.dataNascimento))}</div></div>
        <div class="field"><div class="k">E-mail institucional</div><div class="v">${esc(aluno.email)}</div></div>
      </div>
    </div>

    <div class="section">
      <h3>Vínculo de matrícula</h3>
      <div class="fields">
        <div class="field"><div class="k">Situação</div><div class="v">${esc(SITUACAO_LABEL[aluno.situacaoMatricula])}</div></div>
        <div class="field"><div class="k">Período atual</div><div class="v">${esc(aluno.periodoAtual)}</div></div>
        <div class="field"><div class="k">Ingresso</div><div class="v">${esc(fmtDate(aluno.dataIngresso))}</div></div>
        <div class="field"><div class="k">Credencial válida até</div><div class="v">${esc(fmtDate(validade))}</div></div>
      </div>
    </div>

    <div class="section">
      <h3>Histórico escolar</h3>
      <div class="cr-box"><span class="muted">Coeficiente de rendimento</span> <b>${cr === null ? '—' : esc(I18N.num(cr, 2))}</b></div>
      ${periodos || '<div class="muted">Sem disciplinas registradas.</div>'}
    </div>

    <div class="section">
      <h3>Certificação e emissão</h3>
      <div id="issued-warning"></div>
      <div class="certify">
        <label>
          <input type="checkbox" id="certify-check" />
          <span>Eu, <strong>${esc(operador())}</strong>, certifico que conferi os dados cadastrais, o vínculo
          e o histórico escolar acima e que estão corretos para emissão da Credencial Acadêmica
          assinada pela ${esc(UNIVERSIDADE)}.</span>
        </label>
        <div class="actions">
          <button type="button" id="btn-emitir" disabled>Emitir credencial (QR)</button>
          <span class="muted" style="font-size:12px">A credencial vale até ${esc(fmtDate(validade))}.</span>
        </div>
      </div>
    </div>

    ${secaoDiploma(aluno)}

    <div class="section">
      <h3>Credenciais emitidas para este aluno</h3>
      <div class="muted" style="font-size:12px;margin-bottom:8px">
        Aparecem aqui depois que o aluno aceita a credencial na carteira.
        <button type="button" class="ghost small" id="btn-refresh" style="margin-left:6px">Atualizar</button>
      </div>
      <div id="issued-list" class="muted">Carregando…</div>
    </div>

    <div class="section">
      <h3>Registro de atividades</h3>
      <ul class="audit" id="audit-list"></ul>
    </div>`;

  $('certify-check').addEventListener('change', (e) => {
    $('btn-emitir').disabled = !e.target.checked || !emissor;
  });
  $('btn-emitir').addEventListener('click', () => emitir(aluno));
  $('btn-refresh').addEventListener('click', () => carregarEmitidas(aluno));
  if ($('dip-check')) {
    $('dip-check').addEventListener('change', atualizarBotaoEmitirDiploma);
    $('btn-dip-preview').addEventListener('click', () => abrirPreviaDiploma(aluno));
    $('btn-dip-emitir').addEventListener('click', () => emitirDiploma(aluno));
  }
  renderAuditoria(aluno);
  carregarEmitidas(aluno);
}

// Monta os claims da credencial a partir do cadastro (sem campos vazios —
// o schema não aceita propriedades extras nem nota em disciplina cursando).
function montarClaims(aluno) {
  const claims = {
    nomeCompleto: aluno.nomeCompleto,
    cpf: aluno.cpf,
    dataNascimento: aluno.dataNascimento,
    email: aluno.email,
    matricula: aluno.matricula,
    curso: aluno.curso,
    grau: aluno.grau,
    dataIngresso: aluno.dataIngresso,
    situacaoMatricula: aluno.situacaoMatricula,
    periodoAtual: aluno.periodoAtual,
    validoAte: fimDoSemestre(),
    periodos: (aluno.periodos || []).map((p) => ({
      periodo: p.periodo,
      disciplinas: p.disciplinas.map((d) => {
        const disc = { codigo: d.codigo, nome: d.nome, cargaHoraria: d.cargaHoraria, situacao: d.situacao };
        if (typeof d.nota === 'number') disc.nota = d.nota;
        return disc;
      }),
    })),
  };
  const cr = coeficiente(aluno);
  if (cr !== null) claims.coeficienteRendimento = cr;
  return claims;
}

async function emitir(aluno) {
  if (!emissor) { toast('O emissor ainda não está pronto.', 'err'); return; }
  const btn = $('btn-emitir');
  btn.disabled = true;
  btn.textContent = 'Gerando…';
  try {
    const offer = await http(API.oid4vc + '/oid4vc/offer', {
      method: 'POST',
      body: {
        credential_configuration_id: emissor.schemaId,
        format: 'vc+sd-jwt',
        claims: montarClaims(aluno),
        // Tags permitem achar depois as credenciais deste aluno (para revogar).
        tags: ['dpi', 'dpi-mat-' + aluno.matricula],
      },
    });
    registrar(aluno, 'Credencial ofertada (QR gerado)');
    renderAuditoria(aluno);
    abrirQr(aluno, offer);
  } catch (err) {
    toast('Falha ao emitir: ' + err.message, 'err');
  } finally {
    btn.textContent = 'Emitir credencial (QR)';
    btn.disabled = !$('certify-check').checked;
  }
}

// ---------------------------------------------------------------------------
// Diploma: revisão, pré-visualização e emissão
// ---------------------------------------------------------------------------
function secaoDiploma(aluno) {
  if (aluno.situacaoMatricula !== 'CONCLUIDA') {
    return `
    <div class="section">
      <h3>Diploma</h3>
      <div class="muted">Disponível depois da conclusão do curso e da colação de grau.</div>
    </div>`;
  }
  if (!aluno.diploma) {
    return `
    <div class="section">
      <h3>Diploma</h3>
      <div class="warn">Curso concluído, mas o registro do diploma ainda não foi lançado na base.</div>
    </div>`;
  }
  const d = aluno.diploma;
  return `
    <div class="section">
      <h3>Diploma</h3>
      <div class="fields" style="margin-bottom:12px">
        <div class="field"><div class="k">Título</div><div class="v">${esc(d.titulo)}</div></div>
        <div class="field"><div class="k">Conclusão do curso</div><div class="v">${esc(fmtDate(d.dataConclusao))}</div></div>
        <div class="field"><div class="k">Colação de grau</div><div class="v">${esc(fmtDate(d.dataColacao))}</div></div>
        <div class="field"><div class="k">Registro</div><div class="v">${esc(d.numeroRegistro)}</div></div>
        <div class="field"><div class="k">Reitor(a)</div><div class="v">${esc(reitoria.reitor || '—')}</div></div>
        <div class="field"><div class="k">Local</div><div class="v">${esc(reitoria.local || '—')}</div></div>
      </div>
      <div class="certify">
        <label>
          <input type="checkbox" id="dip-check" />
          <span>Eu, <strong>${esc(operador())}</strong>, certifico que conferi a conclusão do curso, a colação de grau
          e o registro acima. O diploma será assinado digitalmente pela ${esc(UNIVERSIDADE)} e levará meu nome
          como responsável pela Secretaria Acadêmica.</span>
        </label>
        <div class="actions">
          <button type="button" class="ghost" id="btn-dip-preview">Pré-visualizar diploma</button>
          <button type="button" id="btn-dip-emitir" disabled>Emitir diploma</button>
          <span class="muted" style="font-size:12px" id="dip-hint">Assina e registra o diploma. O envio para a carteira do aluno é um passo à parte.</span>
        </div>
      </div>
      <h3 style="margin-top:16px">Diplomas emitidos</h3>
      <div id="dip-emitidos" class="muted">Carregando…</div>
    </div>`;
}

// ---------------------------------------------------------------------------
// Diploma: registro da universidade + cópias na carteira
//
// "Emitir diploma" assina e registra o diploma direto no credential-service:
// ele passa a existir na hora (com PDF), tenha o aluno carteira ou não. O
// titular é a matrícula (urn:dpi:matricula:...), porque a chave do aluno ainda
// não existe. "Enviar para a carteira" gera, via OID4VCI, uma cópia com os
// mesmos dados amarrada à chave do aluno. Registro e cópias se ligam pelo
// numeroRegistro; revogar o diploma revoga todos.
// ---------------------------------------------------------------------------
const DIPLOMA_SUBJECT_PREFIX = 'urn:dpi:matricula:';
// O schema não traz contexto JSON-LD próprio; o @vocab mapeia os campos para a
// assinatura em ldp_vc (o modo seguro do JSON-LD recusa termos não definidos).
const DIPLOMA_VOCAB = 'https://dpi.example.edu.br/vocab#';

let diplomasDoAluno = { registros: [], copias: [] }; // última leitura

// Classifica um item da listagem: academica | dip-registro | dip-carteira.
// (A listagem não devolve as tags; o titular diz quem é quem: matrícula no
// registro, DID da chave do aluno na cópia da carteira.)
function classificar(c) {
  const t = Array.isArray(c.type) ? c.type : [c.type];
  if (!t.includes(DIPLOMA_SCHEMA_NAME)) return 'academica';
  const sid = (c.credentialSubject && c.credentialSubject.id) || '';
  return sid.startsWith(DIPLOMA_SUBJECT_PREFIX) ? 'dip-registro' : 'dip-carteira';
}

// O credential-service gera um DID por credencial; essa chamada ao identity
// falha de vez em quando ("Error generating DID"), então tenta de novo.
async function emitirComRetentativa(body) {
  let ultimoErro;
  for (let i = 0; i < 3; i++) {
    try {
      return await http(API.credential + '/credentials/issue', { method: 'POST', body });
    } catch (err) {
      ultimoErro = err;
      if (!/generating DID|socket hang up|HTTP 5/i.test(err.message)) break;
      await new Promise((r) => setTimeout(r, 800));
    }
  }
  throw ultimoErro;
}

async function emitirDiploma(aluno) {
  if (!diploma || !emissor) { toast('O diploma ainda não está pronto para emissão.', 'err'); return; }
  if (diplomasDoAluno.registros.some((r) => r.status === 'ISSUED')) {
    toast('Este aluno já tem um diploma válido. Revogue-o antes de emitir outro.', 'err');
    return;
  }
  const btn = $('btn-dip-emitir');
  btn.disabled = true;
  btn.textContent = 'Emitindo…';
  try {
    const res = await emitirComRetentativa({
      credential: {
        '@context': ['https://www.w3.org/2018/credentials/v1', { '@vocab': DIPLOMA_VOCAB }],
        type: ['VerifiableCredential', DIPLOMA_SCHEMA_NAME],
        issuer: emissor.issuerDid,
        issuanceDate: new Date().toISOString(),
        credentialSubject: { id: DIPLOMA_SUBJECT_PREFIX + aluno.matricula, ...montarClaimsDiploma(aluno) },
      },
      credentialSchemaId: diploma.schemaId,
      credentialSchemaVersion: diploma.version,
      tags: ['dpi', 'dpi-mat-' + aluno.matricula, 'dpi-diploma', 'dpi-diploma-registro'],
    });
    registrar(aluno, `Diploma emitido e registrado (${aluno.diploma.numeroRegistro})`);
    renderAuditoria(aluno);
    toast('Diploma emitido. Já é possível baixar o PDF e enviá-lo à carteira do aluno.', 'ok');
    $('dip-check').checked = false;
    await carregarEmitidas(aluno);
    return res.credential && res.credential.id;
  } catch (err) {
    toast('Falha ao emitir o diploma: ' + err.message, 'err');
  } finally {
    btn.textContent = 'Emitir diploma';
    atualizarBotaoEmitirDiploma();
  }
}

function atualizarBotaoEmitirDiploma() {
  const btn = $('btn-dip-emitir');
  if (!btn) return;
  const jaTem = diplomasDoAluno.registros.some((r) => r.status === 'ISSUED');
  btn.disabled = !$('dip-check').checked || !diploma || jaTem;
  $('dip-hint').textContent = jaTem
    ? 'Já existe um diploma válido para este aluno. Para reemitir, revogue o atual.'
    : 'Assina e registra o diploma. O envio para a carteira do aluno é um passo à parte.';
}

// Cópia para a carteira: os dados vêm do próprio registro, então a cópia é
// idêntica ao diploma registrado (mesmo número, mesmas datas e assinantes).
async function enviarDiplomaParaCarteira(aluno, registroId) {
  try {
    const reg = await http(API.credential + '/credentials/' + encodeURIComponent(registroId));
    const claims = { ...(reg.credentialSubject || {}) };
    delete claims.id;
    const offer = await http(API.oid4vc + '/oid4vc/offer', {
      method: 'POST',
      body: {
        credential_configuration_id: diploma.schemaId,
        format: 'ldp_vc',
        claims,
        tags: ['dpi', 'dpi-mat-' + aluno.matricula, 'dpi-diploma', 'dpi-diploma-carteira'],
      },
    });
    registrar(aluno, `Diploma enviado para a carteira (QR gerado, ${claims.numeroRegistro})`);
    renderAuditoria(aluno);
    abrirQr(aluno, offer, 'Enviar diploma para a carteira do aluno', 'diploma');
  } catch (err) {
    toast('Falha ao gerar o QR: ' + err.message, 'err');
  }
}

async function revogarDiploma(aluno, registro) {
  const copias = diplomasDoAluno.copias.filter((c) => c.registro === registro.registro && c.status === 'ISSUED');
  const msg = `Revogar o diploma ${registro.registro}?` + (copias.length ? ` As ${copias.length} cópia(s) na carteira do aluno também serão revogadas.` : '')
    + ' Os verificadores passarão a recusá-lo. Esta ação não pode ser desfeita.';
  if (!confirm(t(msg))) return;
  const falhas = [];
  for (const id of [registro.id, ...copias.map((c) => c.id)]) {
    try { await http(API.credential + '/credentials/' + encodeURIComponent(id), { method: 'DELETE' }); }
    catch (err) { falhas.push(id); }
  }
  registrar(aluno, `Diploma revogado (${registro.registro}, ${copias.length} cópia(s))`);
  renderAuditoria(aluno);
  toast(falhas.length ? `Revogação incompleta: ${falhas.length} credencial(is) falharam. Tente de novo.` : 'Diploma revogado.', falhas.length ? 'err' : 'ok');
  carregarEmitidas(aluno);
}

// Botões de PDF de um diploma já emitido.
function botoesPdf(id) {
  // Os dois últimos são a versão internacional (inglês), quando o modelo está cadastrado.
  const en = diploma && diploma.templateIdEn
    ? `<button type="button" class="ghost small" data-pdf-ver-en="${esc(id)}" title="Versão internacional, em inglês">Ver PDF (EN)</button>
          <button type="button" class="small" data-pdf-baixar-en="${esc(id)}" title="Versão internacional, em inglês">Baixar PDF (EN)</button>`
    : '';
  return `<button type="button" class="ghost small" data-pdf-ver="${esc(id)}">Ver PDF</button>
          <button type="button" class="small" data-pdf-baixar="${esc(id)}">Baixar PDF</button>
          ${en}`;
}
function ligarBotoesPdf(root) {
  root.querySelectorAll('[data-pdf-ver]').forEach((b) => b.addEventListener('click', () => baixarPdfDiploma(b.dataset.pdfVer, false)));
  root.querySelectorAll('[data-pdf-baixar]').forEach((b) => b.addEventListener('click', () => baixarPdfDiploma(b.dataset.pdfBaixar, true)));
  root.querySelectorAll('[data-pdf-ver-en]').forEach((b) => b.addEventListener('click', () => baixarPdfDiploma(b.dataset.pdfVerEn, false, 'en')));
  root.querySelectorAll('[data-pdf-baixar-en]').forEach((b) => b.addEventListener('click', () => baixarPdfDiploma(b.dataset.pdfBaixarEn, true, 'en')));
}

function abrirPreviaDiploma(aluno) {
  if (!diploma) { toast('O modelo do diploma ainda não foi carregado.', 'err'); return; }
  // iframe com sandbox sem permissões: o modelo é exibido, nunca executado.
  // O zoom do modelo compensa a redução do gerador de PDF; na tela, reduz
  // para a folha deitada caber na largura do modal.
  $('dip-frame').srcdoc = preencherModelo(diploma.template, dadosPrevia(aluno))
    + '<style>body{zoom:.75 !important}</style>';
  $('dip-modal').classList.remove('hidden');
  $('dip-close').focus();
}
function fecharPreviaDiploma() {
  $('dip-modal').classList.add('hidden');
  $('dip-frame').srcdoc = '';
}

// PDF gerado pelo credential-service a partir da credencial guardada e do
// modelo cadastrado (Accept: application/pdf + header templateid).
// lang: 'pt' (original) ou 'en' (versão internacional). O mesmo diploma sai nas
// duas línguas; o que muda é o modelo escolhido pelo header templateid.
async function baixarPdfDiploma(id, download, lang = 'pt') {
  if (!diploma) { toast('O modelo do diploma ainda não foi carregado.', 'err'); return; }
  const templateId = lang === 'en' ? diploma.templateIdEn : diploma.templateId;
  if (!templateId) { toast('A versão internacional do diploma não está disponível.', 'err'); return; }
  // Para "Ver", a janela é aberta já no clique: aberta depois do await, o
  // navegador a trataria como pop-up e bloquearia.
  const win = download ? null : window.open('', '_blank');
  toast(lang === 'en' ? 'Gerando o PDF internacional (inglês)…' : 'Gerando o PDF do diploma…');
  try {
    const res = await fetch(API.credential + '/credentials/' + encodeURIComponent(id), {
      headers: { Accept: 'application/pdf', templateid: templateId },
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    // O tipo é fixado aqui: sem ele (versões do serviço que não mandam
    // Content-Type), o navegador mostraria os bytes do PDF como texto.
    const blob = new Blob([await res.arrayBuffer()], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    if (win) {
      win.location.href = url;
    } else {
      const a = document.createElement('a');
      a.href = url;
      a.download = 'diploma-' + (selecionado ? selecionado.matricula : 'dpi') + (lang === 'en' ? '-en' : '') + '.pdf';
      document.body.appendChild(a); a.click(); a.remove();
    }
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    toast('Diploma pronto.', 'ok');
  } catch (err) {
    if (win) win.close();
    toast('Não foi possível gerar o PDF: ' + err.message, 'err');
  }
}

// ---------------------------------------------------------------------------
// Credenciais emitidas (consulta e revogação)
// ---------------------------------------------------------------------------
async function carregarEmitidas(aluno) {
  const el = $('issued-list');
  const warn = $('issued-warning');
  if (!el) return;
  try {
    const lista = await http(API.credential + '/credentials?tags=' + encodeURIComponent('dpi-mat-' + aluno.matricula) + '&page=1&limit=50');
    const base = (lista || []).map((c) => ({
      id: c.id || c.credentialId,
      tipo: classificar(c),
      registro: c.credentialSubject && c.credentialSubject.numeroRegistro,
      emitidaEm: c.issuanceDate || null,
    })).filter((c) => c.id);
    const itens = await Promise.all(base.map(async (it) => {
      try {
        const v = await http(API.credential + '/credentials/' + encodeURIComponent(it.id) + '/verify');
        return { ...it, status: v.status || 'ISSUED' };
      } catch (_) {
        return { ...it, status: '?' };
      }
    }));
    // Ainda é a mesma tela? (o operador pode ter trocado de aluno)
    if (!selecionado || selecionado.matricula !== aluno.matricula) return;

    diplomasDoAluno = {
      registros: itens.filter((it) => it.tipo === 'dip-registro'),
      copias: itens.filter((it) => it.tipo === 'dip-carteira'),
    };
    renderDiplomasEmitidos(aluno);

    if (!itens.length) {
      el.innerHTML = '<span class="muted">Nenhuma credencial emitida ainda.</span>';
      warn.innerHTML = '';
      return;
    }
    const ROTULO = { academica: 'Credencial Acadêmica', 'dip-registro': 'Diploma · registro da universidade', 'dip-carteira': 'Diploma · cópia na carteira do aluno' };
    el.innerHTML = itens.map((it) => `
      <div class="issued-row">
        <div>
          <div style="font-weight:600;font-size:13px">${ROTULO[it.tipo]}</div>
          <div class="mono">${esc(it.id)}</div>
        </div>
        <div style="display:flex;gap:8px;align-items:center">
          ${it.tipo !== 'academica' ? botoesPdf(it.id) : ''}
          <span class="pill ${esc(it.status)}">${it.status === 'REVOKED' ? 'Revogada' : it.status === 'ISSUED' ? 'Válida' : esc(it.status)}</span>
          ${it.status === 'ISSUED' && it.tipo !== 'dip-registro' ? `<button type="button" class="danger small" data-revoke="${esc(it.id)}">Revogar</button>` : ''}
        </div>
      </div>`).join('');
    const validas = itens.filter((it) => it.status === 'ISSUED' && it.tipo === 'academica').length;
    warn.innerHTML = validas
      ? `<div class="warn">Este aluno já tem ${validas} credencial(is) válida(s). Se a situação ou o histórico mudaram, revogue a anterior depois de emitir a nova.</div>`
      : '';
    el.querySelectorAll('[data-revoke]').forEach((b) => b.addEventListener('click', () => revogar(aluno, b.dataset.revoke)));
    ligarBotoesPdf(el);
  } catch (err) {
    el.innerHTML = `<span class="muted">Não foi possível consultar: ${esc(err.message)}</span>`;
  }
}

// Seção Diploma: cada diploma registrado com PDF, envio à carteira, revogação
// e as cópias que o aluno já tem na carteira.
function renderDiplomasEmitidos(aluno) {
  const box = $('dip-emitidos');
  if (!box) return;
  const { registros, copias } = diplomasDoAluno;
  const pill = (s) => `<span class="pill ${esc(s)}">${s === 'REVOKED' ? 'Revogado' : s === 'ISSUED' ? 'Válido' : esc(s)}</span>`;
  const fmtEm = (iso) => (iso ? I18N.dateTime(iso, { dateStyle: 'short', timeStyle: 'short' }) : '—');
  const ordem = [...registros].sort((a, b) => Number(b.status === 'ISSUED') - Number(a.status === 'ISSUED'));
  const regs = new Set(registros.map((r) => r.registro));

  const blocos = ordem.map((r) => {
    const minhas = copias.filter((c) => c.registro === r.registro);
    const validas = minhas.filter((c) => c.status === 'ISSUED').length;
    const ativo = r.status === 'ISSUED';
    return `
    <div class="dip-card ${ativo ? '' : 'off'}">
      <div class="dip-top">
        <div>
          ${pill(r.status)} <strong style="margin-left:6px">Registro ${esc(r.registro)}</strong>
          <div class="muted" style="font-size:12px">Emitido em ${esc(fmtEm(r.emitidaEm))} · <span class="mono">${esc(r.id)}</span></div>
        </div>
      </div>
      <div class="dip-acts">
        ${botoesPdf(r.id)}
        ${ativo ? `<button type="button" class="small" data-dip-enviar="${esc(r.id)}">Enviar para a carteira (QR)</button>
                   <button type="button" class="danger small" data-dip-revogar="${esc(r.id)}">Revogar diploma</button>` : ''}
      </div>
      <div class="muted" style="font-size:12px;margin-top:6px">
        Na carteira do aluno: ${minhas.length ? `${minhas.length} cópia(s), ${validas} válida(s)` : 'ainda não enviado'}.
      </div>
    </div>`;
  });

  // Cópias de antes do registro (emitidas só pela carteira), sem diploma registrado correspondente.
  const orfas = copias.filter((c) => !regs.has(c.registro));
  if (orfas.length) {
    blocos.push(`
    <div class="dip-card off">
      <div class="muted" style="font-size:12px;margin-bottom:6px">Cópias na carteira emitidas antes do registro (sem diploma registrado correspondente):</div>
      ${orfas.map((c) => `
        <div class="issued-row">
          <div>${pill(c.status)} <span class="mono" style="margin-left:6px">${esc(c.id)}</span></div>
          <div style="display:flex;gap:8px">${botoesPdf(c.id)}</div>
        </div>`).join('')}
    </div>`);
  }

  box.innerHTML = blocos.join('') || '<span class="muted">Nenhum diploma emitido ainda.</span>';
  ligarBotoesPdf(box);
  box.querySelectorAll('[data-dip-enviar]').forEach((b) => b.addEventListener('click', () => enviarDiplomaParaCarteira(aluno, b.dataset.dipEnviar)));
  box.querySelectorAll('[data-dip-revogar]').forEach((b) => b.addEventListener('click', () => {
    const reg = registros.find((r) => r.id === b.dataset.dipRevogar);
    if (reg) revogarDiploma(aluno, reg);
  }));
  atualizarBotaoEmitirDiploma();
}

async function revogar(aluno, id) {
  if (!confirm(t('Revogar esta credencial? Ela passará a ser recusada pelos verificadores. Esta ação não pode ser desfeita.'))) return;
  try {
    await http(API.credential + '/credentials/' + encodeURIComponent(id), { method: 'DELETE' });
    registrar(aluno, 'Credencial revogada (' + id.slice(0, 20) + '…)');
    renderAuditoria(aluno);
    toast('Credencial revogada.', 'ok');
    carregarEmitidas(aluno);
  } catch (err) {
    toast('Falha ao revogar: ' + err.message, 'err');
  }
}

// ---------------------------------------------------------------------------
// Registro de atividades (local, por navegador)
// ---------------------------------------------------------------------------
const AUDIT_KEY = 'dpi-auditoria';
function registrar(aluno, acao) {
  const log = JSON.parse(localStorage.getItem(AUDIT_KEY) || '[]');
  log.unshift({ quando: new Date().toISOString(), operador: operador(), matricula: aluno.matricula, acao });
  localStorage.setItem(AUDIT_KEY, JSON.stringify(log.slice(0, 200)));
}
function renderAuditoria(aluno) {
  const el = $('audit-list');
  if (!el) return;
  const log = JSON.parse(localStorage.getItem(AUDIT_KEY) || '[]').filter((e) => e.matricula === aluno.matricula);
  el.innerHTML = log.length
    ? log.slice(0, 15).map((e) => `<li>${esc(I18N.dateTime(e.quando))} — <strong>${esc(e.operador)}</strong>: ${esc(e.acao)}</li>`).join('')
    : '<li>Nenhuma atividade registrada.</li>';
}

// ---------------------------------------------------------------------------
// Modal do QR
// ---------------------------------------------------------------------------
let qrTimer = null;

function desenharQr(canvas, text) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  const scale = 6, margin = 4;
  const dim = (n + margin * 2) * scale;
  canvas.width = dim; canvas.height = dim;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, dim, dim);
  ctx.fillStyle = '#000';
  for (let r = 0; r < n; r++)
    for (let c = 0; c < n; c++)
      if (qr.isDark(r, c)) ctx.fillRect((c + margin) * scale, (r + margin) * scale, scale, scale);
}

// Credenciais do aluno no backend: id -> 'diploma' | 'academica'.
async function credenciaisDoAluno(aluno) {
  const lista = await http(API.credential + '/credentials?tags=' + encodeURIComponent('dpi-mat-' + aluno.matricula) + '&page=1&limit=50');
  const out = {};
  for (const c of lista || []) {
    const id = c.id || c.credentialId;
    const t = Array.isArray(c.type) ? c.type : [c.type];
    if (id) out[id] = t.includes(DIPLOMA_SCHEMA_NAME) ? 'diploma' : 'academica';
  }
  return out;
}

// Enquanto o QR está aberto, confere se o aluno já aceitou: a credencial só
// passa a existir no credential-service quando a carteira a resgata.
let aguardoTimer = null;
let aguardoToken = 0;
async function aguardarRecebimento(aluno, tipo) {
  const token = ++aguardoToken;
  clearInterval(aguardoTimer);
  let antes;
  try { antes = await credenciaisDoAluno(aluno); } catch (_) { return; }
  if (token !== aguardoToken) return;
  aguardoTimer = setInterval(async () => {
    let agora;
    try { agora = await credenciaisDoAluno(aluno); } catch (_) { return; }
    if (token !== aguardoToken) return;
    const nova = Object.keys(agora).find((id) => !(id in antes) && agora[id] === tipo);
    if (!nova) return;
    clearInterval(aguardoTimer);
    clearInterval(qrTimer);
    const box = $('qr-received');
    box.innerHTML = `
      <div class="ok-box">
        <strong>✓ ${tipo === 'diploma' ? 'Diploma recebido' : 'Credencial recebida'} pelo aluno.</strong>
        <div class="mono">${esc(nova)}</div>
        ${tipo === 'diploma' ? `<div class="actions">${botoesPdf(nova)}</div>` : ''}
      </div>`;
    box.classList.remove('hidden');
    ligarBotoesPdf(box);
    $('qr-expiry').textContent = 'Oferta utilizada.';
    registrar(aluno, (tipo === 'diploma' ? 'Diploma' : 'Credencial') + ' aceito(a) na carteira');
    renderAuditoria(aluno);
    if (selecionado && selecionado.matricula === aluno.matricula) carregarEmitidas(aluno);
  }, 3000);
}

function abrirQr(aluno, offer, titulo = 'Credencial Acadêmica pronta para o aluno', tipo = 'academica') {
  $('qr-title').textContent = titulo;
  $('qr-received').classList.add('hidden');
  $('qr-received').innerHTML = '';
  aguardarRecebimento(aluno, tipo);
  $('qr-student').textContent = `${aluno.nomeCompleto} · matrícula ${aluno.matricula}`;
  desenharQr($('qr-canvas'), offer.qr_data);
  $('qr-wallet-link').href = 'wallet.html?offer=' + encodeURIComponent(offer.qr_data);
  $('qr-modal').classList.remove('hidden');

  const fim = Date.now() + OFFER_TTL_S * 1000;
  clearInterval(qrTimer);
  const tick = () => {
    const s = Math.max(0, Math.round((fim - Date.now()) / 1000));
    $('qr-expiry').textContent = s
      ? `Válido por ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
      : 'QR expirado — gere um novo.';
    if (!s) clearInterval(qrTimer);
  };
  tick();
  qrTimer = setInterval(tick, 1000);
}

function fecharQr() {
  $('qr-modal').classList.add('hidden');
  clearInterval(qrTimer);
  clearInterval(aguardoTimer);
  aguardoToken++;
  if (selecionado) carregarEmitidas(selecionado);
}

// ---------------------------------------------------------------------------
// Login simulado
// ---------------------------------------------------------------------------
const OP_KEY = 'dpi-operador';
function operador() { return sessionStorage.getItem(OP_KEY) || ''; }

async function entrarNoSistema() {
  $('login').classList.add('hidden');
  $('app').classList.remove('hidden');
  $('op-name').textContent = operador();

  try {
    await carregarAlunos();
    renderLista();
  } catch (err) {
    toast('Falha ao carregar a base de alunos: ' + err.message, 'err');
  }

  renderEmissor('', 'Preparando emissor…');
  try {
    const e = await prepararEmissor();
    renderEmissor('ok', `${e.nome} · ${e.issuerDid.slice(0, 22)}…`);
    $('issuer-txt').parentElement.title = `Emissor: ${e.nome}\nDID: ${e.issuerDid}\nSchema: ${e.schemaId}`;
    const chk = $('certify-check');
    if (chk) $('btn-emitir').disabled = !chk.checked;
  } catch (err) {
    renderEmissor('err', 'Emissor indisponível');
    toast('Não foi possível preparar o emissor: ' + err.message + '. Os serviços estão no ar?', 'err');
    return;
  }

  try {
    await prepararDiploma();
    atualizarBotaoEmitirDiploma();
    // Se o operador já abriu um aluno enquanto o modelo carregava, redesenha a
    // lista para os botões de PDF (inclusive o internacional) aparecerem.
    if (selecionado) carregarEmitidas(selecionado);
  } catch (err) {
    toast('Diploma indisponível: ' + err.message, 'err');
  }
}

$('login-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const nome = $('login-name').value.trim();
  if (!nome) return;
  sessionStorage.setItem(OP_KEY, nome);
  entrarNoSistema();
});
$('logout').addEventListener('click', () => {
  sessionStorage.removeItem(OP_KEY);
  location.reload();
});

$('search').addEventListener('input', renderLista);
$('student-list').addEventListener('click', (e) => {
  const li = e.target.closest('li[data-mat]');
  if (!li) return;
  selecionado = alunos.find((a) => a.matricula === li.dataset.mat);
  renderLista();
  renderDetalhe(selecionado);
});
$('student-list').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') e.target.closest('li[data-mat]')?.click();
});
$('qr-close').addEventListener('click', fecharQr);
$('qr-modal').addEventListener('click', (e) => { if (e.target === $('qr-modal')) fecharQr(); });
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (!$('qr-modal').classList.contains('hidden')) fecharQr();
  if (!$('dip-modal').classList.contains('hidden')) fecharPreviaDiploma();
});
$('dip-close').addEventListener('click', fecharPreviaDiploma);
$('dip-modal').addEventListener('click', (e) => { if (e.target === $('dip-modal')) fecharPreviaDiploma(); });

// Já logado nesta aba? Entra direto.
if (operador()) entrarNoSistema();
