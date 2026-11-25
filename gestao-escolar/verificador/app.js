/* Portal de Serviços (verificador, OID4VP). Pede dados da credencial escolar, mostra o QR,
 * aguarda a apresentação, confere emissor e revogação e exibe só o que o aluno aceitou enviar. */
'use strict';

const API = { schema: '/api/schema', identity: '/api/identity', credential: '/api/credential', oid4vc: '/api/oid4vc' };
const NOMES = { escolar: 'CredencialEscolar', certificado: 'CertificadoConclusao' };
const CAMPOS = {
  escolar: [['nomeCompleto', 'Nome completo'], ['cpf', 'CPF'], ['dataNascimento', 'Data de nascimento'], ['numeroMatricula', 'Número da matrícula'], ['escola', 'Escola'], ['municipio', 'Município'], ['estado', 'Estado'],
    ['etapa', 'Etapa'], ['serie', 'Série / ano'], ['turma', 'Turma'], ['turno', 'Turno'], ['anoLetivo', 'Ano letivo'], ['situacaoMatricula', 'Situação da matrícula'], ['validoAte', 'Válida até'], ['historico', 'Histórico escolar']],
  certificado: [['nomeCompleto', 'Nome completo'], ['cpf', 'CPF'], ['escola', 'Escola'], ['serie', 'Série / ano'], ['anoLetivoConcluido', 'Ano letivo concluído'], ['dataConclusao', 'Data de conclusão'], ['numeroRegistro', 'Número de registro']],
};
const ROTULO = Object.fromEntries([...CAMPOS.escolar, ...CAMPOS.certificado, ['iss', 'Emissor'], ['jti', 'Identificador da credencial']]);
const MODELOS = [
  { nome: 'Biblioteca (matrícula ativa)', tipo: 'escolar', campos: ['nomeCompleto', 'escola', 'situacaoMatricula', 'validoAte'] },
  { nome: 'Transporte escolar', tipo: 'escolar', campos: ['nomeCompleto', 'escola', 'serie', 'turno', 'validoAte'] },
  { nome: 'Transferência para outra escola', tipo: 'escolar', campos: ['nomeCompleto', 'cpf', 'dataNascimento', 'etapa', 'serie', 'historico'] },
  { nome: 'Comprovante de conclusão', tipo: 'certificado', campos: ['nomeCompleto', 'escola', 'anoLetivoConcluido', 'numeroRegistro'] },
];

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function http(url, { method = 'GET', body } = {}) {
  const res = await fetch(url, { method, headers: body !== undefined ? { 'Content-Type': 'application/json' } : {}, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let data = text;
  try { data = text ? JSON.parse(text) : null; } catch (_) { /* texto cru */ }
  if (!res.ok) {
    const err = new Error(data && (data.message || data.error) ? JSON.stringify(data.message || data.error) : `HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

// --- montagem do pedido ---
function pintarChips(selecionados) {
  const tipo = $('tipo').value;
  const sd = tipo === 'escolar';
  $('chips').innerHTML = CAMPOS[tipo].map(([k, t]) => `<label class="${selecionados.includes(k) ? 'on' : ''}"><input type="checkbox" value="${k}" ${selecionados.includes(k) ? 'checked' : ''} ${sd ? '' : 'disabled'} />${esc(t)}</label>`).join('');
  $('aviso-cert').textContent = sd ? '' : 'O certificado tem o formato de documento assinado inteiro: não permite revelação seletiva. O serviço recebe tudo e o aluno é avisado.';
  $('chips').querySelectorAll('input').forEach((i) => i.addEventListener('change', () => i.parentElement.classList.toggle('on', i.checked)));
}
const selecionados = () => [...$('chips').querySelectorAll('input:checked')].map((i) => i.value);
$('predefinidos').innerHTML = MODELOS.map((m, i) => `<button type="button" data-m="${i}">${esc(m.nome)}</button>`).join('');
$('predefinidos').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-m]'); if (!b) return;
  const m = MODELOS[Number(b.dataset.m)];
  $('tipo').value = m.tipo; pintarChips(m.campos);
});
$('tipo').addEventListener('change', () => pintarChips(MODELOS.find((m) => m.tipo === $('tipo').value).campos));
pintarChips(MODELOS[0].campos);

// --- confiança: emissor e tipo (vct) publicados ---
const confianca = {};
async function carregarConfianca(tipo) {
  if (confianca[tipo]) return confianca[tipo];
  const configs = await http(API.schema + '/credential-schema/oid4vci-configs');
  const cfg = (configs || []).find((c) => c.name === NOMES[tipo]);
  if (!cfg) throw new Error('A credencial ainda não foi publicada. Emita ao menos uma no Sistema de Gestão Escolar.');
  let vct = null;
  if (tipo === 'escolar') {
    const meta = await http(API.oid4vc + '/.well-known/openid-credential-issuer');
    vct = meta.credential_configurations_supported?.[cfg.schemaId]?.vct;
    if (!vct) throw new Error('Tipo da credencial não encontrado nos metadados do emissor.');
  }
  return (confianca[tipo] = { trustedDid: cfg.author, vct });
}

function montarDcql(tipo, campos, vct) {
  if (tipo === 'escolar') {
    return { credentials: [{ id: 'cred', format: 'vc+sd-jwt', meta: { vct_values: [vct] }, claims: [{ path: ['iss'] }, { path: ['jti'] }, ...campos.map((c) => ({ path: [c] }))] }] };
  }
  return { credentials: [{ id: 'cred', format: 'ldp_vc', meta: { type_values: [['VerifiableCredential', NOMES.certificado]] }, claims: campos.map((c) => ({ path: ['credentialSubject', c] })) }] };
}

// --- fluxo ---
let tx = null; let tipoAtual = null; let poll = null; let fim = 0; let qrAtual = '';
const pararPoll = () => { clearInterval(poll); poll = null; };

$('btn-pedir').addEventListener('click', async () => {
  const tipo = $('tipo').value;
  const campos = tipo === 'escolar' ? selecionados() : CAMPOS.certificado.map(([k]) => k);
  $('erro-pedido').textContent = '';
  if (tipo === 'escolar' && !campos.length) { $('erro-pedido').textContent = 'Escolha ao menos um dado.'; return; }
  $('btn-pedir').disabled = true;
  try {
    const conf = await carregarConfianca(tipo);
    const resp = await http(API.oid4vc + '/vp/request', { method: 'POST', body: { dcql_query: montarDcql(tipo, campos, conf.vct), signed: false } });
    tx = resp.transaction_id; tipoAtual = tipo; qrAtual = resp.qr_data;
    desenharQr($('qr'), qrAtual, 5);
    $('codigo').textContent = qrAtual;
    $('abrir').href = '/jornada/?request=' + encodeURIComponent(qrAtual);
    $('cartao-pedido').classList.add('oculto'); $('cartao-resultado').classList.add('oculto'); $('cartao-fluxo').classList.remove('oculto');
    fim = Date.now() + 4 * 60 * 1000;
    pararPoll(); poll = setInterval(consultar, 1500);
  } catch (err) {
    $('erro-pedido').textContent = 'Falha ao criar o pedido: ' + err.message;
  } finally { $('btn-pedir').disabled = false; }
});
function voltar() { pararPoll(); tx = null; $('cartao-fluxo').classList.add('oculto'); $('cartao-resultado').classList.add('oculto'); $('cartao-pedido').classList.remove('oculto'); }
$('cancelar').addEventListener('click', voltar);
$('outro').addEventListener('click', voltar);
$('copiar').addEventListener('click', async () => { try { await navigator.clipboard.writeText(qrAtual); $('copiar').textContent = 'Copiado ✓'; setTimeout(() => { $('copiar').textContent = 'Copiar código'; }, 2000); } catch (_) { /* sem permissão */ } });

async function consultar() {
  if (!tx) return;
  if (Date.now() > fim) { pararPoll(); $('estado').textContent = '⏱ Tempo esgotado. Gere um novo pedido.'; return; }
  let st;
  try { st = await http(API.oid4vc + '/vp/status/' + tx); } catch (err) { pararPoll(); $('estado').textContent = '⚠ Pedido expirado. Gere um novo.'; return; }
  if (st.status === 'pending') { $('estado').textContent = `Aguardando o aluno… (${Math.max(0, Math.round((fim - Date.now()) / 1000))}s)`; return; }
  pararPoll();
  if (st.status === 'failed') return mostrar(st, { ok: false, titulo: 'Verificação falhou', sub: motivo(st.error), checks: [] });
  $('estado').textContent = 'Conferindo emissor e situação…';
  mostrar(st, await avaliar(st));
}

function motivo(e) {
  const s = String(e || '');
  if (/no credential matched|DCQL|claim .* missing/i.test(s)) return 'A credencial apresentada não tem os dados pedidos. O aluno pode ter escolhido não enviar algum deles.';
  if (/nonce|audience|replay/i.test(s)) return 'Apresentação feita para outro pedido.';
  if (/signature|invalid|binding|KB-JWT/i.test(s)) return 'A credencial não passou na verificação de autenticidade.';
  return s || 'A apresentação não passou nas verificações.';
}

async function statusPorId(id) {
  if (!id) return null;
  try {
    const v = await http(API.credential + '/credentials/' + encodeURIComponent(id) + '/verify');
    return v.status || (v.checks && v.checks[0] && v.checks[0].revoked === 'NOK' ? 'REVOKED' : 'ISSUED');
  } catch (_) { return null; }
}

async function avaliar(st) {
  const conf = confianca[tipoAtual];
  const claims = (st.claims && st.claims.cred) || {};
  const checks = Object.entries(st.checks || {}).map(([k, v]) => ({ ok: v === 'OK', t: ({ holderSignature: 'Assinatura do titular', nonce: 'Pedido único', audience: 'Destinatário', credentialSignatures: 'Assinatura do emissor', holderBinding: 'Vínculo com o titular', dcql: 'Requisitos do pedido', revocation: 'Revogação (lista pública)' })[k] || k }));
  let emissorOk = null; let status = null;
  if (tipoAtual === 'escolar') {
    emissorOk = claims.iss ? claims.iss === conf.trustedDid : null;
    status = await statusPorId(claims.jti);
  } else {
    try {
      const achadas = await http(API.credential + '/credentials/search', { method: 'POST', body: { subject: { id: st.holderDid } } });
      const lista = Array.isArray(achadas) ? achadas : [];
      const alvo = lista.find((c) => (Array.isArray(c.type) ? c.type : [c.type]).includes(NOMES.certificado));
      if (alvo) { const issuer = (alvo.issuer && alvo.issuer.id) || alvo.issuer; emissorOk = issuer ? issuer === conf.trustedDid : null; status = await statusPorId(alvo.id); }
    } catch (_) { /* sem consulta */ }
  }
  checks.push({ ok: emissorOk, t: 'Emitida pelo Sistema de Gestão Escolar' });
  checks.push({ ok: status === null ? null : status !== 'REVOKED', t: 'Não revogada (consulta ao emissor)' });
  if (emissorOk === false) return { ok: false, titulo: 'Emissor não reconhecido', sub: 'Esta credencial não foi emitida pelo Sistema de Gestão Escolar.', checks };
  if (status === 'REVOKED') return { ok: false, titulo: 'Credencial revogada', sub: 'A apresentação é autêntica, mas o emissor revogou a credencial.', checks };
  if (status === null) return { ok: false, titulo: 'Não foi possível conferir a situação', sub: 'O emissor não respondeu. Tente novamente.', checks };
  if (claims.validoAte && String(claims.validoAte) < new Date().toISOString().slice(0, 10)) return { ok: false, titulo: 'Credencial vencida', sub: 'Venceu em ' + fmt('validoAte', claims.validoAte) + '.', checks };
  return { ok: true, titulo: 'Credencial válida', sub: 'Assinatura, titularidade e emissor confirmados. Os dados abaixo são os que o aluno aceitou compartilhar.', checks };
}

function fmt(k, v) {
  if (v === undefined || v === null) return '—';
  if (/^(dataNascimento|validoAte|dataConclusao)$/.test(k) && /^\d{4}-\d{2}-\d{2}/.test(v)) return v.slice(8, 10) + '/' + v.slice(5, 7) + '/' + v.slice(0, 4);
  return typeof v === 'object' ? JSON.stringify(v) : String(v);
}
function mostrar(st, r) {
  $('cartao-fluxo').classList.add('oculto');
  $('cartao-resultado').classList.remove('oculto');
  $('veredito').className = 'veredito ' + (r.ok ? 'ok' : 'no');
  $('v-ic').textContent = r.ok ? '✓' : '✕';
  $('v-titulo').textContent = r.titulo; $('v-sub').textContent = r.sub;
  const claims = (st.claims && st.claims.cred) || {};
  const linhas = [];
  for (const [k, v] of Object.entries(claims)) {
    const nome = k.includes('.') ? k.split('.').pop() : k;
    if (tipoAtual === 'escolar' && nome === 'historico' && Array.isArray(v)) {
      linhas.push(`<tr><th>${esc(ROTULO[nome])}</th><td>${v.map((a) => `<strong>${esc(a.anoLetivo)}</strong> · ${esc(a.serie)}: ${(a.disciplinas || []).map((d) => esc(d.disciplina) + ' ' + esc(d.nota)).join(', ') || 'sem notas'}`).join('<br>')}</td></tr>`);
    } else linhas.push(`<tr><th>${esc(ROTULO[nome] || nome)}</th><td>${esc(fmt(nome, v))}</td></tr>`);
  }
  $('dados').innerHTML = linhas.join('') || '<tr><td class="muda">Nenhum dado recebido.</td></tr>';
  $('checks').innerHTML = (r.checks || []).map((c) => { const m = c.ok === true ? ['ok', '✓'] : c.ok === false ? ['no', '✕'] : ['na', '–']; return `<li><span class="mk ${m[0]}">${m[1]}</span>${esc(c.t)}</li>`; }).join('');
  $('bruto').textContent = JSON.stringify(st, null, 2);
}
