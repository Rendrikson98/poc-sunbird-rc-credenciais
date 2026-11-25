/* Validação pública do Certificado de Conclusão (aberta pelo QR do PDF: ?id=<id da credencial>).
 * Só declara "válido" se: (1) é do tipo CertificadoConclusao; (2) o emissor é o autor do schema
 * (Sistema de Gestão Escolar); (3) a assinatura confere; (4) não foi revogado.
 * Se não der para consultar, não declara válido (falha fechada). */
'use strict';

const API = { schema: '/api/schema', credential: '/api/credential' };
const TIPO = 'CertificadoConclusao';
const EMISSOR = 'Sistema de Gestão Escolar';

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

function fmtData(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '—';
}
function mascararCpf(cpf) {
  const c = String(cpf || '').replace(/\D/g, '');
  return c.length === 11 ? `***.${c.slice(3, 6)}.${c.slice(6, 9)}-**` : '—';
}
function normalizarCodigo(raw) {
  let s = String(raw || '').trim();
  if (!s) return '';
  try { if (/^https?:\/\//i.test(s)) s = new URL(s).searchParams.get('id') || ''; } catch (_) { /* não era URL */ }
  try { s = decodeURIComponent(s); } catch (_) { /* mantém */ }
  s = s.trim();
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)) s = 'did:rcw:' + s;
  return s;
}

let emissorConfiavel = null;
async function carregarEmissor() {
  const configs = await http(API.schema + '/credential-schema/oid4vci-configs');
  const cfg = (configs || []).find((c) => c.name === TIPO);
  if (!cfg) throw new Error('O modelo de certificado ainda não foi publicado.');
  return cfg.author;
}

function avaliar(cred, verify) {
  const checks = [];
  if (!cred) {
    return { estado: 'nao-encontrado', titulo: 'Certificado não encontrado', sub: 'Nenhum certificado tem este código. Confira se foi digitado corretamente.', checks };
  }
  const tipos = Array.isArray(cred.type) ? cred.type : [cred.type];
  const issuer = (cred.issuer && cred.issuer.id) || cred.issuer;
  const tipoOk = tipos.includes(TIPO);
  const emissorOk = !!emissorConfiavel && issuer === emissorConfiavel;
  const c0 = (verify && verify.checks && verify.checks[0]) || {};
  const assinaturaOk = verify ? c0.proof === 'OK' : null;
  const revogado = verify ? (verify.status === 'REVOKED' || c0.revoked === 'NOK') : null;

  checks.push({ ok: tipoOk, t: 'Documento do tipo certificado de conclusão', d: tipoOk ? 'Credencial CertificadoConclusao.' : 'Este código não corresponde a um certificado de conclusão.' });
  checks.push({ ok: emissorOk, t: 'Emitido pelo ' + EMISSOR, d: emissorOk ? 'O emissor é a identidade digital do sistema.' : 'O emissor não é o ' + EMISSOR + '.' });
  checks.push({ ok: assinaturaOk, t: 'Assinatura digital íntegra', d: assinaturaOk === null ? 'Não foi possível conferir agora.' : assinaturaOk ? 'Os dados não foram alterados desde a emissão.' : 'A assinatura não confere.' });
  checks.push({ ok: revogado === null ? null : !revogado, t: 'Não revogado', d: revogado === null ? 'Não foi possível consultar agora.' : revogado ? 'O emissor revogou este certificado.' : 'O certificado continua válido.' });

  if (!tipoOk || !emissorOk) return { estado: 'invalido', titulo: 'Documento não reconhecido', sub: 'Este código não corresponde a um certificado emitido pelo ' + EMISSOR + '.', checks };
  if (assinaturaOk === false) return { estado: 'invalido', titulo: 'Certificado inválido', sub: 'A assinatura digital não confere. Não aceite este documento.', checks };
  if (revogado === true) return { estado: 'revogado', titulo: 'Certificado revogado', sub: 'O emissor revogou este certificado. Ele não tem mais validade.', checks };
  if (assinaturaOk === null || revogado === null) return { estado: 'indisponivel', titulo: 'Não foi possível validar agora', sub: 'O serviço do emissor não respondeu. Tente novamente em instantes.', checks };
  return { estado: 'valido', titulo: 'Certificado válido', sub: 'Emitido pelo ' + EMISSOR + ', com assinatura íntegra e não revogado.', checks };
}

const ESTILO = { valido: ['ok', '✓'], revogado: ['no', '✕'], invalido: ['no', '✕'], 'nao-encontrado': ['warn', '?'], indisponivel: ['warn', '!'] };

function mostrar(r, cred) {
  const [cls, ic] = ESTILO[r.estado] || ['warn', '!'];
  $('veredito').className = 'veredito ' + cls;
  $('v-ic').textContent = ic;
  $('v-titulo').textContent = r.titulo;
  $('v-sub').textContent = r.sub;

  const mostrarDados = cred && ['valido', 'revogado', 'indisponivel'].includes(r.estado);
  $('dados').classList.toggle('oculto', !mostrarDados);
  if (mostrarDados) {
    const s = cred.credentialSubject || {};
    $('d-nome').textContent = s.nomeCompleto || '—';
    const campos = [
      ['Instituição', s.escola || '—'],
      ['Município / UF', [s.municipio, s.estado].filter(Boolean).join(' / ') || '—'],
      ['Etapa e série', [s.etapa, s.serie].filter(Boolean).join(' · ') || '—'],
      ['Ano letivo concluído', s.anoLetivoConcluido ?? '—'],
      ['Data de conclusão', fmtData(s.dataConclusao)],
      ['CPF', mascararCpf(s.cpf)],
      ['Registro', s.numeroRegistro || '—'],
      ['Emitido em', fmtData(cred.issuanceDate)],
    ];
    $('d-campos').innerHTML = campos.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('');
  }
  $('conferencias').classList.toggle('oculto', !r.checks.length);
  $('d-checks').innerHTML = r.checks.map((c) => {
    const mk = c.ok === true ? ['ok', '✓'] : c.ok === false ? ['no', '✕'] : ['na', '–'];
    return `<li><span class="mk ${mk[0]}">${mk[1]}</span><span><strong>${esc(c.t)}</strong><br /><span class="muda">${esc(c.d)}</span></span></li>`;
  }).join('');
  $('d-quando').textContent = 'Consulta feita em ' + new Date().toLocaleString('pt-BR') + '.';
}

async function validar(codigo) {
  const id = normalizarCodigo(codigo);
  if (!id) return;
  $('codigo').value = id;
  $('veredito').className = 'veredito wait';
  $('v-ic').textContent = '…';
  $('v-titulo').textContent = 'Consultando o emissor…';
  $('v-sub').textContent = '';
  $('dados').classList.add('oculto');
  $('conferencias').classList.add('oculto');

  let cred = null;
  try {
    if (!emissorConfiavel) emissorConfiavel = await carregarEmissor();
    cred = await http(API.credential + '/credentials/' + encodeURIComponent(id));
  } catch (err) {
    if (err.status === 404 || err.status === 400) mostrar(avaliar(null, null), null);
    else mostrar({ estado: 'indisponivel', titulo: 'Não foi possível validar agora', sub: 'O serviço do emissor não respondeu. Tente novamente em instantes.', checks: [] }, null);
    return;
  }
  let verify = null;
  try { verify = await http(API.credential + '/credentials/' + encodeURIComponent(id) + '/verify'); } catch (_) { verify = null; }
  mostrar(avaliar(cred, verify), cred);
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
