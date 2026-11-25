#!/usr/bin/env node
/* serve.mjs — servidor estático + proxy reverso, Node puro (sem dependências).
 *
 * Por quê: a UI roda no navegador e chama três serviços em portas diferentes
 * (identity:3332, credential-schema:3333, credential:3000). Chamadas diretas do
 * browser podem esbarrar em CORS. Este proxy serve a UI e os três serviços sob
 * a MESMA origem, eliminando o problema.
 *
 * Rotas:
 *   GET  /                      -> index.html
 *   GET  /app.js, /*.css etc.   -> arquivos estáticos desta pasta
 *   ANY  /api/identity/<path>   -> http://localhost:3332/<path>
 *   ANY  /api/schema/<path>     -> http://localhost:3333/<path>
 *   ANY  /api/credential/<path> -> http://localhost:3000/<path>
 *
 * O prefixo /api/<svc> é removido antes de repassar, então /api/identity/health
 * vira GET http://localhost:3332/health. (O Swagger de cada serviço fica em
 * /api/identity/api, /api/schema/api, /api/credential/api — sem colisão, já que
 * aqui /api é só o nosso prefixo de roteamento.)
 *
 * Uso:
 *   node serve.mjs                 # porta 5050
 *   PORT=8088 node serve.mjs       # porta custom
 *   IDENTITY_URL=... SCHEMA_URL=... CREDENTIAL_URL=... node serve.mjs
 *
 * Depois, abra http://localhost:5050 e, em "Configurações", clique em
 * "Usar proxy (/api/*)".
 */

import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const PORT = Number(process.env.PORT || 5050);
const TARGETS = {
  identity: process.env.IDENTITY_URL || 'http://localhost:3332',
  schema: process.env.SCHEMA_URL || 'http://localhost:3333',
  credential: process.env.CREDENTIAL_URL || 'http://localhost:3000',
  oid4vc: process.env.OID4VC_URL || 'http://localhost:3400',
};

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
};

function send(res, status, body, headers = {}) {
  res.writeHead(status, headers);
  res.end(body);
}

// Repassa a requisição para o serviço-alvo, removendo o prefixo /api/<svc>.
function proxy(req, res, svc, restPath) {
  const target = TARGETS[svc];
  if (!target) return send(res, 502, `Serviço desconhecido: ${svc}`);

  const targetUrl = new URL(restPath || '/', target);
  // preserva querystring
  const qIndex = req.url.indexOf('?');
  if (qIndex >= 0) targetUrl.search = req.url.slice(qIndex);

  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const payload = Buffer.concat(chunks);
    const headers = { ...req.headers };
    delete headers.host; // deixa o node setar o Host do alvo
    headers['host'] = targetUrl.host;

    const opts = {
      protocol: targetUrl.protocol,
      hostname: targetUrl.hostname,
      port: targetUrl.port,
      path: targetUrl.pathname + targetUrl.search,
      method: req.method,
      headers,
    };

    const upstream = http.request(opts, (up) => {
      res.writeHead(up.statusCode || 502, up.headers);
      up.pipe(res);
    });
    upstream.on('error', (err) => {
      send(res, 502, JSON.stringify({
        error: 'Proxy não conseguiu alcançar o serviço',
        service: svc,
        target: target,
        detail: String(err),
      }), { 'Content-Type': 'application/json' });
    });
    if (payload.length) upstream.write(payload);
    upstream.end();
  });
}

async function serveStatic(res, urlPath) {
  let rel = urlPath === '/' ? '/index.html' : urlPath;
  rel = rel.split('?')[0];
  // impede path traversal
  const safe = path.normalize(path.join(__dirname, rel));
  if (!safe.startsWith(__dirname)) return send(res, 403, 'Forbidden');
  try {
    const data = await readFile(safe);
    const ext = path.extname(safe);
    // no-cache: o navegador revalida a cada carga, então mudanças nos arquivos
    // da POC aparecem num simples recarregar.
    send(res, 200, data, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  } catch (_) {
    send(res, 404, 'Not found');
  }
}

const server = http.createServer((req, res) => {
  const url = req.url || '/';

  // /api/<svc>/<rest...>
  const m = url.match(/^\/api\/(identity|schema|credential|oid4vc)(\/[^?]*)?(\?.*)?$/);
  if (m) {
    const svc = m[1];
    const rest = m[2] || '/';
    return proxy(req, res, svc, rest);
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return send(res, 405, 'Method not allowed');
  }
  serveStatic(res, url);
});

server.listen(PORT, () => {
  console.log(`\n  Console de Credenciais (POC) rodando em:\n    http://localhost:${PORT}\n`);
  console.log('  Proxy de API:');
  for (const [svc, t] of Object.entries(TARGETS)) {
    console.log(`    /api/${svc}/*  ->  ${t}`);
  }
  console.log('\n  Na UI, abra "Configurações" e clique em "Usar proxy (/api/*)".\n');
});
