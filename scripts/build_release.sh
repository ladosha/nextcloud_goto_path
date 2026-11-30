#!/usr/bin/env bash
# Build (and sign) the app store archive: build/goto_path.tar.gz
#
# Usage: scripts/build_release.sh [--key goto_path.key --cert goto_path.crt]
# Without --key/--cert an unsigned archive is built (the app store does not accept it).
# Needs bash, tar and Docker. The Nextcloud image is only used for `occ integrity:sign-app`.
set -euo pipefail

APP=goto_path
IMAGE="${NC_IMAGE:-nextcloud:35-apache}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
KEY=""; CERT=""
while [ $# -gt 0 ]; do
	case "$1" in
		--key) KEY="$2"; shift 2 ;;
		--cert) CERT="$2"; shift 2 ;;
		*) echo "Unknown argument: $1" >&2; exit 2 ;;
	esac
done
if [ -n "$KEY$CERT" ] && { [ ! -f "$KEY" ] || [ ! -f "$CERT" ]; }; then
	echo "--key and --cert must both point to existing files" >&2; exit 2
fi

VERSION="$(sed -n 's:.*<version>\(.*\)</version>.*:\1:p' "$ROOT/$APP/appinfo/info.xml")"
grep -q "^## $VERSION\b" "$ROOT/CHANGELOG.md" || { echo "CHANGELOG.md has no '## $VERSION' entry" >&2; exit 1; }
if [ -n "${EXPECT_VERSION:-}" ] && [ "$EXPECT_VERSION" != "$VERSION" ]; then
	echo "info.xml has version $VERSION, expected $EXPECT_VERSION" >&2; exit 1
fi

STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT
mkdir "$STAGE/keys"
cp -R "$ROOT/$APP" "$STAGE/$APP"
cp "$ROOT/LICENSE" "$ROOT/CHANGELOG.md" "$STAGE/$APP/"
find "$STAGE/$APP" \( -name '.*' -o -name '*.tar.gz' \) -exec rm -rf {} +
if [ -n "$KEY" ]; then
	cp "$KEY" "$STAGE/keys/$APP.key"
	cp "$CERT" "$STAGE/keys/$APP.crt"
fi

mkdir -p "$ROOT/build"
# Files go in and the archive comes out over stdin/stdout, so this works without bind mounts.
tar -C "$STAGE" -cf - "$APP" keys | MSYS_NO_PATHCONV=1 docker run --rm -i --network none --entrypoint sh "$IMAGE" -ec '
	mkdir /tmp/b && tar -xf - --no-same-owner -C /tmp/b && cd /tmp/b
	chmod -R u=rwX,go=rX goto_path
	if [ -f keys/goto_path.key ]; then
		php /usr/src/nextcloud/occ integrity:sign-app \
			--privateKey=/tmp/b/keys/goto_path.key --certificate=/tmp/b/keys/goto_path.crt --path=/tmp/b/goto_path >&2
		test -s goto_path/appinfo/signature.json
	fi
	tar --sort=name --owner=0 --group=0 --numeric-owner -czf - goto_path
' > "$ROOT/build/$APP.tar.gz"

echo "Built build/$APP.tar.gz (version $VERSION, $([ -n "$KEY" ] && echo signed || echo UNSIGNED))"
