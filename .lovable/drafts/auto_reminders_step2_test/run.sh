#!/usr/bin/env bash
# Prueba del paso 2 en un PostgreSQL local desechable (nunca toca la base real).
# Uso: run.sh [--rollback]
set -euo pipefail
PGBIN="$(dirname "$(nix shell nixpkgs#postgresql_17 -c which initdb)")"; HERE="$(cd "$(dirname "$0")" && pwd)"; D=/tmp/pgrem2; rm -rf $D; mkdir -p $D; chown nobody $D
W=$D/files; mkdir -p $W; cp "$HERE"/test.sql "$HERE"/../auto_reminders_step1_test/stubs.sql "$HERE"/../auto_reminders_step1_migration.sql "$HERE"/../auto_reminders_step2_migration.sql "$HERE"/../auto_reminders_step2_rollback.sql $W/; chmod -R a+rX $W
run() { setpriv --reuid=65534 --regid=65534 --clear-groups env HOME=$D PATH="$PGBIN:$PATH" "$@"; }
run initdb -D $D/data -U postgres >/dev/null
run pg_ctl -D $D/data -o "-k $D -c listen_addresses=''" -l $D/log -w start >/dev/null
P="run psql -h $D -U postgres -v ON_ERROR_STOP=1 -q"
$P -f $W/stubs.sql && $P -f $W/auto_reminders_step1_migration.sql && $P -f $W/auto_reminders_step2_migration.sql && echo "migración aplicada" && run psql -h $D -U postgres -q -f $W/test.sql 2>&1 | grep -E "ok:|FALLO|ERROR" || true
if [ "${1:-}" = "--rollback" ]; then
  $P -c "DELETE FROM auto_reminder_log" && $P -f $W/auto_reminders_step2_rollback.sql && $P -f $W/auto_reminders_step2_migration.sql && echo "reversión y reaplicación OK"
fi
run pg_ctl -D $D/data -m immediate stop >/dev/null
