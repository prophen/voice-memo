import { expect, it } from "vitest";
import { approach } from "../src/components/pip/smooth";
function run(fps: number, ms: number, tau: number) {
  let value = 0;
  const dt = 1000 / fps;
  const frames = Math.round(ms / dt);
  for (let n = 0; n < frames; n++) value = approach(value, 1, dt, tau);
  return value;
}
it("smooths by elapsed time, not frame count", () => {
  // 150ms of steady sound reaches the same level at 60fps and 15fps.
  expect(Math.abs(run(60, 150, 50) - run(15, 150, 50))).toBeLessThan(0.02);
  expect(run(15, 150, 50)).toBeGreaterThan(0.9);
});
it("clamps long gaps so a stalled frame doesn't overshoot", () => {
  expect(approach(0, 1, 10_000, 50)).toBeLessThanOrEqual(1);
});
