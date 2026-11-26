// resumo.js — handleSummary que grava resultados/<cenario>-<perfil>-<timestamp>.json e .txt (D10).
// Os caminhos são relativos ao diretório de onde o k6 é executado: rode sempre a partir de load-tests/.
// Resumo textual próprio (sem jslib.k6.io), para funcionar sem rede.
import { PERFIL } from './perfis.js';

const f = (n) => (n === undefined || n === null ? '-' : Math.abs(n) >= 100 ? n.toFixed(0) : n.toFixed(2));

export function textoResumo(data, titulo) {
  const linhas = [`${titulo}`, `duração do teste: ${f(data.state.testRunDurationMs / 1000)} s`, ''];
  const nomes = Object.keys(data.metrics).sort();
  const grupo = (cond) => nomes.filter((n) => cond(data.metrics[n], n));
  const trend = grupo((m, n) => m.type === 'trend' && !n.includes('{') && n !== 'iteration_duration' && !/^(http_req_(blocked|connecting|tls_handshaking|sending|waiting|receiving)|vus|group_duration)$/.test(n));
  linhas.push('Tempos (ms): média / med / p90 / p95 / p99 / máx');
  for (const n of trend) {
    const v = data.metrics[n].values;
    linhas.push(`  ${n.padEnd(38)} ${[v.avg, v.med, v['p(90)'], v['p(95)'], v['p(99)'], v.max].map(f).join(' / ')}`);
  }
  linhas.push('', 'Contadores e taxas');
  for (const n of grupo((m, k) => (m.type === 'counter' || m.type === 'rate') && !k.includes('{'))) {
    const m = data.metrics[n]; const v = m.values;
    linhas.push(`  ${n.padEnd(38)} ${m.type === 'rate' ? (v.rate * 100).toFixed(2) + ' %' : f(v.count) + ' (' + f(v.rate) + '/s)'}`);
  }
  const falhas = [];
  linhas.push('', 'Thresholds');
  for (const n of nomes) {
    const t = data.metrics[n].thresholds;
    if (!t) continue;
    for (const [expr, r] of Object.entries(t)) {
      const ok = typeof r === 'object' ? r.ok : !r;
      linhas.push(`  ${ok ? 'OK    ' : 'FALHOU'} ${n}  ${expr}`);
      if (!ok) falhas.push(n);
    }
  }
  if (linhas[linhas.length - 1] === 'Thresholds') linhas.push('  (nenhum)');
  linhas.push('', falhas.length ? `RESULTADO: REPROVADO (${falhas.length} threshold(s))` : 'RESULTADO: sem thresholds violados');
  return linhas.join('\n') + '\n';
}

/**
 * Uso:  import { criarResumo } from '../lib/resumo.js';
 *       export const handleSummary = criarResumo('g1');
 * Grava resultados/<cenario>-<perfil>-<timestamp>.json (resumo do k6) e .txt, e imprime o texto.
 */
export function criarResumo(cenario) {
  return (data) => {
    const ts = new Date().toISOString().replace(/[:.]/g, '-');
    const base = `resultados/${cenario}-${PERFIL}-${ts}`;
    const texto = textoResumo(data, `${cenario} / perfil ${PERFIL}`);
    return { [base + '.json']: JSON.stringify(data, null, 2), [base + '.txt']: texto, stdout: '\n' + texto };
  };
}
