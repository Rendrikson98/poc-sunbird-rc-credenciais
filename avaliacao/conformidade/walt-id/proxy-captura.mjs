// proxy-captura.mjs — repassa :3401 -> :3400 (oid4vc-service) e grava cada pedido/resposta em resultados/captura-<ts>.jsonl.
// Uso: node walt-id/proxy-captura.mjs   (com OID4VC_PUBLIC_URL=http://host.docker.internal:3401 durante a captura)
import http from 'node:http';
import fs from 'node:fs';

const ALVO = { host: '127.0.0.1', port: 3400 };
const saida = new URL(`./resultados/captura-${Date.now()}.jsonl`, import.meta.url);

http.createServer((req, res) => {
  const partes = [];
  req.on('data', (c) => partes.push(c)).on('end', () => {
    const corpo = Buffer.concat(partes);
    const p = http.request({ ...ALVO, method: req.method, path: req.url, headers: { ...req.headers, host: 'host.docker.internal:3401' } }, (r) => {
      const volta = [];
      r.on('data', (c) => volta.push(c)).on('end', () => {
        const resposta = Buffer.concat(volta);
        fs.appendFileSync(saida, JSON.stringify({
          quando: new Date().toISOString(), metodo: req.method, url: req.url, cabecalhos: req.headers,
          corpo: corpo.toString(), status: r.statusCode, resposta: resposta.toString().slice(0, 4000),
        }) + '\n');
        res.writeHead(r.statusCode, r.headers).end(resposta);
      });
    });
    p.on('error', (e) => { res.writeHead(502).end(String(e)); });
    p.end(corpo);
  });
}).listen(3401, '0.0.0.0', () => console.log('proxy de captura :3401 -> :3400, gravando em', saida.pathname));
