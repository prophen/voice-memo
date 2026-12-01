import { useId } from "react";
import { seeded } from "~/lib/weeks";
// Final firefly art (public/thoughtjar). Dark mode swaps in the glow version.
// A <picture> is used because next/image can't switch sources by color scheme.
export function Firefly({
  size = 62,
  motion,
}: {
  size?: number;
  motion?: "float" | "pulse";
}) {
  return (
    <picture className={motion ? `firefly ${motion}` : "firefly"}>
      <source
        srcSet="/thoughtjar/firefly-glow.png"
        media="(prefers-color-scheme: dark)"
      />
      <img
        src="/thoughtjar/firefly.png"
        alt=""
        width={size}
        height={size}
        decoding="async"
      />
    </picture>
  );
}

// Logo waveform at rest; while recording each bar's height follows the
// voice level. The centre bar is the current level and older levels ripple
// outward (the recorder sets --l0..--l4 on an ancestor).
// Proportions are measured from the logo lockup: thin side walls, a heavier
// base, and bars spaced across the wide window.
const REST = [3, 6, 10, 15, 21, 15, 10, 6, 3];
const MAX = [14, 20, 25, 29, 31, 29, 25, 20, 14];

// One spot per memo, in the order memos arrive, so earlier fireflies never
// move when a new one is caught. Coordinates are inside the jar's window.
const SLOTS: [number, number][] = [
  [14, 44],
  [31, 30],
  [24, 49],
  [19, 27],
  [36, 42],
  [12, 33],
  [28, 39],
  [37, 25],
  [20, 37],
  [26, 22],
  [11, 50],
  [37, 51],
  [32, 46],
  [16, 21],
];
export const JAR_CAPACITY = SLOTS.length;

export type JarFirefly = {
  id: string;
  /** 0..1: newest memos glow brightest. */
  glow: number;
  unfinished?: boolean;
};

export function Jar({
  fireflies = [],
  wave = true,
}: {
  /** Oldest first; only the newest JAR_CAPACITY are drawn. */
  fireflies?: JarFirefly[];
  wave?: boolean;
}) {
  // useId's punctuation is not safe inside url(#…) references everywhere.
  const id = `jar${useId().replace(/[^\w-]/g, "")}`;
  const shown = fireflies.slice(-JAR_CAPACITY);
  return (
    <svg
      className={shown.length ? "jar has-fireflies" : "jar"}
      viewBox="0 0 48 63"
      aria-hidden="true"
    >
      <defs>
        <radialGradient id={`${id}halo`}>
          <stop offset="0" stopColor="var(--glow)" stopOpacity="0.9" />
          <stop offset="1" stopColor="var(--glow)" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`${id}fill`} x1="0" y1="1" x2="0" y2="0">
          <stop offset="0" stopColor="var(--glow)" stopOpacity="0.85" />
          <stop offset="1" stopColor="var(--glow)" stopOpacity="0.35" />
        </linearGradient>
        <clipPath id={`${id}window`}>
          <rect x="5.7" y="16.7" width="36.6" height="37.6" rx="4" />
        </clipPath>
      </defs>
      <g fill="var(--amber)">
        <rect x="6.9" width="34.2" height="6.8" rx="3" />
        <rect x="8.2" y="8.5" width="31.6" height="5" rx="1.5" />
        <rect x="3" y="12.3" width="42" height="50.1" rx="9" />
      </g>
      <rect
        x="5.7"
        y="16.7"
        width="36.6"
        height="37.6"
        rx="4"
        fill="var(--inset)"
      />
      <g clipPath={`url(#${id}window)`}>
        {/* Rises with recording time; the recorder sets --fill (0..1). */}
        <rect
          className="jar-fill"
          x="5.7"
          y="16.7"
          width="36.6"
          height="37.6"
          fill={`url(#${id}fill)`}
        />
        {shown.map((fly, index) => {
          const [dx, dy] = seeded(fly.id);
          const [x, y] = SLOTS[index]!;
          const cx = x + (dx - 0.5) * 3;
          const cy = y + (dy - 0.5) * 3;
          return (
            <g
              key={fly.id}
              className={fly.unfinished ? "jar-fly unfinished" : "jar-fly"}
              style={
                {
                  "--glow-level": fly.glow.toFixed(2),
                  "--delay": `${(-dx * 4).toFixed(2)}s`,
                } as React.CSSProperties
              }
            >
              <circle
                cx={cx}
                cy={cy}
                r={6}
                fill={`url(#${id}halo)`}
                className="jar-fly-halo"
              />
              <circle cx={cx} cy={cy} r={2.1} className="jar-fly-body" />
            </g>
          );
        })}
      </g>
      {wave && (
        <g
          className="jar-wave"
          stroke="var(--amber)"
          strokeWidth="1.9"
          strokeLinecap="round"
        >
          {MAX.map((height, index) => (
            <line
              key={index}
              x1={24 + 3.7 * (index - 4)}
              x2={24 + 3.7 * (index - 4)}
              y1={35.5 - height / 2}
              y2={35.5 + height / 2}
              style={
                {
                  "--rest": REST[index]! / height,
                  "--lv": `var(--l${Math.abs(index - 4)}, 0)`,
                } as React.CSSProperties
              }
            />
          ))}
        </g>
      )}
    </svg>
  );
}
