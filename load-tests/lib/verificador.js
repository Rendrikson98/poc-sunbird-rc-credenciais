// verificador.js — o lado do verificador (portais de serviço, totem do RU, estágio): monta o DCQL das páginas,
// cria o pedido OID4VP e consulta o resultado. Usa as mesmas rotas do verificador/app.js e de restaurante.js/estagio.js.
import { get, post, bruto } from './http.js';

const NOME_CERTIFICADO = 'CertificadoConclusao';

// --- DCQL idêntico ao das páginas ---
// Portal de Serviços (gestao-escolar/verificador/app.js, montarDcql). Campos pedidos: array de nomes.
export function dcqlEscolar(vct, campos) {
  return { credentials: [{ id: 'cred', format: 'vc+sd-jwt', meta: { vct_values: [vct] },
    claims: [{ path: ['iss'] }, { path: ['jti'] }, ...campos.map((c) => ({ path: [c] }))] }] };
}
export function dcqlCertificado(campos) {
  return { credentials: [{ id: 'cred', format: 'ldp_vc', meta: { type_values: [['VerifiableCredential', NOME_CERTIFICADO]] },
    claims: campos.map((c) => ({ path: ['credentialSubject', c] })) }] };
}
// Campos dos modelos do portal (MODELOS em verificador/app.js).
export const CAMPOS_GE = {
  biblioteca: ['nomeCompleto', 'escola', 'situacaoMatricula', 'validoAte'],
  transporte: ['nomeCompleto', 'escola', 'serie', 'turno', 'validoAte'],
  transferencia: ['nomeCompleto', 'cpf', 'dataNascimento', 'etapa', 'serie', 'historico'],
  certificado: ['nomeCompleto', 'escola', 'anoLetivoConcluido', 'numeroRegistro'],
};
// Totem do RU (credential-ui/restaurante.js)
export const dcqlRestaurante = (vct) => ({ credentials: [{ id: 'vinculo', format: 'vc+sd-jwt', meta: { vct_values: [vct] },
  claims: [{ path: ['iss'] }, { path: ['jti'] }, { path: ['situacaoMatricula'] }, { path: ['validoAte'] }] }] });
// Portal de estágio (credential-ui/estagio.js): pede o histórico completo (periodos)
export const dcqlEstagio = (vct) => ({ credentials: [{ id: 'academico', format: 'vc+sd-jwt', meta: { vct_values: [vct] },
  claims: [{ path: ['iss'] }, { path: ['jti'] }, { path: ['nomeCompleto'] }, { path: ['curso'] }, { path: ['situacaoMatricula'] }, { path: ['periodos'] }] }] });

/** Cria o pedido (POST /vp/request, não assinado). Devolve { transactionId, qr } (qr = openid4vp://...). */
export function criarPedido(oid4vcBase, dcql, tag = '') {
  const r = post(oid4vcBase + '/vp/request', { dcql_query: dcql, signed: false }, { name: tag + 'vp_pedido_criar', ok: [200, 201] });
  return { transactionId: r.transaction_id, qr: r.qr_data };
}

/** GET /vp/status/:tx -> { status: 'pending'|'verified'|'failed', checks, claims, holderDid, error }. */
export const statusPedido = (oid4vcBase, tx, tag = '') => get(oid4vcBase + '/vp/status/' + tx, { name: tag + 'vp_status' });

// Resultado de statusPedido: ok só se verified e todos os checks do servidor "OK".
export function verificacaoOk(st) {
  const checks = (st && st.checks) || {};
  const ruins = Object.keys(checks).filter((k) => checks[k] !== 'OK');
  return { ok: !!st && st.status === 'verified' && ruins.length === 0 && Object.keys(checks).length > 0, ruins, checks };
}

/** 'ISSUED' | 'REVOKED' | null (não foi possível consultar): a consulta de revogação que os verificadores fazem pelo jti. */
export function statusCredencial(credentialBase, id, tag = '') {
  const r = bruto('GET', `${credentialBase}/credentials/${encodeURIComponent(id)}/verify`, undefined, { name: tag + 'credencial_verify', ok: [200, 400, 404] });
  if (r.status !== 200 || !r.dados) return null;
  return r.dados.status || (r.dados.checks && r.dados.checks[0] && r.dados.checks[0].revoked === 'NOK' ? 'REVOKED' : 'ISSUED');
}

/**
 * Confiança publicada: { schemaId, version, trustedDid (author do schema), vct } a partir de oid4vci-configs e dos
 * metadados do emissor. raizUrl = GE_URL ou DPI_URL.
 */
export function descobrirConfianca(raizUrl, nomeSchema, formato) {
  const configs = get(`${raizUrl}/api/schema/credential-schema/oid4vci-configs`, { name: 'setup_configs' });
  const cfg = (configs || []).find((c) => c.name === nomeSchema && (c.formats || []).includes(formato));
  if (!cfg) throw new Error(`Schema ${nomeSchema} (${formato}) não publicado.`);
  const meta = get(`${raizUrl}/api/oid4vc/.well-known/openid-credential-issuer`, { name: 'setup_meta' });
  const conf = meta.credential_configurations_supported && meta.credential_configurations_supported[cfg.schemaId];
  return { schemaId: cfg.schemaId, version: cfg.version, trustedDid: cfg.author, vct: (conf && conf.vct) || null };
}
