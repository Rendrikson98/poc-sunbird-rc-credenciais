#!/usr/bin/env node
// ge-seed.mjs — prepara a gestão escolar para os testes G1..G5 (D06, D07).
//
//   node seed/ge-seed.mjs [--alunos 5000] [--concluintes <=alunos>] [--emitir-escolar] [--sem-reset]
//                         [--disciplinas 4] [--linhas-por-lote 10000] [--semente 1]
// Rode a partir de load-tests/. Variável GE_URL (padrão http://localhost:5070).
//
// O que faz: desliga a emissão automática, zera os dados (salvo --sem-reset), gera CSVs válidos em .dados/
// (CPFs com prefixo 9 e dígitos verificadores válidos), envia pela API do Hub (POST /dados/gp/lotes), opcionalmente
// emite em lote a Credencial Escolar e espera a fila terminar, e grava .dados/ge-seed.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const DADOS = path.join(RAIZ, '.dados');
const GE = (process.env.GE_URL || 'http://localhost:5070').replace(/\/$/, '');

// ---------------- argumentos ----------------
const arg = (nome, padrao) => { const i = process.argv.indexOf('--' + nome); return i < 0 ? padrao : process.argv[i + 1]; };
const flag = (nome) => process.argv.includes('--' + nome);
const ALUNOS = Number(arg('alunos', 5000));
const CONCLUINTES = Number(arg('concluintes', ALUNOS));
const DISCIPLINAS_POR_ALUNO = Number(arg('disciplinas', 4));
const LINHAS_POR_LOTE = Number(arg('linhas-por-lote', 10000)); // o servidor aceita corpo de 8 MB; 10 mil linhas ~ 1 MB
const ANO = 2026;
const ANO_CONCLUSAO = 2025;
let semente = Number(arg('semente', 1));

// ---------------- utilidades ----------------
const t0 = Date.now();
const tempos = {};
async function etapa(nome, fn) {
  const ini = Date.now();
  process.stdout.write(`${nome}... `);
  const r = await fn();
  tempos[nome] = Date.now() - ini;
  console.log(`${(tempos[nome] / 1000).toFixed(1)} s`);
  return r;
}
async function http(metodo, rota, corpo) {
  let res;
  for (let tentativa = 1; ; tentativa++) {
    try {
      res = await fetch(GE + rota, { method: metodo, headers: corpo ? { 'Content-Type': 'application/json' } : {}, body: corpo ? JSON.stringify(corpo) : undefined });
      break;
    } catch (e) {
      // L08: com 20k alunos o servidor bloqueia o event loop e derruba conexões keep-alive (ECONNRESET); só leituras são seguras de repetir
      if ((metodo !== 'GET' && rota !== '/dados/jornada/consulta') || tentativa >= 5) throw e;
      await dormir(2000 * tentativa);
    }
  }
  const txt = await res.text();
  let dados = txt; try { dados = txt ? JSON.parse(txt) : null; } catch { /* texto */ }
  if (!res.ok) throw new Error(`${metodo} ${rota} -> HTTP ${res.status}: ${String(txt).slice(0, 300)}`);
  return dados;
}
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

// PRNG determinístico (mulberry32): a mesma semente gera a mesma base.
function rnd() {
  semente = (semente + 0x6D2B79F5) | 0;
  let t = Math.imul(semente ^ (semente >>> 15), 1 | semente);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const sorteia = (lista) => lista[Math.floor(rnd() * lista.length)];

// CPF fictício: prefixo 9 + 8 dígitos sequenciais + dígitos verificadores válidos (D06).
function cpfDe(n) {
  const d = ('9' + String(n).padStart(8, '0')).split('').map(Number);
  const dv = (digs) => { const s = digs.reduce((a, x, i) => a + x * (digs.length + 1 - i), 0); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
  d.push(dv(d)); d.push(dv(d));
  return d.join('');
}

const NOMES = ['Ana', 'Bruno', 'Carlos', 'Daniela', 'Eduardo', 'Fernanda', 'Gabriel', 'Helena', 'Igor', 'Juliana', 'Kaique', 'Larissa', 'Mateus', 'Natália', 'Otávio', 'Paula', 'Rafael', 'Sofia', 'Thiago', 'Valentina', 'Yasmin', 'Davi', 'Alice', 'Lucas', 'Beatriz', 'Pedro', 'Manuela', 'Enzo', 'Isabela', 'Heitor'];
const SOBRENOMES = ['Silva', 'Santos', 'Oliveira', 'Souza', 'Lima', 'Pereira', 'Costa', 'Ferreira', 'Rodrigues', 'Almeida', 'Nascimento', 'Carvalho', 'Gomes', 'Martins', 'Araújo', 'Ribeiro', 'Barbosa', 'Moreira', 'Cardoso', 'Teixeira'];
const nomeFicticio = () => `${sorteia(NOMES)} ${sorteia(SOBRENOMES)} ${sorteia(SOBRENOMES)}`;
const p2 = (n) => String(n).padStart(2, '0');
const nascimentoPara = (turma, anoRef) => { // idade pela série: EF ~ 5+série, EM ~ 15+série
  const idade = (turma.etapa === 'EF' ? 5 : 15) + turma.serie;
  return `${anoRef - idade - (rnd() < 0.5 ? 1 : 0)}-${p2(1 + Math.floor(rnd() * 12))}-${p2(1 + Math.floor(rnd() * 28))}`;
};
const nota = () => (4 + Math.floor(rnd() * 61) / 10).toFixed(1);

// ---------------- geração ----------------
function gerar(cat) {
  const turmas = cat.turmas;
  const finais = turmas.filter((t) => (t.etapa === 'EF' && t.serie === 9) || (t.etapa === 'EM' && t.serie === 3));
  const disc = cat.disciplinas;
  const csv = { matriculas: ['cpf,nome,data_nascimento,escola,turma,ano_letivo,situacao'], frequencia: ['cpf,escola,turma,ano_letivo,aulas_dadas,faltas,percentual'],
    notas: ['cpf,escola,turma,ano_letivo,disciplina,nota'], concluintes: ['cpf,escola,turma,ano_letivo,data_conclusao'] };
  const alunos = []; const concluintes = [];

  for (let i = 1; i <= ALUNOS; i++) {
    const t = sorteia(turmas); const cpf = cpfDe(i); const nasc = nascimentoPara(t, ANO);
    alunos.push({ cpf, nascimento: nasc, escola: t.escola, turma: t.cod });
    csv.matriculas.push([cpf, nomeFicticio(), nasc, t.escola, t.cod, ANO, 'ativa'].join(','));
    const aulas = 720; const faltas = Math.floor(rnd() * 60);
    csv.frequencia.push([cpf, t.escola, t.cod, ANO, aulas, faltas, (100 - (faltas * 100) / aulas).toFixed(1)].join(','));
    for (const d of disc[t.etapa].slice(0, DISCIPLINAS_POR_ALUNO)) csv.notas.push([cpf, t.escola, t.cod, ANO, d, nota()].join(','));
  }
  // Concluintes do ano anterior: CPFs distintos dos alunos ativos; entram como ativos e só viram "concluída" com a planilha de concluintes.
  const matriculas2025 = [csv.matriculas[0]]; const notas2025 = []; const concl = [csv.concluintes[0]];
  for (let i = 1; i <= CONCLUINTES; i++) {
    const t = sorteia(finais); const cpf = cpfDe(10_000_000 + i); const nasc = nascimentoPara(t, ANO_CONCLUSAO);
    concluintes.push({ cpf, nascimento: nasc, escola: t.escola, turma: t.cod });
    matriculas2025.push([cpf, nomeFicticio(), nasc, t.escola, t.cod, ANO_CONCLUSAO, 'ativa'].join(','));
    for (const d of disc[t.etapa].slice(0, DISCIPLINAS_POR_ALUNO)) notas2025.push([cpf, t.escola, t.cod, ANO_CONCLUSAO, d, nota()].join(','));
    concl.push([cpf, t.escola, t.cod, ANO_CONCLUSAO, `${ANO_CONCLUSAO}-12-${p2(10 + Math.floor(rnd() * 10))}`].join(','));
  }
  csv.matriculas2025 = matriculas2025; for (const l of notas2025) csv.notas.push(l); csv.concluintes = concl;
  return { csv, alunos, concluintes };
}

// Envia as linhas em lotes (cabeçalho repetido). Lotes grandes bloqueiam o servidor (um único processo Node).
async function enviar(tipo, arquivo, linhas) {
  const [cab, ...corpo] = linhas;
  const resumo = { lidas: 0, aceitas: 0, rejeitadas: 0 };
  for (let i = 0; i < corpo.length; i += LINHAS_POR_LOTE) {
    const r = await http('POST', '/dados/gp/lotes', { tipo, arquivo, secretario: 'Teste de carga', estado: 'AL', csv: [cab, ...corpo.slice(i, i + LINHAS_POR_LOTE)].join('\n') });
    if (r.status === 'recusado') throw new Error(`Lote ${tipo} recusado: ${r.motivo}`);
    resumo.lidas += r.lidas; resumo.aceitas += r.aceitas; resumo.rejeitadas += r.rejeitadas;
    if (r.rejeitadas) console.log(`\n  aviso: ${r.rejeitadas} linha(s) rejeitada(s) em ${tipo}: ${JSON.stringify(r.rejeicoes.slice(0, 2))}`);
  }
  return resumo;
}

// ---------------- principal ----------------
console.log(`Gestão escolar em ${GE}: ${ALUNOS} alunos, ${CONCLUINTES} concluintes${flag('emitir-escolar') ? ', emitindo a Credencial Escolar' : ''}`);
fs.mkdirSync(DADOS, { recursive: true });

await etapa('desligar emissão automática', () => http('PUT', '/dados/ge/config', { chaves: { escolar: false, certificado: false } }));
if (!flag('sem-reset')) {
  const r = await etapa('zerar dados', () => http('POST', '/dados/reset', { confirmar: true }));
  console.log(`  apagado: ${JSON.stringify(r.apagado)}; credenciais revogadas: ${r.credenciaisRevogadas}; falhas: ${r.falhasNaRevogacao.length}`);
}

const cat = await http('GET', '/dados/catalogo');
const { csv, alunos, concluintes } = await etapa('gerar CSVs', () => {
  const g = gerar(cat);
  for (const [nome, linhas] of Object.entries(g.csv)) fs.writeFileSync(path.join(DADOS, `${nome}.csv`), linhas.join('\n') + '\n');
  return g;
});

const envio = {};
envio.matriculas = await etapa('enviar matrículas 2026', async () => enviar('matricula', 'matriculas.csv', csv.matriculas));
envio.matriculas2025 = await etapa('enviar matrículas 2025', async () => enviar('matricula', 'matriculas2025.csv', csv.matriculas2025));
envio.frequencia = await etapa('enviar frequência', async () => enviar('frequencia', 'frequencia.csv', csv.frequencia));
envio.notas = await etapa('enviar notas', async () => enviar('notas', 'notas.csv', csv.notas));
envio.concluintes = await etapa('enviar concluintes 2025', async () => enviar('concluintes', 'concluintes.csv', csv.concluintes));
console.log(`  ${JSON.stringify(envio)}`);

const consulta = (a) => http('POST', '/dados/jornada/consulta', { cpf: a.cpf, nascimento: a.nascimento });
let escolares = [];
if (flag('emitir-escolar')) {
  const lote = await etapa('disparar lote da Credencial Escolar', () => http('POST', '/dados/ge/emissoes/lote', { tipo: 'escolar' }));
  console.log(`  lote ${lote.lote}: ${lote.total} emissões na fila`);
  // A fila é FIFO: quando a última matrícula aparece como emitida em /jornada/consulta, todas passaram.
  // (Evita consultar a lista de emissões, que recalcula o histórico de todas a cada chamada.)
  const ultima = alunos[alunos.length - 1];
  await etapa('esperar a fila esvaziar', async () => {
    let ultimaChecagem = Date.now();
    for (;;) {
      if ((await consulta(ultima)).itens.some((i) => i.tipo === 'escolar')) return;
      if (Date.now() - ultimaChecagem > 30000) {
        ultimaChecagem = Date.now();
        const l = await http('GET', '/dados/ge/emissoes?tipo=escolar&porPagina=10');
        process.stdout.write(`[${JSON.stringify(l.contagem)}] `);
        if (!l.processando) throw new Error(`A fila terminou sem emitir a última matrícula: ${JSON.stringify(l.contagem)}`);
      }
      await dormir(1000);
    }
  });
  const conta = (await http('GET', '/dados/ge/emissoes?tipo=escolar&porPagina=10')).contagem;
  console.log(`  contagem final: ${JSON.stringify(conta)}`);
  if (conta.falha) console.log(`  AVISO: ${conta.falha} emissão(ões) em falha; ficam fora de ge-seed.json`);
  // id da emissão de cada aluno (o que o APP usa em /dados/jornada/resgates/:id/oferta)
  await etapa('coletar ids das emissões', async () => {
    const fila = alunos.slice(); const out = [];
    await Promise.all(Array.from({ length: 8 }, async () => {
      for (let a; (a = fila.shift());) {
        const item = (await consulta(a)).itens.find((i) => i.tipo === 'escolar');
        if (item) out.push({ cpf: a.cpf, nascimento: a.nascimento, emissaoId: item.id, numeroMatricula: item.numeroMatricula, escola: a.escola, turma: a.turma });
      }
    }));
    escolares = out.sort((x, y) => (x.cpf < y.cpf ? -1 : 1));
  });
}

// Confiança publicada (emissor, vct), útil para os cenários montarem o DCQL do portal sem consultar a cada iteração.
let confianca = null;
try {
  const cfgs = await http('GET', '/api/schema/credential-schema/oid4vci-configs');
  const meta = await http('GET', '/api/oid4vc/.well-known/openid-credential-issuer');
  const esc = cfgs.find((c) => c.name === 'CredencialEscolar' && (c.formats || []).includes('vc+sd-jwt'));
  const cert = cfgs.find((c) => c.name === 'CertificadoConclusao' && (c.formats || []).includes('ldp_vc'));
  confianca = { issuerDid: (esc || cert || {}).author || null,
    escolar: esc ? { schemaId: esc.schemaId, version: esc.version, vct: meta.credential_configurations_supported[esc.schemaId]?.vct || null } : null,
    certificado: cert ? { schemaId: cert.schemaId, version: cert.version } : null };
} catch (e) { console.log('  aviso: não consegui ler a confiança publicada: ' + e.message); }

const dbArquivo = path.join(RAIZ, '..', 'gestao-escolar', 'dados', 'db.json');
const dbMB = fs.existsSync(dbArquivo) ? +(fs.statSync(dbArquivo).size / 1048576).toFixed(2) : null;
const saida = {
  geradoEm: new Date().toISOString(), geUrl: GE, anoLetivo: ANO, anoConcluintes: ANO_CONCLUSAO,
  alunos: ALUNOS, concluintesTotal: CONCLUINTES, disciplinasPorAluno: DISCIPLINAS_POR_ALUNO, emitiuEscolar: flag('emitir-escolar'),
  tempos_ms: tempos, dbJsonMB: dbMB, confianca,
  escolares,      // com credencial escolar emitida: { cpf, nascimento, emissaoId, numeroMatricula, escola, turma }
  concluintes,    // matrículas 2025 concluídas, sem certificado (G2 emite): { cpf, nascimento, escola, turma }
  semCredencial: flag('emitir-escolar') ? [] : alunos, // matrículas ativas ainda sem emissão: { cpf, nascimento, escola, turma }
};
fs.writeFileSync(path.join(DADOS, 'ge-seed.json'), JSON.stringify(saida));
console.log(`\nTotal ${((Date.now() - t0) / 1000).toFixed(1)} s. db.json: ${dbMB} MB. Gravado .dados/ge-seed.json (${escolares.length} escolares, ${concluintes.length} concluintes).`);
