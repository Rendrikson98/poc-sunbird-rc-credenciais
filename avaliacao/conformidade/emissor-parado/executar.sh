#!/usr/bin/env bash
# Emissor parado (A43): roda os 4 estados para a configuração A|B e gera a matriz.
# Uso: bash executar.sh <A|B> [--parar-em N]   (--parar-em N: simula Ctrl+C ao entrar no estado N, para testar o trap)
CFG="${1:?uso: executar.sh <A|B> [--parar-em N]}"; PARAR_EM=""
[ "$2" = "--parar-em" ] && PARAR_EM="$3"
case "$CFG" in A|B) ;; *) echo "config deve ser A ou B"; exit 2;; esac
AQUI="$(cd "$(dirname "$0")" && pwd)"
COMPOSE_DIR="$(cd "$AQUI/../../../../sunbird-rc-core" && pwd)"   # fora do repositório da POC
ENVF="$COMPOSE_DIR/.env"
# ENV_ORIGINAL: backup do .env original, útil quando a flag já está alterada antes de começar (config B).
if [ -n "$ENV_ORIGINAL" ]; then BKP="$ENV_ORIGINAL"; else BKP="$(mktemp)"; cp "$ENVF" "$BKP"; fi
dc() { (cd "$COMPOSE_DIR" && docker compose --profile oid4vc "$@"); }

espera_saude() {
  for _ in $(seq 1 60); do
    curl -fs -m3 localhost:3000/health >/dev/null && curl -fs -m3 localhost:3332/health >/dev/null && return 0
    sleep 3
  done
  echo "AVISO: credential/identity não responderam a tempo" >&2; return 1
}

LIMPO=0
limpar() {
  [ "$LIMPO" = 1 ] && return; LIMPO=1
  echo ">> limpeza: religando credential e identity"
  dc start credential identity
  if ! cmp -s "$BKP" "$ENVF" || [ "$CFG" = B ]; then
    echo ">> restaurando .env original"; cp "$BKP" "$ENVF"
    dc up -d --force-recreate credential   # recria com a flag original (STATUS_LIST_ENABLED=false)
  fi
  espera_saude
  [ -z "$ENV_ORIGINAL" ] && rm -f "$BKP"
  echo ">> estado final:"; dc ps -a credential identity
}
trap limpar EXIT
trap 'limpar; exit 130' INT TERM

if [ "$CFG" = B ]; then
  sed -i 's/^STATUS_LIST_ENABLED=.*/STATUS_LIST_ENABLED=true/' "$ENVF"
  dc up -d --force-recreate credential; espera_saude
fi
# A: não altera o .env (STATUS_LIST_ENABLED=false é o padrão da POC)

rm -rf "$AQUI/resultados/$CFG"; mkdir -p "$AQUI/resultados/$CFG"
estado() {
  echo "=== estado $1 ==="
  [ "$PARAR_EM" = "$1" ] && { echo ">> simulando Ctrl+C no estado $1"; kill -INT $$; sleep 5; }
  (cd "$AQUI" && node verificar-estado.mjs "$CFG" "$1") || echo "ERRO no estado $1"
}

espera_saude || exit 1
(cd "$AQUI" && node verificar-estado.mjs "$CFG" snapshot) || exit 1
estado 1
dc stop credential; estado 2
dc stop identity;   estado 3
estado 4            # mesmos serviços parados; verificador usa o cache
(cd "$AQUI" && node matriz.mjs "$CFG")
