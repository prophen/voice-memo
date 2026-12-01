import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Thoughtjar",
    short_name: "Thoughtjar",
    description:
      "Record a thought, then get a transcript, summary, tags, a pull-quote, and drafts.",
    start_url: "/",
    display: "standalone",
    background_color: "#FFF8EC",
    theme_color: "#FFF8EC",
    icons: [
      { src: "/icon.png", type: "image/png", sizes: "512x512" },
      { src: "/apple-icon", type: "image/png", sizes: "180x180" },
    ],
  };
}
