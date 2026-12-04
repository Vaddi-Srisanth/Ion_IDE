# Ion Learn content pipeline

Ion Learn content is authored and published independently of the app, on a
dedicated **`ion-learn-content`** branch of this repository, served read-only via
GitHub Raw (`https://raw.githubusercontent.com/Vaddi-Srisanth/Ion_IDE/ion-learn-content/`).
The app fetches a signed, checksum-verified manifest before trusting anything
(see `src/main/learn/`), so updating content needs **no app release**.

## One-time: signing key (maintainer credential)

```
node scripts/learn-content/keygen.mjs ~/ion-learn-private-key.pem
```

Keep the printed private key **offline** (never commit it). Paste the printed
`CONTENT_KEY_ID` and `CONTENT_PUBLIC_KEY_SPKI` into
`src/main/learn/content-key.ts`, replacing the Phase 2 development placeholder,
and ship that in the app.

## Authoring

On the `ion-learn-content` branch, lay out:

```
courses/<course-id>.json      # a LearnCourse (see src/shared/learn.ts)
assets/<...>.svg|.png|.webp    # pre-rendered diagrams/images referenced by concepts
```

Each `courses/*.json` must match the `LearnCourse` shape. Diagrams are
pre-rendered assets (no runtime diagram engine), referenced by relative path.

## Publish

```
node scripts/learn-content/sign-manifest.mjs <content-dir> <private-key.pem> <key-id> [content-version]
```

This records every file's size + SHA-256, builds the catalog from
`courses/*.json`, signs the canonical manifest with the private key, and writes
`manifest.json`. Commit the content files **and** `manifest.json` to the
`ion-learn-content` branch. The app will pick up the new `contentVersion` on its
next refresh and re-verify every file before use.

> Content must be genuine, high-quality educational material with correct,
> runnable exercises — not placeholder or filler. Exercises are graded by running
> their samples through Ion's real execution engine.
