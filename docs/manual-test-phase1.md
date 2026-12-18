# Phase 1 Manual Test Script (Two Browser Windows)

Use this checklist to verify the Phase 1 acceptance criteria end to end.

## Prerequisites

1. `.env` created from `.env.example`.
2. `docker compose up -d` running PostgreSQL, Redis, and LiveKit.
3. `npm run db:generate`, `npm run db:migrate`, and `npm run db:seed` completed.
4. `npm run dev` running (`http://localhost:4000` and `http://localhost:5173`).

## Steps

### 1. Account Registration & Profile
1. Open Window A at `http://localhost:5173`.
2. Click **Create account**, register `playerA@example.com` / `cuberA` / `password123`.
3. Confirm you land on the **Rated 1v1 Match Lobby** showing `1200 Elo`.
4. Open an Incognito/Private Window B at `http://localhost:5173`.
5. Register `playerB@example.com` / `cuberB` / `password123`.

### 2. Matchmaking Queue
1. In Window A, click **Enter rated queue**. Observe the live wait counter and rating window (`plus or minus 50 Elo`, widening by `25` every `10` seconds).
2. In Window B, click **Enter rated queue**.
3. Within 2 seconds, both windows should navigate to the same `/match/<matchId>` room.

### 3. Camera Setup & Live Video
1. Allow webcam permission in both windows.
2. Confirm both windows display your local camera and the opponent's live LiveKit stream.
3. Complete the 3-item camera checklist in both windows and click **Confirm camera ready**.

### 4. Shared WCA Scramble
1. Confirm both windows receive the exact same 3x3 WCA scramble.
2. Click through several moves using **Next move** / **Previous move** to verify move highlighting.
3. Click **Scramble ready** in both windows.

### 5. Synchronized Inspection & Local Timer
1. Observe the synchronized 3-second countdown followed by the 15-second inspection timer.
2. Listen/watch for the 8-second and 12-second warnings.
3. In Window A, hold **Spacebar** (or press and hold the timer pad) until it turns green, release to start, wait at least 4 seconds, and press any key to stop.
4. Verify Window B shows Window A's status as `finished` but does **not** display Window A's solve time yet.
5. In Window B, start and stop a slower solve (e.g., 7 seconds).

### 6. Result, Elo Update, & Profile History
1. Confirm both windows immediately transition to **RESULT**, reveal both solve times, declare `cuberA` the winner, and display `+20 Elo` / `-20 Elo`.
2. Visit **Profile** in Window A and confirm `1220 Elo`, the updated Elo rating graph, and the match row under **Recent matches**.

### 7. Sanity Flag, Reports, & Admin Moderation
1. Click **Report match** on the result screen in Window B, enter a reason, and submit. Confirm saved clip count is attached.
2. Sign out of Window B and sign in with the seeded admin account (`ADMIN_EMAIL` / `ADMIN_PASSWORD` from `.env`).
3. Navigate to **Moderation** in the header, confirm the report appears with attached `<video>` clip playback, test **Mark match invalid** with **Reverse applied Elo** checked, and confirm `cuberA`'s Elo returns to `1200`.
4. Optional: play a second match where one player stops under 3.00 seconds and confirm the match enters **DISPUTE** with Elo held pending review.
