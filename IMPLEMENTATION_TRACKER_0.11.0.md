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
- [ ] LeetCode AI hints / explanations / complexity / debugging (reuse provider vault).
- [x] Copilot device-flow UX — split `beginSignIn` (returns code, opens browser) + `finishSignIn` (polls, auto-completes); renderer shows a non-modal code dialog that auto-closes on authorize. No manual "I've authorized" click. *(Implemented; copilot-client tests green.)*
- [x] Opt-in bounded multi-file AI context — `aiMultiFileContext` setting (off by default); renderer sends ≤3 other open models; main secret-excludes (.env/keys by path) + drops secret-bearing lines + bounds bytes before any custom-provider request. *(Implemented + Tested.)*
- [x] Custom provider: connection test + cancellation + readable error handling (`copilot/custom.ts` `testCustomProvider`, `copilot-test-provider`/`copilot-cancel-test` IPC, Preferences AI section with `AiProviderSettings`). Model/endpoint/key config centralized in Settings via reused `ProviderConfiguration`. *(Implemented + Tested — `test/copilot-custom.test.ts`.)*
- [ ] Further Project Lens improvements.
- [x] Intuitive provider selection + AI settings — provider dropdown + inline config + Test connection in Preferences. *(Implemented.)*

**Tested units (synthetic/mocked, reproducible):** `test/copilot-custom.test.ts` (5) + `test/leetcode-client.test.ts` (5) — 10 tests pass; existing `copilot-client`/`copilot-service` (9) still pass.

## 4. Windows updater
- [ ] Investigate differential downloads, staged ZIP, versioned installs, electron-updater.
- [ ] Compare complexity / size / reliability / rollback / migration / perf; choose safest.
- [ ] Use existing Windows GH Actions workflows + UTM if available.
- [ ] Keep working 0.10.0 updater until replacement proven.

## 5. Performance (vs released 0.10.0)
- [ ] Cold/warm startup, idle RAM (process tree), idle CPU, time-to-first-file, typing latency, background cleanup, renderer+main bundle sizes, installer sizes, services on/off.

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
