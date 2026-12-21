#!/usr/bin/env bash
# Extract frames and contact sheets from a recorded video so Claude can look at motion.
# Usage: frames.sh <video.webm> <out-dir> <name> [fps] [sheet-fps]
#   frames:  <out-dir>/<name>-001.jpg ... at [fps] (default 10), 480 px wide
#   sheets:  <out-dir>/<name>-sheet-01.jpg ... 4x4 grids at [sheet-fps] (default 2)
set -euo pipefail
video="$1"; out="$2"; name="$3"; fps="${4:-10}"; sfps="${5:-2}"
command -v ffmpeg >/dev/null || { echo "ffmpeg not found: install it to get frames" >&2; exit 2; }
mkdir -p "$out"
ffmpeg -loglevel error -y -i "$video" -vf "fps=${fps},scale=480:-2" -q:v 5 "$out/${name}-%03d.jpg"
ffmpeg -loglevel error -y -i "$video" -vf "fps=${sfps},scale=360:-2,drawtext=text='%{pts\:hms}':x=6:y=6:fontsize=14:fontcolor=white:box=1:boxcolor=black@0.6,tile=4x4:padding=4:color=white" -q:v 4 "$out/${name}-sheet-%02d.jpg" 2>/dev/null \
  || ffmpeg -loglevel error -y -i "$video" -vf "fps=${sfps},scale=360:-2,tile=4x4:padding=4:color=white" -q:v 4 "$out/${name}-sheet-%02d.jpg"
ls "$out" | grep -c "^${name}-[0-9]" | xargs echo "frames:"
ls "$out" | grep -c "^${name}-sheet" | xargs echo "sheets:"
