// M1. Carga mista (D05): U1 `pico` (com os totens de fundo, DU03) ao mesmo tempo que o G2 dispara e esvazia um lote
// de certificados (gestão escolar). Mede se a emissão em lote (GE, :5070) degrada a catraca do RU (DPI, :5050), no mesmo
// backend. Métrica principal: p95 do U1 < 2 s (D08), a comparar com o U1 `pico` isolado (cenarios/u1.js, PERFIL=pico).
// Reaproveita u1.js (fluxo, totens, setup) e g2.js (lote, texto do resumo): nada copiado.
// Duração: o patamar do U1 vai a 10m (DURACAO) para cobrir o lote (~8-9 min a ~600 cert/min); veja DM02.
//   m1_u1_ms{fase:lote} = chamadas nos primeiros LOTE_MIN min (padrão 9); {fase:pos} = depois (o lote já acabou).
// Seed: node seed/ge-seed.mjs --alunos 5000 --concluintes 5000 --emitir-escolar  e  node seed/dpi-seed.mjs --alunos 2000
// Rodar (de load-tests/): PERFIL=pico LOTE=5000 k6 run cenarios/m1.js   (smoke: PERFIL=smoke, seed 100/50)
// O lote vale o seed; `LOTE` só silencia o aviso do G2 (no perfil `pico` ele esperaria 20.000).
import '../lib/duracao-padrao.js';
import { Trend } from 'k6/metrics';
import { OPCOES_BASE, limites, scenarioUnico, PERFIL } from '../lib/perfis.js';
import { criarResumo } from '../lib/resumo.js';
import { comFase, decorridoS, linhasFases } from '../lib/fase.js';
import u1Default, { scenarios as scU1, setup as setupU1, totem as totemU1 } from './u1.js';
import g2Default, { textoLote } from './g2.js';

const tU1 = new Trend('m1_u1_ms', true);
const LOTE_MIN = Number(__ENV.LOTE_MIN) || 9;
const fase = () => (decorridoS() < LOTE_MIN * 60 ? 'lote' : 'pos');

const scenarios = { ...scU1, u1_restaurante: { ...scU1.u1_restaurante, exec: 'u1' }, g2_lote: scenarioUnico('g2') };
export const options = {
  ...OPCOES_BASE, scenarios,
  thresholds: {
    ...limites([{ id: 'u1_restaurante', tipo: 'restaurante' }]), // http_req_failed, fluxo_u1_restaurante_ms p95 < 2 s e _ok
    ...(PERFIL === 'estresse' ? {} : { 'm1_u1_ms{fase:lote}': ['p(95)<2000'], 'm1_u1_ms{fase:pos}': ['max>=0'] }),
    g2_falhas: ['count==0'], fluxo_g2_lote_ok: ['rate==1'],
  },
};

export const setup = setupU1;
export const totem = totemU1;
export const u1 = (dados) => comFase(tU1, fase, () => u1Default(dados));
export const g2 = g2Default;

const resumoPadrao = criarResumo('m1');
export function handleSummary(data) {
  const saida = resumoPadrao(data);
  const extra = [
    ...linhasFases(data, '\nU1 durante e depois do lote (M1): comparar com o U1 pico isolado', 'm1_u1_ms', ['lote', 'pos']),
    `  (fase "lote" = primeiros ${LOTE_MIN} min; o tempo real do lote está abaixo)`,
    textoLote(data) || '\nLote (G2): não terminou/sem métricas',
  ].join('\n') + '\n';
  for (const k of Object.keys(saida)) if (k.endsWith('.txt')) saida[k] += extra;
  saida.stdout += extra;
  return saida;
}
