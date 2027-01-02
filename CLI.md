简体中文 | [English](CLI.en.md)

# 蓝兔 CLI / API

给前端 CI、脚本、本地交付与日常管理使用。查看命令只需要只读 Token；`import`、评论、项目、Token、Webhook、文件夹等写操作需要对应权限的 Token（详见[管理命令](#管理命令查看与写入)）。

## 1. 创建 Token

打开项目 → 项目设置 → **开发者**：

- 填写 Token 名称；
- 选择 scope：下载原始文件、写入设计稿/评论、管理项目设置；
- 选择有效期（永久 / 7 / 30 / 90 天）；
- 创建后只显示一次，立即复制。

项目 Token 只属于当前项目；scope 为 `read`、`download`、`write`、`manage`。服务端只保存 SHA-256 哈希。OAuth 用户 Token 也可以调用 v1 API，访问该用户有权限的多个项目。

## 2. 登录（推荐）

```bash
node cli/lantu.js login --base https://design.example.com --token ytk_xxx
node cli/lantu.js whoami
node cli/lantu.js logout
```

`login` 会先用 Token 访问 `/api/v1/token` 验证，然后写入 `~/.lantu/config.json`（权限 0600；Windows 下由用户目录权限保护；可用 `LANTU_CONFIG` 改路径）。之后命令不再需要环境变量。

优先级：命令行参数 > 环境变量 > 配置文件。

## 3. 环境变量

```bash
export LANTU_BASE=https://design.example.com
export LANTU_TOKEN=ytk_xxxxxxxx
export LANTU_PROJECT=<项目 id>
```

也可以每次用参数：

```bash
node cli/lantu.js designs --base https://design.example.com --token ytk_xxx --project <pid>
```

## 4. 命令

```bash
# 当前 Token 能访问的项目
node cli/lantu.js projects

# 设计稿列表
node cli/lantu.js designs --project <pid>

# 评论
node cli/lantu.js comments --project <pid>

# 项目已确认组件清单（可加 --json 导出 components.json）
node cli/lantu.js components --project <pid>

# 导出单份设计稿 JSON
node cli/lantu.js export --project <pid> --design <designId> --out ./export

# 导出交付用标注 JSON（画板、图层、文字、颜色、评论、文件、交付检查）
node cli/lantu.js delivery --project <pid> --design <designId> --out ./export

# 规则化设计 QA（对比度、触控尺寸、文字溢出、样式一致性）；可导出 Markdown / CSV / JSON
node cli/lantu.js qa --project <pid> --design <designId> [--board 0] [--category contrast,touch] [--format markdown] [--out ./export]

# 渲染画板，或按图层/区域裁剪（PNG）
node cli/lantu.js render --project <pid> --design <designId> --board 0 --layer 2 --scale 2 --out ./export
node cli/lantu.js render --project <pid> --design <designId> --box 4,18,10,8 --padding 4 --out ./export

# 导出交付 ZIP（design.json + delivery.json + checklist.json + components.json + components.md + manifest.json）
node cli/lantu.js pack --project <pid> --design <designId> --out ./export

# 交付 ZIP 里再加入 data URL 图层图片 / 原始文件
node cli/lantu.js pack --project <pid> --design <designId> --assets --files --out ./export

# 导入单份设计稿 JSON（Token 需要「允许写入」）
node cli/lantu.js import --project <pid> --file ./design.json

# 批量导入 pull 导出的 designs 目录
node cli/lantu.js import --project <pid> --dir ./lantu-export/designs

# 拉取整个项目：manifest + 所有设计稿 JSON
node cli/lantu.js pull --project <pid> --out ./lantu-export

# 同时导出每份设计稿的交付标注 JSON
node cli/lantu.js pull --project <pid> --out ./lantu-export --delivery

# 连原始文件一起拉取（Token 需要「允许下载」）
node cli/lantu.js pull --project <pid> --out ./lantu-export --files

# 切图：自动识别图片图层（找不到时退回整板），输出 1x/2x
node cli/lantu.js slices --project <pid> --design <designId> --out ./slices

# 只导出标注页「标记为切图」的图层，并使用每张切图自己的倍率/名称
node cli/lantu.js slices --project <pid> --design <designId> --marked --out ./slices

# 整板切图，指定倍率
node cli/lantu.js slices --project <pid> --design <designId> \
  --mode board --board 0 --scales 1,2,3 --out ./slices

# 纯矢量画板：强制 Headless 浏览器重绘
node cli/lantu.js slices --project <pid> --design <designId> \
  --mode board --render full --scales 1,2 --out ./slices

# 手动切图（可重复 --box）
node cli/lantu.js slices --project <pid> --design <designId> \
  --box 封面:24,120,327,180 --scales 1,2 --out ./slices
```

输出结构：

```text
lantu-export/
  manifest.json
  designs/
    <designId>.json
  files/
    <原始文件名>
```

`import` 只接受已经解析好的设计稿 JSON（和 `export` / `pull` 的输出相同），不会在服务端解析 Sketch/PSD/Figma 原文件。写入 Token 覆盖同名设计稿时会保留历史版本。

### 管理命令（查看与写入）

CLI 覆盖常用管理读写操作；更完整的团队、成员、审计等操作仍可用 v1 API 或 MCP。以下命令需要账号级 Token，`project-*`、`comments`、`webhook*` 也支持对应项目 Token，权限按接口与角色要求执行：

```bash
# 项目：查看 / 新建 / 修改 / 移入回收站 / 从回收站恢复
node cli/lantu.js projects
node cli/lantu.js projects create --name "新项目" --category web [--team <tid>] [--folder <id>] [--cover phone]
node cli/lantu.js projects update --project <pid> --name "改名" --approval on
node cli/lantu.js projects delete --project <pid>
node cli/lantu.js projects restore --project <pid>

# 评论：查看 / 新建 / 解决 / 重开 / 通过验收
node cli/lantu.js comments --project <pid>
node cli/lantu.js comments add --project <pid> --body "文案需要调整" --design <designId> --board 0 --x 24 --y 16
node cli/lantu.js comments resolve --project <pid> --comment <commentId>
node cli/lantu.js comments reopen --project <pid> --comment <commentId>
node cli/lantu.js comments approve --project <pid> --comment <commentId>

# 账号级 Token：列表 / 创建（密钥只显示一次）/ 撤销
node cli/lantu.js tokens
node cli/lantu.js tokens create --name "CI Agent" --scopes read,write,manage,team --expires-days 30
node cli/lantu.js tokens revoke --id <tokenId>

# 项目 Token：列表 / 创建 / 撤销
node cli/lantu.js project-tokens --project <pid>
node cli/lantu.js project-tokens create --project <pid> --name "前端构建" --scopes read,download
node cli/lantu.js project-tokens revoke --project <pid> --id <tokenId>

# 项目 Webhook：读取 / 保存 / 测试 / 删除 / 投递记录
node cli/lantu.js webhook --project <pid>
node cli/lantu.js webhook set --project <pid> --url https://ci.example.com/lantu \
  --events design.saved,design.restored --format json --enabled on
node cli/lantu.js webhook test --project <pid>
node cli/lantu.js webhook delete --project <pid>
node cli/lantu.js webhook-deliveries --project <pid> --limit 20

# 团队文件夹：列表 / 新建 / 重命名或移动 / 删除
node cli/lantu.js folders --team <teamId>
node cli/lantu.js folders create --name "活动页" --team <teamId> [--parent <folderId>]
node cli/lantu.js folders update --id <folderId> --name "新名称"
node cli/lantu.js folders delete --id <folderId>

# 团队与通知查看
node cli/lantu.js teams
node cli/lantu.js team-members --team <teamId>
node cli/lantu.js team-invites --team <teamId>
node cli/lantu.js notifications
node cli/lantu.js notifications --read --ids ntf_xxx,ntf_yyy
node cli/lantu.js project-members --project <pid>
```

写入命令失败时以非 0 退出码结束并在 stderr 输出服务端返回的错误；`tokens create` 与 `project-tokens create` 输出的密钥只出现一次，请立即保存到 Secret 管理器。

## 5. v1 API

所有请求带：

```http
Authorization: Bearer ytk_xxx
```

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/v1/token` | 当前 Token 元数据；项目 Token 返回所属项目 |
| GET / POST | `/api/v1/tokens` | 账号级 Token：列表；创建（账号级 Token，需 manage 权限，权限不能超过当前 Token） |
| DELETE | `/api/v1/tokens/:tokenId` | 撤销账号级 Token（需 manage 权限） |
| GET / POST | `/api/v1/projects` | 项目 Token 返回所属项目，账号级 Token 返回可访问项目列表（可传 `limit`/`offset` 分页）；POST 新建项目（账号级 Token，需 manage 权限） |
| GET / PATCH / DELETE | `/api/v1/projects/:id` | 项目详情；修改名称、文件夹、类别、封面、评论验收、画布（需 manage 权限）；移进回收站（需 manage 权限，30 天内可恢复） |
| POST | `/api/v1/projects/:id/copy` | 复制项目为模板（需 write 权限） |
| GET / POST | `/api/v1/projects/:id/members` | 项目成员、角色与自己的权限 / 添加项目成员（需 manage 权限） |
| POST | `/api/v1/projects/:id/members/batch`、`…/members/remove` | 批量添加 / 批量移出项目成员（需 manage 权限） |
| PATCH / DELETE | `/api/v1/projects/:id/members/:userId` | 修改角色（需 manage 权限）/ 移出成员（他人需 manage，自己离开需 write 或 manage；创建者不可移除） |
| PUT / DELETE | `/api/v1/projects/:id/star` | 收藏 / 取消收藏 |
| GET / POST | `/api/v1/folders` | 团队的文件夹（各带项目数）/ 新建文件夹（账号级 Token，需 write 权限） |
| PATCH / DELETE | `/api/v1/folders/:folderId` | 重命名、移动 / 删除文件夹（账号级 Token，需 write 权限） |
| GET | `/api/v1/trash` | 回收站（账号级 Token） |
| POST | `/api/v1/trash/:id/restore` | 恢复项目（账号级 Token，需 manage 权限） |
| DELETE | `/api/v1/trash/:id` | 彻底删除（账号级 Token，需 manage 权限，不可恢复） |
| GET | `/api/v1/search?q=` | 搜索项目名和设计稿的名、画板、图层、文字、颜色；项目 Token 搜所属项目，账号级 Token 搜全部 |
| GET | `/api/v1/resources` | 团队资源：颜色、字体、圆角、阴影（账号级 Token） |
| GET | `/api/v1/resources/export` | 导出设计 token（`format=dtcg|css|tailwind|tailwind4|json`，可选 `prefix`，`download=1` 直接下载文件；账号级 Token） |
| GET | `/api/v1/projects/:id/design-tokens/export` | 项目级导出设计 token（支持项目 Token；应用项目别名，可选 `prefix`，`format=dtcg|css|tailwind|tailwind4|json`，`download=1` 直接下载） |
| POST | `/api/v1/projects/:id/design-tokens/drift` | Token 漂移检测：提交仓库里的 token 文件 `{ format, content, prefix? }`，对比当前项目真实 token 与别名，返回新增/删除/改值与最新导出 |
| GET | `/api/v1/projects/:id/design-tokens/aliases` | 项目 Token 别名列表与当前 Token 清单（含 `tokenKey`） |
| PUT | `/api/v1/projects/:id/design-tokens/aliases` | 设置或删除项目 Token 别名（需 write 权限）：`{ aliases: { tokenKey: "alias" \| null } }` |
| GET | `/api/v1/components` | 组件库：候选（含 ignored / confirmed）、团队分组、统计与项目（账号级 Token；`teamId` 过滤团队，`q` 按名称或 key 过滤，`limit`/`offset` 分页，默认 50、最大 200，带 `total` 与 `hasMore`） |
| GET | `/api/v1/components/preview/:key` | 组件候选真实像素预览 PNG；`as=base64` 返回 JSON |
| POST | `/api/v1/components/feedback` | 忽略 / 恢复组件候选（只影响本人；需 write 权限） |
| POST | `/api/v1/components/confirm` | 确认 / 取消确认候选进入团队组件库（需 write 权限；团队角色受限） |
| POST / DELETE | `/api/v1/components/groups`、`/api/v1/components/groups/:key` | 创建组件分组 / 拆分分组（需 write 权限） |
| POST | `/api/v1/components/groups/suggested` | 把同名同尺寸建议保存为团队分组（需 write 权限） |
| GET | `/api/v1/components/code-maps` | 组件代码映射列表（账号级 Token）；`q` 按组件名或结构哈希过滤，`limit`/`offset` 分页，默认 50、最大 200，带 `total` 与 `hasMore` |
| GET | `/api/v1/components/usage` | 组件覆盖率：已确认组件、使用来源与分组、已映射/未映射、按使用次数加权覆盖率与未关联 Code Map；可用 `projectId` / `designId` 过滤（账号级 Token） |
| GET | `/api/v1/components/code-maps/export` | 导出 Code Connect 文件与映射清单 ZIP |
| PUT / DELETE | `/api/v1/components/code-maps/:structureHash` | 创建或更新 / 删除组件代码映射（需 write 权限） |
| POST | `/api/v1/components/code-maps/import` | 解析 Code Connect 文件，不保存（需 write 权限） |
| GET | `/api/v1/notifications` | 账号的通知与未读数（账号级 Token） |
| POST | `/api/v1/notifications/read` | 把通知标为已读，可传 `ids`；不传全部（账号级 Token，需 write 权限） |
| GET / POST | `/api/v1/teams` | 账号所在的团队及角色 / 新建团队（账号级 Token，需 team 权限） |
| GET / PATCH | `/api/v1/teams/:teamId` | 团队详情 / 修改名称与加入审批，或传 `ownerId` 移交所有者（需 team 权限） |
| GET / POST | `/api/v1/teams/:teamId/members` | 团队成员 / 邀请或添加成员（写需 team 权限） |
| PATCH / DELETE | `/api/v1/teams/:teamId/members/:userId` | 修改成员角色 / 移除成员（需 team 权限；受当前角色等级约束） |
| PUT | `/api/v1/teams/:teamId/members/:userId/groups` | 设置成员所属用户组（需 team 权限） |
| GET / POST | `/api/v1/teams/:teamId/groups` | 用户组及成员数 / 新建用户组（写需 team 权限） |
| PATCH / DELETE | `/api/v1/teams/:teamId/groups/:groupId` | 重命名 / 删除用户组（需 team 权限） |
| GET | `/api/v1/teams/:teamId/invites` | 待接受的成员邀请（需 team 权限且为管理员） |
| DELETE | `/api/v1/teams/:teamId/invites/:inviteId` | 撤销邀请（需 team 权限） |
| GET / POST | `/api/v1/teams/:teamId/join-links` | 加入链接（读需 team 权限且为管理员）/ 创建加入链接（写需 team 权限） |
| DELETE | `/api/v1/teams/:teamId/join-links/:linkId` | 撤销加入链接（需 team 权限） |
| GET / POST | `/api/v1/join/:token` | 预览加入链接（公开）/ 接受加入链接（账号级 Token，需 team 权限） |
| POST | `/api/v1/teams/:teamId/join` | 直接加入团队或提交加入申请（账号级 Token，需 team 权限） |
| GET | `/api/v1/teams/:teamId/requests` | 加入申请，默认 `status=pending`（需 team 权限且为管理员） |
| POST | `/api/v1/teams/:teamId/requests/:requestId/approve`、`.../reject` | 通过 / 拒绝加入申请（需 team 权限） |
| GET | `/api/v1/teams/:teamId/access` | 项目访问矩阵（需 team 权限且为管理员） |
| GET | `/api/v1/teams/:teamId/audit` | 团队跨项目审计，可按 `actor`、`kind`、`project`、`from`、`to` 与分页过滤（需 team 权限且为管理员） |
| GET | `/api/v1/projects/:id/designs` | 设计稿列表 |
| POST | `/api/v1/projects/:id/designs` | 导入/覆盖设计稿（需 write 权限） |
| GET / DELETE | `/api/v1/projects/:id/designs/:designId` | 完整设计稿 JSON / 删除设计稿（需 write 权限，历史版本一并删除） |
| GET | `/api/v1/projects/:id/designs/:designId/context` | Agent 精简设计上下文（`maxTokens`、`resources`、`boardIndex`） |
| GET | `/api/v1/projects/:id/designs/:designId/changes` | 设计稿语义 diff（`from`、`to`、`limit`） |
| GET | `/api/v1/projects/:id/designs/:designId/render` | 画板渲染为 PNG；传 `layerIndex` 或 `x,y,w,h` 可裁剪图层/区域（`scale`、`padding` 可选）；`as=base64` 返回 JSON（含 `crop`、`layer`） |
| GET | `/api/v1/projects/:id/designs/:designId/qa` | 规则化设计 QA：对比度、触控尺寸、文字溢出、Token/样式一致性；`boardIndex`、`category`、`severity`、`minTouchSize` 过滤，`format=json\|markdown\|csv`、`download=1` 导出 |
| POST | `/api/v1/projects/:id/designs/:designId/verify` | 实现截图与设计稿画板对比验证，保存验证记录与差异高亮图（返回差异比例、区域、宽高比、图层级 `diffLayers` 与裁剪框） |
| GET | `/api/v1/projects/:id/designs/:designId/verifications` | 实现验证历史（新的在前，可按 `boardIndex` 过滤，`limit`/`offset` 分页） |
| GET | `/api/v1/projects/:id/verifications/:verificationId` | 单次验证记录、结果与图片路径 |
| GET | `/api/v1/projects/:id/verifications/:verificationId/images/:kind` | 验证图片：`baseline`、`screenshot` 或 `diff`；`as=base64` 返回 JSON（最大 8 MB）；传 `x,y,w,h`（可选 `scale`）返回裁剪区域 |
| GET | `/api/v1/projects/:id/audit` | 项目访问审计（需 manage 权限且为项目管理员），可按 `actor`、`kind`、`from`、`to` 与分页过滤 |
| GET | `/api/v1/projects/:id/designs/:designId/delivery` | 交付用标注 JSON，含 `checklist`（颜色/字体/切图/标注缺口） |
| GET | `/api/v1/projects/:id/designs/:designId/package` | 交付 ZIP（含 `checklist.json`），`files=1` / `assets=1` 可选 |
| POST | `/api/v1/projects/:id/designs/:designId/slices` | 创建切图任务（`mode=marked` 使用标记切图；`manual`/`auto`/`board` 也可） |
| GET | `/api/v1/slice-jobs/:jobId` | 查询切图任务与 manifest |
| GET | `/api/v1/slice-jobs/:jobId/download` | 切图 ZIP（需 download 权限）；`as=base64` 返回 JSON（最多 8 MB） |
| GET | `/api/v1/slice-jobs/:jobId/slices/:sliceId?scale=2` | 单张 PNG（需 download 权限）；`as=base64` 返回 JSON（最多 8 MB） |
| GET | `/api/v1/projects/:id/slice-cache` | 切图缓存用量 |
| GET / POST | `/api/v1/projects/:id/comments` | 评论列表 / 创建评论（POST 需要 write 权限） |
| GET / POST | `/api/v1/projects/:id/files` | 原始文件列表 / 上传文件（POST 需要 write 权限；文件字节流或 JSON 的 `contentBase64` / `url`） |
| GET / DELETE | `/api/v1/projects/:id/files/:fileId` | 文件记录 / 删除文件（DELETE 需要 manage 权限） |
| GET | `/api/v1/projects/:id/files/:fileId/content` | 下载原始文件（需 download 权限；`as=base64` 返回 JSON，最大 8 MB） |
| DELETE | `/api/v1/projects/:id/webhook/deliveries` | 清空 Webhook 投递记录（需 manage 权限） |
| POST | `/api/v1/projects/:id/webhook/deliveries/:deliveryId/resend` | 重发一条 Webhook 投递（需 manage 权限） |

上面是常用接口；完整的接口和参数见服务上的 `/api/v1/openapi.json`。

## 6. CI 示例

```bash
LANTU_BASE=https://design.example.com \
LANTU_TOKEN=$LANTU_TOKEN \
LANTU_PROJECT=$PROJECT_ID \
node cli/lantu.js pull --out design-export --files

# 后续构建直接读 design-export/designs/*.json
```

反向导入（Token 需要「允许写入」）：

```bash
node cli/lantu.js import --project $PROJECT_ID --dir ./design-export/designs
```

Token 失效、过期或被撤销时，API 返回 401，CLI 以非 0 退出码结束。

## 7. 切图

切图支持画板底板裁剪（蓝湖原图 / Figma 预览 / 位图导入）和 Headless 重绘两种方式：

```bash
node cli/lantu.js slices --project <pid> --design <designId> \
  --board 0 --scales 1,2 --out ./slices
```

- `--mode auto`（默认）：找 `kind=image` 或带图片填充的图层，最多 50 个；找不到就退回整板；
- `--mode board`：整张画板；
- `--mode manual`：配合可重复的 `--box name:x,y,w,h`，最多 200 个；
- `--render auto`（默认）：有底板就裁底板，没有底板就走 Headless；
- `--render plate`：只用底板裁剪；
- `--render full`：强制 Chrome/Edge 重绘，适合纯矢量画板；
- `--scales 1,2,3`：最多 4 个倍率，范围 1–4；
- `--timeout 180`：CLI 等待任务完成的秒数，超时后任务仍在后台继续；
- 底板模式超过源图真实倍率仍会输出，但 manifest 标记 `"upscaled": true`；
- 切图质量不会超过底板图本身；蓝湖底板是导入时保存的 q90 预览，像素尺寸正确但不是无损原图；
- 纯矢量、没有底板图片时用 `--render full`；服务端没有可用浏览器会返回 `501 renderer_unavailable`。
- 生产镜像默认不带 Chromium；需要 `--render full` 时用 `WITH_CHROMIUM=1` 重新构建（见 `deploy/README.md`）。

ZIP 结构：

```text
manifest.json
slices/
  封面@1x.png
  封面@2x.png
```

切图缓存默认 4GB，`SLICE_CACHE_BYTES` 可调；同一设计稿、同一 box、同一倍率二次请求直接命中缓存。
