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

export function Jar() {
  return (
    <svg className="jar" viewBox="0 0 48 63" aria-hidden="true">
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
    </svg>
  );
}
