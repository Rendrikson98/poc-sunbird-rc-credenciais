/* validar-diploma.js — Página pública de validação de diploma da Universidade DPI.
 *
 * Aberta pelo QR impresso no diploma (?id=<id da credencial>) ou pelo código
 * digitado. Consulta o credential-service e mostra se o diploma é autêntico e
 * continua válido. Diploma válido somente se:
 *   1. a credencial existe e é do tipo DiplomaDPI;
 *   2. o emissor é o DID da Universidade DPI (autor do schema DiplomaDPI);
 *   3. a assinatura confere (verificação do próprio credential-service);
 *   4. não foi revogada.
 * Se não der para consultar, a página não declara o diploma válido (falha fechada).
 *
 * Por que o id e não o número de registro: o registro é sequencial e permitiria
 * percorrer os diplomas de outras pessoas; o id é aleatório.
 */
'use strict';

const API = { schema: '/api/schema', credential: '/api/credential' };
const DIPLOMA_TYPE = 'DiplomaDPI';
const UNIVERSIDADE = 'Universidade DPI';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function http(url) {
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  const text = await res.text();
  let data = text;
  try { data = text ? JSON.parse(text) : null; } catch (_) { /* texto cru */ }
  if (!res.ok) {
    const err = new Error(data && data.message ? String(data.message) : 'HTTP ' + res.status);
    err.status = res.status;
    throw err;
  }
  return data;
}

function fmtDate(iso) {
  return I18N.date(iso) || '—';
}
// LGPD: mostra só os dígitos do meio, como é comum em consultas públicas.
function mascararCpf(cpf) {
  const c = String(cpf || '').replace(/\D/g, '');
  return c.length === 11 ? `***.${c.slice(3, 6)}.${c.slice(6, 9)}-**` : '—';
}

// Aceita o id completo (did:rcw:…), só o UUID, ou o link inteiro colado.
function normalizarCodigo(raw) {
  let s = String(raw || '').trim();
  if (!s) return '';
  try {
    if (/^https?:\/\//i.test(s)) s = new URL(s).searchParams.get('id') || '';
  } catch (_) { /* não era URL */ }
  try { s = decodeURIComponent(s); } catch (_) { /* mantém como digitado */ }
  s = s.trim();
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)) s = 'did:rcw:' + s;
  return s;
}

let trustedDid = null;
async function carregarEmissor() {
  const configs = await http(API.schema + '/credential-schema/oid4vci-configs');
  const cfg = (configs || []).find((c) => c.name === DIPLOMA_TYPE);
  if (!cfg) throw new Error('A universidade ainda não publicou o modelo de diploma.');
  return cfg.author;
}

// Regra de validação (função pura).
// cred: credencial ldp_vc ou null (não encontrada)
// verify: resposta de /credentials/:id/verify ou null (consulta falhou)
function avaliarDiploma(cred, { trustedDid, verify }) {
  const checks = [];
  if (!cred) {
    return { estado: 'nao-encontrado', titulo: 'Diploma não encontrado',
      sub: 'Nenhum diploma da Universidade DPI tem este código. Confira se foi digitado corretamente.', checks };
  }
  const tipos = Array.isArray(cred.type) ? cred.type : [cred.type];
  const issuer = (cred.issuer && cred.issuer.id) || cred.issuer;
  const ehDiploma = tipos.includes(DIPLOMA_TYPE);
  const emissorOk = !!trustedDid && issuer === trustedDid;
  const c0 = (verify && verify.checks && verify.checks[0]) || {};
  const assinaturaOk = verify ? c0.proof === 'OK' : null;
  const revogado = verify ? (verify.status === 'REVOKED' || c0.revoked === 'NOK') : null;

  checks.push({ ok: ehDiploma, t: 'Documento do tipo diploma', d: ehDiploma ? 'Credencial DiplomaDPI.' : 'Este código não corresponde a um diploma.' });
  checks.push({ ok: emissorOk, t: 'Emitido pela Universidade DPI', d: emissorOk ? 'O emissor é a identidade digital da universidade.' : 'O emissor não é a Universidade DPI.' });
  checks.push({ ok: assinaturaOk, t: 'Assinatura digital íntegra', d: assinaturaOk === null ? 'Não foi possível conferir agora.' : assinaturaOk ? 'Os dados não foram alterados desde a emissão.' : 'A assinatura não confere.' });
  checks.push({ ok: revogado === null ? null : !revogado, t: 'Não revogado', d: revogado === null ? 'Não foi possível consultar agora.' : revogado ? 'A universidade revogou este diploma.' : 'O diploma continua válido.' });

  if (!ehDiploma || !emissorOk) {
    return { estado: 'invalido', titulo: 'Documento não reconhecido', sub: 'Este código não corresponde a um diploma emitido pela Universidade DPI.', checks };
  }
  if (assinaturaOk === false) {
    return { estado: 'invalido', titulo: 'Diploma inválido', sub: 'A assinatura digital não confere. Não aceite este documento.', checks };
  }
  if (revogado === true) {
    return { estado: 'revogado', titulo: 'Diploma revogado', sub: 'A Universidade DPI revogou este diploma. Ele não tem mais validade.', checks };
  }
  if (assinaturaOk === null || revogado === null) {
    return { estado: 'indisponivel', titulo: 'Não foi possível validar agora', sub: 'O serviço da universidade não respondeu. Tente novamente em instantes.', checks };
  }
  return { estado: 'valido', titulo: 'Diploma válido', sub: 'Emitido pela Universidade DPI, com assinatura íntegra e não revogado.', checks };
}

const ESTILO = { valido: ['ok', '✓'], revogado: ['no', '✕'], invalido: ['no', '✕'], 'nao-encontrado': ['warn', '?'], indisponivel: ['warn', '!'] };

function mostrar(r, cred) {
  const [cls, ic] = ESTILO[r.estado] || ['warn', '!'];
  $('verdict').className = 'verdict ' + cls;
  $('v-ic').textContent = ic;
  $('v-title').textContent = r.titulo;
  $('v-sub').textContent = r.sub;

  // Os dados só aparecem quando o documento é um diploma da DPI (válido ou não):
  // não exibe conteúdo de credenciais de outros tipos ou emissores.
  const mostrarDados = cred && ['valido', 'revogado', 'indisponivel'].includes(r.estado);
  $('dados').classList.toggle('hidden', !mostrarDados);
  if (mostrarDados) {
    const s = cred.credentialSubject || {};
    $('d-nome').textContent = s.nomeCompleto || '—';
    $('d-titulo').textContent = s.titulo || '';
    const campos = [
      ['Instituição', s.instituicao || UNIVERSIDADE],
      ['Curso', `${s.curso || '—'}${s.grau ? ' (' + s.grau + ')' : ''}`],
      ['CPF', mascararCpf(s.cpf)],
      ['Conclusão do curso', fmtDate(s.dataConclusao)],
      ['Colação de grau', fmtDate(s.dataColacao)],
      ['Registro', s.numeroRegistro || '—'],
      ['Emitido em', fmtDate(cred.issuanceDate)],
    ];
    $('d-campos').innerHTML = campos.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('');
  }
  $('conferencias').classList.toggle('hidden', !r.checks.length);
  $('d-checks').innerHTML = r.checks.map((c) => {
    const mk = c.ok === true ? ['ok', '✓'] : c.ok === false ? ['no', '✕'] : ['na', '–'];
    return `<li><span class="mk ${mk[0]}">${mk[1]}</span><span><strong>${esc(c.t)}</strong><br /><span class="muted">${esc(c.d)}</span></span></li>`;
  }).join('');
  $('d-quando').textContent = 'Consulta feita em ' + I18N.dateTime(new Date()) + '.';
}

async function validar(codigo) {
  const id = normalizarCodigo(codigo);
  if (!id) return;
  $('codigo').value = id;
  $('verdict').className = 'verdict wait';
  $('v-ic').textContent = '…';
  $('v-title').textContent = 'Consultando a universidade…';
  $('v-sub').textContent = '';
  $('dados').classList.add('hidden');
  $('conferencias').classList.add('hidden');

  let cred = null;
  try {
    if (!trustedDid) trustedDid = await carregarEmissor();
    cred = await http(API.credential + '/credentials/' + encodeURIComponent(id));
  } catch (err) {
    if (err.status === 404 || err.status === 400) {
      mostrar(avaliarDiploma(null, { trustedDid, verify: null }), null);
    } else {
      mostrar({ estado: 'indisponivel', titulo: 'Não foi possível validar agora', sub: 'O serviço da universidade não respondeu. Tente novamente em instantes.', checks: [] }, null);
    }
    return;
  }
  let verify = null;
  try { verify = await http(API.credential + '/credentials/' + encodeURIComponent(id) + '/verify'); } catch (_) { verify = null; }
  mostrar(avaliarDiploma(cred, { trustedDid, verify }), cred);
}

$('form').addEventListener('submit', (e) => {
  e.preventDefault();
  const id = normalizarCodigo($('codigo').value);
  if (!id) return;
  history.replaceState(null, '', '?id=' + encodeURIComponent(id));
  validar(id);
});

const inicial = new URLSearchParams(location.search).get('id');
if (inicial) validar(inicial);
