// Geometric 3x3 Rubik's cube face emblem used strictly as the CubeDuel brand mark.
export function CubeMark({ size = 24 }: { size?: number }) {
  const cells = [
    "var(--cube-o)",
    "var(--cube-w)",
    "var(--cube-b)",
    "var(--cube-g)",
    "var(--cube-o)",
    "var(--cube-y)",
    "var(--cube-r)",
    "var(--cube-g)",
    "var(--cube-o)",
  ];

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden="true"
      className="shrink-0"
    >
      <rect x="0" y="0" width="24" height="24" rx="2" fill="var(--ink-primary)" />
      {cells.map((fill, idx) => {
        const col = idx % 3;
        const row = Math.floor(idx / 3);
        return (
          <rect
            key={idx}
            x={2 + col * 7}
            y={2 + row * 7}
            width="6"
            height="6"
            rx="0.75"
            fill={fill}
          />
        );
      })}
    </svg>
  );
}

export function CubeSpectrumRail() {
  return (
    <div className="cube-rail" aria-hidden="true">
      <span style={{ backgroundColor: "var(--cube-w)" }} />
      <span style={{ backgroundColor: "var(--cube-y)" }} />
      <span style={{ backgroundColor: "var(--cube-g)" }} />
      <span style={{ backgroundColor: "var(--cube-b)" }} />
      <span style={{ backgroundColor: "var(--cube-r)" }} />
      <span style={{ backgroundColor: "var(--cube-o)" }} />
    </div>
  );
}
