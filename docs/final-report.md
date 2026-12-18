# CubeDuel Final Engineering Report (Phases 1 to 3)

## 1. Delivered Scope

- **Phase 1**: Account auth (Argon2id + `httpOnly` JWT cookies), widening-window Redis matchmaking, LiveKit WebRTC live dual video, WCA 3x3 scramble generation, `performance.now()` local solve timer with 15s inspection + 8s/12s cues, chunked evidence clip storage (local/S3, 7-day TTL), reporting, Elo ratings (`K=40/24/16`), and Admin moderation.
- **Phase 2 + Solo Practice Mode**: CIE Lab / CIEDE2000 color calibration with lighting warnings, pluggable `CubeDetector` interface (fast grid + OpenCV.js quad hook), `OffscreenCanvas` Web Worker vision runner, guided 6-face rotation scanner (10-frame stability lock, 60-second post-solve window), 54-facelet 3x3 simulator & 24-orientation matcher, complete cube legality validator (counts, Western chirality, corner twist mod 3, edge flip mod 2, permutation parity), server-side re-validation & JPEG keyframe persistence, Solo Practice Mode (`/practice`), and standalone `/dev/scanner`.
- **Phase 3 + Ranked/Unranked & Elo Titles**: Continuous cube presence tracking (>1.5s absence and cube-swap leave/re-enter detection), hand-occlusion detection (`MediaPipeHandsAdapter` + YCbCr skin fallback), optional Auto-Stop timing with frame-latency readout and >200ms manual reconciliation, randomized camera-check liveness challenges, phone QR dual-camera mode (`/dualcam` + `Dual-Cam Verified` badge), multi-factor anti-cheat risk scorer (`LOW` / `MEDIUM` / `HIGH`) + statistical speed anomaly detection, provisional ratings + Elo title ladder (`PROV`, `NOV`, `CLB`, `CMP`, `EXP`, `CM`, `NM`, `IM`, `GM`), Glicko-2 behind `RATING_SYSTEM=glicko2`, Ranked & Unranked 1v1 matchmaking pools, risk-sorted Admin review queue + persisted `AdminAuditLog`, first-match camera consent + Privacy Policy (`/privacy`) + JSON export + account deletion + automated clip retention purge job, `/api/metrics` + error-tracking hook, Dockerfiles, `docker-compose.prod.yml`, CI workflow, and single-VPS + TURN deployment guide.

## 2. Measured Vision Accuracy & Performance

Measured via [packages/vision/tests/vision.test.ts](file:///c:/Users/jessa/Documents/CubeDuel/packages/vision/tests/vision.test.ts) and [packages/vision/tests/tracking.test.ts](file:///c:/Users/jessa/Documents/CubeDuel/packages/vision/tests/tracking.test.ts):

- **Fixture sticker accuracy (neutral daylight, warm dim indoor, bright glare + noise)**: `>= 95%` per-sticker accuracy (100% on synthetic calibrated fixtures across all 3 lighting profiles and `+/- 30%` webcam auto-exposure shifts).
- **Per-frame detection latency**: well under the `33 ms/frame` (30 FPS) target (`< 5 ms/frame` on 320x180 frames inside the Web Worker + `OffscreenCanvas`).
- **Automated verification coverage**: 44/44 unit and end-to-end tests passing across `@cubeduel/shared` (24), `@cubeduel/vision` (7), `@cubeduel/server` (11), and `@cubeduel/web` (2).

## 3. Known Limitations

1. **Single-camera 3-face limit**: A single webcam sees at most 3 faces at once. Both scramble checks and post-solve verification require a guided 6-face rotation scan (`F -> R -> B -> L -> U -> D`), and auto-stop detects uniform visible faces followed immediately by the full 6-face post-solve scan.
2. **Lighting sensitivity & sticker glare**: Warm tungsten light, strong shadows, or glossy reflections can collapse Lab separation between Red and Orange or White and Yellow. Players should calibrate under their current room lighting; `kL = 2.2` weighting and black-border pixel filtering reduce drift but cannot eliminate extreme glare.
3. **Standard Western stickered cubes only**: Non-standard color schemes (Japanese scheme, monochrome/carbon-fiber cubes, or heavily faded stickers) are rejected by the standard Western scheme check.
4. **Cheating that cannot be fully prevented client-side**: Because camera capture and vision run in the user's browser, a sophisticated attacker with a hardware HDMI capture injector or live virtual camera could attempt to bypass in-browser checks. CubeDuel mitigates this with defense-in-depth (server-side facelet re-validation, nonce-signed payloads, randomized liveness prompts, continuous presence/swap tracking, saved clips + keyframes, statistical anomaly flags, optional dual-camera phone angle, and admin review), but cannot mathematically eliminate all physical/virtual spoofing.
5. **Windows Node `cubing@0.59.3` worker quirk**: `cubing/scramble`'s `twsearch` worker stalls silently on Windows Node 24. Windows Node falls back to a cryptographically random 20-move non-redundant WCA generator validated with `cubing/puzzles`, while Linux/Docker containers use `cubing/scramble` with a 1.5s timeout guard.
6. **MediaPipe Hands model bundling**: `MediaPipeHandsAdapter` ships ready for `@mediapipe/tasks-vision` landmark feeds, with `SkinChromaHandDetector` active by default to avoid bundling a multi-MB external ML model during offline dev.

## 4. Prioritized Post-v1 Backlog

1. **P0 — Trained ONNX Runtime Web Cube Corner/Sticker Detector**: Drop an ONNX quad + 9-sticker segmentation model behind the existing `CubeDetector` interface to handle tilted, off-center, and stickerless cubes without manual guide-box alignment.
2. **P0 — Bundle MediaPipe Hands WASM Asset Locally**: Serve `@mediapipe/tasks-vision` hand-landmark model from static assets for landmark-precise occlusion masks across all skin tones.
3. **P1 — Server-Side WebRTC Egress Recording (LiveKit Egress)**: Complement client `MediaRecorder` uploads with tamper-resistant server-side LiveKit Egress clip recording for high-Elo (`IM`/`GM`) matches.
4. **P1 — Global Leaderboard, Seasons, & Best-of-3 / Ao5 Formats**: Public rating leaderboard filterable by Elo title and Dual-Cam Verified status, plus WCA Average-of-5 match rooms.
5. **P2 — OAuth Sign-In (Google / WCA Account)**: Add WCA OAuth linking to display verified WCA IDs on competitor profiles.
