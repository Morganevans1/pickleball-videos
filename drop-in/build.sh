#!/usr/bin/env bash
# Builds "Drop In" (:30, 1080x1920 for Instagram) from source -> out/DropIn_30.mp4
# Needs: node (+ npm install here), playwright Chromium, python3 + numpy + scipy, ffmpeg, and the sibling
# folders ../bounce-machine (people, fonts, logo) and ../find-your-bounce (shared synths).
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p out/seg data assets/music
FRAMES=900; JOBS=${JOBS:-4}

if [[ ! -f data/sim.bin ]]; then
  echo "== physics bake (Rapier, ~1 min)"
  node sim/bake.mjs data
fi

MUSIC=assets/music/cat-walk.mp3   # "Cat Walk" by Arulo, Mixkit Stock Music Free License (not committed)
if [[ ! -f $MUSIC ]]; then
  SC=${SHOTCRAFT:-../../vincentwei1021/video-shotcraft}/assets/audio/bgm/cat-walk.mp3
  if [[ -f $SC ]]; then cp "$SC" "$MUSIC"; else curl -fsSL -o "$MUSIC" https://assets.mixkit.co/music/371/371.mp3; fi
fi

echo "== soundtrack (music + every contact in the bake)"
python3 audio.py "$MUSIC" out/soundtrack.wav

if [[ -z "${SKIP_RENDER:-}" ]]; then
  echo "== picture ($JOBS parallel renderers)"
  per=$(( (FRAMES + JOBS - 1) / JOBS )); : > out/segs.txt
  for i in $(seq 0 $((JOBS - 1))); do
    s=$((i * per)); e=$(( (i + 1) * per )); (( e > FRAMES )) && e=$FRAMES
    echo "file 'seg/seg$i.mkv'" >> out/segs.txt
    node render.js video "out/seg/seg$i.mkv" $s $e > "out/seg/seg$i.log" 2>&1 &
  done
  wait
fi

echo "== loudness (-14 LUFS, -1 dBTP: Instagram normalises to about -14)"
m=$(ffmpeg -hide_banner -nostats -i out/soundtrack.wav -af "loudnorm=I=-14:TP=-1:LRA=11:print_format=json" -f null - 2>&1 | sed -n '/^{/,/^}/p')
get() { echo "$m" | python3 -c "import json,sys;print(json.load(sys.stdin)['$1'])"; }
ffmpeg -v error -y -i out/soundtrack.wav -af "loudnorm=I=-14:TP=-1:LRA=11:measured_I=$(get input_i):measured_TP=$(get input_tp):measured_LRA=$(get input_lra):measured_thresh=$(get input_thresh):offset=$(get target_offset):linear=true" -ar 48000 -c:a pcm_s24le out/soundtrack_web.wav

echo "== encode"
ffmpeg -v error -y -f concat -safe 0 -i out/segs.txt -i out/soundtrack_web.wav -map 0:v -map 1:a \
  -vf "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p" -c:v libx264 -preset slow -crf 17 -maxrate 14M -bufsize 28M \
  -profile:v high -r 30 -g 15 -colorspace bt709 -color_primaries bt709 -color_trc bt709 \
  -c:a aac -b:a 320k -ar 48000 -movflags +faststart -shortest out/DropIn_30.mp4
ls -la out/DropIn_30.mp4
