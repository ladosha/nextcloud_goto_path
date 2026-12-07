#!/usr/bin/env bash
# Runs INSIDE the Nextcloud container as www-data: creates the test folder tree for user admin.
# Usage (from setup_nc.sh): docker exec -u www-data <container> bash /tmp/seed_folders.sh
set -euo pipefail
D=/var/www/html/data/admin/files

mkdir -p "$D/Documents/Work/Projects/Alpha" "$D/Documents/Work/Projects/Beta" "$D/Documents/Workshop" "$D/Documents/Dup" \
	"$D/Archive/_SHARED_MEDIA/MEDIA_VIDEO/VIDEO/VIDEO_FINISHED" "$D/Archive/Dup" \
	"$D/Folder With Spaces & Ümlauts/Sub" "$D/.hidden"
for i in $(seq -w 0 14); do mkdir -p "$D/Music/Album $i"; done
echo hello > "$D/Documents/Work/report.txt"

# Characters that break naive URL / HTML handling
S="$D/Special"
mkdir -p "$S/Q&A #1 (50% off)+/Sub" \
	"$S/It's [draft]" \
	"$S/a%20b" \
	"$S/semi;colon=eq,comma" \
	"$S/🎵 Songs/Live" \
	"$S/<img src=x onerror=alert(1)>"
# Nextcloud only accepts composed (NFC) names on disk; the test pastes the decomposed form (macOS clipboard).
rm -rf "$S/Cafe"$'\xcc\x81'" NFD"
mkdir -p "$S/Café/Menü"
# Accent-insensitive lookup: "resume" finds "Résumé".
mkdir -p "$D/Documents/Résumé/2026"
