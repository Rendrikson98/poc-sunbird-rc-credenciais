// Tarefas 3.3/3.4: recebe uma Credencial Escolar do GE em carteiras walt.id.
// Uso: [SAIDA=<nome>] node walt-id/fluxo.mjs receber [v2|v1]   (padrão: os dois). Grava em walt-id/resultados/ (SAIDA troca o nome do arquivo da v2).
import fs from 'node:fs';
import { execSync } from 'node:child_process';
import { obterOfertaEscolar } from '../lib/oid4vci-cliente.mjs';

const V2 = 'http://localhost:7006', V1 = 'http://localhost:7001';
const CONTAINER = { v2: 'waltid-avaliacao-wallet-api2-1', v1: 'waltid-avaliacao-wallet-api-1' };
const AUTH = { type: 'email', email: 'avaliacao@example.com', password: 'senha-avaliacao' };

async function req(metodo, url, { json, texto, token } = {}) {
  const headers = {};
  let body;
  if (json !== undefined) { headers['content-type'] = 'application/json'; body = JSON.stringify(json); }
  if (texto !== undefined) { headers['content-type'] = 'text/plain'; body = texto; }
  if (token) headers.authorization = 'Bearer ' + token;
  const r = await fetch(url, { method: metodo, headers, body });
  const t = await r.text();
  let corpo = t; try { corpo = JSON.parse(t); } catch { /* texto */ }
  return { status: r.status, corpo };
}
const logs = (v, desde) => { try { return execSync(`docker logs --since ${desde} ${CONTAINER[v]} 2>&1`, { encoding: 'utf8', maxBuffer: 1 << 26 }).split('\n').slice(-80).join('\n'); } catch (e) { return 'erro ao ler logs: ' + e.message; } };
const gravar = (nome, o) => { fs.writeFileSync(new URL(`./resultados/${nome}.json`, import.meta.url), JSON.stringify(o, null, 2)); console.log(JSON.stringify(o, null, 2)); };

async function v2() {
  const w = (await req('GET', V2 + '/wallet')).corpo;
  let wid = Array.isArray(w) && w.length ? (w[0].walletId || w[0].id || w[0]) : null;
  const prep = [];
  if (!wid) {
    const c = await req('POST', V2 + '/wallet', { json: { noDidStore: false } }); wid = c.corpo.walletId; prep.push(['criar carteira', c]);
    prep.push(['gerar chave', await req('POST', `${V2}/wallet/${wid}/keys/generate`, { json: { backend: 'jwk', keyType: 'secp256r1' } })]);
    prep.push(['criar did:jwk', await req('POST', `${V2}/wallet/${wid}/dids/create`, { json: { method: 'jwk', options: {} } })]);
  }
  const o = await obterOfertaEscolar();
  const desde = new Date(Date.now() - 2000).toISOString();
  const r = await req('POST', `${V2}/wallet/${wid}/credentials/receive`, { json: { offerUrl: o.qr_data } });
  await new Promise((s) => setTimeout(s, 1500));
  const apos = await req('GET', `${V2}/wallet/${wid}/credentials`);
  gravar(process.env.SAIDA || 'v2-sem-correcao', { quando: new Date().toISOString(), versao: '1.2.0', walletId: wid, preparacao: prep, offerUrl: o.qr_data,
    http_status: r.status, resposta: r.corpo, credenciais_apos: apos.corpo, logs_container_ultimas_80_linhas: logs('v2', desde) });
}

async function v1() {
  let l = await req('POST', V1 + '/wallet-api/auth/login', { json: AUTH });
  if (l.status >= 300) { await req('POST', V1 + '/wallet-api/auth/register', { json: { ...AUTH, name: 'avaliacao' } }); l = await req('POST', V1 + '/wallet-api/auth/login', { json: AUTH }); }
  const token = l.corpo.token;
  const wid = (await req('GET', V1 + '/wallet-api/wallet/accounts/wallets', { token })).corpo.wallets[0].id;
  const o = await obterOfertaEscolar();
  const desde = new Date(Date.now() - 2000).toISOString();
  const r = await req('POST', `${V1}/wallet-api/wallet/${wid}/exchange/useOfferRequest`, { texto: o.qr_data, token });
  await new Promise((s) => setTimeout(s, 1500));
  const apos = await req('GET', `${V1}/wallet-api/wallet/${wid}/credentials`, { token });
  const lg = logs('v1', desde);
  const didrcw = lg.split('\n').filter((x) => /did:rcw|resolv|did.*(fail|error|unsupported)/i.test(x));
  gravar('v1-recebimento', { quando: new Date().toISOString(), versao: '1.2.0', walletId: wid, offerUrl: o.qr_data,
    http_status: r.status, resposta: r.corpo, credencial_armazenada: Array.isArray(apos.corpo) && apos.corpo.length > 0,
    credenciais_apos: apos.corpo, linhas_did_rcw_ou_resolucao: didrcw, logs_container_ultimas_80_linhas: lg });
}

// Tarefa 7.1: apresentação OID4VP (carteira -> verificador oid4vc-service). Uso: node walt-id/fluxo.mjs apresentar <v1|v2> [assinado]
const OID4VC = process.env.OID4VC_URL || 'http://localhost:3400';
const decB64 = (x) => JSON.parse(Buffer.from(x, 'base64url').toString('utf8'));
const capturaRecente = (desde) => { // linhas do proxy :3401 (wallet -> verificador) após "desde"
  const dir = new URL('./resultados/', import.meta.url);
  const arq = fs.readdirSync(dir).filter((f) => f.startsWith('captura-')).sort().pop();
  if (!arq) return [];
  return fs.readFileSync(new URL(arq, dir), 'utf8').split(String.fromCharCode(10)).filter(Boolean).map((l) => JSON.parse(l)).filter((e) => e.quando >= desde)
    .map((e) => ({ quando: e.quando, metodo: e.metodo, url: e.url, content_type: e.cabecalhos['content-type'], corpo: e.corpo.slice(0, 1500), status: e.status, resposta: e.resposta.slice(0, 1500) }));
};

async function apresentar(alvo, assinado) {
  if (alvo === 'v1') {
    return gravar('v1-apresentacao', { quando: new Date().toISOString(), resultado: 'nao_aplicavel',
      motivo: 'A carteira walt.id v1 nao armazena nenhuma credencial (a emissao falhou, decisao A35); nao ha o que apresentar.' });
  }
  const w = (await req('GET', V2 + '/wallet')).corpo;
  const wid = w[0].walletId || w[0].id || w[0];
  const lista = (await req('GET', `${V2}/wallet/${wid}/credentials`)).corpo;
  const cred = lista[0];
  const bruta = (await req('GET', `${V2}/wallet/${wid}/credentials/${cred.id}`)).corpo;
  const payload = decB64(bruta.credential.signedWithDisclosures.split('.')[1]);
  const divulgaveis = bruta.credential.disclosures.map((d) => d.name);
  const pedidos = ['nomeCompleto', 'situacaoMatricula'].filter((c) => divulgaveis.includes(c));
  // formato do DCQL: o mesmo que a carteira informa (dc+sd-jwt); o verificador trata vc+sd-jwt e dc+sd-jwt como sinonimos
  const dcql = { credentials: [{ id: 'cred', format: cred.format, meta: { vct_values: [payload.vct] }, claims: pedidos.map((c) => ({ path: [c] })) }] };
  const corpoPedido = { dcql_query: dcql, signed: !!assinado };
  const pedido = await req('POST', OID4VC + '/vp/request', { json: corpoPedido });
  const out = { quando: new Date().toISOString(), modo: assinado ? 'assinado (client_id did:)' : 'nao assinado (redirect_uri:)', walletId: wid, credencial: { id: cred.id, format: cred.format, issuer: cred.issuer, vct: payload.vct, claims_divulgaveis: divulgaveis },
    corpo_pedido: corpoPedido, resposta_pedido: { status: pedido.status, corpo: pedido.corpo } };
  const nome = assinado ? 'v2-apresentacao-assinado' : 'v2-apresentacao';
  if (pedido.status >= 300) return gravar(nome, out);
  const desde = new Date(Date.now() - 1000).toISOString();
  const nodeDesde = new Date().toISOString();
  const uri = pedido.corpo.qr_data;
  out.uri_openid4vp = uri;
  // request_uri e client_id como a carteira os recebe (para inspecionar o objeto de requisicao)
  const ro = await req('GET', pedido.corpo.request_uri);
  out.request_object_inspecao = { status: ro.status, corpo: typeof ro.corpo === 'string' && ro.corpo.split('.').length === 3 ? { cabecalho: decB64(ro.corpo.split('.')[0]), payload: decB64(ro.corpo.split('.')[1]) } : ro.corpo };
  const pres = await req('POST', `${V2}/wallet/${wid}/credentials/present`, { json: { requestUrl: uri } });
  await new Promise((s) => setTimeout(s, 1500));
  const st = await req('GET', `${OID4VC}/vp/status/${pedido.corpo.transaction_id}`);
  out.carteira = { http_status: pres.status, resposta: pres.corpo };
  out.verificador = { http_status: st.status, resultado: st.corpo, verified: st.corpo && st.corpo.status === 'verified', checks: st.corpo && st.corpo.checks };
  out.captura_proxy = capturaRecente(nodeDesde);
  if (!out.verificador.verified || pres.status >= 300) out.logs_container_ultimas_80_linhas = logs('v2', desde);
  gravar(nome, out);
}

const [modo, alvo, extra] = process.argv.slice(2);
if (modo === 'apresentar') {
  if (!['v1', 'v2'].includes(alvo)) { console.error('uso: node walt-id/fluxo.mjs apresentar <v1|v2> [assinado]'); process.exit(1); }
  await apresentar(alvo, extra === 'assinado');
  process.exit(0);
}
if (modo !== 'receber') { console.error('uso: node walt-id/fluxo.mjs receber [v2|v1]'); process.exit(1); }
if (!alvo || alvo === 'v2') await v2();
if (!alvo || alvo === 'v1') await v1();
