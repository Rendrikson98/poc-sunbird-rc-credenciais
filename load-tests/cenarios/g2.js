// G2. Emissão em lote de Certificados de Conclusão no fim do ano letivo (gestão escolar).
// Não é taxa de chegada (D05 G2): 1 VU dispara POST /dados/ge/emissoes/lote (tipo certificado) e mede até a fila
// (um único trabalhador, assina no credential-service) esvaziar: tempo total, vazão (certificados/min), falhas, e a
// extrapolação linear para 730 mil certificados, impressa no resumo.
// Acompanhamento da fila (DF12): NÃO usa GET /dados/ge/emissoes em laço (caro). Consulta a cada 1 s o último
// concluinte em /dados/jornada/consulta (a fila é FIFO) e só olha o estado da fila (1 chamada cara) quando a
// sentinela aparece ou a cada 60 s. O tamanho do lote é o nº de concluintes semeados.
// Seed (zera a base e semeia; o lote é o nº de concluintes; --emitir-escolar é opcional aqui):
//   smoke:   node seed/ge-seed.mjs --alunos 100 --concluintes 50
//   carga:   node seed/ge-seed.mjs --alunos 5000 --concluintes 5000 --emitir-escolar
//   pico:    node seed/ge-seed.mjs --alunos 20000 --concluintes 20000 --emitir-escolar
// Rodar (a partir de load-tests/):  PERFIL=smoke|carga|pico k6 run cenarios/g2.js
import { SharedArray } from 'k6/data';
import { check } from 'k6';
import { Gauge, Counter } from 'k6/metrics';
import { loteDe, scenarioUnico, OPCOES_BASE } from '../lib/perfis.js';
import { criarFluxo } from '../lib/fluxo.js';
import { criarResumo } from '../lib/resumo.js';
import { sentinelaCertificado, dispararLoteCertificado, esperarFila, elegiveisCertificado } from '../lib/ge.js';

const concluintes = new SharedArray('concluintes', () => JSON.parse(open('../.dados/ge-seed.json')).concluintes);
const fluxo = criarFluxo('g2_lote');
const gTamanho = new Gauge('g2_lote_tamanho');
const gSegundos = new Gauge('g2_lote_segundos');
const gVazao = new Gauge('g2_vazao_cert_min');
const cFalhas = new Counter('g2_falhas');

const TOTAL_ESTADO = 730000; // D05: matrículas na rede pública de Alagoas

export const options = {
  ...OPCOES_BASE,
  scenarios: { g2_lote: scenarioUnico() },
  // sem p95 de D08 (não é fluxo interativo): o lote tem de terminar sem falhas e sem erros HTTP
  thresholds: { http_req_failed: ['rate<0.01'], g2_falhas: ['count==0'], fluxo_g2_lote_ok: ['rate==1'] },
};

export default async function () {
  const esperado = loteDe('g2');
  const aguardando = elegiveisCertificado();
  if (aguardando !== esperado) console.warn(`G2: o perfil pede lote de ${esperado}, mas há ${aguardando} matrículas elegíveis (vale o seed).`);
  const sent = sentinelaCertificado(concluintes);

  const r = await fluxo.executar(async () => {
    const t0 = Date.now();
    const lote = dispararLoteCertificado();
    const fim = esperarFila(sent);
    const seg = (Date.now() - t0) / 1000;
    const falhas = (fim.contagem.falha || 0);
    gTamanho.add(lote.total); gSegundos.add(seg); gVazao.add((lote.total / seg) * 60); cFalhas.add(falhas);
    console.log(`G2: lote ${lote.lote} com ${lote.total} certificados em ${seg.toFixed(1)} s; contagem final ${JSON.stringify(fim.contagem)}`);
    if (falhas) throw new Error(`${falhas} emissão(ões) em falha`);
    return lote.total;
  });
  if (!r.ok) console.error('G2: ' + r.erro.message);
  check(r, { 'lote concluído sem falhas': (x) => x.ok });
}

// Texto do lote (G2) a partir do resumo do k6; usado também pelo M1. Vazio se o lote não rodou.
export function textoLote(data) {
  const v = (n) => (data.metrics[n] && data.metrics[n].values.value);
  const n = v('g2_lote_tamanho'); const s = v('g2_lote_segundos');
  if (!n || !s) return '';
  const vazao = (n / s) * 60;
  const horas = TOTAL_ESTADO / vazao / 60;
  return [
    '', 'Lote de certificados (G2)',
    `  tamanho do lote            ${n}`,
    `  tempo até a fila esvaziar  ${s.toFixed(1)} s (${(s / 60).toFixed(1)} min)`,
    `  vazão                      ${vazao.toFixed(1)} certificados/min (${(n / s).toFixed(2)}/s)`,
    `  falhas                     ${v('g2_falhas') || 0}`,
    `  extrapolação linear p/ 730 mil (D05): ${horas.toFixed(1)} h (${(horas / 24).toFixed(1)} dias) com um único trabalhador`,
    '  (linear: ignora que o db.json cresce e que cada gravação reescreve o arquivo inteiro; o real tende a ser pior)',
    '',
  ].join('\n');
}

const resumoPadrao = criarResumo('g2');
export function handleSummary(data) {
  const saida = resumoPadrao(data);
  const extra = textoLote(data);
  if (!extra) return saida;
  for (const k of Object.keys(saida)) if (k.endsWith('.txt')) saida[k] += extra;
  saida.stdout += extra;
  return saida;
}
