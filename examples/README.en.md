[简体中文](README.md) | English

# Integration examples

These examples show how a frontend project can consume design tokens exported by Lantu and its component usage report.

## Token files

Export tokens at project scope first (a project token works):

```bash
curl -fsSL -H "Authorization: Bearer $LANTU_TOKEN" \
  "$LANTU_BASE/api/v1/projects/$LANTU_PROJECT/design-tokens/export?format=css&download=1" \
  -o src/styles/lantu-tokens.css
```

Supported `format` values: `css`, `dtcg`, `tailwind`, `tailwind4`, `json`. When the project has token aliases or a prefix configured, the exported file names inside the content automatically use them.

- **CSS variables**: import `lantu-tokens.css` in the app entry and use `var(--color-1)`, `var(--radius-1)` in components; with aliases use `--color-brand-primary`, `--radius-card`.
- **Tailwind v3**: merge `tailwind.config.cjs` into the existing config (`theme.extend`), or copy its colours, radii, shadows, font families and sizes.
- **Tailwind v4**: import `lantu-theme.css` (`@theme { ... }`) into the main stylesheet to generate `bg-...`, `text-...`, `rounded-...` utilities.
- **DTCG / JSON**: for design tools, token transformers or scripts.

## Storybook

`examples/storybook/` shows a Storybook integration:

- `.storybook/preview.ts` imports the exported CSS variables globally;
- `LantuTokens.stories.tsx` renders colours, typography, radii and shadows from `lantu-tokens.json` and updates through a PR when the design changes;
- `Button.stories.tsx` shows a React component using CSS variables directly.

In a real project replace `tokens.example.json` with the CI-synced `lantu-tokens.json` and adjust the relative path in `.storybook/preview.ts`.

## React and Vue

- `examples/react/Button.tsx` + `Button.css`: a React component with CSS variables.
- `examples/vue/Button.vue`: a Vue single-file component using the same CSS variables.

Neither example depends on one specific token name: default exports use numbered names (such as `--color-1`), aliases switch to semantic names, and if your export uses a different name, replace it with the CSS variables from your project.

## Automatic sync

- `ci/verify-implementation.yml`: compares implementation screenshots on pull requests, comments and fails on mismatch.
- `ci/token-drift.yml`: detects token drift, updates the token file and opens a pull request.

See [ci/README.en.md](../ci/README.en.md) and [MCP.en.md](../MCP.en.md) for details.
