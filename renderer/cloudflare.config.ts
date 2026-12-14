import {
  triggers,
  bindings,
  defineConfig,
  defineContainer,
  exports,
} from "cf/config";
export default defineConfig(({ mode }) => {
  const live = mode === "live";
  const name = live
    ? "thoughtjar-render-production"
    : "thoughtjar-render-staging";
  const renderer = live
    ? defineContainer({
        name,
        schedulingPolicy: "durable-object",
        images: { story: { dockerfile: "./Dockerfile" } },
      })
    : defineContainer({
        name,
        image: { dockerfile: "./Dockerfile" },
        instanceType: "standard-3",
        maxInstances: 1,
      });
  return {
    worker: {
      name,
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
      env: {
        OUTPUT: bindings.r2({ name }),
        SCHEDULING: bindings.text(live ? "durable-object" : "legacy"),
      },
    },
    containers: [renderer],
  };
});
