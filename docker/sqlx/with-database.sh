#!/usr/bin/env bash
# Runs a command with DATABASE_URL pointing at a throwaway Postgres whose schema comes from
# crates/api/migrations. `just sqlx-prepare` and `just sqlx-check` use it, so the committed
# `.sqlx` query data is always checked against the schema the migrations really produce.
set -euo pipefail

if [ "$#" -eq 0 ]; then
    echo "usage: with-database.sh <command> [args...]" >&2
    exit 2
fi
if ! command -v cargo-sqlx >/dev/null 2>&1; then
    echo "cargo-sqlx is missing: cargo install sqlx-cli --version 0.9.1 --locked --no-default-features --features rustls,postgres" >&2
    exit 1
fi

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# Same image as docker-compose.yml, so the checks see the Postgres the service runs on.
image="$(sed -n 's/^ *image: \(postgres:[^ ]*\)$/\1/p' "$root/docker-compose.yml" | head -n 1)"
password="$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n')"

container="$(docker create --rm \
    --env POSTGRES_USER=vigil --env POSTGRES_DB=vigil --env "POSTGRES_PASSWORD=$password" \
    --env "VIGIL_API_DB_PASSWORD=$password" \
    --publish 127.0.0.1::5432 "$image")"
trap 'docker rm --force "$container" >/dev/null 2>&1 || true' EXIT
# The first migration grants to the API role, which the init script creates. Copying the
# script in avoids host path mounts, which differ between Docker setups.
docker cp "$root/docker/postgres/init.sh" "$container:/docker-entrypoint-initdb.d/init.sh"
docker start "$container" >/dev/null

for _ in $(seq 1 90); do
    if docker exec "$container" pg_isready -h 127.0.0.1 -U vigil -d vigil >/dev/null 2>&1; then
        break
    fi
    sleep 1
done
port="$(docker port "$container" 5432/tcp | head -n 1 | sed 's/.*://')"

export DATABASE_URL="postgres://vigil:$password@127.0.0.1:$port/vigil"
# The image restarts once after its init scripts, so early connections can be refused.
for attempt in $(seq 1 30); do
    if cargo sqlx migrate run --source "$root/crates/api/migrations" >/dev/null 2>"${TMPDIR:-/tmp}/sqlx-migrate.err"; then
        break
    fi
    if [ "$attempt" -eq 30 ]; then
        cat "${TMPDIR:-/tmp}/sqlx-migrate.err" >&2
        exit 1
    fi
    sleep 1
done
"$@"
