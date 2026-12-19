#!/bin/bash
set -eu
cd "$(dirname "$0")/../ThoughtjarCore"
fixtures=$(mktemp -d)
trap 'rm -rf "$fixtures"' EXIT
ffmpeg -v error -f lavfi -i sine=frequency=440:sample_rate=48000:duration=1 \
  "$fixtures/tone.wav" "$fixtures/tone.mp3" "$fixtures/tone.m4a" \
  -c:a libopus "$fixtures/tone.ogg" -c:a libopus "$fixtures/tone.webm"
ffmpeg -v error -i "$fixtures/tone.wav" -af "aselect='not(between(t,0.3,0.6))'" -c:a libopus "$fixtures/gap.webm"
swift run ThoughtjarCoreChecks --imports "$fixtures"
