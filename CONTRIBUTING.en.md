[简体中文](CONTRIBUTING.md) | English

# Contributing

Lantu welcomes contributions of all kinds: bug reports, documentation improvements, fixes, ideas, and implementations. It does not need to be perfect first; just explain the problem clearly.

## Issues and feature requests

- Search existing issues first to avoid duplicates.
- Use the issue template and describe what you did, what you expected, and what actually happened. Reproduction steps or a shareable sample file help a lot.
- Do not attach confidential design files, login cookies, access tokens, or personal information.
- Do not open public issues for security problems; see [SECURITY.en.md](SECURITY.en.md).

Before writing code, you can open an issue to explain the problem and why the current behavior falls short, so we can agree on the direction first.

## Local development

Requires Node.js 20 or newer; page tests need Chrome or Edge.

```bash
git clone https://github.com/rebornace/lantu.git
cd lantu
npm ci
npm run build          # pages and browser-side design parsers
npm run server:build   # server TypeScript
```

See [ARCHITECTURE.en.md](ARCHITECTURE.en.md) for the layout and module descriptions. If the browser is installed in an unusual place, set `CHROME_PATH` to its executable.

## Conventions

- Code comments and commit messages are in English. The first line of a commit message is an imperative sentence, and the body explains why.
- UI text is primarily Chinese. Documentation is maintained in both Simplified Chinese and English; update both when changing docs.
- Keep page code as native JavaScript (`var`, function expressions, no framework); the server uses TypeScript.
- Behavior changes need tests: register the script as `test:<name>` in `package.json`, and `npm test` will include it.
- Do not commit personal paths, contact details, or confidential design files; `npm run test:repo-hygiene` checks for these.
- When dependencies change, run `npm run notices` to update [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

## Tests

```bash
npm test                          # run all tests in order
ONLY=cloud,live npm test          # run only selected tests (names without the test: prefix)
TEST_LIMIT_MS=600000 npm test     # adjust the per-test timeout (default: 5 minutes)
npm run test:repo-hygiene         # check whether the repository is safe to publish
```

Full output and the summary are written under `test/out/all/`. `test:postgres` and `test:redis` prefer `TEST_POSTGRES_URL` / `TEST_REDIS_URL`; without them they try local PostgreSQL / Redis binaries and skip when unavailable. CI runs the build and full test suite on every push to `main` and every pull request; run tests related to your change before submitting, and the full `npm test` if you changed pages or the server.

## Submitting

Changes on `main` are merged through pull requests after CI passes.

## License

Contributed code is released under the [MIT License](LICENSE).
