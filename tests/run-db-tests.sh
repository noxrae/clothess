#!/usr/bin/env bash
# Build a throwaway Postgres, apply the whole db/ chain to it, and run
# the SQL tests. Nothing here touches the live database.
#
#   bash tests/run-db-tests.sh
#
# Needs Docker. The container is named pure_pg and is recreated each run.
set -u
C=pure_pg

docker rm -f "$C" >/dev/null 2>&1
docker run -d --name "$C" -e POSTGRES_PASSWORD=test postgres:16-alpine >/dev/null || {
  echo "could not start postgres"; exit 1; }
for i in $(seq 1 40); do
  docker exec "$C" pg_isready -U postgres >/dev/null 2>&1 && break
  sleep 1
done

docker exec "$C" psql -U postgres -q -c "create database purestance" >/dev/null 2>&1

# The pieces Supabase provides that a plain Postgres does not.
docker exec -i "$C" psql -U postgres -d purestance -q >/dev/null 2>&1 <<'SQL'
do $$ begin
  if not exists (select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role nologin; end if;
end $$;
create extension if not exists "uuid-ossp";
create schema if not exists auth; create schema if not exists storage;
create table auth.users (id uuid primary key default uuid_generate_v4(), email text,
  raw_user_meta_data jsonb default '{}'::jsonb, created_at timestamptz default now());
create table storage.buckets (id text primary key, name text, public boolean default false,
  file_size_limit bigint, allowed_mime_types text[], created_at timestamptz default now());
create table storage.objects (id uuid primary key default uuid_generate_v4(), bucket_id text,
  name text, owner uuid, created_at timestamptz default now(), metadata jsonb);
alter table storage.objects enable row level security;
create or replace function auth.uid() returns uuid language sql stable
  as $f$ select nullif(current_setting('test.uid', true),'')::uuid $f$;
create or replace function auth.jwt() returns jsonb language sql stable as $f$ select '{}'::jsonb $f$;
create or replace function auth.role() returns text language sql stable as $f$ select 'authenticated'::text $f$;
SQL

fails=0
echo "--- applying db/ ---"
for f in db/schema.sql $(ls db/0*.sql | sort); do
  printf '%-40s ' "$(basename "$f")"
  out=$(docker exec -i "$C" psql -U postgres -d purestance -v ON_ERROR_STOP=1 -q < "$f" 2>&1)
  if [ $? -eq 0 ]; then echo ok; else
    echo ERROR; echo "$out" | grep -i '^ERROR' | head -2; fails=$((fails+1))
  fi
done

echo
echo "--- sql tests ---"
for t in tests/*.sql; do
  out=$(docker exec -i "$C" psql -U postgres -d purestance -q < "$t" 2>&1)
  echo "$out" | grep -E 'ok  |FAIL' | sed 's/^NOTICE:  //'
  n=$(echo "$out" | grep -c 'FAIL')
  e=$(echo "$out" | grep -c '^ERROR')
  fails=$((fails + n + e))
  echo "$out" | grep '^ERROR' | head -3
done

echo
if [ "$fails" -eq 0 ]; then echo "0 FAIL"; else echo "$fails FAIL"; fi
docker rm -f "$C" >/dev/null 2>&1
exit $([ "$fails" -eq 0 ] && echo 0 || echo 1)
