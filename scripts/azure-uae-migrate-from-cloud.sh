#!/usr/bin/env bash
# Copy the Supabase Cloud production database into the self-hosted UAE stack.
# Runs on the VM. Reads SRC_* from ~/.src-db.env (mode 600, deleted after use).
# Usage: migrate-from-cloud.sh dump|restore|verify
set -euo pipefail

WORK=/opt/supabase/migration
mkdir -p "$WORK"
cd "$WORK"

PG_IMAGE=supabase/postgres:17.6.1.136

src_pg() {
  # shellcheck disable=SC1090
  . ~/.src-db.env
  sudo docker run --rm -i --network host \
    -e PGHOST="$SRC_HOST" -e PGPORT="$SRC_PORT" -e PGUSER="$SRC_USER" \
    -e PGPASSWORD="$SRC_PASSWORD" -e PGDATABASE=postgres -e PGSSLMODE=require \
    -e PGOPTIONS="-c role=postgres" \
    -v "$WORK":/work -w /work --entrypoint "$1" "$PG_IMAGE" "${@:2}"
}

dst_psql() {
  sudo docker exec -i -e PGOPTIONS="${PGOPTIONS:-}" supabase-db \
    psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -q "$@"
}

dump() {
  rm -f schema.sql data.sql storage_policies.sql
  src_pg pg_dump --role=postgres --schema-only --quote-all-identifiers \
    --schema=public \
    -f /work/schema.sql

  src_pg psql -At -v ON_ERROR_STOP=1 -c "set role postgres" -o /work/storage_policies.sql -c "
    select format('DROP POLICY IF EXISTS %I ON %I.%I; CREATE POLICY %I ON %I.%I AS %s FOR %s TO %s%s%s;',
      policyname, schemaname, tablename, policyname, schemaname, tablename,
      permissive, cmd, array_to_string(roles, ', '),
      coalesce(' USING (' || qual || ')', ''),
      coalesce(' WITH CHECK (' || with_check || ')', ''))
    from pg_policies where schemaname = 'storage' order by policyname"

  src_pg pg_dump --role=postgres --data-only --quote-all-identifiers \
    --schema=public --schema=auth --schema=storage \
    --exclude-table='auth.schema_migrations' \
    --exclude-table='storage.migrations' \
    --exclude-table='storage.s3_*' \
    -f /work/data.sql

  src_pg psql -At -v ON_ERROR_STOP=1 -c "set role postgres" -o /work/cron_jobs.sql -c "
    select format('select cron.schedule(%L, %L, %L);', jobname, schedule, command)
    from cron.job order by jobname"

  src_pg psql -At -v ON_ERROR_STOP=1 -c "set role postgres" -o /work/src_counts.txt -c "
    select table_schema || '.' || table_name || '=' ||
      (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', table_schema, table_name), false, true, '')))[1]::text
    from information_schema.tables
    where table_type = 'BASE TABLE'
      and table_schema in ('public', 'auth', 'storage')
      and table_name not in ('schema_migrations', 'migrations')
    order by 1"
  ls -la "$WORK"
}

restore() {
  # Fresh public schema, then schema -> storage policies -> data -> cron.
  dst_psql <<'SQL'
create extension if not exists pg_cron;
create extension if not exists http with schema extensions;
create extension if not exists "uuid-ossp" with schema extensions;
create extension if not exists pgcrypto with schema extensions;
select cron.unschedule(jobname) from cron.job;
drop schema if exists public cascade;
drop schema if exists supabase_migrations cascade;
create schema public;
alter schema public owner to pg_database_owner;
grant usage on schema public to postgres, anon, authenticated, service_role;
set session_replication_role = replica;
do $$
declare r record;
begin
  for r in select schemaname, tablename from pg_tables
           where (schemaname = 'auth' and tablename <> 'schema_migrations')
              or (schemaname = 'storage' and tablename <> 'migrations')
  loop
    execute format('truncate %I.%I cascade', r.schemaname, r.tablename);
  end loop;
end $$;
SQL
  # pg_dump emits "CREATE SCHEMA public" which already exists.
  sed -e 's/^CREATE SCHEMA "public";$/-- public exists/' \
      -e 's/^COMMENT ON SCHEMA "public" IS .*$//' schema.sql > schema.restore.sql
  dst_psql < schema.restore.sql
  dst_psql < storage_policies.sql
  PGOPTIONS='-c session_replication_role=replica' dst_psql < data.sql
  dst_psql < cron_jobs.sql
  dst_psql < supabase_migrations.sql
  dst_psql -c "notify pgrst, 'reload schema';"
}

verify() {
  dst_psql -At -c "
    select table_schema || '.' || table_name || '=' ||
      (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', table_schema, table_name), false, true, '')))[1]::text
    from information_schema.tables
    where table_type = 'BASE TABLE'
      and table_schema in ('public', 'auth', 'storage')
      and table_name not in ('schema_migrations', 'migrations')
    order by 1" > dst_counts.txt
  if diff <(sort src_counts.txt) <(sort dst_counts.txt); then
    echo "VERIFY_OK: $(wc -l < src_counts.txt) tables match row-for-row"
  else
    echo "VERIFY_DIFF (lines above: < source, > target)"
    return 1
  fi
}

"$@"
