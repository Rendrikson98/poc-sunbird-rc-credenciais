// jwt.js — base64url, chaves P-256, JWS ES256 e SD-JWT, só com o que o k6 traz.
// Atenção: gerarChave/assinar/verificar usam crypto.subtle (assíncrono). Quem chamar
// precisa estar em `export default async function` (ou setup async).
import encoding from 'k6/encoding';
import { sha256 } from 'k6/crypto';

const ALG = { name: 'ECDSA', namedCurve: 'P-256' };
const SIGN = { name: 'ECDSA', hash: 'SHA-256' };

export const b64url = (x) => encoding.b64encode(x, 'rawurl'); // string (UTF-8) ou ArrayBuffer
export const b64urlJson = (obj) => b64url(JSON.stringify(obj));
export const b64urlTexto = (s) => encoding.b64decode(s, 'rawurl', 's');
export const b64urlBytes = (s) => new Uint8Array(encoding.b64decode(s, 'rawurl'));
export const sha256b64url = (texto) => sha256(texto, 'base64rawurl');

// Gera um par P-256. Devolve JWKs simples (podem ir de setup() para os VUs como JSON).
export async function gerarChave() {
  const kp = await crypto.subtle.generateKey(ALG, true, ['sign', 'verify']);
  const pub = await crypto.subtle.exportKey('jwk', kp.publicKey);
  const privateJwk = await crypto.subtle.exportKey('jwk', kp.privateKey);
  return { publicJwk: { kty: pub.kty, crv: pub.crv, x: pub.x, y: pub.y }, privateJwk };
}

// did:jwk igual ao da carteira (a ordem das chaves do JWK importa).
export const didJwk = (publicJwk) => 'did:jwk:' + b64urlJson(publicJwk);

const chaves = new Map(); // d -> CryptoKey (importar a cada assinatura seria desperdício)
async function chavePrivada(jwk) {
  if (!chaves.has(jwk.d)) chaves.set(jwk.d, await crypto.subtle.importKey('jwk', jwk, ALG, false, ['sign']));
  return chaves.get(jwk.d);
}

// JWS compacto ES256. A assinatura do Web Crypto já vem em r||s (64 bytes).
export async function assinarES256(privateJwk, header, payload) {
  const entrada = b64urlJson(header) + '.' + b64urlJson(payload);
  const sig = await crypto.subtle.sign(SIGN, await chavePrivada(privateJwk), new TextEncoder().encode(entrada));
  return entrada + '.' + b64url(sig);
}

// Confere a assinatura ES256 de um JWS compacto com a chave pública (JWK).
export async function verificarES256(jws, publicJwk) {
  const [h, p, s] = jws.split('.');
  const { kty, crv, x, y } = publicJwk;
  const chave = await crypto.subtle.importKey('jwk', { kty, crv, x, y }, ALG, false, ['verify']);
  return crypto.subtle.verify(SIGN, chave, b64urlBytes(s), new TextEncoder().encode(h + '.' + p));
}

// SD-JWT compacto -> { issuerJwt, header, payload, disclosures: [{ raw, name, value }] }
export function parseSdJwt(compacto) {
  const partes = compacto.split('~');
  const issuerJwt = partes[0];
  const [h, p] = issuerJwt.split('.');
  const disclosures = partes.slice(1).filter(Boolean).map((raw) => {
    const [, name, value] = JSON.parse(b64urlTexto(raw));
    return { raw, name, value };
  });
  return { issuerJwt, header: JSON.parse(b64urlTexto(h)), payload: JSON.parse(b64urlTexto(p)), disclosures };
}

// Toda revelação precisa ter o hash listado em _sd do JWT do emissor.
export function revelacoesConferem(parsed) {
  const sd = parsed.payload._sd || [];
  return parsed.disclosures.every((d) => sd.includes(sha256b64url(d.raw)));
}
