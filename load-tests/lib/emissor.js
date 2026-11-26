// emissor.js — o lado emissor dos fluxos: Secretaria da Universidade DPI e APP/Módulo de Credenciais da gestão escolar.
// Cada função é uma chamada igual à que a página faz. Dados vêm de .dados/dpi.json e .dados/ge-seed.json
// (leia com `open()` no init ou em setup(); ver README).
import { post, bruto, DPI_URL, GE_URL } from './http.js';

const DIPLOMA_SUBJECT_PREFIX = 'urn:dpi:matricula:'; // universidade.js
const DIPLOMA_VOCAB = 'https://dpi.example.edu.br/vocab#';

// ---- Universidade DPI (universidade.js: emitir / emitirDiploma) ----

/** Oferta OID4VCI da Credencial Acadêmica (SD-JWT). dpi = .dados/dpi.json; aluno = dpi.alunos[i]. Devolve { qr_data, ... }. */
export function ofertaDpi(dpi, aluno, opts = {}) {
  return post(`${DPI_URL}/api/oid4vc/oid4vc/offer`, {
    credential_configuration_id: dpi.credencial.schemaId, format: 'vc+sd-jwt', claims: aluno.claims,
    tags: ['dpi', 'dpi-mat-' + aluno.matricula],
  }, { name: (opts.tag || '') + 'dpi_oferta', ok: [200, 201] });
}

/** Diploma (ldp_vc) emitido e registrado no credential-service (vira PDF/validação). Devolve o credential (com .id). */
export function emitirDiploma(dpi, aluno, opts = {}) {
  const r = post(`${DPI_URL}/api/credential/credentials/issue`, {
    credential: {
      '@context': ['https://www.w3.org/2018/credentials/v1', { '@vocab': DIPLOMA_VOCAB }],
      type: ['VerifiableCredential', dpi.diploma.nomeSchema],
      issuer: dpi.issuerDid, issuanceDate: new Date().toISOString(),
      credentialSubject: { id: DIPLOMA_SUBJECT_PREFIX + aluno.matricula, ...aluno.claimsDiploma },
    },
    credentialSchemaId: dpi.diploma.schemaId, credentialSchemaVersion: dpi.diploma.version,
    tags: ['dpi', 'dpi-mat-' + aluno.matricula, 'dpi-diploma', 'dpi-diploma-registro'],
  }, { name: (opts.tag || '') + 'dpi_diploma_emitir', ok: [200, 201] });
  return r.credential;
}

/** PDF do diploma (modelo em português). Devolve { status, res }: o corpo é binário. */
export function pdfDiploma(dpi, credencialId, opts = {}) {
  return bruto('GET', `${DPI_URL}/api/credential/credentials/${encodeURIComponent(credencialId)}`, undefined, {
    name: (opts.tag || '') + 'dpi_diploma_pdf', binario: true,
    headers: { Accept: 'application/pdf', templateid: dpi.diploma.templateId, validationurl: `${DPI_URL}/validar-diploma.html?id=` },
  });
}

// ---- Gestão escolar ----

/** Compartilhar (Módulo de Credenciais): oferta para uma emissão emitida, sem CPF. Devolve { qr_data, ... }. */
export const compartilharGe = (emissaoId, opts = {}) =>
  post(`${GE_URL}/dados/ge/emissoes/${emissaoId}/compartilhar`, {}, { name: (opts.tag || '') + 'ge_compartilhar' });

/** Resgate do APP, passo 1: lista o que o aluno pode resgatar (POST /dados/jornada/consulta). */
export const consultaGe = (cpf, nascimento, opts = {}) =>
  post(`${GE_URL}/dados/jornada/consulta`, { cpf, nascimento }, { name: (opts.tag || '') + 'ge_consulta' });

/** Resgate do APP, passo 2: cria a oferta (CPF + nascimento). Devolve { qr_data, ... }. */
export const ofertaGe = (emissaoId, cpf, nascimento, opts = {}) =>
  post(`${GE_URL}/dados/jornada/resgates/${emissaoId}/oferta`, { cpf, nascimento }, { name: (opts.tag || '') + 'ge_oferta' });

/** Resgate do APP, passo 4: confirma depois de receber (o APP ignora falha aqui). */
export const confirmarResgateGe = (emissaoId, cpf, nascimento, opts = {}) =>
  bruto('POST', `${GE_URL}/dados/jornada/resgates/${emissaoId}/confirmacao`, { cpf, nascimento }, { name: (opts.tag || '') + 'ge_confirmacao', ok: [200, 404, 401] });
