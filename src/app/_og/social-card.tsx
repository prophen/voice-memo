import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";

// Shared by opengraph-image and twitter-image. Satori cannot read woff2, so
// _og holds TTF copies of the brand fonts (Nunito, Inter; SIL OFL 1.1) and the
// logo and firefly pre-sized to the exact pixels drawn (Satori scales blurrily).
//
// Both image routes are prerendered at build time, when src/ exists. The
// deploy package ships only .next (no src/), yet Next still imports this
// module at request time to build the og:/twitter: tags. So never touch the
// filesystem at module scope: assets load only when an image is drawn.
let assets: Promise<[Buffer, Buffer, Buffer, string, string]> | undefined;
const file = (...path: string[]) => readFile(join(process.cwd(), ...path));
const dataUrl = (name: string) =>
  file("src/app/_og", name).then(
    (png) => `data:image/png;base64,${png.toString("base64")}`,
  );
const loadAssets = () =>
  (assets ??= Promise.all([
    file("src/app/_og", "nunito-800.ttf"),
    file("src/app/_og", "inter-500.ttf"),
    file("src/app/_og", "inter-600.ttf"),
    dataUrl("logo.png"),
    dataUrl("firefly.png"),
  ]));

export const socialAlt =
  "Thoughtjar: record a thought, get a transcript, summary, tags, a pull-quote, and drafts.";
export const socialSize = { width: 1200, height: 630 };

// Thoughtjar tokens (see src/styles/globals.css).
const cream = "#FFF8EC";
const cream100 = "#FFFDF7";
const cream300 = "#F3E1C2";
const glowSoft = "#FFF3C4";
const ink = "#3B2A1A";
const inkMuted = "#7A6450";
const amber800 = "#8F5210";

export async function socialCard() {
  const [nunito, inter500, inter600, logo, firefly] = await loadAssets();
  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        background: cream,
        color: ink,
        fontFamily: "Inter",
        padding: "0 72px",
      }}
    >
      {/* Brand and copy */}
      <div style={{ display: "flex", flexDirection: "column", width: 600 }}>
        {/* eslint-disable-next-line @next/next/no-img-element -- Satori needs a plain img */}
        <img src={logo} width={242} height={120} alt="" />
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            marginTop: 32,
            fontFamily: "Nunito",
            fontSize: 64,
            lineHeight: 1.08,
            letterSpacing: "-0.01em",
          }}
        >
          <span>Say it out loud.</span>
          <span style={{ color: amber800 }}>Keep what matters.</span>
        </div>
        <div
          style={{
            marginTop: 22,
            fontSize: 27,
            lineHeight: 1.4,
            color: inkMuted,
            fontWeight: 500,
          }}
        >
          Record a thought. Get the transcript, a summary, tags and drafts.
        </div>
      </div>

      {/* Sample memo with the firefly perched on it */}
      <div
        style={{
          display: "flex",
          position: "relative",
          width: 420,
          marginTop: 70,
        }}
      >
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            width: "100%",
            padding: "26px 28px",
            background: cream100,
            border: `1.5px solid ${cream300}`,
            borderRadius: 12,
            boxShadow: "0 10px 30px -10px rgba(166,95,20,0.35)",
          }}
        >
          <span style={{ fontFamily: "Nunito", fontSize: 27 }}>
            The bakery idea, again
          </span>
          <span
            style={{
              marginTop: 8,
              fontSize: 20,
              lineHeight: 1.4,
              color: inkMuted,
              fontWeight: 500,
            }}
          >
            Test a market stand with three loaves before committing.
          </span>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              marginTop: 16,
            }}
          >
            <div style={{ display: "flex", gap: 8 }}>
              {["ideas", "food"].map((tag) => (
                <span
                  key={tag}
                  style={{
                    background: glowSoft,
                    borderRadius: 6,
                    padding: "3px 12px",
                    fontSize: 18,
                    fontWeight: 600,
                  }}
                >
                  {tag}
                </span>
              ))}
            </div>
            <span style={{ fontSize: 21, fontWeight: 600 }}>2:14</span>
          </div>
        </div>
        {/* eslint-disable-next-line @next/next/no-img-element -- Satori needs a plain img */}
        <img
          src={firefly}
          width={132}
          height={139}
          alt=""
          style={{ position: "absolute", top: -104, right: -22 }}
        />
      </div>
    </div>,
    {
      ...socialSize,
      fonts: [
        { name: "Nunito", data: nunito, weight: 800, style: "normal" },
        { name: "Inter", data: inter500, weight: 500, style: "normal" },
        { name: "Inter", data: inter600, weight: 600, style: "normal" },
      ],
    },
  );
}
