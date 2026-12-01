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
const REST = [3, 6, 10, 15, 21, 15, 10, 6, 3];
const MAX = [14, 20, 25, 29, 31, 29, 25, 20, 14];

export function Jar() {
  return (
    <svg className="jar" viewBox="0 0 48 62" aria-hidden="true">
      <g fill="var(--amber)">
        <rect x="7" width="34" height="7.5" rx="3.2" />
        <rect x="10" y="9" width="28" height="5" rx="1.5" />
        <rect x="3" y="12.5" width="42" height="49.5" rx="11.5" />
      </g>
      <rect
        x="8.5"
        y="20"
        width="31"
        height="34"
        rx="7"
        fill="var(--inset)"
      />
      <g
        className="jar-wave"
        stroke="var(--amber)"
        strokeWidth="1.8"
        strokeLinecap="round"
      >
        {MAX.map((height, index) => (
          <line
            key={index}
            x1={12 + 3 * index}
            x2={12 + 3 * index}
            y1={37 - height / 2}
            y2={37 + height / 2}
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
