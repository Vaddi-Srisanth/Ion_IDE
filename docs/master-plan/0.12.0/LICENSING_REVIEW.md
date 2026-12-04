# Ion IDE 0.12.0 — Third-party asset & content licensing review

Items below either are already settled or **need your explicit decision**
(flagged ⚠). Nothing here has been published.

## 1. Material Icon Theme (file/folder icons) — MIT ✅ (one point to confirm ⚠)

- **Source:** `material-icon-theme@5.41.0` (npm), project
  `material-extensions/vscode-material-icon-theme`.
- **License:** MIT — "The MIT License (MIT), Copyright (c) 2025 Material
  Extensions." MIT permits use, modification and redistribution provided the
  copyright + permission notice is included.
- **What we ship:** a curated 282-icon **subset** as an SVG sprite, plus trimmed
  association maps. The full MIT license text is bundled at
  `src/renderer/file-icons/MATERIAL_ICONS_LICENSE` and the generated files carry
  an MIT notice. Reproducible via `scripts/vendor-material-icons.mjs`. The npm
  package is **not** a runtime dependency (assets vendored at build time).
- **Compliance:** satisfied — notice preserved, attribution shown in-app is not
  required by MIT but the license file travels with the assets.
- ⚠ **Decision to confirm — brand logos used as file-type icons.** The theme's
  icons for `.jsx`/`.tsx` (React), `.vue` (Vue), Angular, Docker, etc. depict
  those projects' **brand logos**. They are distributed by Material Icon Theme
  under MIT, and using them to denote the corresponding file type is standard,
  descriptive (nominative) use — the same thing VS Code and every icon theme
  does — and does not imply endorsement. Trademarks remain owned by their
  respective owners. This is almost certainly fine for a code editor, but it is a
  third-party-brand decision, so I'm flagging it for your sign-off rather than
  deciding it for you. If you prefer to avoid brand marks entirely, I can drop the
  framework-logo icons and fall back to generic language icons for those types.

## 2. Ion Learn content — original, CC BY-SA 4.0 ✅

- Authored originally for Ion; no third-party text/code was copied. Licensed
  CC BY-SA 4.0, attributed in the catalog UI, with `LICENSE.txt` on the
  `ion-learn-content` branch. The exercise reference solutions are trivial
  idiomatic snippets. No decision needed unless you want a different license.

## 3. Existing dependencies — unchanged ✅

- No new **runtime** dependencies were added in 0.12.0. The icon work is
  build-time-only vendoring. Electron, Monaco, React, marked/dompurify, xterm
  etc. are as in 0.11.0 (their licenses were already accepted).

## 4. Fonts / other assets — unchanged ✅

- No new fonts bundled (OS UI font + the existing monospace stack). No new
  images beyond the vendored MIT icons.

## Summary
One item needs your explicit OK: **using the Material Icon Theme's framework
brand-logo icons** (React/Vue/Angular/Docker/…) as file-type icons (MIT-licensed,
descriptive use). Everything else is settled. Say the word and I'll either keep
them (default) or swap framework types to generic language icons.
