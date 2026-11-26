// fluxo.js — métricas por fluxo (D08): Trend do tempo do fluxo inteiro e Rate de sucesso.
// criarFluxo() cria métricas: chame no escopo global (init) do script.
import { Trend, Rate } from 'k6/metrics';

export function criarFluxo(id) {
  const ms = new Trend(`fluxo_${id}_ms`, true);
  const ok = new Rate(`fluxo_${id}_ok`);
  return {
    id,
    // Roda fn (pode ser async), mede o tempo e registra sucesso/falha. Não relança o erro:
    // devolve { ok, valor, erro } para o cenário decidir (ex.: check/console.error).
    async executar(fn) {
      const t0 = Date.now();
      try {
        const valor = await fn();
        ms.add(Date.now() - t0); ok.add(true);
        return { ok: true, valor };
      } catch (erro) {
        ms.add(Date.now() - t0); ok.add(false);
        return { ok: false, erro };
      }
    },
  };
}
