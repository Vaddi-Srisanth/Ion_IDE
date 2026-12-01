# Ion IDE 0.11.0 — Implementation Tracker

The entries below record the initial implementation through `570264e`. See the [independent qualification report](docs/releases/0.11.0-qualification.md) for current results and release disposition.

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
- [x] **Implemented B** (code complete):
  - `src/main/update-zip.ts` — safe extraction: path-traversal/zip-slip rejection, symlink/special-entry rejection, absolute/backslash/drive rejection, per-entry + total size + entry-count bounds, resolved-path containment. **Unit-tested** (`test/update-zip.test.ts`, 5).
  - `updates.ts` — prefers `windows-x64.zip`, **falls back to `windows-x64-setup.exe`** (first install + older releases + safety). Digest+size verified before download; re-verified before extraction (`verifyUpdateBytes`).
  - `update-install.ts` — Windows ZIP branch: verify bytes → extract+validate in Node → confirm `Ion IDE.exe` present/bounded → hand helper a **pre-validated staged dir** (`--staged … --protocol 2`); staged dir cleaned on failure/non-handoff. `.exe` asset → unchanged setup.exe path.
  - `update-helper-win.cpp` — **isolated** `parseSwap` + `performSwap` (protocol 2): wait for exit, re-verify install unchanged, release pinning handles, move current App aside (bounded retries for sharing violations), move staged App in, verify PE version, **non-atomic swap with rollback**, refresh only `DisplayVersion`, preserve Uninstall.exe/shortcuts/registry/user data, relaunch. The proven `perform()` setup.exe path is untouched.
  - `package-win.mjs` — emits `Ion-IDE-<ver>-windows-x64.zip` (the signed App payload) alongside setup.exe.
- [x] CI prepared: `.github/workflows/windows-updater-verification.yml` (windows-2025) — compiles the updater (**primary C++ gate**) + runs the pipeline/security tests + full regression.
- **BLOCKED on authorization:** running that CI requires pushing `ion-0.11.0-dev`. The C++ swap is **written but unverified** (cannot compile/run Win32 on macOS); keep setup.exe active until CI proves it. Remaining before use: real locked-file/interrupted-swap/disk-full integration test on the Windows runner.

## 5. Performance (vs 0.10.0 baseline commit `0576854`)
**Measured now (reproducible — both built against the same `node_modules`):**
| Metric | 0.10.0 | 0.11.0 | Δ |
|---|---|---|---|
| Renderer assets (vite build, JS+CSS) | 5,686,059 B | 5,575,003 B | **−111,056 B (−1.95%)** |
| Renderer chunk count | 72 | 62 | **−10** |
| Main (all services inlined, minified esbuild) | 942,672 B | 959,692 B | +17,020 B (+1.8%) |

- Main delta = new LeetCode + custom-provider code, which the real build emits as **lazy service chunks** (eager `dist/main/index.cjs` ≈ 319 KB) → **not** cold-start cost.
- **No new runtime dependencies** (reused `dompurify`, `marked`, Electron `session`). **No polling loops / persistent background processes** added (LeetCode judging polls only during a user-initiated run/submit, bounded ≤40×800ms; no `setInterval`). Services remain lazy-loaded. Removed the 7.8 s 30 fps cinematic RAF (startup CPU/time win).

**Matched runtime A/B (DONE — `scripts/benchmark.mjs --target dist --compare <0.10.0 dist> --trials 5`, Apple M-series, same `node_modules`/Electron 45.2.3, disposable Minimal profiles).** `comparison`=0.10.0, `production`=0.11.0, median (min–max):
| Metric | 0.10.0 | 0.11.0 | Δ |
|---|---|---|---|
| Fresh startup | 307.3 ms (295.7–330.3) | 309.8 ms (297.9–333.1) | +2.4 ms — noise |
| Warm startup | 330.3 ms (324.4–337.1) | 336.6 ms (329.4–344.0) | +6.3 ms — ranges overlap |
| Idle RSS (process tree) | 430.9 MiB | **421.1 MiB** | **−9.8 MiB** |
| Idle CPU | 0.12% | 0.23% | both near-idle |
| First file open | 178.5 ms | 179.7 ms | +1.2 ms — noise |
| Typing key→2nd frame | 31.7 ms (90 samples) | 31.8 ms | flat |
| Active IDE peak | 604.8 MiB | 600.9 MiB | −3.9 MiB |
| Resource after closing tabs | 586.9 MiB | 575.1 MiB | −11.8 MiB |

**Verdict: measurable ~10 MiB idle-RSS improvement; startup/typing/first-file statistically unchanged; no meaningful regression** → nothing to fix. Raw: `/tmp/ion-bench-ab/*.json`.

- Editor-interactive ≈ startup-to-Welcome-DOM (measured). **Large-file / workspace-search**: no code touched on those paths → unchanged; separate benches (`bench:editor-residency`, `test:workspace-search`) available if a dedicated A/B is wanted.
- **Optional services (Lens/LeetCode/AI) on vs off**: lazy-loaded — idle RSS above reflects them **not** loaded; they load only on first open. Installer sizes: N/A until packaged (not authorized).

## 6. Verification
- [x] **Full reproducible suite (macOS ARM64):** `npm test` → **677 tests, 644 pass, 0 fail, 33 skipped** (skips = native-Windows-only, run on CI). New units: `copilot-custom` (6), `leetcode-client` (5), `leetcode-ai` (2), `update-zip` (5); existing `copilot-*`, `updates`, `update-install` all green.
- [x] Synthetic providers + mocked LeetCode used throughout (injectable `fetch` / stub session) — reproducible, no network/accounts.
- [x] Nothing claimed "works" from compilation alone: the C++ swap and all account/platform features are marked unverified.
- [ ] **Windows x64**: pending the `windows-updater-verification.yml` CI run (needs branch push authorization) — compiles the updater + runs the 33 Windows-only tests + full regression.

### Windows CI — PASSED
Run [46613843899](https://github.com/Vaddi-Srisanth/Ion_IDE/actions/runs/46613843899) on `windows-2025`, head `6d84f2a`: **conclusion `success`**. The updater C++ (incl. `performSwap`) **compiled** and the ZIP-security + pipeline + full Windows regression (the 33 macOS-skipped tests) passed. The staged-swap path is now compile-verified on native Windows; a real locked-file/interrupted-swap/disk-full integration test on the runner remains the final step before a zip-bearing release.

### Local 0.11.0 macOS candidate — isolated verification (DONE)
Ad-hoc DMG `Ion IDE mac/Ion-IDE-0.11.0-mac-arm64.dmg`: SHA-256 `36b674c98d0865b6d285f251941f8b094421cf8d01be7cde5d57e5a3153d3b3a`; mounts cleanly; **Info.plist version 0.11.0**, bundle id `dev.ionide.desktop`, **arch arm64**, **ad-hoc signed** (unnotarized — Gatekeeper warns once). Both 0.10.0 and 0.11.0 DMGs preserved; public feed/release untouched.
- **Packaged app launches standalone** with a disposable `--user-data-dir`: runs without crash, populates only the isolated profile.
- **Driven verification (Playwright, 14/14):** startup (~430 ms), isolated userData (asserted ≠ production), open folder + Explorer, open file + editor content, **edit → save → re-read from disk** (no data loss), Terminal/Console opens, **Project Lens analyze**, **LeetCode pane + sign-in CTA** (no account used), **AI settings** (provider selector + custom section render; Test button loads async — logic covered by `copilot-custom` units), 0 renderer console errors, clean shutdown.
- **Data preservation (independent):** production `~/Library/Application Support/Ion IDE` **unchanged** (225 entries, identical listing/mtimes before & after); `/Applications/Ion IDE.app` **mtime unchanged**. No real workspace/settings/credential/session data touched.
- Note: the packaged `.app` can't be Playwright-instrumented (security fuses block CDP), so feature driving used the identical unpackaged `dist`; the packaged app was verified to launch separately.

### Account-dependent verification — ONE session for the user
Run these together once (needs real credentials; I cannot do them):
1. **GitHub Copilot** — Settings → AI provider = GitHub Copilot; command palette → Enable Copilot (downloads ~120 MB runtime, macOS arm64 / win x64 only); Sign in (device code shows, auto-completes on authorize); type and confirm inline suggestions; Sign out.
2. **Custom AI provider** — Settings → AI provider = Custom; set base URL + model + API key; **Test connection** (expect "Connected — <model> responded"); enable completions from the status bar; type and confirm suggestions; optionally enable Multi-file context and confirm nothing from `.env`/key files is sent (check provider logs).
3. **LeetCode** — open LeetCode pane → Sign in (own account); browse/search; open a problem; Run (expect runtime/memory/testcases); Submit (expect verdict); AI help (Hint/Explain/Complexity/Debug); Sign out (confirm session cleared). *(Blocked on the permission question above.)*

## Stage 3 — remaining improvements (this session)
- [x] **Multi-file AI context isolation** — workspace boundary now enforced in **main** (`copilot-complete`): only files that resolve inside an open workspace root are sent (≤5), then bounded + secret-excluded in the provider. Consent dialog updated to disclose multi-file sending. Off by default.
- [x] **LeetCode auth isolation / navigation / logout** — sign-in window confined to LeetCode + its login identity providers (HTTPS allowlist); popups to other hosts, embedded webviews and downloads blocked; dedicated persistent partition (cookie jar owned by Electron, never read out). **Logout clears the entire partition** (cookies, cache, storage, service workers), not just the cookie.
- [x] **Language-server shutdown fix preserved** — no `language-tools`/`lsp` files changed since 0.10.0 (verified by diff).
- [~] **Decomposition** — LeetCode IPC extracted (`leetcode-ipc.ts`). Copilot IPC left inline: it is tightly entangled with session/window/dialog/profile state; extracting it now would be a risky rewrite rather than a focused boundary. Deferred by design.
- [~] **Accessibility (new surfaces)** — LeetCode pane, AI settings, device-code dialog and Lens overview use semantic buttons, `aria-label`s, `role="img"`/`role="status"`, difficulty conveyed by **text + color** (not color alone), the global focus ring and the `prefers-reduced-motion` guard; device code is announced (`aria-live` + spaced `aria-label`). A full WCAG sweep of the legacy shell remains.
- [ ] **Project Lens polish** — overview/structure landed in Stage-0; no further polish this session.

**BLOCKED — LeetCode integration permission (genuine, not resolvable by me):** LeetCode has no official/public API and its ToS governs automated access. **Documenting the terms is not the same as establishing permission.** Confirming this integration is permitted is the user's / LeetCode's determination — I cannot establish it autonomously. Treat the LeetCode client as not cleared for release until that is resolved.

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
