// catalogo.mjs — dados de referência do cenário (somente leitura).
// Estados, municípios, escolas, etapas, séries, turmas, turnos e disciplinas.
//
// Códigos:
//   escola  AL-MCZ-01            (UF-MUNICÍPIO-NN)
//   turma   EF6A-M               (etapa + série + letra - turno), única dentro da escola
// A turma define etapa, série/ano e turno: as planilhas só informam escola e turma.

export const ETAPAS = {
  EF: { cod: 'EF', nome: 'Ensino Fundamental', series: [1, 2, 3, 4, 5, 6, 7, 8, 9], rotulo: (n) => `${n}º ano` },
  EM: { cod: 'EM', nome: 'Ensino Médio', series: [1, 2, 3], rotulo: (n) => `${n}ª série` },
};

export const TURNOS = { M: 'Manhã', T: 'Tarde', N: 'Noite', I: 'Integral' };

// Ordem de exibição do histórico.
export const DISCIPLINAS = {
  EF: ['Língua Portuguesa', 'Matemática', 'Ciências', 'História', 'Geografia', 'Arte', 'Educação Física', 'Língua Inglesa'],
  EM: ['Língua Portuguesa', 'Matemática', 'Biologia', 'Física', 'Química', 'História', 'Geografia', 'Arte', 'Educação Física', 'Língua Inglesa', 'Filosofia', 'Sociologia'],
};

const ESTADOS = [
  { cod: 'AL', nome: 'Alagoas' },
  { cod: 'PE', nome: 'Pernambuco' },
  { cod: 'SP', nome: 'São Paulo' },
];

const MUNICIPIOS = [
  { cod: 'AL-MCZ', nome: 'Maceió', uf: 'AL' },
  { cod: 'AL-ARA', nome: 'Arapiraca', uf: 'AL' },
  { cod: 'PE-REC', nome: 'Recife', uf: 'PE' },
  { cod: 'PE-OLI', nome: 'Olinda', uf: 'PE' },
  { cod: 'SP-SAO', nome: 'São Paulo', uf: 'SP' },
  { cod: 'SP-CAM', nome: 'Campinas', uf: 'SP' },
];

// Duas escolas por município (três em Maceió): só Fundamental, só Médio e as duas etapas.
const ESCOLAS_DEF = [
  ['AL-MCZ-01', 'Escola Municipal Jaraguá', 'AL-MCZ', ['EF']],
  ['AL-MCZ-02', 'Escola Estadual Pajuçara', 'AL-MCZ', ['EM']],
  // Escola com sistema próprio de matrícula (página /escola/), que aceita credenciais da carteira.
  ['AL-MCZ-03', 'Escola Municipal Monteiro Lobato', 'AL-MCZ', ['EF', 'EM']],
  ['AL-ARA-01', 'Escola Estadual Agreste Verde', 'AL-ARA', ['EF', 'EM']],
  ['AL-ARA-02', 'Escola Municipal Rio Coruripe', 'AL-ARA', ['EF']],
  ['PE-REC-01', 'Escola Estadual Capibaribe', 'PE-REC', ['EF', 'EM']],
  ['PE-REC-02', 'Escola Estadual Boa Viagem', 'PE-REC', ['EM']],
  ['PE-OLI-01', 'Escola Municipal Sítio Histórico', 'PE-OLI', ['EF']],
  ['PE-OLI-02', 'Escola Estadual Carmo', 'PE-OLI', ['EF', 'EM']],
  ['SP-SAO-01', 'Escola Estadual Paulista', 'SP-SAO', ['EF', 'EM']],
  ['SP-SAO-02', 'Escola Estadual Ipiranga', 'SP-SAO', ['EM']],
  ['SP-CAM-01', 'Escola Municipal Barão Geraldo', 'SP-CAM', ['EF']],
  ['SP-CAM-02', 'Escola Estadual Taquaral', 'SP-CAM', ['EF', 'EM']],
];

// Turmas de cada escola, conforme as etapas que ela oferece.
function turmasDaEscola(escola) {
  const out = [];
  for (const etapa of escola.etapas) {
    const turmas = etapa === 'EF'
      ? [['A', 'M'], ['B', 'T']]
      : [['A', 'M'], ['B', 'N'], ['C', 'I']];
    for (const serie of ETAPAS[etapa].series) {
      for (const [letra, turno] of turmas) {
        out.push({
          cod: `${etapa}${serie}${letra}-${turno}`,
          escola: escola.cod,
          etapa,
          serie,
          serieNome: ETAPAS[etapa].rotulo(serie),
          letra,
          turno,
          turnoNome: TURNOS[turno],
          nome: `${ETAPAS[etapa].rotulo(serie)} ${letra} (${TURNOS[turno].toLowerCase()})`,
        });
      }
    }
  }
  return out;
}

const municipios = MUNICIPIOS.map((m) => ({ ...m }));
const escolas = ESCOLAS_DEF.map(([cod, nome, municipio, etapas]) => {
  const m = municipios.find((x) => x.cod === municipio);
  return { cod, nome, municipio, uf: m.uf, etapas };
});
const turmas = escolas.flatMap(turmasDaEscola);

const porEscola = new Map(escolas.map((e) => [e.cod, e]));
const porTurma = new Map(turmas.map((t) => [`${t.escola}|${t.cod}`, t]));
const porMunicipio = new Map(municipios.map((m) => [m.cod, m]));
const porEstado = new Map(ESTADOS.map((e) => [e.cod, e]));

export const escolaPorCod = (cod) => porEscola.get(String(cod || '').trim().toUpperCase()) || null;
export const turmaDe = (escolaCod, turmaCod) =>
  porTurma.get(`${String(escolaCod || '').trim().toUpperCase()}|${String(turmaCod || '').trim().toUpperCase()}`) || null;
export const municipioPorCod = (cod) => porMunicipio.get(cod) || null;
export const estadoPorCod = (cod) => porEstado.get(cod) || null;

// Contexto completo de uma turma (escola, município, estado, etapa, série, turno).
export function contextoDaTurma(escolaCod, turmaCod) {
  const turma = turmaDe(escolaCod, turmaCod);
  if (!turma) return null;
  const escola = escolaPorCod(turma.escola);
  const municipio = municipioPorCod(escola.municipio);
  const estado = estadoPorCod(escola.uf);
  return {
    escola: escola.nome, escolaCod: escola.cod,
    municipio: municipio.nome, municipioCod: municipio.cod,
    estado: estado.nome, uf: estado.cod,
    etapa: ETAPAS[turma.etapa].nome, etapaCod: turma.etapa,
    serie: turma.serieNome, serieNum: turma.serie,
    turma: turma.nome, turmaCod: turma.cod,
    turno: turma.turnoNome, turnoCod: turma.turno,
  };
}

// "lingua portuguesa", "Língua Portuguesa" -> nome canônico da etapa, ou null.
const semAcento = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
export function disciplinaCanonica(etapaCod, nome) {
  const alvo = semAcento(nome);
  return (DISCIPLINAS[etapaCod] || []).find((d) => semAcento(d) === alvo) || null;
}

export function catalogo() {
  return {
    estados: ESTADOS,
    municipios,
    escolas,
    turmas,
    etapas: Object.values(ETAPAS).map((e) => ({ cod: e.cod, nome: e.nome, series: e.series.map((n) => ({ numero: n, nome: e.rotulo(n) })) })),
    turnos: Object.entries(TURNOS).map(([cod, nome]) => ({ cod, nome })),
    disciplinas: DISCIPLINAS,
  };
}
