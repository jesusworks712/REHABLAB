#!/usr/bin/env bash
# =============================================================================
#  RehabLab - Copia de seguridad de la base de datos (Linux)
# -----------------------------------------------------------------------------
#  Crea backups/rehablab_backup_AAAA-MM-DD_HHMM.sql y conserva los últimos 30.
#
#  Uso:      ./scripts/backup_db.sh
#  Contraseña: en ~/.pgpass (chmod 600) con la línea
#              localhost:5432:vitalab_db:vitalab:LA_CONTRASENA
#            o en la variable PGPASSWORD.
#  Programarlo todos los días a las 8 p. m. (crontab -e):
#    0 20 * * * /ruta/a/vitalab/scripts/backup_db.sh >> /ruta/a/vitalab/backups/backup.log 2>&1
# =============================================================================
set -euo pipefail

DB_HOST="${DB_HOST:-localhost}"
DB_PORT="${DB_PORT:-5432}"
DB_NAME="${DB_NAME:-vitalab_db}"
DB_USER="${DB_USER:-vitalab}"
KEEP="${KEEP:-30}"
PG_DUMP="${PG_DUMP:-pg_dump}"

BACKUP_DIR="$(cd "$(dirname "$0")/.." && pwd)/backups"
mkdir -p "$BACKUP_DIR"
FILE="$BACKUP_DIR/rehablab_backup_$(date +%Y-%m-%d_%H%M).sql"

echo "Creando copia de seguridad: $FILE"
if ! "$PG_DUMP" -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USER" -d "$DB_NAME" \
    --format=plain --clean --if-exists --encoding=UTF8 --no-password \
    --exclude-extension=uuid-ossp --exclude-extension=pgcrypto --file="$FILE"; then
  # Extensiones excluidas: son de postgres y vitalab no podría borrarlas al restaurar
  # (restore_db.sh las crea si faltan). --exclude-extension requiere pg_dump 17 o superior.
  echo "[ERROR] pg_dump falló. Revise la contraseña y que PostgreSQL esté corriendo." >&2
  rm -f "$FILE"
  exit 1
fi

# Conservar solo los $KEEP más recientes
ls -1t "$BACKUP_DIR"/rehablab_backup_*.sql 2>/dev/null | tail -n +"$((KEEP + 1))" | while read -r old; do
  rm -f "$old" && echo "Borrado por antigüedad: $(basename "$old")"
done

echo "$(date '+%F %T') OK: $(basename "$FILE") ($(stat -c %s "$FILE") bytes)"
