#!/usr/bin/env bash
# =============================================================================
#  RehabLab - Restaurar la base de datos desde un backup (Linux)
# -----------------------------------------------------------------------------
#  Uso:   ./scripts/restore_db.sh backups/rehablab_backup_2026-12-02_0800.sql
#         Agregue --si para no pedir confirmación (scripts automáticos).
#
#  REEMPLAZA todos los datos actuales. Antes saca un backup de seguridad del
#  estado actual y restaura en una sola transacción: si algo falla, la base
#  queda como estaba. Detenga RehabLab antes de restaurar.
# =============================================================================
set -euo pipefail

DB_HOST="${DB_HOST:-localhost}"
DB_PORT="${DB_PORT:-5432}"
DB_NAME="${DB_NAME:-vitalab_db}"
DB_USER="${DB_USER:-vitalab}"
PSQL="${PSQL:-psql}"
DIR="$(cd "$(dirname "$0")" && pwd)"

if [[ $# -lt 1 ]]; then
  echo "Uso: $0 ruta/al/rehablab_backup_AAAA-MM-DD_HHMM.sql [--si]"
  echo "Backups disponibles:"
  ls -1t "$DIR/../backups"/rehablab_backup_*.sql 2>/dev/null || echo "  (ninguno)"
  exit 1
fi
FILE="$1"
[[ -f "$FILE" ]] || { echo "[ERROR] No existe el archivo $FILE" >&2; exit 1; }

if [[ "${2:-}" != "--si" ]]; then
  echo "ATENCIÓN: se van a REEMPLAZAR todos los datos de $DB_NAME con $(basename "$FILE")."
  read -r -p "Escriba SI para continuar: " ok
  [[ "$ok" == "SI" || "$ok" == "si" ]] || { echo "Cancelado."; exit 1; }
fi

echo "[1/2] Copia de seguridad del estado actual..."
"$DIR/backup_db.sh"

echo "[2/2] Restaurando $(basename "$FILE")..."
if ! "$PSQL" -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USER" -d "$DB_NAME" --no-password \
    -v ON_ERROR_STOP=1 --single-transaction -q \
    -c 'CREATE EXTENSION IF NOT EXISTS "uuid-ossp"; CREATE EXTENSION IF NOT EXISTS pgcrypto;' \
    -f "$FILE"; then
  echo "[ERROR] La restauración falló y se deshizo: la base quedó como estaba." >&2
  exit 1
fi
echo "Restauración completa."
