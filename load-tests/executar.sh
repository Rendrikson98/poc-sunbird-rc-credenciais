#!/usr/bin/env bash
# executar.sh — UMA execução: monitor em segundo plano + k6 + log.
#   bash executar.sh <cenario> <perfil> [VAR=valor ...]       ex.: bash executar.sh g5 carga DURACAO=10m
# Monitor: resultados/monitor-<cenario>-<perfil>-<ts>.csv; k6: resultados/<cenario>-<perfil>-<ts>.log (+ .json/.txt do resumo).
# Devolve o código do k6 (99 = threshold violado). O monitor é sempre desligado ao terminar.
cd "$(dirname "$0")" || exit 2
if [ $# -lt 2 ] || [ ! -f "cenarios/$1.js" ]; then echo "uso: bash executar.sh <cenario> <perfil> [VAR=valor ...] (cenarios/<cenario>.js tem de existir)" >&2; exit 2; fi
cen=$1; perfil=$2; shift 2
for v in "$@"; do case "$v" in *=*) ;; *) echo "argumento inválido (esperado VAR=valor): $v" >&2; exit 2;; esac; done
K6=$(command -v k6) || K6="/c/Program Files/k6/k6.exe"
[ -x "$K6" ] || { echo "k6 não encontrado" >&2; exit 2; }
mkdir -p resultados
ts=$(date +%Y-%m-%dT%H-%M-%S)
log="resultados/$cen-$perfil-$ts.log"

mon=
parar_monitor() {
  [ -n "$mon" ] || return 0
  kill "$mon" 2>/dev/null
  sleep 1
  kill -9 "$mon" 2>/dev/null
  mon=
}
trap parar_monitor EXIT
trap 'exit 130' INT TERM

node monitor/coletar.mjs --rotulo "$cen-$perfil" >/dev/null 2>&1 &
mon=$!
sleep 6   # algumas amostras de base (sistema ocioso) antes da carga

inicio=$(date +%s)
echo "[$(date +%T)] k6 $cen $perfil $*" | tee "$log"
env PERFIL="$perfil" "$@" "$K6" run "cenarios/$cen.js" 2>&1 | tee -a "$log"
rc=${PIPESTATUS[0]}

sleep 6   # amostras de recuperação (memória após a carga)
parar_monitor
echo "RESULTADO $cen $perfil codigo=$rc duracao=$(( $(date +%s) - inicio ))s log=$log" | tee -a "$log"
exit "$rc"
