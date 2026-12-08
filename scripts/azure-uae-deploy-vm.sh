#!/usr/bin/env bash
# Deploy Edge Function source to the Azure UAE self-hosted Supabase VM.
#
# The web app is NOT served from this VM. www.ceenaix.com is the Vercel production
# deployment (see the Release workflow), and Caddy only proxies the Supabase API.
# Migrations are applied separately by scripts/azure-uae-apply-migrations.sh.
#
# Required env:
#   AZURE_UAE_HOST              VM public IP or DNS name
#   AZURE_UAE_SSH_KEY_PATH      Path to the private SSH key
#
# Optional env:
#   AZURE_UAE_USER              SSH user (default azureuser)
#   AZURE_UAE_SSH_PORT          SSH port (default 22)
#   AZURE_UAE_STACK_DIR         Remote Supabase stack dir (default /opt/supabase)
#   AZURE_UAE_SSH_STRICT_HOST_KEY_CHECKING  ssh StrictHostKeyChecking (default accept-new;
#                               CI uses "yes" with a pinned known_hosts)

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
HOST="${AZURE_UAE_HOST:-}"
USER_NAME="${AZURE_UAE_USER:-azureuser}"
SSH_KEY_PATH="${AZURE_UAE_SSH_KEY_PATH:-}"
SSH_PORT="${AZURE_UAE_SSH_PORT:-22}"
STACK_DIR="${AZURE_UAE_STACK_DIR:-/opt/supabase}"
SSH_STRICT="${AZURE_UAE_SSH_STRICT_HOST_KEY_CHECKING:-accept-new}"
REMOTE_TMP="/tmp/ceenaix-azure-uae-deploy"

if [[ -z "${HOST}" ]]; then
  echo "Missing required env: AZURE_UAE_HOST" >&2
  exit 1
fi

if [[ -z "${SSH_KEY_PATH}" ]]; then
  echo "Missing required env: AZURE_UAE_SSH_KEY_PATH" >&2
  exit 1
fi

require_cmd() {
  if ! command -v "$1" >/dev/null 2>&1; then
    echo "Missing required command: $1" >&2
    exit 1
  fi
}

require_cmd node
require_cmd tar
require_cmd ssh
require_cmd scp

tmp_dir="$(mktemp -d)"
cleanup() {
  rm -rf "${tmp_dir}"
}
trap cleanup EXIT

functions_archive="${tmp_dir}/functions.tgz"
function_file_list="${tmp_dir}/function-files.txt"

cd "${ROOT_DIR}"

node <<'NODE' > "${function_file_list}"
const { existsSync, readFileSync } = require('node:fs');
const manifest = JSON.parse(readFileSync('scripts/non-migration-deployables.manifest.json', 'utf8'));
// Functions import ../_shared/*, which is not a deployable of its own.
if (existsSync('supabase/functions/_shared')) {
  console.log('supabase/functions/_shared');
}
for (const deployable of manifest.deployables ?? []) {
  if (deployable.type === 'supabase-edge-function') {
    console.log(deployable.path);
  }
}
NODE

COPYFILE_DISABLE=1 tar -czf "${functions_archive}" -T "${function_file_list}"

ssh_base=(
  -i "${SSH_KEY_PATH}"
  -p "${SSH_PORT}"
  -o StrictHostKeyChecking="${SSH_STRICT}"
  -o BatchMode=yes
  -o ConnectTimeout=20
)
scp_base=(
  -i "${SSH_KEY_PATH}"
  -P "${SSH_PORT}"
  -o StrictHostKeyChecking="${SSH_STRICT}"
  -o BatchMode=yes
  -o ConnectTimeout=20
)
remote="${USER_NAME}@${HOST}"

echo "Uploading Edge Function source to ${remote}..."
ssh "${ssh_base[@]}" "${remote}" "mkdir -p '${REMOTE_TMP}'"
scp "${scp_base[@]}" "${functions_archive}" "${remote}:${REMOTE_TMP}/functions.tgz"

echo "Installing Edge Functions on ${remote}..."
ssh "${ssh_base[@]}" "${remote}" \
  "STACK_DIR='${STACK_DIR}' REMOTE_TMP='${REMOTE_TMP}' bash -s" <<'REMOTE'
set -euo pipefail

sudo mkdir -p "${STACK_DIR}/volumes/functions"

functions_tmp="${REMOTE_TMP}/functions"
rm -rf "${functions_tmp}"
mkdir -p "${functions_tmp}"
tar -xzf "${REMOTE_TMP}/functions.tgz" -C "${functions_tmp}"
sudo cp -R "${functions_tmp}/supabase/functions/." "${STACK_DIR}/volumes/functions/"

if command -v docker >/dev/null 2>&1 && [[ -f "${STACK_DIR}/docker-compose.yml" ]]; then
  cd "${STACK_DIR}"
  services="$(sudo docker compose -f docker-compose.yml -f docker-compose.override.yml ps --services 2>/dev/null || true)"
  if printf '%s\n' "${services}" | grep -qx 'functions'; then
    sudo docker compose -f docker-compose.yml -f docker-compose.override.yml restart functions
  elif printf '%s\n' "${services}" | grep -qx 'edge-runtime'; then
    sudo docker compose -f docker-compose.yml -f docker-compose.override.yml restart edge-runtime
  else
    echo "No functions/edge-runtime service found; restart it manually." >&2
    exit 1
  fi
fi

rm -rf "${REMOTE_TMP}"
REMOTE

echo "Azure UAE Edge Function deploy complete."
