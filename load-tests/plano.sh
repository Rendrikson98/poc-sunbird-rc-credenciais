#!/usr/bin/env bash
# plano.sh — executa o plano L03 (DECISOES.md) sem supervisão, blocos A→E, uma execução por vez.
#   bash plano.sh            todos os blocos        bash plano.sh A C     só A e C (sempre na ordem A→E)
#   PLANO_ENSAIO=1 bash plano.sh [blocos]   imprime os passos sem executar nada
#   PAUSA=30   segundos entre execuções (padrão 30)      G5_PICO_DURACAO=40m   patamar do G5 pico (cobrir o lote de 20.000)
# Log: resultados/plano-<ts>.log (início/fim/código/duração de cada seed e execução; tamanho do db.json após cada seed).
# Uma execução que falha (código != 0, inclusive threshold violado = 99) é registrada e o plano continua.
# Se um seed falha, as execuções que dependem dele são puladas (PULADO) até o próximo seed.
cd "$(dirname "$0")" || exit 2
ENSAIO=${PLANO_ENSAIO:-0}; PAUSA=${PAUSA:-30}; G5_PICO_DURACAO=${G5_PICO_DURACAO:-40m}
BLOCOS=${*:-A B C D E}; BLOCOS=$(echo "$BLOCOS" | tr 'a-e' 'A-E')
for b in $BLOCOS; do case "$b" in A|B|C|D|E) ;; *) echo "bloco inválido: $b (use A..E)" >&2; exit 2;; esac; done
DB="../gestao-escolar/dados/db.json"
mkdir -p resultados
LOG="resultados/plano-$(date +%Y-%m-%dT%H-%M-%S).log"
[ "$ENSAIO" = 1 ] && LOG=/dev/null
msg() { echo "[$(date '+%F %T')] $*" | tee -a "$LOG"; }

SEED_OK=1; N_OK=0; FALHAS=()
semear() { # semear <descricao> <comando node...>
  local desc=$1; shift
  if [ "$ENSAIO" = 1 ]; then echo "  SEED  $desc: $*"; return; fi
  msg "SEED INICIO $desc: $*"
  local t0=$(date +%s) out; out=$(mktemp)
  "$@" >"$out" 2>&1; local rc=$?
  local mb=NA; [ -f "$DB" ] && mb=$(awk -v b="$(stat -c %s "$DB")" 'BEGIN{printf "%.1f", b/1048576}')
  msg "SEED FIM $desc codigo=$rc duracao=$(( $(date +%s) - t0 ))s db.json=${mb}MB"
  [ $rc -ne 0 ] && { tail -n 5 "$out" | while IFS= read -r l; do msg "  seed: $l"; done; SEED_OK=0; FALHAS+=("seed $desc"); } || SEED_OK=1
  rm -f "$out"
}
rodar() { # rodar <cenario> <perfil> [VAR=valor ...]
  local nome="$1 $2 ${*:3}"
  if [ "$ENSAIO" = 1 ]; then echo "  RODAR $nome  (pausa ${PAUSA}s)"; return; fi
  if [ $SEED_OK -ne 1 ]; then msg "PULADO $nome (seed anterior falhou)"; FALHAS+=("$nome (pulado)"); return; fi
  msg "EXEC INICIO $nome"
  local t0=$(date +%s) out; out=$(mktemp)
  bash executar.sh "$@" >"$out" 2>&1; local rc=$?
  msg "EXEC FIM $nome codigo=$rc duracao=$(( $(date +%s) - t0 ))s ($(tail -n 1 "$out"))"
  [ $rc -eq 0 ] && N_OK=$((N_OK+1)) || FALHAS+=("$nome codigo=$rc")
  rm -f "$out"
  sleep "$PAUSA"
}

GE5="node seed/ge-seed.mjs --alunos 5000 --concluintes 5000 --emitir-escolar"
GE20="node seed/ge-seed.mjs --alunos 20000 --concluintes 20000 --emitir-escolar"
DPI="node seed/dpi-seed.mjs --alunos 2000"

bloco_A() { semear "GE 5.000/5.000" $GE5
  rodar g1 carga; rodar g3 carga; rodar g2 carga   # G2 consome os concluintes
  rodar g4 carga; rodar g4 pico; rodar g4 estresse # G4 depois do G2 (reusa os certificados)
  rodar g1 estresse; rodar g3 estresse; }
bloco_B() { semear "GE 5.000/5.000 (G5 consome os concluintes)" $GE5
  rodar g5 carga DURACAO=10m; }                     # 1 min de subida + 10 min cobrem o lote de 5.000 (~8-9 min)
bloco_C() { semear "DPI 2.000 alunos" $DPI
  rodar u1 carga; rodar u1 pico; rodar u1 estresse
  rodar u2 carga; rodar u2 pico; rodar u3 carga; rodar u3 pico
  rodar u4 carga; rodar u4 pico; rodar u4 estresse; }
bloco_D() { semear "GE 20.000/20.000" $GE20
  rodar g1 pico; rodar g3 pico; rodar g2 pico      # G2 pico consome os concluintes
  semear "GE 20.000/20.000 (para o G5)" $GE20
  rodar g5 pico DURACAO="$G5_PICO_DURACAO"; }
bloco_E() { semear "GE 5.000/5.000" $GE5; semear "DPI 2.000 alunos" $DPI
  rodar m1 pico LOTE=5000                          # DURACAO padrão do M1 = 10m (lib/duracao-padrao.js)
  rodar m2 soak; }

T0=$(date +%s)
msg "PLANO INICIO blocos: $BLOCOS (pausa ${PAUSA}s)"
for b in A B C D E; do
  case " $BLOCOS " in *" $b "*) ;; *) continue;; esac
  [ "$ENSAIO" = 1 ] && echo "BLOCO $b" || msg "BLOCO $b INICIO"
  bt=$(date +%s); "bloco_$b"
  [ "$ENSAIO" = 1 ] || msg "BLOCO $b FIM duracao=$(( ($(date +%s) - bt) / 60 )) min"
done
[ "$ENSAIO" = 1 ] && exit 0
msg "PLANO FIM duracao=$(( ($(date +%s) - T0) / 60 )) min; execucoes ok: $N_OK; problemas: ${#FALHAS[@]}"
for f in "${FALHAS[@]}"; do msg "  PROBLEMA: $f"; done
[ ${#FALHAS[@]} -eq 0 ]
