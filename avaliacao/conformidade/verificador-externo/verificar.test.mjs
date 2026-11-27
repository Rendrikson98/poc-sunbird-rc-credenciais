import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { p256 } from '@noble/curves/nist.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { base64urlnopad as b64 } from '@scure/base';
import { verificar, bitDaLista, verificarRevogacao } from './verificar.mjs';
import { DIR_DIDS, nomeArquivo } from './snapshot.mjs';
import { auditar } from './auditar-dependencias.mjs';

const AM = new URL('./amostra-dev/', import.meta.url);
const reais = readdirSync(AM).filter((f) => f.startsWith('ldp_vc-')).map((f) => JSON.parse(readFileSync(new URL(f, AM))));

test('ldp_vc reais (Ed25519Signature2020) verificam como validas', async () => {
  assert.ok(reais.length >= 10);
  for (const c of reais) {
    const r = await verificar(c);
    assert.equal(r.assinatura, 'valida', `${c.id}: ${r.motivo}`);
    assert.equal(r.revogacao, 'nao_verificavel');
  }
});

test('ldp_vc com um valor do credentialSubject alterado fica invalida', async () => {
  for (const campo of ['nomeCompleto', 'cpf']) {
    const c = structuredClone(reais[0]);
    c.credentialSubject[campo] += 'x';
    assert.equal((await verificar(c)).assinatura, 'invalida');
  }
  const c = structuredClone(reais[0]);
  c.credentialSubject.historico[0].disciplinas[0].nota = 10; // número aninhado
  assert.equal((await verificar(c)).assinatura, 'invalida');
});

// ---- SD-JWT sintético: emissor com chave P-256 e DID snapshot temporário ----
const did = 'did:teste:sdjwt';
const sk = p256.utils.randomSecretKey();
const pub = p256.getPublicKey(sk, false);
const dir = join(tmpdir(), 'dids-teste-' + process.pid);
mkdirSync(DIR_DIDS, { recursive: true });
const arquivoDid = join(DIR_DIDS, nomeArquivo(did));
writeFileSync(arquivoDid, JSON.stringify({ id: did, verificationMethod: [{ id: `${did}#k1`, type: 'JsonWebKey2020',
  publicKeyJwk: { kty: 'EC', crv: 'P-256', x: b64.encode(pub.slice(1, 33)), y: b64.encode(pub.slice(33)), kid: `${did}#k1` } }] }));
test.after(() => { rmSync(arquivoDid, { force: true }); rmSync(dir, { force: true, recursive: true }); });

const j = (o) => b64.encode(new TextEncoder().encode(JSON.stringify(o)));
function criarSdJwt({ cnf = { jwk: {} } } = {}) {
  const disc = ['nome', 'cpf'].map((k, i) => j([`salt${i}`, k, `valor-${k}`]));
  const dig = disc.map((d) => b64.encode(sha256(new TextEncoder().encode(d))));
  const h = j({ alg: 'ES256', typ: 'vc+sd-jwt', kid: `${did}#k1` });
  const p = j({ iss: did, jti: 'urn:teste:1', _sd_alg: 'sha-256', _sd: dig, ...(cnf && { cnf }) });
  const sig = b64.encode(p256.sign(new TextEncoder().encode(`${h}.${p}`), sk));
  return { h, p, sig, disc };
}
const montar = (x) => `${x.h}.${x.p}.${x.sig}~${x.disc.join('~')}~`;

test('SD-JWT sintético válido', async () => {
  const r = await verificar(montar(criarSdJwt()));
  assert.equal(r.assinatura, 'valida', r.motivo);
  assert.equal(r.formato, 'vc+sd-jwt');
  assert.equal(r.id, 'urn:teste:1');
});

// O noble assina sempre com s baixo; o Sunbird (jose/node) não normaliza, e 28 das 50 da amostra A têm s alto.
test('SD-JWT com assinatura de s alto (n - s) continua válido', async () => {
  const a = criarSdJwt();
  const sig = b64.decode(a.sig);
  const n = p256.Point.CURVE().n;
  const s = BigInt('0x' + Buffer.from(sig.slice(32)).toString('hex'));
  const alto = Buffer.from((n - s).toString(16).padStart(64, '0'), 'hex');
  const r = await verificar(montar({ ...a, sig: b64.encode(Uint8Array.from([...sig.slice(0, 32), ...alto])) }));
  assert.equal(r.assinatura, 'valida', r.motivo);
});

test('SD-JWT adulterado: disclosure, payload e cnf ausente', async () => {
  const a = criarSdJwt();
  const d = [...a.disc]; d[0] = j(['salt0', 'nome', 'outro-valor']);
  assert.equal((await verificar(montar({ ...a, disc: d }))).assinatura, 'invalida');
  const p = j({ ...JSON.parse(Buffer.from(a.p, 'base64url')), iss: did, extra: 1 });
  assert.equal((await verificar(montar({ ...a, p }))).assinatura, 'invalida');
  assert.match((await verificar(montar(criarSdJwt({ cnf: null })))).motivo, /cnf/);
});

test('bitstring: decode MSB-first e revogação', () => {
  const bytes = new Uint8Array(16384); // 131072 bits
  bytes[0] = 0b10000000; bytes[1] = 0b00000001; // bits 0 e 15
  const enc = gzipSync(bytes).toString('base64');
  assert.equal(bitDaLista(enc, 0), true);
  assert.equal(bitDaLista(enc, 1), false);
  assert.equal(bitDaLista(enc, 15), true);
  assert.equal(bitDaLista(enc, 14), false);
  const lista = { u: { credentialSubject: { encodedList: enc } } };
  const st = (i) => ({ credentialStatus: { revocationListCredential: 'u', revocationListIndex: String(i) } });
  assert.equal(verificarRevogacao(st(15), lista), 'revogada');
  assert.equal(verificarRevogacao(st(2), lista), 'nao_revogada');
  assert.equal(verificarRevogacao(st(2), {}), 'nao_verificavel');
  assert.equal(verificarRevogacao({}, lista), 'nao_verificavel');
});

test('auditoria de dependências: nenhum pacote proibido', () => {
  assert.deepEqual(auditar().achados, []);
});

// Fixture real (A46/A47): credencial revogada + lista assinada pelo Sunbird depois do H2.
test('status list: lista assinada detecta a revogada; lista forjada é rejeitada', async () => {
  const { credencial, lista } = JSON.parse(readFileSync(new URL('status-revogada.json', AM)));
  const url = credencial.credentialStatus.revocationListCredential;
  const idx = Number(credencial.credentialStatus.revocationListIndex);
  assert.equal((await verificar(lista)).assinatura, 'valida');
  assert.equal((await verificar(credencial, { [url]: lista })).revogacao, 'revogada');
  const forjada = structuredClone(lista);
  const { gunzipSync } = await import('node:zlib');
  const bits = gunzipSync(Buffer.from(forjada.credentialSubject.encodedList, 'base64url'));
  bits[idx >> 3] = 0;
  forjada.credentialSubject.encodedList = Buffer.from(gzipSync(bits)).toString('base64url');
  assert.equal((await verificar(credencial, { [url]: forjada })).revogacao, 'lista_invalida');
});
