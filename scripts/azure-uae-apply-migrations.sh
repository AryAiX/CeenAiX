#!/usr/bin/env bash
# Apply CeenAiX schema/reference migrations to the Azure UAE self-hosted Postgres.
#
# Postgres is never exposed. psql runs INSIDE the supabase-db container on the VM,
# reached over SSH (docker exec as supabase_admin via the local socket). No DB
# password is needed, and the Supavisor pooler is not used (it requires a tenant id).
#
# Required env:
#   AZURE_UAE_SSH_TARGET        e.g. azureuser@<vm-ip>
#   AZURE_UAE_SSH_KEY_PATH      path to the private SSH key
#
# Optional env:
#   AZURE_UAE_SSH_PORT          SSH port (default 22)
#   PROD_DEMO_CLEANUP=true      ONLY for provisioning a fresh database (never production)
#
# Migration history lives in supabase_migrations.schema_migrations. Versions already
# recorded are skipped, so re-running is safe.

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SSH_TARGET="${AZURE_UAE_SSH_TARGET:-}"
SSH_KEY_PATH="${AZURE_UAE_SSH_KEY_PATH:-}"
SSH_PORT="${AZURE_UAE_SSH_PORT:-22}"

if [[ -z "${SSH_TARGET}" || -z "${SSH_KEY_PATH}" ]]; then
  echo "Missing required env: AZURE_UAE_SSH_TARGET and AZURE_UAE_SSH_KEY_PATH" >&2
  exit 1
fi

for cmd in python3 ssh; do
  if ! command -v "${cmd}" >/dev/null 2>&1; then
    echo "Missing required command: ${cmd}" >&2
    exit 1
  fi
done

# Run psql inside the supabase-db container. Callers redirect stdin explicitly so
# ssh does not swallow the surrounding loop's input.
remote_psql() {
  local quoted
  quoted="$(printf '%q ' "$@")"
  ssh -i "${SSH_KEY_PATH}" -p "${SSH_PORT}" -o StrictHostKeyChecking=accept-new \
    "${SSH_TARGET}" \
    "sudo docker exec -i supabase-db psql -U supabase_admin -d postgres -X -v ON_ERROR_STOP=1 ${quoted}"
}

# psql_exec -c "<sql>"          run one statement (stdin ignored)
# psql_exec -Atq -c "<sql>"     query with tuple output
# psql_exec -f <local file>     stream a local SQL file to the database
psql_exec() {
  if [[ "${1:-}" == "-f" ]]; then
    local file="$2"
    shift 2
    remote_psql "$@" -f - < "${file}"
  else
    remote_psql "$@" < /dev/null
  fi
}

psql_migration_applied() {
  local version="$1"
  [[ "$(psql_exec -Atq -c "select 1 from supabase_migrations.schema_migrations where version = '${version}' limit 1;")" == "1" ]]
}

psql_mark_applied() {
  local version="$1" name="$2"
  local escaped_name
  escaped_name="${name//\'/\'\'}"
  psql_exec -c "insert into supabase_migrations.schema_migrations(version, name, statements) values ('${version}', '${escaped_name}', array[]::text[]) on conflict (version) do nothing;"
}

cd "${ROOT_DIR}"

migration_plan="$(mktemp)"
trap 'rm -f "${migration_plan}"' EXIT

psql_exec -c "create schema if not exists supabase_migrations; create table if not exists supabase_migrations.schema_migrations(version text primary key, statements text[] not null default '{}', name text);"

python3 - "${ROOT_DIR}" > "${migration_plan}" <<'PYEOF'
import sys
from pathlib import Path

root = Path(sys.argv[1])
demo_versions = set()
for raw_line in (root / "scripts/prod-demo-migrations.txt").read_text().splitlines():
    line = raw_line.split("#", 1)[0].strip()
    if line.isdigit() and len(line) == 14:
        demo_versions.add(line)

repair_versions = {"20260413120000", "20260413120100", "20260413120200"}
# These extend demo portal data, but on a fresh database they also create schema that
# later canonical migrations depend on. Apply them; the demo cleanup below removes rows.
schema_required_seed_versions = {"20260504000000", "20260510000000"}
skip_versions = (demo_versions | repair_versions) - schema_required_seed_versions

for path in sorted((root / "supabase/migrations").glob("*.sql")):
    version, _, rest = path.name.partition("_")
    if not (version.isdigit() and len(version) == 14):
        continue
    name = rest.removesuffix(".sql")
    action = "mark" if version in skip_versions else "apply"
    print("|".join([version, name, action, str(path)]))
PYEOF

echo "=== Apply canonical migrations (skip demo/repair versions) ==="
while IFS='|' read -r version name action path; do
  if psql_migration_applied "${version}"; then
    echo "Skipping already-applied migration ${version}_${name}"
    continue
  fi

  if [[ "${action}" == "mark" ]]; then
    echo "Marking migration ${version}_${name} as applied on Azure UAE..."
    psql_mark_applied "${version}" "${name}"
    continue
  fi

  echo "Applying migration ${version}_${name}..."
  psql_exec -f "${path}"
  psql_mark_applied "${version}" "${name}"
done < "${migration_plan}"

echo "=== Remove demo rows (only on a fresh database) ==="
if [[ "${PROD_DEMO_CLEANUP:-}" == "true" ]]; then
  psql_exec -f "${ROOT_DIR}/scripts/prod-demo-cleanup.sql"
else
  echo "Skipped: set PROD_DEMO_CLEANUP=true only when provisioning a fresh database."
fi

echo "Azure UAE migration sync complete."
