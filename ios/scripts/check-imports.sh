#!/bin/bash
set -eu
cd "$(dirname "$0")/../ThoughtjarCore"
fixtures=$(mktemp -d)
trap 'rm -rf "$fixtures"' EXIT
ffmpeg -v error -f lavfi -i sine=frequency=440:sample_rate=48000:duration=1 \
  "$fixtures/tone.wav" "$fixtures/tone.mp3" "$fixtures/tone.m4a" \
  -c:a libopus "$fixtures/tone.ogg" -c:a libopus "$fixtures/tone.webm"
ffmpeg -v error -i "$fixtures/tone.wav" -af "aselect='not(between(t,0.3,0.6))'" -c:a libopus "$fixtures/gap.webm"
printf '%s\n' ';FFMETADATA1' '[CHAPTER]' 'TIMEBASE=1/1000' 'START=0' 'END=1000' 'title=Tone' > "$fixtures/chapters.txt"
ffmpeg -v error -i "$fixtures/tone.m4a" -i "$fixtures/chapters.txt" -map_chapters 1 -c copy "$fixtures/chapters.m4a"
swift run ThoughtjarCoreChecks --imports "$fixtures"
