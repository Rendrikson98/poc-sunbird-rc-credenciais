#!/usr/bin/env node
// coletar.mjs — amostra CPU/memória dos containers (docker stats) e dos processos Node que escutam nas portas das POCs (D09).
//
//   node monitor/coletar.mjs --rotulo g1-carga --duracao 420 [--intervalo 5] [--portas 5070,5050]
// Rode a partir de load-tests/. Sem --duracao, roda até Ctrl+C. Grava resultados/monitor-<rotulo>-<timestamp>.csv.
// CSV (formato longo, uma linha por fonte e amostra): ts,fonte,nome,cpu_pct,mem_mb
//   fonte "docker": cpu_pct do docker stats (100 = 1 núcleo); fonte "node": cpu_pct médio no intervalo (100 = 1 núcleo), mem_mb = working set.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const run = promisify(execFile);
const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (nome, padrao) => { const i = process.argv.indexOf('--' + nome); return i < 0 ? padrao : process.argv[i + 1]; };
const ROTULO = arg('rotulo', 'teste');
const DURACAO = Number(arg('duracao', 0));
const INTERVALO = Number(arg('intervalo', 5)) * 1000;
const PORTAS = arg('portas', '5070,5050').split(',').map(Number);

fs.mkdirSync(path.join(RAIZ, 'resultados'), { recursive: true });
const arquivo = path.join(RAIZ, 'resultados', `monitor-${ROTULO}-${new Date().toISOString().replace(/[:.]/g, '-')}.csv`);
fs.writeFileSync(arquivo, 'ts,fonte,nome,cpu_pct,mem_mb\n');
const linha = (ts, fonte, nome, cpu, mem) => fs.appendFileSync(arquivo, `${ts},${fonte},${nome},${cpu},${mem}\n`);

const paraMB = (txt) => { // "123.4MiB", "1.2GiB", "800kB"
  const m = /^([\d.]+)\s*([KMG]i?B|B)/i.exec(txt.trim());
  if (!m) return '';
  return +(Number(m[1]) * ({ b: 1 / 1048576, kb: 1 / 1024, kib: 1 / 1024, mb: 1, mib: 1, gb: 1024, gib: 1024 }[m[2].toLowerCase()])).toFixed(1);
};

async function amostraDocker(ts) {
  const { stdout } = await run('docker', ['stats', '--no-stream', '--format', '{{.Name}}|{{.CPUPerc}}|{{.MemUsage}}'], { timeout: 30000 });
  for (const l of stdout.split(/\r?\n/).filter(Boolean)) {
    const [nome, cpu, mem] = l.split('|');
    linha(ts, 'docker', nome, parseFloat(cpu) || 0, paraMB(mem.split('/')[0]));
  }
}

// PID de quem escuta na porta + working set e tempo de CPU acumulado, numa chamada só ao PowerShell.
const anteriorCpu = new Map(); // porta -> { cpu (s), em (ms) }
async function amostraNode(ts) {
  const ps = PORTAS.map((p) => `$c=Get-NetTCPConnection -LocalPort ${p} -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1; if($c){$g=Get-Process -Id $c.OwningProcess; '${p},'+$g.Id+','+$g.WorkingSet64+','+$g.CPU}`).join('; ');
  const { stdout } = await run('powershell', ['-NoProfile', '-Command', ps], { timeout: 30000 });
  const agora = Date.now();
  for (const l of stdout.split(/\r?\n/).filter(Boolean)) {
    const [porta, , ws, cpuTxt] = l.split(',');
    const cpuS = Number(cpuTxt.replace(',', '.'));
    const ant = anteriorCpu.get(porta);
    const cpuPct = ant ? +(((cpuS - ant.cpu) / ((agora - ant.em) / 1000)) * 100).toFixed(1) : '';
    anteriorCpu.set(porta, { cpu: cpuS, em: agora });
    linha(ts, 'node', `node-porta${porta}`, cpuPct, +(Number(ws) / 1048576).toFixed(1));
  }
}

let parar = false;
process.on('SIGINT', () => { parar = true; });
console.log(`Coletando a cada ${INTERVALO / 1000} s${DURACAO ? ' por ' + DURACAO + ' s' : ' (Ctrl+C para parar)'} -> ${arquivo}`);
const inicio = Date.now();
let amostras = 0;
while (!parar && (!DURACAO || Date.now() - inicio < DURACAO * 1000)) {
  const t = Date.now();
  const ts = new Date(t).toISOString();
  await Promise.all([amostraDocker(ts), amostraNode(ts)].map((p) => p.catch((e) => console.error('falha na amostra:', e.message))));
  amostras++;
  const resto = INTERVALO - (Date.now() - t); // o docker stats leva ~2 s: descontado do intervalo
  if (resto > 0 && !parar) await new Promise((r) => setTimeout(r, resto));
}
console.log(`Fim: ${amostras} amostras em ${arquivo}`);
