// M2. Soak (D05): G1 (resgate) + G3 (Portal de Serviços) + U1 (RU, com totens de fundo) juntos a 50% da taxa de `carga`
// (perfil `soak`: G1 2,15/s, G3 2,5/s, U1 0,85/s com 4 totens), 30 min (1 min de subida + 30). O monitor
// (executar.sh) registra a memória do oid4vc-service e do servidor da gestão escolar; aqui vemos a latência.
// Reaproveita g1.js, g3.js e u1.js (default/setup/totem), sem copiar código. Métricas por fluxo:
// fluxo_g1_resgate_*, fluxo_g3_validacao_*, fluxo_u1_restaurante_*. Para ver se a latência sobe com o tempo, cada fluxo
// também grava m2_<g1|g3|u1>_ms com tag fase = f1|f2|f3 (terços da duração total, DM04); o resumo traz o p95 de cada terço.
// Seed: node seed/ge-seed.mjs --alunos 5000 --emitir-escolar  e  node seed/dpi-seed.mjs --alunos 2000
// Rodar (de load-tests/): PERFIL=soak k6 run cenarios/m2.js     (teste curto: PERFIL=smoke, ou PERFIL=soak DURACAO=3m)
import { Trend } from 'k6/metrics';
import { montarScenarios, limites, OPCOES_BASE, PERFIL } from '../lib/perfis.js';
import { criarResumo } from '../lib/resumo.js';
import { comFase, decorridoS, linhasFases } from '../lib/fase.js';
import g1Default from './g1.js';
import g3Default, { setup as setupG3 } from './g3.js';
import u1Default, { scenarios as scU1, setup as setupU1, totem as totemU1, totalS } from './u1.js';

const FASES = ['f1', 'f2', 'f3'];
const fase = () => FASES[Math.min(2, Math.floor(decorridoS() / (totalS / 3)))];
const tG1 = new Trend('m2_g1_ms', true), tG3 = new Trend('m2_g3_ms', true), tU1 = new Trend('m2_u1_ms', true);

const scenarios = {
  ...montarScenarios([{ id: 'g1_resgate', exec: 'g1' }, { id: 'g3_validacao', exec: 'g3' }]),
  ...scU1, u1_restaurante: { ...scU1.u1_restaurante, exec: 'u1' },
};
// p95 de cada terço também com limite (2 s, D08): se só o último terço estoura, o threshold acusa a deriva
const porFase = {};
for (const m of ['m2_g1_ms', 'm2_g3_ms', 'm2_u1_ms']) for (const f of FASES) porFase[`${m}{fase:${f}}`] = ['p(95)<2000'];
export const options = {
  ...OPCOES_BASE, setupTimeout: '10m', scenarios,
  thresholds: {
    ...limites([{ id: 'g1_resgate', tipo: 'interativo' }, { id: 'g3_validacao', tipo: 'interativo' }, { id: 'u1_restaurante', tipo: 'restaurante' }]),
    ...(PERFIL === 'estresse' ? {} : porFase),
  },
};

export async function setup() { return { g3: await setupG3(), u1: await setupU1() }; }
export const g1 = () => comFase(tG1, fase, () => g1Default());
export const g3 = (d) => comFase(tG3, fase, () => g3Default(d.g3));
export const u1 = (d) => comFase(tU1, fase, () => u1Default(d.u1));
export const totem = totemU1;

const resumoPadrao = criarResumo('m2');
export function handleSummary(data) {
  const saida = resumoPadrao(data);
  const linhas = ['', `Deriva no tempo (M2): p95 por terço da duração (${Math.round(totalS / 3)} s cada)`];
  for (const [nome, rot] of [['m2_g1_ms', 'G1 resgate'], ['m2_g3_ms', 'G3 passe'], ['m2_u1_ms', 'U1 catraca']]) {
    linhas.push(...linhasFases(data, ` ${rot}`, nome, FASES));
    const p = (f) => { const m = data.metrics[`${nome}{fase:${f}}`]; return m && m.values['p(95)']; };
    if (p('f1') && p('f3')) linhas.push(`  p95 último / primeiro terço: ${(p('f3') / p('f1')).toFixed(2)}x`);
  }
  const extra = linhas.join('\n') + '\n(memória: ver resultados/monitor-m2-soak-*.csv)\n';
  for (const k of Object.keys(saida)) if (k.endsWith('.txt')) saida[k] += extra;
  saida.stdout += extra;
  return saida;
}
