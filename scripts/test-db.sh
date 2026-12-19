#!/usr/bin/env bash
# Apply stubs + migrations + seed to a throwaway local database and run the RLS tests.
# Needs a local Postgres 15+ (psql on PATH). Usage: scripts/test-db.sh [dbname]
set -euo pipefail
DB="${1:-hub_rls_test}"
cd "$(dirname "$0")/.."
dropdb --if-exists "$DB"
createdb "$DB"
trap 'dropdb --if-exists "$DB"' EXIT
run() { psql -d "$DB" -v ON_ERROR_STOP=1 -q -f "$1" >/dev/null; }
run supabase/tests/stubs.sql
for f in supabase/migrations/*.sql; do run "$f"; done
run supabase/seed.sql
# The seed's fill-by date is fixed; keep the window open however late the tests run.
psql -d "$DB" -q -c "update public.availability_windows set closes_at = now() + interval '30 days'" >/dev/null
psql -d "$DB" -v ON_ERROR_STOP=1 -q -f supabase/tests/rls_test.sql
