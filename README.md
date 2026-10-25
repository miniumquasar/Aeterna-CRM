# AETERNA CRM

Practice management for UK accounting firms: clients and their registers, deadlines, Companies House, HMRC and AML records, billing, communications, risk and forecasting. It runs on the practice's own computers. The database is encrypted and nothing is kept in the cloud.

This repository is private. AETERNA CRM is proprietary software by Bitopi Services Limited (owner: Arifur Rahman); see [LICENSE](LICENSE).

| | |
|---|---|
| Support | support@bitopi.co.uk |
| Bugs and problem reports | debug-support@bitopi.co.uk |
| Telephone | +44 7555 221010 |

When something goes wrong, the app makes a detailed problem report (what went wrong, the likely cause, and the copy's version, system, start-up log and recent errors, with client details kept out) and offers to email it to debug-support@bitopi.co.uk. See [docs/PROBLEM-REPORTS.md](docs/PROBLEM-REPORTS.md).

## Platforms

| Platform | Installer | Built on |
|---|---|---|
| Windows 10 and 11, Intel or AMD (x64) | `AETERNA-CRM-<version>-x64-setup.exe` | `windows-latest` |
| Windows 11 on ARM (ARM64) | `AETERNA-CRM-<version>-arm64-setup.exe` | `windows-latest`, checked on `windows-11-arm` |
| macOS 12 or later, Apple silicon | `AETERNA-CRM-<version>-arm64.dmg` | `macos-15` |
| macOS 12 or later, Intel | `AETERNA-CRM-<version>-x64.dmg` | `macos-15`, checked on `macos-15-intel` |

The installers aren't code-signed yet. Windows shows SmartScreen's *More info → Run anyway*; the Mac needs *System Settings → Privacy & Security → Open Anyway* once. [docs/INSTALLING.md](docs/INSTALLING.md) walks firms through both.

## Building from source

Node.js 22 and npm. On Windows, the Visual Studio Build Tools (C++); on the Mac, the Xcode command-line tools.

```
npm ci
npm run dev          # the app, with hot reload
npm run build        # typecheck, lint, every test, then the production build
npm run build:win    # Windows installers (x64 and ARM64) in release/
npm run build:mac    # Mac disk images (Apple silicon and Intel) in release/
```

Tests that read the practice's own master workbook run only when `CRM_TEST_WORKBOOK` points at it. The workbook is never added to this repository.

## Releasing

Push a tag such as `v5.0.1`. The *Build* workflow runs the checks, builds every installer, starts each one on its own kind of machine, and puts them in a draft release with `SHA256SUMS.txt`. Nothing is public until the draft is published. See [docs/RELEASING.md](docs/RELEASING.md).

## Licence keys

Keys are issued with the Licence Desk (`tools/licence-desk`), a desktop app for Windows and the Mac, or with the command-line tool (`npm run licence -- …`). Both keep the signing key and the register of keys in `~/.aeterna-licensing`, outside this repository. The signing key must never be committed. See [docs/LICENSING.md](docs/LICENSING.md).

## Guides

- [Getting started](docs/GETTING-STARTED.md)
- [Installing, upgrading and uninstalling](docs/INSTALLING.md)
- [Keeping records](docs/RECORDS.md)
- [Backups](docs/BACKUPS.md), [Email](docs/EMAIL.md), [People](docs/PEOPLE.md), [Security](docs/SECURITY.md)
- [Activity and risk](docs/ACTIVITY.md), [Forecast](docs/FORECAST.md), [The assistant](docs/ASSISTANT.md)
- [Accessibility](docs/ACCESSIBILITY.md)
- [Licensing](docs/LICENSING.md), [Releasing](docs/RELEASING.md)

What changed in each version is in [CHANGELOG.md](CHANGELOG.md).
