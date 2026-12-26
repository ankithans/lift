#!/bin/bash
# Pack the Cycles passes as the three textures used by Orbit.
set -eu
src=${1:?Supply the Blender output directory}
out="$(dirname "$0")/../../src/components/screen/orrery"
mkdir -p "$out"
magick "$src/face.png" -resize 1800x1800 -strip -quality 94 -define webp:method=6 "$out/face.webp"
magick "$src/lens.png" -resize 1600x1600 -strip -quality 93 -define webp:method=6 "$out/lens.webp"
magick montage "$src"/marker-??.png -tile 6x4 -background none -geometry 240x240+0+0 -strip -quality 94 "$out/markers.webp"
