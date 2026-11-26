// G5. Operadores consultando o Módulo de Credenciais enquanto um lote de certificados é processado (gestão escolar).
// O setup() dispara o lote de certificados (POST /dados/ge/emissoes/lote) logo antes das leituras; as leituras
// imitam a atualização das telas (modulo-credenciais/app.js), 50% cada:
//   aba Alunos:   GET /dados/ge/alunos?...&pagina=P&porPagina=25 (70% página 1, 30% outra página) e, em 60% das vezes,
//                 GET /dados/ge/alunos/<cpf> (detalhe de um aluno da lista) + GET /dados/ge/config
//   aba Emissões: GET /dados/ge/emissoes?tipo=certificado&pagina=P&porPagina=25 (a rota cara, DF12)
// Uma iteração = uma atualização de tela (o fluxo fluxo_g5_leitura_* mede todas as requisições dela); métricas por rota:
// g5_alunos_lista_ms, g5_aluno_detalhe_ms, g5_config_ms, g5_emissoes_lista_ms.
// Um VU extra ("fila") vigia a sentinela (barato, DF12) até o fim das leituras e registra se o lote terminou
// (g5_lote_terminou 0/1, g5_lote_segundos, g5_fila_restante). Para as leituras cobrirem o lote inteiro, use DURACAO
// maior que o tempo do lote (o G2 mede esse tempo); com o lote mais curto, o fim da janela mede a fila já vazia.
// Taxa: D05 G5 (carga 10 leituras/s; pico 30; estresse 100). Lote: o nº de concluintes semeados (D05: 5.000).
// Seed (zera a base):
//   smoke:  node seed/ge-seed.mjs --alunos 100 --concluintes 50
//   carga:  node seed/ge-seed.mjs --alunos 5000 --concluintes 5000 --emitir-escolar
//   pico:   node seed/ge-seed.mjs --alunos 20000 --concluintes 20000 --emitir-escolar
// Cada execução consome os concluintes (o lote só roda uma vez por seed): semeie de novo antes de repetir.
// Rodar (a partir de load-tests/):  PERFIL=smoke|carga|pico|estresse k6 run cenarios/g5.js
import { SharedArray } from 'k6/data';
import { check } from 'k6';
import { Trend, Gauge } from 'k6/metrics';
import { montarScenarios, limites, scenarioUnico, OPCOES_BASE, loteDe } from '../lib/perfis.js';
import { criarFluxo } from '../lib/fluxo.js';
import { criarResumo } from '../lib/resumo.js';
import { GE_URL, get } from '../lib/http.js';
import { registrarErro, sentinelaCertificado, dispararLoteCertificado, esperarFila, elegiveisCertificado } from '../lib/ge.js';

const concluintes = new SharedArray('concluintes', () => JSON.parse(open('../.dados/ge-seed.json')).concluintes);
const fluxo = criarFluxo('g5_leitura');
const tAlunos = new Trend('g5_alunos_lista_ms', true);
const tDetalhe = new Trend('g5_aluno_detalhe_ms', true);
const tConfig = new Trend('g5_config_ms', true);
const tEmissoes = new Trend('g5_emissoes_lista_ms', true);
const gTerminou = new Gauge('g5_lote_terminou');
const gSegundos = new Gauge('g5_lote_segundos');
const gRestante = new Gauge('g5_fila_restante');

// janela das leituras (s): soma das etapas/duração do scenario de leitura
const seg = (t) => { const m = /^(\d+(?:\.\d+)?)(s|m|h)$/.exec(t); return Number(m[1]) * { s: 1, m: 60, h: 3600 }[m[2]]; };
const leitura = montarScenarios('g5_leitura').g5_leitura;
const JANELA_S = leitura.duration ? seg(leitura.duration) : leitura.stages.reduce((a, s) => a + seg(s.duration), 0);

export const options = {
  ...OPCOES_BASE,
  scenarios: { ...montarScenarios('g5_leitura'), fila: scenarioUnico('vigiar', '2h') },
  thresholds: limites([{ id: 'g5_leitura', tipo: 'interativo' }]),
};

export function setup() {
  const esperado = loteDe('g2');
  const aguardando = elegiveisCertificado();
  if (aguardando !== esperado) console.warn(`G5: o perfil pede lote de ${esperado}, mas há ${aguardando} matrículas elegíveis (vale o seed).`);
  const sentinela = sentinelaCertificado(concluintes);
  const lote = dispararLoteCertificado();
  console.log(`G5: lote ${lote.lote} disparado com ${lote.total} certificados; leituras por ${JANELA_S} s.`);
  return { sentinela, total: lote.total, t0: Date.now() };
}

export function vigiar(d) {
  const falta = Math.max(1, JANELA_S - (Date.now() - d.t0) / 1000);
  const r = esperarFila(d.sentinela, { limiteS: falta });
  gTerminou.add(r.terminou ? 1 : 0);
  if (r.terminou) gSegundos.add((Date.now() - d.t0) / 1000);
  gRestante.add((r.contagem.aguardando || 0) + (r.contagem.emitindo || 0));
  console.log(`G5: lote ${r.terminou ? 'terminou' : 'ainda em andamento'} após ${((Date.now() - d.t0) / 1000).toFixed(0)} s; ${JSON.stringify(r.contagem)}`);
}

const tempo = (trend, fn) => { const t0 = Date.now(); const r = fn(); trend.add(Date.now() - t0); return r; };

export default async function () {
  const r = await fluxo.executar(async () => {
    if (Math.random() < 0.5) {
      const alunos = tempo(tAlunos, () => {
        let pagina = 1;
        if (Math.random() < 0.3) pagina = 1 + Math.floor(Math.random() * 20);
        return get(`${GE_URL}/dados/ge/alunos?busca=&estado=&etapa=&situacao=&pagina=${pagina}&porPagina=25`, { name: 'ge_alunos_lista' });
      });
      if (alunos.alunos.length && Math.random() < 0.6) {
        const a = alunos.alunos[Math.floor(Math.random() * alunos.alunos.length)];
        tempo(tDetalhe, () => get(`${GE_URL}/dados/ge/alunos/${a.cpf}`, { name: 'ge_aluno_detalhe' }));
      }
      tempo(tConfig, () => get(`${GE_URL}/dados/ge/config`, { name: 'ge_config' }));
    } else {
      const pagina = Math.random() < 0.7 ? 1 : 1 + Math.floor(Math.random() * 20);
      tempo(tEmissoes, () => get(`${GE_URL}/dados/ge/emissoes?tipo=certificado&pagina=${pagina}&porPagina=25`, { name: 'ge_emissoes_lista' }));
    }
  });
  check(r, { 'leitura ok': (x) => x.ok });
  registrarErro('g5', r);
}

const resumoPadrao = criarResumo('g5');
export function handleSummary(data) {
  const v = (n) => data.metrics[n] && data.metrics[n].values.value;
  const saida = resumoPadrao(data);
  const fim = v('g5_lote_terminou') ? `sim, em ${Number(v('g5_lote_segundos')).toFixed(0)} s` : `não (restavam ${v('g5_fila_restante')} na fila)`;
  const extra = `\nLote durante as leituras (G5)\n  terminou dentro da janela  ${fim}\n`;
  for (const k of Object.keys(saida)) if (k.endsWith('.txt')) saida[k] += extra;
  saida.stdout += extra;
  return saida;
}
