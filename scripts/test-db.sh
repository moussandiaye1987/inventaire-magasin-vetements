#!/usr/bin/env bash
# Teste les migrations et les règles métier sur un PostgreSQL local jetable.
set -eo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PGBIN="${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}"
DATA="$(mktemp -d)"; PORT="${PORT:-55432}"
chmod 777 "$DATA"
RUN=(); [ "$(id -u)" = 0 ] && RUN=(runuser -u postgres --)
"${RUN[@]}" "$PGBIN/initdb" -D "$DATA/db" -U postgres -A trust >/dev/null
"${RUN[@]}" "$PGBIN/pg_ctl" -D "$DATA/db" -o "-p $PORT -k $DATA" -l "$DATA/log" -w start >/dev/null
trap '"${RUN[@]}" "$PGBIN/pg_ctl" -D "$DATA/db" -m fast stop >/dev/null; rm -rf "$DATA"' EXIT
PSQL=(psql -h "$DATA" -p "$PORT" -U postgres -d postgres -v ON_ERROR_STOP=1 -q)
"${PSQL[@]}" -o /dev/null -f "$ROOT/supabase/tests/local_stub.sql"
for f in "$ROOT"/supabase/migrations/*.sql; do
  case "$f" in *storage*) continue;; esac   # le schéma storage n'existe que sur Supabase
  "${PSQL[@]}" -o /dev/null -f "$f"
done
"${PSQL[@]}" -o /dev/null -f "$ROOT/supabase/seed.sql"
"${PSQL[@]}" -o /dev/null -f "$ROOT/supabase/tests/phase1_test.sql" 2>&1 | sed "s/^psql:[^ ]* //"
echo "Tous les tests de base de données sont passés."
