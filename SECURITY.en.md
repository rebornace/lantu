[简体中文](SECURITY.md) | English

# Security Policy

## Reporting vulnerabilities

**Please do not report security issues in public issues.** Report privately through GitHub: on the repository page, open the **Security** tab → **Report a vulnerability** (<https://github.com/rebornace/lantu/security/advisories/new>).

Describe the scope (which page, endpoint, or deployment method), reproduction steps, and severity; a detailed reproduction script can be provided after private contact. You will receive a response as soon as possible. Fixes are merged into `main` through a pull request and noted in the [changelog](CHANGELOG.en.md); please allow reasonable time before public disclosure.

## Scope

- Only the latest code on the `main` branch is maintained.
- Lantu is self-hosted, and deployers are responsible for their own instances. Deploy as described in [deploy/README.en.md](deploy/README.en.md) (HTTPS, `COOKIE_SECURE=1`, registration closed by default, rate limiting), stay up to date, and keep unencrypted backups somewhere with controlled access.
- Out of scope: anything that first requires obtaining a team owner or admin account, or access to the server filesystem; instances with security defaults disabled; issues in third-party services such as Lanhu or Figma. Lanhu project import requires the user's own cookie, which stays in the browser.
