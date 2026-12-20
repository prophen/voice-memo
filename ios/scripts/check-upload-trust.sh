#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
fixtures=$(mktemp -d)
trap 'rm -rf "$fixtures"' EXIT

cat > "$fixtures/ca.cnf" <<'EOF'
[req]
prompt=no
distinguished_name=dn
x509_extensions=ca
[dn]
CN=Synthetic Upload CA
[ca]
basicConstraints=critical,CA:TRUE
keyUsage=critical,keyCertSign,cRLSign
subjectKeyIdentifier=hash
EOF
for name in anchor other; do
  /usr/bin/openssl req -x509 -newkey rsa:2048 -nodes -sha256 -days 7 \
    -config "$fixtures/ca.cnf" -keyout "$fixtures/$name.key" -out "$fixtures/$name.pem"
  /usr/bin/openssl x509 -in "$fixtures/$name.pem" -outform DER -out "$fixtures/$name.der"
done
cat > "$fixtures/server.cnf" <<'EOF'
basicConstraints=critical,CA:FALSE
keyUsage=critical,digitalSignature,keyEncipherment
extendedKeyUsage=serverAuth
subjectAltName=IP:192.168.1.20
EOF
/usr/bin/openssl req -new -newkey rsa:2048 -nodes -subj /CN=synthetic.invalid \
  -keyout /dev/null -out "$fixtures/server.csr"
/usr/bin/openssl x509 -req -in "$fixtures/server.csr" -CA "$fixtures/anchor.pem" \
  -CAkey "$fixtures/anchor.key" -set_serial 42 -sha256 -days 1 -extfile "$fixtures/server.cnf" \
  -outform DER -out "$fixtures/server.der"

if [[ $(uname -s) != Darwin ]]; then
  /usr/bin/openssl x509 -inform DER -in "$fixtures/server.der" -out "$fixtures/server.pem"
  verify() { /usr/bin/openssl verify -purpose sslserver "$@" "$fixtures/server.pem"; }
  verify -CAfile "$fixtures/anchor.pem" -verify_ip 192.168.1.20
  if verify -CAfile "$fixtures/other.pem" 2>/dev/null ||
     verify -CAfile "$fixtures/anchor.pem" -verify_ip 192.168.1.21 2>/dev/null ||
     verify -CAfile "$fixtures/anchor.pem" -attime "$(($(date +%s) + 172800))" 2>/dev/null; then
    echo "Invalid fixture unexpectedly accepted" >&2
    exit 1
  fi
  echo "OpenSSL fixtures only; Apple trust checks and build require macOS."
  [[ ${1:-} != --build ]] || exit 1
  exit 0
fi
swiftc -target "$(uname -m)-apple-macosx14.0" -swift-version 6 -D DEBUG -D LOCAL_UPLOAD UploadTest/UploadTrust.swift \
  scripts/UploadTrustChecks.swift -o "$fixtures/check"
"$fixtures/check" "$fixtures"
if [[ ${1:-} == --build ]]; then
  xcodegen generate --spec LocalUpload.yml
  xcodebuild -project ThoughtjarUpload.xcodeproj -scheme ThoughtjarUpload \
    -configuration Debug -destination 'generic/platform=iOS' CODE_SIGNING_ALLOWED=NO \
    UPLOAD_TEST_ORIGIN=https://192.168.1.20:8443 UPLOAD_TEST_CA_FILE="$fixtures/anchor.pem" build
fi
