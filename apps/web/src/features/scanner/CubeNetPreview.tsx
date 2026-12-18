import type { CubeColor, FaceName } from "@cubeduel/shared";

const STICKER_HEX: Record<string, { bg: string; fg: string }> = {
  W: { bg: "#F8F8F5", fg: "#161513" },
  U: { bg: "#F8F8F5", fg: "#161513" },
  Y: { bg: "#F2D524", fg: "#161513" },
  D: { bg: "#F2D524", fg: "#161513" },
  R: { bg: "#C81E24", fg: "#FFFFFF" },
  O: { bg: "#E86C14", fg: "#161513" },
  L: { bg: "#E86C14", fg: "#161513" },
  G: { bg: "#178A44", fg: "#FFFFFF" },
  F: { bg: "#178A44", fg: "#FFFFFF" },
  B: { bg: "#1D4ED8", fg: "#FFFFFF" },
};

interface CubeNetPreviewProps {
  facelets: string;
  highlightSuspectFaces?: FaceName[];
}

function FaceGrid({
  label,
  stickers,
  suspect,
}: {
  label: FaceName;
  stickers: string;
  suspect: boolean;
}) {
  return (
    <div
      className="p-1 rounded border"
      style={{
        borderColor: suspect ? "var(--danger)" : "var(--border-subtle)",
        backgroundColor: suspect ? "var(--danger-surface)" : "var(--bg-subtle)",
      }}
      aria-label={`Face ${label}: ${stickers}`}
    >
      <div className="grid grid-cols-3 gap-0.5">
        {stickers.split("").map((ch, idx) => {
          const palette = STICKER_HEX[ch as CubeColor] ?? { bg: "#777777", fg: "#FFFFFF" };
          return (
            <span
              key={idx}
              className="font-timer flex h-6 w-6 items-center justify-center rounded-xs text-[11px] font-bold"
              style={{ backgroundColor: palette.bg, color: palette.fg }}
            >
              {ch}
            </span>
          );
        })}
      </div>
    </div>
  );
}

export function CubeNetPreview({
  facelets,
  highlightSuspectFaces = [],
}: CubeNetPreviewProps) {
  if (facelets.length !== 54) return null;

  const faces: Record<FaceName, string> = {
    U: facelets.slice(0, 9),
    R: facelets.slice(9, 18),
    F: facelets.slice(18, 27),
    D: facelets.slice(27, 36),
    L: facelets.slice(36, 45),
    B: facelets.slice(45, 54),
  };

  const isSuspect = (f: FaceName) => highlightSuspectFaces.includes(f);

  return (
    <div className="overflow-x-auto">
      <div className="inline-grid grid-cols-4 gap-2 p-2">
        <div />
        <FaceGrid label="U" stickers={faces.U} suspect={isSuspect("U")} />
        <div />
        <div />

        <FaceGrid label="L" stickers={faces.L} suspect={isSuspect("L")} />
        <FaceGrid label="F" stickers={faces.F} suspect={isSuspect("F")} />
        <FaceGrid label="R" stickers={faces.R} suspect={isSuspect("R")} />
        <FaceGrid label="B" stickers={faces.B} suspect={isSuspect("B")} />

        <div />
        <FaceGrid label="D" stickers={faces.D} suspect={isSuspect("D")} />
        <div />
        <div />
      </div>
    </div>
  );
}
