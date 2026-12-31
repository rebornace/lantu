[简体中文](SECURITY.md) | English

# Security Policy

## Reporting vulnerabilities

**Please do not report security issues in public issues.** Report privately through GitHub: on the repository page, open the **Security** tab → **Report a vulnerability** (<https://github.com/rebornace/lantu/security/advisories/new>).

Please include:

- What is affected: which page, endpoint, or deployment method;
- How to reproduce it and the scope of impact;
- The severity you believe it has.

A detailed reproduction script can be provided after private contact. You will receive a response as soon as possible; fixes are merged into `main` through a pull request and noted in the [changelog](CHANGELOG.en.md). Please allow reasonable time before public disclosure.

## Scope

- Only the latest code on the `main` branch is maintained; there are no maintained older versions.
- Lantu is self-hosted, and deployers are responsible for their own instances: deploy as described in [deploy/README.en.md](deploy/README.en.md) (HTTPS, `COOKIE_SECURE=1`, registration closed by default, rate limiting), stay up to date, and store backups in an encrypted location with controlled access.
- Backups are not encrypted and contain accounts, password hashes, comments, and original design files; see “Backup and restore” in [SERVER.en.md](SERVER.en.md). Session and API tokens are stored only as hashes, so database or backup copies cannot be used to sign in directly.

Out of scope:

- Anything that first requires obtaining a team owner or admin account, or access to the server filesystem;
- Instances not deployed according to the docs with security defaults disabled;
- Issues in third-party services such as Lanhu or Figma. The Lanhu project import is a migration tool and requires the user's own Lanhu cookie; the cookie stays in the browser and is not stored by Lantu.

Lantu is an independent open-source project, not affiliated with Lanhu; see the statement at the top of [README.en.md](README.en.md).
