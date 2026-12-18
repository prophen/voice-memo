#!/usr/bin/env python3
"""Set the built app's bundle version to a unique, overridable build number."""
import os
from pathlib import Path
import plistlib
import sys
import time

if len(sys.argv) != 2:
    raise SystemExit('Usage: set-build-number.py <built Info.plist>')

build_number = os.environ.get('TESTFLIGHT_BUILD_NUMBER') or str(int(time.time()))
if not build_number.isascii() or not build_number.isdecimal() or int(build_number) < 1:
    raise SystemExit('TESTFLIGHT_BUILD_NUMBER must be a positive integer.')

info_plist = Path(sys.argv[1])
with info_plist.open('rb') as source:
    properties = plistlib.load(source)
properties['CFBundleVersion'] = build_number
with info_plist.open('wb') as destination:
    plistlib.dump(properties, destination, fmt=plistlib.FMT_XML, sort_keys=False)
