/* Módulo de Credenciais - Hub de dados — consulta de alunos e emissão de credenciais (PoC). */
'use strict';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function api(url, { method = 'GET', body } = {}) {
  const res = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  const texto = await res.text();
  let dados; try { dados = texto ? JSON.parse(texto) : null; } catch (_) { dados = texto; }
  if (!res.ok) throw new Error((dados && dados.message) || `HTTP ${res.status}`);
  return dados;
}

let toastTimer;
function aviso(msg, tipo) {
  const t = $('toast');
  t.textContent = msg; t.className = 'toast mostra ' + (tipo || '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = 'toast ' + (tipo || ''); }, 4200);
}

// Só reescreve o HTML se mudou: a tela é atualizada por polling e não deve piscar.
function pintar(el, html) {
  if (el._html !== html) { el.innerHTML = html; el._html = html; }
}

// ---------------------------------------------------------------------------
// Paginação (a lista vem paginada do servidor)
// ---------------------------------------------------------------------------
// estado: { pagina, porPagina }; info: { total, pagina, paginas, porPagina }; ao mudar chama onMudar()
function pintarPaginacao(el, info, estado, rotulo, onMudar) {
  estado.pagina = info.pagina; // o servidor corrige páginas fora do intervalo
  const ini = info.total ? (info.pagina - 1) * info.porPagina + 1 : 0;
  const fim = Math.min(info.total, info.pagina * info.porPagina);
  const nums = new Set([1, info.paginas, info.pagina - 1, info.pagina, info.pagina + 1].filter((n) => n >= 1 && n <= info.paginas));
  const ord = [...nums].sort((a, b) => a - b);
  let botoes = ''; let ant = 0;
  for (const n of ord) {
    if (n - ant > 1) botoes += '<span class="muda">…</span>';
    botoes += `<button type="button" class="pg" data-pg="${n}" ${n === info.pagina ? 'aria-current="page"' : ''} aria-label="Página ${n}">${n}</button>`;
    ant = n;
  }
  pintar(el, `<span class="muda">${ini}–${fim} de ${info.total} ${rotulo}</span><span class="esp"></span>
    <button type="button" class="sec" data-pg="${info.pagina - 1}" ${info.pagina <= 1 ? 'disabled' : ''}>‹ Anterior</button>
    ${botoes}
    <button type="button" class="sec" data-pg="${info.pagina + 1}" ${info.pagina >= info.paginas ? 'disabled' : ''}>Próxima ›</button>
    <select aria-label="Itens por página" data-por>${[25, 50, 100].map((n) => `<option value="${n}" ${n === info.porPagina ? 'selected' : ''}>${n} por página</option>`).join('')}</select>`);
  if (!el._ligado) {
    el._ligado = true;
    el.addEventListener('click', (ev) => {
      const b = ev.target.closest('button[data-pg]');
      if (!b || b.disabled) return;
      el._estado.pagina = Number(b.dataset.pg); el._onMudar();
    });
    el.addEventListener('change', (ev) => {
      if (!ev.target.matches('[data-por]')) return;
      el._estado.porPagina = Number(ev.target.value); el._estado.pagina = 1; el._onMudar();
    });
  }
  el._estado = estado; el._onMudar = onMudar;
}

// ---------------------------------------------------------------------------
// Formatação
// ---------------------------------------------------------------------------
const fmtCpf = (c) => `${c.slice(0, 3)}.${c.slice(3, 6)}.${c.slice(6, 9)}-${c.slice(9)}`;
const fmtData = (iso) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '—');
const fmtHora = (iso) => (iso ? new Date(iso).toLocaleTimeString('pt-BR') : '—');
const fmtDataHora = (iso) => (iso ? new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '—');
const fmtNota = (n) => n.toFixed(1).replace('.', ',');
const iniciais = (nome) => nome.split(' ').filter(Boolean).map((p) => p[0]).slice(0, 2).join('').toUpperCase();
const SITUACAO = { ativa: 'Ativa', transferida: 'Transferida', cancelada: 'Cancelada', concluida: 'Concluída' };
const STATUS = { aguardando: 'Aguardando emissão', emitindo: 'Emitindo…', emitido: 'Emitido', falha: 'Falha', pendente: 'Sem emissão', revogada: 'Revogada' };
const TIPO_NOME = { escolar: 'Credencial Escolar', certificado: 'Certificado de Conclusão' };

const selo = (status, extra) => `<span class="selo ${esc(status)}">${esc(STATUS[status] || SITUACAO[status] || status)}${extra || ''}</span>`;

// ---------------------------------------------------------------------------
// Chaves de geração automática
// ---------------------------------------------------------------------------
let config = { chaves: { escolar: false, certificado: false }, aguardando: { escolar: 0, certificado: 0 } };

function pintarChaves() {
  for (const t of ['escolar', 'certificado']) {
    const ligada = !!config.chaves[t];
    if ($('ch-' + t).checked !== ligada) $('ch-' + t).checked = ligada;
    $('ch-' + t + '-txt').textContent = ligada ? 'ligada' : 'desligada';
  }
}
for (const t of ['escolar', 'certificado']) {
  $('ch-' + t).addEventListener('change', async (e) => {
    try {
      config = await api('/dados/ge/config', { method: 'PUT', body: { chaves: { [t]: e.target.checked } } });
      aviso(`Geração automática de ${TIPO_NOME[t]} ${config.chaves[t] ? 'ligada' : 'desligada'}.`, 'ok');
    } catch (err) { aviso(err.message, 'erro'); }
    pintarChaves(); pintarAvisoEmissoes();
  });
}

// ---------------------------------------------------------------------------
// Abas
// ---------------------------------------------------------------------------
let aba = 'alunos';
document.querySelector('nav').addEventListener('click', (e) => {
  const b = e.target.closest('[data-aba]');
  if (!b) return;
  aba = b.dataset.aba;
  for (const x of document.querySelectorAll('nav [data-aba]')) x.setAttribute('aria-selected', String(x === b));
  for (const s of document.querySelectorAll('main > section')) s.classList.toggle('oculto', s.id !== 'aba-' + aba);
  atualizar();
});

// ---------------------------------------------------------------------------
// Alunos
// ---------------------------------------------------------------------------
let cpfAberto = null;

const pagAlunos = { pagina: 1, porPagina: 25 };
async function carregarAlunos() {
  const q = new URLSearchParams({ busca: $('busca').value, estado: $('f-estado').value, etapa: $('f-etapa').value, situacao: $('f-situacao').value, pagina: pagAlunos.pagina, porPagina: pagAlunos.porPagina });
  const r = await api('/dados/ge/alunos?' + q);
  const lista = r.alunos;
  pintarPaginacao($('pag-alunos'), r, pagAlunos, r.total === r.totalGeral ? 'alunos' : `alunos (filtrados de ${r.totalGeral})`, carregarAlunos);
  pintar($('lista-alunos'), lista.map((a) => `
    <tr class="clicavel ${a.cpf === cpfAberto ? 'sel' : ''}" data-cpf="${esc(a.cpf)}" tabindex="0">
      <td><strong>${esc(a.nome)}</strong><div class="muda mono">${esc(fmtCpf(a.cpf))}${a.matriculas > 1 ? ` · ${a.matriculas} matrículas` : ''}</div></td>
      <td>${esc(a.escola)}<div class="muda" style="font-size:12px">${esc(a.serie)} · ${esc(a.uf)}</div></td>
      <td>${selo(a.situacao)}</td>
      <td>${a.escolar ? selo(a.escolar) : '<span class="muda">—</span>'}${a.escolarDesatualizada ? ' <span class="selo aviso" title="Há notas novas desde a emissão">hist. desatualizado</span>' : ''}</td>
      <td>${a.certificado ? selo(a.certificado) : '<span class="muda">—</span>'}${a.certificadoDesatualizada ? ' <span class="selo aviso" title="Há notas novas desde a emissão">hist. desatualizado</span>' : ''}</td>
    </tr>`).join('') || '<tr><td colspan="5" class="muda">Nenhum aluno recebido ainda. Envie planilhas no <a href="/hub-dados-educacionais/">Hub de dados educacionais</a>.</td></tr>');
}

let buscaTimer;
$('busca').addEventListener('input', () => { clearTimeout(buscaTimer); buscaTimer = setTimeout(() => { pagAlunos.pagina = 1; carregarAlunos(); }, 250); });
for (const id of ['f-estado', 'f-etapa', 'f-situacao']) $(id).addEventListener('change', () => { pagAlunos.pagina = 1; carregarAlunos(); });
$('lista-alunos').addEventListener('click', (e) => {
  const tr = e.target.closest('tr[data-cpf]');
  if (tr) abrirAluno(tr.dataset.cpf);
});
$('lista-alunos').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  const tr = e.target.closest('tr[data-cpf]');
  if (tr) abrirAluno(tr.dataset.cpf);
});

async function abrirAluno(cpf) {
  cpfAberto = cpf;
  await carregarDetalhe();
  carregarAlunos();
}

function botoesEmissao(e) {
  if (e.revogada) return '';
  const b = [];
  if (e.status === 'aguardando' || e.status === 'emitindo') {
    b.push(`<button type="button" class="pq" disabled title="Disponível assim que a emissão terminar">▦ Gerar QR code</button>`);
  }
  if (e.status === 'emitido') {
    if (e.tipo === 'certificado' && e.credencialId) b.push(`<a href="/dados/certificados/${encodeURIComponent(e.credencialId)}/pdf" target="_blank" rel="noopener"><button type="button" class="sec pq">Ver PDF</button></a>`);
    b.push(`<button type="button" class="pq" data-acao="compartilhar" data-id="${esc(e.id)}" title="QR code e link para o APP do Sistema Nacional de Educação">▦ Gerar QR code</button>`);
    if (e.desatualizada) b.push(`<button type="button" class="pq" data-acao="reemitir" data-id="${esc(e.id)}">Reemitir com o histórico atual</button>`);
    b.push(`<button type="button" class="sec pq" data-acao="revogar" data-id="${esc(e.id)}">Revogar</button>`);
  }
  return b.join(' ');
}

function detalheRevogacao(e) {
  if (e.revogacaoPendente) return `<div style="color:var(--verm);font-size:12px">${esc(e.revogacaoPendente)}</div>`;
  if (e.revogada && e.revogacaoMotivo) return `<div class="muda" style="font-size:12px">${esc(e.revogacaoMotivo)}</div>`;
  return '';
}

function linhaEmissao(e) {
  const rotulo = TIPO_NOME[e.tipo] + (e.numeroRegistro ? ` ${e.numeroRegistro}` : '');
  return `<div class="emissao-linha">
    <strong>${esc(rotulo)}</strong> ${e.revogada ? '<span class="selo revogada">Revogada</span>' : selo(e.status)}
    ${e.desatualizada ? '<span class="selo aviso">histórico desatualizado</span>' : ''}
    ${e.motivo ? `<span class="muda">${esc(e.motivo)}</span>` : ''}
    <span class="esp"></span>${botoesEmissao(e)}
    ${detalheRevogacao(e) ? `<div style="flex-basis:100%">${detalheRevogacao(e)}</div>` : ''}
    ${e.status === 'falha' && !e.revogada ? `<button type="button" class="pq" data-acao="emitir" data-tipo="${esc(e.tipo)}" data-mat="${esc(e.matriculaId)}">Tentar novamente</button>` : ''}
  </div>`;
}

const ORIGEM_MAT = { manual: 'matriculado na escola (formulário)', transferencia: 'matriculado na escola por transferência (Credencial Escolar)', certificado: 'matriculado na escola com Certificado de Conclusão' };
function cartaoMatricula(m) {
  const freq = m.frequencias.length
    ? m.frequencias.map((f) => `<div>${f.anoLetivo}: <strong>${String(f.percentual).replace('.', ',')}%</strong> <span class="muda">(${f.faltas} faltas em ${f.aulas} aulas)</span></div>`).join('')
    : '<span class="muda">nenhuma recebida</span>';
  const concl = m.conclusoes.length ? m.conclusoes.map((c) => `Ano letivo ${c.anoLetivo} concluído em ${fmtData(c.data)}`).join('; ') : '<span class="muda">—</span>';
  const emitir = [];
  if (m.elegivelEscolar) emitir.push(`<button type="button" class="pq" data-acao="emitir" data-tipo="escolar" data-mat="${esc(m.id)}">Emitir Credencial Escolar</button>`);
  if (m.elegivelCertificado) emitir.push(`<button type="button" class="pq" data-acao="emitir" data-tipo="certificado" data-mat="${esc(m.id)}">Emitir Certificado de Conclusão</button>`);
  return `<div class="matricula">
    <div class="topo"><strong class="mono" style="font-size:13px">Matrícula ${esc(m.numero)}</strong> ${selo(m.situacao)} ${ORIGEM_MAT[m.origem] ? `<span class="muda" style="font-size:12px">${esc(ORIGEM_MAT[m.origem])}</span>` : ''} <span class="esp" style="flex:1"></span>${emitir.join(' ')}</div>
    <div class="campos">
      <div><div class="k">Escola</div><div class="v">${esc(m.escola)}</div></div>
      <div><div class="k">Município / UF</div><div class="v">${esc(m.municipio)} / ${esc(m.uf)}</div></div>
      <div><div class="k">Etapa</div><div class="v">${esc(m.etapa)}</div></div>
      <div><div class="k">Série e turma</div><div class="v">${esc(m.turma)}</div></div>
      <div><div class="k">Turno</div><div class="v">${esc(m.turno)}</div></div>
      <div><div class="k">Ano letivo</div><div class="v">${m.anoLetivo}</div></div>
    </div>
    <div class="k muda" style="font-size:10px;text-transform:uppercase;letter-spacing:.05em">Frequência anual</div>${freq}
    <div class="k muda" style="font-size:10px;text-transform:uppercase;letter-spacing:.05em;margin-top:6px">Conclusão</div><div>${concl}</div>
    ${m.emissoes.map(linhaEmissao).join('')}
  </div>`;
}

function blocoHistorico(h) {
  if (!h.length) return '<div class="muda">Nenhuma nota recebida ainda.</div>';
  return h.map((a) => `<div class="ano-hist">
    <strong>${a.anoLetivo}</strong> <span class="muda">· ${esc(a.serie)} · ${esc(a.escola)}</span>
    <table><thead><tr><th>Disciplina</th><th>Nota</th></tr></thead><tbody>
      ${a.disciplinas.map((d) => `<tr><td>${esc(d.disciplina)}</td><td><strong>${fmtNota(d.nota)}</strong></td></tr>`).join('')}
    </tbody></table></div>`).join('');
}

let qrQuandoEmitir = null; // emissão individual: abre o QR quando ficar "emitido"
async function carregarDetalhe() {
  if (!cpfAberto) return;
  let d;
  try { d = await api('/dados/ge/alunos/' + cpfAberto); } catch (err) { cpfAberto = null; pintar($('detalhe'), `<div class="muda">${esc(err.message)}</div>`); return; }
  if (qrQuandoEmitir) {
    const alvo = d.matriculas.flatMap((m) => m.emissoes).find((e) => e.id === qrQuandoEmitir);
    if (alvo && alvo.status === 'emitido' && !alvo.revogada) { qrQuandoEmitir = null; abrirCompartilhar(alvo.id); }
    else if (alvo && alvo.status === 'falha') qrQuandoEmitir = null;
  }
  const desat = d.matriculas.flatMap((m) => m.emissoes).some((e) => e.desatualizada);
  pintar($('detalhe'), `
    <div class="cab-aluno"><div class="avatar" aria-hidden="true">${esc(iniciais(d.nome))}</div>
      <div><h2 style="margin:0">${esc(d.nome)}</h2><div class="muda">CPF ${esc(fmtCpf(d.cpf))} · nascimento ${esc(fmtData(d.nascimento))}</div></div></div>
    ${desat ? '<div class="aviso-caixa">Chegaram notas novas depois da emissão: o histórico de alguma credencial está desatualizado. Use <strong>Reemitir</strong>.</div>' : ''}
    <h3>Matrículas (${d.matriculas.length})</h3>
    ${d.matriculas.map(cartaoMatricula).join('')}
    <h3>Histórico escolar</h3>
    <div class="muda" style="margin-bottom:8px">Notas de todas as matrículas do aluno, as mais recentes de cada disciplina. Pode estar incompleto.</div>
    ${blocoHistorico(d.historico)}`);
}

// Ações dentro do detalhe e da lista de emissões
async function acao(e) {
  const b = e.target.closest('button[data-acao]');
  if (!b) return;
  const { acao: a, id, tipo, mat } = b.dataset;
  if (a === 'compartilhar') { abrirCompartilhar(id); return; }
  b.disabled = true;
  try {
    if (a === 'emitir') {
      const r = await api('/dados/ge/emissoes', { method: 'POST', body: { tipo, matriculaId: mat } });
      const novaId = r && r.ids && r.ids[0];
      if (novaId) qrQuandoEmitir = novaId;
      aviso('Emissão iniciada. O QR code abre quando terminar.', 'ok');
    }
    else if (a === 'revogar') {
      if (!confirm('Revogar? Os verificadores passarão a recusar este documento. Esta ação não pode ser desfeita.')) { b.disabled = false; return; }
      await api(`/dados/ge/emissoes/${id}/revogar`, { method: 'POST' }); aviso('Revogada.', 'ok');
    } else if (a === 'reemitir') {
      if (!confirm('Revogar o documento atual e emitir outro com o histórico atualizado?')) { b.disabled = false; return; }
      await api(`/dados/ge/emissoes/${id}/reemitir`, { method: 'POST' }); aviso('Reemissão iniciada.', 'ok');
    }
  } catch (err) { aviso(err.message, 'erro'); b.disabled = false; }
  atualizar();
}
$('detalhe').addEventListener('click', acao);

// ---------------------------------------------------------------------------
// Compartilhar com a carteira do aluno (QR ou link)
// ---------------------------------------------------------------------------
const OFERTA_TTL_S = 600;
let comp = null; // { id, qr_data, fim }
let compTimer = null; let compPoll = null;

function pararCompartilhar() { clearInterval(compTimer); clearInterval(compPoll); compTimer = compPoll = null; }
function linkDaCarteira() {
  const base = ($('comp-base').value.trim() || location.origin).replace(/\/+$/, '');
  return `${base}/jornada/?offer=${encodeURIComponent(comp.qr_data)}&emissao=${encodeURIComponent(comp.id)}`;
}
function pintarCompartilhar() {
  const link = linkDaCarteira();
  $('comp-link').value = link;
  $('comp-abrir').href = link;
  desenharQr($('comp-qr'), link, 4);
}
// O QR e o link valem uma única vez: depois de usados (ou vencidos) não ficam à vista.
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
    const r = await api(`/dados/ge/emissoes/${id}/compartilhar`, { method: 'POST' });
    comp = { id, qr_data: r.qr_data, fim: Date.now() + OFERTA_TTL_S * 1000, copiasAntes: r.copiasAntes || 0 };
    $('comp-quem').textContent = `${r.titulo} · ${r.nome || ''}`;
    pintarCompartilhar();
    const tick = () => {
      const s = Math.max(0, Math.round((comp.fim - Date.now()) / 1000));
      if (!s) { inutilizarCompartilhar('QR code expirado. Clique em "Gerar novo".'); return; }
      $('comp-validade').textContent = `Válido por ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} · uso único`;
    };
    tick(); compTimer = setInterval(tick, 1000);
    compPoll = setInterval(async () => {
      try {
        const st = await api(`/dados/ge/emissoes/${id}/recebimento`);
        if (!comp || (st.copias || 0) <= comp.copiasAntes) return;
        $('comp-recebida').classList.remove('oculto');
        inutilizarCompartilhar('Este QR code já foi usado. Para outro aparelho, clique em "Gerar novo".');
        atualizar();
      } catch (_) { /* tenta de novo */ }
    }, 3000);
  } catch (err) {
    $('comp-validade').textContent = '';
    aviso(err.message, 'erro');
    fecharCompartilhar();
  }
}
function abrirCompartilhar(id) {
  $('comp-base').value = location.origin;
  $('fundo-compartilhar').classList.remove('oculto');
  gerarCompartilhar(id);
}
function fecharCompartilhar() { pararCompartilhar(); $('fundo-compartilhar').classList.add('oculto'); comp = null; }
$('comp-fechar').addEventListener('click', fecharCompartilhar);
$('fundo-compartilhar').addEventListener('click', (ev) => { if (ev.target === $('fundo-compartilhar')) fecharCompartilhar(); });
$('comp-novo').addEventListener('click', () => comp && gerarCompartilhar(comp.id));
$('comp-base').addEventListener('input', () => comp && pintarCompartilhar());
$('comp-copiar').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText($('comp-link').value); aviso('Link copiado.', 'ok'); } catch (_) { $('comp-link').select(); aviso('Selecione e copie o link.', ''); }
});

// ---------------------------------------------------------------------------
// Emissões
// ---------------------------------------------------------------------------
let tipoAba = 'escolar';
document.querySelector('.abas-int').addEventListener('click', (e) => {
  const b = e.target.closest('[data-tipo]');
  if (!b) return;
  tipoAba = b.dataset.tipo;
  pagEmissoes.pagina = 1;
  for (const x of document.querySelectorAll('.abas-int [data-tipo]')) x.setAttribute('aria-selected', String(x === b));
  $('lista-emissoes')._html = null;
  carregarEmissoes();
});

let ultimoEmissoes = { contagem: {}, processando: false };

function pintarAvisoEmissoes() {
  const ligada = !!config.chaves[tipoAba];
  const n = (config.aguardando || {})[tipoAba] || 0;
  const planilha = tipoAba === 'escolar' ? 'matrícula' : 'concluintes';
  let html = ligada
    ? `<strong>Geração automática ligada.</strong> A próxima planilha de ${planilha} emite sozinha.`
    : `<strong>Geração automática desligada.</strong> As planilhas de ${planilha} não emitem sozinhas: use o botão de lote.`;
  if (n) html += ` <strong>${n}</strong> ${tipoAba === 'escolar' ? 'matrícula(s) ativa(s)' : 'matrícula(s) concluinte(s)'} aguardando emissão.`;
  pintar($('aviso-chave'), html);
  const lote = $('btn-lote');
  lote.textContent = tipoAba === 'escolar' ? 'Gerar credenciais em lote' : 'Gerar certificados em lote';
  lote.disabled = n === 0 || ultimoEmissoes.processando;
  $('btn-reprocessar').classList.toggle('oculto', !(ultimoEmissoes.contagem.falha > 0));
  $('btn-reprocessar').disabled = ultimoEmissoes.processando;
  const nd = ultimoEmissoes.desatualizadas || 0;
  const bh = $('btn-atualizar-hist');
  bh.classList.toggle('oculto', !nd);
  if (!bh._ocupado) {
    bh.textContent = `Atualizar ${nd} ${tipoAba === 'escolar' ? 'credencial(is)' : 'certificado(s)'} em lote (histórico desatualizado)`;
    bh.disabled = ultimoEmissoes.processando;
  }
}

const pagEmissoes = { pagina: 1, porPagina: 25 };
async function carregarEmissoes() {
  const r = await api(`/dados/ge/emissoes?tipo=${tipoAba}&pagina=${pagEmissoes.pagina}&porPagina=${pagEmissoes.porPagina}`);
  pintarPaginacao($('pag-emissoes'), r, pagEmissoes, 'emissões', carregarEmissoes);
  config = { chaves: r.chaves, aguardando: r.aguardando };
  ultimoEmissoes = r;
  pintarChaves();
  pintarAvisoEmissoes();
  const c = r.contagem;
  pintar($('contagens'), `<div><b>${c.aguardando || 0}</b>aguardando</div><div><b>${c.emitindo || 0}</b>emitindo</div><div><b>${c.emitido || 0}</b>emitidos</div><div><b>${c.falha || 0}</b>com falha</div><div><b>${c.revogada || 0}</b>revogadas</div>`);
  pintar($('lista-emissoes'), r.emissoes.map((e) => `
    <tr>
      <td class="mono">${e.loteEmissao}</td>
      <td>${esc(e.nome)}<div class="muda mono">${esc(fmtCpf(e.cpf))}</div></td>
      <td class="mono">${esc(e.numeroMatricula)}</td>
      <td>${e.revogada ? '<span class="selo revogada">Revogada</span>' : selo(e.status)} ${e.desatualizada ? '<span class="selo aviso">hist. desatualizado</span>' : ''}</td>
      <td>${e.motivo ? `<span style="color:var(--verm)">${esc(e.motivo)}</span>` : esc(e.numeroRegistro || '')}${detalheRevogacao(e)}</td>
      <td class="muda">${esc(fmtHora(e.atualizadaEm))}</td>
      <td style="white-space:nowrap">${botoesEmissao(e)}</td>
    </tr>`).join('') || '<tr><td colspan="7" class="muda">Nenhuma emissão ainda.</td></tr>');
}
$('lista-emissoes').addEventListener('click', acao);

$('btn-lote').addEventListener('click', async () => {
  try {
    const r = await api('/dados/ge/emissoes/lote', { method: 'POST', body: { tipo: tipoAba } });
    aviso(`Lote ${r.lote} iniciado: ${r.total} matrícula(s).`, 'ok');
  } catch (err) { aviso(err.message, 'erro'); }
  atualizar();
});
$('btn-atualizar-hist').addEventListener('click', async () => {
  const b = $('btn-atualizar-hist');
  const n = ultimoEmissoes.desatualizadas || 0;
  const nome = tipoAba === 'escolar' ? 'Credenciais Escolares' : 'Certificados de Conclusão';
  const extra = tipoAba === 'certificado' ? ' Cada certificado novo recebe outro número de registro.' : '';
  if (!confirm(`Atualizar ${n} ${nome} com histórico desatualizado? As atuais serão revogadas (inclusive cópias nas carteiras) e emitidas de novo com as notas atuais.${extra}`)) return;
  b._ocupado = true; b.disabled = true; b.textContent = 'Revogando as desatualizadas…';
  try {
    const r = await api('/dados/ge/emissoes/atualizar-historico', { method: 'POST', body: { tipo: tipoAba } });
    aviso(`Lote ${r.lote ?? '—'}: ${r.revogadas} revogada(s), ${r.total} em reemissão.${r.falhas.length ? ` ${r.falhas.length} não puderam ser revogadas.` : ''}`, r.falhas.length ? 'erro' : 'ok');
  } catch (err) { aviso(err.message, 'erro'); } finally { b._ocupado = false; }
  atualizar();
});
$('btn-reprocessar').addEventListener('click', async () => {
  try {
    const r = await api('/dados/ge/emissoes/reprocessar', { method: 'POST', body: { tipo: tipoAba } });
    aviso(`Reprocessando ${r.total} emissão(ões) com falha.`, 'ok');
  } catch (err) { aviso(err.message, 'erro'); }
  atualizar();
});

// ---------------------------------------------------------------------------
// Zerar
// ---------------------------------------------------------------------------
$('zerar').addEventListener('click', async () => {
  if (!confirm('Zerar todos os dados da demonstração? As credenciais e certificados emitidos serão revogados. Esta ação não pode ser desfeita.')) return;
  $('zerar').disabled = true; $('zerar').textContent = 'Zerando…';
  try {
    const r = await api('/dados/reset', { method: 'POST', body: { confirmar: true } });
    const a = r.apagado;
    $('resultado-zerar').innerHTML = `<div class="resultado" role="status"><strong>Dados zerados.</strong>
      Apagados: ${a.lotes} lote(s), ${a.alunos} aluno(s), ${a.matriculas} matrícula(s), ${a.frequencias} frequência(s), ${a.notas} nota(s), ${a.conclusoes} conclusão(ões) e ${a.emissoes} emissão(ões).
      Credenciais e certificados revogados: <strong>${r.credenciaisRevogadas}</strong>.
      ${r.falhasNaRevogacao.length ? `<div style="color:var(--verm)">Não foi possível revogar: ${r.falhasNaRevogacao.map(esc).join('; ')}</div>` : ''}</div>`;
    cpfAberto = null;
    pintar($('detalhe'), '<div class="muda">Selecione um aluno para ver matrículas, frequência, histórico e emissões.</div>');
    aviso('Dados zerados.', 'ok');
  } catch (err) { aviso(err.message, 'erro'); } finally { $('zerar').disabled = false; $('zerar').textContent = 'Zerar dados'; }
  atualizar();
});

// ---------------------------------------------------------------------------
// Atualização periódica
// ---------------------------------------------------------------------------
let ocupado = false;
async function atualizar() {
  if (ocupado) return;
  ocupado = true;
  try {
    if (aba === 'alunos') { await carregarAlunos(); await carregarDetalhe(); config = await api('/dados/ge/config'); pintarChaves(); }
    else if (aba === 'emissoes') await carregarEmissoes();
    else { config = await api('/dados/ge/config'); pintarChaves(); }
  } catch (err) { /* servidor reiniciando: tenta de novo no próximo ciclo */ } finally { ocupado = false; }
}

(async function iniciar() {
  try {
    const cat = await api('/dados/catalogo');
    $('f-estado').innerHTML += cat.estados.map((e) => `<option value="${esc(e.cod)}">${esc(e.nome)}</option>`).join('');
  } catch (err) { aviso('Não foi possível falar com o servidor: ' + err.message, 'erro'); }
  await atualizar();
  setInterval(atualizar, 1500);
})();
