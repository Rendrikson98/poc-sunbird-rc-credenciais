// u4.js — U4: dia da colação de grau (Universidade DPI). Dois fluxos com taxas próprias:
//   pdf       -> baixarPdfDiploma (universidade.js): GET /credentials/:id com Accept: application/pdf (wkhtmltopdf), modelo em português.
//   validacao -> validar-diploma.js: visita nova à página pública: lista schemas (emissor confiável), GET da credencial,
//                GET /verify; aplica avaliarDiploma (tipo DiplomaDPI, emissor, assinatura OK, não revogado).
// Taxa: D05 U4 (carga 0,3 PDF/s + 0,3 validação/s; pico 2 + 1; estresse 10 + 10). Limites: pdf p95 < 5 s, validação p95 < 1 s (D08).
// Pré-requisitos: backend e Universidade DPI (5050) no ar; `node seed/dpi-seed.mjs`. O setup() emite DIPLOMAS diplomas
// (padrão 30; um por aluno) e os VUs sorteiam entre eles. Cada execução acrescenta diplomas ao backend.
// Rodar (de load-tests/):  PERFIL=smoke "/c/Program Files/k6/k6.exe" run cenarios/u4.js     (carga|pico|estresse idem)
import { montarScenarios, limites, OPCOES_BASE } from '../lib/perfis.js';
import { criarFluxo } from '../lib/fluxo.js';
import { criarResumo } from '../lib/resumo.js';
import { get, apiDpi } from '../lib/http.js';
import { emitirDiploma, pdfDiploma } from '../lib/emissor.js';

const dpi = JSON.parse(open('../.dados/dpi.json'));
const N_DIPLOMAS = Number(__ENV.DIPLOMAS) || 30;
const fPdf = criarFluxo('u4_pdf');
const fVal = criarFluxo('u4_validacao');

export const options = {
  ...OPCOES_BASE,
  scenarios: montarScenarios([{ id: 'u4_pdf', exec: 'pdf' }, { id: 'u4_validacao', exec: 'validacao' }]),
  thresholds: limites([{ id: 'u4_pdf', tipo: 'pdf' }, { id: 'u4_validacao', tipo: 'validacao' }]),
};

export function setup() {
  return { ids: dpi.alunos.slice(0, N_DIPLOMAS).map((a) => emitirDiploma(dpi, a, { tag: 'setup_' }).id) };
}

const sorteia = (ids) => ids[Math.floor(Math.random() * ids.length)];

// Um PDF de verdade, em paisagem (A4: MediaBox 842x595). Lê só o início do arquivo (a tabela de páginas pode vir depois, por isso 64 KB).
function conferePdf(r) {
  if (r.status !== 200) throw new Error('PDF: HTTP ' + r.status);
  const b = new Uint8Array(r.res.body);
  let cab = ''; for (let i = 0; i < 5; i++) cab += String.fromCharCode(b[i]);
  if (cab !== '%PDF-') throw new Error('não é PDF (começa com ' + JSON.stringify(cab) + ')');
  if (b.length < 5000) throw new Error('PDF pequeno demais: ' + b.length + ' bytes');
  let txt = ''; for (let i = 0; i < Math.min(b.length, 65536); i++) txt += String.fromCharCode(b[i]);
  const m = /MediaBox\s*\[\s*0\s+0\s+(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s*\]/.exec(txt);
  if (!m || Number(m[1]) <= Number(m[2])) throw new Error('PDF sem MediaBox em paisagem: ' + (m ? m[0] : 'ausente'));
}

export function pdf(dados) {
  return fPdf.executar(() => conferePdf(pdfDiploma(dpi, sorteia(dados.ids)))).then((x) => { if (!x.ok) console.error('u4 pdf: ' + x.erro.message); });
}

export function validacao(dados) {
  const id = sorteia(dados.ids);
  return fVal.executar(() => {
    const cfg = (get(`${apiDpi('schema')}/credential-schema/oid4vci-configs`, { name: 'dpi_configs' }) || []).find((c) => c.name === 'DiplomaDPI');
    if (!cfg) throw new Error('modelo DiplomaDPI não publicado');
    const cred = get(`${apiDpi('credential')}/credentials/${encodeURIComponent(id)}`, { name: 'dpi_diploma_ler' });
    const v = get(`${apiDpi('credential')}/credentials/${encodeURIComponent(id)}/verify`, { name: 'credencial_verify' });
    const c0 = (v && v.checks && v.checks[0]) || {};
    const tipos = Array.isArray(cred.type) ? cred.type : [cred.type];
    const issuer = (cred.issuer && cred.issuer.id) || cred.issuer;
    if (!tipos.includes('DiplomaDPI') || issuer !== cfg.author) throw new Error('diploma não reconhecido: ' + issuer);
    if (c0.proof !== 'OK' || v.status === 'REVOKED' || c0.revoked === 'NOK') throw new Error('diploma inválido: ' + JSON.stringify(v));
  }).then((x) => { if (!x.ok) console.error('u4 validacao: ' + x.erro.message); });
}

export const handleSummary = criarResumo('u4');
