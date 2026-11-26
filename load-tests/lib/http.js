// http.js — helpers JSON sobre k6/http: tag `name` por etapa, status esperado e erro descritivo.
import http from 'k6/http';

// Bases (D02): os testes passam pelos servidores das POCs, nunca pelo backend direto.
export const GE_URL = (__ENV.GE_URL || 'http://localhost:5070').replace(/\/$/, '');
export const DPI_URL = (__ENV.DPI_URL || 'http://localhost:5050').replace(/\/$/, '');
// Base do oid4vc/identity de cada POC (as duas expõem /api/<svc>, ver gestao-escolar/server.mjs e credential-ui/serve.mjs).
export const GE_OID4VC = GE_URL + '/api/oid4vc';
export const DPI_OID4VC = DPI_URL + '/api/oid4vc';
export const apiGe = (svc) => `${GE_URL}/api/${svc}`;
export const apiDpi = (svc) => `${DPI_URL}/api/${svc}`;

const tentaJson = (txt) => { try { return txt ? JSON.parse(txt) : null; } catch (_) { return txt; } };

/**
 * Requisição sem lançar erro por status. Devolve { status, dados, res }.
 * opts: { name (tag da etapa), token, headers, ok: [200], timeout, tags, binario }
 * `ok` define os status esperados: o k6 só conta como falha (http_req_failed) o que estiver fora.
 */
export function bruto(metodo, url, corpo, opts = {}) {
  const headers = Object.assign({}, opts.headers);
  if (corpo !== undefined && corpo !== null) headers['Content-Type'] = 'application/json';
  if (opts.token) headers.Authorization = 'Bearer ' + opts.token;
  const params = {
    headers,
    tags: Object.assign({ name: opts.name || url }, opts.tags),
    timeout: opts.timeout || '60s',
    responseCallback: http.expectedStatuses(...(opts.ok || [200])),
  };
  if (opts.binario) params.responseType = 'binary';
  const res = http.request(metodo, url, corpo === undefined || corpo === null ? null : JSON.stringify(corpo), params);
  return { status: res.status, dados: opts.binario ? res.body : tentaJson(res.body), res };
}

function chamar(metodo, url, corpo, opts = {}) {
  const r = bruto(metodo, url, corpo, opts);
  const esperados = opts.ok || [200];
  if (!esperados.includes(r.status)) {
    const txt = opts.binario ? '' : String(r.res.body || '');
    throw new Error(`[${opts.name || url}] ${metodo} ${url} -> HTTP ${r.status}${r.res.error ? ' (' + r.res.error + ')' : ''}: ${txt.slice(0, 300)}`);
  }
  return r.dados;
}

// Todos lançam Error (mensagem com etapa, URL, status e 300 caracteres do corpo) se o status não estiver em opts.ok.
export const get = (url, opts) => chamar('GET', url, undefined, opts);
export const post = (url, corpo, opts) => chamar('POST', url, corpo === undefined ? {} : corpo, opts);
export const put = (url, corpo, opts) => chamar('PUT', url, corpo, opts);
