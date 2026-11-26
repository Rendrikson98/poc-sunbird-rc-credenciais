// G4. Validação pública e PDF do Certificado de Conclusão (gestão escolar). Dois fluxos com taxas separadas.
// - validar: imita validar/certificado.js (visitante novo): GET oid4vci-configs (autor do schema), GET da credencial,
//   GET /verify; avalia tipo, emissor, assinatura e revogação como a página. Métrica fluxo_g4_validacao_*.
// - pdf: imita a rota GET /dados/certificados/<id>/pdf do servidor (credential-service + wkhtmltopdf). Métrica fluxo_g4_pdf_*.
// Taxas: D05 G4 (carga 2 validações/s + 1 PDF/s; pico 5 + 3; estresse 20 + 10), em lib/perfis.js.
// Certificados: o setup() usa os já emitidos (por ex. por um G2 anterior) e, se houver menos de G4_CERTS (padrão 50),
//   emite os que faltam um a um (concluintes do fim da lista) e espera. Ordem recomendada: rodar DEPOIS do G2 (nada é
//   consumido do lote); se rodar antes, tira até G4_CERTS concluintes do lote do G2: faça o seed de novo antes do G2.
//   Poucos certificados distintos podem favorecer caches do credential-service; aumente G4_CERTS para testar isso.
// Seed (basta ter concluintes): node seed/ge-seed.mjs --alunos 5000 --concluintes 500   (ou G2 já rodado)
// Rodar (a partir de load-tests/):  PERFIL=smoke|carga|pico|estresse k6 run cenarios/g4.js
import { SharedArray } from 'k6/data';
import { check, sleep } from 'k6';
import { montarScenarios, limites, OPCOES_BASE } from '../lib/perfis.js';
import { criarFluxo } from '../lib/fluxo.js';
import { criarResumo } from '../lib/resumo.js';
import { GE_URL, apiGe, get, post, bruto } from '../lib/http.js';
import { consultaGe } from '../lib/emissor.js';
import { registrarErro } from '../lib/ge.js';

const concluintes = new SharedArray('concluintes', () => JSON.parse(open('../.dados/ge-seed.json')).concluintes);
const fVal = criarFluxo('g4_validacao');
const fPdf = criarFluxo('g4_pdf');
const TIPO = 'CertificadoConclusao';

export const options = {
  ...OPCOES_BASE, setupTimeout: '10m',
  scenarios: montarScenarios([{ id: 'g4_validacao', exec: 'validar' }, { id: 'g4_pdf', exec: 'pdf' }]),
  thresholds: limites([{ id: 'g4_validacao', tipo: 'validacao' }, { id: 'g4_pdf', tipo: 'pdf' }]),
};

const idsEmitidos = () => get(`${GE_URL}/dados/ge/emissoes?tipo=certificado&pagina=1&porPagina=200`, { name: 'setup_emissoes' })
  .emissoes.filter((e) => e.status === 'emitido' && !e.revogada && e.credencialId).map((e) => e.credencialId);

export function setup() {
  const alvo = Number(__ENV.G4_CERTS) || 50;
  let ids = idsEmitidos();
  if (ids.length < alvo) {
    const novos = [];
    for (let i = concluintes.length - 1; i >= 0 && ids.length + novos.length < alvo; i--) {
      const c = concluintes[i];
      const m = (get(`${GE_URL}/dados/ge/alunos/${c.cpf}`, { name: 'setup_aluno' }).matriculas || []).find((x) => x.elegivelCertificado);
      if (!m) continue;
      post(`${GE_URL}/dados/ge/emissoes`, { tipo: 'certificado', matriculaId: m.id }, { name: 'setup_emitir', ok: [200, 202] });
      novos.push(c);
    }
    const ultimo = novos[novos.length - 1]; // fila FIFO: o último emitido encerra a espera
    for (let t = 0; ultimo && t < 600 && !consultaGe(ultimo.cpf, ultimo.nascimento, { tag: 'setup_' }).itens.some((i) => i.tipo === 'certificado'); t++) sleep(1);
    ids = idsEmitidos();
  }
  if (!ids.length) throw new Error('Sem certificados emitidos: rode o G2 ou o seed com --concluintes.');
  return { ids };
}

const sorteio = (d) => d.ids[Math.floor(Math.random() * d.ids.length)];

export async function validar(d) {
  const id = sorteio(d);
  const r = await fVal.executar(async () => {
    const configs = get(apiGe('schema') + '/credential-schema/oid4vci-configs', { name: 'ge_validar_emissor' });
    const cfg = (configs || []).find((c) => c.name === TIPO);
    if (!cfg) throw new Error('modelo de certificado não publicado');
    const cred = get(apiGe('credential') + '/credentials/' + encodeURIComponent(id), { name: 'ge_validar_credencial' });
    const verify = get(apiGe('credential') + '/credentials/' + encodeURIComponent(id) + '/verify', { name: 'ge_validar_verify' });
    const tipos = Array.isArray(cred.type) ? cred.type : [cred.type];
    const emissor = (cred.issuer && cred.issuer.id) || cred.issuer;
    const c0 = (verify.checks && verify.checks[0]) || {};
    if (!tipos.includes(TIPO) || emissor !== cfg.author) throw new Error('documento não reconhecido');
    if (c0.proof !== 'OK') throw new Error('assinatura não confere: ' + JSON.stringify(c0));
    if (verify.status === 'REVOKED' || c0.revoked === 'NOK') throw new Error('certificado revogado');
  });
  check(r, { 'certificado válido': (x) => x.ok });
  registrarErro('g4 validar', r);
}

export async function pdf(d) {
  const id = sorteio(d);
  const r = await fPdf.executar(async () => {
    const res = bruto('GET', `${GE_URL}/dados/certificados/${encodeURIComponent(id)}/pdf`, undefined, { name: 'ge_certificado_pdf', binario: true, timeout: '120s' });
    const b = res.dados;
    if (res.status !== 200) throw new Error('HTTP ' + res.status);
    if (!b || b.byteLength < 1000 || String.fromCharCode(...new Uint8Array(b, 0, 4)) !== '%PDF') throw new Error('resposta não é um PDF');
    return b.byteLength;
  });
  check(r, { 'PDF gerado': (x) => x.ok });
  registrarErro('g4 pdf', r);
}

export const handleSummary = criarResumo('g4');
