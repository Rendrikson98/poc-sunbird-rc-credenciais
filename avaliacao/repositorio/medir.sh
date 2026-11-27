#!/usr/bin/env bash
# Mede SLOC (cloc), complexidade (lizard), diff do Sunbird e histórico do POC.
# Uso: bash medir.sh   (gera tudo em resultados/)
set -euo pipefail
cd "$(dirname "$0")"
RAIZ=$(git rev-parse --show-toplevel)
SB=$(cd "$RAIZ/../sunbird-rc-core" && pwd)
R=$PWD/resultados; mkdir -p "$R"
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT

CLOC=$(command -v cloc || true)
[ -n "$CLOC" ] || CLOC=/c/Users/rendr_eetxetv/AppData/Local/Microsoft/WinGet/Packages/AlDanial.Cloc_Microsoft.Winget.Source_8wekyb3d8bbwe/cloc.exe

# --- listas de arquivos (caminhos relativos a cada raiz) ---
# POC: código e marcação; fora terceiros, imagens, CSV de exemplo, READMEs e .gitignore
git -C "$RAIZ" ls-files credential-ui gestao-escolar \
  | grep -E '\.(js|mjs|html|json)$' \
  | grep -v -x -e credential-ui/jsQR.js -e credential-ui/qrcode-generator.js \
      -e gestao-escolar/comum/jsQR.js -e gestao-escolar/comum/qrcode-generator.js \
  | grep -v '^gestao-escolar/exemplos/' > "$T/poc.txt"
# Sunbird: src/** e prisma/** (só .ts e .prisma; migrações .sql/.toml ficam de fora)
for s in identity-service credential-schema credentials-service oid4vc-service; do
  git -C "$SB" ls-files "services/$s/src" "services/$s/prisma"
done | grep -E '\.(ts|prisma)$' \
  | grep -v -e '\.spec\.ts$' -e '/test/' -e '/__tests__/' -e node_modules -e '/dist/' > "$T/sb.txt"

# --- SLOC: --skip-uniqueness para não descartar arquivos de conteúdo idêntico ---
(cd "$RAIZ" && "$CLOC" --by-file --csv --skip-uniqueness --list-file="$T/poc.txt" --report-file="$T/cloc-poc.csv" >/dev/null)
(cd "$SB"   && "$CLOC" --by-file --csv --skip-uniqueness --list-file="$T/sb.txt"  --report-file="$T/cloc-sb.csv"  >/dev/null)
node consolidar.mjs sloc "$T/cloc-poc.csv" "$T/cloc-sb.csv" "$RAIZ"

# --- complexidade (lizard lê .mjs nativamente; sem workaround) ---
imperativos() { awk -F, -v c="$1" 'NR>1 && $1==c && $NF=="imperativo"{print $3}' "$R/sloc-por-arquivo.csv"; }
imperativos POC     | (cd "$RAIZ" && xargs python -m lizard --csv > "$T/liz-poc.csv")
imperativos SUNBIRD | (cd "$SB"   && xargs python -m lizard --csv > "$T/liz-sb.csv")
node consolidar.mjs complexidade "$T/liz-poc.csv" "$T/liz-sb.csv"
node estatisticas.mjs --autoteste
node estatisticas.mjs > /dev/null

# --- diff do Sunbird e histórico do POC ---
node consolidar.mjs sunbird "$SB"
node consolidar.mjs historico
echo "Resultados em $R"
