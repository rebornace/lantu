简体中文 | [English](MCP.en.md)

# MCP

蓝兔提供 MCP 接口，让 Claude Desktop、Claude Code、Cursor、Codex、Copilot 等支持 MCP 的 Agent 读取项目、设计稿、交付检查、评论和组件，也能新建、修改、复制和删除项目；写工具需要带 write 权限的 API Token。

蓝兔本身不调用模型，也不需要模型 API Key；模型和订阅由用户自己的 Agent 提供。

## 本地 stdio

1. 在蓝兔里创建 API Token：只操作一个项目，在「项目设置 → 开发者」创建项目 Token；要跨项目工作（新建项目、文件夹、回收站、搜索），在右上角头像菜单 →「账号 Token」创建账号级 Token。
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

- 复用 Access Token、项目范围和审计；项目 API Token 继续按项目隔离；
- 不需要额外容器或独立 MCP 服务；
- 支持 OAuth 2.1（动态客户端注册 + PKCE），也接受 `ytk_...` Access Token 的 Bearer 认证；
- OAuth 客户端会打开蓝兔登录/授权页，按客户端申请的 scope 授权；生成用户级 OAuth Access Token，可访问该用户有权限的项目；
- 支持的 scope：`read`、`download`、`write`、`manage`、`team`；`read` 始终包含；
- Token 在数据库只存哈希，可在对应的项目/账号设置中撤销；
- 元数据端点：`/.well-known/oauth-protected-resource`、`/.well-known/oauth-authorization-server`；
- `GET /mcp` 返回 405，`DELETE /mcp` 返回 204。

在 Claude / ChatGPT 等客户端的自定义 connector 中填 `https://你的域名/mcp`，按提示登录并授权；不支持 OAuth 的客户端可以直接配置 `Authorization: Bearer ytk_...`。

每个自部署实例提供自己的 `/mcp`，不需要把设计数据发到蓝兔官方托管的 MCP 服务。

## 工具

| 工具 | 权限 | 用途 |
| --- | --- | --- |
| `list_projects` | 读 | 列出 Token 可见的项目 |
| `get_project` | 读 | 项目基本信息 |
| `get_project_overview` | 读 | 项目概览：设计稿、最近评论、组件和文件数量 |
| `create_project` | manage | 新建项目；需要账号级 Token |
| `update_project` | manage | 修改项目的名称、文件夹、类别、封面、评论验收和画布分组 |
| `delete_project` | manage | 把项目移进回收站，30 天内可以恢复 |
| `copy_project` | 写 | 把项目复制为模板：设计稿和默认的原始文件；评论、版本、分享、Token、Webhook 不带走 |
| `star_project` / `unstar_project` | 读 | 收藏 / 取消收藏项目（只影响 Token 所属账号） |
| `list_folders` | 读 | 团队的文件夹，各带里面的项目数（需要账号级 Token） |
| `create_folder` | 写 | 新建文件夹，可以建在另一个文件夹里（需要账号级 Token） |
| `update_folder` | 写 | 重命名或移动文件夹（需要账号级 Token） |
| `delete_folder` | 写 | 删除文件夹；里面的项目和子文件夹上移一层，不删项目（需要账号级 Token） |
| `list_trash` | 读 | 回收站里的项目、谁删的、还剩几天（需要账号级 Token） |
| `restore_project` | manage | 从回收站恢复项目（需要账号级 Token） |
| `purge_project` | manage | 彻底删除回收站里的项目和文件，不可恢复（需要账号级 Token） |
| `search` | 读 | 搜索项目名，设计稿的名、画板、图层、文字和颜色；项目 Token 搜它所属的项目，账号级 Token 搜能打开的全部项目 |
| `get_resources` | 读 | 团队资源：跨项目汇总的真实颜色、字体、圆角、阴影和来源（需要账号级 Token） |
| `list_designs` | 读 | 设计稿列表 |
| `get_design_summary` | 读 | 设计稿摘要：画板、交付检查、评论和组件数量 |
| `get_design` | 读 | 完整设计稿 JSON（可能较大） |
| `get_delivery` | 读 | 完整交付数据（可能较大） |
| `list_comments` | 读 | 项目评论：全部，或只看某个状态（open / resolved / approved）、某张设计稿上的；最多返回最新的 N 条 |
| `get_components` | 读 | 已确认组件清单 |
| `list_files` | 读 | 原始文件列表 |
| `get_file` | 读 | 一个原始文件的记录：名称、大小、哈希、kind、meta 和 contentPath |
| `upload_file` | 写 | 上传原始文件：传 base64 字节，或给 http/https 地址让服务端自己拉取；同一项目里相同内容只保留一份 |
| `download_file` | download | 读取文件字节（base64，最大 8 MB）；更大的文件带 Token 请求 `contentPath` |
| `delete_file` | manage | 从项目删除文件；内容没有别的文件在用时一并删除存储 |
| `get_slice_job` | 读 | 查询切图任务状态和 manifest |
| `list_design_versions` | 读 | 设计稿历史版本列表 |
| `get_design_version` | 读 | 读取某个历史版本 |
| `restore_design_version` | 写 | 恢复历史版本（当前版本自动归档） |
| `get_share` | manage | 查看项目分享设置 |
| `save_share` | manage | 创建或修改项目分享链接 |
| `delete_share` | manage | 删除项目分享链接 |
| `list_account_tokens` | 读 | 账号级 Token：自己的个人 Token 和授权给 OAuth 客户端的 Token（需要账号级 Token） |
| `create_account_token` | manage | 创建账号级 Token，权限不能超过当前 Token（需要账号级 Token） |
| `revoke_account_token` | manage | 撤销账号级 Token（需要账号级 Token） |
| `list_tokens` | manage | 查看项目 API Token |
| `create_token` | manage | 创建项目 API Token |
| `revoke_token` | manage | 撤销项目 API Token |
| `get_webhook` | manage | 查看项目 Webhook |
| `save_webhook` | manage | 创建或修改项目 Webhook |
| `delete_webhook` | manage | 删除项目 Webhook |
| `list_webhook_deliveries` | manage | 查看 Webhook 投递记录 |
| `test_webhook` | manage | 发送 Webhook 测试 |
| `import_design` | 写 | 导入或覆盖设计稿 JSON（旧版本自动归档） |
| `create_slice_job` | 读/下载 | 创建切图任务；下载结果还需要 download 权限 |
| `create_comment` | 写 | 创建项目或设计稿评论；可以 @ 成员、指定验收人。项目里的其他人会像页面上发了评论一样收到通知 |
| `get_comment` | 读 | 读取一条评论：内容、状态、验收人、作者和时间 |
| `update_comment` | 写 | 修改自己写的评论内容 |
| `resolve_comment` | 写 | 把评论标记为已解决 |
| `reopen_comment` | 写 | 重新打开已解决或已通过的评论 |
| `approve_comment` | 写 | 通过评论：只有指定的验收人或项目管理员可以，且项目开启了评论验收 |
| `assign_reviewer` | 写 | 指定或清除评论的验收人（项目需开启评论验收） |

优先使用 `get_project_overview` 或 `get_design_summary`，需要具体图层时再调用 `get_design` 或 `get_delivery`。写工具需要 `write` scope，管理类操作需要 `manage`/`team` scope；具体权限还受 Token 所属账号的项目/团队角色约束。

一个项目通常这样开始：`create_project` 新建（可以放进 `create_folder` 建的文件夹），`import_design` 导入设计稿，再用 `copy_project` 以它为模板开新项目；找东西用 `search`。`delete_project` 只是移进回收站：`list_trash` 看到，`restore_project` 恢复，`purge_project` 才是彻底删除，30 天后也会自动清掉。

账号级 Token：不绑定某个项目、代表一个账号的 Token。OAuth 授权生成的就是；也可以在头像菜单 →「账号 Token」里创建，或用带 manage 权限的账号级 Token 调 `create_account_token`（权限不能超过创建它的 Token）。新建项目这类不属于单个项目的操作只能用它；`list_projects` 用它能看到账号能打开的全部项目。

评论的流程通常是：`list_comments`（`status: "open"`）找出待处理的评论，处理后 `resolve_comment`；需要验收的用 `assign_reviewer` 指定验收人，再由验收人 `approve_comment`。评论没有删除工具，和页面一致。

## 安全说明

- MCP 工具只使用 Access Token，不读取蓝湖 Cookie 或 Figma Token。
- 蓝兔服务端不调用模型；但工具返回的设计稿、评论和交付数据会进入用户自己选择的 Agent/模型上下文。
- 公测环境不要上传敏感设计文件；远程 `/mcp` 请使用 HTTPS，并妥善保管 Token。
- 读工具不会修改数据；写工具需要 `write` scope，并写入现有审计/事件记录。
- Token 可在对应的项目设置或账号设置中查看和撤销。
