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

export function Jar({ fill }: { fill: number }) {
  return (
    <svg className="jar" viewBox="0 0 48 62" aria-hidden="true">
      <g fill="var(--amber)">
        <rect x="7" width="34" height="7.5" rx="3.2" />
        <rect x="10" y="9" width="28" height="5" rx="1.5" />
        <rect x="3" y="12.5" width="42" height="49.5" rx="11.5" />
      </g>
      <svg x="8.5" y="20" width="31" height="34" className="jar-window">
        <rect width="31" height="34" fill="var(--inset)" />
        <rect
          className="jar-fill"
          y={34 * (1 - fill)}
          width="31"
          height={34 * fill}
          fill="var(--glow)"
        />
      </svg>
      <g stroke="var(--amber)" strokeWidth="1.8" strokeLinecap="round">
        {[3, 6, 10, 15, 21, 15, 10, 6, 3].map((height, index) => (
          <line
            key={index}
            x1={12 + 3 * index}
            x2={12 + 3 * index}
            y1={37 - height / 2}
            y2={37 + height / 2}
          />
        ))}
      </g>
    </svg>
  );
}
