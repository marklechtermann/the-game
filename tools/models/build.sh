#!/usr/bin/env bash
# Builds the 3D models of the game: geometry and baked textures, from models.py into app/.../www/models.
#   BLENDER=/path/to/blender tools/models/build.sh [name ...] [-- tex=0.5 spp=4]
# Needs Blender 4.2 LTS (5.0 needs a CPU with AVX) and ffmpeg with libwebp. Without names it builds all.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
out="$here/../../app/src/main/assets/www/models"
blender="${BLENDER:-blender}"
names=() opts=()
while [ $# -gt 0 ]; do case "$1" in --) shift; opts=("$@"); break ;; *) names+=("$1"); shift ;; esac; done
[ ${#names[@]} -gt 0 ] || names=(tank heavy arty buggy harvester rifle rocket yard power refinery barracks factory radar turret)
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
mkdir -p "$out"

one() {
  "$blender" -b -t 2 -P "$here/build.py" -- "$tmp" "$1" "${@:2}" > "$tmp/$1.log" 2>&1 || true
  grep BAKED "$tmp/$1.log" || { cat "$tmp/$1.log" >&2; return 1; }
  ffmpeg -v error -y -i "$tmp/$1_c.png" -c:v libwebp -quality 88 "$tmp/$1_c.webp"
  ffmpeg -v error -y -i "$tmp/$1_n.png" -c:v libwebp -quality 90 "$tmp/$1_n.webp"
  mv "$tmp/$1.mesh" "$tmp/$1_c.webp" "$tmp/$1_n.webp" "$out/"
}
export -f one; export tmp here out blender
printf '%s\n' "${names[@]}" | xargs -P 4 -I{} bash -c 'one "$@"' _ {} "${opts[@]}"
