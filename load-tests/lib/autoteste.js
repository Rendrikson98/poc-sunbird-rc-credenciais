// autoteste.js — prova a lib de ponta a ponta: 1 VU, 1 iteração. Rode a partir de load-tests/:
//   k6 run lib/autoteste.js            (precisa de seed/ge-seed.mjs --emitir-escolar e seed/dpi-seed.mjs antes)
//   AUTOTESTE_CERT=0 k6 run ...        pula o certificado (ele emite 1 certificado de um concluinte, tirando o último concluinte do lote do G2)
import { check, sleep } from 'k6';
import { GE_URL, GE_OID4VC, DPI_OID4VC, apiGe, apiDpi, get, post } from './http.js';
import { receber, lerPedido, apresentar } from './carteira.js';
import { dcqlEscolar, dcqlCertificado, dcqlRestaurante, dcqlEstagio, CAMPOS_GE, criarPedido, statusPedido, verificacaoOk, statusCredencial } from './verificador.js';
import { compartilharGe, ofertaGe, consultaGe, ofertaDpi } from './emissor.js';

const ge = JSON.parse(open('../.dados/ge-seed.json'));
const dpi = JSON.parse(open('../.dados/dpi.json'));

export const options = { vus: 1, iterations: 1, thresholds: { checks: ['rate==1'] } };

// Apresenta `entrada` a um pedido novo e confere o resultado do verificador. Devolve o status do pedido.
async function verificar(base, entrada, dcql) {
  const { transactionId, qr } = criarPedido(base, dcql);
  const pedido = lerPedido(qr, { oid4vcBase: base });
  await apresentar(entrada, pedido);
  const st = statusPedido(base, transactionId);
  const v = verificacaoOk(st);
  check(st, { [`verified (checks ruins: ${v.ruins.join(',') || 'nenhum'}; status ${st.status}; ${JSON.stringify(st.error || '')})`]: () => v.ok });
  return st;
}

async function passo(nome, fn) {
  const t0 = Date.now();
  try { await fn(); console.log(`ok   ${nome} (${Date.now() - t0} ms)`); } catch (e) {
    check(null, { [nome + ' -> ' + e.message]: () => false });
    console.error(`FALHOU ${nome}: ${e.message}`);
  }
}

export default async function () {
  // (a) gestão escolar: Credencial Escolar (SD-JWT) por compartilhar -> resgate -> Portal de Serviços
  await passo('GE escolar: compartilhar, resgatar, apresentar', async () => {
    const e = ge.escolares[0];
    const qr = compartilharGe(e.emissaoId).qr_data;
    const cred = await receber(qr);
    check(cred, { 'escolar: sd-jwt com assinatura do emissor conferida': (c) => c.format === 'vc+sd-jwt' && c.signatureOk === true && c.claims.cpf === e.cpf });
    const st = await verificar(GE_OID4VC, cred, dcqlEscolar(ge.confianca.escolar.vct, CAMPOS_GE.biblioteca));
    const claims = (st.claims || {}).cred || {};
    check(claims, { 'escolar: só as revelações pedidas + iss/jti': (c) => c.iss === ge.confianca.issuerDid && !!c.jti && c.nomeCompleto && !c.cpf && !c.historico });
    check(null, { 'escolar: não revogada': () => statusCredencial(apiGe('credential'), claims.jti) === 'ISSUED' });
  });

  // (a2) resgate como o APP: consulta -> oferta (CPF + nascimento) -> receber
  await passo('GE escolar: resgate do APP (CPF + nascimento)', async () => {
    const e = ge.escolares[1];
    const lista = consultaGe(e.cpf, e.nascimento);
    check(lista, { 'consulta lista a credencial': (l) => l.itens.some((i) => i.id === e.emissaoId) });
    const cred = await receber(ofertaGe(e.emissaoId, e.cpf, e.nascimento).qr_data);
    check(cred, { 'resgate trouxe a matrícula certa': (c) => c.claims.numeroMatricula === e.numeroMatricula });
  });

  // (b) certificado (ldp_vc): emite 1 certificado de um concluinte, compartilha, resgata e apresenta
  if (__ENV.AUTOTESTE_CERT !== '0' && ge.concluintes.length) {
    await passo('GE certificado (ldp_vc): emitir, compartilhar, resgatar, apresentar', async () => {
      const c = ge.concluintes[ge.concluintes.length - 1]; // o último, para não mexer nos índices baixos que os cenários usam
      const aluno = get(`${GE_URL}/dados/ge/alunos/${c.cpf}`, { name: 'ge_aluno' });
      const matricula = aluno.matriculas.find((m) => m.elegivelCertificado);
      if (!matricula) throw new Error('o último concluinte não está elegível ao certificado (já emitido por um autoteste anterior?)');
      const { ids } = post(`${GE_URL}/dados/ge/emissoes`, { tipo: 'certificado', matriculaId: matricula.id }, { name: 'ge_emitir_individual', ok: [200, 202] });
      let pronto = false;
      for (let i = 0; i < 60 && !pronto; i++) { // a fila é assíncrona (assina no credential-service)
        pronto = consultaGe(c.cpf, c.nascimento).itens.some((it) => it.id === ids[0]);
        if (!pronto) sleep(0.5);
      }
      if (!pronto) throw new Error('certificado não ficou emitido em 30 s');
      const cred = await receber(compartilharGe(ids[0]).qr_data);
      check(cred, { 'certificado: ldp_vc recebido': (x) => x.format === 'ldp_vc' && x.types.includes('CertificadoConclusao') && x.holderDid.startsWith('did:jwk:') });
      await verificar(GE_OID4VC, cred, dcqlCertificado(CAMPOS_GE.certificado));
    });
  }

  // (c) Universidade DPI: Secretaria cria a oferta -> carteira resgata -> totem do RU e portal de estágio
  await passo('DPI: oferta, resgate, apresentar ao RU e ao estágio', async () => {
    const a = dpi.alunos[0];
    const cred = await receber(ofertaDpi(dpi, a).qr_data, { oid4vcBase: DPI_OID4VC });
    check(cred, { 'dpi: sd-jwt com assinatura conferida e 8 períodos': (c) => c.format === 'vc+sd-jwt' && c.signatureOk === true && c.claims.periodos.length === 8 });
    const ru = await verificar(DPI_OID4VC, cred, dcqlRestaurante(dpi.credencial.vct));
    const v = (ru.claims || {}).vinculo || {};
    check(v, { 'ru: ATIVA, iss correto, sem dados pessoais': (c) => c.situacaoMatricula === 'ATIVA' && c.iss === dpi.issuerDid && !c.nomeCompleto });
    check(null, { 'ru: credencial não revogada': () => statusCredencial(apiDpi('credential'), v.jti) === 'ISSUED' });
    const est = await verificar(DPI_OID4VC, cred, dcqlEstagio(dpi.credencial.vct));
    check((est.claims || {}).academico || {}, { 'estágio: histórico completo': (c) => c.periodos && c.periodos.length === 8 && c.curso });
  });
}
