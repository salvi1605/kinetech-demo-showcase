#!/usr/bin/env bash
# Prueba la migración 0018 en un PostgreSQL local desechable (nunca toca la base real).
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"; M="$HERE/../../../drizzle/migrations"; D=/tmp/pgauthz; rm -rf $D; mkdir -p $D; chown nobody $D; chmod -R a+rX "$HERE/.." "$M" 2>/dev/null
PGBIN="$(dirname "$(nix shell nixpkgs#postgresql_17 -c which initdb)")"
# Entorno limpio: sin credenciales de la base real y con un puerto local propio.
run() { setpriv --reuid=65534 --regid=65534 --clear-groups env -u PGHOST -u PGUSER -u PGPASSWORD -u PGDATABASE PGPORT=55440 HOME=$D PATH="$PGBIN:$PATH" "$@"; }
run initdb -D $D/data -U postgres >/dev/null
run pg_ctl -D $D/data -o "-k $D -c listen_addresses=''" -l $D/log -w start >/dev/null
P="run psql -h $D -U postgres -v ON_ERROR_STOP=1 -q"
for f in "$HERE/stubs.sql" "$M/0007_create_availability_versions.sql" "$M/0009_availability_resolver_by_date.sql" "$M/0010_create_waitlist_tables.sql" "$M/0011_waitlist_revoke_anon_and_index_user_fks.sql" "$M/0012_waitlist_offer_flow.sql" "$HERE/pre_state.sql"; do
  $P -f "$f" >/dev/null || { echo "FALLO preparando $f"; run pg_ctl -D $D/data -m immediate stop >/dev/null; exit 1; }
done
run psql -h $D -U postgres -q -v mig="$HERE/../appointments_authz_migration.sql" -v rb="$HERE/../appointments_authz_rollback.sql" -f "$HERE/test.sql" 2>&1 | grep -E "ok:|FALLO|ERROR|TOTAL" || true
run pg_ctl -D $D/data -m immediate stop >/dev/null
