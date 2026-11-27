// status-list-evidencia.mjs <antes|depois> — emite 1 ldp_vc direto no credentials-service (mesmo corpo da gestão escolar,
// sem tocar nos dados da GE, A20) e grava se a credencial saiu com credentialStatus + o trecho do log do container.
// Requer STATUS_LIST_ENABLED=true no container `credential`.
import fs from 'node:fs';
import { execSync } from 'node:child_process';

const rotulo = process.argv[2];
if (!['antes', 'depois'].includes(rotulo)) { console.error('uso: node status-list-evidencia.mjs <antes|depois>'); process.exit(2); }
const j = async (url, init) => { const r = await fetch(url, init); const t = await r.text(); if (!r.ok) throw new Error(`${url} -> ${r.status} ${t.slice(0, 300)}`); return JSON.parse(t); };

const amostra = JSON.parse(fs.readFileSync(new URL('../verificador-externo/amostra-a/amostra.json', import.meta.url)));
const base = (amostra.itens || amostra.amostra || amostra).find((i) => i.formato === 'ldp_vc' && !i.revogada && !i.adulterada);
const cred = base.raw || base.credencial;
const cfgs = await j('http://localhost:3333/credential-schema/oid4vci-configs');
const cfg = cfgs.find((c) => c.name === cred.type[1] && c.formats?.includes('ldp_vc'));
if (!cfg) throw new Error(`schema ${cred.type[1]} não encontrado`);

const desde = new Date(Date.now() - 2000).toISOString();
const res = await j('http://localhost:3000/credentials/issue', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    credential: { '@context': cred['@context'], type: cred.type, issuer: cred.issuer, issuanceDate: new Date().toISOString(), credentialSubject: cred.credentialSubject },
    credentialSchemaId: cfg.schemaId, credentialSchemaVersion: cfg.version, tags: ['avaliacao-status-list-' + rotulo],
  }),
});
await new Promise((r) => setTimeout(r, 1500));
const log = execSync(`docker logs --since ${desde} sunbird-rc-core-credential-1 2>&1`, { encoding: 'utf8' })
  .split('\n').filter((l) => /error|status|revocation|base64/i.test(l)).map((l) => l.replace(/\x1b\[[0-9;]*m/g, '')).slice(-15);
const flag = execSync('docker exec sunbird-rc-core-credential-1 printenv STATUS_LIST_ENABLED', { encoding: 'utf8' }).trim();
const c = res.credential;
const saida = { rotulo, quando: new Date().toISOString(), STATUS_LIST_ENABLED_no_container: flag, credencialId: c.id,
  tem_credentialStatus: !!c.credentialStatus, credentialStatus: c.credentialStatus ?? null, log_relevante: log, credencial: c };
fs.mkdirSync(new URL('./resultados/', import.meta.url), { recursive: true });
fs.writeFileSync(new URL(`./resultados/status-list-${rotulo}.json`, import.meta.url), JSON.stringify(saida, null, 1));
console.log({ rotulo, flag, id: c.id, tem_credentialStatus: saida.tem_credentialStatus, log });
