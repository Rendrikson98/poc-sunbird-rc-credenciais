// oid4vci-cliente.mjs — carteira OID4VCI mínima (fluxo pré-autorizado) só com node:crypto e fetch.
// Espelha load-tests/lib/carteira.js. Uso: import { gerarCarteira, receber, obterOfertaEscolar }.
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const GE_URL = process.env.GE_URL || 'http://localhost:5070';
const PREAUTH = 'urn:ietf:params:oauth:grant-type:pre-authorized_code';
const b64u = (x) => Buffer.from(x).toString('base64url');
const b64uJson = (o) => b64u(JSON.stringify(o));
export const decodificarJwt = (jwt) => jwt.split('.').slice(0, 2).map((p) => JSON.parse(Buffer.from(p, 'base64url').toString('utf8')));

// ES256 P-256 + did:jwk (a ordem das chaves do JWK importa, como na carteira da POC).
export function gerarCarteira() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const { kty, crv, x, y } = publicKey.export({ format: 'jwk' });
  const publicJwk = { kty, crv, x, y };
  return { publicJwk, privateKey, did: 'did:jwk:' + b64uJson(publicJwk) };
}

// JWS ES256 compacto; dsaEncoding ieee-p1363 = r||s (64 bytes), exigido pelo JWS.
export function assinarES256(privateKey, header, payload) {
  const entrada = b64uJson(header) + '.' + b64uJson(payload);
  return entrada + '.' + crypto.sign('sha256', Buffer.from(entrada), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url');
}
export const verificarES256 = (jws, publicJwk) => {
  const [h, p, s] = jws.split('.');
  return crypto.verify('sha256', Buffer.from(h + '.' + p), { key: crypto.createPublicKey({ key: publicJwk, format: 'jwk' }), dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url'));
};

async function http(metodo, url, { json, form, token } = {}) {
  const headers = { Accept: 'application/json' };
  let body;
  if (json) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(json); }
  if (form) { headers['Content-Type'] = 'application/x-www-form-urlencoded'; body = new URLSearchParams(form).toString(); }
  if (token) headers.Authorization = 'Bearer ' + token;
  const r = await fetch(url, { method: metodo, headers, body });
  const txt = await r.text();
  let dados = txt; try { dados = JSON.parse(txt); } catch { /* texto cru */ }
  if (!r.ok) throw Object.assign(new Error(`${metodo} ${url} -> HTTP ${r.status}: ${txt.slice(0, 500)}`), { status: r.status, corpo: dados });
  return dados;
}

// oferta: openid-credential-offer://?credential_offer_uri=... | ?credential_offer=... | URL http(s)
async function lerOferta(entrada) {
  const raw = String(entrada).trim();
  if (raw.startsWith('http')) return http('GET', raw);
  const qs = new URL(raw.replace(/^openid-credential-offer:\/\//, 'https://x/')).searchParams;
  if (qs.get('credential_offer_uri')) return http('GET', qs.get('credential_offer_uri'));
  if (qs.get('credential_offer')) return JSON.parse(qs.get('credential_offer'));
  throw new Error('Oferta não reconhecida: ' + raw.slice(0, 80));
}

// opts.txCode: usado só se a oferta exigir tx_code.
export async function receber(ofertaUri, carteira, opts = {}) {
  const oferta = await lerOferta(ofertaUri);
  const pre = (oferta.grants || {})[PREAUTH];
  if (!pre || !pre['pre-authorized_code']) throw new Error('Oferta sem código pré-autorizado.');
  const emissor = oferta.credential_issuer;
  const meta = await http('GET', emissor.replace(/\/$/, '') + '/.well-known/openid-credential-issuer');
  const authUrl = (meta.authorization_servers || [emissor])[0];
  // shortcut: token endpoint presumido em <auth>/oid4vc/token (como a POC); AS metadata não consultada.
  const tokenUrl = meta.token_endpoint || authUrl.replace(/\/$/, '') + '/oid4vc/token';
  const form = { grant_type: PREAUTH, 'pre-authorized_code': pre['pre-authorized_code'] };
  if (pre.tx_code) { if (!opts.txCode) throw new Error('A oferta exige tx_code.'); form.tx_code = opts.txCode; }
  const tok = await http('POST', tokenUrl, { form });
  let nonce = tok.c_nonce;
  if (!nonce && meta.nonce_endpoint) nonce = (await http('POST', meta.nonce_endpoint)).c_nonce;
  const prova = assinarES256(carteira.privateKey, { typ: 'openid4vci-proof+jwt', alg: 'ES256', jwk: carteira.publicJwk },
    { aud: emissor, iat: Math.floor(Date.now() / 1000), nonce });
  const respostaBruta = await http('POST', meta.credential_endpoint, { token: tok.access_token, json: { proof: { proof_type: 'jwt', jwt: prova } } });
  const credencial = respostaBruta.credential ?? (respostaBruta.credentials && respostaBruta.credentials[0] && respostaBruta.credentials[0].credential);
  const formato = respostaBruta.format || (typeof credencial === 'string' && credencial.includes('~') ? 'vc+sd-jwt' : 'ldp_vc');
  return { credencial, respostaBruta, formato, oferta, meta };
}

// Pega uma Credencial Escolar já emitida (sem zerar nada) e pede uma oferta nova pela API da jornada.
export async function obterOfertaEscolar(geUrl = GE_URL) {
  const lista = await http('GET', `${geUrl}/dados/ge/emissoes?tipo=escolar&pagina=1&porPagina=50`);
  const e = lista.emissoes.find((x) => x.status === 'emitido' && !x.revogada);
  if (!e) throw new Error('Nenhuma Credencial Escolar emitida e não revogada no GE.');
  const aluno = await http('GET', `${geUrl}/dados/ge/alunos/${e.cpf}`);
  const acesso = { cpf: e.cpf, nascimento: aluno.nascimento };
  const r = (await http('POST', `${geUrl}/dados/jornada/consulta`, { json: acesso })).itens.find((i) => i.id === e.id);
  if (!r) throw new Error('Resgate não listado na jornada.');
  const oferta = await http('POST', `${geUrl}/dados/jornada/resgates/${e.id}/oferta`, { json: acesso });
  return { qr_data: oferta.qr_data, oferta, emissaoId: e.id, cpf: e.cpf };
}

if (process.argv[1] === fileURLToPath(import.meta.url) && process.argv.includes('--autoteste')) {
  const assert = (await import('node:assert/strict')).default;
  const c = gerarCarteira();
  assert.match(c.did, /^did:jwk:/);
  assert.deepEqual(Object.keys(c.publicJwk), ['kty', 'crv', 'x', 'y']);
  assert.deepEqual(JSON.parse(Buffer.from(c.did.slice(8), 'base64url')), c.publicJwk);
  const jwt = assinarES256(c.privateKey, { typ: 'openid4vci-proof+jwt', alg: 'ES256', jwk: c.publicJwk }, { aud: 'a', nonce: 'n', iat: 1 });
  const [h, p] = decodificarJwt(jwt);
  assert.equal(h.alg, 'ES256'); assert.equal(p.nonce, 'n'); assert.equal(p.aud, 'a');
  assert.equal(Buffer.from(jwt.split('.')[2], 'base64url').length, 64);
  assert.ok(verificarES256(jwt, c.publicJwk));
  assert.ok(!verificarES256(jwt, gerarCarteira().publicJwk));
  console.log('autoteste OK');
}
