# Ion IDE 0.11.0 — Implementation Tracker

Status taxonomy:
- **Implemented** — code written, `tsc` + production build green.
- **Tested** — covered by automated tests or reproducible non-account manual checks.
- **Verified** — proven end-to-end including real accounts / both native platforms.
- **Blocked** — needs a resource only the user has (account auth, Windows PC).

Do **not** package or publish 0.11.0 until the user authorizes. Preserve installed 0.10.0, settings, workspaces, user data.

---

## 1. Preserve the work
- [x] Full working-tree diff inspected (−171 net lines in modified files + new modules).
- [x] Data-safety: `preferences.get()` merges `{...defaultSettings, ...patch}`, so pre-0.11.0 profiles gain `copilotProvider:'github'` with no break. Offline `src/main/practice/store.ts` + `src/renderer/practice/` untouched → practice data preserved.
- [x] Git checkpoint committed on branch `ion-0.11.0-dev`.
- [x] This tracker.

## 2. Architectural corrections
- [x] **Stale-completion protection** — reverted to strict version-id match (`MonacoSurface.tsx`). Drift reconciliation left as a future proof-gated enhancement. *(Implemented; copilot-client regression tests pass.)*
- [x] **LeetCode cookies** — rewritten to a dedicated persistent partition session (`persist:ion-leetcode`); Electron owns the cookie jar, requests go through `session.fetch`, Ion reads only the non-secret `csrftoken` to echo as header. No safeStorage file, no manual session-cookie storage. *(Implemented.)*
- [x] **LeetCode ToS/anti-bot** — documented in `leetcode-session.ts`: acts only as the signed-in user's own client; never solves CAPTCHAs, circumvents anti-bot, or bypasses premium gating. Consent dialog + unofficial-API disclosure in UI. *(Implemented.)*
- [x] **Offline Practice preserved** — `src/main/practice/store.ts` + `src/renderer/practice/` untouched and recoverable; mode routes to LeetCode pane. Re-exposure path TBD until LeetCode proven.
- [~] **Service boundaries** — LeetCode IPC extracted to `src/main/practice/leetcode-ipc.ts` (`registerLeetcodeIpc`). Copilot IPC + App Copilot hook still inline. *(Partial.)*
- [x] **Skill security review** — `~/.claude/skills/ui-ux-pro-max` audited: pure Python stdlib, **no network** (no HTTP client libraries present), no Node/npm deps, no dynamic-exec or shell-spawning in runtime scripts (process spawning appears only in its own test files), writes files only with explicit `--persist`. Safe. *(Done.)*

## 3. Remaining features
- [x] LeetCode AI hints / explanations / complexity / debugging — `leetcode-ai.ts` `requestLeetcodeHelp` (reuses the provider vault), `leetcode-ai-help` IPC (cancellable), buttons + response panel in `LeetCodePane`. Strips statement HTML, bounds the request, credential-echo guard. *(Implemented + Tested — `test/leetcode-ai.test.ts`.)*
- [x] Copilot device-flow UX — split `beginSignIn` (returns code, opens browser) + `finishSignIn` (polls, auto-completes); renderer shows a non-modal code dialog that auto-closes on authorize. No manual "I've authorized" click. *(Implemented; copilot-client tests green.)*
- [x] Opt-in bounded multi-file AI context — `aiMultiFileContext` setting (off by default); renderer sends ≤3 other open models; main secret-excludes (.env/keys by path) + drops secret-bearing lines + bounds bytes before any custom-provider request. *(Implemented + Tested.)*
- [x] Custom provider: connection test + cancellation + readable error handling (`copilot/custom.ts` `testCustomProvider`, `copilot-test-provider`/`copilot-cancel-test` IPC, Preferences AI section with `AiProviderSettings`). Model/endpoint/key config centralized in Settings via reused `ProviderConfiguration`. *(Implemented + Tested — `test/copilot-custom.test.ts`.)*
- [ ] Further Project Lens improvements.
- [x] Intuitive provider selection + AI settings — provider dropdown + inline config + Test connection in Preferences. *(Implemented.)*

**Tested units (synthetic/mocked, reproducible):** `test/copilot-custom.test.ts` (6, incl. multi-file secret exclusion) + `test/leetcode-client.test.ts` (5) + `test/leetcode-ai.test.ts` (2) — 13 pass; existing `copilot-client`/`copilot-service` (9) still pass. Full `scripts/build.mjs` green.

## 4. Windows updater — investigation + decision
Current (0.10.0): custom GitHub-releases updater; macOS does an in-place `renamex_np` bundle swap; **Windows re-runs the full `setup.exe /S`** (NSIS already overwrites in place, `installer.nsi:61-72` — not a true uninstall/reinstall). Real pain = re-downloading the full ~115 MB each update. `electron-updater`/`electron-builder` absent; no blockmap/`latest.yml`.

Environment: **UTM.app present** but no configured Windows VM / `utmctl` on PATH → not readily automatable. **Windows GH Actions runners available** (`windows-2025`: `phase2-editor-windows-acceptance`, `ion-release-verification`, `windows-gcc-diagnostic`) → the verification vehicle.

| Option | Download | Apply | Complexity | Rollback | Migration risk | Verdict |
|---|---|---|---|---|---|---|
| A. Keep `setup.exe /S` (current) | Full | reinstall feel | none | existing backup | none | baseline |
| **B. Staged ZIP + in-place App-dir swap** | Full | fast atomic swap, no reinstall | moderate (C++ extract+swap, reuse backup/rollback; add zip asset) | reuse existing | **low — keeps @electron/packager + NSIS + fuses + signing** | **chosen next step** |
| C. electron-updater (NSIS differential blockmap) | **Delta** | installer | high | builder-managed | **high — replaces packaging/fuses/signing stack** | defer |
| D. Custom bsdiff patches | Delta | patch apply | very high | custom | medium | defer |

**Decision:** pursue **B** — directly removes the reinstall behavior and speeds apply, reuses the proven hardened helper + packaging, and is **CI-verifiable on `windows-2025`**. Keep `setup.exe` as fallback for releases without a zip asset. True delta (C/D) deferred until B is proven. **Do not migrate the packaging stack.**

- [x] Investigated options; compared; chose B.
- [ ] Implement B (zip asset in `package-win.mjs`; `updates.ts` prefers zip; helper extract+swap) — **verify on `windows-2025` CI before use**. Keep 0.10.0 mechanism until proven.

## 5. Performance (vs 0.10.0 baseline commit `0576854`)
**Measured now (reproducible — both built against the same `node_modules`):**
| Metric | 0.10.0 | 0.11.0 | Δ |
|---|---|---|---|
| Renderer assets (vite build, JS+CSS) | 5,686,059 B | 5,575,003 B | **−111,056 B (−1.95%)** |
| Renderer chunk count | 72 | 62 | **−10** |
| Main (all services inlined, minified esbuild) | 942,672 B | 959,692 B | +17,020 B (+1.8%) |

- Main delta = new LeetCode + custom-provider code, which the real build emits as **lazy service chunks** (eager `dist/main/index.cjs` ≈ 319 KB) → **not** cold-start cost.
- **No new runtime dependencies** (reused `dompurify`, `marked`, Electron `session`). **No polling loops / persistent background processes** added (LeetCode judging polls only during a user-initiated run/submit, bounded ≤40×800ms; no `setInterval`). Services remain lazy-loaded. Removed the 7.8 s 30 fps cinematic RAF (startup CPU/time win).

**Pending a matched benchmark-harness A/B run (not fabricated):** cold/warm startup, idle RAM (process tree), idle CPU, time-to-first-file, typing latency, background-process cleanup, installer sizes, services on/off. Vehicle: `npm run bench:desktop` / `bench:resources` / `bench:onboarding` on both builds, or `windows-2025` CI. 0.10.0 documented baselines live in `PERFORMANCE.md` (fresh launch ≈330 ms, first source open ≈193 ms, keydown→callback ≈20 ms).

## 6. Verification
- [ ] Functional/security/regression tests per workstream; macOS ARM64 + Windows x64.
- [ ] Synthetic providers + mocked LeetCode for reproducible automation.
- [ ] Ask the user only for genuine account auth.
- [ ] Never claim "works" from compilation alone.

## 7. Final delivery (gated on authorization)
- [ ] Both installers from one verified commit; preserve installs/settings/workspaces/data; no replace/push/publish without authorization.

---

## Current state of 0.11.0 work (built: `tsc` + `scripts/build.mjs` green)
| Area | Status |
|---|---|
| Remove cinematic intro, Code-first shell, Learn pane out of renderer | Implemented |
| Project Lens overview (hero, language bar, structure) | Implemented |
| Premium UI: motion + reduced-motion + transitions | Implemented |
| Copilot BYO-key custom provider + status-bar + settings selector | Implemented (Blocked on account verify) |
| LeetCode in-app client (browse/run/submit/analytics) | Implemented (Blocked on account verify) |
| Windows in-place updater | Deferred (investigation pending) |
