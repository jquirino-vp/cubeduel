# CubeDuel

Online 1v1 3x3 Rubik's Cube competition platform with Ranked/Unranked matchmaking, Chess.com-style Elo titles, optional Glicko-2 ratings, live WebRTC video (LiveKit), in-browser 6-face webcam cube verification, continuous presence & auto-stop tracking, phone QR dual-camera mode, and admin moderation. Built for ordinary stickered 3x3 cubes (no smart cube required).

## Current Status: Phases 1, 2, and 3 Complete

- **Phase 1**: Auth (Argon2id + `httpOnly` JWT cookies), Redis matchmaking, LiveKit dual video, WCA scrambles, local `performance.now()` timer (15s inspection + 8s/12s cues), chunked clip recording (7-day TTL), reports, Elo (`K=40/24/16`), and Admin moderation.
- **Phase 2 + Solo Practice Mode**: CIE Lab / CIEDE2000 color calibration, lighting warnings, pluggable `CubeDetector` + `OffscreenCanvas` Web Worker, guided 6-face scramble & 60s post-solve scans, 24-orientation matching, legality validation (parity/twist/flip), server-side re-validation + keyframes, Solo Practice Mode (`/practice`), and standalone `/dev/scanner`.
- **Phase 3 + Ranked/Unranked & Elo Titles**: Continuous cube presence & hand-occlusion tracking (>1.5s absence & cube-swap detection), optional Auto-Stop timing (+ >200ms manual reconciliation), randomized camera-check liveness challenges, phone QR side-camera mode (`/dualcam`), multi-factor anti-cheat risk scoring & statistical anomaly checks, Ranked & Unranked 1v1 queues, Elo title ladder (`PROV` -> `GM`), optional Glicko-2 (`RATING_SYSTEM=glicko2`), risk-sorted Admin queue + `AdminAuditLog`, camera consent + Privacy Policy (`/privacy`) + JSON export + account deletion + clip retention job, `/api/metrics`, Dockerfiles, `docker-compose.prod.yml`, CI, and VPS + TURN deployment guide.

> **Single-Camera Constraint**: One webcam sees at most 3 faces of a cube at once. Scramble verification and post-solve verification use a guided 6-face rotation scan (`F -> R -> B -> L -> U -> D`) locking each face after 10 consecutive stable frames.

## Workspace Layout

- `packages/shared`: Types, Zod schemas, Elo & Glicko-2 engines, Elo title ladder, anti-cheat risk scorer, Match State Machine, WCA 3x3 scrambles, 54-facelet simulator, 24-orientation matcher, legality validator.
- `packages/vision`: CIE Lab / CIEDE2000 calibration, lighting diagnostics, pluggable `CubeDetector`, 10-frame stability tracker, 6-face assembler, `CubePresenceTracker`, `MediaPipeHandsAdapter` + skin fallback, `AutoStopDetector`, and `LivenessChallengeVerifier`.
- `apps/server`: Fastify + Socket.IO + Prisma (PostgreSQL) + Redis + LiveKit + verification & risk routing + dual-cam QR pairing + privacy/retention + `/api/metrics` + Admin audit logs.
- `apps/web`: React + Vite + TypeScript + Tailwind CSS + Zustand frontend with light/dark themes, Lobby (Ranked/Unranked), Match Room, Practice Mode (`/practice`), Dev Scanner (`/dev/scanner`), Dual-Cam Phone Publisher (`/dualcam`), Profile (Elo graph, titles, export/delete), Privacy Policy (`/privacy`), and Admin Moderation.

## Local Setup & Run (Docker)

1. Copy environment variables:
   ```powershell
   Copy-Item .env.example .env
   ```
   Edit `.env` to set `JWT_SECRET`, `ADMIN_PASSWORD`, and optional `RATING_SYSTEM=elo` (or `glicko2`).

2. Install dependencies and start PostgreSQL, Redis, and LiveKit:
   ```powershell
   npm.cmd install
   docker compose up -d
   ```

3. Apply Prisma schema changes and seed the admin account:
   ```powershell
   npm.cmd run db:generate
   npm.cmd run db:migrate
   npm.cmd run db:seed
   ```
   *(If upgrading an existing Phase 1/2 local database to Phase 3, run `npm.cmd --workspace=@cubeduel/server run db:push` or create a new Prisma migration.)*

4. Build packages and launch server (`:4000`) + web (`:5173`):
   ```powershell
   npm.cmd run build
   npm.cmd run dev
   ```

## Tests & Quality Checks

```powershell
npm.cmd run lint
npm.cmd run typecheck
npm.cmd run test
npm.cmd run build
```

## Guides & Reports

- Phase 1 Manual QA: [docs/manual-test-phase1.md](docs/manual-test-phase1.md)
- Phase 2 Manual QA: [docs/manual-test-phase2.md](docs/manual-test-phase2.md)
- Single-VPS Production & TURN Deployment Guide: [docs/deployment.md](docs/deployment.md)
- Final Engineering Report (limitations, measured vision accuracy, backlog): [docs/final-report.md](docs/final-report.md)
