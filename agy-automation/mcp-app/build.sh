#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
UI_DIR="${SCRIPT_DIR}/ui-src"
DIST_DIR="${SCRIPT_DIR}/dist"

mkdir -p "${DIST_DIR}"

if [[ ! -d "${UI_DIR}/node_modules" ]]; then
  npm --prefix "${UI_DIR}" install --no-audit --no-fund
fi

BUNDLE_JS="${DIST_DIR}/app.bundle.js"
"${UI_DIR}/node_modules/.bin/esbuild" "${UI_DIR}/app.ts" \
  --bundle \
  --format=esm \
  --target=es2020 \
  --minify \
  --outfile="${BUNDLE_JS}"

python3 - "${UI_DIR}/template.html" "${BUNDLE_JS}" "${DIST_DIR}/app.html" <<'PY'
import sys
from pathlib import Path

tpl = Path(sys.argv[1]).read_text(encoding="utf-8")
js = Path(sys.argv[2]).read_text(encoding="utf-8")
out = Path(sys.argv[3])

marker = "<!-- INLINE_APP_JS -->"
assert marker in tpl, f"Missing marker {marker} in template.html"
safe_js = js.replace("</script>", "<\\/script>")
html = tpl.replace(marker, f'<script type="module">\n{safe_js}\n</script>', 1)
out.write_text(html, encoding="utf-8")
print(f"Built {out} ({len(html):,} bytes)")
PY

rm -f "${BUNDLE_JS}"
