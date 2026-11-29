#!/bin/sh
set -eu
# Must be set before the Python interpreter creates allocator arenas.
export MALLOC_ARENA_MAX="${MALLOC_ARENA_MAX:-2}"
cd "$(dirname "$0")"
target=main:app
if [ "${LT_PLATFORM_TEAM_ENABLED:-false}" = "true" ]; then
  target=platform_entry:app
fi
exec gunicorn "$target" --worker-class uvicorn_worker.UvicornWorker \
  --workers 1 --bind "0.0.0.0:${PORT:-8000}" \
  --max-requests 500 --max-requests-jitter 50 \
  --no-control-socket --timeout 90 --graceful-timeout 30 --access-logfile - --error-logfile -
