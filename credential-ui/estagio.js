/* estagio.js — Portal de Carreiras da TechNova Soluções (empresa fictícia).
 *
 * Papel: VERIFICADOR, dentro de um sistema comum de inscrição em vaga.
 * O candidato pode:
 *   a) preencher tudo à mão e anexar o histórico em PDF (o upload é simulado), ou
 *   b) usar a carteira digital: o portal pede via OID4VP a Credencial Acadêmica
 *      e preenche nome, curso, situação da matrícula e histórico com os dados
 *      conferidos.
 *
 * O portal NÃO decide se o candidato está apto. Ele só garante que os dados
 * acadêmicos vindos da carteira são autênticos; a análise fica com o RH.
 *
 * Dados aceitos da carteira somente se:
 *   1. a apresentação é autêntica (assinatura do emissor, posse da chave pelo
 *      titular, nonce do pedido) — conferida pelo oid4vc-service;
 *   2. o emissor é o DID confiável da Universidade DPI;
 *   3. a credencial não foi revogada (consulta só o status, pelo id).
 * Se não for possível confirmar a revogação, os dados não são aceitos
 * (falha fechada) e o candidato pode tentar de novo ou preencher à mão.
 */
'use strict';

const API = { schema: '/api/schema', identity: '/api/identity', credential: '/api/credential', oid4vc: '/api/oid4vc' };
const SCHEMA_NAME = 'CredencialAcademicaDPI';
const UNIVERSIDADE = 'Universidade DPI';
const RENEW_AFTER_S = 270; // o pedido vale 300s no oid4vc-service; renova antes
const POLL_MS = 1500;
const STORE_KEY = 'technova-inscricoes-estagio';
const CQ_ID = 'academico';

const SITUACAO = { ATIVA: 'Ativa', TRANCADA: 'Trancada', CONCLUIDA: 'Concluída', CANCELADA: 'Cancelada' };

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function http(url, { method = 'GET', body } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(url, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let data = text;
  try { data = text ? JSON.parse(text) : null; } catch (_) { /* texto cru */ }
  if (!res.ok) {
    const err = new Error(data && (data.message || data.error) ? String(data.message || data.error) : `HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

function fmtNota(n) { return I18N.num(n, 1); }
function fmtDataHora(iso) {
  const d = new Date(iso);
  return isNaN(d) ? '—' : I18N.dateTime(d, { dateStyle: 'short', timeStyle: 'short' });
}

// ---------------------------------------------------------------------------
// Confiança: qual credencial pedir e de qual emissor aceitar
// ---------------------------------------------------------------------------
let confianca = null; // { trustedDid, vct, nome }

async function carregarConfianca() {
  const configs = await http(API.schema + '/credential-schema/oid4vci-configs');
  const cfg = (configs || []).find((c) => c.name === SCHEMA_NAME && (c.formats || []).includes('vc+sd-jwt'));
  if (!cfg) throw new Error('A Universidade DPI ainda não configurou a Credencial Acadêmica.');
  const meta = await http(API.oid4vc + '/.well-known/openid-credential-issuer');
  const vct = meta.credential_configurations_supported?.[cfg.schemaId]?.vct;
  if (!vct) throw new Error('Tipo da Credencial Acadêmica não encontrado nos metadados do emissor.');
  let nome = UNIVERSIDADE;
  try {
    const doc = await http(API.identity + '/did/resolve/' + encodeURIComponent(cfg.author));
    nome = (doc.alsoKnownAs && doc.alsoKnownAs[0]) || nome;
  } catch (_) { /* mantém o nome padrão */ }
  return { trustedDid: cfg.author, vct, nome };
}

function montarDcql(vct) {
  return {
    credentials: [{
      id: CQ_ID,
      format: 'vc+sd-jwt',
      meta: { vct_values: [vct] },
      claims: [
        { path: ['iss'] },
        { path: ['jti'] },
        { path: ['nomeCompleto'] },
        { path: ['curso'] },
        { path: ['situacaoMatricula'] },
        { path: ['periodos'] },
      ],
    }],
  };
}

// ---------------------------------------------------------------------------
// Aceitação dos dados (função pura). Não avalia o candidato, só a origem.
// statusCredencial: 'ISSUED' | 'REVOKED' | null (não foi possível consultar)
// ---------------------------------------------------------------------------
function aceitarDados(claims, { trustedDid, statusCredencial }) {
  if (!claims) return { aceito: false, motivo: 'A credencial não trouxe os dados pedidos.' };
  if (claims.iss !== trustedDid) return { aceito: false, motivo: 'A credencial não foi emitida por uma instituição reconhecida pelo portal.' };
  if (statusCredencial === null || statusCredencial === undefined) {
    return { aceito: false, motivo: 'Não foi possível confirmar com a universidade se a credencial continua válida. Tente de novo ou preencha manualmente.' };
  }
  if (statusCredencial === 'REVOKED') return { aceito: false, motivo: 'A credencial foi revogada pela universidade.' };
  const faltando = ['nomeCompleto', 'curso', 'situacaoMatricula', 'periodos'].filter((k) => claims[k] === undefined);
  if (faltando.length) return { aceito: false, motivo: 'A credencial não trouxe: ' + faltando.join(', ') + '.' };
  return { aceito: true, motivo: 'Dados conferidos.' };
}

async function consultarStatus(jti) {
  if (!jti) return null;
  try {
    const v = await http(API.credential + '/credentials/' + encodeURIComponent(jti) + '/verify');
    if (v.status) return v.status;
    return v.checks && v.checks[0] && v.checks[0].revoked === 'NOK' ? 'REVOKED' : 'ISSUED';
  } catch (_) {
    return null; // falha fechada
  }
}

function motivoFalha(error) {
  const e = String(error || '');
  if (/no credential matched|DCQL|claim .* missing/i.test(e)) return 'A credencial apresentada não é a Credencial Acadêmica ou não tem os dados pedidos.';
  if (/nonce|audience|replay/i.test(e)) return 'A apresentação foi feita para outro pedido. Escaneie o QR novamente.';
  if (/signature|invalid|binding|KB-JWT/i.test(e)) return 'A credencial não passou na verificação de autenticidade.';
  return 'A credencial não passou na verificação.';
}

// Contagem informativa do histórico (sem julgamento).
function resumoHistorico(periodos) {
  const r = { periodos: 0, disciplinas: 0, APROVADO: 0, REPROVADO: 0, CURSANDO: 0 };
  if (!Array.isArray(periodos)) return r;
  r.periodos = periodos.length;
  for (const p of periodos) {
    for (const d of p.disciplinas || []) {
      r.disciplinas++;
      if (r[d.situacao] !== undefined) r[d.situacao]++;
    }
  }
  return r;
}

function historicoHtml(periodos) {
  const r = resumoHistorico(periodos);
  const sum = `<div class="hist-sum">
    <div><b>${r.periodos}</b>períodos</div>
    <div><b>${r.disciplinas}</b>disciplinas</div>
    <div><b>${r.APROVADO}</b>aprovações</div>
    <div><b>${r.REPROVADO}</b>reprovações</div>
    <div><b>${r.CURSANDO}</b>em curso</div>
  </div>`;
  const per = (periodos || []).map((p) => `
    <div class="per">
      <div class="per-t">Período ${esc(p.periodo)}</div>
      <table>
        <thead><tr><th>Código</th><th>Disciplina</th><th>CH</th><th class="n">Nota</th><th>Situação</th></tr></thead>
        <tbody>${(p.disciplinas || []).map((d) => `
          <tr><td>${esc(d.codigo)}</td><td>${esc(d.nome)}</td><td>${esc(d.cargaHoraria)}h</td>
              <td class="n">${fmtNota(d.nota)}</td>
              <td><span class="pill ${esc(d.situacao)}">${esc((d.situacao || '').toLowerCase())}</span></td></tr>`).join('')}
        </tbody>
      </table>
    </div>`).join('');
  return sum + per;
}

// ---------------------------------------------------------------------------
// Formulário
// ---------------------------------------------------------------------------
let dadosVc = null; // { claims, emissorNome, emissorDid, jti, status, verificadoEm }

const CAMPOS_VC = [
  ['fld-nome', 'nome'],
  ['fld-instituicao', 'instituicao'],
  ['fld-curso', 'curso'],
  ['fld-situacao', 'situacao'],
];

function aplicarCredencial(claims, statusCredencial) {
  dadosVc = {
    claims,
    emissorNome: confianca.nome,
    emissorDid: claims.iss,
    jti: claims.jti,
    status: statusCredencial,
    verificadoEm: new Date().toISOString(),
  };
  $('nome').value = claims.nomeCompleto;
  // Valores de campo não passam pelo tradutor de tela: em inglês, mostra o nome
  // da universidade e do curso já traduzidos (em português, t() devolve o mesmo texto).
  $('instituicao').value = t(confianca.nome);
  $('curso').value = t(claims.curso);
  $('situacao').value = claims.situacaoMatricula;
  for (const [fld, inp] of CAMPOS_VC) {
    $(fld).classList.add('verified');
    if ($(inp).tagName === 'SELECT') $(inp).disabled = true; else $(inp).readOnly = true;
  }
  $('hist-manual').classList.add('hidden');
  $('hist-vc').innerHTML = historicoHtml(claims.periodos);
  $('hist-vc').classList.remove('hidden');
  $('vc-cta').classList.add('hidden');
  $('vc-ok').classList.remove('hidden');
  $('vc-ok-txt').textContent = `Emitida por ${confianca.nome}, conferida em ${fmtDataHora(dadosVc.verificadoEm)}. Complete e-mail e os demais campos.`;
  $('form-error').classList.add('hidden');
}

function desfazerCredencial({ limpar = true } = {}) {
  dadosVc = null;
  for (const [fld, inp] of CAMPOS_VC) {
    $(fld).classList.remove('verified');
    $(inp).readOnly = false;
    $(inp).disabled = false;
    if (limpar) $(inp).value = '';
  }
  $('hist-manual').classList.remove('hidden');
  $('hist-vc').classList.add('hidden');
  $('hist-vc').innerHTML = '';
  $('vc-cta').classList.remove('hidden');
  $('vc-ok').classList.add('hidden');
}

function lerFormulario() {
  const arquivo = $('arquivo').files && $('arquivo').files[0];
  return {
    nome: $('nome').value.trim(),
    email: $('email').value.trim(),
    telefone: $('telefone').value.trim(),
    instituicao: $('instituicao').value.trim(),
    curso: $('curso').value.trim(),
    situacao: $('situacao').value,
    motivacao: $('motivacao').value.trim(),
    arquivoNome: arquivo ? arquivo.name : '',
    lgpd: $('lgpd').checked,
  };
}

function validarFormulario(f, comCredencial) {
  const erros = [];
  if (!f.nome) erros.push('nome completo');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email)) erros.push('e-mail válido');
  if (!f.instituicao) erros.push('instituição');
  if (!f.curso) erros.push('curso');
  if (!f.situacao) erros.push('situação da matrícula');
  if (!comCredencial && !f.arquivoNome) erros.push('histórico escolar (anexo ou carteira digital)');
  if (!f.lgpd) erros.push('autorização de uso dos dados');
  return erros;
}

function gerarProtocolo() {
  const d = new Date();
  const rnd = Math.floor(Math.random() * 1e4).toString().padStart(4, '0');
  return `TN-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-${rnd}`;
}

function lerInscricoes() {
  try { return JSON.parse(localStorage.getItem(STORE_KEY) || '[]'); } catch (_) { return []; }
}
function salvarInscricoes(list) { localStorage.setItem(STORE_KEY, JSON.stringify(list)); }

function enviar(ev) {
  ev.preventDefault();
  const f = lerFormulario();
  const erros = validarFormulario(f, !!dadosVc);
  const box = $('form-error');
  if (erros.length) {
    box.textContent = 'Preencha: ' + erros.map((e) => t(e)).join(', ') + '.';
    box.classList.remove('hidden');
    return;
  }
  box.classList.add('hidden');
  const insc = {
    protocolo: gerarProtocolo(),
    recebidaEm: new Date().toISOString(),
    nome: f.nome, email: f.email, telefone: f.telefone,
    instituicao: f.instituicao, curso: f.curso, situacao: f.situacao,
    motivacao: f.motivacao,
    origem: dadosVc ? 'credencial' : 'manual',
  };
  if (dadosVc) {
    insc.historico = dadosVc.claims.periodos;
    insc.verificacao = {
      emissorNome: dadosVc.emissorNome, emissorDid: dadosVc.emissorDid,
      credencialId: dadosVc.jti, status: dadosVc.status, verificadoEm: dadosVc.verificadoEm,
    };
  } else {
    insc.arquivoHistorico = f.arquivoNome;
  }
  const list = lerInscricoes();
  list.unshift(insc);
  salvarInscricoes(list);

  $('form').classList.add('hidden');
  $('done').classList.remove('hidden');
  $('done-proto').textContent = insc.protocolo;
  $('done-txt').textContent = insc.origem === 'credencial'
    ? 'Seus dados acadêmicos foram recebidos já conferidos com a universidade. Guarde o protocolo.'
    : 'O histórico anexado será conferido pela equipe de recrutamento. Guarde o protocolo.';
  renderRh();
}

function novaInscricao() {
  $('form').reset();
  desfazerCredencial();
  $('arquivo-nome').textContent = '';
  $('upload').classList.remove('has');
  $('done').classList.add('hidden');
  $('form').classList.remove('hidden');
}

// ---------------------------------------------------------------------------
// Pedido à carteira (modal)
// ---------------------------------------------------------------------------
let txId = null;
let pollTimer = null;
let renewTimer = null;
let renewAt = 0;
let busy = false;

function desenharQr(text) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  const scale = 7, margin = 4;
  const canvas = $('qr');
  const dim = (n + margin * 2) * scale;
  canvas.width = dim; canvas.height = dim;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, dim, dim);
  ctx.fillStyle = '#0b3b38';
  for (let r = 0; r < n; r++)
    for (let c = 0; c < n; c++)
      if (qr.isDark(r, c)) ctx.fillRect((c + margin) * scale, (r + margin) * scale, scale, scale);
}

let codigoAtual = null;
let copyTimer = null;

function definirCodigo(code) {
  codigoAtual = code;
  const btn = $('copy-code');
  btn.disabled = !code;
  btn.classList.remove('done');
  btn.textContent = 'Copiar código';
}

async function copiarTexto(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (_) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (_) { ok = false; }
    document.body.removeChild(ta);
    return ok;
  }
}

async function copiarCodigo() {
  if (!codigoAtual) return;
  const btn = $('copy-code');
  const ok = await copiarTexto(codigoAtual);
  btn.classList.toggle('done', ok);
  btn.textContent = ok ? 'Código copiado ✓' : 'Não foi possível copiar';
  clearTimeout(copyTimer);
  copyTimer = setTimeout(() => { btn.classList.remove('done'); btn.textContent = 'Copiar código'; }, 2500);
}

function estado(texto, tipo = '') {
  const s = $('wait-state');
  s.className = 'state' + (tipo ? ' ' + tipo : '');
  s.textContent = texto;
}

function pararTudo() {
  clearInterval(pollTimer); pollTimer = null;
  clearInterval(renewTimer); renewTimer = null;
}

function abrirModal() {
  if (!confianca) return;
  $('modal').classList.remove('hidden');
  estado('Aguardando a carteira…');
  novoPedido();
  $('btn-cancel').focus();
}

function fecharModal() {
  pararTudo();
  txId = null;
  busy = false;
  definirCodigo(null);
  $('modal').classList.add('hidden');
  $('btn-vc').focus();
}

async function novoPedido() {
  pararTudo();
  busy = false;
  try {
    const resp = await http(API.oid4vc + '/vp/request', { method: 'POST', body: { dcql_query: montarDcql(confianca.vct), signed: false } });
    if ($('modal').classList.contains('hidden')) return; // fechado enquanto criava
    txId = resp.transaction_id;
    desenharQr(resp.qr_data);
    definirCodigo(resp.qr_data);
    renewAt = Date.now() + RENEW_AFTER_S * 1000;
    tickRenew();
    renewTimer = setInterval(tickRenew, 1000);
    pollTimer = setInterval(consultar, POLL_MS);
  } catch (err) {
    definirCodigo(null);
    estado('Serviço de verificação indisponível: ' + err.message, 'no');
  }
}

function tickRenew() {
  const s = Math.max(0, Math.round((renewAt - Date.now()) / 1000));
  $('renew').textContent = `Código válido por ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  if (s === 0 && !busy) novoPedido();
}

async function consultar() {
  if (!txId || busy) return;
  let st;
  try {
    st = await http(API.oid4vc + '/vp/status/' + txId);
  } catch (err) {
    if (err.status === 404) novoPedido();
    return;
  }
  if (st.status === 'pending') return;
  busy = true;
  pararTudo();

  if (st.status === 'failed') {
    estado(motivoFalha(st.error) + ' Um novo código foi gerado.', 'no');
    novoPedido();
    return;
  }
  estado('Credencial recebida. Confirmando com a universidade…');
  const claims = st.claims && st.claims[CQ_ID];
  const statusCredencial = await consultarStatus(claims && claims.jti);
  const r = aceitarDados(claims, { trustedDid: confianca.trustedDid, statusCredencial });
  if (!r.aceito) {
    estado(r.motivo + ' Um novo código foi gerado.', 'no');
    novoPedido();
    return;
  }
  aplicarCredencial(claims, statusCredencial);
  fecharModal();
  $('email').focus();
}

// ---------------------------------------------------------------------------
// Área do RH
// ---------------------------------------------------------------------------
let selecionada = null;

function renderRh() {
  const list = lerInscricoes();
  $('rh-count').textContent = list.length;
  $('rh-list').innerHTML = list.map((i) => `
    <tr data-p="${esc(i.protocolo)}" class="${i.protocolo === selecionada ? 'sel' : ''}" tabindex="0">
      <td class="mono">${esc(i.protocolo)}</td>
      <td>${esc(i.nome)}</td>
      <td>${esc(i.curso)}<div class="muted" style="font-size:12px">${esc(i.instituicao)}</div></td>
      <td>${esc(SITUACAO[i.situacao] || i.situacao)}</td>
      <td>${i.origem === 'credencial'
        ? '<span class="origem vc">Credencial verificável</span>'
        : '<span class="origem man">Manual + PDF</span>'}</td>
      <td>${esc(fmtDataHora(i.recebidaEm))}</td>
    </tr>`).join('') || '<tr><td colspan="6" class="muted">Nenhuma inscrição recebida.</td></tr>';
  renderDetalhe();
}

function renderDetalhe() {
  const box = $('rh-detail');
  const i = lerInscricoes().find((x) => x.protocolo === selecionada);
  if (!i) { box.classList.add('hidden'); box.innerHTML = ''; return; }
  const kv = [
    ['Protocolo', i.protocolo], ['Nome', i.nome], ['E-mail', i.email], ['Telefone', i.telefone || '—'],
    ['Instituição', i.instituicao], ['Curso', i.curso], ['Situação da matrícula', SITUACAO[i.situacao] || i.situacao],
    ['Recebida em', fmtDataHora(i.recebidaEm)],
  ];
  let origem;
  if (i.origem === 'credencial') {
    const v = i.verificacao || {};
    origem = `
      <div class="kv">
        <dt>Origem dos dados</dt><dd><span class="origem vc">Credencial verificável</span></dd>
        <dt>Emissor</dt><dd>${esc(v.emissorNome)} <div class="mono">${esc(v.emissorDid)}</div></dd>
        <dt>Conferida em</dt><dd>${esc(fmtDataHora(v.verificadoEm))} · ${v.status === 'ISSUED' ? 'não revogada' : esc(v.status)}</dd>
        <dt>Situação hoje</dt><dd><span id="rh-status">—</span> <button type="button" class="link" id="btn-recheck">Consultar a universidade</button></dd>
      </div>
      <h3>Histórico escolar (recebido da credencial)</h3>
      ${historicoHtml(i.historico)}`;
  } else {
    origem = `
      <div class="kv">
        <dt>Origem dos dados</dt><dd><span class="origem man">Preenchimento manual</span></dd>
        <dt>Histórico anexado</dt><dd>${esc(i.arquivoHistorico)}</dd>
      </div>
      <div class="note">Dados acadêmicos declarados pelo candidato. O histórico em PDF precisa ser conferido manualmente com a instituição.</div>`;
  }
  box.innerHTML = `
    <h3>Inscrição ${esc(i.protocolo)}</h3>
    <dl class="kv">${kv.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>
    ${i.motivacao ? `<div class="kv"><dt>Motivação</dt><dd style="font-weight:400">${esc(i.motivacao)}</dd></div>` : ''}
    ${origem}`;
  box.classList.remove('hidden');
  const btn = $('btn-recheck');
  if (btn) btn.addEventListener('click', () => reconsultar(i));
}

// O RH pode reconsultar depois: a universidade pode ter revogado a credencial.
async function reconsultar(i) {
  const out = $('rh-status');
  out.textContent = 'consultando…';
  const s = await consultarStatus(i.verificacao && i.verificacao.credencialId);
  out.textContent = s === 'ISSUED' ? 'válida (não revogada)' : s === 'REVOKED' ? 'REVOGADA pela universidade' : 'não foi possível consultar';
  out.style.color = s === 'ISSUED' ? 'var(--green)' : 'var(--red)';
}

function selecionarAba(qual) {
  const rh = qual === 'rh';
  $('tab-candidato').setAttribute('aria-selected', String(!rh));
  $('tab-rh').setAttribute('aria-selected', String(rh));
  $('area-candidato').classList.toggle('hidden', rh);
  $('area-rh').classList.toggle('hidden', !rh);
  if (rh) renderRh();
}

// ---------------------------------------------------------------------------
// Início
// ---------------------------------------------------------------------------
async function iniciar() {
  $('tab-candidato').addEventListener('click', () => selecionarAba('candidato'));
  $('tab-rh').addEventListener('click', () => selecionarAba('rh'));
  $('form').addEventListener('submit', enviar);
  $('btn-reset').addEventListener('click', () => { desfazerCredencial(); $('arquivo-nome').textContent = ''; $('upload').classList.remove('has'); $('form-error').classList.add('hidden'); });
  $('btn-again').addEventListener('click', novaInscricao);
  $('btn-vc').addEventListener('click', abrirModal);
  $('btn-vc-undo').addEventListener('click', () => desfazerCredencial());
  $('btn-cancel').addEventListener('click', fecharModal);
  $('copy-code').addEventListener('click', copiarCodigo);
  $('modal').addEventListener('keydown', (e) => { if (e.key === 'Escape') fecharModal(); });
  $('arquivo').addEventListener('change', () => {
    const f = $('arquivo').files && $('arquivo').files[0];
    $('arquivo-nome').textContent = f ? `Selecionado: ${f.name}` : '';
    $('upload').classList.toggle('has', !!f);
  });
  $('rh-list').addEventListener('click', (e) => {
    const tr = e.target.closest('tr[data-p]');
    if (!tr) return;
    selecionada = tr.dataset.p;
    renderRh();
  });
  $('rh-list').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const tr = e.target.closest('tr[data-p]');
    if (tr) { selecionada = tr.dataset.p; renderRh(); }
  });
  $('btn-clear').addEventListener('click', () => {
    if (!confirm(t('Apagar todas as inscrições desta simulação?'))) return;
    salvarInscricoes([]); selecionada = null; renderRh();
  });

  renderRh();
  try {
    confianca = await carregarConfianca();
    $('trust-name').textContent = confianca.nome;
    $('trust-did').textContent = '(' + confianca.trustedDid + ')';
  } catch (err) {
    $('btn-vc').disabled = true;
    $('btn-vc').textContent = 'Indisponível';
    $('trust-name').textContent = 'indisponível — ' + err.message;
  }
}

iniciar();
