/* verifier.js — portal do verificador (relying party), cliente OID4VP.
 *
 * Fluxo:
 *   1. monta um DCQL pedindo a credencial e os campos desejados
 *   2. POST /vp/request  -> recebe transaction_id + qr_data
 *   3. renderiza o QR (openid4vp://...) para a carteira escanear
 *   4. faz polling de GET /vp/status/:id até 'verified' ou 'failed'
 *   5. exibe o veredito, os checks de segurança e os claims apresentados
 *
 * Base: usa o proxy do serve.mjs (/api/oid4vc) por padrão para evitar CORS;
 * ?direct=1 força a porta 3400.
 */
'use strict';

const params = new URLSearchParams(location.search);
const DIRECT = params.get('direct') === '1';
const VP_BASE = DIRECT ? 'http://localhost:3400' : '/api/oid4vc';
// Base do credential-service, usada para a checagem extra de revogação por id.
// (O OID4VP por valor não detecta revogação nesta versão — a status list está
// quebrada —, então o verificador consulta o status real da credencial.)
const CREDENTIAL_BASE = DIRECT ? 'http://localhost:3000' : '/api/credential';

const $ = (id) => document.getElementById(id);

async function httpJson(url, { method = 'GET', body } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(url, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let data = text;
  try { data = text ? JSON.parse(text) : null; } catch (_) { /* raw */ }
  if (!res.ok) {
    const msg = (data && (data.message || data.error)) ? JSON.stringify(data) : `HTTP ${res.status}`;
    throw new Error(msg);
  }
  return data;
}

// Renderiza o QR do pedido de apresentação.
function drawQR(text) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const count = qr.getModuleCount();
  const scale = 5, margin = 4;
  const canvas = $('v-qr');
  const dim = (count + margin * 2) * scale;
  canvas.width = dim; canvas.height = dim;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, dim, dim);
  ctx.fillStyle = '#000';
  for (let r = 0; r < count; r++)
    for (let c = 0; c < count; c++)
      if (qr.isDark(r, c)) ctx.fillRect((c + margin) * scale, (r + margin) * scale, scale, scale);
}

// Chips de seleção de claims.
document.querySelectorAll('#v-claims .chip').forEach((chip) => {
  const cb = chip.querySelector('input');
  const sync = () => chip.classList.toggle('on', cb.checked);
  chip.addEventListener('click', (e) => { if (e.target !== cb) { cb.checked = !cb.checked; } sync(); });
  cb.addEventListener('change', sync);
});

function selectedClaims() {
  return Array.from(document.querySelectorAll('#v-claims input:checked')).map((i) => i.value);
}

// Monta o DCQL. Formato ldp_vc (o que a carteira apresenta).
function buildDcql(type, claims) {
  return {
    credentials: [
      {
        id: 'cred',
        format: 'ldp_vc',
        meta: { type_values: [['VerifiableCredential', type]] },
        claims: claims.map((c) => ({ path: ['credentialSubject', c] })),
      },
    ],
  };
}

let pollTimer = null;
let currentTx = null;

async function startRequest() {
  const type = $('v-type').value.trim() || 'CredencialAluno';
  const claims = selectedClaims();
  $('v-start').disabled = true;
  try {
    const dcql = buildDcql(type, claims);
    const resp = await httpJson(VP_BASE + '/vp/request', { method: 'POST', body: { dcql_query: dcql, signed: false } });
    currentTx = resp.transaction_id;
    $('v-txid').textContent = currentTx;
    $('v-qrdata').value = resp.qr_data;
    drawQR(resp.qr_data);
    $('setup-card').classList.add('hidden');
    $('flow-card').classList.remove('hidden');
    $('result-card').classList.add('hidden');
    setState('waiting', '⏳ Aguardando o titular…');
    startPolling();
  } catch (err) {
    alert('Falha ao criar pedido: ' + err.message + '\n\nO oid4vc-service está no ar? (porta 3400 / profile oid4vc)');
  } finally {
    $('v-start').disabled = false;
  }
}

function setState(kind, text) {
  const el = $('v-state');
  el.className = 'state ' + kind;
  el.textContent = text;
}

// Tempo máximo de espera do verificador antes de desistir. Cobre tanto a
// expiração quanto o caso de o titular cancelar o consentimento (que, por
// protocolo, não notifica o verificador — a carteira apenas não responde).
// Nota: o VP_TXN_TTL do oid4vc-service é 300s; aqui usamos 30s só para a POC
// não ter de esperar muito ao demonstrar o caso de "sem resposta".
const WAIT_TIMEOUT_MS = 60 * 1000;
let waitDeadline = 0;

function startPolling() {
  stopPolling();
  waitDeadline = Date.now() + WAIT_TIMEOUT_MS;
  pollTimer = setInterval(async () => {
    if (!currentTx) return;

    // Timeout: o titular não apresentou a tempo (ou cancelou).
    if (Date.now() > waitDeadline) {
      stopPolling();
      setState('fail', '⏱️ Tempo esgotado — nenhuma apresentação recebida.');
      return;
    }

    try {
      const st = await httpJson(VP_BASE + '/vp/status/' + currentTx);
      if (st.status === 'verified') {
        stopPolling();
        // Checagem extra de revogação: o OID4VP por valor não detecta revogação
        // nesta versão (status list quebrada), então consultamos o status real
        // da credencial no emissor a partir do holderDid apresentado.
        setState('waiting', '🔎 Conferindo revogação…');
        const revoked = await checkRevocation(st.holderDid);
        showResult(!revoked, st, revoked);
      } else if (st.status === 'failed') {
        stopPolling();
        showResult(false, st);
      } else {
        // 'pending' -> continua, mostrando a contagem regressiva
        const secs = Math.max(0, Math.ceil((waitDeadline - Date.now()) / 1000));
        setState('waiting', `⏳ Aguardando o titular… (expira em ${secs}s)`);
      }
    } catch (err) {
      // 404 = transação expirou/removida no backend: encerra o polling.
      stopPolling();
      setState('fail', '⚠️ Pedido expirado. Gere um novo.');
    }
  }, 1500);
}
function stopPolling() { if (pollTimer) clearInterval(pollTimer); pollTimer = null; }

// Consulta o emissor para saber se a credencial do titular está revogada.
// Acha a credencial por subject (holderDid) e checa o status por id.
// Best-effort: em caso de falha, assume não-revogada (não bloqueia o veredito).
async function checkRevocation(holderDid) {
  if (!holderDid) return false;
  try {
    const found = await httpJson(CREDENTIAL_BASE + '/credentials/search', {
      method: 'POST',
      body: { subject: { id: holderDid } },
    });
    const list = Array.isArray(found) ? found : [];
    for (const c of list) {
      if (!c.id) continue;
      const v = await httpJson(CREDENTIAL_BASE + '/credentials/' + encodeURIComponent(c.id) + '/verify');
      const revoked = v?.status === 'REVOKED' || v?.checks?.some((ck) => ck.revoked === 'NOK');
      if (revoked) return true;
    }
    return false;
  } catch (_) {
    return false; // não conseguimos consultar — não bloqueia
  }
}

function showResult(ok, st, revoked) {
  $('flow-card').classList.add('hidden');
  $('result-card').classList.remove('hidden');

  const v = $('v-verdict');
  v.className = 'verdict ' + (ok ? 'ok' : 'fail');
  $('v-verdict-icon').textContent = ok ? '✓' : '✕';
  if (revoked) {
    $('v-verdict-label').textContent = 'CREDENCIAL REVOGADA';
    $('v-verdict-sub').textContent = 'A apresentação é autêntica, mas a credencial foi revogada pelo emissor.';
  } else {
    $('v-verdict-label').textContent = ok ? 'CREDENCIAL VÁLIDA' : 'VERIFICAÇÃO FALHOU';
    $('v-verdict-sub').textContent = ok
      ? 'Assinatura, titularidade e autenticidade confirmadas.'
      : (st.error || 'A apresentação não passou nas verificações.');
  }

  // checks (acrescenta a revogação conferida pelo verificador)
  const checks = { ...(st.checks || {}) };
  if (revoked !== undefined) checks.revogacao = revoked ? 'NOK' : 'OK';
  $('v-checks').innerHTML = Object.entries(checks).map(([k, val]) =>
    `<span class="check ${val}">${labelCheck(k)}: ${val}</span>`
  ).join('') || '<span class="muted">sem detalhes</span>';

  // claims apresentados
  const claimsOut = $('v-claims-out');
  const claimsObj = st.claims || {};
  const rows = [];
  for (const queryId of Object.keys(claimsObj)) {
    const fields = claimsObj[queryId];
    for (const [k, val] of Object.entries(fields)) {
      rows.push(`<tr><th style="width:40%">${labelField(k)}</th><td>${escapeHtml(String(val))}</td></tr>`);
    }
  }
  claimsOut.innerHTML = rows.join('') || '<tr><td class="muted">Nenhum claim apresentado.</td></tr>';

  $('v-holder').textContent = st.holderDid || '—';
  $('v-raw').textContent = JSON.stringify(st, null, 2);
}

function labelCheck(k) {
  const map = {
    holderSignature: 'Assinatura do titular', nonce: 'Nonce', audience: 'Destinatário',
    credentialSignatures: 'Assinatura do emissor', holderBinding: 'Vínculo com titular',
    revocation: 'Revogação', dcql: 'Requisitos', revogacao: 'Revogação (emissor)',
  };
  return map[k] || k;
}
function labelField(k) {
  const key = k.includes('.') ? k.split('.').pop() : k;
  const map = { nomeCompleto: 'Nome completo', cpf: 'CPF', dataNascimento: 'Data de nascimento', email: 'E-mail', matricula: 'Matrícula', instituicao: 'Instituição', curso: 'Curso', situacaoMatricula: 'Situação' };
  return map[key] || key;
}
function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function reset() {
  stopPolling();
  currentTx = null;
  $('result-card').classList.add('hidden');
  $('flow-card').classList.add('hidden');
  $('setup-card').classList.remove('hidden');
}

$('v-start').addEventListener('click', startRequest);
$('v-again').addEventListener('click', reset);
$('v-cancel').addEventListener('click', reset);
$('v-open-wallet').addEventListener('click', () => {
  const qr = $('v-qrdata').value;
  if (qr) window.open('wallet.html?request=' + encodeURIComponent(qr), '_blank');
});
