// G1. Resgate em massa da Credencial Escolar pelo APP do aluno (gestão escolar).
// Simula: consulta por CPF+nascimento -> lista -> oferta -> token -> credencial com prova de posse -> confirmação
//   (jornada/app.js). A carteira (lib/carteira.js) faz oferta/token/credencial; o fluxo inteiro é a métrica
//   principal: fluxo_g1_resgate_ms / _ok.
// Taxa: D05 G1 (carga 4,3/s; pico 13/s; estresse até 45/s), em lib/perfis.js.
// Seed: node seed/ge-seed.mjs --alunos 5000 --emitir-escolar   (carga; --alunos 20000 no pico, D06)
// Rodar (a partir de load-tests/):  PERFIL=smoke|carga|pico|estresse k6 run cenarios/g1.js
import { SharedArray } from 'k6/data';
import { check } from 'k6';
import { montarScenarios, limites, OPCOES_BASE } from '../lib/perfis.js';
import { criarFluxo } from '../lib/fluxo.js';
import { criarResumo } from '../lib/resumo.js';
import { consultaGe, ofertaGe, confirmarResgateGe } from '../lib/emissor.js';
import { receber } from '../lib/carteira.js';
import { registrarErro } from '../lib/ge.js';

const escolares = new SharedArray('escolares', () => JSON.parse(open('../.dados/ge-seed.json')).escolares);
const fluxo = criarFluxo('g1_resgate');

export const options = { ...OPCOES_BASE, scenarios: montarScenarios('g1_resgate'), thresholds: limites([{ id: 'g1_resgate', tipo: 'interativo' }]) };

export default async function () {
  const e = escolares[Math.floor(Math.random() * escolares.length)];
  const r = await fluxo.executar(async () => {
    const lista = consultaGe(e.cpf, e.nascimento);
    if (!lista.itens.some((i) => i.id === e.emissaoId)) throw new Error('a consulta não lista a credencial ' + e.emissaoId);
    const oferta = ofertaGe(e.emissaoId, e.cpf, e.nascimento);
    const cred = await receber(oferta.qr_data);
    confirmarResgateGe(e.emissaoId, e.cpf, e.nascimento); // o APP ignora falha aqui
    if (cred.format !== 'vc+sd-jwt' || cred.claims.numeroMatricula !== e.numeroMatricula) throw new Error('credencial recebida não é a do aluno');
    return cred;
  });
  check(r, { 'resgate completo': (x) => x.ok });
  registrarErro('g1', r);
}

export const handleSummary = criarResumo('g1');
