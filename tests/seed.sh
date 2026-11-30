#!/usr/bin/env bash
# (Re)create the test folders in a running container and update the app code in it.
# Usage: tests/seed.sh <container-name>
set -euo pipefail
NAME="$1"
HERE="$(cd "$(dirname "$0")" && pwd)"
APP_DIR="$(cd "$HERE/../goto_path" && pwd -W 2>/dev/null || pwd)"
export MSYS_NO_PATHCONV=1

# Containers that bind-mount the app already see the current code.
if ! docker inspect -f '{{range .Mounts}}{{.Destination}} {{end}}' "$NAME" | grep -q custom_apps/goto_path; then
	docker exec "$NAME" rm -rf /var/www/html/custom_apps/goto_path
	docker cp "$APP_DIR" "$NAME:/var/www/html/custom_apps/goto_path"
	docker exec "$NAME" chown -R www-data:www-data /var/www/html/custom_apps/goto_path
fi

docker cp "$(cd "$HERE" && pwd -W 2>/dev/null || pwd)/seed_folders.sh" "$NAME:/tmp/seed_folders.sh"
docker exec -u www-data "$NAME" bash /tmp/seed_folders.sh
docker exec -u www-data "$NAME" php occ files:scan admin >/dev/null
echo "SEEDED $NAME"
