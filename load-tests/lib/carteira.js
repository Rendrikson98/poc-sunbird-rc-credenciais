// carteira.js — a carteira do aluno dentro do k6 (D03): OID4VCI (resgate) e OID4VP (apresentação).
// Segue gestao-escolar/jornada/app.js e credential-ui/wallet.js, passo a passo e com as mesmas URLs.
//
// receber() e apresentar() são ASSÍNCRONAS (crypto.subtle): o cenário precisa de
// `export default async function` e de `await`. lerPedido() é síncrona. Uma entrada da carteira é JSON puro:
// pode ser criada em `export async function setup()` e devolvida aos VUs.
import { get, post, GE_OID4VC } from './http.js';
import { gerarChave, didJwk, assinarES256, verificarES256, sha256b64url, parseSdJwt, revelacoesConferem } from './jwt.js';

const PREAUTH = 'urn:ietf:params:oauth:grant-type:pre-authorized_code';
const AUTO_ASSINADOS = ['iss', 'jti', 'vct', 'iat', 'sub']; // campos da parte assinada do SD-JWT (não são revelações)

const param = (qs, nome) => { const m = new RegExp('(?:^|[?&])' + nome + '=([^&]*)').exec(qs); return m ? decodeURIComponent(m[1]) : null; };
// D02: URLs devolvidas pelo oid4vc apontam para http://localhost:3400/...; reescreve para a base dos testes, como as páginas fazem.
const reescrever = (url, base, parte) => {
  const m = new RegExp('^https?://[^/]+(/' + parte + '/.+)$').exec(url);
  return m ? base + m[1] : url;
};
const identityDe = (oid4vcBase) => oid4vcBase.replace(/\/oid4vc$/, '/identity');

// Lê a oferta (openid-credential-offer://..., URL ou JSON) como parseOffer da carteira.
function lerOferta(entrada, base, tag) {
  const raw = String(entrada).trim();
  if (raw.startsWith('openid-credential-offer://')) {
    const qs = raw.substring(raw.indexOf('?') + 1);
    if (param(qs, 'credential_offer_uri')) return get(reescrever(param(qs, 'credential_offer_uri'), base, 'oid4vc'), { name: tag + 'oid4vci_oferta' });
    if (param(qs, 'credential_offer')) return JSON.parse(param(qs, 'credential_offer'));
  } else if (raw.startsWith('http')) {
    return get(reescrever(raw, base, 'oid4vc'), { name: tag + 'oid4vci_oferta' });
  }
  throw new Error('Oferta não reconhecida: ' + raw.slice(0, 80));
}

/**
 * Resgata uma credencial (OID4VCI, código pré-autorizado + prova de posse ES256).
 * qrOuOferta: o qr_data (openid-credential-offer://...), uma URL de oferta ou o JSON da oferta.
 * opts: { oid4vcBase (padrão GE_OID4VC; para a DPI use DPI_OID4VC), tag (prefixo do name das requisições),
 *         conferirEmissor (padrão true: confere revelações e assinatura do emissor resolvendo o DID, como a carteira real) }
 * Devolve a entrada: { id, format ('vc+sd-jwt'|'ldp_vc'), raw, claims, disclosureNames, issuerDid, vct, types, subjectDid,
 *   issuerName, signatureOk, holderDid, holderPublicJwk, holderPrivateJwk, oid4vcBase }.
 */
export async function receber(qrOuOferta, opts = {}) {
  const base = opts.oid4vcBase || GE_OID4VC;
  const tag = opts.tag || '';
  const oferta = lerOferta(qrOuOferta, base, tag);
  const pre = (oferta.grants || {})[PREAUTH];
  if (!pre || !pre['pre-authorized_code']) throw new Error('Oferta sem código pré-autorizado.');

  // Chave antes do token: o código pré-autorizado é de uso único (igual à carteira).
  const chave = await gerarChave();
  const tok = post(base + '/oid4vc/token', { grant_type: PREAUTH, 'pre-authorized_code': pre['pre-authorized_code'] }, { name: tag + 'oid4vci_token' });
  const prova = await assinarES256(chave.privateJwk, { typ: 'openid4vci-proof+jwt', alg: 'ES256', jwk: chave.publicJwk },
    { aud: oferta.credential_issuer, iat: Math.floor(Date.now() / 1000), nonce: tok.c_nonce });
  const resp = post(base + '/oid4vc/credential', { proof: { proof_type: 'jwt', jwt: prova } }, { name: tag + 'oid4vci_credencial', token: tok.access_token });
  const raw = resp.credential || resp;

  const entrada = typeof raw === 'string' && raw.includes('~') ? entradaSd(raw) : entradaLdp(raw, resp.format);
  Object.assign(entrada, {
    holderDid: didJwk(chave.publicJwk), holderPublicJwk: chave.publicJwk, holderPrivateJwk: chave.privateJwk,
    oid4vcBase: base, issuerName: null, signatureOk: null,
  });

  if (opts.conferirEmissor !== false) {
    const sd = entrada.format === 'vc+sd-jwt';
    if (sd && !revelacoesConferem(parseSdJwt(raw))) throw new Error('Credencial recebida inconsistente (revelação não confere).');
    let doc = null;
    try { doc = get(identityDe(base) + '/did/resolve/' + encodeURIComponent(entrada.issuerDid), { name: tag + 'identity_resolver_did' }); } catch (_) { /* a carteira real segue sem conferir */ }
    if (doc) {
      entrada.issuerName = (doc.alsoKnownAs && doc.alsoKnownAs[0]) || null;
      if (sd) {
        const parsed = parseSdJwt(raw);
        const vm = (doc.verificationMethod || []).find((m) => m.publicKeyJwk && (!parsed.header.kid || m.id === parsed.header.kid));
        entrada.signatureOk = vm ? await verificarES256(parsed.issuerJwt, vm.publicKeyJwk).catch(() => false) : false;
        if (entrada.signatureOk === false) throw new Error('A assinatura do emissor não confere.');
      }
    }
  }
  return entrada;
}

function entradaSd(raw) {
  const p = parseSdJwt(raw);
  const claims = {};
  for (const d of p.disclosures) claims[d.name] = d.value;
  return { id: p.payload.jti, format: 'vc+sd-jwt', raw, claims, disclosureNames: p.disclosures.map((d) => d.name),
    issuerDid: p.payload.iss, vct: p.payload.vct, types: [], subjectDid: p.payload.sub };
}
function entradaLdp(cred, formato) {
  const claims = Object.assign({}, cred.credentialSubject || {});
  delete claims.id;
  return { id: cred.id, format: formato || 'ldp_vc', raw: cred, claims, disclosureNames: null,
    types: Array.isArray(cred.type) ? cred.type : [cred.type].filter(Boolean), subjectDid: cred.credentialSubject && cred.credentialSubject.id,
    issuerDid: (cred.issuer && cred.issuer.id) || cred.issuer, vct: null };
}

/**
 * Lê o pedido de apresentação (OID4VP). Síncrona.
 * qr: openid4vp://...?request_uri=... ou a URL .../vp/request-object/... . opts: { oid4vcBase, tag }.
 * Devolve o request object: { client_id, nonce, state, dcql_query, ... }.
 */
export function lerPedido(qr, opts = {}) {
  const base = opts.oid4vcBase || GE_OID4VC;
  let uri = String(qr).trim();
  if (uri.startsWith('openid4vp://')) uri = param(uri.substring(uri.indexOf('?') + 1), 'request_uri');
  if (!uri) throw new Error('Pedido sem endereço (request_uri).');
  const pedido = get(reescrever(uri, base, 'vp'), { name: (opts.tag || '') + 'oid4vp_pedido' });
  if (typeof pedido === 'string') throw new Error('Pedidos assinados não são suportados (como na carteira).');
  return pedido;
}

// Nomes dos campos pedidos na consulta DCQL (path ['x'] ou ['credentialSubject','x']).
export function camposPedidos(consulta) {
  return (consulta.claims || []).map((c) => (c.path[0] === 'credentialSubject' ? c.path[1] : c.path[0])).filter(Boolean);
}

/**
 * Apresenta a credencial ao verificador (POST /vp/response).
 * entrada: devolvida por receber(); pedido: devolvido por lerPedido().
 * opts: { campos (revelações a enviar no SD-JWT; padrão = as pedidas no DCQL), queryId (padrão: 1ª consulta do DCQL),
 *         oid4vcBase (padrão: o da entrada), tag }
 * SD-JWT: envia só as revelações escolhidas + KB-JWT. ldp_vc: JWT-VP com o documento inteiro (sem revelação seletiva).
 * Devolve o corpo da resposta do oid4vc; o resultado se lê em verificador.statusPedido().
 */
export async function apresentar(entrada, pedido, opts = {}) {
  const base = opts.oid4vcBase || entrada.oid4vcBase || GE_OID4VC;
  const consultas = (pedido.dcql_query && pedido.dcql_query.credentials) || [];
  const consulta = opts.queryId ? consultas.find((c) => c.id === opts.queryId) : consultas[0];
  if (!consulta) throw new Error('Pedido sem consulta DCQL compatível.');

  let apresentacao;
  if (entrada.format === 'vc+sd-jwt') {
    const nomes = opts.campos || camposPedidos(consulta).filter((n) => !AUTO_ASSINADOS.includes(n));
    const p = parseSdJwt(entrada.raw);
    const escolhidas = p.disclosures.filter((d) => nomes.includes(d.name)).map((d) => d.raw);
    const corpo = [p.issuerJwt, ...escolhidas, ''].join('~');
    const kb = await assinarES256(entrada.holderPrivateJwk, { typ: 'kb+jwt', alg: 'ES256' },
      { iat: Math.floor(Date.now() / 1000), aud: pedido.client_id, nonce: pedido.nonce, sd_hash: sha256b64url(corpo) });
    apresentacao = corpo + kb;
  } else {
    apresentacao = await assinarES256(entrada.holderPrivateJwk,
      { typ: 'JWT', alg: 'ES256', kid: entrada.holderDid + '#0', jwk: entrada.holderPublicJwk },
      { iss: entrada.holderDid, aud: pedido.client_id, nonce: pedido.nonce,
        vp: { '@context': ['https://www.w3.org/2018/credentials/v1'], type: ['VerifiablePresentation'], verifiableCredential: [entrada.raw] } });
  }
  return post(base + '/vp/response', { state: pedido.state, vp_token: { [consulta.id]: [apresentacao] } },
    { name: (opts.tag || '') + 'oid4vp_resposta', ok: [200, 201] });
}
