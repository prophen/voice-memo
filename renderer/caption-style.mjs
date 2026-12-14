// Both the editor and the offline renderer use these local, allowlisted choices.
export const fonts = {
  Sans: '"DejaVu Sans", Arial, sans-serif',
  Serif: '"DejaVu Serif", Georgia, serif',
  Mono: '"DejaVu Sans Mono", "Courier New", monospace',
};
export const palettes = {
  Midnight: {
    text: "#fff5da",
    base: "#101b24",
    glow: "hsl(var(--hue,175) 43% 27%)",
    accent: "#f5bd79",
  },
  Paper: {
    text: "#382819",
    base: "#fff7e6",
    glow: "#edc695",
    accent: "#97441d",
  },
  Berry: {
    text: "#ffd7e9",
    base: "#291529",
    glow: "#732749",
    accent: "#ff91bf",
  },
  Ocean: {
    text: "#bff9ff",
    base: "#091634",
    glow: "#17467a",
    accent: "#64e9ee",
  },
  Forest: {
    text: "#ddffba",
    base: "#0d261f",
    glow: "#275138",
    accent: "#b2e783",
  },
};
export const fontNames = /** @type {(keyof typeof fonts)[]} */ (
  Object.keys(fonts)
);
export const paletteNames = /** @type {(keyof typeof palettes)[]} */ (
  Object.keys(palettes)
);
export const defaultAppearance = /** @type {const} */ ({
  font: "Sans",
  palette: "Midnight",
});
