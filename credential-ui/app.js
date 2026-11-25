/* Sunbird RC — Console de Credenciais (POC local)
 *
 * UI de página única (sem build) que consome os três serviços Node:
 *   - identity         (DIDs)        :3332
 *   - credential-schema (schemas)    :3333
 *   - credential        (credenciais):3000
 *
 * Quando o modo proxy está ligado, as chamadas vão para /api/<svc>/... e o
 * serve.mjs repassa, contornando CORS. Caso contrário, vão direto às portas.
 */

'use strict';

// ---------------------------------------------------------------------------
// Configuração de endpoints (persistida no localStorage)
// ---------------------------------------------------------------------------
const DEFAULTS = {
  identity: 'http://localhost:3332',
  schema: 'http://localhost:3333',
  credential: 'http://localhost:3000',
  oid4vc: 'http://localhost:3400',
  proxy: false,
};

function loadCfg() {
  try {
    const raw = localStorage.getItem('rc-ui-cfg');
    if (raw) return { ...DEFAULTS, ...JSON.parse(raw) };
  } catch (_) { /* ignore */ }
  return { ...DEFAULTS };
}
function saveCfg(cfg) { localStorage.setItem('rc-ui-cfg', JSON.stringify(cfg)); }

let cfg = loadCfg();

// Base URL de cada serviço. No modo proxy, tudo passa pela mesma origem em
// /api/<svc> (o serve.mjs roteia). Fora do proxy, usa as URLs configuradas.
function baseFor(svc) {
  if (cfg.proxy) return `/api/${svc}`;
  return cfg[svc];
}

// ---------------------------------------------------------------------------
// Cliente HTTP genérico
// ---------------------------------------------------------------------------
async function api(svc, path, { method = 'GET', body, headers, accept } = {}) {
  const url = baseFor(svc) + path;
  const opts = { method, headers: { ...(headers || {}) } };
  if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = typeof body === 'string' ? body : JSON.stringify(body);
  }
  if (accept) opts.headers['Accept'] = accept;

  let res, text;
  try {
    res = await fetch(url, opts);
  } catch (err) {
    throw new ApiError(
      `Falha de rede ao chamar ${url}.\n` +
      `Provável CORS ou serviço fora do ar. Rode o proxy (node serve.mjs) e ative "Usar proxy" em Configurações.\n\n` +
      String(err),
      0, null
    );
  }
  text = await res.text();
  let data = text;
  try { data = text ? JSON.parse(text) : null; } catch (_) { /* keep raw text */ }

  if (!res.ok) {
    throw new ApiError(
      `HTTP ${res.status} ${res.statusText} — ${url}`,
      res.status, data
    );
  }
  return data;
}

class ApiError extends Error {
  constructor(message, status, data) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

// ---------------------------------------------------------------------------
// Helpers de UI
// ---------------------------------------------------------------------------
const $ = (id) => document.getElementById(id);

function showResult(el, data, ok = true) {
  const pre = typeof el === 'string' ? $(el) : el;
  pre.style.display = 'block';
  pre.classList.remove('empty', 'result-ok', 'result-err');
  pre.classList.add(ok ? 'result-ok' : 'result-err');
  pre.textContent = typeof data === 'string' ? data : JSON.stringify(data, null, 2);
}

function showError(el, err) {
  let msg = err instanceof ApiError
    ? err.message + (err.data ? '\n\n' + JSON.stringify(err.data, null, 2) : '')
    : String(err && err.stack ? err.stack : err);
  showResult(el, msg, false);
}

function csv(str) {
  return (str || '').split(',').map((s) => s.trim()).filter(Boolean);
}

function busy(btn, on) {
  if (!btn) return;
  btn.disabled = on;
  if (on) { btn.dataset._label = btn.textContent; btn.textContent = '...'; }
  else if (btn.dataset._label) { btn.textContent = btn.dataset._label; }
}

// Executa um handler assíncrono amarrado a um botão + painel de resultado.
function wire(btnId, resultId, fn) {
  const btn = $(btnId);
  if (!btn) { console.warn('botão ausente:', btnId); return; }
  btn.addEventListener('click', async () => {
    busy(btn, true);
    try {
      const out = await fn();
      if (out !== undefined && resultId) showResult(resultId, out, true);
    } catch (err) {
      if (resultId) showError(resultId, err);
      else console.error(err);
    } finally {
      busy(btn, false);
    }
  });
}

function copyBtn(text) {
  return `<span class="copy" data-copy="${encodeURIComponent(text)}">copiar</span>`;
}

document.addEventListener('click', (e) => {
  const c = e.target.closest('[data-copy]');
  if (c) {
    navigator.clipboard.writeText(decodeURIComponent(c.dataset.copy));
    const old = c.textContent; c.textContent = 'copiado!';
    setTimeout(() => (c.textContent = old), 1200);
  }
});

// ---------------------------------------------------------------------------
// Abas
// ---------------------------------------------------------------------------
document.querySelectorAll('.tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((t) => t.classList.remove('active'));
    document.querySelectorAll('.view').forEach((v) => v.classList.remove('active'));
    tab.classList.add('active');
    $('view-' + tab.dataset.view).classList.add('active');
  });
});

// ---------------------------------------------------------------------------
// Schema JSON padrão (aluno) — o JSON Schema interno do credentialSubject.
// Casa com o Aluno.json do registry, mas no formato que o credential-schema
// service exige (draft 2019-09, com $id/$schema/description/additionalProperties).
// ---------------------------------------------------------------------------
// Importante (validado contra a imagem v2.0.3 em execução):
//  - O AJV do credential-service NÃO tem ajv-formats: QUALQUER "format"
//    (date, date-time, email, ...) derruba a emissão com erro 500
//    ("unknown format ... ignored"). Por isso usamos só "pattern".
//  - O credentialSubject é validado INTEIRO contra este schema, incluindo o
//    "id" (DID do titular, que é obrigatório). Como usamos
//    additionalProperties:false, precisamos declarar "id" aqui (não em
//    required) — senão a emissão retorna 400 "must NOT have additional
//    properties".
const ALUNO_INNER_SCHEMA = {
  $id: 'CredencialAluno',
  $schema: 'https://json-schema.org/draft/2019-09/schema',
  description: 'Credencial de aluno',
  type: 'object',
  properties: {
    id: { type: 'string' },
    nomeCompleto: { type: 'string' },
    cpf: { type: 'string', pattern: '^[0-9]{11}$' },
    dataNascimento: { type: 'string', pattern: '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' },
    email: { type: 'string', pattern: '^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$' },
    matricula: { type: 'string' },
    instituicao: { type: 'string' },
    curso: { type: 'string' },
    situacaoMatricula: {
      type: 'string',
      enum: ['ATIVA', 'TRANCADA', 'CONCLUIDA', 'CANCELADA'],
    },
  },
  required: ['nomeCompleto', 'cpf', 'dataNascimento', 'email', 'matricula', 'instituicao', 'curso', 'situacaoMatricula'],
  additionalProperties: false,
};

// ---------------------------------------------------------------------------
// Chamadas de domínio (reaproveitadas pelas abas e pelo fluxo guiado)
// ---------------------------------------------------------------------------

// identity: POST /did/generate (batch) -> retorna array de DIDDocument
async function generateDID({ method = 'issuer', alsoKnownAs = [], services = [], keyPairType } = {}) {
  const entry = { method, alsoKnownAs, services };
  if (keyPairType) entry.keyPairType = keyPairType;
  const docs = await api('identity', '/did/generate', {
    method: 'POST',
    body: { content: [entry] },
  });
  return Array.isArray(docs) ? docs[0] : docs;
}

async function resolveDID(id) {
  return api('identity', `/did/resolve/${encodeURIComponent(id)}`);
}

// credential-schema: POST /credential-schema
// oid4vciConfig (opcional) habilita o schema para emissão via wallet (OID4VCI).
// Para a wallet enxergar o schema, ele precisa de status PUBLISHED E
// oid4vciConfig.oid4vciEnabled = true.
async function createSchema({ name, author, version, authored, innerSchema, tags, status = 'DRAFT', oid4vciConfig }) {
  const body = {
    schema: {
      type: 'https://w3c-ccg.github.io/vc-json-schemas/',
      version: version || '1.0.0',
      name,
      author,
      authored: authored || new Date().toISOString(),
      schema: innerSchema,
    },
    tags: tags || [],
    status,
  };
  if (oid4vciConfig) body.oid4vciConfig = oid4vciConfig;
  return api('schema', '/credential-schema', { method: 'POST', body });
}

// oid4vc-service: POST /oid4vc/offer
// Cria uma oferta de credencial OID4VCI (fluxo pre-authorized_code). Retorna
// { offer_id, credential_offer_uri, credential_offer, qr_data }. O qr_data é
// a string openid-credential-offer:// que a UI renderiza como QR.
async function createOffer({ schemaId, format, claims, tags }) {
  const body = { credential_configuration_id: schemaId, claims: claims || {} };
  if (format) body.format = format;
  if (tags && tags.length) body.tags = tags;
  return api('oid4vc', '/oid4vc/offer', { method: 'POST', body });
}

// oid4vc-service: lista schemas habilitados para OID4VCI (via credential-schema)
async function listOid4vciConfigs() {
  return api('schema', '/credential-schema/oid4vci-configs');
}

// ---------------------------------------------------------------------------
// Persistência local de DIDs criados (o serviço não lista DIDs)
// ---------------------------------------------------------------------------
function loadDids() {
  try { return JSON.parse(localStorage.getItem('rc-ui-dids') || '[]'); } catch (_) { return []; }
}
function saveDid(doc, label) {
  const dids = loadDids();
  if (!dids.find((d) => d.id === doc.id)) {
    dids.unshift({ id: doc.id, label: label || '', method: (doc.id || '').split(':')[1] || '', at: new Date().toISOString() });
    localStorage.setItem('rc-ui-dids', JSON.stringify(dids.slice(0, 100)));
  }
}
function renderDidList() {
  const dids = loadDids();
  const el = $('issuer-list');
  if (!dids.length) { el.innerHTML = '<div class="empty">Nenhum DID criado nesta sessão.</div>'; return; }
  el.innerHTML = `<table><thead><tr><th>DID</th><th>Rótulo</th><th>Método</th><th></th></tr></thead><tbody>${
    dids.map((d) => `<tr>
      <td class="mono">${d.id} ${copyBtn(d.id)}</td>
      <td>${d.label || '—'}</td>
      <td>${d.method}</td>
      <td><button class="secondary small" data-resolve="${encodeURIComponent(d.id)}">resolver</button></td>
    </tr>`).join('')
  }</tbody></table>`;
}

// ===========================================================================
// ABA: EMISSOR
// ===========================================================================
wire('issuer-btn-generate', 'issuer-result', async () => {
  const method = $('issuer-method').value.trim() || 'issuer';
  const aka = csv($('issuer-aka').value);
  const keyPairType = $('issuer-keytype').value || undefined;
  const doc = await generateDID({ method, alsoKnownAs: aka, keyPairType });
  saveDid(doc, aka[0] || '');
  renderDidList();
  return doc;
});

wire('issuer-btn-resolve', 'issuer-result', async () => {
  const id = $('issuer-resolve-id').value.trim();
  if (!id) throw new Error('Informe um DID.');
  return resolveDID(id);
});

// resolver a partir da lista
document.addEventListener('click', async (e) => {
  const r = e.target.closest('[data-resolve]');
  if (!r) return;
  const id = decodeURIComponent(r.dataset.resolve);
  try { showResult('issuer-result', await resolveDID(id), true); }
  catch (err) { showError('issuer-result', err); }
});

// ===========================================================================
// ABA: CREDENCIAL + QR (OID4VCI)
// ===========================================================================
$('w-schema-json').value = JSON.stringify(ALUNO_INNER_SCHEMA, null, 2);

// Desenha a string da oferta como QR no canvas (lib qrcode-generator).
function drawQR(canvasId, text) {
  const canvas = $(canvasId);
  // typeNumber 0 = auto; nível 'M' de correção de erro.
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const count = qr.getModuleCount();
  const scale = 6;
  const margin = 4;
  const dim = (count + margin * 2) * scale;
  canvas.width = dim;
  canvas.height = dim;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, dim, dim);
  ctx.fillStyle = '#000';
  for (let r = 0; r < count; r++) {
    for (let c = 0; c < count; c++) {
      if (qr.isDark(r, c)) {
        ctx.fillRect((c + margin) * scale, (r + margin) * scale, scale, scale);
      }
    }
  }
}

// Cria um schema PUBLISHED já habilitado para OID4VCI.
wire('w-btn-create-schema', 'w-result', async () => {
  let author = $('w-schema-author').value.trim();
  if (!author) {
    const doc = await generateDID({ method: 'issuer', alsoKnownAs: ['Universidade Exemplo'] });
    author = doc.id;
    $('w-schema-author').value = author;
    saveDid(doc, 'Universidade Exemplo');
    renderDidList();
  }
  const innerSchema = JSON.parse($('w-schema-json').value);
  const name = $('w-schema-name').value.trim();
  const out = await createSchema({
    name,
    author,
    version: $('w-schema-version').value.trim(),
    innerSchema,
    tags: ['educacao', 'aluno', 'poc', 'oid4vc'],
    status: 'PUBLISHED',
    oid4vciConfig: {
      oid4vciEnabled: true,
      oid4vciFormats: ['ldp_vc', 'jwt_vc_json'],
      display: [{ name: name, locale: 'pt-BR' }],
    },
  });
  const sid = out?.schema?.id;
  if (sid) $('w-schema-did').value = sid;
  return out;
});

// Lista os schemas habilitados para OID4VCI (o que a wallet enxerga).
wire('w-btn-list-configs', 'w-result', async () => {
  const configs = await listOid4vciConfigs();
  const el = $('w-configs-list');
  const items = Array.isArray(configs) ? configs : [];
  if (!items.length) {
    el.innerHTML = '<div class="empty">Nenhum schema habilitado para OID4VCI. Crie um acima.</div>';
  } else {
    el.innerHTML = `<table><thead><tr><th>Nome</th><th>Schema DID</th><th>Formatos</th><th></th></tr></thead><tbody>${
      items.map((c) => `<tr>
        <td>${c.name || '—'}</td>
        <td class="mono">${c.schemaId} ${copyBtn(c.schemaId)}</td>
        <td>${(c.formats || []).join(', ')}</td>
        <td><button class="secondary small" data-wsch="${encodeURIComponent(c.schemaId)}">usar</button></td>
      </tr>`).join('')
    }</tbody></table>`;
  }
  return configs;
});
document.addEventListener('click', (e) => {
  const u = e.target.closest('[data-wsch]');
  if (!u) return;
  $('w-schema-did').value = decodeURIComponent(u.dataset.wsch);
});

// Gera a oferta + QR.
wire('w-btn-offer', 'w-result', async () => {
  const schemaId = $('w-schema-did').value.trim();
  if (!schemaId) throw new Error('Informe/crie um schema habilitado para OID4VCI primeiro.');
  const claims = {
    nomeCompleto: $('w-f-nomeCompleto').value,
    cpf: $('w-f-cpf').value,
    dataNascimento: $('w-f-dataNascimento').value,
    email: $('w-f-email').value,
    matricula: $('w-f-matricula').value,
    instituicao: $('w-f-instituicao').value,
    curso: $('w-f-curso').value,
    situacaoMatricula: $('w-f-situacaoMatricula').value,
  };
  const out = await createOffer({
    schemaId,
    format: $('w-format').value,
    claims,
    tags: ['educacao', 'aluno', 'poc'],
  });
  // Renderiza o QR e mostra os links.
  if (out && out.qr_data) {
    $('w-qr-card').style.display = 'block';
    $('w-offer-uri').value = out.credential_offer_uri || '';
    $('w-qr-data').value = out.qr_data;
    try {
      drawQR('w-qr-canvas', out.qr_data);
    } catch (err) {
      // QR muito denso para a oferta por-referência não deve acontecer, mas
      // se acontecer, o usuário ainda tem a URI copiável.
      console.error('Falha ao desenhar QR:', err);
    }
  }
  return out;
});

$('w-copy-qr').addEventListener('click', () => {
  navigator.clipboard.writeText($('w-qr-data').value);
});
$('w-copy-uri').addEventListener('click', () => {
  navigator.clipboard.writeText($('w-offer-uri').value);
});
$('w-open-wallet').addEventListener('click', () => {
  const qr = $('w-qr-data').value;
  if (!qr) return;
  // Passa a oferta pela query string; a carteira (wallet.js) a consome via ?offer=
  // Mantém o modo proxy coerente: se a UI está em proxy, a carteira também usará /api/oid4vc.
  window.open('wallet.html?offer=' + encodeURIComponent(qr), '_blank');
});

// ===========================================================================
// ABA: CONFIGURAÇÕES
// ===========================================================================
function applyCfgToInputs() {
  $('cfg-identity').value = cfg.identity;
  $('cfg-schema').value = cfg.schema;
  $('cfg-credential').value = cfg.credential;
}
applyCfgToInputs();

$('cfg-btn-save').addEventListener('click', () => {
  cfg.identity = $('cfg-identity').value.trim();
  cfg.schema = $('cfg-schema').value.trim();
  cfg.credential = $('cfg-credential').value.trim();
  cfg.proxy = false;
  saveCfg(cfg);
  checkHealth();
  alert('Endpoints salvos (modo direto).');
});
$('cfg-btn-proxy').addEventListener('click', () => {
  cfg.proxy = true;
  saveCfg(cfg);
  checkHealth();
  alert('Modo proxy ativado. As chamadas vão para /api/* (requer serve.mjs).');
});
$('cfg-btn-reset').addEventListener('click', () => {
  cfg = { ...DEFAULTS };
  saveCfg(cfg);
  applyCfgToInputs();
  checkHealth();
});

// ===========================================================================
// Health check dos três serviços
// ===========================================================================
async function pingHealth(svc) {
  try {
    await api(svc, '/health');
    return true;
  } catch (err) {
    // alguns health retornam 200 sem corpo JSON; se foi status 2xx, api() não lança.
    // Só tratamos erro real (rede/4xx/5xx) como "down".
    return false;
  }
}
async function checkHealth() {
  for (const svc of ['identity', 'schema', 'credential']) {
    const dot = $('dot-' + svc);
    dot.className = 'dot';
    const ok = await pingHealth(svc);
    dot.classList.add(ok ? 'ok' : 'down');
  }
}
$('btn-health').addEventListener('click', checkHealth);

// ---------------------------------------------------------------------------
// Inicialização
// ---------------------------------------------------------------------------
renderDidList();
checkHealth();
