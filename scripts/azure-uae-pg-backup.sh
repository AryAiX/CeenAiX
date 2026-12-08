#!/usr/bin/env bash
# Full logical backup of the self-hosted Supabase database to Azure Blob (UAE North).
# Scheduled from /etc/cron.d/ceenaix-pg-backup. Credentials: ~/.backup.env (write-only SAS).
set -euo pipefail

# shellcheck disable=SC1090
. /home/azureuser/.backup.env
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT="/var/backups/ceenaix/postgres-${STAMP}.dump"
mkdir -p /var/backups/ceenaix

docker exec supabase-db pg_dumpall -U supabase_admin --globals-only > "/var/backups/ceenaix/globals-${STAMP}.sql"
docker exec supabase-db pg_dump -U supabase_admin -d postgres -Fc -Z 6 > "${OUT}"

for f in "${OUT}" "/var/backups/ceenaix/globals-${STAMP}.sql"; do
  curl -fsS -X PUT -H "x-ms-blob-type: BlockBlob" --data-binary @"${f}" \
    "${BACKUP_URL}/$(basename "${f}")?${BACKUP_SAS}" > /dev/null
done

find /var/backups/ceenaix -type f -mtime +3 -delete
echo "$(date -u +%FT%TZ) backup ok $(stat -c %s "${OUT}") bytes"
