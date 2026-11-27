// Uso: node verificar-estado.mjs <A|B> <1|2|3|4|snapshot>
// Estados 1-3: DID e status list ao vivo; estado 4: cache de resultados/<cfg>/cache. Contextos JSON-LD sempre locais.
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { verificar } from '../verificador-externo/verificar.mjs';
import { nomeArquivo } from '../verificador-externo/snapshot.mjs';

const AQUI = dirname(fileURLToPath(import.meta.url));
const [cfg, estado] = process.argv.slice(2);
const COMPOSE_DIR = join(AQUI, '../../../../sunbird-rc-core');
const CRED = process.env.CRED_URL || 'http://localhost:3000', IDENT = process.env.IDENT_URL || 'http://localhost:3332';
const OUT = join(AQUI, 'resultados', cfg), CACHE = join(OUT, 'cache');
mkdirSync(CACHE, { recursive: true });
const { itens } = JSON.parse(readFileSync(join(AQUI, '../verificador-externo', `amostra-${cfg.toLowerCase()}`, 'amostra.json'), 'utf8'));

const get = async (url) => {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(3000) });
    if (!r.ok) return { erro: `HTTP ${r.status}` };
    return { json: await r.json() };
  } catch (e) { return { erro: e.cause?.code ?? (e.name === 'TimeoutError' ? 'timeout 3s' : e.message) }; }
};
const jwtPayload = (t) => JSON.parse(Buffer.from(t.split('.')[1], 'base64url').toString());
const emissor = (i) => i.formato === 'ldp_vc' ? (typeof i.raw.issuer === 'string' ? i.raw.issuer : i.raw.issuer?.id) : jwtPayload(i.raw).iss;
const statusDe = (i) => (i.formato === 'ldp_vc' ? i.raw : jwtPayload(i.raw).vc ?? jwtPayload(i.raw)).credentialStatus;
const urlLista = (st) => st.revocationListCredential ?? st.statusListCredential;
const urlAoVivo = (u) => `${CRED}/credentials/status-list/${u.split('/').pop()}`;
const dids = [...new Set(itens.map(emissor))];
const listasUrls = [...new Set(itens.map(statusDe).filter(Boolean).map(urlLista))];

if (estado === 'snapshot') {
  for (const d of dids) {
    const r = await get(`${IDENT}/did/resolve/${d}`);
    if (r.erro) throw new Error(`snapshot DID ${d}: ${r.erro}`);
    writeFileSync(join(CACHE, nomeArquivo(d)), JSON.stringify(r.json));
  }
  const listas = {};
  for (const u of listasUrls) { const r = await get(urlAoVivo(u)); if (r.erro) throw new Error(`snapshot lista ${u}: ${r.erro}`); listas[u] = r.json; }
  writeFileSync(join(CACHE, 'listas.json'), JSON.stringify(listas));
  console.log(`snapshot: ${dids.length} DID(s), ${listasUrls.length} lista(s) em ${CACHE}`);
  process.exit(0);
}

// prova de que os containers estão como esperado neste estado
const ps = spawnSync('docker', ['compose', '--profile', 'oid4vc', 'ps', '-a', '--format', '{{.Service}}={{.State}}', 'credential', 'identity'], { cwd: COMPOSE_DIR, encoding: 'utf8' });
const containers = Object.fromEntries(ps.stdout.trim().split(/\r?\n/).filter(Boolean).map((l) => l.split('=')));

const cache = estado === '4';
let dirDids, listas = {}, erroDid = {}, erroLista = {};
if (cache) {
  dirDids = CACHE;
  listas = existsSync(join(CACHE, 'listas.json')) ? JSON.parse(readFileSync(join(CACHE, 'listas.json'), 'utf8')) : {};
} else {
  dirDids = mkdtempSync(join(tmpdir(), 'dids-'));
  for (const d of dids) {
    const r = await get(`${IDENT}/did/resolve/${d}`);
    if (r.erro) erroDid[d] = r.erro; else writeFileSync(join(dirDids, nomeArquivo(d)), JSON.stringify(r.json));
  }
  for (const u of listasUrls) { const r = await get(urlAoVivo(u)); if (r.erro) erroLista[u] = r.erro; else listas[u] = r.json; }
}

async function item(i) {
  const did = emissor(i), st = statusDe(i);
  const esperadoValida = !i.adulterada; // assinatura
  const o = { id: i.id, formato: i.formato, revogada: i.revogada, adulterada: i.adulterada };
  // (a) assinatura externa
  if (erroDid[did]) o.assinatura = { r: 'indisponivel', motivo: `DID ${did} não resolvido: ${erroDid[did]}` };
  else if (!existsSync(join(dirDids, nomeArquivo(did)))) o.assinatura = { r: 'indisponivel', motivo: 'DID ausente no cache' };
  else {
    const v = await verificar(i.raw, listas, dirDids);
    o.assinatura = { r: (v.assinatura === 'valida') === esperadoValida ? 'ok' : 'falhou', motivo: v.assinatura === 'valida' ? 'ok' : v.motivo };
    o.revogacaoExterna = v.revogacao;
  }
  // (b) revogação externa
  const url = st && urlLista(st);
  if (!st) o.revogacao = { r: 'nao_verificavel', motivo: 'credencial sem credentialStatus: a revogação só existe no banco do emissor' };
  else if (erroLista[url]) o.revogacao = { r: 'indisponivel', motivo: `status list: ${erroLista[url]}` };
  else if (!listas[url]) o.revogacao = { r: 'indisponivel', motivo: 'status list ausente no cache' };
  else o.revogacao = { r: (o.revogacaoExterna === 'revogada') === i.revogada ? 'ok' : 'falhou', motivo: String(o.revogacaoExterna) };
  // (c) Sunbird: GET por id avalia a credencial armazenada (a adulteração só existe na cópia local; o id "#adulterada" é cortado para consultar o original), logo o esperado é !revogada
  const s = await get(`${CRED}/credentials/${i.id.split("#")[0]}/verify`);
  if (s.erro) o.sunbird = { r: 'indisponivel', motivo: `GET verify: ${s.erro}` };
  else {
    const c = s.json.checks?.[0] ?? {}, valida = s.json.status === 'ISSUED' && c.revoked === 'OK' && c.proof === 'OK';
    o.sunbird = { r: valida === !i.revogada ? 'ok' : 'falhou', motivo: `status=${s.json.status} revoked=${c.revoked} proof=${c.proof}` };
  }
  return o;
}

const itensRes = [];
for (let n = 0; n < itens.length; n += 10) itensRes.push(...await Promise.all(itens.slice(n, n + 10).map(item)));
if (!cache) rmSync(dirDids, { recursive: true, force: true });

const porFormato = {};
for (const f of ['ldp_vc', 'vc+sd-jwt']) {
  const l = itensRes.filter((x) => x.formato === f), agg = {};
  for (const d of ['assinatura', 'revogacao', 'sunbird']) {
    const c = {}, mot = {};
    for (const x of l) { c[x[d].r] = (c[x[d].r] ?? 0) + 1; mot[x[d].r] ??= x[d].motivo; }
    agg[d] = { contagem: c, motivos: mot };
  }
  porFormato[f] = { total: l.length, agregado: agg,
    destaque: { revogada: l.find((x) => x.revogada && !x.adulterada), integra: l.find((x) => !x.revogada && !x.adulterada) } };
}
const res = { config: cfg, estado: Number(estado), fonte: cache ? 'cache local' : 'ao vivo', containers, porFormato, itens: itensRes };
writeFileSync(join(OUT, `estado-${estado}.json`), JSON.stringify(res, null, 1));
console.log(`estado ${estado}`, containers, JSON.stringify(Object.fromEntries(Object.entries(porFormato).map(([f, v]) => [f, Object.fromEntries(Object.entries(v.agregado).map(([d, a]) => [d, a.contagem]))]))));
