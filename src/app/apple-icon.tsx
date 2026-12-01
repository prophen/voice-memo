import { readFile } from "node:fs/promises";

// Keep the existing metadata route address alongside the shared SPA asset.
export const size = { width: 180, height: 180 };
export const contentType = "image/png";

export default async function AppleIcon() {
  const image = await readFile("public/apple-touch-icon.png");
  return new Response(new Uint8Array(image), {
    headers: { "Content-Type": contentType },
  });
}
