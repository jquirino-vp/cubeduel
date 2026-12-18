# ROLE
You are a senior full-stack engineer and computer-vision engineer. Build "CubeDuel", an online 1v1 Rubik's Cube (3x3) competition website with Elo ratings and camera-based verification. It must work with ordinary, basic stickered cubes (standard color scheme, no smart cubes required).

# WORKING RULES
1. Before writing code, produce an Implementation Plan artifact: architecture, folder structure, data model, and a task list per phase. Wait for my approval.
2. Build ONE phase at a time. At the end of each phase: run tests, run the app, summarize what works and what doesn't, and STOP for my approval before the next phase.
3. Use TypeScript everywhere. Keep modules small, typed, and tested.
4. Never hardcode secrets. Use .env files and provide .env.example.
5. Write a README with setup, run, and test instructions, and keep it updated each phase.
6. When something is uncertain (library choice, vision accuracy), say so and propose a measurable test instead of guessing.

# TECH STACK
- Frontend: React + Vite + TypeScript, Tailwind CSS, Zustand for state.
- Backend: Node.js + Fastify (or Express) + TypeScript, WebSocket via Socket.IO.
- Database: PostgreSQL (Prisma ORM). Redis for matchmaking queues and match state.
- Video: WebRTC through LiveKit (use LiveKit's open-source server in docker-compose for local dev).
- Cube logic: cubing.js (scramble generation, state application) and min2phase for state validation/solving.
- Vision (Phase 2+): ONNX Runtime Web or TensorFlow.js running fully in-browser; OpenCV.js for image preprocessing.
- Auth: email + password with argon2 hashing, JWT in httpOnly cookies. Add OAuth later, not now.
- Dev environment: docker-compose for Postgres, Redis, LiveKit. Monorepo with apps/web, apps/server, packages/shared (shared types, Elo and cube-state logic).

# CORE PRODUCT RULES
- Rated 1v1 matches only. Both players solve the SAME scramble.
- Each client times its own solve locally, so network lag never affects results. The server only synchronizes the start signal and validates the submitted result.
- Server is authoritative for: scramble generation, match state machine, Elo updates, result acceptance.
- Never trust client-submitted timing or vision results blindly. The server must record them with metadata, apply sanity checks (for example, a time under 3 seconds is flagged), and keep evidence for disputes.

# DATA MODEL (Prisma)
User(id, email, passwordHash, username, elo default 1200, gamesPlayed, createdAt, status)
Match(id, playerAId, playerBId, scramble, state, startedAt, endedAt, winnerId, eloDeltaA, eloDeltaB, ranked)
Solve(id, matchId, userId, timeMs, penalty [none, +2, DNF], verifiedState [pending, verified, rejected, disputed], verificationMeta JSON)
Report(id, matchId, reporterId, reason, status, resolution)
EvidenceClip(id, matchId, userId, storageKey, expiresAt)
Elo history table for the rating graph.

# ELO
- Standard Elo, K=40 for the first 30 games, K=24 until 2000, K=16 above.
- Put the Elo function in packages/shared with unit tests, including edge cases: equal ratings, large rating gaps, both players DNF (no change), one DNF (the other wins).
- Elo is applied ONLY when the match result is verified. If verification is pending or disputed, hold the result in a "pending" state and apply Elo after resolution.

# MATCH STATE MACHINE (server-side)
LOBBY -> MATCHED -> CAMERA_CHECK -> SCRAMBLE_ISSUED -> SCRAMBLE_VERIFY -> INSPECTION (15s) -> SOLVING -> STOPPED -> SOLVE_VERIFY -> RESULT (or DISPUTE).
Include timeouts and abandonment rules (a player who disconnects for more than 30s forfeits unless both agree to a rematch). Write unit tests for every legal and illegal transition.

---

# PHASE 1: Core platform, NO computer vision (honor system plus video)
Goal: a fully playable, deployable-quality product where cheating is deterred by live video, saved clips, and reports.

Deliver:
1. Auth: register, login, logout, profile page with Elo history graph.
2. Matchmaking: players join a queue; the server pairs players within an Elo window that widens by 25 points every 10 seconds of waiting. Show queue status.
3. Match room UI:
   - Both live video feeds (WebRTC via LiveKit), own camera always on. If a player's camera stops, show a warning and pause or forfeit after 15 seconds.
   - A pre-match "camera setup" screen with a checklist: cube visible in frame, lighting OK, face and hands visible, with live preview.
   - The server issues one WCA-style 3x3 scramble. Show it in standard notation with a clear move-by-move display (highlight the current move).
   - A "ready" button for each player, then a server-synchronized countdown and a 15s inspection timer with 8s and 12s voice or visual warnings.
   - Local high-precision timer using performance.now(). Start on release of spacebar or touch hold, stop on keypress or tap. Show the opponent's status live (inspecting, solving, finished) but NOT their time until both finish.
4. Result flow: both submit times, the server declares the winner, applies Elo, and shows a result screen with a rematch button and a report button.
5. Reports and evidence: the server-side or client-side recorder saves a short clip of each solve (MediaRecorder, chunked upload to local storage or S3-compatible storage with a configurable retention of 7 days). Reports flag the match and attach the clips.
6. Admin page: view reports, watch clips, mark a match valid or invalid, reverse Elo, ban users.
7. Tests: unit tests for Elo, scramble issuance, and the state machine; an integration test that simulates two clients completing a match over WebSocket.
8. Basic rate limiting, input validation (zod), and CORS configuration.

Acceptance: two browser windows on two accounts can queue, match, see each other's video, solve the same scramble, and see Elo change correctly. Output a manual test script I can follow.

STOP and wait for my approval.

---

# PHASE 2: In-browser cube scanning (scramble check and solved check)
Goal: verify the scramble was applied correctly and the cube is truly solved before awarding a win, using only a normal webcam.

Key constraint: one camera sees at most 3 faces, so verification uses a guided 6-face rotation scan. State this limitation in the UI and in the README.

Deliver:
1. Color calibration screen:
   - The player shows each of the 6 centers (the center colors define the scheme), and the app learns this player's color values in HSV or Lab space under their current lighting.
   - Warn about bad lighting (too dark, glare, strongly warm light) using brightness and saturation statistics.
   - Support the standard scheme (white opposite yellow, red opposite orange, green opposite blue) and verify the scheme is legal.
2. Sticker detection pipeline (packages/vision):
   - Detect the cube in frame (start with color-segmentation and contour-based grid detection with OpenCV.js; leave an interface so a trained ONNX model can replace it).
   - Extract a 3x3 grid of stickers per visible face, sample the median color from each sticker's center region, and classify each against the calibrated centers using nearest-neighbor in Lab space with a confidence score.
   - Return per-sticker color plus confidence; reject frames below a confidence threshold.
3. Guided 6-face scan UI:
   - Overlay a 3x3 guide, prompt "show the next face" with a progress ring, and require stable detection for about 10 consecutive frames before locking in each face.
   - Build the full 54-sticker facelet string, orient the faces correctly (handle face order and rotations by anchoring on the center pieces), and validate it with cubing.js or min2phase (legal permutation, parity, orientation sums, each color appears exactly 9 times). On failure, show which face to rescan.
4. Scramble verification (before inspection):
   - After the player applies the scramble, they do the 6-face scan. The app computes the expected state from the server's scramble applied to a solved cube and compares it to the scanned state. Allow orientation-independent comparison (the player may hold the cube in any orientation, so match against the 24 whole-cube rotations).
   - Mismatch tells the player to re-check the scramble and offers a re-scan. Limit attempts and report timeouts to the server.
5. Solved-state verification (after the timer stops):
   - The player must immediately do a fast 6-face rotation scan. The state must be solved in any of the 24 orientations.
   - Time limit for the post-solve scan (for example 20 seconds), which is NOT counted in the solve time.
   - Send the server a signed verification payload: the scanned facelets, the per-face confidence, a timestamp, and a few downscaled keyframes. The server re-runs the logic (isSolved) on the facelets and stores everything in verificationMeta.
6. Server-side checks: re-validate facelet strings server-side, reject impossible states, and apply Elo only when verified. Anything uncertain goes to "disputed" for admin review with the keyframes attached.
7. A dev tool page, /dev/scanner, that works without a match so I can test scanning on its own. Include a debug overlay showing detected stickers, classified colors, and confidence values.
8. Tests: unit tests for facelet conversion, orientation matching (all 24 rotations), and validation with known scrambles; a fixture-based test using sample images or synthetic facelet data; document the target accuracy and how it is measured.
9. Performance: keep the scan loop under 33ms per frame on a mid-range laptop and run it in a Web Worker with OffscreenCanvas where supported.

Acceptance: I can scan a real scrambled cube, see the correct state reconstructed, and see the mismatch detection work when I deliberately make one wrong move. The solved check passes a solved cube and rejects a cube with one swapped pair.

STOP and wait for my approval.

---

# PHASE 3: Continuous tracking, auto-stop, and anti-cheat
Goal: make cheating hard and timing accurate, without hurting honest players.

Deliver:
1. Continuous cube presence tracking during inspection and solving:
   - Detect whether a cube-like object stays in frame, and track its position. If it leaves the frame for more than about 1.5 seconds, flag the solve and show a warning. Detect cube-swap patterns (cube leaves frame, then re-enters).
   - Store flag events with timestamps in verificationMeta.
2. Hands-in-frame detection (MediaPipe Hands, in-browser) so occlusion is distinguished from cube absence, which reduces false flags.
3. Auto-stop timing option:
   - Detect the solved state in the live feed and stop the timer automatically, with a visible "auto" or "manual" mode. Report the detection latency (frame-count based), and always keep the manual stop as a fallback. If auto and manual differ by more than 200ms, record both and use the manual time unless the manual time was flagged.
4. Liveness challenges against pre-recorded or virtual video: at random moments during camera check, ask the player to do something verifiable, such as "show the white center" or "tilt the cube so the red face is toward the camera", and verify it with the vision pipeline. Randomize the challenge and the timing.
5. Optional second-camera mode: a phone can join through a QR code as a side camera via LiveKit, streaming a second angle for stricter ranked play (flagged on the match as "dual-cam verified"). Display a verified badge on profiles.
6. Anti-cheat scoring:
   - Combine the flags (presence loss, liveness failures, implausible times, repeated verification retries, confidence anomalies) into a risk score per solve. Low risk gets instant Elo, medium gets Elo held while a quick automated review runs, and high risk goes to the admin queue.
   - Statistical checks: flag accounts with sudden large improvement or times consistently beyond what the vision pipeline would plausibly verify.
7. Rating hardening: a provisional rating period and optional migration to Glicko-2 behind a config flag, with tests.
8. Admin tooling upgrade: a review queue sorted by risk score, with keyframe timeline, flag list, one-click actions (valid, invalid, ban, reverse Elo), and an audit log of every admin action.
9. Privacy and compliance basics:
   - Explicit camera consent screen before the first match, a clip retention policy (configurable, default 7 days), automatic deletion jobs, a data-export and delete-account endpoint, and a privacy policy page template.
10. Observability: structured logging, a metrics endpoint (matches per hour, verification pass rate, dispute rate, average scan time), and an error-tracking hook.
11. Deployment: Dockerfiles, a production docker-compose, a CI pipeline (lint, typecheck, test), and a short deployment guide for a single VPS with TURN server notes for WebRTC behind strict NATs.

Acceptance: an end-to-end test shows a normal match completing with auto-stop, a simulated cube swap getting flagged and held, and the admin queue showing the evidence timeline.

---

# DEFINITION OF DONE (all phases)
- All tests pass, lint and typecheck are clean, the README is accurate.
- A final report lists known limitations (lighting sensitivity, non-standard cubes, the 3-face limit, cheating that cannot be fully prevented), measured vision accuracy, and a prioritized backlog.

# START NOW
Produce the Implementation Plan for all three phases (architecture diagram in text, folder structure, data model, task list per phase, risks), then wait for my approval before writing code.