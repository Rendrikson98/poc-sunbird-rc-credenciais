// u3.js — U3: fim do prazo do estágio, candidatura com a Credencial Acadêmica (portal TechNova, estagio.js).
// Simula: o portal cria o pedido com o DCQL do estágio (iss, jti, nomeCompleto, curso, situacaoMatricula, periodos:
// histórico completo, 8 períodos), a carteira apresenta, o portal consulta o status e a revogação pelo jti e aplica
// aceitarDados (emissor confiável, não revogada, campos presentes). O polling a cada 1,5 s do portal é um único GET
// no momento em que o pedido já está verificado (como o totem em u1, sem os polls vazios).
// Taxa: D05 U3 (carga 0,2/s; pico 1/s; estresse até 8/s). Limite: interativo (D08).
// Pré-requisitos: backend e Universidade DPI (5050) no ar; `node seed/dpi-seed.mjs`. O setup() resgata as credenciais.
// Rodar (de load-tests/):  PERFIL=smoke "/c/Program Files/k6/k6.exe" run cenarios/u3.js     (carga|pico|estresse idem)
//   Credenciais no setup: CREDENCIAIS (padrão 20).
import { montarScenarios, limites, OPCOES_BASE } from '../lib/perfis.js';
import { criarFluxo } from '../lib/fluxo.js';
import { criarResumo } from '../lib/resumo.js';
import { DPI_OID4VC, apiDpi } from '../lib/http.js';
import { ofertaDpi } from '../lib/emissor.js';
import { receber, lerPedido, apresentar } from '../lib/carteira.js';
import { dcqlEstagio, criarPedido, statusPedido, statusCredencial } from '../lib/verificador.js';

const dpi = JSON.parse(open('../.dados/dpi.json'));
const fluxo = criarFluxo('u3_candidatura');
const N_CRED = Number(__ENV.CREDENCIAIS) || 20;

export const options = { ...OPCOES_BASE, scenarios: montarScenarios('u3_candidatura'), thresholds: limites([{ id: 'u3_candidatura', tipo: 'interativo' }]) };

export async function setup() {
  const creds = [];
  for (const a of dpi.alunos.slice(0, N_CRED)) creds.push(await receber(ofertaDpi(dpi, a).qr_data, { oid4vcBase: DPI_OID4VC, tag: 'setup_' }));
  return { creds };
}

// aceitarDados de estagio.js
function aceitarDados(c, trustedDid, status) {
  if (!c || c.iss !== trustedDid || status !== 'ISSUED') return false;
  return ['nomeCompleto', 'curso', 'situacaoMatricula', 'periodos'].every((k) => c[k] !== undefined);
}

export default async function (dados) {
  const cred = dados.creds[Math.floor(Math.random() * dados.creds.length)];
  const r = await fluxo.executar(async () => {
    const { transactionId, qr } = criarPedido(DPI_OID4VC, dcqlEstagio(dpi.credencial.vct));  // portal
    await apresentar(cred, lerPedido(qr, { oid4vcBase: DPI_OID4VC }));                       // carteira
    const st = statusPedido(DPI_OID4VC, transactionId);                                      // portal
    if (st.status !== 'verified') throw new Error('pedido não verificado: ' + st.status + ' ' + JSON.stringify(st.error || ''));
    const claims = st.claims && st.claims.academico;
    const status = statusCredencial(apiDpi('credential'), claims && claims.jti);
    if (!aceitarDados(claims, dpi.issuerDid, status)) throw new Error('dados não aceitos: ' + status + ' ' + JSON.stringify(Object.keys(claims || {})));
    if (!Array.isArray(claims.periodos) || claims.periodos.length !== 8) throw new Error('histórico incompleto');
  });
  if (!r.ok) console.error('u3: ' + r.erro.message);
}

export const handleSummary = criarResumo('u3');
