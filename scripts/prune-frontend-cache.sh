#!/bin/bash

# Deletes Next.js fetch-cache entries that have not been written for 30 days.
# Next.js never removes them, and the cache volume survives every deploy.
# Entries still in use are rewritten when they revalidate, so only abandoned
# ones age out. Anything deleted is fetched again the next time it is needed.
set -euo pipefail

VOLUME="${FRONTEND_CACHE_VOLUME:-wow-guild-progress-tracker_frontend_cache}"
MAX_AGE_DAYS="${FRONTEND_CACHE_MAX_AGE_DAYS:-30}"

log() { echo "[$(date '+%Y-%m-%d %H:%M:%S')] $1"; }

CACHE_DIR="$(docker volume inspect -f '{{.Mountpoint}}' "$VOLUME")/fetch-cache"
if [ ! -d "$CACHE_DIR" ]; then
    log "No fetch cache at $CACHE_DIR. Nothing to prune."
    exit 0
fi

REMOVED=$(find "$CACHE_DIR" -type f -mtime +"$MAX_AGE_DAYS" -print -delete | wc -l)
log "Removed $REMOVED fetch-cache entries older than $MAX_AGE_DAYS days."
