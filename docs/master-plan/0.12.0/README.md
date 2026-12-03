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

## Open decisions needing your input (before implementation)

1. **Content host** — a dedicated **branch** in `Vaddi-Srisanth/Ion_IDE` (e.g. `ion-learn-content`) vs a **separate public repo** (e.g. `Vaddi-Srisanth/Ion_Learn`). Recommendation: separate repo (clean history, independent releases, own license). Served via GitHub Raw / Releases (free, no paid hosting).
2. **GitHub Copilot Chat** — there is **no officially supported third-party interface** for Copilot *Chat* (the official `copilot-language-server` covers completions only). So Chat ships fully on **custom OpenAI-compatible providers**; Copilot stays completions-only unless/until an official Chat interface is available. Confirm this constraint is acceptable.
3. **Diagrams in content** — to stay lightweight, lessons author diagrams as **pre-rendered SVG/images shipped with content** (no runtime diagram engine). Optional lazy `mermaid` only if you want author-side live diagrams. Recommendation: SVG/images.
4. **Versioning/sequencing** — ship the full scope as 0.12.0, or split (Learn in 0.12.0, app-wide Chat in 0.13.0). Recommendation: one 0.12.0, phased internally (see roadmap).
