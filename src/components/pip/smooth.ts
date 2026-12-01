/**
 * Moves `value` toward `target` by an amount that depends on elapsed time,
 * not frame count, so slow and fast devices animate the same. `tau` is the
 * time constant in milliseconds (~63% of the way after `tau` ms).
 */
export function approach(
  value: number,
  target: number,
  dtMs: number,
  tau: number,
) {
  const step = 1 - Math.exp(-Math.max(0, Math.min(dtMs, 250)) / tau);
  return value + (target - value) * step;
}
