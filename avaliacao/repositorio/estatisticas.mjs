// Estatísticas de complexidade ciclomática (CCN) por conjunto e por componente.
// Uso: node estatisticas.mjs [--autoteste]   (lê resultados/complexidade-funcoes.csv)
import { readFileSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';

// Percentil 90 pelo método do posto mais próximo (nearest-rank): ordena e pega o
// elemento de posição ceil(0.9 * n) (base 1). Mediana: média dos dois centrais se n par.
export function resumo(ccns) {
  const v = [...ccns].sort((a, b) => a - b), n = v.length;
  const pct = (k) => +(100 * v.filter((x) => x > k).length / n).toFixed(2);
  const mediana = n % 2 ? v[(n - 1) / 2] : (v[n / 2 - 1] + v[n / 2]) / 2;
  return { n_funcoes: n, mediana, p90: v[Math.ceil(0.9 * n) - 1], maximo: v[n - 1], pct_acima_10: pct(10), pct_acima_20: pct(20) };
}

function autoteste() {
  // n=12: mediana=(6+7)/2; p90=posto ceil(10.8)=11 -> 11; >10: {11,25}=2/12; >20: {25}=1/12
  assert.deepEqual(resumo([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 25]),
    { n_funcoes: 12, mediana: 6.5, p90: 11, maximo: 25, pct_acima_10: 16.67, pct_acima_20: 8.33 });
  assert.deepEqual(resumo([5]), { n_funcoes: 1, mediana: 5, p90: 5, maximo: 5, pct_acima_10: 0, pct_acima_20: 0 });
  console.log('autoteste estatisticas: OK');
}

if (process.argv.includes('--autoteste')) autoteste();
else {
  const [, ...linhas] = readFileSync('resultados/complexidade-funcoes.csv', 'utf8').trim().split('\n');
  const grupos = new Map(); // chave "conjunto,componente"
  for (const l of linhas) {
    const c = l.split(','); // conjunto,componente são os 2 primeiros; ccn,nloc os 2 últimos (função pode ter vírgula)
    const ccn = +c[c.length - 2];
    for (const k of [`${c[0]},${c[1]}`, `${c[0]},TOTAL`]) (grupos.get(k) ?? grupos.set(k, []).get(k)).push(ccn);
  }
  const saida = ['conjunto,componente,n_funcoes,mediana,p90,maximo,pct_acima_10,pct_acima_20'];
  for (const k of [...grupos.keys()].sort()) saida.push([k, ...Object.values(resumo(grupos.get(k)))].join(','));
  writeFileSync('resultados/complexidade-resumo.csv', saida.join('\n') + '\n');
  console.log(saida.join('\n'));
}
