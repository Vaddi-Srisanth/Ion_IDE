# Ion IDE 0.12.0 — master plan

**Theme:** a complete replacement of Ion's learning experience and a major advancement of its AI capabilities, with an application-wide visual overhaul — while preserving Ion's lightweight, offline-first IDE core.

This is **not** an incremental update. It retires the legacy offline Learn/Practice system entirely and rebuilds learning as an online, independently-updatable product, adds an app-wide AI Chat system, and refreshes the whole shell.

## Planning artifacts (read in order)

1. [ARCHITECTURE.md](ARCHITECTURE.md) — system design: what is removed, what is reused, new modules, data flow, content delivery, security, performance posture.
2. [FEATURE_SPEC.md](FEATURE_SPEC.md) — detailed feature specification mapped to the seven requirements.
3. [ROADMAP.md](ROADMAP.md) — phased implementation plan, branch/release discipline, paired macOS/Windows verification.
4. [ACCEPTANCE_CRITERIA.md](ACCEPTANCE_CRITERIA.md) — testable acceptance criteria and exit gates.

## Baseline

- Source baseline: verified **0.11.0** release (`v0.11.0` = `7ce92f5`), plus the published-release doc updates (`main` = `1b5091d`).
- Development branch: **`ion-0.12.0-dev`** (this branch).
- Target deliverables: `Ion-IDE-0.12.0-mac-arm64.dmg`, `Ion-IDE-0.12.0-windows-x64-setup.exe` (matching versions, paired, per AGENTS.md).

## Resolved decisions (maintainer, 4 December 2026)

1. **Content host** — a dedicated **branch inside `Vaddi-Srisanth/Ion_IDE`** (one repo; e.g. `ion-learn-content`), served free via GitHub Raw/Releases. No separate repo, no paid hosting.
2. **Positioning** — Ion is repositioned from **"offline-first"** to **"lightweight"**. Core coding still works offline, but Learn and AI Chat are online; "lightweight, powerful IDE" is the headline identity. Update taglines/docs/marketing accordingly.
3. **Scope** — ship the full scope as **one 0.12.0**, phased internally per the roadmap.
4. **Diagrams** — lessons author diagrams as **pre-rendered SVG/images shipped with content** (no runtime diagram engine), to stay lightweight.
5. **GitHub Copilot Chat** — no officially supported third-party interface exists (official `copilot-language-server` covers completions only), so **AI Chat ships on custom OpenAI-compatible providers**; Copilot stays completions-only unless/until an official Chat interface appears.
