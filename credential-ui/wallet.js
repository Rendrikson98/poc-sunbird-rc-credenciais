/* wallet.js — Carteira Estudantil da Universidade DPI (carteira web, POC).
 *
 * Papel: TITULAR. Guarda as credenciais do aluno no aparelho (localStorage) e
 * as apresenta a verificadores com consentimento.
 *
 * Receber (OID4VCI, fluxo pre-authorized_code):
 *   oferta (QR) -> token -> prova de posse (chave P-256 gerada aqui) -> credencial
 *   Ao receber um SD-JWT, a carteira confere sozinha: (a) que cada revelação
 *   pertence à credencial (digests em _sd) e (b) a assinatura da universidade
 *   (chave pública publicada no DID do emissor).
 *
 * Apresentar (OID4VP, modo não assinado):
 *   pedido (QR) -> consentimento -> envia só as revelações pedidas + uma prova
 *   do titular (Key Binding JWT com nonce e destinatário do pedido).
 *   Credenciais antigas em ldp_vc continuam funcionando, mas esse formato não
 *   permite escolher campos: a credencial vai inteira (e a carteira avisa).
 *
 * Chamadas pelo proxy do serve.mjs (/api/*). ?direct=1 usa as portas diretas.
 */
'use strict';

// ---------------------------------------------------------------------------
// Configuração
// ---------------------------------------------------------------------------
const params = new URLSearchParams(location.search);
const DIRECT = params.get('direct') === '1';
const OID4VC_BASE = DIRECT ? 'http://localhost:3400' : '/api/oid4vc';
const IDENTITY_BASE = DIRECT ? 'http://localhost:3332' : '/api/identity';
const CREDENTIAL_BASE = DIRECT ? 'http://localhost:3000' : '/api/credential';
const SCHEMA_BASE = DIRECT ? 'http://localhost:3333' : '/api/schema';

const SD_JWT_FORMATS = ['vc+sd-jwt', 'dc+sd-jwt'];
const LS_KEY = 'rc-wallet-creds';
const UNIVERSIDADE = 'Universidade DPI';

const $ = (id) => document.getElementById(id);

// ---------------------------------------------------------------------------
// Utilitários
// ---------------------------------------------------------------------------
function b64url(bytes) {
  let bin = '';
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function b64urlJson(obj) {
  return b64url(new TextEncoder().encode(JSON.stringify(obj)));
}
// base64url -> texto UTF-8 (as revelações têm acentos: "Cálculo", "Ciência"…)
function b64urlToText(s) {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}
async function sha256b64url(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return b64url(digest);
}

async function httpJson(url, { method = 'GET', body, token } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers['Authorization'] = 'Bearer ' + token;
  const res = await fetch(url, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let data = text;
  try { data = text ? JSON.parse(text) : null; } catch (_) { /* texto cru */ }
  if (!res.ok) {
    const detail = data && (data.message || data.error) ? data.message || data.error : `HTTP ${res.status}`;
    throw new Error(typeof detail === 'string' ? detail : JSON.stringify(detail));
  }
  return data;
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

let toastTimer;
function toast(msg, kind) {
  const t = $('toast');
  t.textContent = msg;
  t.className = 'toast show ' + (kind || '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = 'toast ' + (kind || ''); }, 3500);
}

// ---------------------------------------------------------------------------
// Apresentação dos campos (rótulos e formatação)
// ---------------------------------------------------------------------------
const LABELS = {
  nomeCompleto: 'Nome completo', cpf: 'CPF', dataNascimento: 'Data de nascimento', email: 'E-mail',
  matricula: 'Matrícula', curso: 'Curso', grau: 'Grau', dataIngresso: 'Ingresso',
  situacaoMatricula: 'Situação da matrícula', periodoAtual: 'Período atual', validoAte: 'Válida até',
  coeficienteRendimento: 'Coeficiente de rendimento', periodos: 'Histórico escolar', instituicao: 'Instituição',
  titulo: 'Título', dataConclusao: 'Conclusão do curso', dataColacao: 'Colação de grau', numeroRegistro: 'Registro do diploma',
  local: 'Local', reitor: 'Reitor(a)', secretarioAcademico: 'Secretaria Acadêmica',
  dataConclusaoExtenso: 'Conclusão (por extenso)', dataColacaoExtenso: 'Colação (por extenso)',
};
const SITUACAO = { ATIVA: 'Ativa', TRANCADA: 'Trancada', CONCLUIDA: 'Concluída', CANCELADA: 'Cancelada' };

const labelFor = (k) => LABELS[k] || k;
function fmtDate(iso) {
  return I18N.date(iso) || (iso ?? '—');
}
function fmtNum(n, digits = 1) {
  return I18N.num(n, digits);
}
function resumoHistorico(periodos) {
  if (!Array.isArray(periodos)) return '—';
  const disc = periodos.reduce((s, p) => s + ((p.disciplinas || []).length), 0);
  return `${periodos.length} período(s), ${disc} disciplina(s)`;
}
function fmtValue(k, v) {
  if (v === undefined || v === null) return '—';
  if (k === 'situacaoMatricula') return SITUACAO[v] || v;
  if (k === 'cpf' && typeof v === 'string' && v.length === 11) return `${v.slice(0, 3)}.${v.slice(3, 6)}.${v.slice(6, 9)}-${v.slice(9)}`;
  if (['dataNascimento', 'dataIngresso', 'validoAte', 'dataConclusao', 'dataColacao'].includes(k)) return fmtDate(v);
  if (k === 'coeficienteRendimento') return fmtNum(v, 2);
  if (k === 'periodos') return resumoHistorico(v);
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}
function iniciais(nome) {
  return String(nome || '?').split(' ').filter(Boolean).map((p) => p[0]).slice(0, 2).join('').toUpperCase();
}
function shortDid(d) {
  const id = String(d || '');
  return id.length > 30 ? id.slice(0, 18) + '…' + id.slice(-6) : id || '—';
}

// ---------------------------------------------------------------------------
// Chaves do titular (ES256 / P-256 via Web Crypto)
// ---------------------------------------------------------------------------
async function genHolderKey() {
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const pub = await crypto.subtle.exportKey('jwk', kp.publicKey);
  const publicJwk = { kty: pub.kty, crv: pub.crv, x: pub.x, y: pub.y };
  // A chave privada fica guardada no aparelho: é com ela que o aluno prova,
  // ao apresentar, que é o dono da credencial (holder binding).
  const privateJwk = await crypto.subtle.exportKey('jwk', kp.privateKey);
  return { privateKey: kp.privateKey, publicJwk, privateJwk };
}
// did:jwk derivado da chave pública, igual ao que o oid4vc-service deriva.
function didJwkFromPublic(publicJwk) {
  return 'did:jwk:' + b64url(new TextEncoder().encode(JSON.stringify(publicJwk)));
}
async function importHolderPrivateKey(privateJwk) {
  return crypto.subtle.importKey('jwk', privateJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
}
// Assina um JWS ES256. A Web Crypto já devolve a assinatura no formato r||s
// que o JWS exige.
async function signES256(privateKey, header, payload) {
  const input = b64urlJson(header) + '.' + b64urlJson(payload);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, new TextEncoder().encode(input));
  return input + '.' + b64url(sig);
}

// ---------------------------------------------------------------------------
// SD-JWT: leitura e conferência
// ---------------------------------------------------------------------------
// Formato: <jws do emissor>~<revelação>~...~<revelação>~
function parseSdJwt(compact) {
  const parts = compact.split('~');
  const issuerJwt = parts[0];
  const [h, p] = issuerJwt.split('.');
  const header = JSON.parse(b64urlToText(h));
  const payload = JSON.parse(b64urlToText(p));
  const disclosures = parts.slice(1).filter(Boolean).map((raw) => {
    const [, name, value] = JSON.parse(b64urlToText(raw));
    return { raw, name, value };
  });
  return { issuerJwt, header, payload, disclosures };
}

// Cada revelação precisa ter seu digest listado em _sd; senão foi adulterada
// ou não pertence a esta credencial.
async function checkDisclosures(parsed) {
  const sd = parsed.payload._sd || [];
  for (const d of parsed.disclosures) {
    if (!sd.includes(await sha256b64url(d.raw))) return false;
  }
  return true;
}

// Confere a assinatura do emissor com a chave pública publicada no DID dele.
// Retorna true/false, ou null quando não foi possível consultar o DID.
async function verifyIssuerSignature(parsed) {
  let doc;
  try {
    doc = await httpJson(IDENTITY_BASE + '/did/resolve/' + encodeURIComponent(parsed.payload.iss));
  } catch (_) {
    return null;
  }
  const vm = (doc.verificationMethod || []).find((m) => m.publicKeyJwk && (!parsed.header.kid || m.id === parsed.header.kid));
  if (!vm) return false;
  try {
    const { kty, crv, x, y } = vm.publicKeyJwk;
    const key = await crypto.subtle.importKey('jwk', { kty, crv, x, y }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    const [h, p, s] = parsed.issuerJwt.split('.');
    const sigBin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
    const sig = Uint8Array.from(sigBin, (c) => c.charCodeAt(0));
    return await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, sig, new TextEncoder().encode(h + '.' + p));
  } catch (_) {
    return false;
  }
}

async function resolveIssuerName(did) {
  if (!did) return null;
  try {
    const doc = await httpJson(IDENTITY_BASE + '/did/resolve/' + encodeURIComponent(did));
    return (doc.alsoKnownAs && doc.alsoKnownAs[0]) || null;
  } catch (_) {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Modelo de entrada da carteira (normaliza SD-JWT e ldp_vc)
// ---------------------------------------------------------------------------
// { id, format, raw, claims, disclosureNames, issuerDid, issuerName, vct, types,
//   issuedAt, signatureOk, holderDid, holderPublicJwk, holderPrivateJwk, status }
function entryFromRaw(raw, format) {
  if (typeof raw === 'string' && raw.includes('~')) {
    const parsed = parseSdJwt(raw);
    const claims = {};
    for (const d of parsed.disclosures) claims[d.name] = d.value;
    return {
      id: parsed.payload.jti || 'cred-' + Date.now(),
      format: 'vc+sd-jwt',
      raw,
      claims,
      disclosureNames: parsed.disclosures.map((d) => d.name),
      issuerDid: parsed.payload.iss,
      vct: parsed.payload.vct,
      types: [],
      issuedAt: parsed.payload.iat ? new Date(parsed.payload.iat * 1000).toISOString() : null,
      subjectDid: parsed.payload.sub,
    };
  }
  // ldp_vc (objeto JSON-LD)
  const cred = raw || {};
  const subj = { ...(cred.credentialSubject || {}) };
  delete subj.id;
  return {
    id: cred.id || 'cred-' + Date.now(),
    format: format || 'ldp_vc',
    raw: cred,
    claims: subj,
    disclosureNames: null, // ldp_vc não tem revelação seletiva
    issuerDid: (cred.issuer && cred.issuer.id) || cred.issuer,
    vct: null,
    types: Array.isArray(cred.type) ? cred.type : [cred.type].filter(Boolean),
    issuedAt: cred.issuanceDate || null,
    subjectDid: cred.credentialSubject && cred.credentialSubject.id,
  };
}

// Converte entradas salvas por versões anteriores da carteira.
function normalizeStored(e) {
  if (e.raw !== undefined && e.claims) return e;
  const base = entryFromRaw(e.credential, e.format);
  return {
    ...base,
    issuerName: e.issuerName || null,
    holderDid: e.holderDid, holderPublicJwk: e.holderPublicJwk, holderPrivateJwk: e.holderPrivateJwk,
    signatureOk: e.signatureOk ?? null,
    status: e.revoked ? 'REVOKED' : e.status || null,
  };
}

function loadCreds() {
  let list;
  try { list = JSON.parse(localStorage.getItem(LS_KEY) || '[]'); } catch (_) { list = []; }
  return list.map(normalizeStored);
}
function saveAll(list) {
  localStorage.setItem(LS_KEY, JSON.stringify(list.slice(0, 50)));
}
function saveCred(entry) {
  const list = loadCreds().filter((c) => c.id !== entry.id);
  list.unshift(entry);
  saveAll(list);
}
function updateCred(id, patch) {
  const list = loadCreds();
  const e = list.find((c) => c.id === id);
  if (e) { Object.assign(e, patch); saveAll(list); }
}
function removeCred(id) {
  saveAll(loadCreds().filter((c) => c.id !== id));
}

const isDpi = (e) => e.issuerName === UNIVERSIDADE || /credencialacademicadpi/i.test(e.vct || '');
const DIPLOMA_TYPE = 'DiplomaDPI';
const isDiploma = (e) => (e.types || []).includes(DIPLOMA_TYPE);

// PDF do diploma: gerado pelo credential-service da universidade a partir da
// credencial guardada lá e do modelo HTML cadastrado para o schema DiplomaDPI.
// A carteira descobre o modelo pelo schema do mesmo emissor.
// Há um modelo por idioma para o mesmo schema: o original em português e a
// versão internacional em inglês. Cada um declara o idioma no meta doc-language
// (sem o meta, é o original em português; o meta precisa trazer name antes de content).
function idiomaDoModelo(html) {
  const m = /<meta[^>]*name=["']doc-language["'][^>]*content=["']([a-z-]+)["']/i.exec(html || '');
  return m ? m[1].toLowerCase() : 'pt';
}
async function diplomaTemplateId(e, lang = 'pt') {
  const configs = await httpJson(SCHEMA_BASE + '/credential-schema/oid4vci-configs');
  const cfg = (configs || []).find((c) => c.name === DIPLOMA_TYPE && c.author === e.issuerDid);
  if (!cfg) throw new Error('A universidade não publicou o modelo do diploma.');
  const tpls = await httpJson(SCHEMA_BASE + '/template?schemaId=' + encodeURIComponent(cfg.schemaId));
  const tpl = (tpls || []).find((x) => idiomaDoModelo(x.template) === lang);
  if (!tpl) {
    throw new Error(lang === 'en'
      ? 'A universidade não publicou a versão internacional do diploma.'
      : 'A universidade não publicou o modelo do diploma.');
  }
  return tpl.templateId;
}
async function fetchDiplomaPdf(e, lang = 'pt') {
  const templateId = await diplomaTemplateId(e, lang);
  const res = await fetch(CREDENTIAL_BASE + '/credentials/' + encodeURIComponent(e.id), {
    headers: { Accept: 'application/pdf', templateid: templateId },
  });
  if (!res.ok) throw new Error('a universidade respondeu HTTP ' + res.status);
  // Tipo fixado aqui: sem ele, o navegador mostraria os bytes do PDF como texto.
  return new Blob([await res.arrayBuffer()], { type: 'application/pdf' });
}
// lang: 'pt' (original) ou 'en' (versão internacional).
async function openDiplomaPdf(id, download, lang = 'pt') {
  const e = loadCreds().find((c) => c.id === id);
  if (!e) return;
  // A janela é aberta já no clique: aberta depois do await, o navegador a
  // trataria como pop-up e bloquearia.
  const win = download ? null : window.open('', '_blank');
  if (win) win.document.title = t('Gerando o diploma…');
  toast(lang === 'en' ? 'Gerando o PDF internacional (inglês)…' : 'Gerando o PDF do diploma…');
  try {
    const url = URL.createObjectURL(await fetchDiplomaPdf(e, lang));
    if (win) {
      win.location.href = url;
    } else {
      const a = document.createElement('a');
      a.href = url;
      a.download = `diploma-${String(e.claims.nomeCompleto || 'dpi').toLowerCase().replace(/\s+/g, '-')}${lang === 'en' ? '-en' : ''}.pdf`;
      document.body.appendChild(a); a.click(); a.remove();
    }
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    toast('Diploma pronto.', 'ok');
  } catch (err) {
    if (win) win.close();
    toast('Não foi possível gerar o PDF: ' + err.message, 'err');
  }
}
function isExpired(e) {
  const v = e.claims && e.claims.validoAte;
  if (typeof v !== 'string') return false;
  return new Date(v + 'T23:59:59') < new Date();
}

// ---------------------------------------------------------------------------
// Receber credencial (OID4VCI)
// ---------------------------------------------------------------------------
async function parseOffer(raw) {
  raw = (raw || '').trim();
  if (!raw) throw new Error('Código vazio.');
  let uri = null;
  let inline = null;
  if (raw.startsWith('openid-credential-offer://')) {
    const sp = new URLSearchParams(raw.substring(raw.indexOf('?') + 1));
    if (sp.get('credential_offer_uri')) uri = sp.get('credential_offer_uri');
    else if (sp.get('credential_offer')) inline = JSON.parse(sp.get('credential_offer'));
  } else if (raw.startsWith('http')) {
    uri = raw;
  } else {
    try { inline = JSON.parse(raw); } catch (_) { throw new Error('Código não reconhecido.'); }
  }
  if (inline) return inline;
  // A URL da oferta aponta para o PUBLIC_URL interno; reescreve para o proxy.
  let fetchUrl = uri;
  if (!DIRECT) {
    const m = uri.match(/^https?:\/\/[^/]+(\/oid4vc\/offer\/.+)$/);
    if (m) fetchUrl = OID4VC_BASE + m[1];
  }
  return httpJson(fetchUrl);
}

async function receiveCredential(rawOffer, onStep) {
  onStep('Lendo a oferta…');
  const offer = await parseOffer(rawOffer);
  const preauth = (offer.grants || {})['urn:ietf:params:oauth:grant-type:pre-authorized_code'];
  if (!preauth || !preauth['pre-authorized_code']) throw new Error('Oferta sem código pré-autorizado (fluxo não suportado).');

  onStep('Obtendo autorização…');
  const tok = await httpJson(OID4VC_BASE + '/oid4vc/token', {
    method: 'POST',
    body: { grant_type: 'urn:ietf:params:oauth:grant-type:pre-authorized_code', 'pre-authorized_code': preauth['pre-authorized_code'] },
  });

  onStep('Gerando sua chave de titular…');
  const { privateKey, publicJwk, privateJwk } = await genHolderKey();
  const proof = await signES256(privateKey,
    { typ: 'openid4vci-proof+jwt', alg: 'ES256', jwk: publicJwk },
    { aud: offer.credential_issuer, iat: Math.floor(Date.now() / 1000), nonce: tok.c_nonce });

  onStep('Recebendo a credencial…');
  const resp = await httpJson(OID4VC_BASE + '/oid4vc/credential', {
    method: 'POST', token: tok.access_token,
    body: { proof: { proof_type: 'jwt', jwt: proof } },
  });
  const raw = resp.credential || resp;
  const entry = entryFromRaw(raw, resp.format);

  // Conferências da própria carteira (SD-JWT)
  let signatureOk = null;
  if (entry.format === 'vc+sd-jwt') {
    onStep('Conferindo a assinatura do emissor…');
    const parsed = parseSdJwt(raw);
    if (!(await checkDisclosures(parsed))) throw new Error('A credencial recebida está inconsistente (revelação não confere). Ela foi descartada.');
    signatureOk = await verifyIssuerSignature(parsed);
    if (signatureOk === false) throw new Error('A assinatura do emissor não confere. A credencial foi descartada.');
  }

  onStep('Identificando o emissor…');
  const issuerName = await resolveIssuerName(entry.issuerDid);

  return {
    ...entry,
    issuerName,
    signatureOk,
    status: 'ISSUED',
    holderDid: didJwkFromPublic(publicJwk),
    holderPublicJwk: publicJwk,
    holderPrivateJwk: privateJwk,
    receivedAt: new Date().toISOString(),
  };
}

// ---------------------------------------------------------------------------
// Situação da credencial (revogação)
// Na POC a carteira consulta o emissor pelo id da credencial. (O mecanismo
// padrão seria uma status list pública, que está quebrada nesta versão.)
// ---------------------------------------------------------------------------
async function refreshStatuses() {
  const list = loadCreds();
  let changed = false;
  await Promise.all(list.map(async (e) => {
    if (!e.id || e.id.startsWith('cred-')) return;
    try {
      const v = await httpJson(CREDENTIAL_BASE + '/credentials/' + encodeURIComponent(e.id) + '/verify');
      const st = v.status || (v.checks && v.checks[0] && v.checks[0].revoked === 'NOK' ? 'REVOKED' : 'ISSUED');
      if (st && st !== e.status) { e.status = st; changed = true; }
    } catch (_) { /* sem rede: mantém o último status conhecido */ }
  }));
  if (changed) { saveAll(list); render(); }
}

// ---------------------------------------------------------------------------
// Cartões
// ---------------------------------------------------------------------------
function statusPill(e) {
  if (e.status === 'REVOKED') return '<span class="pill bad">Revogada</span>';
  if (isExpired(e)) return '<span class="pill bad">Expirada</span>';
  const s = e.claims.situacaoMatricula;
  if (s) return `<span class="pill ${esc(s)}">Matrícula ${esc((SITUACAO[s] || s).toLowerCase())}</span>`;
  return '<span class="pill ok">Válida</span>';
}

function cardHtml(e) {
  const c = e.claims || {};
  const stamp = e.status === 'REVOKED' ? '<div class="vc-stamp">REVOGADA</div>' : isExpired(e) ? '<div class="vc-stamp">EXPIRADA</div>' : '';
  if (isDiploma(e)) {
    return `
      <article class="vc diploma" data-open="${esc(e.id)}" aria-label="Diploma de ${esc(c.nomeCompleto)}">
        <div class="vc-band">
          <img src="dpi-logo.svg" alt="" />
          <div>
            <div class="inst">${esc(c.instituicao || UNIVERSIDADE)}</div>
            <div class="kind">Diploma de graduação</div>
          </div>
          <div class="sp"></div>
          ${statusPill(e)}
        </div>
        <div class="dip-body">
          <div class="dip-kind">DIPLOMA</div>
          <div class="dip-name">${esc(c.nomeCompleto || 'Titular')}</div>
          <div class="dip-title">${esc(c.titulo || c.curso || '')}</div>
        </div>
        <div class="vc-foot">
          <div><div class="k">Colação</div><div class="v">${esc(fmtDate(c.dataColacao))}</div></div>
          <div><div class="k">Registro</div><div class="v">${esc(c.numeroRegistro || '—')}</div></div>
          <div><div class="k">Grau</div><div class="v">${esc(c.grau || '—')}</div></div>
        </div>
        <div class="vc-actions">
          <button type="button" class="act primary" data-pdf="${esc(e.id)}">Ver PDF</button>
          <button type="button" class="act" data-present="${esc(e.id)}">Apresentar</button>
          <button type="button" class="act" data-open="${esc(e.id)}">Detalhes</button>
        </div>
        ${stamp}
      </article>`;
  }
  if (isDpi(e)) {
    return `
      <article class="vc" data-open="${esc(e.id)}" aria-label="Credencial Acadêmica de ${esc(c.nomeCompleto)}">
        <div class="vc-band">
          <img src="dpi-logo.svg" alt="" />
          <div>
            <div class="inst">${esc(UNIVERSIDADE)}</div>
            <div class="kind">Credencial Acadêmica</div>
          </div>
          <div class="sp"></div>
          ${statusPill(e)}
        </div>
        <div class="vc-body">
          <div class="avatar" aria-hidden="true">${esc(iniciais(c.nomeCompleto))}</div>
          <div>
            <div class="vc-name">${esc(c.nomeCompleto || 'Titular')}</div>
            <div class="vc-course">${esc(c.curso || '')}${c.grau ? ' · ' + esc(c.grau) : ''}</div>
          </div>
        </div>
        <div class="vc-foot">
          <div><div class="k">Matrícula</div><div class="v">${esc(c.matricula || '—')}</div></div>
          <div><div class="k">Válida até</div><div class="v">${esc(fmtDate(c.validoAte))}</div></div>
          <div><div class="k">CR</div><div class="v">${esc(fmtNum(c.coeficienteRendimento, 2))}</div></div>
        </div>
        <div class="vc-actions">
          <button type="button" class="act primary" data-present="${esc(e.id)}">Apresentar</button>
          <button type="button" class="act" data-open="${esc(e.id)}">Detalhes</button>
        </div>
        ${stamp}
      </article>`;
  }
  // Credencial de outro emissor (ex.: testes antigos do console técnico)
  const kind = (e.types || []).filter((t) => t !== 'VerifiableCredential')[0] || 'Credencial';
  return `
    <article class="vc generic" data-open="${esc(e.id)}">
      <div class="vc-band">
        <div>
          <div class="inst">${esc(e.issuerName || shortDid(e.issuerDid))}</div>
          <div class="kind">${esc(kind)}</div>
        </div>
        <div class="sp"></div>
        ${statusPill(e)}
      </div>
      <div class="vc-body">
        <div class="avatar" aria-hidden="true">${esc(iniciais(c.nomeCompleto || c.name))}</div>
        <div>
          <div class="vc-name">${esc(c.nomeCompleto || c.name || 'Titular')}</div>
          <div class="vc-course">${esc(c.curso || '')}</div>
        </div>
      </div>
      <div class="vc-actions">
        <button type="button" class="act primary" data-present="${esc(e.id)}">Apresentar</button>
        <button type="button" class="act" data-open="${esc(e.id)}">Detalhes</button>
      </div>
      ${stamp}
    </article>`;
}

function render() {
  const list = loadCreds();
  $('empty').style.display = list.length ? 'none' : 'block';
  $('cards-title').style.display = list.length ? 'block' : 'none';
  // Credenciais da DPI primeiro.
  list.sort((a, b) => Number(isDpi(b)) - Number(isDpi(a)));
  $('cards').innerHTML = list.map(cardHtml).join('');
}

// ---------------------------------------------------------------------------
// Detalhe legível da credencial
// ---------------------------------------------------------------------------
let detailId = null;

function rowsHtml(keys, claims) {
  return keys.filter((k) => claims[k] !== undefined)
    .map((k) => `<div class="d-row"><span class="k">${esc(labelFor(k))}</span><span class="v">${esc(fmtValue(k, claims[k]))}</span></div>`)
    .join('');
}

function historicoHtml(c) {
  if (!Array.isArray(c.periodos)) return '';
  const per = c.periodos.map((p) => `
    <div class="per-title">Período ${esc(p.periodo)}</div>
    ${(p.disciplinas || []).map((d) => `
      <div class="disc">
        <span class="n">${esc(d.nome)} <span class="mono" style="color:var(--muted)">${esc(d.codigo)} · ${esc(d.cargaHoraria)}h</span></span>
        <span class="nota">${esc(fmtNum(d.nota))}</span>
        <span class="pill ${esc(d.situacao)}">${esc(d.situacao)}</span>
      </div>`).join('')}`).join('');
  return `
    <div class="d-section">
      <h3>Histórico escolar</h3>
      ${typeof c.coeficienteRendimento === 'number' ? `<div class="cr">Coeficiente de rendimento <b>${esc(fmtNum(c.coeficienteRendimento, 2))}</b></div>` : ''}
      ${per}
    </div>`;
}

function openDetail(id) {
  const e = loadCreds().find((c) => c.id === id);
  if (!e) return;
  detailId = id;
  const c = e.claims || {};
  const dip = isDiploma(e);
  const pessoais = rowsHtml(['nomeCompleto', 'cpf', 'dataNascimento', 'email'], c);
  const vinculo = dip
    ? rowsHtml(['instituicao', 'curso', 'grau', 'titulo', 'matricula', 'dataIngresso', 'dataConclusao', 'dataColacao', 'numeroRegistro', 'local', 'reitor', 'secretarioAcademico'], c)
    : rowsHtml(['matricula', 'curso', 'grau', 'situacaoMatricula', 'periodoAtual', 'dataIngresso', 'validoAte'], c);
  const known = new Set([...Object.keys(LABELS)]);
  const outros = Object.keys(c).filter((k) => !known.has(k));
  const pdfActions = dip ? `
    <div class="d-actions">
      <button type="button" class="btn" data-pdf-open="${esc(e.id)}">Ver PDF</button>
      <button type="button" class="btn ghost" data-pdf-download="${esc(e.id)}">Baixar PDF</button>
    </div>
    <div class="d-actions" style="margin-top:-6px">
      <button type="button" class="btn ghost" data-pdf-open-en="${esc(e.id)}" title="Versão internacional, em inglês">Ver PDF (EN)</button>
      <button type="button" class="btn ghost" data-pdf-download-en="${esc(e.id)}" title="Versão internacional, em inglês">Baixar PDF (EN)</button>
    </div>
    <div class="note" style="font-size:12px;color:var(--muted);margin:-6px 0 12px">
      O PDF é gerado pela universidade a partir desta credencial. A prova de autenticidade é a credencial
      assinada que está na carteira, não o arquivo.
    </div>` : '';
  const sigTxt = e.signatureOk === true ? '<span class="pill ok">Conferida pela carteira</span>'
    : e.signatureOk === false ? '<span class="pill bad">Não confere</span>'
      : '<span class="pill warn">Não conferida</span>';
  const stTxt = e.status === 'REVOKED' ? '<span class="pill bad">Revogada pelo emissor</span>'
    : isExpired(e) ? '<span class="pill bad">Expirada</span>' : '<span class="pill ok">Válida</span>';

  $('detail-title').textContent = dip ? 'Diploma' : isDpi(e) ? 'Credencial Acadêmica' : 'Credencial';
  $('detail-body').innerHTML = `
    ${e.status === 'REVOKED' ? '<div class="alert bad">A universidade revogou esta credencial. Verificadores vão recusá-la.</div>' : ''}
    ${pdfActions}
    ${!e.status || e.status !== 'REVOKED' ? (isExpired(e) ? '<div class="alert bad">Esta credencial passou da validade. Peça uma nova na Secretaria Acadêmica.</div>' : '') : ''}
    ${pessoais ? `<div class="d-section"><h3>Dados pessoais</h3>${pessoais}</div>` : ''}
    ${vinculo ? `<div class="d-section"><h3>${dip ? 'Diploma' : 'Vínculo'}</h3>${vinculo}</div>` : ''}
    ${historicoHtml(c)}
    ${outros.length ? `<div class="d-section"><h3>Outros dados</h3>${rowsHtml(outros, c)}</div>` : ''}
    <div class="d-section">
      <h3>Verificação</h3>
      <div class="d-row"><span class="k">Emissor</span><span class="v">${esc(e.issuerName || '—')}</span></div>
      <div class="d-row"><span class="k">Assinatura</span><span class="v">${sigTxt}</span></div>
      <div class="d-row"><span class="k">Situação</span><span class="v">${stTxt}</span></div>
      <div class="d-row"><span class="k">Emitida em</span><span class="v">${esc(e.issuedAt ? I18N.dateTime(e.issuedAt) : '—')}</span></div>
      <div class="d-row"><span class="k">Formato</span><span class="v">${esc(e.format)}${e.disclosureNames ? ' · ' + e.disclosureNames.length + ' campos revelados separadamente' : ' · sem seleção de campos'}</span></div>
      <details class="tech">
        <summary>Detalhes técnicos</summary>
        <div class="d-row"><span class="k">DID do emissor</span><span class="v mono">${esc(e.issuerDid)}</span></div>
        <div class="d-row"><span class="k">Id da credencial</span><span class="v mono">${esc(e.id)}</span></div>
        <div class="d-row"><span class="k">Seu DID (titular)</span><span class="v mono">${esc(shortDid(e.holderDid))}</span></div>
        <div class="raw mono">${esc(typeof e.raw === 'string' ? e.raw : JSON.stringify(e.raw, null, 2))}</div>
      </details>
    </div>`;
  $('detail-backdrop').classList.add('open');
}

// ---------------------------------------------------------------------------
// Câmera + jsQR
// ---------------------------------------------------------------------------
let scanStream = null;
let scanRAF = null;
const scanCanvas = document.createElement('canvas');

async function startScan() {
  const video = $('scan-video');
  try {
    scanStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
  } catch (err) {
    $('scan-hint').textContent = 'Não foi possível acessar a câmera (' + err.message + '). Use "Colar código".';
    return;
  }
  video.srcObject = scanStream;
  await video.play();
  const ctx = scanCanvas.getContext('2d', { willReadFrequently: true });
  const tick = () => {
    if (!scanStream) return;
    if (video.readyState === video.HAVE_ENOUGH_DATA) {
      scanCanvas.width = video.videoWidth;
      scanCanvas.height = video.videoHeight;
      ctx.drawImage(video, 0, 0, scanCanvas.width, scanCanvas.height);
      const img = ctx.getImageData(0, 0, scanCanvas.width, scanCanvas.height);
      const result = window.jsQR ? window.jsQR(img.data, img.width, img.height) : null;
      if (result && result.data) {
        stopScan();
        handleScanned(result.data);
        return;
      }
    }
    scanRAF = requestAnimationFrame(tick);
  };
  scanRAF = requestAnimationFrame(tick);
}
function stopScan() {
  if (scanRAF) cancelAnimationFrame(scanRAF);
  scanRAF = null;
  if (scanStream) { scanStream.getTracks().forEach((t) => t.stop()); scanStream = null; }
}

// ---------------------------------------------------------------------------
// Apresentar credencial (OID4VP)
// ---------------------------------------------------------------------------
function isPresentationRequest(raw) {
  const s = (raw || '').trim();
  return s.startsWith('openid4vp://') || s.includes('/vp/request-object/');
}

async function parsePresentationRequest(raw) {
  raw = raw.trim();
  let requestUri = raw;
  if (raw.startsWith('openid4vp://')) requestUri = new URLSearchParams(raw.substring(raw.indexOf('?') + 1)).get('request_uri');
  if (!requestUri) throw new Error('Pedido sem endereço (request_uri).');
  let fetchUrl = requestUri;
  if (!DIRECT) {
    const m = requestUri.match(/^https?:\/\/[^/]+(\/vp\/request-object\/.+)$/);
    if (m) fetchUrl = OID4VC_BASE + m[1];
  }
  const reqObj = await httpJson(fetchUrl);
  if (typeof reqObj === 'string') throw new Error('Pedidos assinados ainda não são suportados nesta POC.');
  return reqObj;
}

// Campos da parte assinada do SD-JWT (não são revelações opcionais: sempre
// viajam com a credencial). Um verificador pode pedi-los, por exemplo o emissor
// (iss) para conferir a origem e o id (jti) para consultar revogação.
const SIGNED_CLAIMS = ['iss', 'jti', 'vct', 'iat', 'sub'];

// Nome do campo pedido no DCQL: ["situacaoMatricula"] ou
// ["credentialSubject","situacaoMatricula"] -> "situacaoMatricula".
function claimName(path) {
  const p = (path || []).slice();
  if (p[0] === 'credentialSubject') p.shift();
  return p[0];
}

// Encontra uma credencial guardada que atenda ao pedido. Prefere uma válida.
function matchCredential(reqObj, preferredId) {
  const queries = (reqObj.dcql_query && reqObj.dcql_query.credentials) || [];
  const creds = loadCreds().filter((e) => e.holderPrivateJwk);
  for (const cq of queries) {
    const wantSd = SD_JWT_FORMATS.includes(cq.format);
    const names = (cq.claims || []).map((c) => claimName(c.path)).filter(Boolean);
    const candidates = creds.filter((e) => {
      if (wantSd) {
        if (e.format !== 'vc+sd-jwt') return false;
        const vcts = cq.meta && cq.meta.vct_values;
        if (Array.isArray(vcts) && !vcts.includes(e.vct)) return false;
        return names.every((n) => e.disclosureNames.includes(n) || SIGNED_CLAIMS.includes(n));
      }
      if (e.format === 'vc+sd-jwt') return false;
      const tv = cq.meta && cq.meta.type_values;
      if (Array.isArray(tv) && !tv.some((set) => set.every((t) => e.types.includes(t)))) return false;
      return names.every((n) => e.claims[n] !== undefined);
    });
    if (!candidates.length) continue;
    const valid = (e) => e.status !== 'REVOKED' && !isExpired(e);
    const entry = candidates.find((e) => e.id === preferredId && valid(e))
      || candidates.find(valid)
      || candidates.find((e) => e.id === preferredId)
      || candidates[0];
    // Sem campos pedidos = o verificador quer a credencial toda.
    const requested = names.length ? names : (entry.disclosureNames || Object.keys(entry.claims));
    return { entry, queryId: cq.id, requested, sd: wantSd };
  }
  return null;
}

// SD-JWT + Key Binding: só as revelações escolhidas, e uma prova do titular
// amarrada a este pedido (nonce), a este verificador (aud) e a exatamente
// estas revelações (sd_hash).
async function buildSdJwtPresentation(entry, names, reqObj) {
  const parsed = parseSdJwt(entry.raw);
  const selected = parsed.disclosures.filter((d) => names.includes(d.name)).map((d) => d.raw);
  const base = [parsed.issuerJwt, ...selected, ''].join('~');
  const priv = await importHolderPrivateKey(entry.holderPrivateJwk);
  const kb = await signES256(priv, { typ: 'kb+jwt', alg: 'ES256' }, {
    iat: Math.floor(Date.now() / 1000),
    aud: reqObj.client_id,
    nonce: reqObj.nonce,
    sd_hash: await sha256b64url(base),
  });
  return base + kb;
}

// ldp_vc: a credencial vai inteira dentro de uma VP assinada pelo titular.
async function buildLdpPresentation(entry, reqObj) {
  const priv = await importHolderPrivateKey(entry.holderPrivateJwk);
  return signES256(priv, { typ: 'JWT', alg: 'ES256', kid: entry.holderDid + '#0', jwk: entry.holderPublicJwk }, {
    iss: entry.holderDid,
    aud: reqObj.client_id,
    nonce: reqObj.nonce,
    vp: { '@context': ['https://www.w3.org/2018/credentials/v1'], type: ['VerifiablePresentation'], verifiableCredential: [entry.raw] },
  });
}

let pending = null; // { reqObj, match }

async function onPresentationRequest(raw, preferredId) {
  showBusy('Lendo o pedido de verificação…');
  try {
    const reqObj = await parsePresentationRequest(raw);
    const match = matchCredential(reqObj, preferredId);
    if (!match) throw new Error('Nenhuma credencial da carteira atende a este pedido.');
    pending = { reqObj, match };
    closeSheet();
    showConsent(reqObj, match);
  } catch (err) {
    toast('Falha: ' + err.message, 'err');
    hideBusy();
    selectMode('paste');
  }
}

function verifierLabel(clientId) {
  const id = clientId || '';
  if (id.startsWith('redirect_uri:')) {
    try { return new URL(id.slice('redirect_uri:'.length)).host; } catch (_) { return id; }
  }
  return id;
}

function showConsent(reqObj, match) {
  const e = match.entry;
  const c = e.claims;
  $('consent-verifier').textContent = verifierLabel(reqObj.client_id);
  $('consent-verifier-sub').textContent = 'quer verificar sua credencial · identidade do verificador não confirmada';

  const alerts = [];
  if (e.status === 'REVOKED') alerts.push('<div class="alert bad">Esta credencial foi revogada pela universidade. O verificador deve recusá-la.</div>');
  else if (isExpired(e)) alerts.push('<div class="alert bad">Esta credencial está vencida. O verificador deve recusá-la.</div>');
  if (!match.sd) alerts.push('<div class="alert warn">Este formato de credencial não permite escolher campos: o verificador receberá a credencial inteira, mesmo que só exiba o que pediu.</div>');
  $('consent-alerts').innerHTML = alerts.join('');

  const shareNames = match.sd ? match.requested : Object.keys(c);
  // Campos da parte assinada ganham rótulo e valor legíveis.
  const signedView = {
    iss: ['Emissor', e.issuerName || shortDid(e.issuerDid)],
    jti: ['Identificador da credencial', shortDid(e.id)],
    vct: ['Tipo de credencial', isDpi(e) ? 'Credencial Acadêmica' : e.vct],
    iat: ['Data de emissão', e.issuedAt ? I18N.dateLocal(e.issuedAt) : '—'],
    sub: ['Seu identificador de titular', shortDid(e.subjectDid || e.holderDid)],
  };
  $('consent-share').innerHTML = shareNames.map((k) => {
    const [label, value] = match.sd && signedView[k] ? signedView[k] : [labelFor(k), fmtValue(k, c[k])];
    return `<div class="c-row"><span>${esc(label)}</span><span class="v">${esc(value)}</span></div>`;
  }).join('');

  const keep = match.sd ? e.disclosureNames.filter((n) => !match.requested.includes(n)) : [];
  $('consent-keep-wrap').style.display = keep.length ? 'block' : 'none';
  $('consent-keep').innerHTML = keep.map((k) => `<span class="chip">${esc(labelFor(k))}</span>`).join('');

  $('consent-note').textContent = match.sd
    ? 'Também vão junto, sempre: o emissor (Universidade DPI), o identificador da credencial e sua chave de titular, que prova que a credencial é sua.'
    : '';
  $('consent-backdrop').classList.add('open');
}

async function confirmPresentation() {
  if (!pending) return;
  const { reqObj, match } = pending;
  pending = null;
  $('consent-backdrop').classList.remove('open');
  $('sheet-backdrop').classList.add('open');
  showBusy('Enviando ao verificador…');
  try {
    const presentation = match.sd
      ? await buildSdJwtPresentation(match.entry, match.requested, reqObj)
      : await buildLdpPresentation(match.entry, reqObj);
    await httpJson(OID4VC_BASE + '/vp/response', {
      method: 'POST',
      body: { state: reqObj.state, vp_token: { [match.queryId]: [presentation] } },
    });
    closeSheet();
    toast('Credencial apresentada.', 'ok');
  } catch (err) {
    hideBusy();
    closeSheet();
    toast('O verificador recusou: ' + err.message, 'err');
  }
}

// ---------------------------------------------------------------------------
// Bottom sheet de leitura (receber / apresentar)
// ---------------------------------------------------------------------------
let sheetMode = 'receive';
let presentFor = null; // id da credencial escolhida no cartão

function applySheetTexts() {
  if (sheetMode === 'present') {
    $('sheet-title').textContent = 'Apresentar credencial';
    $('sheet-desc').textContent = 'Escaneie o QR do verificador (restaurante, empresa…).';
  } else {
    $('sheet-title').textContent = 'Adicionar credencial';
    $('sheet-desc').textContent = 'Escaneie o QR exibido pela Secretaria Acadêmica.';
  }
}
function openSheet(mode, credId) {
  sheetMode = mode;
  presentFor = credId || null;
  applySheetTexts();
  $('offer-input').value = '';
  $('sheet-backdrop').classList.add('open');
  selectMode('scan');
}
function closeSheet() {
  $('sheet-backdrop').classList.remove('open');
  hideBusy();
  stopScan();
}
function showBusy(text) {
  $('busy-text').textContent = text;
  $('busy').classList.add('on');
  $('paste-wrap').style.display = 'none';
  $('scan-wrap').classList.remove('on');
  stopScan();
}
function hideBusy() { $('busy').classList.remove('on'); }
function selectMode(mode) {
  const scanOn = mode === 'scan';
  $('seg-scan').classList.toggle('active', scanOn);
  $('seg-paste').classList.toggle('active', !scanOn);
  $('scan-wrap').classList.toggle('on', scanOn);
  $('paste-wrap').style.display = scanOn ? 'none' : 'block';
  hideBusy();
  if (scanOn) {
    $('scan-hint').textContent = sheetMode === 'present' ? 'Aponte a câmera para o QR do verificador.' : 'Aponte a câmera para o QR da Secretaria.';
    startScan();
  } else {
    stopScan();
  }
}

// O roteamento é pelo tipo do QR, não pelo botão usado: um QR de verificação
// lido em "Adicionar" também abre o consentimento, e vice-versa.
async function handleScanned(raw) {
  if (isPresentationRequest(raw)) return onPresentationRequest(raw, presentFor);
  showBusy('Recebendo a credencial…');
  try {
    const entry = await receiveCredential(raw, (msg) => { $('busy-text').textContent = msg; });
    saveCred(entry);
    render();
    closeSheet();
    toast(isDpi(entry) ? 'Credencial Acadêmica guardada na carteira.' : 'Credencial guardada na carteira.', 'ok');
  } catch (err) {
    hideBusy();
    toast('Falha: ' + err.message, 'err');
    selectMode('paste');
  }
}

// ---------------------------------------------------------------------------
// Eventos
// ---------------------------------------------------------------------------
$('fab').addEventListener('click', () => openSheet('receive'));
$('sheet-close').addEventListener('click', closeSheet);
$('seg-scan').addEventListener('click', () => selectMode('scan'));
$('seg-paste').addEventListener('click', () => selectMode('paste'));
$('scan-stop').addEventListener('click', stopScan);
$('paste-go').addEventListener('click', () => {
  const raw = $('offer-input').value;
  if (!raw.trim()) { toast('Cole o código primeiro.', 'err'); return; }
  handleScanned(raw);
});
$('consent-approve').addEventListener('click', confirmPresentation);
$('consent-deny').addEventListener('click', () => {
  pending = null;
  $('consent-backdrop').classList.remove('open');
  toast('Você recusou o compartilhamento.');
});
$('detail-close').addEventListener('click', () => $('detail-backdrop').classList.remove('open'));
$('detail-body').addEventListener('click', (e) => {
  const open = e.target.closest('[data-pdf-open]');
  if (open) { openDiplomaPdf(open.dataset.pdfOpen, false); return; }
  const dl = e.target.closest('[data-pdf-download]');
  if (dl) { openDiplomaPdf(dl.dataset.pdfDownload, true); return; }
  const openEn = e.target.closest('[data-pdf-open-en]');
  if (openEn) { openDiplomaPdf(openEn.dataset.pdfOpenEn, false, 'en'); return; }
  const dlEn = e.target.closest('[data-pdf-download-en]');
  if (dlEn) openDiplomaPdf(dlEn.dataset.pdfDownloadEn, true, 'en');
});
$('detail-remove').addEventListener('click', () => {
  if (!detailId) return;
  if (!confirm(t('Remover esta credencial do aparelho? Ela continua válida na universidade; você pode pedir outra depois.'))) return;
  removeCred(detailId);
  $('detail-backdrop').classList.remove('open');
  render();
});

$('cards').addEventListener('click', (e) => {
  const pdf = e.target.closest('[data-pdf]');
  if (pdf) { e.stopPropagation(); openDiplomaPdf(pdf.dataset.pdf, false); return; }
  const pres = e.target.closest('[data-present]');
  if (pres) { e.stopPropagation(); openSheet('present', pres.dataset.present); return; }
  const open = e.target.closest('[data-open]');
  if (open) openDetail(open.dataset.open);
});
for (const id of ['sheet-backdrop', 'detail-backdrop', 'consent-backdrop']) {
  $(id).addEventListener('click', (e) => {
    if (e.target !== $(id)) return;
    if (id === 'sheet-backdrop') closeSheet();
    else $(id).classList.remove('open');
    if (id === 'consent-backdrop') pending = null;
  });
}

function tickClock() {
  $('clock').textContent = I18N.time(new Date(), { hour: '2-digit', minute: '2-digit' });
}
tickClock();
setInterval(tickClock, 30000);

// Atalhos de teste: ?offer=<qr> (da Secretaria) ou ?request=<qr> (do verificador)
(function autoOpen() {
  const req = params.get('request');
  const off = params.get('offer');
  if (req || off) {
    $('sheet-backdrop').classList.add('open');
    handleScanned(req || off);
  }
})();

render();
refreshStatuses();
