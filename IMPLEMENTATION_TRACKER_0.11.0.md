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
- [ ] **Stale-completion protection** — restore strict version check; allow drift reconciliation only when range+context provably unchanged. *(Implemented: reverted to strict.)*
- [ ] **LeetCode cookies** — stop manual cookie extraction/storage; use a dedicated sandboxed partition session whose cookie jar Electron manages; read csrftoken only to echo as header.
- [ ] **LeetCode ToS/anti-bot** — uses the user's own authenticated session only; never solves CAPTCHAs or bypasses premium gating; explicit consent + unofficial-API disclosure.
- [x] **Offline Practice preserved** — files kept and recoverable; mode currently routes to LeetCode pane. Re-exposure path TBD until LeetCode proven.
- [ ] **Service boundaries** — extract Copilot + LeetCode IPC handlers out of `main/index.ts`; extract Copilot state hook out of `App.tsx`. No full rewrite.
- [ ] **Skill security review** — audit `~/.claude/skills/ui-ux-pro-max` (no network, no runtime deps, read-only data/scripts).

## 3. Remaining features
- [ ] LeetCode AI hints / explanations / complexity / debugging (reuse provider vault).
- [ ] Copilot device-flow UX (auto-complete without manual confirm click).
- [ ] Opt-in bounded multi-file AI context with secret exclusion.
- [ ] Custom provider: model selection, connection test, cancellation, error handling.
- [ ] Further Project Lens improvements.
- [ ] Intuitive provider selection + AI settings.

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
