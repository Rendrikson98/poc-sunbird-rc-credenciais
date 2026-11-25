// escola.mjs — Sistema de Gestão da Unidade de Ensino (página /escola/): matrícula na Escola Municipal Monteiro Lobato.
// A matrícula feita aqui entra no mesmo banco do Módulo de Credenciais (origem "escola").
// Três formas: formulário manual, transferência (Credencial Escolar apresentada pela carteira)
// e matrícula com Certificado de Conclusão (só os dados do aluno, sem histórico).
import { catalogo, contextoDaTurma } from './catalogo.mjs';
import { aplicarLote, acharMatricula, matriculaView, emissoesPorMatricula, elegiveis, statusDoTipo } from './dominio.mjs';
import { banco, salvar } from './db.mjs';
import * as emissao from './emissao.mjs';

export const ESCOLA = 'AL-MCZ-03';
const ORIGENS = ['manual', 'transferencia', 'certificado'];
const erro = (status, message) => Object.assign(new Error(message), { status });
const anoAtual = () => new Date().getFullYear();

export function dadosDaEscola() {
  const cat = catalogo();
  const escola = cat.escolas.find((e) => e.cod === ESCOLA);
  const ctx = contextoDaTurma(ESCOLA, cat.turmas.find((t) => t.escola === ESCOLA).cod);
  return {
    cod: ESCOLA, nome: escola.nome, municipio: ctx.municipio, uf: ctx.uf, anoLetivo: anoAtual(),
    turmas: cat.turmas.filter((t) => t.escola === ESCOLA)
      .map((t) => ({ cod: t.cod, nome: t.nome, etapa: t.etapa, serie: t.serie, serieNome: t.serieNome, turno: t.turnoNome })),
  };
}

function view(db, m) {
  const v = matriculaView(db, m);
  return {
    id: m.id, numero: m.numero, cpf: m.cpf, nome: v.nome, nascimento: v.nascimento,
    turma: v.turma, turmaCod: m.turma, etapa: v.etapa, serie: v.serie, turno: v.turno,
    anoLetivo: m.anoLetivo, situacao: m.situacao, criadaEm: m.criadaEm,
    origem: m.origem || 'hub-dados', credencialApresentada: m.credencialApresentada || null,
    historicoRecebido: m.historicoRecebido || null,
  };
}

// Lista da escola com a situação do aluno no Hub de dados e nas credenciais (como a lista de
// alunos do Módulo de Credenciais: vale o melhor status entre todas as matrículas do CPF).
export function listarMatriculasDaEscola(db) {
  const idx = emissoesPorMatricula(db);
  const eleg = { escolar: new Set(elegiveis(db, 'escolar', idx).map((m) => m.id)), certificado: new Set(elegiveis(db, 'certificado', idx).map((m) => m.id)) };
  const porCpf = new Map();
  for (const m of db.matriculas) { if (!porCpf.has(m.cpf)) porCpf.set(m.cpf, []); porCpf.get(m.cpf).push(m); }
  return db.matriculas.filter((m) => m.escola === ESCOLA)
    .sort((a, b) => (a.criadaEm < b.criadaEm ? 1 : -1))
    .map((m) => {
      const ms = porCpf.get(m.cpf) || [m];
      return {
        ...view(db, m),
        // Cadastrado no Hub: o aluno chegou em planilha do Hub de dados (matrícula sem origem de escola).
        noHub: ms.some((x) => !x.origem),
        escolar: statusDoTipo(ms, 'escolar', idx, eleg.escolar),
        certificado: statusDoTipo(ms, 'certificado', idx, eleg.certificado),
      };
    });
}

// b: { origem, nome, cpf, nascimento, turma, credencial?: {...}, historico?: [...] }
export async function matricular(b) {
  const db = banco();
  const origem = ORIGENS.includes(b.origem) ? b.origem : 'manual';
  const cpf = String(b.cpf || '').replace(/\D/g, '');
  const turma = String(b.turma || '').toUpperCase();
  if (!contextoDaTurma(ESCOLA, turma)) throw erro(400, 'Escolha uma turma da escola.');
  const existente = acharMatricula(db, cpf, ESCOLA, turma);
  if (existente && existente.situacao === 'ativa') throw erro(409, `Este aluno já está matriculado nesta turma (matrícula ${existente.numero}).`);

  // Mesma validação das planilhas do Hub de dados educacionais.
  const r = aplicarLote(db, 'matricula', [{ numero: 1, valores: {
    cpf, nome: String(b.nome || '').trim(), data_nascimento: String(b.nascimento || '').trim(),
    escola: ESCOLA, turma, ano_letivo: String(anoAtual()), situacao: 'ativa',
  } }]);
  if (r.rejeitadas) throw erro(400, r.rejeicoes[0].motivo);
  const m = acharMatricula(db, cpf, ESCOLA, turma);
  m.origem = origem;
  if (origem !== 'manual' && b.credencial) {
    const c = b.credencial;
    m.credencialApresentada = {
      tipo: origem === 'transferencia' ? 'Credencial Escolar' : 'Certificado de Conclusão',
      id: c.id || null, emissor: c.emissor || null, conferidaEm: c.conferidaEm || null,
      escolaOrigem: c.escolaOrigem || null, matriculaOrigem: c.matriculaOrigem || null,
      serieOrigem: c.serieOrigem || null, anoLetivoOrigem: c.anoLetivoOrigem || null,
      numeroRegistro: c.numeroRegistro || null,
    };
  }
  // Só a transferência aproveita o histórico; com o certificado a matrícula entra sem histórico.
  if (origem === 'transferencia' && Array.isArray(b.historico)) {
    m.historicoRecebido = b.historico.map((a) => ({
      anoLetivo: Number(a.anoLetivo), etapa: String(a.etapa || ''), serie: String(a.serie || ''), escola: String(a.escola || ''),
      disciplinas: (a.disciplinas || []).map((d) => ({ disciplina: String(d.disciplina), nota: Number(d.nota) })),
    })).filter((a) => Number.isInteger(a.anoLetivo));
  }
  salvar();

  let transferencia = null;
  if (origem === 'transferencia' && b.credencial && b.credencial.matriculaOrigem) {
    const orig = db.matriculas.find((x) => x.numero === b.credencial.matriculaOrigem && x.cpf === cpf && x.id !== m.id);
    if (orig && orig.situacao === 'ativa') {
      const res = await emissao.encerrarPorTransferencia(orig.id, `Revogada: matrícula transferida para ${dadosDaEscola().nome} (matrícula ${m.numero}).`);
      transferencia = { matriculaOrigem: orig.numero, credenciaisRevogadas: res.revogadas, falha: res.falha };
    } else {
      transferencia = { matriculaOrigem: b.credencial.matriculaOrigem, credenciaisRevogadas: 0, falha: orig ? `A matrícula de origem está ${orig.situacao}.` : 'Matrícula de origem não encontrada no Módulo de Credenciais.' };
    }
  }
  const automatica = emissao.dispararAutomatico('escolar');
  return { matricula: view(db, m), transferencia, emissaoAutomatica: !!automatica };
}
