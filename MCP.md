简体中文 | [English](MCP.en.md)

# MCP

蓝兔提供**只读 MCP 接口**，让 Claude Desktop、Claude Code、Cursor、Codex、Copilot 等支持 MCP 的 Agent 读取项目、设计稿、交付检查、评论和组件。

蓝兔本身不调用模型，也不需要模型 API Key；模型和订阅由用户自己的 Agent 提供。

## 本地 stdio

1. 在蓝兔的「项目设置 → 开发者」创建项目 API Token。
2. 配置环境变量，或者先运行 `node cli/lantu.js login --base ... --token ...`：

```bash
export LANTU_BASE=https://design.example.com
export LANTU_TOKEN=ytk_xxx
export LANTU_PROJECT=<可选的项目 id>
```

3. 启动：

```bash
node mcp/server.js
# 或
npm run mcp
```

在支持 stdio MCP 的客户端中配置，例如：

```json
{
  "mcpServers": {
    "lantu": {
      "command": "node",
      "args": ["/path/to/lantu/mcp/server.js"],
      "env": {
        "LANTU_BASE": "https://design.example.com",
        "LANTU_TOKEN": "ytk_xxx"
      }
    }
  }
}
```

各客户端的配置文件位置不同，按对应客户端的 MCP 文档放置即可。

## 远程 `/mcp`

服务端在现有 Fastify 应用里提供 `POST /mcp`（Streamable HTTP）：

```text
https://你的域名/mcp
Authorization: Bearer ytk_xxx
```

- 复用项目 API Token、项目范围、权限和审计；
- 不需要额外容器或独立 MCP 服务；
- 适合支持自定义请求头的远程 MCP 客户端；
- 当前先支持 Bearer 认证；ChatGPT 自定义 connector 所需 OAuth 后续再补；
- `GET /mcp` 返回 405，`DELETE /mcp` 返回 204。

每个自部署实例提供自己的 `/mcp`，不需要把设计数据发到蓝兔官方托管的 MCP 服务。

## 工具

当前只提供只读工具：

| 工具 | 用途 |
| --- | --- |
| `list_projects` | 列出 Token 可见的项目 |
| `get_project` | 项目基本信息 |
| `list_designs` | 设计稿列表 |
| `get_design_summary` | 设计稿摘要：画板、交付检查、评论和组件数量 |
| `get_design` | 完整设计稿 JSON（可能较大） |
| `get_delivery` | 完整交付数据（可能较大） |
| `list_comments` | 项目评论，可限制条数 |
| `get_components` | 已确认组件清单 |
| `list_files` | 原始文件列表 |

优先使用 `get_design_summary`，需要具体图层时再调用 `get_design` 或 `get_delivery`。写操作尚未开放，后续会按 Token 权限和审计逐步增加。

## 安全说明

- MCP 工具只使用项目 API Token，不读取蓝湖 Cookie 或 Figma Token。
- 蓝兔服务端不调用模型；但工具返回的设计稿、评论和交付数据会进入用户自己选择的 Agent/模型上下文。
- 公测环境不要上传敏感设计文件；远程 `/mcp` 请使用 HTTPS，并妥善保管 Token。
- 当前工具全部只读，不会修改设计稿、评论或项目数据。
