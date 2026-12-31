[简体中文](CONTRIBUTING.md) | English

# Contributing

Lantu welcomes contributions of all kinds: bug reports, documentation improvements, fixes, feature suggestions, and implementations. Please read this page before getting started; participation in this community is governed by the [Code of Conduct](CODE_OF_CONDUCT.md).

## Reporting issues

Search existing issues first to avoid duplicates. When opening a new issue, use the template and describe what you did, what you expected to see, and what actually happened.

- Reproduction steps are best; for issues involving a design file, attach a file or project link that is **safe to share publicly**.
- Do not attach confidential design files, login cookies, access tokens, or personal information.
- Do not open public issues for security problems; see [SECURITY.en.md](SECURITY.en.md).

## Feature requests

Open an issue first to explain the problem you want to solve and why the current approach falls short, then write code. This aligns on direction before implementation and avoids rework.

## Code changes

### Setup

Requires Node.js 20 or newer. Browser tests need Chrome or Edge.

```bash
git clone https://github.com/rebornace/lantu.git
cd lantu
npm ci
npm run build          # pages: copy public/ to dist/, bundle design parsers for the browser
npm run server:build   # server: compile TypeScript to server/build/
```

If the browser is installed in an unusual location, set `CHROME_PATH` to its executable.

### Getting to know the code

| Location | Contents |
| --- | --- |
| `public/` | Pages: framework-free native JavaScript. `app.js` is the workbench, `project.js` handles project pages and annotations, and `cloud.js` communicates with the server. |
| `src/` | Design file parsers (Sketch, PSD, Figma), bundled into browser scripts under `dist/vendor/` by `build.js`. |
| `server/` | Optional server: Fastify + Kysely + SQLite, in TypeScript. Source is in `server/src/`; schema and migrations are defined in order in `server/src/db.ts`. |
| `cli/`, `figma-plugin/`, `xd-plugin/` | Command-line tool and the Figma and Adobe XD plugins. |
| `test/` | Test scripts; each is a standalone Node program. |
| `ARCHITECTURE.en.md` | Architecture, technology stack, repository layout, data flow, and permission model. |
| `SERVER.en.md`, `CLI.en.md`, `deploy/README.en.md` | Server APIs, security boundaries, and backups; command-line tool; and deploying with Docker. |

### Conventions

- **Languages**: Code comments and commit messages are in English. The first line of a commit message is an imperative sentence saying what the commit makes happen, and the body explains why. UI text is primarily Chinese. Project docs are maintained in both Simplified Chinese and English (matching `.en.md` files); when changing documentation, update both languages.
- **Page code** keeps its existing style: `var`, function expressions, no frontend framework; the server uses TypeScript.
- **Behavior changes need tests**. Test output uses `ok   - …` and `FAIL - …` lines, and non-zero exit codes on failure. Register the script as a `test:<name>` entry in `package.json`, and `npm test` will include it.
- **Do not commit personal information**: personal machine paths, contact details, or confidential design files. `npm run test:repo-hygiene` checks for these and runs in CI.
- **When dependencies change**, run `npm run notices` to regenerate [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

### Tests

```bash
npm test                          # run all test:* scripts from package.json in order
ONLY=cloud,live npm test          # run only selected tests (names without the test: prefix)
TEST_LIMIT_MS=600000 npm test     # adjust the per-test timeout (default: 5 minutes)
npm run test:repo-hygiene         # check whether the repository is safe to publish
```

Tests run one at a time; full output and the summary are written under `test/out/all/`. Tests that use a headless browser locate Chrome or Edge through `test/browser.js`; set `CHROME_PATH` to the executable if it is installed in an unusual location. CI runs the build and full test suite on every push to `main` and every pull request.

Most server and permission tests start a real server in a temporary directory with a throwaway database; slicing and page tests also launch a headless browser. `npm run test:hardening` specifically covers security boundaries, rate limiting, uploads, and response headers; individual `test:<name>` scripts can also be run directly. `npm run test:repo-hygiene` verifies that the repository is safe to publish: no personal machine paths, private keys, or service tokens, and no private strings configured by the maintainer in `HYGIENE_DENY` / `git config hygiene.deny`.

### Submitting

Changes on `main` are merged through pull requests, and CI (running `npm test` on Linux) must pass. Run tests related to your change locally before submitting; if you changed pages or the server, running the full `npm test` is best.

## License

Contributed code is released under the [MIT License](LICENSE), like the rest of the repository.
