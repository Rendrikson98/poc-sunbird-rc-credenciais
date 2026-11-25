/* APP do Sistema Nacional de Educação: carteira web do aluno (POC).
 * As credenciais ficam no localStorage deste navegador, com a chave do titular.
 * O resgate é por CPF + data de nascimento (verificação simulada) e usa OID4VCI de verdade:
 * oferta -> token -> prova de posse -> credencial -> conferência de assinatura. */
'use strict';

const OID4VC_BASE = '/api/oid4vc';
const IDENTITY_BASE = '/api/identity';
const CREDENTIAL_BASE = '/api/credential';
const LS_KEY = 'ge-jornada-creds';
const EMISSOR = 'Sistema de Gestão Escolar';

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
function b64urlJson(obj) { return b64url(new TextEncoder().encode(JSON.stringify(obj))); }
function b64urlToText(s) {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
  const bin = atob(b64);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}
async function sha256b64url(text) {
  return b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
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
    const detalhe = data && (data.message || data.error) ? data.message || data.error : `HTTP ${res.status}`;
    throw new Error(typeof detalhe === 'string' ? detalhe : JSON.stringify(detalhe));
  }
  return data;
}
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let toastTimer;
function toast(msg, tipo) {
  const t = $('toast');
  t.textContent = msg;
  t.className = 'toast show ' + (tipo || '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = 'toast ' + (tipo || ''); }, 3500);
}
function fmtData(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : (iso || '—');
}
function fmtDataHora(iso) {
  const d = new Date(iso);
  return isNaN(d) ? '—' : d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
}
const fmtCpf = (c) => String(c || '').replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4');
const curto = (d) => { const s = String(d || ''); return s.length > 30 ? s.slice(0, 18) + '…' + s.slice(-6) : s || '—'; };

// ---------------------------------------------------------------------------
// Chaves do titular (ES256) e prova de posse
// ---------------------------------------------------------------------------
async function genHolderKey() {
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const pub = await crypto.subtle.exportKey('jwk', kp.publicKey);
  const publicJwk = { kty: pub.kty, crv: pub.crv, x: pub.x, y: pub.y };
  const privateJwk = await crypto.subtle.exportKey('jwk', kp.privateKey);
  return { privateKey: kp.privateKey, publicJwk, privateJwk };
}
const didJwkFromPublic = (publicJwk) => 'did:jwk:' + b64url(new TextEncoder().encode(JSON.stringify(publicJwk)));
async function signES256(privateKey, header, payload) {
  const input = b64urlJson(header) + '.' + b64urlJson(payload);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, new TextEncoder().encode(input));
  return input + '.' + b64url(sig);
}

// ---------------------------------------------------------------------------
// SD-JWT: leitura e conferência
// ---------------------------------------------------------------------------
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
async function checkDisclosures(parsed) {
  const sd = parsed.payload._sd || [];
  for (const d of parsed.disclosures) if (!sd.includes(await sha256b64url(d.raw))) return false;
  return true;
}
// true/false, ou null quando não foi possível consultar o DID do emissor.
async function verifyIssuerSignature(parsed) {
  let doc;
  try { doc = await httpJson(IDENTITY_BASE + '/did/resolve/' + encodeURIComponent(parsed.payload.iss)); } catch (_) { return null; }
  const vm = (doc.verificationMethod || []).find((m) => m.publicKeyJwk && (!parsed.header.kid || m.id === parsed.header.kid));
  if (!vm) return false;
  try {
    const { kty, crv, x, y } = vm.publicKeyJwk;
    const key = await crypto.subtle.importKey('jwk', { kty, crv, x, y }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    const [h, p, s] = parsed.issuerJwt.split('.');
    const sigBin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
    const sig = Uint8Array.from(sigBin, (c) => c.charCodeAt(0));
    return await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, sig, new TextEncoder().encode(h + '.' + p));
  } catch (_) { return false; }
}
async function resolveIssuerName(did) {
  if (!did) return null;
  try {
    const doc = await httpJson(IDENTITY_BASE + '/did/resolve/' + encodeURIComponent(did));
    return (doc.alsoKnownAs && doc.alsoKnownAs[0]) || null;
  } catch (_) { return null; }
}

// ---------------------------------------------------------------------------
// Armazenamento da carteira
// ---------------------------------------------------------------------------
function entryFromRaw(raw, format) {
  if (typeof raw === 'string' && raw.includes('~')) {
    const parsed = parseSdJwt(raw);
    const claims = {};
    for (const d of parsed.disclosures) claims[d.name] = d.value;
    return {
      id: parsed.payload.jti || 'cred-' + Date.now(), format: 'vc+sd-jwt', raw, claims,
      disclosureNames: parsed.disclosures.map((d) => d.name), issuerDid: parsed.payload.iss, vct: parsed.payload.vct, types: [],
      subjectDid: parsed.payload.sub,
      issuedAt: parsed.payload.iat ? new Date(parsed.payload.iat * 1000).toISOString() : null,
    };
  }
  const cred = raw || {};
  const subj = { ...(cred.credentialSubject || {}) };
  delete subj.id;
  return {
    id: cred.id || 'cred-' + Date.now(), format: format || 'ldp_vc', raw: cred, claims: subj, disclosureNames: null,
    types: Array.isArray(cred.type) ? cred.type : [cred.type].filter(Boolean), subjectDid: cred.credentialSubject && cred.credentialSubject.id,
    issuerDid: (cred.issuer && cred.issuer.id) || cred.issuer, issuedAt: cred.issuanceDate || null,
  };
}
function loadCreds() {
  try { return JSON.parse(localStorage.getItem(LS_KEY) || '[]'); } catch (_) { return []; }
}
const saveAll = (list) => localStorage.setItem(LS_KEY, JSON.stringify(list.slice(0, 50)));
// A escola mantém uma única credencial vigente por tipo e matrícula: uma cópia mais antiga do
// mesmo tipo e da mesma matrícula foi substituída (e revogada), então sai da carteira.
const mesmaMatricula = (a, b) => a.format === b.format && !!(a.claims && b.claims)
  && a.claims.numeroMatricula && a.claims.numeroMatricula === b.claims.numeroMatricula;
function saveCred(entry) {
  const antes = loadCreds();
  const fica = antes.filter((c) => c.id !== entry.id && !(entry.emissaoId && c.emissaoId === entry.emissaoId) && !mesmaMatricula(c, entry));
  const substituidas = antes.filter((c) => c.id !== entry.id && !fica.includes(c)).length;
  fica.unshift(entry);
  saveAll(fica);
  return substituidas;
}
const removeCred = (id) => saveAll(loadCreds().filter((c) => c.id !== id));
const tipoGe = (e) => (e.format === 'vc+sd-jwt' ? 'escolar' : 'certificado');
const TITULO = { escolar: 'Credencial Escolar', certificado: 'Certificado de Conclusão' };

function expirada(e) {
  const v = e.claims && e.claims.validoAte;
  return typeof v === 'string' && new Date(v + 'T23:59:59') < new Date();
}

// ---------------------------------------------------------------------------
// Receber credencial (OID4VCI)
// ---------------------------------------------------------------------------
async function parseOffer(raw) {
  raw = (raw || '').trim();
  if (!raw) throw new Error('Oferta vazia.');
  let uri = null; let inline = null;
  if (raw.startsWith('openid-credential-offer://')) {
    const sp = new URLSearchParams(raw.substring(raw.indexOf('?') + 1));
    if (sp.get('credential_offer_uri')) uri = sp.get('credential_offer_uri');
    else if (sp.get('credential_offer')) inline = JSON.parse(sp.get('credential_offer'));
  } else if (raw.startsWith('http')) uri = raw;
  else { try { inline = JSON.parse(raw); } catch (_) { throw new Error('Oferta não reconhecida.'); } }
  if (inline) return inline;
  const m = uri.match(/^https?:\/\/[^/]+(\/oid4vc\/offer\/.+)$/);
  return httpJson(m ? OID4VC_BASE + m[1] : uri);
}

// Mensagens de erro da emissão em linguagem do aluno.
function erroDoResgate(err) {
  const m = String((err && err.message) || err || '');
  if (/bad or used code|offer expired|not found or expired/i.test(m)) {
    return 'Este QR code ou link já foi usado ou expirou (vale uma única vez, por 10 minutos). Se a credencial ainda não está na carteira, peça à escola um novo QR code.';
  }
  return m;
}
// Web Crypto (chave do titular) só existe em HTTPS ou localhost.
function exigirContextoSeguro() {
  if (!window.isSecureContext || !window.crypto || !crypto.subtle) {
    throw new Error(`A carteira precisa ser aberta por HTTPS ou localhost para gerar a chave do aluno (endereço atual: ${location.origin}). Abra o link por um túnel HTTPS ou em localhost: este QR code continua valendo.`);
  }
}

async function receiveCredential(rawOffer, onStep) {
  exigirContextoSeguro();
  onStep('Lendo a oferta…');
  const offer = await parseOffer(rawOffer);
  const preauth = (offer.grants || {})['urn:ietf:params:oauth:grant-type:pre-authorized_code'];
  if (!preauth || !preauth['pre-authorized_code']) throw new Error('Oferta sem código pré-autorizado.');

  // A chave é gerada antes do token: o código pré-autorizado é de uso único, e uma falha
  // local depois de trocá-lo deixaria o QR inutilizado.
  onStep('Gerando a chave do titular…');
  const { privateKey, publicJwk, privateJwk } = await genHolderKey();

  onStep('Obtendo autorização…');
  const tok = await httpJson(OID4VC_BASE + '/oid4vc/token', {
    method: 'POST',
    body: { grant_type: 'urn:ietf:params:oauth:grant-type:pre-authorized_code', 'pre-authorized_code': preauth['pre-authorized_code'] },
  });

  const proof = await signES256(privateKey,
    { typ: 'openid4vci-proof+jwt', alg: 'ES256', jwk: publicJwk },
    { aud: offer.credential_issuer, iat: Math.floor(Date.now() / 1000), nonce: tok.c_nonce });

  onStep('Recebendo a credencial…');
  const resp = await httpJson(OID4VC_BASE + '/oid4vc/credential', {
    method: 'POST', token: tok.access_token, body: { proof: { proof_type: 'jwt', jwt: proof } },
  });
  const raw = resp.credential || resp;
  const entry = entryFromRaw(raw, resp.format);

  let signatureOk = null;
  if (entry.format === 'vc+sd-jwt') {
    onStep('Conferindo a assinatura do emissor…');
    const parsed = parseSdJwt(raw);
    if (!(await checkDisclosures(parsed))) throw new Error('A credencial recebida está inconsistente e foi descartada.');
    signatureOk = await verifyIssuerSignature(parsed);
    if (signatureOk === false) throw new Error('A assinatura do emissor não confere. A credencial foi descartada.');
  }
  onStep('Identificando o emissor…');
  const issuerName = await resolveIssuerName(entry.issuerDid);
  return {
    ...entry, issuerName, signatureOk, status: 'ISSUED',
    holderDid: didJwkFromPublic(publicJwk), holderPublicJwk: publicJwk, holderPrivateJwk: privateJwk,
    receivedAt: new Date().toISOString(),
  };
}

// Situação (revogação): a carteira consulta o emissor pelo id da credencial.
async function refreshStatuses() {
  const ids = loadCreds().map((e) => e.id).filter((id) => id && !id.startsWith('cred-'));
  const situacao = new Map();
  await Promise.all(ids.map(async (id) => {
    try {
      const v = await httpJson(CREDENTIAL_BASE + '/credentials/' + encodeURIComponent(id) + '/verify');
      const st = v.status || (v.checks && v.checks[0] && v.checks[0].revoked === 'NOK' ? 'REVOKED' : 'ISSUED');
      if (st) situacao.set(id, st);
    } catch (_) { /* sem rede: mantém o último status */ }
  }));
  // Relê a carteira: uma credencial pode ter sido recebida durante a consulta, e gravar a
  // lista lida no início a apagaria.
  const list = loadCreds();
  let mudou = false;
  for (const e of list) {
    const st = situacao.get(e.id);
    if (st && st !== e.status) { e.status = st; mudou = true; }
  }
  if (mudou) { saveAll(list); render(); if (abertoId) abrirDetalhe(abertoId); }
}

// ---------------------------------------------------------------------------
// Lista de cartões
// ---------------------------------------------------------------------------
function pilula(e) {
  if (e.status === 'REVOKED') return '<span class="pilula no">Revogada</span>';
  if (expirada(e)) return '<span class="pilula no">Expirada</span>';
  if (e.signatureOk === false) return '<span class="pilula no">Assinatura inválida</span>';
  return '<span class="pilula ok">Válida</span>';
}
const pdfUrl = (e) => '/dados/certificados/' + encodeURIComponent(e.id) + '/pdf';

function cartaoHtml(e) {
  const c = e.claims || {};
  const t = tipoGe(e);
  const inativa = e.status === 'REVOKED' ? 'REVOGADA' : expirada(e) ? 'EXPIRADA' : '';
  const porque = e.status === 'REVOKED' ? 'pela escola' : expirada(e) ? `venceu em ${fmtData(c.validoAte)}` : '';
  const sub = t === 'escolar'
    ? `${esc(c.serie || '')} · ${esc(c.escola || '')}`
    : `Conclusão de ${esc(c.anoLetivoConcluido)} · ${esc(c.serie || '')}`;
  const linha2 = t === 'escolar' ? `Matrícula ${esc(c.numeroMatricula)} · ${esc(c.anoLetivo)}` : `Registro ${esc(c.numeroRegistro)}`;
  const botoes = [];
  if (t === 'certificado' && !inativa) {
    botoes.push(`<a href="${pdfUrl(e)}" target="_blank" rel="noopener" data-parar><button type="button">Ver PDF</button></a>`);
    botoes.push(`<a href="${pdfUrl(e)}" download="certificado-${esc(c.numeroRegistro)}.pdf" data-parar><button type="button">Baixar PDF</button></a>`);
  }
  if (!inativa) botoes.push(`<button type="button" class="apres" data-apresentar="${esc(e.id)}">Apresentar</button>`);
  const acoes = botoes.length ? `<div class="acoes">${botoes.join('')}</div>` : '';
  return `<div class="cartao ${t}" data-id="${esc(e.id)}" tabindex="0" role="button" aria-label="${esc(TITULO[t])}, abrir detalhes">
    <div class="tipo">${esc(TITULO[t])}</div>
    <div class="nome">${esc(c.nomeCompleto)}</div>
    <div class="sub">${sub}</div>
    <div class="rod"><span>${linha2}</span>${pilula(e)}</div>
    ${acoes}
    ${inativa ? `<div class="carimbo"><span>${inativa}<small>${esc(porque)}</small></span></div>` : ''}
  </div>`;
}

function render() {
  const lista = loadCreds();
  $('lista').innerHTML = lista.length
    ? lista.map(cartaoHtml).join('')
    : `<div class="vazio"><div class="ico">🎒</div><p><strong>Sua carteira está vazia.</strong></p><p>Toque em <strong>+</strong> para adicionar a Credencial Escolar ou o Certificado de Conclusão emitidos pela sua escola.</p></div>`;
}

$('lista').addEventListener('click', (ev) => {
  if (ev.target.closest('[data-parar]')) return;
  const ap = ev.target.closest('[data-apresentar]');
  if (ap) { abrirLeitor('apresentar', ap.dataset.apresentar); return; }
  const c = ev.target.closest('.cartao');
  if (c) abrirDetalhe(c.dataset.id);
});
$('lista').addEventListener('keydown', (ev) => {
  if (ev.key !== 'Enter' || ev.target.closest('button')) return;
  const c = ev.target.closest('.cartao');
  if (c) abrirDetalhe(c.dataset.id);
});

// ---------------------------------------------------------------------------
// Detalhe
// ---------------------------------------------------------------------------
let abertoId = null;
const linha = (k, v) => `<div class="linhad"><span class="k">${esc(k)}</span><span class="v">${esc(v)}</span></div>`;

function historicoHtml(c) {
  const h = Array.isArray(c.historico) ? c.historico : [];
  const quando = c.historicoConsolidadoEm ? `<div class="muda" style="font-size:12px">Consolidado em ${esc(fmtDataHora(c.historicoConsolidadoEm))}</div>` : '';
  if (!h.length) return `<div class="bloco"><h3>Histórico escolar</h3><div class="muda">Nenhuma nota registrada até o momento da emissão.</div>${quando}</div>`;
  const anos = [...h].sort((a, b) => b.anoLetivo - a.anoLetivo).map((a) => `
    <div class="ano">${esc(a.anoLetivo)} <small>· ${esc(a.serie || '')} · ${esc(a.escola || '')}</small></div>
    ${(a.disciplinas || []).map((d) => linha(d.disciplina, String(d.nota).replace('.', ','))).join('') || '<div class="muda" style="font-size:13px">Sem notas neste ano.</div>'}`).join('');
  return `<div class="bloco"><h3>Histórico escolar</h3>${anos}${quando}</div>`;
}

function conferenciasHtml(e) {
  const itens = [];
  const nome = e.issuerName;
  itens.push([nome === EMISSOR ? true : nome ? false : null, 'Emissor', nome ? `${nome}` : 'Não foi possível identificar']);
  if (e.format === 'vc+sd-jwt') itens.push([e.signatureOk, 'Assinatura do emissor', e.signatureOk === null ? 'Não conferida' : e.signatureOk ? 'Conferida ao receber' : 'Não confere']);
  else itens.push([null, 'Assinatura do emissor', 'Conferida pelo emissor na validação do QR']);
  itens.push([e.status === 'REVOKED' ? false : e.status ? true : null, 'Situação', e.status === 'REVOKED' ? 'Revogada pelo emissor' : e.status ? 'Não revogada' : 'Ainda não consultada']);
  if (e.claims && e.claims.validoAte) itens.push([!expirada(e), 'Validade', 'até ' + fmtData(e.claims.validoAte)]);
  return `<ul class="conf">${itens.map(([ok, t, d]) => {
    const mk = ok === true ? ['ok', '✓'] : ok === false ? ['no', '✕'] : ['na', '–'];
    return `<li><span class="mk ${mk[0]}">${mk[1]}</span><span><strong>${esc(t)}</strong> <span class="muda">${esc(d)}</span></span></li>`;
  }).join('')}</ul>`;
}

// Explica por que a credencial não vale mais (revogação e validade são coisas diferentes).
function avisoSituacao(e) {
  const c = e.claims || {};
  if (e.status === 'REVOKED') {
    return '<div class="erro" style="margin:0 0 12px">A escola <strong>revogou</strong> esta credencial. Ela não vale mais e os serviços vão recusá-la. Se você recebeu uma nova, pode remover esta.</div>';
  }
  if (expirada(e)) {
    return `<div class="aviso-bloco" style="margin:0 0 12px"><strong>Expirada:</strong> esta credencial valia até ${esc(fmtData(c.validoAte))}, fim do ano letivo ${esc(c.anoLetivo)}. Ela <strong>não foi revogada</strong>, mas passou da validade. Peça à escola a credencial do ano letivo atual.</div>`;
  }
  return '';
}

function abrirDetalhe(id) {
  const e = loadCreds().find((x) => x.id === id);
  if (!e) return;
  abertoId = id;
  const c = e.claims || {};
  const t = tipoGe(e);
  const dados = [
    ['Nome', c.nomeCompleto], ['CPF', fmtCpf(c.cpf)], ['Nascimento', fmtData(c.dataNascimento)],
    ['Escola', c.escola], ['Município / UF', [c.municipio, c.estado].filter(Boolean).join(' / ')],
    ['Etapa', c.etapa], ['Série / ano', c.serie],
    ...(t === 'escolar'
      ? [['Turma', c.turma], ['Turno', c.turno], ['Ano letivo', c.anoLetivo], ['Matrícula', c.numeroMatricula], ['Situação', c.situacaoMatricula], ['Válida até', fmtData(c.validoAte)]]
      : [['Matrícula', c.numeroMatricula], ['Ano letivo concluído', c.anoLetivoConcluido], ['Data de conclusão', fmtData(c.dataConclusao)], ['Registro', c.numeroRegistro]]),
  ].filter(([, v]) => v !== undefined && v !== null && v !== '');
  const pdf = t === 'certificado' && e.status !== 'REVOKED'
    ? `<div class="bloco"><h3>Documento</h3><div style="display:flex;gap:8px"><a style="flex:1;text-decoration:none" href="${pdfUrl(e)}" target="_blank" rel="noopener"><button type="button" class="lar" style="width:100%">Ver PDF</button></a><a style="flex:1;text-decoration:none" href="${pdfUrl(e)}" download="certificado-${esc(c.numeroRegistro)}.pdf"><button type="button" class="sec" style="width:100%">Baixar PDF</button></a></div></div>`
    : '';
  const tecnico = {
    id: e.id, formato: e.format, emissor: e.issuerDid, titular: e.holderDid, recebidaEm: e.receivedAt,
    ...(e.disclosureNames ? { camposComRevelacaoSeletiva: e.disclosureNames } : {}),
  };
  $('detalhe').innerHTML = `
    <div class="barra"><button type="button" class="sec" id="d-voltar">← Voltar</button><strong>${esc(TITULO[t])}</strong><span style="margin-left:auto">${pilula(e)}</span></div>
    <div class="conteudo">
      ${avisoSituacao(e)}
      <div class="bloco" style="margin-top:0"><h3>Dados</h3>${dados.map(([k, v]) => linha(k, v)).join('')}</div>
      ${pdf}
      ${e.status !== 'REVOKED' && !expirada(e) ? '<button type="button" class="lar" id="d-apresentar" style="width:100%;margin-top:12px">Apresentar a um serviço</button>' : ''}
      ${historicoHtml(c)}
      <div class="bloco"><h3>Verificação</h3>${conferenciasHtml(e)}</div>
      <div class="bloco"><details><summary>Detalhes técnicos</summary><pre>${esc(JSON.stringify(tecnico, null, 2))}</pre>
        <div class="muda mono" style="margin-top:6px">emissor: ${esc(curto(e.issuerDid))}</div></details></div>
      <div style="margin-top:14px"><button type="button" class="perigo" id="d-remover" style="width:100%">Remover da carteira</button>
        <p class="muda" style="font-size:12px;text-align:center">Remover apaga só a cópia deste aparelho. A credencial continua registrada no emissor.</p></div>
    </div>`;
  $('detalhe').classList.remove('oculto');
  $('d-voltar').onclick = fecharDetalhe;
  if ($('d-apresentar')) $('d-apresentar').onclick = () => { fecharDetalhe(); abrirLeitor('apresentar', e.id); };
  $('d-remover').onclick = () => {
    if (!confirm('Remover esta credencial da carteira?')) return;
    removeCred(e.id); fecharDetalhe(); render(); toast('Credencial removida da carteira.');
  };
}
function fecharDetalhe() { abertoId = null; $('detalhe').classList.add('oculto'); }

// ---------------------------------------------------------------------------
// Leitor: receber credencial (QR, link, código ou CPF) e apresentar a um serviço
// ---------------------------------------------------------------------------
let modo = 'receber';       // 'receber' | 'apresentar'
let aba = 'scan';           // 'scan' | 'colar' | 'cpf'
let apresentarId = null;    // credencial escolhida no cartão
let acesso = null;          // { cpf, nascimento } só na memória
let pendente = null;        // { reqObj, candidatos, queryId, sd, requested }

const mostrarFolha = () => $('folha-fundo').classList.remove('oculto');
function fecharFolha() { pararCamera(); $('folha-fundo').classList.add('oculto'); acesso = null; pendente = null; }
$('folha-fundo').addEventListener('click', (ev) => { if (ev.target === $('folha-fundo')) fecharFolha(); });
document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && !$('folha-fundo').classList.contains('oculto')) fecharFolha(); });
$('btn-add').addEventListener('click', () => abrirLeitor('receber'));
$('btn-apresentar').addEventListener('click', () => abrirLeitor('apresentar'));

// --- câmera (jsQR) ---
let camStream = null; let camRAF = null;
function pararCamera() {
  if (camRAF) cancelAnimationFrame(camRAF);
  camRAF = null;
  if (camStream) { camStream.getTracks().forEach((t) => t.stop()); camStream = null; }
}
async function iniciarCamera() {
  const video = $('cam-video'); const dica = $('cam-dica');
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { dica.textContent = 'A câmera exige HTTPS ou localhost. Use "Colar código".'; return; }
  try { camStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } }); } catch (err) {
    dica.textContent = 'Não foi possível acessar a câmera (' + err.message + '). Use "Colar código".'; return;
  }
  video.srcObject = camStream; await video.play();
  const cv = document.createElement('canvas'); const ctx = cv.getContext('2d', { willReadFrequently: true });
  const tick = () => {
    if (!camStream) return;
    if (video.readyState === video.HAVE_ENOUGH_DATA) {
      cv.width = video.videoWidth; cv.height = video.videoHeight;
      ctx.drawImage(video, 0, 0, cv.width, cv.height);
      const img = ctx.getImageData(0, 0, cv.width, cv.height);
      const r = window.jsQR ? window.jsQR(img.data, img.width, img.height) : null;
      if (r && r.data) { pararCamera(); tratarCodigo(r.data); return; }
    }
    camRAF = requestAnimationFrame(tick);
  };
  camRAF = requestAnimationFrame(tick);
}

function abrirLeitor(m, credId) {
  modo = m; apresentarId = credId || null; aba = 'scan'; acesso = null;
  mostrarFolha(); renderLeitor();
}

function renderLeitor(erro) {
  pararCamera();
  const abas = modo === 'receber' ? [['scan', 'Escanear QR'], ['colar', 'Colar código ou link'], ['cpf', 'Com CPF']] : [['scan', 'Escanear QR'], ['colar', 'Colar código ou link']];
  const titulo = modo === 'receber' ? 'Adicionar credencial' : 'Apresentar a um serviço';
  const desc = modo === 'receber'
    ? 'Escaneie o QR (ou abra o link) que a escola compartilhou com você.'
    : 'Escaneie o QR do serviço que está pedindo a verificação. Você escolhe os dados antes de enviar.';
  let corpo = '';
  if (aba === 'scan') corpo = `<video id="cam-video" playsinline muted style="width:100%;aspect-ratio:1;object-fit:cover;background:#000;border-radius:14px;margin-top:10px"></video><p class="muda" id="cam-dica" style="text-align:center;font-size:12px;margin:6px 0 0">Aponte a câmera para o QR code.</p>`;
  else if (aba === 'colar') corpo = `<label for="f-codigo">Código ou link</label><textarea id="f-codigo" rows="4" placeholder="openid-credential-offer://… · openid4vp://… · link da escola"></textarea><div class="botoes"><button type="button" id="f-colar-ok">Continuar</button></div>`;
  else corpo = `<form id="f-consulta"><label for="f-cpf">CPF do aluno</label><input id="f-cpf" inputmode="numeric" autocomplete="off" placeholder="000.000.000-00" required />
      <label for="f-nasc">Data de nascimento</label><input id="f-nasc" type="date" required />
      <div class="botoes"><button type="submit">Buscar</button></div></form><p class="muda" style="font-size:11px;margin:10px 0 0">POC: a confirmação por CPF e data de nascimento é simulada.</p>`;
  $('folha').innerHTML = `<h2>${titulo}</h2><p class="muda" style="margin:0 0 8px">${desc}</p>
    <div class="abas">${abas.map(([k, t]) => `<button type="button" class="${k === aba ? 'on' : ''}" data-aba="${k}">${t}</button>`).join('')}</div>
    ${corpo}${erro ? `<div class="erro" role="alert">${esc(erro)}</div>` : ''}
    <div class="botoes"><button type="button" class="sec" id="f-cancelar">Cancelar</button></div>`;
  $('f-cancelar').onclick = fecharFolha;
  $('folha').querySelectorAll('[data-aba]').forEach((b) => { b.onclick = () => { aba = b.dataset.aba; renderLeitor(); }; });
  if (aba === 'scan') iniciarCamera();
  if (aba === 'colar') {
    $('f-codigo').focus();
    $('f-colar-ok').onclick = () => { const v = $('f-codigo').value.trim(); if (!v) return renderLeitor('Cole o código primeiro.'); tratarCodigo(v); };
  }
  if (aba === 'cpf') formCpf();
}

function ocupado(texto) {
  pararCamera();
  $('folha').innerHTML = `<div style="text-align:center;padding:30px 10px"><div class="spin" aria-hidden="true"></div><p id="busy-txt"><strong>${esc(texto)}</strong></p></div>`;
}
const passo = (t) => { const el = $('busy-txt'); if (el) el.innerHTML = `<strong>${esc(t)}</strong>`; };

// Aceita o QR cru, ou o link da escola (…/jornada/?offer=…&emissao=…).
function normalizar(raw) {
  let s = String(raw || '').trim(); let emissao = null; let solicitante = null;
  if (/^https?:\/\//i.test(s)) {
    try {
      const u = new URL(s);
      const p = u.searchParams.get('offer') || u.searchParams.get('request');
      if (p) { emissao = u.searchParams.get('emissao'); solicitante = u.searchParams.get('solicitante'); s = p; }
    } catch (_) { /* segue como veio */ }
  }
  return { raw: s, emissao, solicitante: solicitante ? solicitante.slice(0, 120) : null };
}
const ehPedidoDeApresentacao = (s) => s.startsWith('openid4vp://') || s.includes('/vp/request-object/');

let recebendo = false; // um resgate por vez (o mesmo QR lido duas vezes gastaria o código)
const ofertasUsadas = new Set(); // ofertas já trocadas nesta sessão

async function tratarCodigo(entrada) {
  const { raw, emissao, solicitante } = normalizar(entrada);
  if (ehPedidoDeApresentacao(raw)) return abrirPedido(raw, solicitante);
  if (recebendo) return;
  if (emissao && loadCreds().some((c) => c.emissaoId === emissao)) {
    fecharFolha(); toast('Esta credencial já está na sua carteira.'); return;
  }
  if (ofertasUsadas.has(raw)) { erroNoLeitor('Este QR code já foi lido. Se a credencial não apareceu na carteira, peça à escola um novo QR code.'); return; }
  recebendo = true;
  ocupado('Recebendo a credencial…');
  try {
    const entry = await receiveCredential(raw, (t) => { if (t === 'Obtendo autorização…') ofertasUsadas.add(raw); passo(t); });
    if (emissao) entry.emissaoId = emissao;
    const subst = saveCred(entry);
    render(); fecharFolha();
    toast(subst ? 'Credencial adicionada. Ela substitui a anterior, que a escola revogou.' : 'Credencial adicionada à carteira.');
    refreshStatuses();
  } catch (err) {
    erroNoLeitor('Não foi possível adicionar: ' + erroDoResgate(err));
  } finally { recebendo = false; }
}

// Mostra o erro com a câmera desligada (religá-la releria o mesmo QR e esconderia o erro).
function erroNoLeitor(msg) {
  if (aba === 'scan') aba = 'colar';
  renderLeitor(msg);
}

// --- resgate por CPF + nascimento (lista do que a escola emitiu) ---
function formCpf() {
  $('f-cpf').focus();
  $('f-consulta').onsubmit = async (ev) => {
    ev.preventDefault();
    const cpf = $('f-cpf').value.replace(/\D/g, ''); const nascimento = $('f-nasc').value;
    const btn = ev.submitter; btn.disabled = true; btn.textContent = 'Buscando…';
    try {
      const r = await httpJson('/dados/jornada/consulta', { method: 'POST', body: { cpf, nascimento } });
      acesso = { cpf, nascimento };
      folhaLista(r);
    } catch (err) { renderLeitor(err.message); }
  };
}
function folhaLista(r, erro) {
  const noApp = new Set(loadCreds().map((c) => c.emissaoId).filter(Boolean));
  const itens = r.itens.map((i) => {
    const detalhe = i.tipo === 'escolar' ? `${i.serie} · ${i.escola} · ${i.anoLetivo}` : `Conclusão ${i.anoLetivo} · ${i.serie} · registro ${i.numeroRegistro}`;
    return `<div class="item"><div class="t"><strong>${esc(i.titulo)}</strong><small>${esc(detalhe)}</small>${i.desatualizada ? '<span class="aviso">histórico desatualizado, aguarde reemissão</span>' : ''}</div>
      ${noApp.has(i.id) ? '<span class="pilula ok">Na carteira</span>' : `<button type="button" class="lar" data-resgatar="${esc(i.id)}">Adicionar</button>`}</div>`;
  }).join('');
  $('folha').innerHTML = `<h2>Olá, ${esc(r.nome.split(' ')[0])}</h2><p class="muda" style="margin:0">Credenciais emitidas para você:</p>
    ${itens || '<div class="vazio" style="padding:20px">Nada emitido ainda. Peça à escola ou tente mais tarde.</div>'}
    ${erro ? `<div class="erro" role="alert">${esc(erro)}</div>` : ''}
    <div class="botoes"><button type="button" class="sec" id="f-fechar">Fechar</button></div>`;
  $('f-fechar').onclick = fecharFolha;
  $('folha').querySelectorAll('[data-resgatar]').forEach((b) => { b.onclick = () => resgatar(b, r); });
}
async function resgatar(btn, r) {
  const id = btn.dataset.resgatar;
  document.querySelectorAll('#folha button').forEach((b) => { b.disabled = true; });
  const p = (t) => { btn.textContent = t; };
  try {
    p('Gerando oferta…');
    const oferta = await httpJson(`/dados/jornada/resgates/${encodeURIComponent(id)}/oferta`, { method: 'POST', body: acesso });
    const entry = await receiveCredential(oferta.qr_data, p);
    entry.emissaoId = id;
    const subst = saveCred(entry);
    await httpJson(`/dados/jornada/resgates/${encodeURIComponent(id)}/confirmacao`, { method: 'POST', body: acesso }).catch(() => {});
    render(); fecharFolha();
    toast(subst ? 'Credencial adicionada. Ela substitui a anterior, que a escola revogou.' : 'Credencial adicionada à carteira.');
    refreshStatuses();
  } catch (err) { folhaLista(r, 'Não foi possível adicionar: ' + erroDoResgate(err)); }
}

// ---------------------------------------------------------------------------
// Apresentar a um serviço (OID4VP) com consentimento por campo
// ---------------------------------------------------------------------------
const SIGNED_CLAIMS = ['iss', 'jti', 'vct', 'iat', 'sub'];
const ROTULOS = {
  nomeCompleto: 'Nome completo', cpf: 'CPF', dataNascimento: 'Data de nascimento', numeroMatricula: 'Número da matrícula',
  escola: 'Escola', municipio: 'Município', estado: 'Estado', etapa: 'Etapa', serie: 'Série / ano', turma: 'Turma', turno: 'Turno',
  anoLetivo: 'Ano letivo', situacaoMatricula: 'Situação da matrícula', validoAte: 'Válida até', historico: 'Histórico escolar',
  historicoConsolidadoEm: 'Histórico consolidado em', instituicao: 'Instituição', anoLetivoConcluido: 'Ano letivo concluído',
  dataConclusao: 'Data de conclusão', numeroRegistro: 'Número de registro',
  iss: 'Emissor', jti: 'Identificador da credencial', vct: 'Tipo de credencial', iat: 'Data de emissão', sub: 'Seu identificador de titular',
};
const rotulo = (k) => ROTULOS[k] || k;
function valorLegivel(k, v) {
  if (v === undefined || v === null) return '—';
  if (k === 'historico') return Array.isArray(v) ? `${v.length} ano(s) letivo(s), ${v.reduce((s, a) => s + (a.disciplinas || []).length, 0)} nota(s)` : '—';
  if (k === 'cpf') return fmtCpf(v);
  if (/^(dataNascimento|validoAte|dataConclusao)$/.test(k)) return fmtData(v);
  if (k === 'historicoConsolidadoEm') return fmtDataHora(v);
  if (k === 'situacaoMatricula') return ({ ATIVA: 'Ativa', CONCLUIDA: 'Concluída', TRANSFERIDA: 'Transferida', CANCELADA: 'Cancelada' })[v] || v;
  return typeof v === 'object' ? JSON.stringify(v) : String(v);
}

async function abrirPedido(raw, solicitante) {
  ocupado('Lendo o pedido do serviço…');
  try {
    const reqObj = await lerPedido(raw);
    const m = casar(reqObj, apresentarId);
    if (!m) throw new Error('Nenhuma credencial da sua carteira atende a este pedido.');
    pendente = { reqObj, solicitante, ...m };
    mostrarConsentimento();
  } catch (err) { renderLeitor(err.message); }
}

async function lerPedido(raw) {
  let uri = raw.trim();
  if (uri.startsWith('openid4vp://')) uri = new URLSearchParams(uri.substring(uri.indexOf('?') + 1)).get('request_uri');
  if (!uri) throw new Error('Pedido sem endereço (request_uri).');
  const m = uri.match(/^https?:\/\/[^/]+(\/vp\/request-object\/.+)$/);
  const reqObj = await httpJson(m ? OID4VC_BASE + m[1] : uri);
  if (typeof reqObj === 'string') throw new Error('Pedidos assinados ainda não são suportados nesta POC.');
  return reqObj;
}

function nomeDoCampo(path) {
  const p = (path || []).slice();
  if (p[0] === 'credentialSubject') p.shift();
  return p[0];
}

// Credenciais da carteira que atendem ao pedido (DCQL), válidas primeiro.
function casar(reqObj, preferida) {
  const consultas = (reqObj.dcql_query && reqObj.dcql_query.credentials) || [];
  const todas = loadCreds().filter((e) => e.holderPrivateJwk);
  for (const cq of consultas) {
    const sd = ['vc+sd-jwt', 'dc+sd-jwt'].includes(cq.format);
    const nomes = (cq.claims || []).map((c) => nomeDoCampo(c.path)).filter(Boolean);
    const cands = todas.filter((e) => {
      if (sd) {
        if (e.format !== 'vc+sd-jwt') return false;
        const v = cq.meta && cq.meta.vct_values;
        if (Array.isArray(v) && !v.includes(e.vct)) return false;
        return nomes.every((n) => e.disclosureNames.includes(n) || SIGNED_CLAIMS.includes(n));
      }
      if (e.format === 'vc+sd-jwt') return false;
      const tv = cq.meta && cq.meta.type_values;
      if (Array.isArray(tv) && !tv.some((set) => set.every((t) => (e.types || []).includes(t)))) return false;
      return nomes.every((n) => e.claims[n] !== undefined);
    });
    if (!cands.length) continue;
    const valida = (e) => e.status !== 'REVOKED' && !expirada(e);
    cands.sort((a, b) => (b.id === preferida) - (a.id === preferida) || valida(b) - valida(a));
    return { candidatos: cands, queryId: cq.id, sd, requested: nomes.length ? nomes : null };
  }
  return null;
}

function rotuloVerificador(clientId) {
  const id = clientId || '';
  if (id.startsWith('redirect_uri:')) { try { return new URL(id.slice('redirect_uri:'.length)).host; } catch (_) { return id; } }
  return id || 'Serviço desconhecido';
}

function mostrarConsentimento() {
  const { reqObj, candidatos, sd } = pendente;
  const escolhida = pendente.escolhida || candidatos[0];
  pendente.escolhida = escolhida;
  const e = escolhida; const c = e.claims || {};
  const pedidos = (pendente.requested || (e.disclosureNames || Object.keys(c)));
  const assinados = sd ? pedidos.filter((n) => SIGNED_CLAIMS.includes(n)) : [];
  const opcionais = sd ? pedidos.filter((n) => !SIGNED_CLAIMS.includes(n)) : [];
  const guardados = sd ? (e.disclosureNames || []).filter((n) => !pedidos.includes(n)) : [];
  const alertas = [];
  if (e.status === 'REVOKED') alertas.push('<div class="erro">Esta credencial foi revogada. O serviço deve recusá-la.</div>');
  else if (expirada(e)) alertas.push('<div class="erro">Esta credencial está vencida. O serviço deve recusá-la.</div>');
  if (!sd) alertas.push('<div class="aviso-bloco">Este formato (certificado) não permite escolher campos: o serviço receberá o documento inteiro, mesmo que só exiba parte dele.</div>');
  const visao = { iss: e.issuerName || curto(e.issuerDid), jti: curto(e.id), vct: TITULO[tipoGe(e)], iat: e.issuedAt ? fmtDataHora(e.issuedAt) : '—', sub: curto(e.subjectDid || e.holderDid) };
  const seletor = candidatos.length > 1
    ? `<label for="c-cred">Credencial a apresentar</label><select id="c-cred">${candidatos.map((x) => `<option value="${esc(x.id)}" ${x.id === e.id ? 'selected' : ''}>${esc(TITULO[tipoGe(x)])} · ${esc((x.claims || {}).numeroMatricula || (x.claims || {}).numeroRegistro || '')}${x.status === 'REVOKED' ? ' (revogada)' : ''}</option>`).join('')}</select>` : '';
  const linhas = sd
    ? opcionais.map((n) => `<label class="opc"><input type="checkbox" data-campo="${esc(n)}" checked /><span class="k">${esc(rotulo(n))}</span><span class="v">${esc(valorLegivel(n, c[n]))}</span></label>`).join('')
    : Object.keys(c).map((n) => `<div class="linhad"><span class="k">${esc(rotulo(n))}</span><span class="v">${esc(valorLegivel(n, c[n]))}</span></div>`).join('');
  $('folha').innerHTML = `
    <h2>Compartilhar seus dados?</h2>
    <p style="margin:2px 0 8px"><strong>${esc(pendente.solicitante || rotuloVerificador(reqObj.client_id))}</strong> <span class="muda">pede dados da sua credencial. ${pendente.solicitante ? 'O nome vem do link do pedido e a identidade' : 'A identidade'} do solicitante não é confirmada nesta POC.</span></p>
    ${alertas.join('')}${seletor}
    <div class="bloco" style="margin-top:10px"><h3>${sd ? 'Pedidos (desmarque o que não quiser enviar)' : 'Será enviado'}</h3>${linhas || '<div class="muda">Nenhum dado pessoal pedido.</div>'}</div>
    ${assinados.length ? `<div class="bloco"><h3>Sempre vão junto</h3>${assinados.map((n) => `<div class="linhad"><span class="k">${esc(rotulo(n))}</span><span class="v">${esc(visao[n])}</span></div>`).join('')}</div>` : ''}
    ${guardados.length ? `<div class="bloco"><h3>Não serão enviados</h3>${guardados.map((n) => `<span class="chip">${esc(rotulo(n))}</span>`).join('')}</div>` : ''}
    ${sd ? '<p class="muda" style="font-size:11px;margin:8px 0 0">Também vai a prova de que a credencial é sua (assinatura com a chave do seu aparelho). Se você desmarcar algo pedido, o serviço pode recusar a apresentação.</p>' : ''}
    <div class="botoes"><button type="button" class="sec" id="c-recusar">Recusar</button><button type="button" class="lar" id="c-ok">Compartilhar</button></div>`;
  const sel = $('c-cred');
  if (sel) sel.onchange = () => { pendente.escolhida = candidatos.find((x) => x.id === sel.value); mostrarConsentimento(); };
  $('c-recusar').onclick = () => { fecharFolha(); toast('Você recusou o compartilhamento.'); };
  $('c-ok').onclick = confirmarApresentacao;
}

async function construirSdJwt(entry, nomes, reqObj) {
  const parsed = parseSdJwt(entry.raw);
  const escolhidas = parsed.disclosures.filter((d) => nomes.includes(d.name)).map((d) => d.raw);
  const base = [parsed.issuerJwt, ...escolhidas, ''].join('~');
  const priv = await crypto.subtle.importKey('jwk', entry.holderPrivateJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const kb = await signES256(priv, { typ: 'kb+jwt', alg: 'ES256' }, { iat: Math.floor(Date.now() / 1000), aud: reqObj.client_id, nonce: reqObj.nonce, sd_hash: await sha256b64url(base) });
  return base + kb;
}
async function construirLdp(entry, reqObj) {
  const priv = await crypto.subtle.importKey('jwk', entry.holderPrivateJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  return signES256(priv, { typ: 'JWT', alg: 'ES256', kid: entry.holderDid + '#0', jwk: entry.holderPublicJwk }, {
    iss: entry.holderDid, aud: reqObj.client_id, nonce: reqObj.nonce,
    vp: { '@context': ['https://www.w3.org/2018/credentials/v1'], type: ['VerifiablePresentation'], verifiableCredential: [entry.raw] },
  });
}

async function confirmarApresentacao() {
  const { reqObj, escolhida, queryId, sd } = pendente;
  const marcados = [...$('folha').querySelectorAll('[data-campo]')].filter((i) => i.checked).map((i) => i.dataset.campo);
  const assinadosPedidos = (pendente.requested || []).filter((n) => SIGNED_CLAIMS.includes(n));
  ocupado('Enviando ao serviço…');
  try {
    const apresentacao = sd ? await construirSdJwt(escolhida, [...marcados, ...assinadosPedidos], reqObj) : await construirLdp(escolhida, reqObj);
    await httpJson(OID4VC_BASE + '/vp/response', { method: 'POST', body: { state: reqObj.state, vp_token: { [queryId]: [apresentacao] } } });
    fecharFolha();
    toast('Credencial apresentada ao serviço.');
  } catch (err) {
    fecharFolha();
    toast('O serviço recusou: ' + err.message, 'err');
  }
}

// ---------------------------------------------------------------------------
// Atalhos por link: ?offer=<qr> (da escola) e ?request=<qr> (de um serviço)
// ---------------------------------------------------------------------------
render();
refreshStatuses();
window.addEventListener('focus', refreshStatuses);
(function abrirPorLink() {
  const p = new URLSearchParams(location.search);
  const o = p.get('offer'); const r = p.get('request');
  if (!o && !r) return;
  const codigo = o ? `${location.origin}/jornada/?offer=${encodeURIComponent(o)}${p.get('emissao') ? '&emissao=' + encodeURIComponent(p.get('emissao')) : ''}`
    : `${location.origin}/jornada/?request=${encodeURIComponent(r)}${p.get('solicitante') ? '&solicitante=' + encodeURIComponent(p.get('solicitante')) : ''}`;
  history.replaceState(null, '', location.pathname);
  modo = o ? 'receber' : 'apresentar';
  mostrarFolha();
  tratarCodigo(codigo);
})();
