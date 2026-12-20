"""Generate only the isolated Debug app's derived plist, without resolving hosts."""
from ipaddress import IPv4Address, IPv4Network
import os
import plistlib
import re
import sys

conditions = os.environ.get("SWIFT_ACTIVE_COMPILATION_CONDITIONS", "").split()
if (os.environ.get("CONFIGURATION") != "Debug"
        or os.environ.get("PRODUCT_BUNDLE_IDENTIFIER") != "app.thoughtjar.uploadtest"
        or not {"DEBUG", "LOCAL_UPLOAD"}.issubset(conditions)
        or {"LOCAL_PIP", "LIVE_PIP"}.intersection(conditions)):
    sys.exit("Expected the isolated upload Debug target.")

origin = os.environ.get("UPLOAD_TEST_ORIGIN", "")
match = re.fullmatch(r"https://([0-9.]+)(?::([1-9][0-9]{0,4}))?", origin)
try:
    address = IPv4Address(match[1]) if match else None
except ValueError:
    address = None
if (not address or str(address) != match[1] or int(match[2] or 443) > 65535
        or not any(address in IPv4Network(block) for block in
                   ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"))):
    sys.exit("Set UPLOAD_TEST_ORIGIN to https://<private IPv4>[:port], without a path.")

with open(sys.argv[1], "rb") as source:
    info = plistlib.load(source)
info["UploadTestOrigin"] = origin
with open(sys.argv[2], "wb") as output:
    plistlib.dump(info, output)
