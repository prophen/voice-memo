"use client";

import { useEffect } from "react";

/** Page-reading tools shared by the Next.js and edge app shells. */
export function WebMCP() {
  useEffect(() => {
    let cancelled = false;
    let dispose: (() => void) | undefined;

    async function initialize() {
      // Load only in the browser; preserve native WebMCP when available.
      await import("webmcpx/polyfill");
      const { register } = await import("webmcpx");
      if (cancelled) return;
      const registration = await register();
      if (cancelled) registration.dispose();
      else dispose = () => registration.dispose();
      if (registration.failed.length) {
        console.warn("Thoughtjar WebMCP registration failed", registration.failed);
      }
    }

    void initialize().catch((error: unknown) => {
      console.warn("Thoughtjar WebMCP unavailable", error);
    });
    return () => {
      cancelled = true;
      dispose?.();
    };
  }, []);

  return null;
}
