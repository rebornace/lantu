简体中文 | [English](README.en.md)

# 接入示例

这些示例展示前端项目如何消费蓝兔导出的设计 Token 与组件使用报告。

## Token 文件

先通过项目级导出拿到 Token（项目 Token 即可）：

```bash
curl -fsSL -H "Authorization: Bearer $LANTU_TOKEN" \
  "$LANTU_BASE/api/v1/projects/$LANTU_PROJECT/design-tokens/export?format=css&download=1" \
  -o src/styles/lantu-tokens.css
```

支持的 `format`：`css`、`dtcg`、`tailwind`、`tailwind4`、`json`。项目里设置了 Token 别名或前缀时，导出的文件名和内容会自动使用这些名称。

- **CSS 变量**：把 `lantu-tokens.css` 引入应用入口，组件里使用 `var(--color-1)`、`var(--radius-1)` 等；有别名时使用 `--color-brand-primary`、`--radius-card`。
- **Tailwind v3**：把 `tailwind.config.cjs` 与现有配置合并（`theme.extend`），或只复制其中的颜色、圆角、阴影、字体和字号配置。
- **Tailwind v4**：把 `lantu-theme.css`（`@theme { ... }`）引入主样式表即可生成 `bg-...`、`text-...`、`rounded-...` 等工具类。
- **DTCG / JSON**：供设计工具、Token 转换器或脚本读取。

## Storybook

`examples/storybook/` 演示了在 Storybook 中接入：

- `.storybook/preview.ts` 全局引入导出的 CSS 变量文件；
- `LantuTokens.stories.tsx` 根据 `lantu-tokens.json` 展示颜色、字体、圆角和阴影，并在设计稿变更后用 PR 更新；
- `Button.stories.tsx` 展示 React 组件直接消费 CSS 变量。

在真实项目中，把 `tokens.example.json` 换成 CI 同步下来的 `lantu-tokens.json`，并按项目结构调整 `.storybook/preview.ts` 的相对路径。

## React 与 Vue

- `examples/react/Button.tsx` + `Button.css`：React 组件与 CSS 变量。
- `examples/vue/Button.vue`：Vue 单文件组件与同一套 CSS 变量。

两个示例都不依赖特定 Token 名称：默认导出使用编号名（如 `--color-1`），配置别名后改成语义名；如果不是默认导出的名称，替换成项目实际的 CSS 变量即可。

## 自动同步

- `ci/verify-implementation.yml`：在 PR 上做实现截图对比并评论、阻断。
- `ci/token-drift.yml`：检测 Token 漂移并自动更新 Token 文件、创建 PR。

详见 [ci/README.md](../ci/README.md) 与 [MCP.md](../MCP.md)。
