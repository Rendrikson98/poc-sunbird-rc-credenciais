// Uso: node matriz.mjs <A|B> — lê estado-1..4.json e gera matriz.json + matriz.md (sem células vazias).
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const cfg = process.argv[2], OUT = join(dirname(fileURLToPath(import.meta.url)), 'resultados', cfg);
const NOME = { 1: '1 tudo no ar', 2: '2 credential parado', 3: '3 credential+identity parados', 4: '4 parados + cache' };
const matriz = {};
for (const n of [1, 2, 3, 4]) {
  const e = JSON.parse(readFileSync(join(OUT, `estado-${n}.json`), 'utf8'));
  matriz[n] = { containers: e.containers, fonte: e.fonte, formatos: {} };
  for (const [f, v] of Object.entries(e.porFormato)) {
    matriz[n].formatos[f] = Object.fromEntries(Object.entries(v.agregado).map(([d, a]) => [d, {
      contagem: a.contagem, motivos: a.motivos,
      resultado: Object.keys(a.contagem).length === 1 ? Object.keys(a.contagem)[0] : 'misto' }]));
  }
}
writeFileSync(join(OUT, 'matriz.json'), JSON.stringify({ config: cfg, matriz }, null, 1));
// motivo só para o que não é "ok"
const cel = (d) => `${d.resultado}: ${Object.entries(d.contagem).map(([k, c]) => `${k} ${c}`).join(', ')}` +
  Object.entries(d.motivos).filter(([k]) => k !== 'ok').map(([k, m]) => `<br>_${k}: ${m}_`).join('');
let md = `# Emissor parado — configuração ${cfg}\n\nCada célula: dimensão = resultado (contagens). \`ok\` = resultado correto frente à verdade conhecida da amostra (inclui 1 adulterada por formato na assinatura).\n\n`;
for (const f of ['ldp_vc', 'vc+sd-jwt']) {
  md += `## ${f}\n\n| Estado | Containers | Assinatura (externa) | Revogação (externa) | Sunbird verify |\n|---|---|---|---|---|\n`;
  for (const n of [1, 2, 3, 4]) {
    const m = matriz[n], g = m.formatos[f];
    md += `| ${NOME[n]} | ${Object.entries(m.containers).map(([k, v]) => `${k}=${v}`).join(' ')} | ${cel(g.assinatura)} | ${cel(g.revogacao)} | ${cel(g.sunbird)} |\n`;
  }
  md += '\n';
}
writeFileSync(join(OUT, 'matriz.md'), md);
console.log(md);
