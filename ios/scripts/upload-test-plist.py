"""Generate only the isolated Debug app's derived plist, without resolving hosts."""
import base64
from ipaddress import IPv4Address, IPv4Network
import os
from pathlib import Path
import plistlib
import re
import subprocess
import sys


def public_authority():
    path = Path(os.environ.get("UPLOAD_TEST_CA_FILE", ""))
    if not path.is_absolute() or not path.is_file():
        sys.exit("Set UPLOAD_TEST_CA_FILE to an absolute path to the public CA certificate.")
    raw = path.read_bytes()
    pem = re.fullmatch(rb"\s*-----BEGIN CERTIFICATE-----\s+([A-Za-z0-9+/=\s]+)-----END CERTIFICATE-----\s*", raw)
    der = base64.b64decode(b"".join(pem[1].split()), validate=True) if pem else raw
    # Require a single complete certificate, not a key, chain or trailing data.
    command = ["/usr/bin/openssl", "x509", "-inform", "DER"]
    parsed = subprocess.run(command + ["-outform", "DER"], input=der, capture_output=True)
    if parsed.returncode or parsed.stdout != der:
        sys.exit("Expected one public PEM or DER certificate only.")
    details = subprocess.run(command + ["-noout", "-text", "-checkend", "0"],
                             input=der, capture_output=True)
    if details.returncode or not re.search(rb"X509v3 Basic Constraints:\s*(?:critical\s*)?\n\s*CA:TRUE\b",
                                           details.stdout):
        sys.exit("Expected an unexpired CA certificate.")
    return der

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
info["UploadTestCA"] = public_authority()
with open(sys.argv[2], "wb") as output:
    plistlib.dump(info, output)
