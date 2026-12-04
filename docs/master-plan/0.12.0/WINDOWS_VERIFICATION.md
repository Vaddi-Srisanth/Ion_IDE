# Ion IDE 0.12.0 — Windows x64 verification (your laptop)

This is the only remaining release-qualification step: native Windows x64
verification. It cannot be done on the Mac — the terminal pipe/PTY helper is a
native Windows binary (compiled with MSVC, protocol-locked to
`src/main/run-console/pty-windows.cpp`) and cannot be cross-compiled, and a
cross-build never proves Windows **runtime** correctness anyway. UTM on this Mac
has no Windows VM, and an Apple-Silicon UTM VM would be Windows-on-ARM (not valid
proof for x64). So this runs on your physical Windows x64 laptop.

One script does everything (build the installer, verify the installed app, run
the test battery) and writes a single `.zip` to send back.

## One-time prerequisites

1. **Node.js 20+** — https://nodejs.org
2. **Git** — https://git-scm.com
3. **NSIS 3** — https://nsis.sourceforge.io (ensure `makensis` is on PATH)
4. **Visual Studio 2022 Build Tools** with the **“Desktop development with C++”**
   workload (gives `cl.exe` + Windows SDK) — https://visualstudio.microsoft.com/downloads/

## Steps (≈ copy/paste)

1. Open **“x64 Native Tools Command Prompt for VS 2022”** (Start menu). This puts
   `cl.exe` on PATH. Then start PowerShell from it:
   ```
   powershell
   ```
2. Clone the dev branch and enter it:
   ```
   git clone --branch ion-0.12.0-dev https://github.com/Vaddi-Srisanth/Ion_IDE.git ion-0.12.0
   cd ion-0.12.0
   ```
3. Run the verifier:
   ```
   powershell -ExecutionPolicy Bypass -File scripts\windows\verify-ion-windows.ps1
   ```
   To also test the **0.11.0 → 0.12.0 installer upgrade**, pass your existing
   0.11.0 setup.exe:
   ```
   powershell -ExecutionPolicy Bypass -File scripts\windows\verify-ion-windows.ps1 -PreviousInstaller "C:\path\to\Ion-IDE-0.11.0-windows-x64-setup.exe"
   ```

## What it does

- Captures environment (OS, Node, `cl.exe`, `makensis`, git HEAD).
- `npm ci`, typecheck, **unit suite**, production build.
- **Builds the Windows x64 installer natively** (`npm run package:win`) — this is
  where the PTY helper is compiled — and records its SHA-256 + size.
- **Installed-app verification** (`npm run test:release:win`): runs the real
  `setup.exe`, checks the install directory, Start-menu shortcut, registry /
  Open-With entries, launches the **installed** `Ion IDE.exe`, and confirms
  editing works; with `-PreviousInstaller`, also verifies the in-place upgrade.
- Headless **desktop smoke** and the **0.11.0→0.12.0 upgrade/backup-compat** test.

## Output

A folder `windows-verification-results\<timestamp>\` with per-step logs,
`environment.txt`, `installer.sha256.txt`, and `SUMMARY.txt`, plus a zip
`ion-0.12.0-windows-verification-<timestamp>.zip`. **Send that zip back.**

## Notes
- The installed-app test opens real windows (the script sets
  `ION_SHOW_TEST_WINDOWS=1`) — let it run; it installs to your user profile and
  cleans up. Use an account without an existing Ion install, or uninstall first.
- Code signing: the installer is unsigned unless you provide a certificate
  (`windowsSigningOptions`); SmartScreen may warn on first run. That is expected
  for a release candidate and matches 0.11.0.
