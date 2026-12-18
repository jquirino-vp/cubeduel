import { useEffect, useState } from "react";
import { parseScrambleMoves } from "@cubeduel/shared";

interface ScrambleDisplayProps {
  scramble: string;
  interactive?: boolean;
}

export function ScrambleDisplay({ scramble, interactive = true }: ScrambleDisplayProps) {
  const moves = parseScrambleMoves(scramble);
  const [currentIndex, setCurrentIndex] = useState(0);

  useEffect(() => {
    setCurrentIndex(0);
  }, [scramble]);

  return (
    <section
      aria-label="Official 3x3 scramble"
      className="arena-panel p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-sm font-bold uppercase tracking-wide" style={{ color: "var(--ink-primary)" }}>
          Official WCA 3x3 Scramble (Green Front, White Top)
        </h2>
        {interactive && moves.length > 0 && (
          <span className="font-timer text-xs font-semibold" style={{ color: "var(--ink-secondary)" }}>
            Move {Math.min(currentIndex + 1, moves.length)} of {moves.length}
          </span>
        )}
      </div>

      <div className="mt-3 flex flex-wrap gap-2" role="list">
        {moves.map((move, idx) => {
          const isCurrent = interactive && idx === currentIndex;
          const isCompleted = interactive && idx < currentIndex;

          return (
            <button
              key={`${idx}-${move}`}
              type="button"
              disabled={!interactive}
              onClick={() => setCurrentIndex(idx)}
              aria-current={isCurrent ? "step" : undefined}
              className="font-timer min-h-11 min-w-11 px-2.5 rounded-sm text-lg font-bold transition-colors"
              style={{
                backgroundColor: isCurrent
                  ? "var(--accent)"
                  : isCompleted
                    ? "var(--ready-surface)"
                    : "var(--bg-subtle)",
                color: isCurrent
                  ? "var(--accent-ink)"
                  : isCompleted
                    ? "var(--ready)"
                    : "var(--ink-primary)",
                border: isCurrent
                  ? "1px solid var(--accent)"
                  : "1px solid var(--border-subtle)",
              }}
            >
              {move}
            </button>
          );
        })}
      </div>

      {interactive && moves.length > 0 && (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="btn-secondary text-sm"
            disabled={currentIndex === 0}
            onClick={() => setCurrentIndex((i) => Math.max(0, i - 1))}
          >
            Previous move
          </button>
          <button
            type="button"
            className="btn-primary text-sm"
            disabled={currentIndex >= moves.length - 1}
            onClick={() => setCurrentIndex((i) => Math.min(moves.length - 1, i + 1))}
          >
            Next move
          </button>
          <button
            type="button"
            className="btn-secondary text-sm"
            onClick={() => setCurrentIndex(0)}
          >
            Reset highlight
          </button>
        </div>
      )}
    </section>
  );
}
