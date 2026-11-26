// ge.js — apoio aos cenários da gestão escolar (G1..G5): lote de certificados e espera da fila.
// Funções novas; nada aqui altera a lib existente (DG01).
import { sleep } from 'k6';
import { get, post, GE_URL } from './http.js';
import { consultaGe } from './emissor.js';

/** Registra só os 3 primeiros erros de cada VU, para o estresse não inundar o log. */
let _erros = 0;
export function registrarErro(nome, r) {
  if (!r.ok && _erros++ < 3) console.error(`${nome}: ${r.erro && r.erro.message}`);
  return r;
}

/**
 * Última matrícula elegível ao certificado: a fila de emissão é FIFO e segue a ordem das matrículas, então
 * quando ela aparece emitida em /jornada/consulta todas as anteriores passaram (DF12: evita GET /emissoes em laço).
 * Devolve { cpf, nascimento } ou lança erro se não há elegível.
 */
export function sentinelaCertificado(concluintes) {
  for (let i = concluintes.length - 1; i >= 0; i--) {
    const c = concluintes[i];
    const aluno = get(`${GE_URL}/dados/ge/alunos/${c.cpf}`, { name: 'ge_aluno' });
    if ((aluno.matriculas || []).some((m) => m.elegivelCertificado)) return { cpf: c.cpf, nascimento: c.nascimento };
  }
  throw new Error('Nenhum concluinte elegível ao certificado: rode seed/ge-seed.mjs de novo.');
}

/** Nº de matrículas aguardando certificado (rota barata: GET /dados/ge/config). */
export const elegiveisCertificado = () => get(`${GE_URL}/dados/ge/config`, { name: 'ge_config' }).aguardando.certificado;

/** Dispara o lote de certificados (POST /dados/ge/emissoes/lote). Devolve { lote, total, ids }. */
export const dispararLoteCertificado = () =>
  post(`${GE_URL}/dados/ge/emissoes/lote`, { tipo: 'certificado' }, { name: 'ge_lote_certificado', ok: [202] });

/** Uma consulta cara (DF12) a GET /dados/ge/emissoes: só { contagem, processando }. Usar raramente. */
export const estadoFila = () => {
  const r = get(`${GE_URL}/dados/ge/emissoes?tipo=certificado&pagina=1&porPagina=10`, { name: 'ge_emissoes_estado' });
  return { contagem: r.contagem, processando: r.processando };
};

const emitido = (s) => consultaGe(s.cpf, s.nascimento).itens.some((i) => i.tipo === 'certificado');

/**
 * Espera a fila de certificados esvaziar. Acompanha a sentinela (barato) a cada `intervalo` s (1); a cada `verificarCada` s
 * olha também o estado da fila (caro) para não esperar para sempre se a sentinela falhou. `limiteS` encerra antes.
 * Devolve { terminou, segundos, contagem }.
 */
export function esperarFila(sentinela, { intervalo = 1, verificarCada = 60, limiteS = Infinity } = {}) {
  const t0 = Date.now();
  let ultimaVerificacao = t0;
  for (;;) {
    const seg = (Date.now() - t0) / 1000;
    if (emitido(sentinela)) {
      const e = estadoFila();
      if (!e.processando) return { terminou: true, segundos: (Date.now() - t0) / 1000, contagem: e.contagem };
    } else if (Date.now() - ultimaVerificacao > verificarCada * 1000) {
      ultimaVerificacao = Date.now();
      const e = estadoFila();
      if (!e.processando) return { terminou: true, segundos: (Date.now() - t0) / 1000, contagem: e.contagem };
    }
    if (seg >= limiteS) return { terminou: false, segundos: seg, contagem: estadoFila().contagem };
    sleep(intervalo);
  }
}
