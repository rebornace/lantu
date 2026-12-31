[简体中文](CHANGELOG.md) | English

# Changelog

## 1.0.0 (unreleased)

The first public release is still being prepared. Main capabilities:

- Browser-local mode and an optional server (Fastify + SQLite + local disk or S3-compatible storage).
- Import Sketch, PSD, Figma, SVG, images, and Lanhu projects; annotate, comment, approve, version, share, slice, check delivery readiness, and export code.
- Team and project permissions, real-time notifications, API tokens, CLI, MCP (local stdio and remote `/mcp`, with OAuth 2.1 / Bearer and permission-gated write tools), webhooks, Figma / Adobe XD plugins, and CI examples.
- Docker Compose + Caddy deployment, backup/restore, weekly data reset, health checks, and Prometheus metrics.
- Session and API tokens are stored only as hashes; backups are unencrypted by default and should be kept somewhere with controlled access.
