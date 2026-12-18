# Phase 2 Manual Test Script (Practice Mode, Dev Scanner, & 1v1 Verification)

Use this checklist to verify color calibration, 6-face scramble verification, 60-second post-solve verification, and mismatch/parity rejection with a real physical 3x3 cube.

## 1. Standalone Dev Scanner (`/dev/scanner`)

1. Open `http://localhost:5173/dev/scanner` (works with or without signing in).
2. Open the **Color calibration** tab:
   - Hold each of the 6 center stickers (White, Yellow, Green, Blue, Red, Orange) inside the center square and click **Sample <color> center**.
   - Check the lighting indicator (note any glare/dark/warm-light warnings).
   - Click **Save color calibration**.
3. Open the **Live debug scanner** tab:
   - Confirm the 3x3 guide overlay shows live per-sticker labels (`W`, `R`, `G`, `Y`, `O`, `B`) and confidence percentages, plus worker frame time (`ms/f`, target under `33 ms/f`).
4. Open the **State validator & simulator** tab:
   - Click **Load exact scramble** -> confirm `Legal 3x3 cube: PASS`, `Matches scramble (24 ori): PASS`.
   - Click **Inject 1 wrong move** -> confirm `Legal 3x3 cube: PASS`, `Matches scramble (24 ori): MISMATCH`.
   - Click **Load solved cube** -> confirm `Solved check: PASS`.
   - Click **Inject 1 swapped pair** -> confirm `Legal 3x3 cube: REJECTED` (permutation parity error) and `Solved check: NOT SOLVED`.

## 2. Solo Practice Mode (`/practice`)

1. Click **Practice** in the top navigation bar (or open `http://localhost:5173/practice`).
2. Click **Start practice solve** to receive a server-generated WCA 3x3 scramble.
3. **Test deliberate 1-wrong-move mismatch**:
   - Apply the scramble to your physical cube, then intentionally add one extra `U` turn.
   - Complete the guided 6-face scan (`F -> R -> B -> L -> U -> D`, holding each face steady until the ring hits 100%).
   - Confirm the scanner reconstructs the 54-sticker net and flags **Scramble mismatch**.
4. **Test true scramble pass**:
   - Undo the extra `U` turn (`U'`) and click **Rescan all 6 faces**.
   - Confirm the scramble verifies against the server and transitions into the 15-second inspection + local timer.
5. **Time your solve & test post-solve verification**:
   - Hold Spacebar (or press and hold the touch pad) until green, release to solve your physical cube, and stop the timer.
   - Immediately complete the **60-second post-solve 6-face scan** (excluded from your solve time; use **+30s scan time** if needed in practice).
   - Confirm the **Practice solve summary** shows `Verified solved in valid 3x3 orientation`, your solve time, reconstructed net, per-face confidence, and average `ms/frame` latency.

## 3. Rated 1v1 Match Verification

1. Start a match between two browser windows as in Phase 1.
2. During `SCRAMBLE_VERIFY`, complete the 6-face scan (or use **Calibrate colors** inline if lighting changed).
3. After stopping the timer, complete the 60-second `SOLVE_VERIFY` 6-face scan in both windows.
4. Confirm Elo updates only after both solves pass server-side verification, and verify that any disputed solve appears in **Moderation** (`/admin`) with attached verification keyframes.
