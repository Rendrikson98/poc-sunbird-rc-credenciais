// u1.js — U1: Restaurante Universitário no almoço (Universidade DPI).
// Simula: cada iteração = um aluno na catraca. O totem cria o pedido (DCQL do restaurante), a carteira lê e apresenta,
// o totem consulta o status, consulta a revogação pelo jti e aplica a regra de acesso de restaurante.js.
// Fundo: os totens ficam com o QR na tela: polling a cada 1,5 s e renovação do pedido aos 270 s (cenário `totens`).
// Taxa: D05 U1 (carga 1,7/s com 8 totens; pico 3,5/s; estresse até 20/s). Meta D08: p95 do fluxo < 2 s.
// Pré-requisitos: backend e Universidade DPI (5050) no ar; `node seed/dpi-seed.mjs`. O setup() resgata as credenciais.
// Rodar (de load-tests/):  PERFIL=smoke "/c/Program Files/k6/k6.exe" run cenarios/u1.js     (carga|pico|estresse idem)
//   Sem os totens de fundo: TOTENS=0.   Credenciais no setup: CREDENCIAIS (padrão 20).
import { sleep } from 'k6';
import exec from 'k6/execution';
import { montarScenarios, limites, taxaDe, PERFIL, OPCOES_BASE } from '../lib/perfis.js';
import { criarFluxo } from '../lib/fluxo.js';
import { criarResumo } from '../lib/resumo.js';
import { DPI_OID4VC, apiDpi, bruto } from '../lib/http.js';
import { ofertaDpi } from '../lib/emissor.js';
import { receber, lerPedido, apresentar } from '../lib/carteira.js';
import { dcqlRestaurante, criarPedido, statusPedido, statusCredencial } from '../lib/verificador.js';

const dpi = JSON.parse(open('../.dados/dpi.json')); // 0,4 MB: aceitável no init (só 1 arquivo, usado inteiro no setup)
const fluxo = criarFluxo('u1_restaurante');
const POLL_S = 1.5, RENOVA_S = 270; // POLL_MS e RENEW_AFTER_S de restaurante.js
const N_CRED = Number(__ENV.CREDENCIAIS) || 20;

// Totens de fundo: 8 totens para 1,7/s (D05), proporcional à taxa; 0 desliga.
const nTotens = __ENV.TOTENS !== undefined ? Number(__ENV.TOTENS) : (PERFIL === 'smoke' ? 1 : Math.max(1, Math.round((taxaDe('u1_restaurante') * 8) / 1.7)));
export const scenarios = montarScenarios('u1_restaurante');
const ativo = scenarios.u1_restaurante;
export const totalS = ativo.stages ? ativo.stages.reduce((s, e) => s + Number(/\d+/.exec(e.duration)[0]) * (/m/.test(e.duration) ? 60 : 1), 0) : Number(/\d+/.exec(ativo.duration)[0]) * (/m/.test(ativo.duration) ? 60 : 1);
if (nTotens > 0) scenarios.totens = { executor: 'constant-vus', vus: nTotens, duration: totalS + 's', exec: 'totem', gracefulStop: '0s', tags: { fluxo: 'u1_totem_fundo', perfil: PERFIL } };

export const options = { ...OPCOES_BASE, scenarios, thresholds: limites([{ id: 'u1_restaurante', tipo: 'restaurante' }]) };

export async function setup() {
  const creds = [];
  for (const a of dpi.alunos.slice(0, N_CRED)) creds.push(await receber(ofertaDpi(dpi, a).qr_data, { oid4vcBase: DPI_OID4VC, tag: 'setup_' }));
  return { creds };
}

const hoje = () => new Date().toISOString().slice(0, 10); // hojeISO() usa a data local; o UTC difere só após 21h

// Regra de acesso de restaurante.js (avaliarAcesso).
function avaliarAcesso(c, trustedDid, status) {
  if (!c || c.iss !== trustedDid || status !== 'ISSUED') return false;
  return typeof c.validoAte === 'string' && c.validoAte >= hoje() && c.situacaoMatricula === 'ATIVA';
}

export default async function (dados) {
  const cred = dados.creds[Math.floor(Math.random() * dados.creds.length)];
  const r = await fluxo.executar(async () => {
    const { transactionId, qr } = criarPedido(DPI_OID4VC, dcqlRestaurante(dpi.credencial.vct));  // totem
    await apresentar(cred, lerPedido(qr, { oid4vcBase: DPI_OID4VC }));                          // carteira
    const st = statusPedido(DPI_OID4VC, transactionId);                                         // totem (polling que acha 'verified')
    if (st.status !== 'verified') throw new Error('pedido não verificado: ' + st.status + ' ' + JSON.stringify(st.error || ''));
    const claims = st.claims && st.claims.vinculo;
    const status = statusCredencial(apiDpi('credential'), claims && claims.jti);
    if (!avaliarAcesso(claims, dpi.issuerDid, status)) throw new Error('acesso negado: ' + JSON.stringify({ claims, status }));
  });
  if (!r.ok) console.error('u1: ' + r.erro.message);
}

// Um totem: cria o pedido, faz polling a cada POLL_S durante RENOVA_S e renova. Nunca é apresentado (QR parado na tela).
export function totem() {
  const fim = exec.scenario.startTime + totalS * 1000;
  const { transactionId } = criarPedido(DPI_OID4VC, dcqlRestaurante(dpi.credencial.vct), 'fundo_');
  const ate = Math.min(Date.now() + RENOVA_S * 1000, fim);
  while (Date.now() < ate) {
    bruto('GET', `${DPI_OID4VC}/vp/status/${transactionId}`, undefined, { name: 'fundo_vp_status', ok: [200, 404] });
    sleep(POLL_S);
  }
}

export const handleSummary = criarResumo('u1');
