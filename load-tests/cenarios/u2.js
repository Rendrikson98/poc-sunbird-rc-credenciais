// u2.js — U2: início do semestre, resgate da Credencial Acadêmica (Universidade DPI).
// Simula: a Secretaria gera a oferta (como emitir(aluno)), o aluno resgata na carteira (receber) e a Secretaria
// detecta o recebimento como universidade.js (aguardarRecebimento): lista as credenciais do aluno pela tag
// `dpi-mat-<matrícula>` antes de abrir o QR e de novo depois; a credencial nova aparece quando a carteira resgata.
// O fluxo inteiro (oferta + lista antes + resgate + lista que detecta) é a métrica.
// Taxa: D05 U2 (carga 0,5/s; pico 2,5/s; estresse até 15/s). Limite: interativo (D08).
// Pré-requisitos: backend e Universidade DPI (5050) no ar; `node seed/dpi-seed.mjs`. Cada resgate cria uma cópia nova (como o APP).
// Rodar (de load-tests/):  PERFIL=smoke "/c/Program Files/k6/k6.exe" run cenarios/u2.js     (carga|pico|estresse idem)
import { SharedArray } from 'k6/data';
import { montarScenarios, limites, OPCOES_BASE } from '../lib/perfis.js';
import { criarFluxo } from '../lib/fluxo.js';
import { criarResumo } from '../lib/resumo.js';
import { DPI_OID4VC, apiDpi, get } from '../lib/http.js';
import { ofertaDpi } from '../lib/emissor.js';
import { receber } from '../lib/carteira.js';

const alunos = new SharedArray('alunos', () => JSON.parse(open('../.dados/dpi.json')).alunos);
const dpi = (() => { const d = JSON.parse(open('../.dados/dpi.json')); delete d.alunos; return d; })();
const fluxo = criarFluxo('u2_resgate');

export const options = { ...OPCOES_BASE, scenarios: montarScenarios('u2_resgate'), thresholds: limites([{ id: 'u2_resgate', tipo: 'interativo' }]) };

// credenciaisDoAluno() de universidade.js: devolve o conjunto de ids da tag do aluno.
const idsDoAluno = (a) => (get(`${apiDpi('credential')}/credentials?tags=${encodeURIComponent('dpi-mat-' + a.matricula)}&page=1&limit=50`, { name: 'dpi_lista_aluno' }) || [])
  .map((c) => c.id || c.credentialId);

export default async function () {
  const a = alunos[Math.floor(Math.random() * alunos.length)];
  const r = await fluxo.executar(async () => {
    const oferta = ofertaDpi(dpi, a);                  // Secretaria
    const antes = idsDoAluno(a);                       // aguardarRecebimento: estado antes
    const cred = await receber(oferta.qr_data, { oid4vcBase: DPI_OID4VC });   // aluno
    if (cred.claims.matricula !== a.matricula && cred.claims.numeroMatricula !== a.matricula) throw new Error('resgate trouxe outra matrícula');
    const depois = idsDoAluno(a);                      // aguardarRecebimento: a verificação que detecta
    // a página lista só 50 (limit=50): com o aluno já saturado (muitos resgates repetidos) a credencial nova pode ficar fora da página
    if (antes.length < 50 && !depois.some((id) => !antes.includes(id))) throw new Error('Secretaria não viu a credencial nova');
  });
  if (!r.ok) console.error('u2: ' + r.erro.message);
}

export const handleSummary = criarResumo('u2');
