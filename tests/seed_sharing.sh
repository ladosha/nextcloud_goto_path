#!/usr/bin/env bash
# Folders for the "other places in Files" tests: a team folder (needs the groupfolders app from the
# app store), a folder that another user shares with admin, and a favorite.
# Usage: tests/seed_sharing.sh <container-name> <admin-password>
set -euo pipefail
NAME="$1"; PW="$2"
BOB_PW='Bob-pass-1234567'
export MSYS_NO_PATHCONV=1

occ() { docker exec -u www-data "$NAME" php occ "$@"; }
# WebDAV / OCS requests from inside the container (localhost is a trusted domain there).
req() { docker exec "$NAME" curl -sS -o /dev/null -w '%{http_code}' "$@"; }

# ---- team folder "Team Space/Plans" for the admin group
if ! occ app:list --shipped=false 2>/dev/null | grep -q 'groupfolders:'; then
	occ app:install groupfolders >/dev/null 2>&1 || occ app:enable groupfolders >/dev/null 2>&1 || echo "WARN: groupfolders not available"
fi
if occ app:list 2>/dev/null | sed -n '/Enabled:/,/Disabled:/p' | grep -q 'groupfolders:'; then
	if ! occ groupfolders:list 2>/dev/null | grep -q 'Team Space'; then
		ID="$(occ groupfolders:create 'Team Space' | tr -dc '0-9')"
		occ groupfolders:group "$ID" admin read write share delete >/dev/null
	fi
	req -u "admin:$PW" -X MKCOL 'http://localhost/remote.php/dav/files/admin/Team%20Space/Plans' >/dev/null
fi

# ---- "Bob Projects/Plans 2026", shared by bob with admin
docker exec -u www-data -e OC_PASS="$BOB_PW" "$NAME" php occ user:add --password-from-env bob >/dev/null 2>&1 || true
req -u "bob:$BOB_PW" -X MKCOL 'http://localhost/remote.php/dav/files/bob/Bob%20Projects' >/dev/null
req -u "bob:$BOB_PW" -X MKCOL 'http://localhost/remote.php/dav/files/bob/Bob%20Projects/Plans%202026' >/dev/null
if ! docker exec "$NAME" curl -sS -u "bob:$BOB_PW" -H 'OCS-APIRequest: true' \
	'http://localhost/ocs/v2.php/apps/files_sharing/api/v1/shares?format=json' | grep -q '"share_with":"admin"'; then
	req -u "bob:$BOB_PW" -H 'OCS-APIRequest: true' -X POST \
		'http://localhost/ocs/v2.php/apps/files_sharing/api/v1/shares' \
		--data-urlencode 'path=/Bob Projects' -d shareType=0 -d shareWith=admin -d permissions=31 >/dev/null
fi

# ---- favorite: Documents/Work
req -u "admin:$PW" -X PROPPATCH -H 'Content-Type: application/xml' \
	--data '<?xml version="1.0"?><d:propertyupdate xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns"><d:set><d:prop><oc:favorite>1</oc:favorite></d:prop></d:set></d:propertyupdate>' \
	'http://localhost/remote.php/dav/files/admin/Documents/Work' >/dev/null

echo "SHARING SEEDED $NAME"
