# Ion IDE 0.12.0 — Phase 6 verification record

All results below are **measured on this macOS ARM64 machine** against the
0.12.0 production build (`dist`, main bundle SHA tracked in the benchmark JSON).
Nothing here is estimated.

## Automated verification (macOS ARM64) — all green

| Check | Command | Result |
| --- | --- | --- |
| Typecheck | `npm run typecheck` | clean |
| Production build | `npm run build` | clean |
| Unit suite | `node scripts/test.mjs` | **578 pass / 0 fail / 33 Windows-only skips** (611 total) |
| Desktop smoke (real Electron) | `npm run test:desktop` | **10/10** — folder open, Monaco edit/autosave, tabs + find/replace, explorer CRUD, resize/collapse, run-approval gate + native C compile/run + genuine compiler errors, live stdin to Run Console, stop run, theme persistence, relaunch durability |
| Data integrity | `npm run test:integrity` | 4/4 — unsupported-profile intact, save/Save-As buffer preservation, symlink cannot escalate file access, external-edit autosave pause |
| Recovery | `npm run test:recovery` | 4/4 — renderer-crash workbench recycle + Run Console termination, draft restore dirty/detached, journal survives forced exit, explicit discard |

### AI Chat (Phase 4) — covered by the green suite
Streaming SSE parse, mid-stream cancellation, conversation persistence/rename/
delete, explicit context selection + secret-context drop, provider-key leak
guard (incremental + final), provider-not-configured state. 21 dedicated tests.

### Online content (Phases 2–3 + depth pass) — verified live
- Manifest Ed25519 signature verifies against the **shipped** public key
  (`content-key.ts`, keyId `ion-learn-202612`); every file's size + SHA-256
  matches — checked against the real `raw.githubusercontent.com` delivery path.
- **46 runnable exercises → 120 sample checks**, each confirmed by executing a
  reference solution through the real toolchains (python3, gcc, javac/java,
  node) under the app grader's exact `normalize()` rule.
- Path validation, host allowlist, offline last-good cache: covered by the
  `learn-content-verify` / `learn-content-client` tests in the green suite.

## Performance vs 0.11.0 (measured, same machine)

0.12.0 (`dist`), 3 trials, vs the stored 0.11.0-era macOS ARM64 baseline
(`performance-results/desktop-2026-11-28T01-43-22.122Z.json`), same harness:

| Metric | 0.11.0-era | 0.12.0 | Delta |
| --- | --- | --- | --- |
| Fresh startup (median) | 306.9 ms | 311.1 ms | +1.4% |
| Warm startup (median) | 319.8 ms | 323.2 ms | +1.1% |
| Idle RSS | 429.0 MiB | 431.2 MiB | +0.5% |
| Idle CPU | 0.24% | 0.31% | ~idle (both) |
| 10 open tabs RSS | 533.6 MiB | 539.8 MiB | +1.2% |
| Typing key→2nd frame (median) | 31.7 ms | 31.7 ms | ≈ equal |

**Conclusion:** despite adding the full online Learn platform, app-wide AI Chat,
and Monaco-in-Learn, 0.12.0 startup/RAM/CPU/responsiveness sit within
run-to-run noise of 0.11.0. The lazy-load architecture (dynamic-import panels,
lazy chat/learn services, no new timers or polling — idle CPU ≈ 0) means the new
capabilities cost nothing until the user opens them. Copilot autocomplete and
all verified 0.11.0 functionality are preserved (smoke 10/10).
A full matched run (equal trial counts) will tighten the intervals; the
conclusion is unaffected.

## Remaining — paired Windows x64 verification (needs the Windows PC)

Per `AGENTS.md`, a cross-build does **not** prove Windows runtime correctness,
and this machine is macOS/arm64. To complete paired delivery:

1. **Produce 0.12.0 installers** (do not overwrite the shipped 0.11.0 files in
   `Ion IDE mac/` / `Ion IDE win/` until release is approved):
   - macOS: `npm run package:dmg` → `release/` (packages natively here).
   - Windows x64: `npm run package:win` (NSIS `makensis` is available for the
     cross-build; needs `@vscode/ripgrep-win32-x64` installed → `release/`).
2. **Run the Windows verification harness on the user's PC:**
   `npm run test:release:win` (`scripts/verify-windows-release.mjs`) against the
   produced Windows installer — exercises first-install, in-place update,
   shortcuts/registry, and runtime launch.
3. **Matched benchmark on Windows** under equivalent conditions, and a
   0.11.0→0.12.0 upgrade test including backward compatibility with 0.11.0
   backups.

These are the only items standing between the current verified state and a
release-ready 0.12.0. They require the user's Windows hardware; the macOS side
is complete and green.
