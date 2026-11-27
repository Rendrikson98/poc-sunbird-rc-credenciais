// emitir.mjs — monta a Amostra A: 50 ldp_vc existentes (GE) + 50 vc+sd-jwt novos + 1 adulterada por formato.
// Revoga 10 de cada formato (ldp via rota do GE; sd-jwt via DELETE /credentials/:id) e registra o veredito do Sunbird.
// Uso: node emitir.mjs [B]   (B = amostra B, A49: flag da status list ligada; sem argumento = amostra A). Recusa rodar se amostra.json já existe: a revogação não é reversível)
import { writeFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gerarCarteira, receber, obterOfertaEscolar, GE_URL } from './lib/oid4vci-cliente.mjs';

const SEMENTE = 20261127; // fixa; ver README da amostra
const N = 50, N_REV = 10;
const CRED = process.env.CREDENTIAL_URL || 'http://localhost:3000';
const CFG = process.argv[2] === 'B' ? 'B' : 'A';
const SAIDA = join(dirname(fileURLToPath(import.meta.url)), 'verificador-externo', `amostra-${CFG.toLowerCase()}`, 'amostra.json');
if (existsSync(SAIDA)) throw new Error('amostra.json já existe; apague-o conscientemente antes de reemitir.');
mkdirSync(dirname(SAIDA), { recursive: true });

// mulberry32 + Fisher-Yates: embaralhamento determinístico dado a semente.
function embaralhar(lista, semente) {
  let s = semente >>> 0;
  const rnd = () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const a = [...lista];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
async function j(metodo, url, corpo) {
  const r = await fetch(url, { method: metodo, headers: corpo ? { 'content-type': 'application/json' } : {}, body: corpo ? JSON.stringify(corpo) : undefined });
  const t = await r.text(); let d = t; try { d = JSON.parse(t); } catch { /* texto */ }
  return { ok: r.ok, status: r.status, corpo: d };
}
const ok = async (...a) => { const r = await j(...a); if (!r.ok) throw new Error(`${a[0]} ${a[1]} -> HTTP ${r.status}: ${JSON.stringify(r.corpo).slice(0, 300)}`); return r.corpo; };

// ================= Amostra B (A49): ldp_vc direto no credentials-service com a flag ligada; nada na GE é criado/revogado =================
if (CFG === 'B') {
  const A = JSON.parse(readFileSync(join(dirname(SAIDA), '..', 'amostra-a', 'amostra.json'), 'utf8')).itens;
  const subjA = A.filter((x) => x.formato === 'ldp_vc' && !x.adulterada);
  if (subjA.length !== N) throw new Error(`amostra A tem ${subjA.length} ldp, esperado ${N}`);
  const cfgs = await ok('GET', 'http://localhost:3333/credential-schema/oid4vci-configs');
  const base = subjA[0].raw;
  const cfg = cfgs.find((c) => c.name === base.type[1] && c.formats?.includes('ldp_vc'));
  if (!cfg) throw new Error(`schema ${base.type[1]} não encontrado`);
  const ldpB = [];
  for (const a of subjA) {
    const c = a.raw;
    const r = await ok('POST', `${CRED}/credentials/issue`, {
      credential: { '@context': c['@context'], type: c.type, issuer: c.issuer, issuanceDate: new Date().toISOString(), credentialSubject: c.credentialSubject },
      credentialSchemaId: cfg.schemaId, credentialSchemaVersion: cfg.version, tags: ['avaliacao-amostra-b'],
    });
    if (!r.credential.credentialStatus) throw new Error(`ldp ${r.credential.id} sem credentialStatus (flag desligada?)`);
    ldpB.push({ id: r.credential.id, formato: 'ldp_vc', raw: r.credential });
  }
  const sdB = [];
  for (let i = 0; i < N; i++) {
    const o = await obterOfertaEscolar();
    const r = await receber(o.qr_data, gerarCarteira());
    if (r.formato !== 'vc+sd-jwt') throw new Error('formato inesperado: ' + r.formato);
    sdB.push({ id: JSON.parse(Buffer.from(r.credencial.split('.')[1], 'base64url')).jti, emissaoId: o.emissaoId, formato: 'vc+sd-jwt', raw: r.credencial });
  }
  const rl = new Set(embaralhar(ldpB.map((x) => x.id), SEMENTE + 3).slice(0, N_REV));
  const rs = new Set(embaralhar(sdB.map((x) => x.id), SEMENTE + 4).slice(0, N_REV));
  const respRev = {};
  for (const x of [...ldpB, ...sdB]) if ((x.formato === 'ldp_vc' ? rl : rs).has(x.id)) {
    const r = await j('DELETE', `${CRED}/credentials/${encodeURIComponent(x.id)}`);
    respRev[x.id] = { status: r.status, corpo: r.corpo };
    if (!r.ok) throw new Error(`DELETE ${x.id} -> HTTP ${r.status}: ${JSON.stringify(r.corpo).slice(0, 300)}`);
  }
  const itensB = [];
  for (const x of [...ldpB, ...sdB]) {
    const rev = (x.formato === 'ldp_vc' ? rl : rs).has(x.id);
    itensB.push({ id: x.id, formato: x.formato, revogada: rev, adulterada: false, emissaoId: x.emissaoId, sunbird: (await j('GET', `${CRED}/credentials/${encodeURIComponent(x.id)}/verify`)).corpo, raw: x.raw });
  }
  const bl = itensB.find((x) => x.formato === 'ldp_vc' && !x.revogada), tl = structuredClone(bl.raw); tl.credentialSubject.cpf = '00000000000';
  const bs = itensB.find((x) => x.formato === 'vc+sd-jwt' && !x.revogada);
  const [jws, ...discl] = bs.raw.split('~'); let alt = false;
  const nov = discl.map((d) => {
    if (alt || !d) return d;
    const arr = JSON.parse(Buffer.from(d, 'base64url').toString());
    if (arr.length !== 3 || !['string', 'number'].includes(typeof arr[2])) return d;
    arr[2] = typeof arr[2] === 'number' ? arr[2] + 1 : arr[2] + 'X'; alt = true;
    return Buffer.from(JSON.stringify(arr)).toString('base64url');
  });
  if (!alt) throw new Error('nenhuma divulgação escalar para adulterar');
  const ver = async (raw) => (await j('POST', `${CRED}/credentials/verify`, { verifiableCredential: raw })).corpo;
  itensB.push({ id: bl.id + '#adulterada', formato: 'ldp_vc', revogada: false, adulterada: true, origem: bl.id, sunbird: await ver(tl), raw: tl });
  itensB.push({ id: bs.id + '#adulterada', formato: 'vc+sd-jwt', revogada: false, adulterada: true, origem: bs.id, sunbird: await ver([jws, ...nov].join('~')), raw: [jws, ...nov].join('~') });
  writeFileSync(SAIDA, JSON.stringify({
    geradaEm: new Date().toISOString(), semente: SEMENTE,
    metodo: 'ldp_vc: 50 emissoes diretas no credentials-service (flag ligada) com os credentialSubject dos 50 ldp da amostra A, tag avaliacao-amostra-b; revogadas = primeiros 10 de embaralhar(ids, semente+3) via DELETE. sd-jwt: 50 emissoes novas (OID4VCI); revogadas = primeiros 10 de embaralhar(ids, semente+4) via DELETE.',
    respostasRevogacao: respRev, itens: itensB,
  }, null, 1));
  console.log(`B: itens=${itensB.length} ldp=${ldpB.length} sd=${sdB.length} revogadas ldp=${rl.size} sd=${rs.size}`);
  process.exit(0);
}

// ---- ldp_vc: seleção sobre TODOS os certificados emitidos e não revogados, ordenados por numeroRegistro ----
const todas = [];
for (let pg = 1; ; pg++) {
  const r = await ok('GET', `${GE_URL}/dados/ge/emissoes?tipo=certificado&pagina=${pg}&porPagina=200`);
  todas.push(...r.emissoes);
  if (!r.emissoes.length || todas.length >= r.total) break;
}
const elegiveis = todas.filter((e) => e.status === 'emitido' && !e.revogada && e.credencialId).sort((a, b) => a.numeroRegistro < b.numeroRegistro ? -1 : 1);
const ldpSel = embaralhar(elegiveis, SEMENTE).slice(0, N);
const ldp = [];
for (const e of ldpSel) ldp.push({ id: e.credencialId, emissaoId: e.id, numeroRegistro: e.numeroRegistro, formato: 'ldp_vc', raw: await ok('GET', `${CRED}/credentials/${encodeURIComponent(e.credencialId)}`) });

// ---- vc+sd-jwt: 50 novos, cada um com carteira nova ----
const sd = [];
const matriculas = new Set();
for (let i = 0; i < N; i++) {
  const o = await obterOfertaEscolar(); matriculas.add(o.emissaoId);
  const r = await receber(o.qr_data, gerarCarteira());
  if (r.formato !== 'vc+sd-jwt') throw new Error('formato inesperado: ' + r.formato);
  const jti = JSON.parse(Buffer.from(r.credencial.split('.')[1], 'base64url')).jti;
  sd.push({ id: jti, emissaoId: o.emissaoId, formato: 'vc+sd-jwt', raw: r.credencial });
}

// ---- revogação (10 de cada; mesma semente, outro deslocamento) ----
const revLdp = new Set(embaralhar(ldp.map((x) => x.id), SEMENTE + 1).slice(0, N_REV));
const revSd = new Set(embaralhar(sd.map((x) => x.id), SEMENTE + 2).slice(0, N_REV));
for (const x of ldp) if (revLdp.has(x.id)) await ok('POST', `${GE_URL}/dados/ge/emissoes/${x.emissaoId}/revogar`, {});
for (const x of sd) if (revSd.has(x.id)) await ok('DELETE', `${CRED}/credentials/${encodeURIComponent(x.id)}`);

// ---- veredito do Sunbird (por id, após as revogações) ----
const sunbird = async (id) => (await j('GET', `${CRED}/credentials/${encodeURIComponent(id)}/verify`)).corpo;
const itens = [];
for (const x of [...ldp, ...sd]) {
  const revogada = (x.formato === 'ldp_vc' ? revLdp : revSd).has(x.id);
  itens.push({ id: x.id, formato: x.formato, revogada, adulterada: false, emissaoId: x.emissaoId, numeroRegistro: x.numeroRegistro, sunbird: await sunbird(x.id), raw: x.raw });
}

// ---- adulteradas: cópia de uma íntegra não revogada, 1 claim alterado ----
const baseLdp = itens.find((x) => x.formato === 'ldp_vc' && !x.revogada);
const tl = structuredClone(baseLdp.raw); tl.credentialSubject.cpf = '00000000000';
const baseSd = itens.find((x) => x.formato === 'vc+sd-jwt' && !x.revogada);
const [jws, ...discl] = baseSd.raw.split('~');
let alterou = false;
const novas = discl.map((d) => {
  if (alterou || !d) return d;
  const arr = JSON.parse(Buffer.from(d, 'base64url').toString());
  if (arr.length !== 3 || !['string', 'number'].includes(typeof arr[2])) return d;
  arr[2] = typeof arr[2] === 'number' ? arr[2] + 1 : arr[2] + 'X'; alterou = true;
  return Buffer.from(JSON.stringify(arr)).toString('base64url');
});
if (!alterou) throw new Error('nenhuma divulgação escalar para adulterar');
const ts = [jws, ...novas].join('~');
const opiniao = async (raw) => (await j('POST', `${CRED}/credentials/verify`, { verifiableCredential: raw })).corpo;
itens.push({ id: baseLdp.id + '#adulterada', formato: 'ldp_vc', revogada: false, adulterada: true, origem: baseLdp.id, sunbird: await opiniao(tl), raw: tl });
itens.push({ id: baseSd.id + '#adulterada', formato: 'vc+sd-jwt', revogada: false, adulterada: true, origem: baseSd.id, sunbird: await opiniao(ts), raw: ts });

writeFileSync(SAIDA, JSON.stringify({
  geradaEm: new Date().toISOString(), semente: SEMENTE,
  metodo: 'ldp_vc: certificados emitidos e nao revogados do GE ordenados por numeroRegistro, embaralhamento mulberry32+Fisher-Yates(semente), primeiros 50; revogadas = primeiros 10 de embaralhar(ids, semente+1). sd-jwt: 50 emissoes novas; revogadas = primeiros 10 de embaralhar(ids, semente+2).',
  elegiveisLdp: elegiveis.length, matriculasEscolarDistintas: matriculas.size, itens,
}, null, 1));
console.log(`itens=${itens.length} ldp=${ldp.length} sd=${sd.length} elegiveisLdp=${elegiveis.length} emissoesEscolarDistintas=${matriculas.size}`);
