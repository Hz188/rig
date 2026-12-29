#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PLUGIN_DIR="${HOME}/.gemini/config/plugins/heptabase-lens"
CFG_DIR="${HOME}/.config/heptabase-lens"
CFG_FILE="${CFG_DIR}/config.json"

chmod +x "${SCRIPT_DIR}/build.sh" "${SCRIPT_DIR}/bin/mcp-server.py" "${SCRIPT_DIR}/bin/lens_engine.py"

if [[ ! -f "${SCRIPT_DIR}/dist/app.html" ]]; then
  bash "${SCRIPT_DIR}/build.sh"
fi

mkdir -p "${PLUGIN_DIR}" "${CFG_DIR}"
if [[ ! -f "${CFG_FILE}" ]]; then
  cp "${SCRIPT_DIR}/config.example.json" "${CFG_FILE}"
  echo "Initialized default config -> ${CFG_FILE}"
fi

ln -sfn "${SCRIPT_DIR}/plugin.json" "${PLUGIN_DIR}/plugin.json"
ln -sfn "${SCRIPT_DIR}/mcp_config.json" "${PLUGIN_DIR}/mcp_config.json"
ln -sfn "${SCRIPT_DIR}/config.example.json" "${PLUGIN_DIR}/config.example.json"
ln -sfn "${SCRIPT_DIR}/assets" "${PLUGIN_DIR}/assets"
ln -sfn "${SCRIPT_DIR}/bin" "${PLUGIN_DIR}/bin"
ln -sfn "${SCRIPT_DIR}/dist" "${PLUGIN_DIR}/dist"

echo "Installed heptabase-lens MCP App plugin -> ${PLUGIN_DIR}"
