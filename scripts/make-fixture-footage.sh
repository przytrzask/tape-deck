#!/usr/bin/env bash
# Writes a small fixture footage folder for the media and core tests.
# Usage: scripts/make-fixture-footage.sh <footage-dir>
# Creates <footage-dir>/fixture-trip (one clip per case the probe must handle)
# and <footage-dir>/second-trip. Needs ffmpeg and perl on PATH.
set -euo pipefail

out=${1:?usage: make-fixture-footage.sh <footage-dir>}
trip="$out/fixture-trip"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir -p "$trip" "$out/second-trip"

source_clip() {
  local size=$1 target=$2 audio=$3
  local inputs=(-f lavfi -i "testsrc2=size=${size}:rate=30:duration=1")
  local codecs=(-c:v libx264 -pix_fmt yuv420p -g 30)
  if [[ $audio == yes ]]; then
    inputs+=(-f lavfi -i "sine=frequency=440:duration=1")
    codecs+=(-c:a aac -b:a 64k -shortest)
  fi
  ffmpeg -v error -y "${inputs[@]}" "${codecs[@]}" "$target"
}

tag_camera() {
  local input=$1 target=$2 encoder=$3 created=$4 rotation=$5
  local rotate=()
  if [[ $rotation != 0 ]]; then
    rotate=(-display_rotation:v:0 "$rotation")
  fi
  ffmpeg -v error -y ${rotate[@]+"${rotate[@]}"} -i "$input" -map 0 -c copy -fflags +bitexact \
    -metadata title="$encoder" -metadata creation_time="$created" -timecode 20:45:57:05 -f mp4 "$target"
  perl -0777 -pi -e 's/\xa9nam/\xa9too/g' "$target"
}

source_clip 320x180 "$work/land.mp4" yes
source_clip 160x90 "$work/land-lrf.mp4" yes
source_clip 180x320 "$work/tall.mp4" yes

tag_camera "$work/land.mp4" "$trip/DJI_20260114203205_0002_D.MP4" "DJI OsmoPocket3" 2026-01-14T19:32:05Z 0
tag_camera "$work/land-lrf.mp4" "$trip/DJI_20260114203205_0002_D.LRF" "DJI OsmoPocket3" 2026-01-14T19:32:05Z 0
tag_camera "$work/tall.mp4" "$trip/DJI_20260114203350_0003_D.MP4" "DJI OsmoPocket3" 2026-01-14T19:33:50Z 0
tag_camera "$work/tall.mp4" "$trip/DJI_20260115170814_0004_D.MP4" "DJI OsmoPocket3" 2026-01-15T16:08:14Z -90
tag_camera "$work/land.mp4" "$trip/DJI_0012.MP4" "DJIAction2" 2000-01-06T10:00:00Z 0
tag_camera "$work/land.mp4" "$trip/DJI_0013.MP4" "DJIAction2" 2000-01-06T10:05:00Z 180

ffmpeg -v error -y -i "$work/land.mp4" -map 0 -c copy -metadata creation_time=2023-07-01T10:00:00Z \
  -metadata:s:v:0 handler_name=$'\x10DJI.AVC' "$trip/DJI_0703.MP4"

ffmpeg -v error -y -f lavfi -i "testsrc2=size=320x180:rate=30:duration=1" -f lavfi -i "sine=frequency=330:duration=1" \
  -vf setparams=color_primaries=bt2020:color_trc=arib-std-b67:colorspace=bt2020nc -c:v libx264 -pix_fmt yuv420p \
  -c:a aac -b:a 64k -shortest -movflags use_metadata_tags \
  -metadata com.apple.quicktime.make=Apple -metadata "com.apple.quicktime.model=iPhone 12 mini" \
  -metadata com.apple.quicktime.creationdate=2022-07-19T17:57:32+0200 "$trip/IMG_0001.MOV"

printf 'not a video\n' > "$trip/._DJI_0012.MP4"
printf 'notes\n' > "$trip/notes.txt"
cp "$work/land.mp4" "$out/second-trip/clip.mp4"
