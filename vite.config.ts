import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";
const file = (path: string) => fileURLToPath(new URL(path, import.meta.url));
export default defineConfig({
  root: file("./src/spa"),
  envDir: file("./src/spa"), // Never load the project's server secret files into Vite.
  publicDir: file("./public"),
  resolve: {
    alias: [
      {
        find: "~/components/navigation",
        replacement: file("./src/spa/navigation.tsx"),
      },
      {
        find: "~/components/brand-image",
        replacement: file("./src/spa/brand-image.tsx"),
      },
      { find: "~", replacement: file("./src") },
    ],
  },
  build: {
    outDir: file("./.edge-ui"),
    emptyOutDir: true,
    sourcemap: false,
    target: "es2022",
  },
});
