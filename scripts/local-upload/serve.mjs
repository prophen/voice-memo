import { X509Certificate } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:https";
import { createBackend, testOrigin } from "./backend.mjs";

const [flag, origin, chainFile, keyFile] = process.argv.slice(2);
if (flag !== "--listen-private" || !chainFile || !keyFile) {
  throw new Error(
    "After approval only: --listen-private HTTPS_ORIGIN CERT_CHAIN KEY",
  );
}
const target = testOrigin(origin);
const cert = readFileSync(chainFile);
const key = readFileSync(keyFile);
if (!new X509Certificate(cert).checkIP(target.hostname))
  throw new Error("Certificate must cover the configured private IP");
const backend = createBackend(origin, process.env.LOCAL_UPLOAD_PASSWORD);
const server = createServer(
  { cert, key, minVersion: "TLSv1.2" },
  backend.handle,
);
server.on("close", backend.close);
server.listen(Number(target.port || 443), target.hostname, () => {
  console.log("Local fixture:", origin, "Run directory:", backend.directory);
});
