import sharp from "sharp";
const formats = new Map([
  ["image/png", "png"],
  ["image/jpeg", "jpeg"],
  ["image/webp", "webp"],
]);
export const maxUpload = 8 * 1024 * 1024;

export async function normalize(bytes, mime) {
  if (!formats.has(mime) || !bytes.length || bytes.length > maxUpload)
    throw Error("Invalid upload");
  const source = sharp(bytes, {
    limitInputPixels: 25_000_000,
    failOn: "warning",
  });
  const meta = await source.metadata();
  if (
    meta.format !== formats.get(mime) ||
    (meta.pages ?? 1) !== 1 ||
    meta.width > 8192 ||
    meta.height > 8192
  )
    throw Error("Invalid image");
  // Re-encode after EXIF orientation. Sharp omits source metadata by default.
  return source
    .autoOrient()
    .resize(1600, 1600, { fit: "inside", withoutEnlargement: true })
    .flatten({ background: "#fff" })
    .jpeg({ quality: 88 })
    .toBuffer({ resolveWithObject: true });
}

export async function normalizeUpload(req, res) {
  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > maxUpload) return res.writeHead(413).end();
      chunks.push(chunk);
    }
    const { data, info } = await normalize(
      Buffer.concat(chunks),
      req.headers["content-type"],
    );
    res
      .writeHead(200, {
        "content-type": "image/jpeg",
        "x-width": info.width,
        "x-height": info.height,
      })
      .end(data);
  } catch {
    res.writeHead(400).end();
  }
}
