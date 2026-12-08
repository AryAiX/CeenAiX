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
#   AZURE_UAE_SSH_PORT                       SSH port (default 22)
#   AZURE_UAE_SSH_STRICT_HOST_KEY_CHECKING   ssh StrictHostKeyChecking (default accept-new;
#                                            CI uses "yes" with a pinned known_hosts)
#   AZURE_UAE_MIGRATIONS_DRY_RUN=true        print the plan and exit without writing
#   AZURE_UAE_FRESH_DATABASE=true            allow applying with empty history (new database only)
#   PROD_DEMO_CLEANUP=true                   ONLY for provisioning a fresh database (never production)
#
# History lives in supabase_migrations.schema_migrations. A migration counts as applied
# when its version OR its name is recorded: production history imported from Supabase
# Cloud holds Management API apply-time versions (e.g. 20260608020655) with the repo
# migration name, so a version-only check would replay already-applied migrations.
# Each migration and its history row commit in one transaction.

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SSH_TARGET="${AZURE_UAE_SSH_TARGET:-}"
SSH_KEY_PATH="${AZURE_UAE_SSH_KEY_PATH:-}"
SSH_PORT="${AZURE_UAE_SSH_PORT:-22}"
SSH_STRICT="${AZURE_UAE_SSH_STRICT_HOST_KEY_CHECKING:-accept-new}"
DRY_RUN="${AZURE_UAE_MIGRATIONS_DRY_RUN:-false}"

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
  ssh -i "${SSH_KEY_PATH}" -p "${SSH_PORT}" -o StrictHostKeyChecking="${SSH_STRICT}" -o BatchMode=yes -o ConnectTimeout=20 \
    "${SSH_TARGET}" \
    "sudo docker exec -i supabase-db psql -U supabase_admin -d postgres -X -v ON_ERROR_STOP=1 ${quoted}"
}

history_insert_sql() {
  local version="$1" name="$2"
  printf "insert into supabase_migrations.schema_migrations(version, name, statements) values ('%s', '%s', array[]::text[]) on conflict (version) do nothing;\n" \
    "${version}" "${name//\'/\'\'}"
}

cd "${ROOT_DIR}"

work_dir="$(mktemp -d)"
trap 'rm -rf "${work_dir}"' EXIT
recorded="${work_dir}/recorded.txt"
migration_plan="${work_dir}/plan.txt"

if [[ "${DRY_RUN}" != "true" ]]; then
  remote_psql -c "create schema if not exists supabase_migrations; create table if not exists supabase_migrations.schema_migrations(version text primary key, statements text[] not null default '{}', name text);" < /dev/null
fi

history_exists="$(remote_psql -Atq -c "select to_regclass('supabase_migrations.schema_migrations') is not null;" < /dev/null)"
if [[ "${history_exists}" == "t" ]]; then
  remote_psql -Atq -c "select version || '|' || coalesce(name, '') from supabase_migrations.schema_migrations;" \
    < /dev/null > "${recorded}"
else
  : > "${recorded}"
fi

if [[ ! -s "${recorded}" && "${DRY_RUN}" != "true" && "${AZURE_UAE_FRESH_DATABASE:-}" != "true" ]]; then
  echo "Migration history is empty. Refusing to replay every migration." >&2
  echo "Set AZURE_UAE_FRESH_DATABASE=true only when provisioning a brand-new database." >&2
  exit 1
fi

python3 - "${ROOT_DIR}" "${recorded}" > "${migration_plan}" <<'PYEOF'
import sys
from pathlib import Path

root = Path(sys.argv[1])
recorded_versions, recorded_names = set(), set()
for line in Path(sys.argv[2]).read_text().splitlines():
    version, _, name = line.partition("|")
    if version:
        recorded_versions.add(version)
    if name:
        recorded_names.add(name)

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
    if version in recorded_versions or name in recorded_names:
        continue
    action = "mark" if version in skip_versions else "apply"
    print("|".join([version, name, action, str(path)]))
PYEOF

apply_count="$(grep -c '|apply|' "${migration_plan}" || true)"
mark_count="$(grep -c '|mark|' "${migration_plan}" || true)"
echo "Recorded history rows: $(grep -c '' "${recorded}" || true)"
echo "Pending: ${apply_count} to apply, ${mark_count} demo/repair to mark as applied"
while IFS='|' read -r version name action _; do
  echo "  ${action}: ${version}_${name}"
done < "${migration_plan}"

if [[ "${DRY_RUN}" == "true" ]]; then
  echo "Dry run: no changes made."
  exit 0
fi

while IFS='|' read -r version name action path; do
  if [[ "${action}" == "mark" ]]; then
    echo "Marking migration ${version}_${name} as applied..."
    history_insert_sql "${version}" "${name}" | remote_psql -q -f -
    continue
  fi

  echo "Applying migration ${version}_${name}..."
  { cat "${path}"; printf '\n'; history_insert_sql "${version}" "${name}"; } | remote_psql -q -1 -f -
done < "${migration_plan}"

echo "=== Remove demo rows (only on a fresh database) ==="
if [[ "${PROD_DEMO_CLEANUP:-}" == "true" ]]; then
  remote_psql -q -f - < "${ROOT_DIR}/scripts/prod-demo-cleanup.sql"
else
  echo "Skipped: set PROD_DEMO_CLEANUP=true only when provisioning a fresh database."
fi

echo "Azure UAE migration sync complete."
