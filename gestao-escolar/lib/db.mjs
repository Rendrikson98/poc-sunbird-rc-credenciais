// db.mjs — banco em arquivo (dados/db.json). Um único objeto em memória, regravado a cada mudança.
// É um mock para a demonstração: sem concorrência, sem transações.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dados');
const ARQUIVO = path.join(DIR, 'db.json');

export function bancoVazio(chaves) {
  return {
    versao: 1,
    config: { chaves: chaves || { escolar: false, certificado: false } },
    seq: { matricula: 0, registro: 0, lote: 0, emissao: 0 },
    lotes: [],
    alunos: {},
    matriculas: [],
    frequencias: [],
    notas: [],
    conclusoes: [],
    emissoes: [],
  };
}

let db = null;

export function carregar() {
  try {
    db = JSON.parse(fs.readFileSync(ARQUIVO, 'utf8'));
    db = { ...bancoVazio(), ...db }; // tolera arquivo de versão anterior
  } catch (_) {
    db = bancoVazio();
    gravarAgora();
  }
  return db;
}

export const banco = () => db || carregar();

// Grava em disco. Com centenas de alunos, a fila de emissão muda o estado muitas vezes por segundo:
// as gravações são agrupadas (no máximo uma a cada 300 ms). As telas leem sempre da memória.
let pendente = null;
function gravarAgora() {
  if (pendente) { clearTimeout(pendente); pendente = null; }
  if (!db) return;
  fs.mkdirSync(DIR, { recursive: true });
  const tmp = ARQUIVO + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 1));
  fs.renameSync(tmp, ARQUIVO);
}
export function salvar() {
  if (!pendente) pendente = setTimeout(gravarAgora, 300);
}
export const salvarJa = gravarAgora;
for (const sinal of ['SIGINT', 'SIGTERM']) process.on(sinal, () => { gravarAgora(); process.exit(0); });
process.on('beforeExit', gravarAgora);

// Apaga tudo, menos as chaves de geração automática (o catálogo é código, não fica aqui).
export function zerarBanco() {
  const chaves = { ...banco().config.chaves };
  db = bancoVazio(chaves);
  gravarAgora();
  return db;
}
