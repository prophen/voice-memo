#!/usr/bin/env python3
"""Keep this project's generated Xcode data on the Expansion volume."""
import os
from pathlib import Path
import plistlib
import sys
import tempfile

volume = Path('/Volumes/Expansion')
root = volume / 'Developer' / 'Thoughtjar'
project = Path(__file__).resolve().parents[1] / 'Thoughtjar.xcodeproj'
settings = project / 'project.xcworkspace' / 'xcshareddata' / 'WorkspaceSettings.xcsettings'
values = plistlib.loads(settings.read_bytes()) if settings.exists() else {}
derived_data = str(root / 'DerivedData')
if volume.is_mount():
    for directory in ('DerivedData', 'SwiftPM'):
        (root / directory).mkdir(parents=True, exist_ok=True)
    settings.parent.mkdir(parents=True, exist_ok=True)
    values.update({
        'DerivedDataLocationStyle': 'AbsolutePath',
        'DerivedDataCustomLocation': derived_data,
    })
    print(f'Thoughtjar Derived Data: {derived_data}')
else:
    print('Warning: /Volumes/Expansion is not mounted; using default Xcode build storage.', file=sys.stderr)
    if values.get('DerivedDataCustomLocation') != derived_data:
        raise SystemExit(0)
    del values['DerivedDataCustomLocation']
    values.pop('DerivedDataLocationStyle', None)

with tempfile.NamedTemporaryFile(dir=settings.parent, delete=False) as output:
    temporary = Path(output.name)
    plistlib.dump(values, output)
os.replace(temporary, settings)
