#!/bin/sh
# Encodes the demo media from the frames scripts/record-demo.mjs wrote (lossless PNG, 60 fps, 2x):
#   docs/demo.mp4 and docs/demo-poster.webp  the website: full resolution, 60 fps H.264
#   docs/demo.webp                           the README: GitHub shows images inline but not
#                                            repo videos, so an animated WebP at 30 fps and the
#                                            768 px the README draws it at, lossy, so it stays
#                                            well under GitHub's 10 MB image proxy limit
#   scripts/encode-demo.sh <framesDir>   all three, from the recorded frames
#   scripts/encode-demo.sh               only docs/demo.webp, from docs/demo.mp4
set -e
F="$1"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
W="$(mktemp -d)"
trap 'rm -rf "$W"' EXIT
if [ -n "$F" ]; then
  ffmpeg -y -loglevel error -framerate 60 -i "$F/f%05d.png" -c:v libx264 -preset slow -crf 16 -tune animation \
    -pix_fmt yuv420p -movflags +faststart "$ROOT/docs/demo.mp4"
  cwebp -quiet -q 90 "$F/f00000.png" -o "$ROOT/docs/demo-poster.webp"
  ffmpeg -y -loglevel error -framerate 60 -i "$F/f%05d.png" -vf "fps=30,scale=768:-2:flags=lanczos" "$W/f%05d.png"
else
  ffmpeg -y -loglevel error -i "$ROOT/docs/demo.mp4" -vf "fps=30,scale=768:-2:flags=lanczos" "$W/f%05d.png"
fi
# A frame identical to the one before adds its time to that one.
python3 - "$W" <<'PY'
import sys, glob, os
from PIL import Image, ImageChops
dst = sys.argv[1]
kept, prev, step = [], None, 1000 / 30
for f in sorted(glob.glob(os.path.join(dst, "f*.png"))):
    im = Image.open(f).convert("RGB")
    if prev is not None and ImageChops.difference(im, prev).getbbox() is None:
        kept[-1][1] += step
        os.remove(f)
        continue
    prev = im
    kept.append([f, step])
with open(os.path.join(dst, "list.txt"), "w") as fh:
    for p, ms in kept:
        fh.write(f"-d {round(ms)} {p}\n")
PY
# shellcheck disable=SC2046
img2webp -loop 0 -lossy -q 60 -m 4 $(tr '\n' ' ' < "$W/list.txt") -o "$ROOT/docs/demo.webp"
ls -la "$ROOT/docs/demo.mp4" "$ROOT/docs/demo-poster.webp" "$ROOT/docs/demo.webp"
