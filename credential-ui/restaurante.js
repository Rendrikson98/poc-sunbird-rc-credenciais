/* restaurante.js — Totem de acesso do Restaurante Universitário (verificador).
 *
 * Papel: VERIFICADOR. Pede ao aluno, via OID4VP, apenas o necessário para
 * comprovar o vínculo e decide se libera a entrada.
 *
 * O pedido (DCQL) solicita da Credencial Acadêmica da Universidade DPI:
 *   - situacaoMatricula e validoAte (revelações escolhidas pelo aluno)
 *   - iss e jti (parte assinada da credencial, sempre presente): o emissor,
 *     para conferir a origem, e o id, para consultar a revogação.
 * Nome, CPF, curso e histórico não são pedidos e não saem da carteira.
 *
 * Acesso liberado somente se TODAS as condições valerem:
 *   1. apresentação autêntica (assinatura da universidade, posse da chave pelo
 *      aluno, nonce do pedido) — conferida pelo oid4vc-service
 *   2. emissor = DID confiável da Universidade DPI
 *   3. credencial não revogada (consulta só o status, pelo id)
 *   4. validoAte não passou
 *   5. situacaoMatricula = ATIVA
 * Se não for possível confirmar a revogação, o acesso é negado (falha fechada).
 */
'use strict';

const API = { schema: '/api/schema', identity: '/api/identity', credential: '/api/credential', oid4vc: '/api/oid4vc' };
const SCHEMA_NAME = 'CredencialAcademicaDPI';
const UNIVERSIDADE = 'Universidade DPI';
const RENEW_AFTER_S = 270;   // o pedido vale 300s no oid4vc-service; renova antes
const RESULT_SHOW_MS = 6000; // tempo da tela de resultado antes do próximo
const POLL_MS = 1500;

const SITUACAO = { ATIVA: 'ativa', TRANCADA: 'trancada', CONCLUIDA: 'concluída', CANCELADA: 'cancelada' };

const $ = (id) => document.getElementById(id);

async function http(url, { method = 'GET', body } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(url, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let data = text;
  try { data = text ? JSON.parse(text) : null; } catch (_) { /* texto cru */ }
  if (!res.ok) {
    const err = new Error(data && (data.message || data.error) ? String(data.message || data.error) : `HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

function hojeISO(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function fmtDate(iso) {
  if (typeof iso !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return '—';
  return I18N.date(iso) || '—';
}

// ---------------------------------------------------------------------------
// Confiança: qual credencial pedir e de qual emissor aceitar
// ---------------------------------------------------------------------------
let confianca = null; // { trustedDid, vct, nome }

async function carregarConfianca() {
  const configs = await http(API.schema + '/credential-schema/oid4vci-configs');
  const cfg = (configs || []).find((c) => c.name === SCHEMA_NAME && (c.formats || []).includes('vc+sd-jwt'));
  if (!cfg) throw new Error('A Universidade DPI ainda não configurou a Credencial Acadêmica. Abra a Secretaria Acadêmica uma vez.');
  // O vct é o tipo publicado nos metadados do emissor OID4VCI.
  const meta = await http(API.oid4vc + '/.well-known/openid-credential-issuer');
  const vct = meta.credential_configurations_supported?.[cfg.schemaId]?.vct;
  if (!vct) throw new Error('Tipo da Credencial Acadêmica não encontrado nos metadados do emissor.');
  let nome = UNIVERSIDADE;
  try {
    const doc = await http(API.identity + '/did/resolve/' + encodeURIComponent(cfg.author));
    nome = (doc.alsoKnownAs && doc.alsoKnownAs[0]) || nome;
  } catch (_) { /* mantém o nome padrão */ }
  return { trustedDid: cfg.author, vct, nome };
}

function montarDcql(vct) {
  return {
    credentials: [{
      id: 'vinculo',
      format: 'vc+sd-jwt',
      meta: { vct_values: [vct] },
      claims: [
        { path: ['iss'] },
        { path: ['jti'] },
        { path: ['situacaoMatricula'] },
        { path: ['validoAte'] },
      ],
    }],
  };
}

// ---------------------------------------------------------------------------
// Regra de acesso (função pura: fácil de testar)
// statusCredencial: 'ISSUED' | 'REVOKED' | null (não foi possível consultar)
// ---------------------------------------------------------------------------
function avaliarAcesso(claims, { trustedDid, statusCredencial, hoje = hojeISO() }) {
  if (!claims) return { liberado: false, motivo: 'A credencial apresentada não trouxe os dados pedidos.' };
  if (claims.iss !== trustedDid) {
    return { liberado: false, motivo: 'Credencial não emitida pela Universidade DPI.' };
  }
  if (statusCredencial === null || statusCredencial === undefined) {
    return { liberado: false, motivo: 'Não foi possível confirmar a situação da credencial. Tente novamente.' };
  }
  if (statusCredencial === 'REVOKED') {
    return { liberado: false, motivo: 'Credencial revogada pela universidade. Procure a Secretaria Acadêmica.' };
  }
  if (typeof claims.validoAte !== 'string' || claims.validoAte < hoje) {
    return { liberado: false, motivo: `Credencial vencida em ${fmtDate(claims.validoAte)}. Peça uma nova na Secretaria.` };
  }
  if (claims.situacaoMatricula !== 'ATIVA') {
    const s = SITUACAO[claims.situacaoMatricula] || claims.situacaoMatricula || 'desconhecida';
    return { liberado: false, motivo: `Matrícula ${s}. O acesso é exclusivo para matrícula ativa.` };
  }
  return { liberado: true, motivo: 'Matrícula ativa confirmada.' };
}

async function consultarStatus(jti) {
  if (!jti) return null;
  try {
    const v = await http(API.credential + '/credentials/' + encodeURIComponent(jti) + '/verify');
    if (v.status) return v.status;
    return v.checks && v.checks[0] && v.checks[0].revoked === 'NOK' ? 'REVOKED' : 'ISSUED';
  } catch (_) {
    return null; // falha fechada
  }
}

// Erros de verificação do oid4vc-service em linguagem de balcão.
function motivoFalha(error) {
  const e = String(error || '');
  if (/no credential matched|DCQL|claim .* missing/i.test(e)) return 'A credencial apresentada não é a Credencial Acadêmica ou não tem os dados pedidos.';
  if (/nonce|audience|replay/i.test(e)) return 'Apresentação feita para outro pedido. Escaneie o QR novamente.';
  if (/signature|invalid|binding|KB-JWT/i.test(e)) return 'A credencial não passou na verificação de autenticidade.';
  return 'A credencial não passou na verificação.';
}

// ---------------------------------------------------------------------------
// Fluxo do totem
// ---------------------------------------------------------------------------
let txId = null;
let pollTimer = null;
let renewTimer = null;
let renewAt = 0;
let busy = false;

function desenharQr(text) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  const scale = 8, margin = 4;
  const canvas = $('qr');
  const dim = (n + margin * 2) * scale;
  canvas.width = dim; canvas.height = dim;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, dim, dim);
  ctx.fillStyle = '#000';
  for (let r = 0; r < n; r++)
    for (let c = 0; c < n; c++)
      if (qr.isDark(r, c)) ctx.fillRect((c + margin) * scale, (r + margin) * scale, scale, scale);
}

// ---------------------------------------------------------------------------
// Copiar o código do pedido (alternativa ao QR para quem não tem câmera)
// O código é o mesmo conteúdo do QR (openid4vp://...); a carteira o aceita em
// "Colar código". Ele muda a cada renovação do pedido.
// ---------------------------------------------------------------------------
let codigoAtual = null;
let copyTimer = null;

function definirCodigo(code) {
  codigoAtual = code;
  const btn = $('copy-code');
  btn.disabled = !code;
  btn.classList.remove('done');
  btn.textContent = 'Copiar código';
}

async function copiarTexto(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (_) {
    // Fallback: a API de área de transferência pode não estar disponível
    // (permissão negada ou contexto não seguro).
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (_) { ok = false; }
    document.body.removeChild(ta);
    return ok;
  }
}

async function copiarCodigo() {
  if (!codigoAtual) return;
  const btn = $('copy-code');
  const ok = await copiarTexto(codigoAtual);
  btn.classList.toggle('done', ok);
  btn.textContent = ok ? 'Código copiado ✓' : 'Não foi possível copiar';
  clearTimeout(copyTimer);
  copyTimer = setTimeout(() => {
    btn.classList.remove('done');
    btn.textContent = 'Copiar código';
  }, 2500);
}

function pararTudo() {
  clearInterval(pollTimer); pollTimer = null;
  clearInterval(renewTimer); renewTimer = null;
}

async function novoPedido() {
  pararTudo();
  busy = false;
  try {
    const resp = await http(API.oid4vc + '/vp/request', { method: 'POST', body: { dcql_query: montarDcql(confianca.vct), signed: false } });
    txId = resp.transaction_id;
    desenharQr(resp.qr_data);
    definirCodigo(resp.qr_data);
    renewAt = Date.now() + RENEW_AFTER_S * 1000;
    tickRenew();
    renewTimer = setInterval(tickRenew, 1000);
    pollTimer = setInterval(consultar, POLL_MS);
  } catch (err) {
    definirCodigo(null);
    $('renew').textContent = 'Serviço de verificação indisponível. Nova tentativa em 10s…';
    setTimeout(novoPedido, 10000);
  }
}

function tickRenew() {
  const s = Math.max(0, Math.round((renewAt - Date.now()) / 1000));
  $('renew').textContent = `Novo código em ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  if (s === 0 && !busy) novoPedido();
}

async function consultar() {
  if (!txId || busy) return;
  let st;
  try {
    st = await http(API.oid4vc + '/vp/status/' + txId);
  } catch (err) {
    if (err.status === 404) novoPedido(); // pedido expirou
    return;
  }
  if (st.status === 'pending') return;
  busy = true;
  pararTudo();

  if (st.status === 'failed') {
    mostrarResultado({ liberado: false, motivo: motivoFalha(st.error) }, null);
    return;
  }
  // verified: aplica a regra de acesso do restaurante
  mostrarConferindo();
  const claims = st.claims && st.claims.vinculo;
  const statusCredencial = await consultarStatus(claims && claims.jti);
  const decisao = avaliarAcesso(claims, { trustedDid: confianca.trustedDid, statusCredencial });
  mostrarResultado(decisao, claims);
}

function mostrarConferindo() {
  const r = $('result');
  r.className = 'result check';
  $('r-icon').innerHTML = '<div class="spinner" aria-hidden="true"></div>';
  $('r-title').textContent = 'Conferindo…';
  $('r-reason').textContent = 'Verificando a situação da credencial com a universidade.';
  $('r-facts').innerHTML = '';
  $('r-next').classList.add('hidden');
}

let resultTimer = null;
function mostrarResultado(decisao, claims) {
  const r = $('result');
  r.className = 'result ' + (decisao.liberado ? 'ok' : 'no');
  $('r-icon').textContent = decisao.liberado ? '✓' : '✕';
  $('r-title').textContent = decisao.liberado ? 'ACESSO LIBERADO' : 'ACESSO NEGADO';
  $('r-reason').textContent = decisao.liberado ? 'Bom apetite!' : decisao.motivo;
  const facts = [];
  if (claims && claims.situacaoMatricula) facts.push(['Matrícula', SITUACAO[claims.situacaoMatricula] || claims.situacaoMatricula]);
  if (claims && claims.validoAte) facts.push(['Válida até', fmtDate(claims.validoAte)]);
  $('r-facts').innerHTML = facts.map(([k, v]) => `<div class="fact">${k}<b>${v}</b></div>`).join('');
  $('r-next').classList.remove('hidden');
  registrar(decisao);

  clearTimeout(resultTimer);
  resultTimer = setTimeout(proximo, RESULT_SHOW_MS);
}

function proximo() {
  clearTimeout(resultTimer);
  $('result').className = 'result hidden';
  novoPedido();
}

// ---------------------------------------------------------------------------
// Contadores e registro do dia (sem dados pessoais nem id da credencial)
// ---------------------------------------------------------------------------
function chaveDia() { return 'ru-acessos-' + hojeISO(); }
function lerRegistro() {
  try { return JSON.parse(localStorage.getItem(chaveDia()) || '[]'); } catch (_) { return []; }
}
function registrar(decisao) {
  const log = lerRegistro();
  log.unshift({ quando: new Date().toISOString(), liberado: decisao.liberado, motivo: decisao.motivo });
  localStorage.setItem(chaveDia(), JSON.stringify(log.slice(0, 500)));
  renderRegistro();
}
function renderRegistro() {
  const log = lerRegistro();
  $('count-ok').textContent = log.filter((e) => e.liberado).length;
  $('count-no').textContent = log.filter((e) => !e.liberado).length;
  $('log').innerHTML = log.slice(0, 10).map((e) =>
    `<li>${I18N.time(e.quando)} — ${e.liberado ? 'liberado' : 'negado: ' + e.motivo.replace(/[<>&]/g, '')}</li>`
  ).join('') || '<li>Nenhum acesso hoje.</li>';
}

function tickClock() {
  $('clock').textContent = I18N.time(new Date(), { hour: '2-digit', minute: '2-digit' });
}

// ---------------------------------------------------------------------------
// Início
// ---------------------------------------------------------------------------
async function iniciar() {
  tickClock();
  setInterval(tickClock, 15000);
  renderRegistro();
  $('r-next').addEventListener('click', proximo);
  $('copy-code').addEventListener('click', copiarCodigo);
  try {
    confianca = await carregarConfianca();
    $('trust-name').textContent = confianca.nome;
    $('trust-did').textContent = '(' + confianca.trustedDid + ')';
    novoPedido();
  } catch (err) {
    $('wait').classList.add('hidden');
    const f = $('fatal');
    f.textContent = 'Não foi possível iniciar o totem: ' + err.message;
    f.classList.remove('hidden');
  }
}

iniciar();
