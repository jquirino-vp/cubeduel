interface EloPoint {
  id: string;
  eloAfter: number;
  delta: number;
  reason: string;
  createdAt: string;
}

interface EloChartProps {
  history: EloPoint[];
  startingElo?: number;
}

export function EloChart({ history, startingElo = 1200 }: EloChartProps) {
  if (history.length === 0) {
    return (
      <div
        className="surface-card rounded-lg p-6"
        role="region"
        aria-label="Elo rating history"
      >
        <h2 className="text-lg font-semibold">Your Elo rating across completed matches</h2>
        <p className="mt-2 text-sm" style={{ color: "var(--ink-secondary)" }}>
          No rated matches yet. Complete a match in the lobby to plot your rating history.
        </p>
      </div>
    );
  }

  const points = [
    { label: "Start", elo: startingElo, delta: 0 },
    ...history.map((h, idx) => ({
      label: `Match ${idx + 1}`,
      elo: h.eloAfter,
      delta: h.delta,
    })),
  ];

  const width = 640;
  const height = 220;
  const padX = 48;
  const padY = 24;

  const elos = points.map((p) => p.elo);
  const minElo = Math.min(...elos) - 25;
  const maxElo = Math.max(...elos) + 25;
  const range = Math.max(50, maxElo - minElo);

  const coords = points.map((p, index) => {
    const x =
      points.length === 1
        ? padX
        : padX + (index / (points.length - 1)) * (width - padX * 2);
    const y = height - padY - ((p.elo - minElo) / range) * (height - padY * 2);
    return { ...p, x, y };
  });

  const polylinePoints = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(" ");
  const yTicks = [Math.round(minElo), Math.round((minElo + maxElo) / 2), Math.round(maxElo)];

  return (
    <section className="surface-card rounded-lg p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-semibold">Your Elo rating across completed matches</h2>
        <span className="font-timer text-sm" style={{ color: "var(--ink-secondary)" }}>
          {history.length} {history.length === 1 ? "rating update" : "rating updates"}
        </span>
      </div>

      <div className="mt-4 w-full overflow-x-auto">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          width={width}
          height={height}
          className="h-auto w-full"
          role="img"
          aria-label={`Line chart showing Elo rating from ${points[0]?.elo} to ${points[points.length - 1]?.elo}`}
        >
          {yTicks.map((tick) => {
            const y = height - padY - ((tick - minElo) / range) * (height - padY * 2);
            return (
              <g key={tick}>
                <line
                  x1={padX}
                  x2={width - padX}
                  y1={y}
                  y2={y}
                  stroke="var(--border-subtle)"
                  strokeWidth="1"
                />
                <text
                  x={padX - 8}
                  y={y + 4}
                  textAnchor="end"
                  fontSize="11"
                  fill="var(--ink-secondary)"
                  className="font-timer"
                >
                  {tick}
                </text>
              </g>
            );
          })}

          <polyline
            fill="none"
            stroke="var(--accent-text)"
            strokeWidth="2.5"
            points={polylinePoints}
          />

          {coords.map((c, idx) => (
            <circle
              key={idx}
              cx={c.x}
              cy={c.y}
              r="4"
              fill="var(--accent-text)"
            >
              <title>{`${c.label}: ${c.elo} Elo (${c.delta >= 0 ? `+${c.delta}` : c.delta})`}</title>
            </circle>
          ))}
        </svg>
      </div>
    </section>
  );
}
