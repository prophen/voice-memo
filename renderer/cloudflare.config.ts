import {
  triggers,
  bindings,
  defineConfig,
  defineContainer,
  exports,
} from "cf/config";
const renderer = defineContainer({
  name: "thoughtjar-render-staging",
  image: { dockerfile: "./Dockerfile" },
  instanceType: "standard-3",
  maxInstances: 1,
});
export default defineConfig({
  worker: {
    name: "thoughtjar-render-staging",
    compatibilityDate: "2026-12-01",
    entrypoint: "./worker.mjs",
    workersDev: true,
    triggers: [triggers.scheduled({ schedule: "* * * * *" })],
    previewUrls: false,
    exports: {
      Renderer: exports.durableObject({
        storage: "sqlite",
        container: renderer,
      }),
    },
    env: { OUTPUT: bindings.r2({ name: "thoughtjar-render-staging" }) },
  },
  containers: [renderer],
});
