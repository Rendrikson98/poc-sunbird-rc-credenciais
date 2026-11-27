// rodar-amostra.mjs — Fase 2: roda o verificador externo sobre amostra-a/amostra.json.
// 1) com rede: snapshot de contextos/DIDs e busca dos tokens da carteira walt.id; 2) SEM rede: verifica tudo.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { verificar } from './verificar.mjs';

const AQUI = dirname(fileURLToPath(import.meta.url));
const A = join(AQUI, 'amostra-a');
const WALT = process.env.WALT_URL || 'http://localhost:7006';
const { itens } = JSON.parse(readFileSync(join(A, 'amostra.json'), 'utf8'));

// ---- fase com rede ----
const tmp = join(tmpdir(), 'snap-amostra-a'); mkdirSync(tmp, { recursive: true });
const arquivos = [];
const um = itens.find((i) => i.formato === 'ldp_vc');
writeFileSync(join(tmp, 'ldp.json'), JSON.stringify(um.raw)); arquivos.push(join(tmp, 'ldp.json'));
const iss = new Set(itens.filter((i) => i.formato === 'vc+sd-jwt').map((i) => JSON.parse(Buffer.from(i.raw.split('.')[1], 'base64url')).iss));
[...iss].forEach((d, n) => { const f = join(tmp, `sd${n}.json`); writeFileSync(f, JSON.stringify({ '@context': [], issuer: d })); arquivos.push(f); });
const sn = spawnSync(process.execPath, [join(AQUI, 'snapshot.mjs'), ...arquivos], { encoding: 'utf8' });
console.log(sn.stdout, sn.stderr); if (sn.status) throw new Error('snapshot falhou');

const walt = [];
try {
  for (const w of await (await fetch(`${WALT}/wallet`)).json())
    for (const c of await (await fetch(`${WALT}/wallet/${w}/credentials`)).json()) {
      const d = await (await fetch(`${WALT}/wallet/${w}/credentials/${c.id}`)).json();
      walt.push({ carteira: w, credId: c.id, formato: c.format, issuer: c.issuer, raw: d.credential?.signedWithDisclosures ?? d.credential?.signed });
    }
} catch (e) { console.log('walt.id indisponível:', e.message); }

// ---- fase offline: qualquer fetch é erro ----
let tentativasRede = 0;
globalThis.fetch = () => { tentativasRede++; throw new Error('rede proibida durante a verificação'); };
const res = [];
for (const it of itens) {
  const v = await verificar(it.raw);
  const checks = it.sunbird?.checks?.[0] ?? {};
  res.push({ id: it.id, formato: it.formato, revogada: it.revogada, adulterada: it.adulterada,
    assinatura: v.assinatura, motivo: v.motivo, revogacao_externa: v.revogacao,
    sunbird_status: it.sunbird?.status ?? it.sunbird?.message ?? JSON.stringify(it.sunbird), sunbird_revoked: checks.revoked ?? '', sunbird_proof: checks.proof ?? '' });
}
const cruz = [];
for (const w of walt) { const v = w.raw ? await verificar(w.raw) : { assinatura: 'invalida', motivo: 'token bruto ausente' }; cruz.push({ ...w, raw: undefined, tamanho: w.raw?.length, verificacao: v }); }
if (tentativasRede) throw new Error('houve tentativa de rede na verificação');

writeFileSync(join(A, 'resultado.json'), JSON.stringify({ rede_durante_verificacao: tentativasRede, resultados: res }, null, 1));
const cab = Object.keys(res[0]);
const csv = (v) => `"${String(v).replace(/"/g, '""')}"`;
writeFileSync(join(A, 'resultado.csv'), [cab.join(','), ...res.map((r) => cab.map((k) => csv(r[k])).join(','))].join('\n'));
writeFileSync(join(A, 'walt-id-cruzamento.json'), JSON.stringify(cruz, null, 1));

const cont = {};
for (const r of res) { const k = `${r.formato} adulterada=${r.adulterada} assinatura=${r.assinatura} rev_externa=${r.revogacao_externa} sunbird_revoked=${r.sunbird_revoked}`; cont[k] = (cont[k] || 0) + 1; }
console.table(cont); console.log('walt.id:', cruz.map((c) => `${c.credId} ${c.verificacao.assinatura} ${c.verificacao.motivo}`));
