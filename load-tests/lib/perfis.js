// perfis.js — taxas por fluxo e perfil (D04, D05), montagem de options.scenarios e thresholds (D08).
//
// Uso num cenário:
//   import { montarScenarios, limites, PERFIL } from '../lib/perfis.js';
//   export const options = { scenarios: montarScenarios('g1_resgate'), thresholds: limites([{ id: 'g1_resgate', tipo: 'interativo' }]) };
//   // vários fluxos num script: montarScenarios([{ id: 'g4_validacao', exec: 'validar' }, { id: 'g4_pdf', exec: 'pdf' }])
//
// Variáveis de ambiente: PERFIL (smoke|carga|pico|estresse|soak, padrão smoke),
//   TAXA (iterações/s; vale para todos os fluxos) ou TAXA_<ID> (ex.: TAXA_G4_PDF), DURACAO (ex.: 2m: tempo
//   do patamar; no estresse, o tempo total), SUBIDA (ex.: 30s), VUS_MAX (teto de VUs).
// Taxa mínima: 0,1/s (o k6 exige taxa inteira; usamos a unidade de 10 s).

export const PERFIL = __ENV.PERFIL || 'smoke';
export const PERFIS = ['smoke', 'carga', 'pico', 'estresse', 'soak'];
if (!PERFIS.includes(PERFIL)) throw new Error(`PERFIL inválido: "${PERFIL}". Use: ${PERFIS.join(', ')}.`);

// Iterações por segundo. A origem de cada número está em DECISOES.md, D05.
//   carga/pico: valores de D05. estresse: pico de ~10x carga (D04); onde D05 diz só "crescente até falhar"
//   (PDFs) ou não dá número (G5 pico/estresse), usamos 3x e 10x da carga (DF, ver DECISOES.md).
//   smoke: 0,5/s (D04: 1 a 2 usuários). soak (D04/M2): 50% de carga, salvo indicação.
export const TAXAS = {
  g1_resgate:     { smoke: 0.5, carga: 4.3, pico: 13,  estresse: 45 },  // D05 G1: 730 mil x 0,40 x 0,35 x 0,15 / 3600
  g3_validacao:   { smoke: 0.5, carga: 5,   pico: 15,  estresse: 50 },  // D05 G3: pico da manhã do passe (~8,3/s)
  g4_validacao:   { smoke: 0.5, carga: 2,   pico: 5,   estresse: 20 },  // D05 G4: validações públicas do certificado
  g4_pdf:         { smoke: 0.5, carga: 1,   pico: 3,   estresse: 10 },  // D05 G4: PDF (wkhtmltopdf é o suspeito)
  g5_leitura:     { smoke: 0.5, carga: 10,  pico: 30,  estresse: 100 }, // D05 G5: 100 operadores a cada 10 s
  u1_restaurante: { smoke: 0.5, carga: 1.7, pico: 3.5, estresse: 20 },  // D05 U1: 6.000 almoços/2 h, meia hora cheia
  u2_resgate:     { smoke: 0.5, carga: 0.5, pico: 2.5, estresse: 15 },  // D05 U2: 2.000 resgates em 15 min (~2,2/s)
  u3_candidatura: { smoke: 0.5, carga: 0.2, pico: 1,   estresse: 8 },   // D05 U3: 1.500 candidaturas em 3 h
  u4_pdf:         { smoke: 0.5, carga: 0.3, pico: 2,   estresse: 10 },  // D05 U4: ~500 PDFs na hora da colação
  u4_validacao:   { smoke: 0.5, carga: 0.3, pico: 1,   estresse: 10 },  // D05 U4: validação por empregadores
};
const SOAK_PADRAO = 0.5; // fração da carga quando o fluxo não tem `soak` na tabela

// G2 não é taxa: é um disparo único de N certificados (D05 G2).
export const LOTES = { g2: { smoke: 50, carga: 5000, pico: 20000 } };
export const loteDe = (cenario = 'g2') => {
  const n = Number(__ENV.LOTE) || LOTES[cenario][PERFIL];
  if (!n) throw new Error(`O cenário ${cenario} não tem lote no perfil ${PERFIL}. Defina LOTE=<n>.`);
  return n;
};

// Para o resumo trazer p99: options = { ...OPCOES_BASE, scenarios, thresholds }.
export const OPCOES_BASE = { summaryTrendStats: ['avg', 'min', 'med', 'max', 'p(90)', 'p(95)', 'p(99)'] };

// Duração padrão por perfil (D04): subida + patamar. O estresse tem 5 degraus iguais (10 min no total).
const FORMA = {
  smoke:    { subida: null,  patamar: '30s' },
  carga:    { subida: '1m',  patamar: '5m' },
  pico:     { subida: '30s', patamar: '5m' },
  estresse: { subida: null,  patamar: '10m' },
  soak:     { subida: '1m',  patamar: '30m' },
};

function segundos(txt) {
  const m = /^(\d+(?:\.\d+)?)(s|m|h)$/.exec(String(txt).trim());
  if (!m) throw new Error(`Duração inválida: "${txt}" (use 30s, 5m, 1h).`);
  return Math.round(Number(m[1]) * { s: 1, m: 60, h: 3600 }[m[2]]);
}

export function taxaDe(id, perfil = PERFIL) {
  const t = TAXAS[id];
  if (!t) throw new Error(`Fluxo desconhecido em perfis.js: ${id}.`);
  const env = Number(__ENV['TAXA_' + id.toUpperCase()]) || Number(__ENV.TAXA);
  if (env) return env;
  if (perfil === 'soak') return t.soak !== undefined ? t.soak : t.carga * SOAK_PADRAO;
  return t[perfil];
}

const un = (taxa) => Math.max(1, Math.round(taxa * 10)); // iterações por 10 s

// Um scenario do k6 (executor de taxa de chegada, D04) para o fluxo.
function umScenario(id, exec) {
  const forma = FORMA[PERFIL];
  const taxa = taxaDe(id);
  const patamar = __ENV.DURACAO || forma.patamar;
  const subida = __ENV.SUBIDA || forma.subida;
  const maxVUs = Number(__ENV.VUS_MAX) || Math.max(20, Math.ceil(taxa * 10)); // iteração lenta + taxa alta = muitos VUs
  const base = {
    timeUnit: '10s', preAllocatedVUs: Math.min(maxVUs, Math.max(2, Math.ceil(taxa * 2))), maxVUs, gracefulStop: '30s',
    tags: { fluxo: id, perfil: PERFIL },
  };
  if (exec) base.exec = exec;

  if (PERFIL === 'smoke') return { ...base, executor: 'constant-arrival-rate', rate: un(taxa), duration: patamar };
  if (PERFIL === 'estresse') {
    const degrau = Math.max(1, Math.round(segundos(patamar) / 5)) + 's';
    return {
      ...base, executor: 'ramping-arrival-rate', startRate: 0,
      stages: [1, 2, 3, 4, 5].map((i) => ({ duration: degrau, target: un((taxa * i) / 5) })),
    };
  }
  return {
    ...base, executor: 'ramping-arrival-rate', startRate: 0,
    stages: [{ duration: subida, target: un(taxa) }, { duration: patamar, target: un(taxa) }],
  };
}

/**
 * options.scenarios para um ou mais fluxos. Cada item: 'id' ou { id, exec } (exec = nome da função exportada).
 * O nome do scenario é o id do fluxo.
 */
export function montarScenarios(fluxos) {
  const lista = Array.isArray(fluxos) ? fluxos : [fluxos];
  const out = {};
  for (const f of lista) {
    const { id, exec } = typeof f === 'string' ? { id: f } : f;
    out[id] = umScenario(id, exec);
  }
  return out;
}

// Um disparo único (G2): 1 VU, 1 iteração, sem limite de taxa.
export const scenarioUnico = (exec, maxDuration = '60m') => ({
  executor: 'shared-iterations', vus: 1, iterations: 1, maxDuration, ...(exec ? { exec } : {}), tags: { perfil: PERFIL },
});

// Limites do fluxo inteiro por tipo (D08), em ms no p95. Métricas: ver lib/fluxo.js.
const P95_MS = {
  interativo:  { smoke: 2000, carga: 2000, pico: 5000, soak: 2000 }, // resgate, apresentação, candidatura
  restaurante: { smoke: 2000, carga: 2000, pico: 2000, soak: 2000 }, // catraca < 2 s nos dois (D05 U1)
  validacao:   { smoke: 1000, carga: 1000, pico: 1000, soak: 1000 },
  pdf:         { smoke: 5000, carga: 5000, pico: 5000, soak: 5000 },
};

/**
 * thresholds do k6 para uma lista de { id, tipo } (tipo: interativo|restaurante|validacao|pdf).
 * Estresse não tem aprovação (D08): devolve {} e o resumo só registra onde quebra.
 */
export function limites(fluxos) {
  if (PERFIL === 'estresse') return {};
  const t = { http_req_failed: ['rate<0.01'] };
  for (const { id, tipo } of fluxos) {
    t[`fluxo_${id}_ms`] = [`p(95)<${P95_MS[tipo][PERFIL]}`];
    t[`fluxo_${id}_ok`] = ['rate>0.99'];
  }
  return t;
}
