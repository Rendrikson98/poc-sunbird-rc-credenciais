// csv.mjs — leitura de CSV e validação linha a linha de cada tipo de planilha.
import { contextoDaTurma, disciplinaCanonica } from './catalogo.mjs';

export const TIPOS = {
  matricula: {
    nome: 'Matrícula',
    colunas: ['cpf', 'nome', 'data_nascimento', 'escola', 'turma', 'ano_letivo', 'situacao'],
  },
  frequencia: {
    nome: 'Frequência',
    colunas: ['cpf', 'escola', 'turma', 'ano_letivo', 'aulas_dadas', 'faltas', 'percentual'],
  },
  notas: {
    nome: 'Notas',
    colunas: ['cpf', 'escola', 'turma', 'ano_letivo', 'disciplina', 'nota'],
  },
  concluintes: {
    nome: 'Concluintes',
    colunas: ['cpf', 'escola', 'turma', 'ano_letivo', 'data_conclusao'],
  },
};

const norm = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim().replace(/[\s-]+/g, '_');

// Separa o texto em linhas de campos, respeitando aspas ("a;b", "") e quebras dentro de aspas.
function lerCampos(texto, sep) {
  const linhas = [];
  let linha = [], campo = '', aspas = false;
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (aspas) {
      if (c === '"' && texto[i + 1] === '"') { campo += '"'; i++; }
      else if (c === '"') aspas = false;
      else campo += c;
    } else if (c === '"') {
      aspas = true;
    } else if (c === sep) {
      linha.push(campo); campo = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && texto[i + 1] === '\n') i++;
      linha.push(campo); campo = '';
      linhas.push(linha); linha = [];
    } else {
      campo += c;
    }
  }
  if (campo !== '' || linha.length) { linha.push(campo); linhas.push(linha); }
  return linhas;
}

// Devolve { colunas, linhas: [{ numero, valores }] } ou { erro } se não houver cabeçalho.
export function lerCsv(texto) {
  const t = String(texto || '').replace(/^\uFEFF/, '');
  const primeira = t.split(/\r?\n/, 1)[0] || '';
  const sep = (primeira.match(/;/g) || []).length > (primeira.match(/,/g) || []).length ? ';' : ',';
  const todas = lerCampos(t, sep).filter((l) => l.some((x) => String(x).trim() !== ''));
  if (!todas.length) return { erro: 'O arquivo está vazio.' };
  const colunas = todas[0].map(norm);
  const linhas = todas.slice(1).map((campos, i) => {
    const valores = {};
    colunas.forEach((c, k) => { valores[c] = String(campos[k] ?? '').trim(); });
    return { numero: i + 2, valores }; // número da linha no arquivo (1 = cabeçalho)
  });
  return { colunas, linhas };
}

export function colunasFaltando(tipo, colunas) {
  return TIPOS[tipo].colunas.filter((c) => !colunas.includes(c));
}

// ---------------------------------------------------------------------------
// Validação de valores
// ---------------------------------------------------------------------------
function data(v) {
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (!m) { const b = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(v); if (b) m = [b[0], b[3], b[2], b[1]]; }
  if (!m) return null;
  const [y, mo, d] = [+m[1], +m[2], +m[3]];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}
const numero = (v) => (/^-?\d+([.,]\d+)?$/.test(v) ? Number(v.replace(',', '.')) : null);

const SITUACOES = { ativa: 'ativa', transferida: 'transferida', cancelada: 'cancelada', concluida: 'concluida' };

// Valida uma linha. Devolve { ok: true, dados } ou { ok: false, motivo }.
export function validarLinha(tipo, v) {
  const faltando = TIPOS[tipo].colunas.filter((c) => !v[c]);
  if (faltando.length) return { ok: false, motivo: `Campo obrigatório vazio: ${faltando.join(', ')}.` };

  const cpf = v.cpf.replace(/\D/g, '');
  if (cpf.length !== 11) return { ok: false, motivo: `CPF inválido: "${v.cpf}" (precisa ter 11 dígitos).` };

  const escola = v.escola.toUpperCase();
  const turma = v.turma.toUpperCase();
  const ctx = contextoDaTurma(escola, turma);
  if (!ctx) {
    return { ok: false, motivo: `Escola ou turma fora do catálogo: escola "${v.escola}", turma "${v.turma}".` };
  }

  if (!/^\d{4}$/.test(v.ano_letivo) || +v.ano_letivo < 2000 || +v.ano_letivo > 2100) {
    return { ok: false, motivo: `Ano letivo inválido: "${v.ano_letivo}".` };
  }
  const base = { cpf, escola, turma, anoLetivo: +v.ano_letivo };

  if (tipo === 'matricula') {
    const nasc = data(v.data_nascimento);
    if (!nasc) return { ok: false, motivo: `Data de nascimento inválida: "${v.data_nascimento}" (use AAAA-MM-DD).` };
    const sit = SITUACOES[norm(v.situacao)];
    if (!sit) return { ok: false, motivo: `Situação inválida: "${v.situacao}" (use ativa, transferida, cancelada ou concluida).` };
    return { ok: true, dados: { ...base, nome: v.nome, nascimento: nasc, situacao: sit } };
  }

  if (tipo === 'frequencia') {
    const aulas = numero(v.aulas_dadas), faltas = numero(v.faltas), pct = numero(v.percentual);
    if (aulas === null || !Number.isInteger(aulas) || aulas <= 0) return { ok: false, motivo: `Aulas dadas inválidas: "${v.aulas_dadas}".` };
    if (faltas === null || !Number.isInteger(faltas) || faltas < 0 || faltas > aulas) return { ok: false, motivo: `Faltas inválidas: "${v.faltas}" (de 0 até as aulas dadas).` };
    if (pct === null || pct < 0 || pct > 100) return { ok: false, motivo: `Percentual inválido: "${v.percentual}" (de 0 a 100).` };
    return { ok: true, dados: { ...base, aulas, faltas, percentual: Math.round(pct * 10) / 10 } };
  }

  if (tipo === 'notas') {
    const disc = disciplinaCanonica(ctx.etapaCod, v.disciplina);
    if (!disc) return { ok: false, motivo: `Disciplina "${v.disciplina}" não existe no ${ctx.etapa}.` };
    const nota = numero(v.nota);
    if (nota === null || nota < 0 || nota > 10) return { ok: false, motivo: `Nota inválida: "${v.nota}" (de 0 a 10).` };
    return { ok: true, dados: { ...base, disciplina: disc, nota: Math.round(nota * 10) / 10 } };
  }

  // concluintes
  const dc = data(v.data_conclusao);
  if (!dc) return { ok: false, motivo: `Data de conclusão inválida: "${v.data_conclusao}" (use AAAA-MM-DD).` };
  return { ok: true, dados: { ...base, dataConclusao: dc } };
}
