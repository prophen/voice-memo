#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
if [[ ! -d WebRTC.xcframework ]]; then
    tmp=$(mktemp -d)
    trap 'rm -rf "$tmp"' EXIT
    curl -fsSL https://github.com/stasel/WebRTC/releases/download/159.0.0/WebRTC-M159.xcframework.zip -o "$tmp/rtc.zip"
    echo "34c3be7fbb40818e1f56215d58998811771692c8324d4583a1237ecc6fbaffa7  $tmp/rtc.zip" | shasum -a 256 -c -
    unzip -q "$tmp/rtc.zip" -d "$tmp"
    mv "$tmp/WebRTC.xcframework" .
fi
xcodegen generate
xcodegen generate --spec PeerDemo.yml
