#!/usr/bin/env bash
# Automated Riftide /data + Postgres backup with SHA-256 manifest and retention pruning (Epic 10, #24).
# Usage:
#   ./deploy/backup.sh
#   ./deploy/backup.sh --data-dir /data --backup-dir /backups --retention-days 14 --max-backups 30
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DATA_DIR="${DATA_DIR:-$REPO_ROOT/data}"
BACKUP_DIR="${BACKUP_DIR:-$REPO_ROOT/backups}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
MAX_BACKUPS="${MAX_BACKUPS:-30}"
SKIP_DB="${SKIP_DB:-0}"
S3_BUCKET="${S3_BUCKET:-}"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --data-dir) DATA_DIR="$2"; shift 2 ;;
    --backup-dir) BACKUP_DIR="$2"; shift 2 ;;
    --retention-days) RETENTION_DAYS="$2"; shift 2 ;;
    --max-backups) MAX_BACKUPS="$2"; shift 2 ;;
    --skip-db) SKIP_DB=1; shift ;;
    --s3-bucket) S3_BUCKET="$2"; shift 2 ;;
    *) echo "Unknown argument: $1" >&2; exit 2 ;;
  esac
done

if [[ ! -d "$DATA_DIR" ]]; then
  echo "[backup] DATA_DIR does not exist: $DATA_DIR" >&2
  exit 1
fi

mkdir -p "$BACKUP_DIR"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
WORK_DIR="$(mktemp -d "${BACKUP_DIR}/.tmp-${STAMP}-XXXXXX")"
cleanup() { rm -rf "$WORK_DIR"; }
trap cleanup EXIT

DATA_ARCHIVE="${BACKUP_DIR}/riftide-data-${STAMP}.tar.gz"
TMP_ARCHIVE="${WORK_DIR}/riftide-data-${STAMP}.tar.gz"

echo "[backup] Archiving $DATA_DIR -> $DATA_ARCHIVE"
tar -C "$DATA_DIR" \
  --exclude='*.tmp' \
  --exclude='state/lobby.pid' \
  -czf "$TMP_ARCHIVE" .
mv "$TMP_ARCHIVE" "$DATA_ARCHIVE"

MANIFEST="${BACKUP_DIR}/riftide-backup-${STAMP}.sha256"
(cd "$BACKUP_DIR" && sha256sum "$(basename "$DATA_ARCHIVE")") > "${MANIFEST}.tmp"

DB_ARCHIVE=""
if [[ "$SKIP_DB" != "1" ]] && [[ -n "${DATABASE_URL:-}" || -n "${PGHOST:-}" ]]; then
  if ! command -v pg_dump >/dev/null 2>&1; then
    echo "[backup] DATABASE_URL/PGHOST set but pg_dump is not installed" >&2
    exit 1
  fi
  DB_ARCHIVE="${BACKUP_DIR}/riftide-postgres-${STAMP}.dump"
  TMP_DB="${WORK_DIR}/riftide-postgres-${STAMP}.dump"
  echo "[backup] Dumping Postgres -> $DB_ARCHIVE"
  if [[ -n "${DATABASE_URL:-}" ]]; then
    pg_dump "$DATABASE_URL" --format=custom --no-owner --no-privileges --file="$TMP_DB"
  else
    pg_dump --format=custom --no-owner --no-privileges --file="$TMP_DB"
  fi
  mv "$TMP_DB" "$DB_ARCHIVE"
  (cd "$BACKUP_DIR" && sha256sum "$(basename "$DB_ARCHIVE")") >> "${MANIFEST}.tmp"
fi

mv "${MANIFEST}.tmp" "$MANIFEST"

if [[ -n "$S3_BUCKET" ]] && command -v aws >/dev/null 2>&1; then
  echo "[backup] Uploading artifacts to $S3_BUCKET"
  aws s3 cp "$DATA_ARCHIVE" "${S3_BUCKET%/}/$(basename "$DATA_ARCHIVE")"
  [[ -n "$DB_ARCHIVE" ]] && aws s3 cp "$DB_ARCHIVE" "${S3_BUCKET%/}/$(basename "$DB_ARCHIVE")"
  aws s3 cp "$MANIFEST" "${S3_BUCKET%/}/$(basename "$MANIFEST")"
fi

# Retention pruning by age and count
if [[ "$RETENTION_DAYS" =~ ^[0-9]+$ ]] && [[ "$RETENTION_DAYS" -gt 0 ]]; then
  find "$BACKUP_DIR" -maxdepth 1 -type f \( -name 'riftide-data-*.tar.gz' -o -name 'riftide-postgres-*.dump' -o -name 'riftide-backup-*.sha256' \) \
    -mtime "+${RETENTION_DAYS}" -delete
fi

if [[ "$MAX_BACKUPS" =~ ^[0-9]+$ ]] && [[ "$MAX_BACKUPS" -gt 0 ]]; then
  mapfile -t manifests < <(ls -1t "$BACKUP_DIR"/riftide-backup-*.sha256 2>/dev/null || true)
  if (( ${#manifests[@]} > MAX_BACKUPS )); then
    for old_manifest in "${manifests[@]:MAX_BACKUPS}"; do
      stamp="${old_manifest##*riftide-backup-}"
      stamp="${stamp%.sha256}"
      rm -f "${BACKUP_DIR}/riftide-data-${stamp}.tar.gz" \
            "${BACKUP_DIR}/riftide-postgres-${stamp}.dump" \
            "$old_manifest"
    done
  fi
fi

echo "[backup] Complete: $DATA_ARCHIVE (manifest: $MANIFEST)"
