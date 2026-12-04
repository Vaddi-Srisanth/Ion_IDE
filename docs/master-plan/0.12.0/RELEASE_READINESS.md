# Ion IDE 0.12.0 — Release-readiness report

**Status:** release candidate. macOS ARM64 is complete and green; the only
outstanding gate is native Windows x64 verification on physical hardware (package
prepared). **Not published** — no merge, release, updater or installed-app change
has been made.

- Branch `ion-0.12.0-dev` · draft PR #2 · baseline `v0.11.0` (`7ce92f5`)
- Content branch `ion-learn-content` (live, signed)
- All measurements are from this macOS ARM64 machine against the real builds.

## 1. Installers

Rebuilt from the final verified commit `f9569a8` (after the Material Icon Theme
+ visual-overhaul round).

| Platform | Artifact | Size | SHA-256 | Status |
| --- | --- | --- | --- | --- |
| macOS ARM64 | `release/Ion-IDE-0.12.0-mac-arm64.dmg` | 126,574,592 B (120.7 MiB) | `3d23439a9f4b3834b8eb9cd4619a4d8020f651a7287147e29a0caa19ffad55e3` | **Built + verified** (commit `f9569a8`) |
| Windows x64 | `release/Ion-IDE-0.12.0-windows-x64-setup.exe` | — | — | **Pending native build** (see §5) |

- **macOS packaging verified:** DMG mounts with `Ion IDE.app` + `/Applications`
  symlink; `CFBundleShortVersionString` = 0.12.0, id `dev.ionide.desktop`; main
  executable + helper binaries (`ion-file-ops`, `ion-update`) are Mach-O arm64;
  `codesign --verify --deep --strict` passes (adhoc — no Apple Developer cert).
- The shipped v0.11.0 installers in `Ion IDE mac/` and `Ion IDE win/` were left
  untouched.
- **Packaged-app GUI** could not be driven headlessly here (visible-session
  limitation); the identical `dist` it wraps passes the full desktop smoke (§3).

## 2. Content (Ion Learn) — verified live

- Manifest Ed25519 signature verifies against the **shipped** public key
  (`content-key.ts`, keyId `ion-learn-202612`); all 7 files match their recorded
  SHA-256 + size, checked over the real `raw.githubusercontent.com` path.
- 5 courses · 29 concepts · **46 runnable exercises → 120 sample checks, all
  passing** via real python3/gcc/javac/node under the grader's `normalize()`.
- 23 assessments; progress/bookmarks local-only; offline last-good cache; CC
  BY-SA 4.0 license + attribution shown in the catalog UI.

## 3. Test results (macOS ARM64) — all green

| Suite | Result |
| --- | --- |
| `npm run typecheck` | clean |
| `npm run build` | clean |
| Unit suite (`node scripts/test.mjs`) | **578 / 0 / 33 Win-only skips** (611) |
| Desktop smoke (real Electron) | **10 / 10** |
| Terminal | 6 / 6 |
| Debugger | pass |
| Editor essentials | 4 / 4 |
| Source control | pass |
| Data integrity | 4 / 4 |
| Recovery | 4 / 4 |
| **Upgrade 0.11.0→0.12.0 + backup-compat** (`test:upgrade`) | **pass** |

- **AI Chat / Tutor:** streaming parse, mid-stream cancellation, conversation
  persistence, explicit context + secret-context drop, provider-key leak guard —
  21 dedicated tests in the green suite. Live streaming against a real provider
  was **not** exercised (no credentials configured; not fabricated).
- **Upgrade:** settings + recents preserved; retired offline Learn/Practice data
  and an old backup non-destructively archived as a SHA-verified copy under
  `legacy-learning-backup/<ts>/`; idempotent on relaunch. Interrupted-migration
  resume is covered by the fault-injection unit tests.

## 4. Performance (measured, same machine)

**Cold (nothing opened) vs the 0.11.0-era baseline**
`performance-results/desktop-2026-11-28T01-43-22.122Z.json`:

| Metric | 0.11.0-era | 0.12.0 | Δ |
| --- | --- | --- | --- |
Re-measured on the **final** build (with Material Icon Theme + palette):

| Metric | 0.11.0-era | 0.12.0 final | Δ |
| --- | --- | --- | --- |
| Warm startup | 319.8 ms | 308.1 ms | −3.7% |
| Idle RSS | 429.0 MiB | 431.9 MiB | +0.7% |
| Idle CPU | 0.24% | 0.31% | ~idle |
| 10-tab RSS | 533.6 MiB | 553.7 MiB | +3.8% |
| Typing key→2nd frame | 31.7 ms | 31.7 ms | ≈ equal |
| **Medium-tree expand (1000 files, w/ icons)** | 408 ms | **400.8 ms** | −1.8% |

**Large-directory icons:** expanding a 40-folder × 25-file tree with Material
icons is **not slower** (400.8 ms vs 408 ms before) — the sprite + `<use>`
approach parses once and renders O(1) per row. The icon sprite is lazy, so idle
RSS and startup are unchanged; the +20 MiB at ten tabs vs 0.11.0 is the full
icon theme + the richer app (Learn/Chat chunks) — still lightweight.

**Active Learn + Chat and leak check** (`benchmark-learn-chat.mjs`): idle Code
456 MiB → Learn open 561 MiB (one-time Monaco + content load) → +Chat 563 MiB;
Learn-open CPU ~0.5% (no polling). 12× open/close with forced GC: **JS heap
+0.6 MiB**, RSS plateaus — **no leak**.

Conclusion: the full online Learn platform, app-wide Chat, Monaco-in-Learn and
the Material Icon Theme stay within noise of 0.11.0 and add no startup or idle
cost — the lightweight core is preserved.

## 5. Outstanding blocker — native Windows x64 (needs the laptop)

Cannot be done on macOS: the terminal pipe/PTY helper is a native MSVC binary
(protocol-locked to `pty-windows.cpp`) that cannot cross-compile, a cross-build
never proves runtime correctness, UTM here has **no VM**, and an Apple-Silicon
VM would be Windows-on-ARM (not valid x64 proof). **Prepared:** a one-command
self-contained package — `scripts/windows/verify-ion-windows.ps1` +
[`WINDOWS_VERIFICATION.md`](WINDOWS_VERIFICATION.md) — that, on your Windows x64
laptop, builds the installer natively, runs the installed-app verification
(install/registry/shortcut/launch/edit, optional 0.11.0→0.12.0 upgrade), plus the
headless smoke + upgrade tests, and exports a single results `.zip`.

## 6. Visual overhaul + Material Icon Theme

Before/after screenshots of every major surface (dark + light) are in
[`visual-review/`](visual-review/VISUAL_REVIEW.md).

- **Material Icon Theme** — a curated 282-icon subset of the MIT-licensed theme
  (`material-icon-theme@5.41.0`), vendored locally as one SVG sprite + O(1)
  association maps. Language/framework/filename/folder icons consistent across
  Explorer, editor tabs, breadcrumbs, Quick Open and workspace search, with
  light variants and fallbacks. Settings → Appearance → **File icons:
  Material (default) | Minimal**. The 207 KB sprite is a **lazy** chunk (loads on
  first file-icon render; no network, no extension host, no background service).
  Licensing in [`LICENSING_REVIEW.md`](LICENSING_REVIEW.md) — **one item flagged
  for your OK** (framework brand-logo icons, MIT, descriptive use).
- **Palette** — deeper, more layered dark theme; crisper light theme; refined
  active-tab and separators. AA contrast held (theme validator enforces 4.5:1).
  The editorial Welcome, typography and spacing are retained — identity kept and
  sharpened, not replaced.
- **Transformed earlier this cycle:** immersive three-pane Learn workspace,
  inline AI Tutor, Monaco exercise editor, app-wide Chat.

Large-directory icon performance was measured (next section) — no regression.

## 7. Acceptance-criteria audit (macOS scope)

R1 legacy removal ✅ · R2 online learning ✅ (incl. license/attribution) ·
R3 three-pane ✅ (inline Tutor) · R4 app-wide Chat ✅ (now in command palette) ·
R5 visual tokens/light+dark/no-new-framework ✅ (shell preserved — see §6) ·
R6 lightweight ✅ (macOS; Windows benchmark pending) · R7 engineering ✅ /
Windows native + both-installer checksums **pending**. No publication performed.

## 8. Remaining before publishing (your call)
1. Run the Windows verification package on the laptop; fold its results +
   installer SHA-256 into this report.
2. Decide on an optional bolder shell restyle (or accept the preserved shell).
3. Maintainer sign-off → then (and only then) merge / tag / build final
   deliverables / publish.
