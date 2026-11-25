// dominio.mjs — regras do Módulo de Credenciais sobre os dados recebidos do Hub de dados educacionais.
import crypto from 'node:crypto';
import { contextoDaTurma, DISCIPLINAS } from './catalogo.mjs';
import { validarLinha } from './csv.mjs';

const agora = () => new Date().toISOString();

// ---------------------------------------------------------------------------
// Matrículas
// ---------------------------------------------------------------------------
export const acharMatricula = (db, cpf, escola, turma) =>
  db.matriculas.find((m) => m.cpf === cpf && m.escola === escola && m.turma === turma) || null;

export const matriculaPorId = (db, id) => db.matriculas.find((m) => m.id === id) || null;

// Matrícula com os dados do catálogo (escola, município, série, turno...).
export function matriculaView(db, m) {
  const aluno = db.alunos[m.cpf] || {};
  return { ...m, nome: aluno.nome, nascimento: aluno.nascimento, ...contextoDaTurma(m.escola, m.turma) };
}

// ---------------------------------------------------------------------------
// Aplicação de um lote (planilha) ao banco
// ---------------------------------------------------------------------------
// Devolve o resumo; não grava o lote em si (quem chama registra).
export function aplicarLote(db, tipo, linhas) {
  const rejeicoes = [];
  let aceitas = 0;
  let matriculasNovas = 0, matriculasAtualizadas = 0, conclusoesRegistradas = 0;
  const em = agora();

  for (const { numero, valores } of linhas) {
    const r = validarLinha(tipo, valores);
    if (!r.ok) { rejeicoes.push({ linha: numero, motivo: r.motivo }); continue; }
    const d = r.dados;

    if (tipo === 'matricula') {
      const aluno = db.alunos[d.cpf] || (db.alunos[d.cpf] = { cpf: d.cpf });
      aluno.nome = d.nome;
      aluno.nascimento = d.nascimento;
      let m = acharMatricula(db, d.cpf, d.escola, d.turma);
      if (m) {
        m.situacao = d.situacao;
        m.anoLetivo = d.anoLetivo;
        m.atualizadaEm = em;
        matriculasAtualizadas++;
      } else {
        db.seq.matricula += 1;
        m = {
          id: crypto.randomUUID(),
          numero: `${d.anoLetivo}-${String(db.seq.matricula).padStart(6, '0')}`,
          cpf: d.cpf, escola: d.escola, turma: d.turma,
          anoLetivo: d.anoLetivo, situacao: d.situacao,
          criadaEm: em, atualizadaEm: em,
        };
        db.matriculas.push(m);
        matriculasNovas++;
      }
      aceitas++;
      continue;
    }

    // frequência, notas e concluintes: precisam de matrícula já recebida
    const m = acharMatricula(db, d.cpf, d.escola, d.turma);
    if (!m) {
      rejeicoes.push({
        linha: numero,
        motivo: `Nenhuma matrícula encontrada para CPF ${d.cpf}, escola ${d.escola} e turma ${d.turma}. Envie antes a planilha de matrícula.`,
      });
      continue;
    }

    if (tipo === 'frequencia') {
      const f = db.frequencias.find((x) => x.matriculaId === m.id && x.anoLetivo === d.anoLetivo);
      const novo = { matriculaId: m.id, anoLetivo: d.anoLetivo, aulas: d.aulas, faltas: d.faltas, percentual: d.percentual, em };
      if (f) Object.assign(f, novo); else db.frequencias.push(novo);
    } else if (tipo === 'notas') {
      const n = db.notas.find((x) => x.matriculaId === m.id && x.anoLetivo === d.anoLetivo && x.disciplina === d.disciplina);
      const novo = { matriculaId: m.id, anoLetivo: d.anoLetivo, disciplina: d.disciplina, nota: d.nota, em };
      if (n) Object.assign(n, novo); else db.notas.push(novo);
    } else {
      const c = db.conclusoes.find((x) => x.matriculaId === m.id && x.anoLetivo === d.anoLetivo);
      const novo = { matriculaId: m.id, anoLetivo: d.anoLetivo, data: d.dataConclusao, em };
      if (c) Object.assign(c, novo); else db.conclusoes.push(novo);
      m.situacao = 'concluida';
      m.atualizadaEm = em;
      conclusoesRegistradas++;
    }
    aceitas++;
  }

  return {
    lidas: linhas.length,
    aceitas,
    rejeitadas: rejeicoes.length,
    rejeicoes,
    detalhes: { matriculasNovas, matriculasAtualizadas, conclusoesRegistradas },
  };
}

// ---------------------------------------------------------------------------
// Histórico escolar: pertence ao aluno (CPF), junta as notas de todas as matrículas.
// Por ano letivo e disciplina vale a nota mais recente.
// ---------------------------------------------------------------------------
export function historicoDe(db, cpf) {
  const minhas = new Map(db.matriculas.filter((m) => m.cpf === cpf).map((m) => [m.id, m]));
  const vencedoras = new Map(); // "ano|disciplina" -> nota
  for (const n of db.notas) {
    if (!minhas.has(n.matriculaId)) continue;
    const k = `${n.anoLetivo}|${n.disciplina}`;
    const atual = vencedoras.get(k);
    if (!atual || n.em >= atual.em) vencedoras.set(k, n);
  }
  const porAno = new Map();
  for (const n of vencedoras.values()) {
    if (!porAno.has(n.anoLetivo)) porAno.set(n.anoLetivo, []);
    porAno.get(n.anoLetivo).push(n);
  }
  const locais = [...porAno.entries()].map(([ano, notas]) => {
    // série e escola daquele ano: a da matrícula da nota mais recente
    const ref = notas.slice().sort((a, b) => (a.em < b.em ? 1 : -1))[0];
    const ctx = contextoDaTurma(minhas.get(ref.matriculaId).escola, minhas.get(ref.matriculaId).turma);
    const ordem = DISCIPLINAS[ctx.etapaCod];
    return {
      anoLetivo: ano,
      etapa: ctx.etapa,
      serie: ctx.serie,
      escola: ctx.escola,
      disciplinas: notas
        .map((n) => ({ disciplina: n.disciplina, nota: n.nota }))
        .sort((a, b) => ordem.indexOf(a.disciplina) - ordem.indexOf(b.disciplina)),
    };
  });
  // Anos sem notas no Módulo de Credenciais: usa o histórico trazido na Credencial Escolar apresentada
  // na transferência (guardado na matrícula de destino). Notas locais têm prioridade.
  const anos = new Set(locais.map((a) => a.anoLetivo));
  for (const m of minhas.values()) {
    for (const a of m.historicoRecebido || []) {
      if (anos.has(a.anoLetivo)) continue;
      anos.add(a.anoLetivo);
      locais.push({ anoLetivo: a.anoLetivo, etapa: a.etapa, serie: a.serie, escola: a.escola,
        disciplinas: (a.disciplinas || []).map((d) => ({ disciplina: d.disciplina, nota: d.nota })) });
    }
  }
  return locais.sort((a, b) => a.anoLetivo - b.anoLetivo);
}

export const hashHistorico = (historico) => crypto.createHash('sha1').update(JSON.stringify(historico)).digest('hex').slice(0, 16);

// ---------------------------------------------------------------------------
// Conteúdo das credenciais
// ---------------------------------------------------------------------------
export const anoFinal = (ano) => `${ano}-12-31`;

function baseDaMatricula(db, m) {
  const v = matriculaView(db, m);
  return {
    numeroMatricula: m.numero,
    nomeCompleto: v.nome,
    cpf: m.cpf,
    dataNascimento: v.nascimento,
    escola: v.escola,
    municipio: v.municipio,
    estado: v.estado,
    etapa: v.etapa,
    serie: v.serie,
    turma: v.turma,
  };
}

export function claimsEscolar(db, m) {
  const v = matriculaView(db, m);
  const historico = historicoDe(db, m.cpf);
  return {
    claims: {
      ...baseDaMatricula(db, m),
      turno: v.turno,
      anoLetivo: m.anoLetivo,
      situacaoMatricula: m.situacao.toUpperCase(),
      validoAte: anoFinal(m.anoLetivo),
      historicoConsolidadoEm: agora(),
      historico,
    },
    historicoHash: hashHistorico(historico),
  };
}

export function claimsCertificado(db, m, numeroRegistro) {
  const conclusao = db.conclusoes.filter((c) => c.matriculaId === m.id).sort((a, b) => b.anoLetivo - a.anoLetivo)[0];
  const historico = historicoDe(db, m.cpf);
  return {
    claims: {
      ...baseDaMatricula(db, m),
      anoLetivoConcluido: conclusao.anoLetivo,
      dataConclusao: conclusao.data,
      numeroRegistro,
      historicoConsolidadoEm: agora(),
      historico,
    },
    historicoHash: hashHistorico(historico),
  };
}

// ---------------------------------------------------------------------------
// Emissões
// ---------------------------------------------------------------------------
const VIGENTES = ['aguardando', 'emitindo', 'emitido'];
export const emissaoVigente = (db, tipo, matriculaId) =>
  db.emissoes.find((e) => e.tipo === tipo && e.matriculaId === matriculaId && !e.revogada && VIGENTES.includes(e.status)) || null;

// Emissões agrupadas por matrícula (evita varrer a lista inteira para cada aluno).
export function emissoesPorMatricula(db) {
  const idx = new Map();
  for (const e of db.emissoes) {
    if (!idx.has(e.matriculaId)) idx.set(e.matriculaId, []);
    idx.get(e.matriculaId).push(e);
  }
  return idx;
}

// Matrículas que podem entrar em um lote do tipo (sem emissão vigente).
export function elegiveis(db, tipo, idx = emissoesPorMatricula(db)) {
  const concluidas = tipo === 'certificado' ? new Set(db.conclusoes.map((c) => c.matriculaId)) : null;
  return db.matriculas.filter((m) => {
    if ((idx.get(m.id) || []).some((e) => e.tipo === tipo && !e.revogada && VIGENTES.includes(e.status))) return false;
    if (tipo === 'escolar') return m.situacao === 'ativa';
    return m.situacao === 'concluida' && concluidas.has(m.id);
  });
}

// Hash do histórico atual do aluno; "cache" (Map) evita recalcular o mesmo CPF numa listagem.
function hashAtual(db, cpf, cache) {
  if (!cache) return hashHistorico(historicoDe(db, cpf));
  if (!cache.has(cpf)) cache.set(cpf, hashHistorico(historicoDe(db, cpf)));
  return cache.get(cpf);
}

// Emissão com os campos derivados que a tela usa.
export function emissaoView(db, e, cache) {
  const m = matriculaPorId(db, e.matriculaId);
  const aluno = m ? db.alunos[m.cpf] : null;
  const desatualizada = !!(e.status === 'emitido' && !e.revogada && m && e.historicoHash && hashAtual(db, m.cpf, cache) !== e.historicoHash);
  return {
    id: e.id, tipo: e.tipo, status: e.status, motivo: e.motivo || null,
    matriculaId: e.matriculaId, numeroMatricula: m ? m.numero : null,
    cpf: e.cpf, nome: aluno ? aluno.nome : null,
    revogada: !!e.revogada, resgatada: !!e.resgatada,
    revogacaoMotivo: e.revogacaoMotivo || null, revogacaoPendente: e.revogacaoPendente || null,
    desatualizada,
    numeroRegistro: e.numeroRegistro || null,
    credencialId: e.credencialId || null,
    loteEmissao: e.loteEmissao, criadaEm: e.criadaEm, atualizadaEm: e.atualizadaEm,
    historicoConsolidadoEm: e.snapshot ? e.snapshot.historicoConsolidadoEm : null,
  };
}

// ---------------------------------------------------------------------------
// Consultas do Módulo de Credenciais
// ---------------------------------------------------------------------------
const semAcento = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

// Matrícula "atual": a ativa mais recente; senão, a mais recente.
function matriculaAtual(ms) {
  const ord = ms.slice().sort((a, b) => (a.criadaEm < b.criadaEm ? 1 : -1));
  return ord.find((m) => m.situacao === 'ativa') || ord[0];
}

export function listarAlunos(db, { busca, estado, etapa, situacao } = {}) {
  const idx = emissoesPorMatricula(db);
  const eleg = { escolar: new Set(elegiveis(db, 'escolar', idx).map((m) => m.id)), certificado: new Set(elegiveis(db, 'certificado', idx).map((m) => m.id)) };
  const cache = new Map();
  const porCpf = new Map();
  for (const m of db.matriculas) {
    if (!porCpf.has(m.cpf)) porCpf.set(m.cpf, []);
    porCpf.get(m.cpf).push(m);
  }
  const out = [];
  for (const [cpf, ms] of porCpf) {
    const aluno = db.alunos[cpf];
    const atual = matriculaView(db, matriculaAtual(ms));
    if (estado && atual.uf !== estado) continue;
    if (etapa && atual.etapaCod !== etapa) continue;
    if (situacao && atual.situacao !== situacao) continue;
    if (busca) {
      const q = semAcento(busca).trim();
      const soDigitos = q.replace(/[.\-\s]/g, ''); // "123.456.789-01" também acha o CPF
      const alvo = semAcento(`${aluno.nome} ${cpf} ${ms.map((m) => m.numero).join(' ')}`);
      if (!(alvo.includes(q) || (/^\d+$/.test(soDigitos) && alvo.includes(soDigitos)))) continue;
    }
    const emissoes = ms.flatMap((m) => idx.get(m.id) || []).filter((e) => !e.revogada && e.status === 'emitido');
    out.push({
      cpf, nome: aluno.nome, nascimento: aluno.nascimento,
      escola: atual.escola, uf: atual.uf, estado: atual.estado, etapa: atual.etapa, etapaCod: atual.etapaCod,
      serie: atual.serie, turma: atual.turma, situacao: atual.situacao, numeroMatricula: atual.numero,
      matriculas: ms.length,
      escolar: statusDoTipo(ms, 'escolar', idx, eleg.escolar),
      certificado: statusDoTipo(ms, 'certificado', idx, eleg.certificado),
      escolarDesatualizada: emissoes.some((e) => e.tipo === 'escolar' && emissaoView(db, e, cache).desatualizada),
      certificadoDesatualizada: emissoes.some((e) => e.tipo === 'certificado' && emissaoView(db, e, cache).desatualizada),
    });
  }
  return out.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
}

// Resumo do tipo para a lista: o melhor status entre as matrículas do aluno.
export function statusDoTipo(ms, tipo, idx, elegiveisDoTipo) {
  const es = ms.flatMap((m) => idx.get(m.id) || []).filter((e) => e.tipo === tipo && !e.revogada);
  if (es.some((e) => e.status === 'emitido')) return 'emitido';
  if (es.some((e) => e.status === 'emitindo')) return 'emitindo';
  if (es.some((e) => e.status === 'aguardando')) return 'aguardando';
  if (es.some((e) => e.status === 'falha')) return 'falha';
  if (ms.some((m) => elegiveisDoTipo.has(m.id))) return 'pendente';
  // só emissões revogadas (ex.: Credencial Escolar revogada ao emitir o certificado)
  return ms.some((m) => (idx.get(m.id) || []).some((e) => e.tipo === tipo && e.revogada)) ? 'revogada' : null;
}

export function detalheAluno(db, cpf) {
  const aluno = db.alunos[cpf];
  if (!aluno) return null;
  const ms = db.matriculas.filter((m) => m.cpf === cpf).sort((a, b) => (a.criadaEm < b.criadaEm ? 1 : -1));
  const historico = historicoDe(db, cpf);
  const idx = emissoesPorMatricula(db);
  const elegEscolar = new Set(elegiveis(db, 'escolar', idx).map((m) => m.id));
  const elegCert = new Set(elegiveis(db, 'certificado', idx).map((m) => m.id));
  const cache = new Map();
  return {
    cpf, nome: aluno.nome, nascimento: aluno.nascimento,
    matriculas: ms.map((m) => ({
      ...matriculaView(db, m),
      frequencias: db.frequencias.filter((f) => f.matriculaId === m.id).sort((a, b) => a.anoLetivo - b.anoLetivo),
      conclusoes: db.conclusoes.filter((c) => c.matriculaId === m.id).sort((a, b) => a.anoLetivo - b.anoLetivo),
      elegivelEscolar: elegEscolar.has(m.id),
      elegivelCertificado: elegCert.has(m.id),
      emissoes: (idx.get(m.id) || []).map((e) => emissaoView(db, e, cache)).sort((a, b) => (a.criadaEm < b.criadaEm ? 1 : -1)),
    })),
    historico,
  };
}
