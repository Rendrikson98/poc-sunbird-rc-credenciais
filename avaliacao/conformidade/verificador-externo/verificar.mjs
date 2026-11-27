// Verificador externo e independente de credenciais Sunbird RC (ldp_vc Ed25519Signature2020 e vc+sd-jwt).
// Sem rede: contextos JSON-LD e DID documents vêm de snapshots locais (ver snapshot.mjs).
import { readFileSync, existsSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { ed25519 } from '@noble/curves/ed25519.js';
import { p256 } from '@noble/curves/nist.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { base58, base64urlnopad } from '@scure/base';
import { JsonLdParser } from 'jsonld-streaming-parser';
import { RDFC10 } from 'rdfjs-c14n';
import N3 from 'n3';
import { DIR_CONTEXTOS, DIR_DIDS, nomeArquivo } from './snapshot.mjs';

const enc = new TextEncoder();
const concat = (a, b) => Uint8Array.from([...a, ...b]);
const b64u = (s) => base64urlnopad.decode(s.replace(/=+$/, ''));

// ---------- snapshots locais ----------
const lerSnapshot = (dir, chave, o) => {
  const f = join(dir, nomeArquivo(chave));
  if (!existsSync(f)) throw new Error(`snapshot ausente (${o}): ${chave}`);
  return JSON.parse(readFileSync(f, 'utf8'));
};
const carregadorLocal = { load: async (url) => lerSnapshot(DIR_CONTEXTOS, url, 'contexto') };
export const carregarDid = (did, dir = DIR_DIDS) => lerSnapshot(dir, did, 'DID');

// ---------- JSON-LD -> RDF -> RDFC-1.0 ----------
export async function canonicalizar(doc) {
  const quads = await new Promise((ok, falha) => {
    const q = [];
    const p = new JsonLdParser({ documentLoader: carregadorLocal });
    p.on('data', (x) => q.push(x)).on('error', falha).on('end', () => ok(q));
    p.write(JSON.stringify(doc));
    p.end();
  });
  // Documento que expande para 0 quads assina "vazio": qualquer adulteração passaria. Recusar.
  if (!quads.length) throw new Error('documento expande para zero quads (termos descartados)');
  return new RDFC10().canonicalize(quads);
}

const ESC = { '\\': '\\\\', '"': '\\"', '\n': '\\n', '\r': '\\r' };
const escLit = (v) => v.replace(/[\\"\n\r]/g, (c) => ESC[c]);
const XSD_STRING = 'http://www.w3.org/2001/XMLSchema#string';
const termo = (t) => t.termType === 'NamedNode' ? `<${t.value}>` : t.termType === 'BlankNode' ? `_:${t.value}`
  : `"${escLit(t.value)}"` + (t.language ? `@${t.language}` : t.datatype.value === XSD_STRING ? '' : `^^<${t.datatype.value}>`);
// shortcut: monkey-patch global do n3 (usado pelo rdfjs-c14n); remover se o rdfjs-c14n passar a emitir N-Quads estrito.
N3.Writer.prototype.quadToString = (s, p, o, g) => nquad({ subject: s, predicate: p, object: o, graph: g ?? { termType: 'DefaultGraph' } });
const nquad = (q) => `${termo(q.subject)} ${termo(q.predicate)} ${termo(q.object)}` + (q.graph.termType === 'DefaultGraph' ? '' : ` ${termo(q.graph)}`) + ' .\n';

// ---------- chaves ----------
// publicKeyMultibase: 'z' + base58btc; com ou sem prefixo multicodec ed25519-pub (0xed 0x01).
export function chavePublicaEd25519(vm) {
  if (!vm.publicKeyMultibase?.startsWith('z')) throw new Error('verificationMethod sem publicKeyMultibase base58btc');
  let b = base58.decode(vm.publicKeyMultibase.slice(1));
  if (b.length === 34 && b[0] === 0xed && b[1] === 0x01) b = b.slice(2);
  if (b.length !== 32) throw new Error(`chave ed25519 com ${b.length} bytes`);
  return b;
}
const achaVm = (did, id, dir) => carregarDid(did, dir).verificationMethod?.find((v) => v.id === id || v.publicKeyJwk?.kid === id);

// ---------- ldp_vc / Ed25519Signature2020 ----------
// Hash = sha256(c14n(proofOptions)) || sha256(c14n(documento sem proof)) — proof PRIMEIRO
// (Data Integrity / Ed25519Signature2020: hashData = proofHash + docHash).
export async function verificarLdp(cred, dirDids) {
  const { proof: provas, ...doc } = cred;
  // Proof set: a status list do Sunbird vem como [{}, {Ed25519Signature2020}] (esqueleto assinado com `proof: {}`).
  const proof = Array.isArray(provas) ? provas.find((x) => x?.type === 'Ed25519Signature2020') : provas;
  if (!proof || proof.type !== 'Ed25519Signature2020') throw new Error(`proof ausente ou tipo não suportado: ${proof?.type}`);
  const { proofValue, ...opcoes } = proof;
  if (!proofValue?.startsWith('z')) throw new Error('proofValue não é multibase base58btc');
  const sig = base58.decode(proofValue.slice(1));
  const dados = concat(
    sha256(enc.encode(await canonicalizar({ ...opcoes, '@context': doc['@context'] }))),
    sha256(enc.encode(await canonicalizar(doc)))
  );
  const did = proof.verificationMethod.split('#')[0];
  const vm = achaVm(did, proof.verificationMethod, dirDids);
  if (!vm) throw new Error(`verificationMethod não encontrado no DID snapshot: ${proof.verificationMethod}`);
  return ed25519.verify(sig, dados, chavePublicaEd25519(vm));
}

// ---------- vc+sd-jwt (verificação à mão, sem libs JOSE) ----------
const jsonB64 = (s) => JSON.parse(new TextDecoder().decode(b64u(s)));

function coletarDigests(no, acc = new Set()) {
  if (Array.isArray(no)) no.forEach((x) => (x && typeof x === 'object' && x['...'] ? acc.add(x['...']) : coletarDigests(x, acc)));
  else if (no && typeof no === 'object') {
    for (const [k, v] of Object.entries(no)) k === '_sd' && Array.isArray(v) ? v.forEach((d) => acc.add(d)) : coletarDigests(v, acc);
  }
  return acc;
}

export function verificarSdJwt(compacto, dirDids) {
  const [jws, ...resto] = compacto.split('~');
  const discl = resto.slice(0, -1).filter(Boolean); // último segmento: '' ou KB-JWT (ignorado)
  const [h, p, s] = jws.split('.');
  if (!s) throw new Error('JWS malformado');
  const cab = jsonB64(h), payload = jsonB64(p);
  if (cab.alg !== 'ES256') throw new Error(`alg não suportado: ${cab.alg}`);
  const vm = achaVm(payload.iss, cab.kid, dirDids);
  if (!vm?.publicKeyJwk) throw new Error(`kid ${cab.kid} sem chave no DID snapshot`);
  const { x, y } = vm.publicKeyJwk;
  const pub = Uint8Array.from([4, ...b64u(x), ...b64u(y)]);
  // ES256 (RFC 7518) não exige s baixo; o padrão lowS:true do noble rejeitaria assinaturas válidas.
  if (!p256.verify(b64u(s), enc.encode(`${h}.${p}`), pub, { lowS: false })) return { ok: false, motivo: 'assinatura do emissor inválida', payload };
  if (!payload.cnf) return { ok: false, motivo: 'claim cnf ausente', payload };
  if (payload._sd_alg && payload._sd_alg !== 'sha-256') return { ok: false, motivo: `_sd_alg ${payload._sd_alg}`, payload };
  // Digests aparecem em _sd de objetos e como {"...":d} em arrays, também dentro de divulgações.
  const permitidos = coletarDigests(payload);
  for (const d of discl) coletarDigests(jsonB64(d).at(-1), permitidos); // divulgações aninhadas
  for (let i = 0; i < discl.length; i++)
    if (!permitidos.has(base64urlnopad.encode(sha256(enc.encode(discl[i])))))
      return { ok: false, motivo: `divulgação #${i} sem digest correspondente em _sd`, payload };
  return { ok: true, motivo: 'ok', payload };
}

// ---------- revogação ----------
// Bitstring: base64 -> gunzip -> bit MSB-first (bit 0 = 0x80 do primeiro byte).
export function bitDaLista(encodedList, indice) {
  const bytes = gunzipSync(Buffer.from(encodedList, 'base64'));
  if (indice < 0 || indice >> 3 >= bytes.length) throw new Error('índice fora da lista');
  return (bytes[indice >> 3] & (0x80 >> (indice & 7))) !== 0;
}

// listas: { [urlDaLista]: credencialDaLista } (snapshot); sem lista disponível => nao_verificavel.
export function verificarRevogacao(credencial, listas = {}) {
  const st = credencial.credentialStatus;
  if (!st) return 'nao_verificavel';
  const url = st.revocationListCredential ?? st.statusListCredential;
  const idx = Number(st.revocationListIndex ?? st.statusListIndex);
  const lista = listas[url]?.credentialSubject?.encodedList;
  if (!lista || !Number.isInteger(idx)) return 'nao_verificavel';
  try { return bitDaLista(lista, idx) ? 'revogada' : 'nao_revogada'; } catch { return 'nao_verificavel'; }
}

// A lista é uma VC do emissor: o bit só vale se a assinatura dela conferir.
async function listaAssinada(cred, listas, dirDids) {
  const st = cred.credentialStatus;
  const lista = st && listas[st.revocationListCredential ?? st.statusListCredential];
  if (!lista) return true; // sem lista, verificarRevogacao já responde nao_verificavel
  try { return await verificarLdp(lista, dirDids); } catch { return false; }
}

// ---------- API pública ----------
export async function verificar(entrada, listas = {}, dirDids = DIR_DIDS) {
  const r = { id: null, formato: null, assinatura: 'invalida', motivo: '', revogacao: 'nao_verificavel' };
  try {
    if (typeof entrada === 'string') {
      r.formato = 'vc+sd-jwt';
      const v = verificarSdJwt(entrada.trim(), dirDids);
      r.id = v.payload.jti ?? v.payload.vc?.id ?? v.payload.id ?? null;
      r.assinatura = v.ok ? 'valida' : 'invalida';
      r.motivo = v.motivo;
      r.revogacao = verificarRevogacao(v.payload.vc ?? v.payload, listas);
    } else {
      r.formato = 'ldp_vc';
      r.id = entrada.id ?? null;
      const ok = await verificarLdp(entrada, dirDids);
      r.assinatura = ok ? 'valida' : 'invalida';
      r.motivo = ok ? 'ok' : 'assinatura Ed25519 não confere';
      r.revogacao = (await listaAssinada(entrada, listas, dirDids)) ? verificarRevogacao(entrada, listas) : 'lista_invalida';
    }
  } catch (e) {
    r.motivo = e.message;
  }
  return r;
}

// CLI: node verificar.mjs <arquivo.json | arquivo.sdjwt> ...
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const f of process.argv.slice(2)) {
    const txt = readFileSync(f, 'utf8').trim();
    console.log(JSON.stringify(await verificar(txt.startsWith('{') ? JSON.parse(txt) : txt)));
  }
}
