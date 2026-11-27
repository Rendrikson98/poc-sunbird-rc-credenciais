// Baixa UMA vez os @context e o DID document do emissor para uso offline pelo verificador.
// Uso: node snapshot.mjs <credencial.json> [...]   (env DID_RESOLVER, default http://localhost:3332/did/resolve/)
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const AQUI = dirname(fileURLToPath(import.meta.url));
export const DIR_CONTEXTOS = join(AQUI, 'contextos');
export const DIR_DIDS = join(AQUI, 'dids');
export const nomeArquivo = (chave) => encodeURIComponent(chave) + '.json';
const RESOLVER = process.env.DID_RESOLVER || 'http://localhost:3332/did/resolve/';

const urlsDeContexto = (ctx, acc = new Set()) => {
  if (typeof ctx === 'string') acc.add(ctx);
  else if (Array.isArray(ctx)) ctx.forEach((c) => urlsDeContexto(c, acc));
  return acc; // objetos inline não precisam de download
};

async function baixar(url, destino) {
  if (existsSync(destino)) return;
  const r = await fetch(url, { headers: { accept: 'application/ld+json, application/json' } });
  if (!r.ok) throw new Error(`${url} -> HTTP ${r.status}`);
  writeFileSync(destino, JSON.stringify(await r.json(), null, 2));
  console.log('baixado:', url);
}

async function tratar(cred) {
  const ctxs = urlsDeContexto(cred['@context']);
  const did = typeof cred.issuer === 'string' ? cred.issuer : cred.issuer?.id;
  for (const p of [].concat(cred.proof ?? [])) urlsDeContexto(p['@context'], ctxs);
  for (const u of ctxs) await baixar(u, join(DIR_CONTEXTOS, nomeArquivo(u)));
  if (did) await baixar(RESOLVER + did, join(DIR_DIDS, nomeArquivo(did)));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  mkdirSync(DIR_CONTEXTOS, { recursive: true });
  mkdirSync(DIR_DIDS, { recursive: true });
  for (const f of process.argv.slice(2)) await tratar(JSON.parse(readFileSync(f, 'utf8')));
}
