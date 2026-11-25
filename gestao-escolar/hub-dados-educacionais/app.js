/* Hub de dados educacionais — envio de planilhas pelas secretarias estaduais (mock da PoC). */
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
  toastTimer = setTimeout(() => { t.className = 'toast ' + (tipo || ''); }, 4000);
}

const fmtHora = (iso) => new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'medium' });
const NOME_TIPO = { matricula: 'Matrícula', frequencia: 'Frequência', notas: 'Notas', concluintes: 'Concluintes' };

// ---------------------------------------------------------------------------
// Acesso simulado
// ---------------------------------------------------------------------------
let catalogo = null;
let tipos = null;
const CHAVE = 'gp-secretario';
const secretario = () => { try { return JSON.parse(sessionStorage.getItem(CHAVE)); } catch (_) { return null; } };

function entrar() {
  const s = secretario();
  const estado = catalogo.estados.find((e) => e.cod === s.estado);
  $('acesso').classList.add('oculto');
  $('app').classList.remove('oculto');
  $('cab-nome').textContent = s.nome;
  $('cab-estado').textContent = `Secretaria de Estado — ${estado ? estado.nome : s.estado}`;
  carregarLotes();
}

$('form-acesso').addEventListener('submit', (e) => {
  e.preventDefault();
  sessionStorage.setItem(CHAVE, JSON.stringify({ nome: $('nome').value.trim(), estado: $('estado').value }));
  entrar();
});
$('sair').addEventListener('click', () => { sessionStorage.removeItem(CHAVE); location.reload(); });

// ---------------------------------------------------------------------------
// Abas
// ---------------------------------------------------------------------------
document.querySelector('nav').addEventListener('click', (e) => {
  const b = e.target.closest('[data-aba]');
  if (!b) return;
  for (const x of document.querySelectorAll('nav [data-aba]')) x.setAttribute('aria-selected', String(x === b));
  for (const s of document.querySelectorAll('main > section')) s.classList.toggle('oculto', s.id !== 'aba-' + b.dataset.aba);
  if (b.dataset.aba === 'lotes') carregarLotes();
});

// ---------------------------------------------------------------------------
// Enviar planilha
// ---------------------------------------------------------------------------
function descreverTipo() {
  const t = tipos[$('tipo').value];
  $('dica-tipo').innerHTML = `<strong>Colunas obrigatórias:</strong><div class="colunas">${t.colunas.map((c) => `<span>${esc(c)}</span>`).join('')}</div>
    <div class="muda" style="margin-top:6px">${DICAS[$('tipo').value]}</div>`;
}
const DICAS = {
  matricula: 'Uma linha por matrícula. <span class="mono">situacao</span>: ativa, transferida, cancelada ou concluida. A matrícula é identificada por CPF + escola + turma; o número da matrícula é gerado pelo Módulo de Credenciais.',
  frequencia: 'Planilha anual: uma linha por matrícula e ano letivo. Reenviar corrige os valores.',
  notas: 'Pode ser enviada e atualizada a qualquer momento, inclusive de forma parcial. Uma linha por matrícula e disciplina; vale a nota mais recente.',
  concluintes: 'Uma linha por matrícula que concluiu o ano letivo. A matrícula precisa já ter sido enviada.',
};

$('tipo').addEventListener('change', descreverTipo);
$('arquivo').addEventListener('change', () => {
  const f = $('arquivo').files[0];
  $('nome-arquivo').textContent = f ? `${f.name} (${(f.size / 1024).toFixed(1)} KB)` : '';
  $('enviar').disabled = !f;
});

$('enviar').addEventListener('click', async () => {
  const f = $('arquivo').files[0];
  if (!f) return;
  const s = secretario();
  $('enviar').disabled = true; $('enviar').textContent = 'Enviando…';
  try {
    const lote = await api('/dados/gp/lotes', { method: 'POST', body: { tipo: $('tipo').value, arquivo: f.name, csv: await f.text(), secretario: s.nome, estado: s.estado } });
    mostrarResultado(lote);
    aviso(lote.status === 'recusado' ? 'Lote recusado.' : 'Lote processado.', lote.status === 'recusado' ? 'erro' : 'ok');
    $('arquivo').value = ''; $('nome-arquivo').textContent = '';
  } catch (err) {
    aviso(err.message, 'erro');
    $('enviar').disabled = false;
  } finally {
    $('enviar').textContent = 'Enviar planilha';
  }
});

function tabelaRejeicoes(rej) {
  if (!rej || !rej.length) return '';
  return `<div class="rejeicoes"><table><thead><tr><th>Linha</th><th>Motivo da rejeição</th></tr></thead><tbody>${rej.map((r) => `<tr><td>${r.linha}</td><td>${esc(r.motivo)}</td></tr>`).join('')}</tbody></table></div>`;
}

function mostrarResultado(l) {
  const ruim = l.status === 'recusado' || l.status === 'rejeitado';
  const classe = ruim ? 'ruim' : l.status === 'parcial' ? 'parcial' : '';
  const titulo = l.status === 'recusado' ? 'Lote recusado' : l.status === 'rejeitado' ? 'Todas as linhas foram rejeitadas' : l.status === 'parcial' ? 'Lote processado com rejeições' : 'Lote processado';
  const det = l.detalhes || {};
  const extras = [];
  if (det.matriculasNovas) extras.push(`${det.matriculasNovas} matrícula(s) nova(s)`);
  if (det.matriculasAtualizadas) extras.push(`${det.matriculasAtualizadas} atualizada(s)`);
  if (det.conclusoesRegistradas) extras.push(`${det.conclusoesRegistradas} conclusão(ões) registrada(s)`);
  const auto = l.emissaoAutomatica
    ? `<div style="margin-top:8px"><strong>Geração automática ligada:</strong> o Módulo de Credenciais iniciou a emissão de ${l.emissaoAutomatica.total} ${l.emissaoAutomatica.tipo === 'escolar' ? 'Credencial(is) Escolar(es)' : 'Certificado(s) de Conclusão'}. <a href="/modulo-credenciais/">Acompanhar</a></div>`
    : '';
  $('resultado').innerHTML = `
    <div class="resultado ${classe}" role="status">
      <h3>${titulo} — ${esc(NOME_TIPO[l.tipo])} (lote ${l.id})</h3>
      ${l.motivo ? `<div>${esc(l.motivo)}</div>` : ''}
      <div class="contagens"><div><b>${l.lidas}</b>lidas</div><div><b>${l.aceitas}</b>aceitas</div><div><b>${l.rejeitadas}</b>rejeitadas</div></div>
      ${extras.length ? `<div class="muda">${extras.join(' · ')}</div>` : ''}
      ${tabelaRejeicoes(l.rejeicoes)}
      ${auto}
    </div>`;
}

// ---------------------------------------------------------------------------
// Lotes
// ---------------------------------------------------------------------------
async function carregarLotes() {
  try {
    const lotes = await api('/dados/gp/lotes');
    $('lista-lotes').innerHTML = lotes.map((l) => `
      <tr>
        <td>${l.id}</td><td>${esc(fmtHora(l.em))}</td><td>${esc(NOME_TIPO[l.tipo])}</td>
        <td class="mono">${esc(l.arquivo)}</td><td>${esc(l.secretario)} (${esc(l.estado || '—')})</td>
        <td><span class="selo ${esc(l.status)}">${esc({ ok: 'processado', parcial: 'com rejeições', rejeitado: 'rejeitado', recusado: 'recusado' }[l.status])}</span>
          ${l.motivo ? `<div class="muda" style="font-size:12px">${esc(l.motivo)}</div>` : ''}
          ${l.rejeicoes && l.rejeicoes.length ? `<details><summary>Ver rejeições</summary>${tabelaRejeicoes(l.rejeicoes)}</details>` : ''}</td>
        <td class="num">${l.lidas}</td><td class="num">${l.aceitas}</td><td class="num">${l.rejeitadas}</td>
      </tr>`).join('') || '<tr><td colspan="9" class="muda">Nenhum lote enviado ainda.</td></tr>';
  } catch (err) { aviso(err.message, 'erro'); }
}
$('atualizar-lotes').addEventListener('click', carregarLotes);

// ---------------------------------------------------------------------------
// Catálogo
// ---------------------------------------------------------------------------
function desenharCatalogo() {
  $('cat-escolas').innerHTML = catalogo.estados.map((uf) => {
    const escolas = catalogo.escolas.filter((e) => e.uf === uf.cod);
    return `<li style="background:#f6faf7;cursor:default"><strong>${esc(uf.nome)}</strong> <span class="mono muda">${esc(uf.cod)}</span></li>` +
      escolas.map((e) => {
        const mun = catalogo.municipios.find((m) => m.cod === e.municipio);
        return `<li data-escola="${esc(e.cod)}"><div><span class="mono">${esc(e.cod)}</span> ${esc(e.nome)}</div><div class="muda" style="font-size:12px">${esc(mun.nome)} · ${e.etapas.map((x) => (x === 'EF' ? 'Fundamental' : 'Médio')).join(' e ')}</div></li>`;
      }).join('');
  }).join('');
  $('cat-disciplinas').innerHTML = Object.entries(catalogo.disciplinas).map(([et, lista]) =>
    `<p style="margin:4px 0"><strong>${et === 'EF' ? 'Ensino Fundamental' : 'Ensino Médio'}:</strong> ${lista.map(esc).join(', ')}.</p>`).join('');
}
$('cat-escolas').addEventListener('click', (e) => {
  const li = e.target.closest('li[data-escola]');
  if (!li) return;
  for (const x of $('cat-escolas').querySelectorAll('li')) x.classList.toggle('ativo', x === li);
  const escola = catalogo.escolas.find((x) => x.cod === li.dataset.escola);
  $('cat-titulo').textContent = `Turmas — ${escola.nome} (${escola.cod})`;
  $('cat-turmas').innerHTML = catalogo.turmas.filter((t) => t.escola === escola.cod).map((t) =>
    `<tr><td class="mono">${esc(t.cod)}</td><td>${esc(t.nome)}</td><td>${t.etapa === 'EF' ? 'Fundamental' : 'Médio'}</td><td>${esc(t.turnoNome)}</td></tr>`).join('');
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
    $('resultado-zerar').innerHTML = `<div class="resultado" role="status"><h3>Dados zerados</h3>
      <div>Apagados: ${a.lotes} lote(s), ${a.alunos} aluno(s), ${a.matriculas} matrícula(s), ${a.frequencias} frequência(s), ${a.notas} nota(s), ${a.conclusoes} conclusão(ões) e ${a.emissoes} emissão(ões).</div>
      <div>Credenciais e certificados revogados: <strong>${r.credenciaisRevogadas}</strong>.</div>
      ${r.falhasNaRevogacao.length ? `<div style="color:var(--vermelho)">Não foi possível revogar: ${r.falhasNaRevogacao.map(esc).join('; ')}</div>` : ''}</div>`;
    aviso('Dados zerados.', 'ok');
    $('resultado').innerHTML = '';
  } catch (err) { aviso(err.message, 'erro'); } finally { $('zerar').disabled = false; $('zerar').textContent = 'Zerar dados'; }
});

// ---------------------------------------------------------------------------
// Início
// ---------------------------------------------------------------------------
(async function iniciar() {
  try {
    [catalogo, tipos] = await Promise.all([api('/dados/catalogo'), api('/dados/gp/tipos')]);
  } catch (err) {
    document.body.innerHTML = `<p style="padding:30px">Não foi possível falar com o servidor: ${esc(err.message)}</p>`;
    return;
  }
  $('estado').innerHTML = catalogo.estados.map((e) => `<option value="${esc(e.cod)}">${esc(e.nome)}</option>`).join('');
  $('tipo').innerHTML = Object.keys(tipos).map((t) => `<option value="${t}">${esc(NOME_TIPO[t])}</option>`).join('');
  descreverTipo();
  desenharCatalogo();
  if (secretario()) entrar();
})();
