#!/usr/bin/env bash
# Corre la prueba en un PostgreSQL local desechable (nunca toca la base real).
set -euo pipefail
PGBIN="$(dirname "$(nix shell nixpkgs#postgresql_17 -c which initdb)")"; HERE="$(cd "$(dirname "$0")" && pwd)"; D=/tmp/pgpriv; rm -rf $D; mkdir -p $D; chown nobody $D
run() { setpriv --reuid=65534 --regid=65534 --clear-groups env HOME=$D PATH="$PGBIN:$PATH" "$@"; }
run initdb -D $D/data -U postgres >/dev/null
run pg_ctl -D $D/data -o "-k $D -c listen_addresses=''" -l $D/log -w start >/dev/null
P="run psql -h $D -U postgres -v ON_ERROR_STOP=1 -q"
$P -f "$HERE/stubs.sql" && $P -f "$HERE/../waitlist_entry_patients_migration.sql" && run psql -h $D -U postgres -q -f "$HERE/test.sql" 2>&1 | grep -E "ok:|FALLO|ERROR|permission" || true
run pg_ctl -D $D/data -m immediate stop >/dev/null
