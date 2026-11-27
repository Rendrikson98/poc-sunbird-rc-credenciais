// rodar-amostra-b.mjs — 6.5: com tudo no ar, busca as status lists AO VIVO (snapshot em amostra-b/listas.json) e roda o verificador
// externo sobre amostra-b/amostra.json. Contextos e DID vêm dos snapshots locais (como na amostra A).
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verificar } from './verificar.mjs';

const B = join(dirname(fileURLToPath(import.meta.url)), 'amostra-b');
const CRED = process.env.CREDENTIAL_URL || 'http://localhost:3000';
const { itens } = JSON.parse(readFileSync(join(B, 'amostra.json'), 'utf8'));
const jwtPayload = (t) => JSON.parse(Buffer.from(t.split('.')[1], 'base64url').toString());
const statusDe = (i) => (i.formato === 'ldp_vc' ? i.raw : jwtPayload(i.raw).vc ?? jwtPayload(i.raw)).credentialStatus;

const ldp = itens.filter((i) => i.formato === 'ldp_vc');
const semStatus = ldp.filter((i) => !statusDe(i));
if (semStatus.length) throw new Error(`${semStatus.length} ldp_vc da amostra B sem credentialStatus`);
const urls = [...new Set(ldp.map((i) => statusDe(i).revocationListCredential))];
const listas = {};
for (const u of urls) {
  const r = await fetch(`${CRED}/credentials/status-list/${u.split('/').pop()}`);
  if (!r.ok) throw new Error(`lista ${u} -> HTTP ${r.status}`);
  listas[u] = await r.json();
}
writeFileSync(join(B, 'listas.json'), JSON.stringify(listas, null, 1));
const indices = ldp.map((i) => `${statusDe(i).revocationListCredential}#${statusDe(i).revocationListIndex}`);
const colisoes = indices.length - new Set(indices).size;

const res = [];
for (const it of itens) {
  const v = await verificar(it.raw, listas);
  const esperado = it.formato === 'vc+sd-jwt' ? 'nao_verificavel' : it.revogada ? 'revogada' : 'nao_revogada';
  const c = it.sunbird?.checks?.[0] ?? {};
  res.push({ id: it.id, formato: it.formato, revogada: it.revogada, adulterada: it.adulterada,
    assinatura: v.assinatura, motivo: v.motivo, revogacao_externa: v.revogacao, revogacao_esperada: esperado, revogacao_ok: v.revogacao === esperado,
    sunbird_status: it.sunbird?.status ?? it.sunbird?.message ?? JSON.stringify(it.sunbird), sunbird_revoked: c.revoked ?? '', sunbird_proof: c.proof ?? '' });
}
writeFileSync(join(B, 'resultado.json'), JSON.stringify({ listas: urls.length, colisoes_de_indice: colisoes, resultados: res }, null, 1));
const cab = Object.keys(res[0]), q = (v) => `"${String(v).replace(/"/g, '""')}"`;
writeFileSync(join(B, 'resultado.csv'), [cab.join(','), ...res.map((r) => cab.map((k) => q(r[k])).join(','))].join('\n'));
const cont = {};
for (const r of res) { const k = `${r.formato} adulterada=${r.adulterada} revogada=${r.revogada} assinatura=${r.assinatura} rev_externa=${r.revogacao_externa} ok=${r.revogacao_ok} sunbird=${r.sunbird_status}/${r.sunbird_revoked}/${r.sunbird_proof}`; cont[k] = (cont[k] || 0) + 1; }
console.table(cont); console.log({ listas: urls.length, colisoes });
