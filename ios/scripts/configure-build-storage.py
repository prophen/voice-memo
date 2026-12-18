#!/usr/bin/env python3
"""Keep this project's generated Xcode data on the Expansion volume."""
import os
from pathlib import Path
import plistlib
import sys
import tempfile

volume = Path('/Volumes/Expansion')
if not volume.is_mount():
    print('Warning: /Volumes/Expansion is not mounted; using default Xcode build storage.', file=sys.stderr)
    raise SystemExit(0)

root = volume / 'Developer' / 'Thoughtjar'
for directory in ('DerivedData', 'SwiftPM'):
    (root / directory).mkdir(parents=True, exist_ok=True)

project = Path(__file__).resolve().parents[1] / 'Thoughtjar.xcodeproj'
settings = project / 'project.xcworkspace' / 'xcshareddata' / 'WorkspaceSettings.xcsettings'
settings.parent.mkdir(parents=True, exist_ok=True)
values = plistlib.loads(settings.read_bytes()) if settings.exists() else {}
values.update({
    'DerivedDataLocationStyle': 'AbsolutePath',
    'DerivedDataCustomLocation': str(root / 'DerivedData'),
})
with tempfile.NamedTemporaryFile(dir=settings.parent, delete=False) as output:
    temporary = Path(output.name)
    plistlib.dump(values, output)
os.replace(temporary, settings)
print(f'Thoughtjar Derived Data: {root / "DerivedData"}')
