// fase.js — mede uma chamada e grava o tempo num Trend com a tag `fase` (usado por M1 e M2, DM03).
import exec from 'k6/execution';

/** Segundos desde o início do scenario em curso. */
export const decorridoS = () => (Date.now() - exec.scenario.startTime) / 1000;

/** Roda fn (async), soma o tempo ao `trend` com a tag { fase: faseFn() } e devolve o resultado de fn. */
export async function comFase(trend, faseFn, fn) {
  const t0 = Date.now();
  const r = await fn();
  trend.add(Date.now() - t0, { fase: faseFn() });
  return r;
}

/** Linhas "p95 por fase" a partir do resumo: métrica `<nome>{fase:<f>}` para cada f. */
export function linhasFases(data, titulo, nome, fases) {
  const linhas = [titulo];
  for (const f of fases) {
    const m = data.metrics[`${nome}{fase:${f}}`];
    const v = m && m.values;
    linhas.push(`  ${f.padEnd(6)} ${v && v.max > 0 ? `med ${v.med.toFixed(0)} ms, p95 ${v['p(95)'].toFixed(0)} ms, máx ${v.max.toFixed(0)} ms` : 'sem amostras'}`);
  }
  return linhas;
}
