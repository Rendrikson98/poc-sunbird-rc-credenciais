/* Sistema de Gestão da Unidade de Ensino: sistema de matrícula da unidade de ensino (POC).
 * Unidade em uso: Escola Municipal Monteiro Lobato (código AL-MCZ-03 do catálogo).
 *
 * Papel: VERIFICADOR, dentro de um formulário comum de matrícula (como a página de Estágio da
 * POC da universidade). A matrícula pode ser feita:
 *   a) à mão, digitando os dados do aluno;
 *   b) por transferência: o aluno apresenta a Credencial Escolar pelo APP do Sistema Nacional
 *      de Educação (OID4VP, SD-JWT com escolha de campos). A escola aproveita os dados do aluno
 *      e o histórico; a matrícula de origem é encerrada (transferida);
 *   c) com o Certificado de Conclusão (ldp_vc): a escola aproveita só os dados do aluno, sem
 *      histórico.
 * Dados da carteira só são aceitos se: a apresentação é autêntica (conferida pelo oid4vc-service),
 * o emissor é o Sistema de Gestão Escolar (autor do schema) e a credencial não foi revogada.
 * Sem conseguir confirmar, não aceita (falha fechada).
 */
'use strict';

const API = { schema: '/api/schema', credential: '/api/credential', oid4vc: '/api/oid4vc' };
const EMISSOR = 'Sistema de Gestão Escolar';
const SISTEMA = 'Sistema de Gestão da Unidade de Ensino';
const RENOVAR_APOS_S = 270; // o pedido vale 300 s no oid4vc-service
const POLL_MS = 1500;

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
async function http(url, { method = 'GET', body } = {}) {
  const res = await fetch(url, { method, headers: body !== undefined ? { 'Content-Type': 'application/json' } : {}, body: body !== undefined ? JSON.stringify(body) : undefined });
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
const fmtData = (iso) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || '')); return m ? `${m[3]}/${m[2]}/${m[1]}` : '—'; };
const fmtDataHora = (iso) => { const d = new Date(iso); return isNaN(d) ? '—' : d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }); };
const fmtCpf = (c) => String(c || '').replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4');
const fmtNota = (n) => (typeof n === 'number' ? n.toFixed(1).replace('.', ',') : esc(n));
const hojeISO = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

// ---------------------------------------------------------------------------
// O que a escola pede em cada caso (o APP mostra exatamente isto ao aluno)
// ---------------------------------------------------------------------------
const ROTULO = {
  nomeCompleto: 'Nome completo', cpf: 'CPF', dataNascimento: 'Data de nascimento', numeroMatricula: 'Número da matrícula',
  escola: 'Escola', municipio: 'Município', estado: 'Estado', etapa: 'Etapa', serie: 'Série / ano', turma: 'Turma', turno: 'Turno',
  anoLetivo: 'Ano letivo', situacaoMatricula: 'Situação da matrícula', validoAte: 'Validade', historico: 'Histórico escolar',
  historicoConsolidadoEm: 'Data de consolidação do histórico', anoLetivoConcluido: 'Ano letivo concluído', dataConclusao: 'Data de conclusão',
  numeroRegistro: 'Número de registro', instituicao: 'Instituição emissora',
};
const PEDIDOS = {
  transferencia: {
    id: 'transferencia', nome: 'NOME_ESCOLAR', titulo: 'Transferência: apresentar a Credencial Escolar',
    pede: ['nomeCompleto', 'cpf', 'dataNascimento', 'numeroMatricula', 'escola', 'etapa', 'serie', 'anoLetivo', 'situacaoMatricula', 'validoAte', 'historico'],
    naoPede: ['municipio', 'estado', 'turma', 'turno', 'historicoConsolidadoEm'],
    uso: {
      'Para matricular': 'nome, CPF e data de nascimento',
      'Para a transferência': 'escola, número e situação da matrícula de origem, etapa, série, ano letivo e validade',
      'Para o histórico': 'o histórico escolar, que fica guardado na nova matrícula',
    },
  },
  certificado: {
    id: 'conclusao', nome: 'NOME_CERTIFICADO', titulo: 'Matrícula com Certificado de Conclusão',
    pede: ['nomeCompleto', 'cpf', 'dataNascimento', 'escola', 'etapa', 'serie', 'anoLetivoConcluido', 'dataConclusao', 'numeroRegistro'],
    naoPede: ['historico'],
    uso: {
      'Para matricular': 'nome, CPF e data de nascimento',
      'Para conferir a conclusão': 'escola, etapa, série, ano letivo concluído, data de conclusão e número de registro',
      'Não usa': 'o histórico escolar: a matrícula entra sem histórico',
    },
  },
};
const NOMES_SCHEMA = { NOME_ESCOLAR: 'CredencialEscolar', NOME_CERTIFICADO: 'CertificadoConclusao' };

function montarDcql(tipo, vct) {
  const p = PEDIDOS[tipo];
  if (tipo === 'transferencia') {
    return { credentials: [{ id: p.id, format: 'vc+sd-jwt', meta: { vct_values: [vct] },
      claims: [{ path: ['iss'] }, { path: ['jti'] }, ...p.pede.map((c) => ({ path: [c] }))] }] };
  }
  return { credentials: [{ id: p.id, format: 'ldp_vc', meta: { type_values: [['VerifiableCredential', NOMES_SCHEMA.NOME_CERTIFICADO]] },
    claims: p.pede.map((c) => ({ path: ['credentialSubject', c] })) }] };
}

// ---------------------------------------------------------------------------
// Confiança: o emissor aceito é o autor dos schemas do Sistema de Gestão Escolar
// ---------------------------------------------------------------------------
const confianca = {};
async function carregarConfianca(tipo) {
  if (confianca[tipo]) return confianca[tipo];
  const nome = NOMES_SCHEMA[PEDIDOS[tipo].nome];
  const configs = await http(API.schema + '/credential-schema/oid4vci-configs');
  const cfg = (configs || []).find((c) => c.name === nome);
  if (!cfg) throw new Error('O Sistema de Gestão Escolar ainda não publicou esta credencial. Emita ao menos uma no Módulo de Credenciais.');
  let vct = null;
  if (tipo === 'transferencia') {
    const meta = await http(API.oid4vc + '/.well-known/openid-credential-issuer');
    vct = meta.credential_configurations_supported?.[cfg.schemaId]?.vct;
    if (!vct) throw new Error('Tipo da Credencial Escolar não encontrado nos metadados do emissor.');
  }
  return (confianca[tipo] = { trustedDid: cfg.author, vct });
}

async function statusPorId(id) {
  if (!id) return null;
  try {
    const v = await http(API.credential + '/credentials/' + encodeURIComponent(id) + '/verify');
    return v.status || (v.checks && v.checks[0] && v.checks[0].revoked === 'NOK' ? 'REVOKED' : 'ISSUED');
  } catch (_) { return null; } // falha fechada
}

// Certificado (ldp_vc): o oid4vc-service confere a assinatura; aqui conferimos emissor e
// revogação da cópia do aluno, achada pelo identificador de titular apresentado.
async function conferirCertificado(holderDid) {
  try {
    const achadas = await http(API.credential + '/credentials/search', { method: 'POST', body: { subject: { id: holderDid } } });
    const alvo = (Array.isArray(achadas) ? achadas : []).find((c) => (Array.isArray(c.type) ? c.type : [c.type]).includes(NOMES_SCHEMA.NOME_CERTIFICADO));
    if (!alvo) return { id: null, issuer: null, status: null };
    return { id: alvo.id, issuer: (alvo.issuer && alvo.issuer.id) || alvo.issuer, status: await statusPorId(alvo.id) };
  } catch (_) { return { id: null, issuer: null, status: null }; }
}

// Regras de aceitação (sem avaliar o aluno, só a origem e a validade do documento).
function aceitar(tipo, claims, { trustedDid, emissor, status }) {
  if (!claims) return 'A credencial não trouxe os dados pedidos.';
  if (emissor !== trustedDid) return `A credencial não foi emitida pelo ${EMISSOR}.`;
  if (status === null || status === undefined) return 'Não foi possível confirmar com o emissor se a credencial continua válida. Tente de novo ou preencha à mão.';
  if (status === 'REVOKED') return 'A credencial foi revogada pelo emissor.';
  if (tipo === 'transferencia') {
    if (claims.situacaoMatricula !== 'ATIVA') return `A matrícula de origem não está ativa (${String(claims.situacaoMatricula || '').toLowerCase()}).`;
    if (typeof claims.validoAte === 'string' && claims.validoAte < hojeISO()) return `A Credencial Escolar venceu em ${fmtData(claims.validoAte)}. Peça ao aluno a credencial do ano letivo atual.`;
    if (claims.escola === escola.nome) return 'O aluno já é desta escola: não é uma transferência.';
  }
  return null;
}

function motivoFalha(error) {
  const e = String(error || '');
  if (/no credential matched/i.test(e)) return 'A credencial apresentada não é a pedida.';
  if (/claim .* missing|DCQL/i.test(e)) return 'O aluno não compartilhou todos os dados pedidos.';
  if (/nonce|audience|replay/i.test(e)) return 'A apresentação foi feita para outro pedido.';
  if (/signature|invalid|binding|KB-JWT/i.test(e)) return 'A credencial não passou na verificação de autenticidade.';
  return 'A credencial não passou na verificação.';
}

// ---------------------------------------------------------------------------
// Escola, turmas e série sugerida
// ---------------------------------------------------------------------------
let escola = null;
const ETAPA_COD = { 'Ensino Fundamental': 'EF', 'Ensino Médio': 'EM' };
const numSerie = (s) => { const m = /(\d+)/.exec(String(s || '')); return m ? Number(m[1]) : null; };

function pintarTurmas(sugestao) {
  const grupos = { EF: 'Ensino Fundamental', EM: 'Ensino Médio' };
  $('turma').innerHTML = '<option value="">Escolha a turma…</option>' + Object.entries(grupos).map(([cod, nome]) => {
    const ts = escola.turmas.filter((t) => t.etapa === cod);
    return ts.length ? `<optgroup label="${esc(nome)}">${ts.map((t) => `<option value="${esc(t.cod)}">${esc(t.nome)}</option>`).join('')}</optgroup>` : '';
  }).join('');
  if (sugestao) $('turma').value = sugestao;
}
// Primeira turma de uma etapa e série (para a sugestão).
const turmaDe = (etapa, serie) => (escola.turmas.find((t) => t.etapa === etapa && t.serie === serie) || {}).cod || '';
// Série seguinte à concluída: EF 9 -> EM 1; EM 3 -> nenhuma.
function serieSeguinte(etapaNome, serieNome) {
  const etapa = ETAPA_COD[etapaNome]; const n = numSerie(serieNome);
  if (!etapa || !n) return null;
  if (etapa === 'EF') return n < 9 ? { etapa: 'EF', serie: n + 1 } : { etapa: 'EM', serie: 1 };
  return n < 3 ? { etapa: 'EM', serie: n + 1 } : null;
}

// ---------------------------------------------------------------------------
// Formulário
// ---------------------------------------------------------------------------
let vc = null; // { tipo, claims, credencial, conferidaEm }

function historicoHtml(h) {
  if (!Array.isArray(h) || !h.length) return '<div class="muda">A credencial não trouxe notas (histórico vazio até a emissão).</div>';
  return h.slice().sort((a, b) => b.anoLetivo - a.anoLetivo).map((a) => `
    <div class="ano">${esc(a.anoLetivo)} <span class="muda" style="font-weight:400">· ${esc(a.serie)} · ${esc(a.escola)}</span></div>
    <table><thead><tr><th>Disciplina</th><th class="n">Nota</th></tr></thead><tbody>
      ${(a.disciplinas || []).map((d) => `<tr><td>${esc(d.disciplina)}</td><td class="n">${fmtNota(d.nota)}</td></tr>`).join('') || '<tr><td colspan="2" class="muda">Sem notas neste ano.</td></tr>'}
    </tbody></table>`).join('');
}

function aplicarCredencial(tipo, claims, credencial) {
  vc = { tipo, claims, credencial, conferidaEm: new Date().toISOString() };
  $('nome').value = claims.nomeCompleto || '';
  $('cpf').value = fmtCpf(claims.cpf);
  $('nasc').value = claims.dataNascimento || '';
  for (const [c, i] of [['c-nome', 'nome'], ['c-cpf', 'cpf'], ['c-nasc', 'nasc']]) { $(c).classList.add('ok'); $(i).readOnly = true; }
  let sugestao = '';
  if (tipo === 'transferencia') {
    sugestao = turmaDe(ETAPA_COD[claims.etapa], numSerie(claims.serie));
    $('bloco-origem').innerHTML = `
      <div class="info"><strong>Transferência</strong>
        <dl style="margin-top:6px">
          <dt>Escola de origem</dt><dd>${esc(claims.escola)}</dd>
          <dt>Matrícula de origem</dt><dd class="mono" style="font-size:14px">${esc(claims.numeroMatricula)}</dd>
          <dt>Etapa e série</dt><dd>${esc(claims.etapa)} · ${esc(claims.serie)} (${esc(claims.anoLetivo)})</dd>
        </dl>
        <div class="muda" style="font-size:13px;margin-top:8px">Ao matricular, a matrícula de origem passa a <b>transferida</b> e a Credencial Escolar dela é revogada. A turma sugerida é da mesma série.</div>
      </div>
      <h3>Histórico escolar recebido (fica guardado na nova matrícula)</h3>${historicoHtml(claims.historico)}`;
  } else {
    const prox = serieSeguinte(claims.etapa, claims.serie);
    sugestao = prox ? turmaDe(prox.etapa, prox.serie) : '';
    $('bloco-origem').innerHTML = `
      <div class="info"><strong>Certificado de Conclusão</strong>
        <dl style="margin-top:6px">
          <dt>Concluiu</dt><dd>${esc(claims.etapa)} · ${esc(claims.serie)} em ${esc(claims.anoLetivoConcluido)}</dd>
          <dt>Escola</dt><dd>${esc(claims.escola)}</dd>
          <dt>Data de conclusão</dt><dd>${esc(fmtData(claims.dataConclusao))}</dd>
          <dt>Registro</dt><dd class="mono" style="font-size:14px">${esc(claims.numeroRegistro)}</dd>
        </dl>
      </div>
      <div class="aviso" style="margin-top:10px">Matrícula <b>sem histórico</b>: a escola aproveita só nome, CPF e data de nascimento.${prox ? ' A turma sugerida é da série seguinte à concluída.' : ''}</div>`;
  }
  $('bloco-origem').classList.remove('oculto');
  pintarTurmas(sugestao);
  $('carteira-cta').classList.add('oculto');
  $('conferido').classList.remove('oculto');
  $('conf-titulo').textContent = tipo === 'transferencia' ? 'Credencial Escolar conferida' : 'Certificado de Conclusão conferido';
  $('conf-sub').textContent = `Emitida pelo ${EMISSOR}, não revogada. Conferida em ${fmtDataHora(vc.conferidaEm)}. Escolha a turma e confirme.`;
  $('form-erro').classList.add('oculto');
  $('turma').focus();
}

function desfazer(limpar = true) {
  vc = null;
  for (const [c, i] of [['c-nome', 'nome'], ['c-cpf', 'cpf'], ['c-nasc', 'nasc']]) { $(c).classList.remove('ok'); $(i).readOnly = false; if (limpar) $(i).value = ''; }
  $('bloco-origem').classList.add('oculto'); $('bloco-origem').innerHTML = '';
  $('carteira-cta').classList.remove('oculto');
  $('conferido').classList.add('oculto');
  if (limpar) pintarTurmas('');
}

function erroForm(msg) { $('form-erro').textContent = msg; $('form-erro').classList.remove('oculto'); }

$('form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const f = { nome: $('nome').value.trim(), cpf: $('cpf').value.replace(/\D/g, ''), nascimento: $('nasc').value, turma: $('turma').value };
  const faltam = [];
  if (f.nome.split(/\s+/).length < 2) faltam.push('nome completo');
  if (f.cpf.length !== 11) faltam.push('CPF com 11 dígitos');
  if (!f.nascimento) faltam.push('data de nascimento');
  if (!f.turma) faltam.push('turma');
  if (faltam.length) return erroForm('Preencha: ' + faltam.join(', ') + '.');
  const btn = $('btn-matricular'); btn.disabled = true; btn.textContent = 'Matriculando…';
  try {
    const corpo = { ...f, origem: vc ? vc.tipo : 'manual' };
    if (vc) {
      const c = vc.claims;
      corpo.credencial = {
        id: vc.credencial.id, emissor: vc.credencial.emissor, conferidaEm: vc.conferidaEm,
        escolaOrigem: c.escola, serieOrigem: c.serie,
        ...(vc.tipo === 'transferencia' ? { matriculaOrigem: c.numeroMatricula, anoLetivoOrigem: c.anoLetivo } : { numeroRegistro: c.numeroRegistro, anoLetivoOrigem: c.anoLetivoConcluido }),
      };
      if (vc.tipo === 'transferencia') corpo.historico = c.historico || [];
    }
    const r = await http('/dados/escola/matriculas', { method: 'POST', body: corpo });
    $('painel-form').classList.add('oculto');
    $('painel-feito').classList.remove('oculto');
    $('feito-num').textContent = 'Matrícula ' + r.matricula.numero;
    const partes = [`${r.matricula.nome} · ${r.matricula.turma} · ano letivo ${r.matricula.anoLetivo}.`];
    if (r.matricula.origem === 'transferencia') {
      partes.push(`Histórico recebido: ${(r.matricula.historicoRecebido || []).length} ano(s) letivo(s).`);
      const t = r.transferencia;
      if (t && !t.falha) partes.push(`A matrícula de origem ${t.matriculaOrigem} foi encerrada como transferida${t.credenciaisRevogadas ? ' e a Credencial Escolar dela foi revogada' : ''}.`);
      else if (t && t.falha) partes.push(`Atenção: ${t.falha}`);
    }
    if (r.matricula.origem === 'certificado') partes.push('Matrícula sem histórico, com os dados do Certificado de Conclusão.');
    partes.push(r.emissaoAutomatica ? 'A Credencial Escolar da nova matrícula já está sendo emitida.' : 'A Credencial Escolar da nova matrícula pode ser emitida no Módulo de Credenciais.');
    $('feito-txt').textContent = partes.join(' ');
    carregarLista();
  } catch (err) { erroForm(err.message); } finally { btn.disabled = false; btn.textContent = 'Matricular'; }
});
function novaMatricula() {
  $('form').reset(); desfazer(true); $('ano').value = escola.anoLetivo;
  $('form-erro').classList.add('oculto');
  $('painel-feito').classList.add('oculto'); $('painel-form').classList.remove('oculto');
}
$('btn-limpar').addEventListener('click', novaMatricula);
$('btn-outra').addEventListener('click', novaMatricula);
$('btn-desfazer').addEventListener('click', () => desfazer(true));
$('btn-ver-lista').addEventListener('click', () => selecionarAba('lista'));

// ---------------------------------------------------------------------------
// Pedido à carteira (modal com QR)
// ---------------------------------------------------------------------------
let tipoPedido = null; let tx = null; let pollTimer = null; let renovarTimer = null; let renovarEm = 0; let ocupado = false;
const pararTudo = () => { clearInterval(pollTimer); clearInterval(renovarTimer); pollTimer = renovarTimer = null; };
function estado(t, cls = '') { $('m-estado').textContent = t; $('m-estado').className = 'estado ' + cls; }

function pintarPedido(tipo) {
  const p = PEDIDOS[tipo];
  const lista = (ks) => ks.map((k) => `<li>${esc(ROTULO[k] || k)}</li>`).join('');
  const uso = Object.entries(p.uso).map(([k, v]) => `<div style="font-size:13px;margin-bottom:4px"><b>${esc(k)}:</b> ${esc(v)}</div>`).join('');
  $('m-pede').innerHTML = tipo === 'transferencia'
    ? `<h4>A escola pede</h4><ul>${lista(p.pede)}</ul>
       <h4>A escola não pede (não sai da carteira)</h4><ul class="nao">${lista(p.naoPede)}</ul>
       <div class="muda" style="font-size:12px;margin-bottom:10px">Sempre vão junto: o emissor e o identificador da credencial (para conferir origem e revogação) e a prova de que a credencial é do aluno.</div>
       <h4>Para que a escola usa</h4>${uso}`
    : `<h4>A escola pede</h4><ul>${lista(p.pede)}</ul>
       <h4>A escola não pede</h4><ul class="nao">${lista(p.naoPede)}</ul>
       <div class="aviso" style="margin-bottom:10px">O Certificado de Conclusão é um documento assinado inteiro: o formato não permite escolher campos, então o histórico viaja junto e o APP avisa o aluno disso. A escola <b>não usa nem guarda</b> o histórico.</div>
       <h4>Para que a escola usa</h4>${uso}`;
}

async function abrirPedido(tipo) {
  tipoPedido = tipo;
  $('m-titulo').textContent = PEDIDOS[tipo].titulo;
  $('m-sub').textContent = 'Peça ao aluno para abrir o APP do Sistema Nacional de Educação, tocar em Apresentar e ler o QR code. O APP mostra o pedido abaixo e ele decide se compartilha.';
  pintarPedido(tipo);
  $('modal').classList.remove('oculto');
  estado('Preparando o pedido…');
  try { await carregarConfianca(tipo); } catch (err) { estado(err.message, 'no'); return; }
  novoPedido();
}
function fecharModal() { pararTudo(); tx = null; ocupado = false; definirLink(null); $('modal').classList.add('oculto'); }

// Link do pedido: o mesmo conteúdo do QR code, para enviar ao aluno por mensagem.
let linkAtual = null; let copiaTimer = null;
function definirLink(link) {
  linkAtual = link;
  $('m-link').value = link || '';
  const b = $('m-copiar');
  b.disabled = !link; b.classList.remove('feito'); b.textContent = 'Copiar link';
  if (!link) $('m-abrir').removeAttribute('href');
}
async function copiarTexto(texto) {
  try { await navigator.clipboard.writeText(texto); return true; } catch (_) {
    // Sem a API da área de transferência (por exemplo, fora de HTTPS ou localhost).
    const ta = document.createElement('textarea');
    ta.value = texto; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    let ok = false; try { ok = document.execCommand('copy'); } catch (_) { ok = false; }
    document.body.removeChild(ta);
    return ok;
  }
}
$('m-copiar').addEventListener('click', async () => {
  if (!linkAtual) return;
  const b = $('m-copiar');
  const ok = await copiarTexto(linkAtual);
  b.classList.toggle('feito', ok);
  b.textContent = ok ? 'Link copiado ✓' : 'Não foi possível copiar';
  if (!ok) { $('m-link').focus(); $('m-link').select(); }
  clearTimeout(copiaTimer);
  copiaTimer = setTimeout(() => { b.classList.remove('feito'); b.textContent = 'Copiar link'; }, 2500);
});
$('m-link').addEventListener('focus', () => $('m-link').select());
$('btn-transferencia').addEventListener('click', () => abrirPedido('transferencia'));
$('btn-certificado').addEventListener('click', () => abrirPedido('certificado'));
$('m-cancelar').addEventListener('click', fecharModal);
$('modal').addEventListener('click', (ev) => { if (ev.target === $('modal')) fecharModal(); });
document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && !$('modal').classList.contains('oculto')) fecharModal(); });

async function novoPedido(aviso) {
  pararTudo(); ocupado = false; definirLink(null);
  try {
    const conf = confianca[tipoPedido];
    const resp = await http(API.oid4vc + '/vp/request', { method: 'POST', body: { dcql_query: montarDcql(tipoPedido, conf.vct), signed: false } });
    if ($('modal').classList.contains('oculto')) return;
    tx = resp.transaction_id;
    // O QR abre o APP já com o pedido e o nome da escola (o pedido OID4VP não leva o nome).
    const link = `${location.origin}/jornada/?request=${encodeURIComponent(resp.qr_data)}&solicitante=${encodeURIComponent(`${SISTEMA} · ${escola.nome}`)}`;
    desenharQr($('m-qr'), link, 4);
    $('m-abrir').href = link;
    definirLink(link);
    estado(aviso || 'Aguardando o aluno…', aviso ? 'no' : '');
    renovarEm = Date.now() + RENOVAR_APOS_S * 1000;
    const tick = () => {
      const s = Math.max(0, Math.round((renovarEm - Date.now()) / 1000));
      $('m-validade').textContent = `Código válido por ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
      if (!s && !ocupado) novoPedido();
    };
    tick(); renovarTimer = setInterval(tick, 1000);
    pollTimer = setInterval(consultar, POLL_MS);
  } catch (err) { estado('Serviço de verificação indisponível: ' + err.message, 'no'); }
}

async function consultar() {
  if (!tx || ocupado) return;
  let st;
  try { st = await http(API.oid4vc + '/vp/status/' + tx); } catch (err) { if (err.status === 404) novoPedido(); return; }
  if (st.status === 'pending') return;
  ocupado = true; pararTudo();
  if (st.status === 'failed') { novoPedido(motivoFalha(st.error) + ' Um novo código foi gerado.'); return; }
  estado('Credencial recebida. Confirmando com o emissor…');
  const tipo = tipoPedido;
  const claims = st.claims && st.claims[PEDIDOS[tipo].id];
  let credencial;
  if (tipo === 'transferencia') credencial = { id: claims && claims.jti, emissor: claims && claims.iss, status: await statusPorId(claims && claims.jti) };
  else credencial = await conferirCertificado(st.holderDid).then((r) => ({ id: r.id, emissor: r.issuer, status: r.status }));
  const motivo = aceitar(tipo, claims, { trustedDid: confianca[tipo].trustedDid, emissor: credencial.emissor, status: credencial.status });
  if (motivo) { novoPedido(motivo + ' Um novo código foi gerado.'); return; }
  estado('Dados conferidos.', 'ok');
  fecharModal();
  aplicarCredencial(tipo, claims, credencial);
}

// ---------------------------------------------------------------------------
// Matrículas da escola
// ---------------------------------------------------------------------------
const ORIGEM = { manual: 'Formulário', transferencia: 'Transferência', certificado: 'Certificado', 'hub-dados': 'Hub de dados educacionais' };
let matriculas = []; let selecionada = null;
const STATUS = { emitido: 'Emitido', emitindo: 'Emitindo…', aguardando: 'Aguardando emissão', falha: 'Falha', pendente: 'Sem emissão', revogada: 'Revogada' };
const seloStatus = (s) => (s ? `<span class="selo ${esc(s)}">${esc(STATUS[s] || s)}</span>` : '<span class="muda">—</span>');

async function carregarLista() {
  try { matriculas = await http('/dados/escola/matriculas'); } catch (_) { return; }
  $('cont').textContent = matriculas.length;
  $('lista').innerHTML = matriculas.map((m) => `
    <tr class="clicavel ${m.id === selecionada ? 'sel' : ''}" data-id="${esc(m.id)}" tabindex="0">
      <td class="mono">${esc(m.numero)}</td>
      <td><strong>${esc(m.nome)}</strong><div class="muda mono">${esc(fmtCpf(m.cpf))}</div></td>
      <td>${esc(m.turma)}${m.situacao !== 'ativa' ? ` <span class="muda">(${esc(m.situacao)})</span>` : ''}</td>
      <td><span class="selo ${esc(m.origem)}">${esc(ORIGEM[m.origem] || m.origem)}</span></td>
      <td>${m.noHub ? '<span class="selo sim">Cadastrado</span>' : '<span class="selo so-escola" title="O aluno ainda não veio em planilha do Hub de dados">Só na escola</span>'}</td>
      <td>${seloStatus(m.escolar)}</td>
      <td>${seloStatus(m.certificado)}</td>
    </tr>`).join('') || '<tr><td colspan="7" class="muda">Nenhuma matrícula ainda.</td></tr>';
  if (selecionada) pintarDetalhe();
}
let credsDoAluno = { cpf: null, html: '' };
async function carregarCredenciais(cpf) {
  let d;
  try { d = await http('/dados/ge/alunos/' + cpf); } catch (_) { return '<div class="muda">Não foi possível consultar as credenciais agora.</div>'; }
  const emissoes = d.matriculas.flatMap((mm) => mm.emissoes.map((e) => ({ ...e, escola: mm.escola, serie: mm.serie, anoLetivo: mm.anoLetivo })));
  const vigentes = emissoes.filter((e) => e.status === 'emitido' && !e.revogada);
  const andamento = emissoes.filter((e) => !e.revogada && e.status !== 'emitido');
  const titulo = (e) => (e.tipo === 'escolar' ? 'Credencial Escolar' : 'Certificado de Conclusão');
  const cartao = (e) => {
    const pdf = e.tipo === 'certificado' && e.credencialId ? '/dados/certificados/' + encodeURIComponent(e.credencialId) + '/pdf' : null;
    return `<div class="cred">
      <div class="topo"><strong>${esc(titulo(e))}${e.numeroRegistro ? ' ' + esc(e.numeroRegistro) : ''}</strong> ${seloStatus('emitido')}
        ${e.desatualizada ? '<span class="selo emitindo">histórico desatualizado</span>' : ''}<span class="esp"></span></div>
      <div class="muda" style="font-size:13px">Matrícula <span class="mono">${esc(e.numeroMatricula)}</span> · ${esc(e.escola)} · ${esc(e.serie)} · ${esc(e.anoLetivo)}</div>
      <div class="acoes">
        <button type="button" data-qr="${esc(e.id)}">▦ Gerar QR code para a carteira</button>
        ${pdf ? `<a href="${pdf}" download="certificado-${esc(e.numeroRegistro)}.pdf"><button type="button" class="sec">Baixar certificado (PDF)</button></a>
                 <a href="${pdf}" target="_blank" rel="noopener"><button type="button" class="sec">Ver PDF</button></a>` : ''}
      </div>
    </div>`;
  };
  let html = vigentes.map(cartao).join('');
  if (andamento.length) html += `<div class="muda" style="font-size:13px;margin-top:8px">${andamento.map((e) => `${esc(titulo(e))}: ${esc(STATUS[e.status] || e.status)}`).join(' · ')}</div>`;
  if (!vigentes.length) html += '<div class="muda" style="margin-top:6px">O aluno ainda não tem credencial emitida. As credenciais são emitidas no Módulo de Credenciais - Hub de dados.</div>';
  return html;
}

function pintarDetalhe() {
  const m = matriculas.find((x) => x.id === selecionada);
  if (!m) { $('detalhe').innerHTML = '<div class="muda">Selecione uma matrícula.</div>'; return; }
  const c = m.credencialApresentada;
  const html = `
    <h2 style="margin:0">${esc(m.nome)}</h2>
    <div class="muda">Matrícula <span class="mono" style="font-size:13px">${esc(m.numero)}</span> · <span class="selo ${esc(m.origem)}">${esc(ORIGEM[m.origem] || m.origem)}</span></div>
    <h3>Aluno</h3>
    <div class="info"><dl>
      <dt>CPF</dt><dd>${esc(fmtCpf(m.cpf))}</dd><dt>Nascimento</dt><dd>${esc(fmtData(m.nascimento))}</dd>
      <dt>Turma</dt><dd>${esc(m.turma)}</dd><dt>Etapa</dt><dd>${esc(m.etapa)}</dd><dt>Ano letivo</dt><dd>${esc(m.anoLetivo)}</dd>
      <dt>Situação</dt><dd>${esc(m.situacao)}</dd><dt>Matriculado em</dt><dd>${esc(fmtDataHora(m.criadaEm))}</dd>
    </dl></div>
    ${c ? `<h3>Credencial apresentada</h3><div class="info"><dl>
      <dt>Documento</dt><dd>${esc(c.tipo)}</dd>
      <dt>Escola de origem</dt><dd>${esc(c.escolaOrigem || '—')}</dd>
      ${c.matriculaOrigem ? `<dt>Matrícula de origem</dt><dd class="mono" style="font-size:13px">${esc(c.matriculaOrigem)}</dd>` : ''}
      ${c.numeroRegistro ? `<dt>Registro</dt><dd class="mono" style="font-size:13px">${esc(c.numeroRegistro)}</dd>` : ''}
      <dt>Série de origem</dt><dd>${esc(c.serieOrigem || '—')} (${esc(c.anoLetivoOrigem || '—')})</dd>
      <dt>Conferida em</dt><dd>${esc(fmtDataHora(c.conferidaEm))}</dd>
      <dt>Credencial</dt><dd class="mono">${esc(c.id || '—')}</dd>
    </dl></div>` : ''}
    ${m.origem === 'transferencia' ? `<h3>Histórico recebido</h3>${historicoHtml(m.historicoRecebido)}` : ''}
    ${m.origem === 'certificado' ? '<div class="aviso" style="margin-top:12px">Matrícula sem histórico: com o Certificado de Conclusão a escola aproveitou só os dados do aluno.</div>' : ''}
    <h3>Situação no Hub de dados e credenciais</h3>
    <div class="info"><dl>
      <dt>Hub de dados</dt><dd>${m.noHub ? 'Cadastrado' : 'Só na escola (ainda não veio em planilha do Hub)'}</dd>
      <dt>Credencial Escolar</dt><dd>${seloStatus(m.escolar)}</dd>
      <dt>Certificado de Conclusão</dt><dd>${seloStatus(m.certificado)}</dd>
    </dl></div>
    <div id="det-creds">${credsDoAluno.cpf === m.cpf ? credsDoAluno.html : '<div class="muda" style="margin-top:8px">Consultando credenciais…</div>'}</div>`;
  // Só reescreve se mudou: a lista se atualiza sozinha e um redesenho poderia perder um clique.
  if ($('detalhe')._html !== html) { $('detalhe').innerHTML = html; $('detalhe')._html = html; }
  carregarCredenciais(m.cpf).then((html) => {
    credsDoAluno = { cpf: m.cpf, html };
    if (selecionada === m.id) pintarDetalheSeMudou();
  });
}
function pintarDetalheSeMudou() {
  // repinta com as credenciais já consultadas (sem nova consulta)
  const m = matriculas.find((x) => x.id === selecionada);
  if (!m || credsDoAluno.cpf !== m.cpf) return;
  const alvo = $('det-creds');
  if (alvo && alvo.innerHTML !== credsDoAluno.html) { alvo.innerHTML = credsDoAluno.html; $('detalhe')._html = null; }
}
$('detalhe').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-qr]');
  if (b) abrirCompartilhar(b.dataset.qr);
});

// ---------------------------------------------------------------------------
// Levar a credencial para a carteira (QR code e link de uso único)
// ---------------------------------------------------------------------------
let toastTimer;
function aviso(msg, tipo) {
  const t = $('toast'); t.textContent = msg; t.className = 'toast mostra ' + (tipo || '');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.className = 'toast'; }, 3000);
}
const OFERTA_TTL_S = 600;
let comp = null; let compTimer = null; let compPoll = null;
function pararCompartilhar() { clearInterval(compTimer); clearInterval(compPoll); compTimer = compPoll = null; }
function inutilizarCompartilhar(texto) {
  pararCompartilhar();
  $('comp-qr').classList.add('oculto');
  $('comp-link').value = ''; $('comp-abrir').removeAttribute('href');
  for (const id of ['comp-copiar', 'comp-abrir']) $(id).classList.add('oculto');
  $('comp-validade').textContent = texto;
}
async function gerarCompartilhar(id) {
  pararCompartilhar();
  $('comp-recebida').classList.add('oculto');
  $('comp-qr').classList.remove('oculto');
  for (const x of ['comp-copiar', 'comp-abrir']) $(x).classList.remove('oculto');
  $('comp-validade').textContent = 'Gerando…';
  try {
    const r = await http(`/dados/ge/emissoes/${id}/compartilhar`, { method: 'POST' });
    comp = { id, fim: Date.now() + OFERTA_TTL_S * 1000, copiasAntes: r.copiasAntes || 0 };
    const link = `${location.origin}/jornada/?offer=${encodeURIComponent(r.qr_data)}&emissao=${encodeURIComponent(id)}`;
    $('comp-quem').textContent = `${r.titulo} · ${r.nome || ''}`;
    $('comp-link').value = link; $('comp-abrir').href = link;
    desenharQr($('comp-qr'), link, 4);
    const tick = () => {
      const s = Math.max(0, Math.round((comp.fim - Date.now()) / 1000));
      if (!s) { inutilizarCompartilhar('QR code expirado. Clique em "Gerar novo".'); return; }
      $('comp-validade').textContent = `Válido por ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} · uso único`;
    };
    tick(); compTimer = setInterval(tick, 1000);
    compPoll = setInterval(async () => {
      try {
        const st = await http(`/dados/ge/emissoes/${id}/recebimento`);
        if (!comp || (st.copias || 0) <= comp.copiasAntes) return;
        $('comp-recebida').classList.remove('oculto');
        inutilizarCompartilhar('Este QR code já foi usado. Para outro aparelho, clique em "Gerar novo".');
      } catch (_) { /* tenta de novo */ }
    }, 3000);
  } catch (err) {
    aviso(err.message, 'erro');
    fecharCompartilhar();
  }
}
function abrirCompartilhar(id) { $('fundo-comp').classList.remove('oculto'); gerarCompartilhar(id); }
function fecharCompartilhar() { pararCompartilhar(); $('fundo-comp').classList.add('oculto'); comp = null; }
$('comp-fechar').addEventListener('click', fecharCompartilhar);
$('fundo-comp').addEventListener('click', (ev) => { if (ev.target === $('fundo-comp')) fecharCompartilhar(); });
$('comp-novo').addEventListener('click', () => comp && gerarCompartilhar(comp.id));
$('comp-copiar').addEventListener('click', async () => {
  const ok = await copiarTexto($('comp-link').value);
  if (ok) aviso('Link copiado.', 'ok'); else { $('comp-link').focus(); $('comp-link').select(); aviso('Selecione e copie o link.'); }
});
document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && !$('fundo-comp').classList.contains('oculto')) fecharCompartilhar(); });
$('lista').addEventListener('click', (ev) => { const tr = ev.target.closest('tr[data-id]'); if (!tr) return; selecionada = tr.dataset.id; carregarLista(); });
$('lista').addEventListener('keydown', (ev) => { if (ev.key !== 'Enter') return; const tr = ev.target.closest('tr[data-id]'); if (tr) { selecionada = tr.dataset.id; carregarLista(); } });

function selecionarAba(qual) {
  for (const b of document.querySelectorAll('nav [data-aba]')) b.setAttribute('aria-selected', String(b.dataset.aba === qual));
  $('aba-nova').classList.toggle('oculto', qual !== 'nova');
  $('aba-lista').classList.toggle('oculto', qual !== 'lista');
  if (qual === 'lista') carregarLista();
}
setInterval(() => { if (!$('aba-lista').classList.contains('oculto')) carregarLista(); }, 4000);
document.querySelector('nav').addEventListener('click', (ev) => { const b = ev.target.closest('[data-aba]'); if (b) selecionarAba(b.dataset.aba); });

(async function iniciar() {
  try {
    escola = await http('/dados/escola');
    $('sub-escola').textContent = `${escola.nome} · Secretaria Escolar · Matrícula ${escola.anoLetivo} · ${escola.municipio}/${escola.uf}`;
    $('ano').value = escola.anoLetivo;
    pintarTurmas('');
    carregarLista();
  } catch (err) { erroForm('Não foi possível falar com o servidor: ' + err.message); }
})();
