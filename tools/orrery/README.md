# Lift 24

The Pi wall screen uses the raised slice in clock mode with `?host=1`. Add `&dial=flat` to use the original face or `&dial=titanium` for the alternate. These choices belong to that screen URL. The ordinary planner and other wall modes keep their existing faces.

Both Blender scenes have one frame per minute. Drag the playhead from 0 through 1439, or jump to the named markers. At frame 652 the time is 10:52 and the sample design review has 53 minutes left. Noon is at the top. In the raised scene the current block moves out and up. During a gap it settles back. On the alternate face the sun is visible from 06:00 to 18:00 local time and the moon covers the other hours. These are fixed display cues.

Press F12 for the front render. For an angled view select the product or macro camera in collection 01 and make it active with Ctrl + Numpad 0. Turn on the render camera icon on collection 08 to include the slate ground. The macro camera is framed for the design review. The font is packed. Opening and scrubbing a generated file needs no Python auto-execution.

## Regenerate with Blender 5.2

Use a static Inter font. The model package includes a copy of Inter under the SIL Open Font License. From a Lift checkout, create the same weight from the installed web font with the following commands.

```sh
mkdir -p .verify/orrery
uv run --no-project --with fonttools --with brotli python - <<'PY'
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont
font = TTFont("node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2")
font = instantiateVariableFont(font, {"wght": 630})
font.flavor = None
font.save(".verify/orrery/inter.ttf")
PY
```

In the model package run the next commands at its root. In Lift, set `font=.verify/orrery/inter.ttf` instead. Add `--metal` at the end on an Apple GPU.

```sh
font=inter.ttf
for style in raised titanium; do
  blender -b --factory-startup --python-exit-code 1 --python tools/orrery/clock.py -- \
    --font "$font" --style "$style" --out "renders/$style" --size 3200 --samples 160 \
    --passes hero beauty macro blend
done
```

Use `--minute 1320` to start at 22:00. The optional `hours` pass renders a frame from each hour. Edit the synthetic schedule in [day.json](day.json) or use `--schedule` with a different file. Each row contains start and end in local minutes from midnight, title and six hexadecimal colour digits. Use non-overlapping intervals within 0 to 1440. Split overnight entries at midnight. The Blender scenes use a fixed example date and whole-minute countdowns. The web screen handles live schedule changes and second-by-second countdowns, and raises only the first active planned block during overlaps.

## Web assets

The open dial projects the slice as SVG so any block length and area colour can change on the Pi. Its radial shading follows the side wall and convex cap of the raised mesh. The alternate uses three Cycles textures. The face and highlights span ten Blender units on a 1000-unit SVG. Each marker is 1.5 units square, centred 3.75 units above the origin. The 24 samples are packed in reading order, six per row. The hand rotates continuously with local time between samples.

From a Lift checkout with ImageMagick 7 installed, rebuild the alternate web textures with the following commands.

```sh
blender -b --factory-startup --python-exit-code 1 --python tools/orrery/clock.py -- \
  --style titanium --font .verify/orrery/inter.ttf --out .verify/orrery/baked \
  --size 2400 --samples 96 --passes face pointer lens
tools/orrery/web.sh .verify/orrery/baked
```

## Motion on the wall

Raised and titanium use a live Three.js perspective camera. Each block is a solid arc with its own start, end and colour. The raised face lifts the current block over 860 ms. The titanium face combines the modelled arcs and metal rim with the Cycles dial and hourly sun or moon. Both use the screen's configured local time.

The camera tilts towards the hand seven seconds before the minute, stays close through the transition and pulls back by ten seconds past. It moves closest at a scheduled start or end, more gently during a block and only slightly during free time. At 06:00 and 18:00 it uses a shallower angle to keep the digits legible. Reduced motion keeps the camera overhead and changes the block without easing. If WebGL is unavailable the SVG dial keeps time. Use `&dial=flat` for the fixed original.
