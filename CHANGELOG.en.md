[简体中文](CHANGELOG.md) | English

# Changelog

This file records notable changes to Lantu. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and version numbers follow [Semantic Versioning](https://semver.org/).

## 1.0.0 (unreleased)

The first public release is still being prepared. The main changes merged before the public release are listed below; the date will be added here at release time.

### Security

- Login session tokens are stored in the database only as SHA-256 hashes (`sessions` table), never in plaintext; CI API tokens already worked this way. **Everyone needs to sign in again after upgrading**: previous sessions are cleared when the server starts.
- [Third-party notices](THIRD-PARTY-NOTICES.md) now include libvips and its dependency libraries loaded at runtime by `sharp` (LGPL-3.0-or-later), and the SQLite build linked into `better-sqlite3`.
- Documentation now explains that backup files are unencrypted, what they contain, and how they should be stored.

### Added

- If the initial server check fails at startup, the app retries after 3, 10, and 30 seconds, and retries again when returning to the tab or when the network recovers, instead of staying offline; once the server recovers, it completes skipped sign-ins and open project pages reload their designs.
- Project pages show a notice and a “Reconnect” button when the server is unreachable.
- `npm test` runs the entire test suite with one command; `.github/workflows/ci.yml` runs it on every push to `main` and every pull request.
- Added contribution guide, code of conduct, security policy, and issue and pull request templates.

### Fixed

- Refreshing the page while the account check is interrupted no longer clears the saved sign-in state.
- Opening a project page before sign-in completes now updates the title, browser tab title, and project switcher from the cloud project list instead of staying on the default project name.
- Opening a project page before the startup connection check finishes now waits for the check before loading designs, instead of showing a project with designs as empty.
- Switching between “Project link” and “Prototype link” in the share dialog now keeps the link field and copied link in sync with the current mode.
- Page tests now find and launch the browser on macOS and Linux too; waits right after navigation no longer fail while the page is still loading.
