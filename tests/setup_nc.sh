#!/usr/bin/env bash
# Start a throwaway Nextcloud <version> on localhost:<port> with the goto_path app mounted and test folders created.
# Usage: tests/setup_nc.sh <version> <port> <admin-password>
set -euo pipefail
V="$1"; PORT="$2"; PW="$3"
NAME="gtp-nc$V"
APP_DIR="$(cd "$(dirname "$0")/../goto_path" && pwd -W 2>/dev/null || pwd)"
export MSYS_NO_PATHCONV=1

docker rm -f "$NAME" >/dev/null 2>&1 || true
docker run -d --name "$NAME" -p "$PORT:80" \
	-e SQLITE_DATABASE=nextcloud \
	-e NEXTCLOUD_ADMIN_USER=admin -e NEXTCLOUD_ADMIN_PASSWORD="$PW" \
	-e NEXTCLOUD_TRUSTED_DOMAINS="localhost" \
	"nextcloud:$V-apache" >/dev/null

occ() { docker exec -u www-data "$NAME" php occ "$@"; }

for i in $(seq 1 120); do
	if occ status 2>/dev/null | grep -q "installed: true"; then break; fi
	sleep 3
done
occ status | grep -E "versionstring|installed"

occ app:disable firstrunwizard >/dev/null 2>&1 || true
# Copy (not mount) the app: a bind mount makes custom_apps root-owned and older installers refuse to run.
docker exec "$NAME" rm -rf /var/www/html/custom_apps/goto_path
docker cp "$APP_DIR" "$NAME:/var/www/html/custom_apps/goto_path"
docker exec "$NAME" chown -R www-data:www-data /var/www/html/custom_apps/goto_path
occ app:enable goto_path

"$(dirname "$0")/seed.sh" "$NAME"
"$(dirname "$0")/seed_sharing.sh" "$NAME" "$PW"
echo "READY $NAME http://localhost:$PORT"
