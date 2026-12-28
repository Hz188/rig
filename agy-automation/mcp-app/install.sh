#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PLUGIN_DIR="${HOME}/.gemini/config/plugins/agy-automation"

if [[ ! -f "${SCRIPT_DIR}/dist/app.html" ]]; then
  bash "${SCRIPT_DIR}/build.sh"
fi

mkdir -p "${PLUGIN_DIR}"
ln -sfn "${SCRIPT_DIR}/plugin.json" "${PLUGIN_DIR}/plugin.json"
ln -sfn "${SCRIPT_DIR}/mcp_config.json" "${PLUGIN_DIR}/mcp_config.json"
ln -sfn "${SCRIPT_DIR}/assets" "${PLUGIN_DIR}/assets"
ln -sfn "${SCRIPT_DIR}/bin" "${PLUGIN_DIR}/bin"
ln -sfn "${SCRIPT_DIR}/dist" "${PLUGIN_DIR}/dist"

echo "Installed agy-automation MCP App plugin -> ${PLUGIN_DIR}"
