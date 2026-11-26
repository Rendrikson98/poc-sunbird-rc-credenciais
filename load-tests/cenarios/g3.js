// G3. Verificação no Portal de Serviços: passe do transporte escolar (gestão escolar).
// Simula (verificador/app.js, modelo "Transporte escolar"): o verificador cria o pedido OID4VP (DCQL igual ao da página:
//   iss, jti, nomeCompleto, escola, serie, turno, validoAte), a carteira apresenta (SD-JWT + KB-JWT, só o pedido),
//   o verificador lê o status e confere emissor (iss = autor do schema), revogação (consulta pelo jti) e validade.
//   Uma consulta de status por iteração (a página consulta a cada 1,5 s; o aluno responde antes da primeira).
// As carteiras são preparadas no setup() (não medido): G3_CARTEIRAS (padrão 50) alunos espaçados em ge-seed.json
//   resgatam a Credencial Escolar; cada iteração usa uma delas ao acaso (cada apresentação tem pedido/nonce novo).
// Taxa: D05 G3 (carga 5/s; pico 15/s; estresse até 50/s), em lib/perfis.js.
// Seed: node seed/ge-seed.mjs --alunos 5000 --emitir-escolar
// Rodar (a partir de load-tests/):  PERFIL=smoke|carga|pico|estresse k6 run cenarios/g3.js
import { SharedArray } from 'k6/data';
import { check } from 'k6';
import { montarScenarios, limites, OPCOES_BASE } from '../lib/perfis.js';
import { criarFluxo } from '../lib/fluxo.js';
import { criarResumo } from '../lib/resumo.js';
import { GE_OID4VC, apiGe } from '../lib/http.js';
import { ofertaGe } from '../lib/emissor.js';
import { receber, lerPedido, apresentar } from '../lib/carteira.js';
import { dcqlEscolar, CAMPOS_GE, criarPedido, statusPedido, verificacaoOk, statusCredencial } from '../lib/verificador.js';
import { registrarErro } from '../lib/ge.js';

const seed = new SharedArray('seed', () => { const s = JSON.parse(open('../.dados/ge-seed.json')); return [{ confianca: s.confianca, escolares: s.escolares }]; });
const fluxo = criarFluxo('g3_validacao');

export const options = {
  ...OPCOES_BASE, setupTimeout: '10m',
  scenarios: montarScenarios('g3_validacao'), thresholds: limites([{ id: 'g3_validacao', tipo: 'interativo' }]),
};

// Resgata G3_CARTEIRAS credenciais (alunos espaçados na lista) e devolve as entradas (JSON puro, DF02).
export async function setup() {
  const n = Number(__ENV.G3_CARTEIRAS) || 50;
  const { escolares, confianca } = seed[0];
  const passo = Math.max(1, Math.floor(escolares.length / n));
  const carteiras = [];
  for (let i = 0; i < n && i * passo < escolares.length; i++) {
    const e = escolares[i * passo];
    carteiras.push(await receber(ofertaGe(e.emissaoId, e.cpf, e.nascimento, { tag: 'setup_' }).qr_data, { tag: 'setup_' }));
  }
  return { carteiras, vct: confianca.escolar.vct, trustedDid: confianca.issuerDid };
}

export default async function (dados) {
  const cred = dados.carteiras[Math.floor(Math.random() * dados.carteiras.length)];
  const r = await fluxo.executar(async () => {
    const { transactionId, qr } = criarPedido(GE_OID4VC, dcqlEscolar(dados.vct, CAMPOS_GE.transporte));
    await apresentar(cred, lerPedido(qr));
    const st = statusPedido(GE_OID4VC, transactionId);
    const v = verificacaoOk(st);
    if (!v.ok) throw new Error(`verificação falhou: status ${st.status}, checks ruins ${v.ruins.join(',')}, ${JSON.stringify(st.error || '')}`);
    const c = (st.claims || {}).cred || {};
    if (c.iss !== dados.trustedDid) throw new Error('emissor não reconhecido: ' + c.iss);
    if (statusCredencial(apiGe('credential'), c.jti) !== 'ISSUED') throw new Error('credencial não está ISSUED (revogada ou sem resposta)');
    if (c.validoAte && String(c.validoAte) < new Date().toISOString().slice(0, 10)) throw new Error('credencial vencida');
    if (!c.nomeCompleto || c.cpf || c.historico) throw new Error('revelações fora do pedido: ' + Object.keys(c).join(','));
  });
  check(r, { 'passe verificado': (x) => x.ok });
  registrarErro('g3', r);
}

export const handleSummary = criarResumo('g3');
