简体中文 | [English](CHANGELOG.en.md)

# 更新日志

## 1.0.0（未发布）

首个公开版本仍在准备中。主要能力：

- 浏览器本地模式和可选服务端（Fastify + SQLite + 本地磁盘或 S3 兼容存储）。
- 导入 Sketch、PSD、Figma、SVG、图片和蓝湖项目，支持标注、评论、审批、版本、分享、切图、交付检查和代码导出。
- 团队与项目权限、实时通知、API Token、CLI、MCP（本地 stdio 与远程 `/mcp`，远程支持 OAuth 2.1 / Bearer，含只读与按权限写入工具）、Webhook、Figma / Adobe XD 插件和 CI 示例。
- Docker Compose + Caddy 部署、备份恢复、每周数据重置、健康检查和 Prometheus 指标。
- 统一 Access Token：项目 PAT 与用户级 OAuth Token 共用 `access_tokens`，按 `read` / `download` / `write` / `manage` / `team` scope 控制；令牌只存哈希。
- 备份默认未加密，请放在访问受控的位置。
