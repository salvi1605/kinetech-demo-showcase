#!/usr/bin/env bash
# Prueba la migración 0022 en un PostgreSQL local desechable (nunca toca la base real).
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"; D=/tmp/pgnotes; rm -rf $D; mkdir -p $D; chown nobody $D; chmod -R a+rX "$HERE/.." 2>/dev/null
PGBIN="$(dirname "$(nix shell nixpkgs#postgresql_17 -c which initdb)")"
# Entorno limpio: sin credenciales de la base real y con un puerto local propio.
run() { setpriv --reuid=65534 --regid=65534 --clear-groups env -u PGHOST -u PGUSER -u PGPASSWORD -u PGDATABASE PGPORT=55444 HOME=$D PATH="$PGBIN:$PATH" "$@"; }
run initdb -D $D/data -U postgres >/dev/null 2>&1
run pg_ctl -D $D/data -o "-k $D -c listen_addresses=''" -l $D/log -w start >/dev/null
run psql -h $D -U postgres -v ON_ERROR_STOP=1 -q -f "$HERE/stubs.sql" >/dev/null || echo "FALLO preparando el esquema"
run psql -h $D -U postgres -q -v mig="$HERE/../clinical_notes_recep_migration.sql" -v rb="$HERE/../clinical_notes_recep_rollback.sql" -f "$HERE/test.sql" 2>&1 | grep -E "ok:|FALLO|ERROR|TOTAL" || true
run pg_ctl -D $D/data -m immediate stop >/dev/null
