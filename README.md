简体中文 | [English](README.en.md)

# 蓝兔 · 设计协作工作台

[![CI](https://github.com/rebornace/lantu/actions/workflows/ci.yml/badge.svg)](https://github.com/rebornace/lantu/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

蓝兔（Lantu）是一个可私有部署的设计稿交付平台：把 Figma、Sketch、PSD、SVG、图片或已有的蓝湖项目导入同一个工作台，在浏览器里完成标注、评论、切图、交付检查和代码导出；项目、原始文件和评论保存在你自己的 SQLite 或 PostgreSQL 数据库与本地磁盘或对象存储中。

蓝兔可以自己部署，也可以由他人部署为在线体验环境。如果使用公开体验环境，请勿上传敏感、机密或重要文件；体验数据可能被定期清理。需要长期使用时，请按[部署文档](deploy/README.md)部署到自己的服务器。

蓝兔是独立的开源项目，与蓝湖没有关联，也没有得到蓝湖的认可或背书；「蓝湖」「Figma」「Sketch」「Adobe XD」等名称和商标归各自的所有者。内置的**「蓝湖项目导入」是迁移工具**：只读取你有权访问的项目，需要你提供自己的蓝湖登录 Cookie。Cookie 只留在当前浏览器，不写入项目、日志或服务端。

## 主要功能

### 导入与查看

- **设计稿导入**：Sketch、PSD/PSB、Figma（链接、`.fig` 本地文件、Figma 插件）、SVG、PNG/JPG/WebP；支持一次导入多个文件、重新上传同名文件更新原设计稿并保留历史版本。
- **蓝湖项目迁移**：粘贴蓝湖项目链接和 Cookie，可整组迁入项目、文件夹与画板；支持差异检查，以及按团队目录批量导入。
- **工作台**：项目与多级文件夹、自定义分组、收藏、全团队搜索、画板缩略图与项目封面、多选与批量下载。
- **画布与标注**：统一查看器，支持缩放平移、图层选择、尺寸/间距/颜色/字体/描边/阴影/圆角标注、吸管取色、切图标记和交互原型编辑。
- **本地与云端模式**：只打开页面时数据保存在当前浏览器（localStorage + IndexedDB）；连接服务端后自动切换到云端模式，数据跨设备同步。

### 协作与评审

- **评论与审批**：回复、编辑自己的评论、解决/重新打开、@ 成员；项目可开启评论验收（待处理 / 已解决 / 已通过）。
- **实时协作**：通知中心、在线成员、同画板远端光标；评论、版本和评论审批状态通过服务端事件流实时刷新。
- **版本与回收站**：版本历史与恢复、版本对比（并排 / 叠加 / 差异清单）；项目软删除进入回收站，30 天后自动清理。
- **分享页**：外部访客无需登录即可查看只读画布与标注，支持访问密码、有效期、下载开关、历史版本和画布水印。
- **团队管理**：团队成员、用户组、席位、加入审批、项目成员与项目级角色、项目访问矩阵、项目访问审计、团队系统审计与 CSV 导出；支持 OIDC 单点登录（SSO）与 SCIM 2.0 自动同步成员/用户组。
- **账号安全**：头像菜单的「登录设备」可以查看当前和其他网页登录会话（浏览器/系统、时间、IP），退出单个其他设备或一键退出其他全部设备；修改密码会让其他会话失效。

### 交付与开发

- 首次登录后可一键创建带示例设计稿和评论的示例项目，也可以直接导入自己的设计稿；项目页空状态同样提供示例设计稿。
- **交付检查与看板**：按设计稿检查颜色、字体、切图和标注缺口；交付看板汇总多份设计稿状态；内置可预览的整理助手和交付 JSON/ZIP 导出。
- **代码工作台**：整页与图层代码生成，支持 HTML/CSS、Vue 3、React、Tailwind，以及 Objective-C、Swift、Android XML、Jetpack Compose、Flutter 等移动端目标；输出设计令牌，支持组件到代码组件的映射（Code Connect）。
- **资源与组件**：项目/团队资源库汇总真实颜色、字体、圆角和阴影；组件候选库从现有设计稿挖掘组件，支持确认、合并、忽略和导出。
- **Agent 上下文与实现验证**：按 token 预算返回精简设计上下文，对历史版本与当前设计做语义 diff；把画板渲染为 PNG，并把实现截图与画板做像素对比，返回差异比例、区域和宽高比检查。项目页内置「实现验证」面板，可上传或填写截图地址、查看基线/截图/差异高亮图与历史记录；GitHub Action 可自动在 PR 评论结果。全部由确定性规则完成，不调用模型。
- **设计系统 ↔ 代码**：把真实设计 token 导出为 DTCG、CSS 变量、Tailwind v3/v4 主题或 JSON，支持团队级与项目级导出、项目 Token 别名与统一前缀；团队资源库可直接导出各格式并编辑项目 Token 别名，Token 漂移检测对比仓库里的 token 文件并输出新增/删除/改值，GitHub Action 可自动更新并创建 PR；组件库页面展示映射覆盖率、按使用次数加权覆盖率与未映射数量，报告汇总已确认组件、使用来源、分组、代码映射，并可按项目或设计稿过滤。React、Vue 与 Storybook 接入示例见 [examples/](examples/README.md)。
- **自动化接口**：项目级和账号级 API Token、命令行工具、v1 OpenAPI、MCP（本地 stdio 与远程 `/mcp`，支持 OAuth 2.1 / Bearer 和按权限读写工具）、切图 API、Webhook（通用 JSON + HMAC、飞书/企微/钉钉）、Figma 插件、Adobe XD 插件（仍在验证）以及 GitHub Actions / Jenkins 集成示例。

### 部署与运维

- 可选服务端基于 Fastify + SQLite 或 PostgreSQL（Kysely），可选 Redis 共享多实例限流与实时事件；支持本地磁盘或 S3 兼容对象存储。
- 提供 Docker Compose + Caddy 自动 HTTPS 编排、备份/恢复（SQLite 在线快照与 PostgreSQL `pg_dump`）与异地备份、健康检查、Prometheus 指标和 JSON 请求日志；`npm run release:check` / `npm run smoke` 做发布前检查与冒烟验证，`npm run test:agent-eval` 跑 Agent 任务评测。

## 快速开始

需要 Node.js 20 或更新版本。

```bash
git clone https://github.com/rebornace/lantu.git
cd lantu
npm install
npm run build       # 构建页面与浏览器端设计稿解析器
npm run serve       # http://127.0.0.1:8787
```

启动后打开 <http://127.0.0.1:8787>。空服务器上的第一个账号会创建团队并成为所有者；之后默认关闭注册，新成员通过邀请加入。只使用前端本地模式时，也可以只运行 `npm run build`，将 `dist/` 作为静态站点提供，不需要启动服务端。

## Docker 部署

推荐使用仓库自带的 Docker Compose + Caddy 编排：Caddy 负责自动申请和续期 HTTPS 证书，应用只监听容器内网 `8787`。

```bash
cp .env.production.example .env.production
# 编辑 .env.production，至少设置 DOMAIN
docker compose --env-file .env.production -f docker-compose.prod.yml up -d --build
```

需要一台已安装 Docker 与 Compose 的 Linux 服务器、一个指向服务器公网 IP 的域名，并放行 80/443 端口。默认镜像不包含 Chromium；需要纯矢量画板的服务端重绘时，在 `.env.production` 设置 `WITH_CHROMIUM=1` 后重新构建。DNS、首次账号、日志、备份恢复、升级和常见问题见[部署说明](deploy/README.md)。

## 配置

环境变量示例见 [`.env.example`](.env.example) 和 [`.env.production.example`](.env.production.example)，完整的服务端配置、接口与安全边界见 [SERVER.md](SERVER.md)。生产环境请保持 HTTPS；备份文件默认未加密，里面包含账号、密码哈希、评论和原始设计文件，请放在访问受控的位置。

## 文档

文档提供简体中文和英文版本，每份文档顶部都可以切换语言。

| 文档 | 内容 |
| --- | --- |
| [ARCHITECTURE.md](ARCHITECTURE.md) | 系统架构、技术栈、项目目录结构、数据流与权限模型 |
| [deploy/README.md](deploy/README.md) | Docker + Caddy 部署、HTTPS、备份恢复、监控、升级与故障排查 |
| [deploy/idp/README.md](deploy/idp/README.md) | 真实 IdP 的 OIDC/SCIM 联调配置与验收清单 |
| [deploy/monitoring/README.md](deploy/monitoring/README.md) | Prometheus 与 Alertmanager 监控告警栈 |
| [SERVER.md](SERVER.md) | 服务端配置、数据库、存储、接口、安全边界与运维 |
| [CLI.md](CLI.md) | 命令行工具与 v1 API 使用说明 |
| [MCP.md](MCP.md) | 本地 stdio、远程 `/mcp`、OAuth 与 MCP 工具说明 |
| [AGENT.md](AGENT.md) | Agent 工作流、任务模板、验收标准与评测 |
| [RELEASE.md](RELEASE.md) | 发布前检查、备案切换步骤与回滚清单 |
| [SSO.md](SSO.md) | OIDC 单点登录、SCIM 2.0 与环境变量配置 |
| [WEBHOOK.md](WEBHOOK.md) | Webhook 事件、签名、重试与安全策略 |
| [figma-plugin/README.md](figma-plugin/README.md) | Figma 插件安装与使用 |
| [xd-plugin/README.md](xd-plugin/README.md) | Adobe XD 插件安装与使用 |
| [ci/README.md](ci/README.md) | GitHub Actions / Jenkins 集成示例 |
| [examples/README.md](examples/README.md) | React、Vue、Storybook 与 Token 文件接入示例 |
| [CONTRIBUTING.md](CONTRIBUTING.md) | 贡献指南、开发环境与测试 |
| [SECURITY.md](SECURITY.md) | 漏洞报告方式与安全范围 |
| [CHANGELOG.md](CHANGELOG.md) | 更新日志 |

## 已知限制

- PSD 以合成图显示，文字和智能对象是位图，不能在网页里重新排版；SVG 画板保留原始矢量外观，图层作为可测量的覆盖层。
- Figma `.fig` 与链接导入会展开组件实例、蒙版和常用样式，但自动布局、画板自身溢出裁切、部分混合模式和异形蒙版仍按绝对位置近似；嵌入图片会缩到最长边 1280px，放大后的清晰度受源图限制。Figma 链接导入需要由文件所有者或可访问者提供一次只读访问令牌，令牌只保存在当前浏览器。
- 蓝湖项目导入一次最多读取 500 张设计图；Figma 链接导入有画板、图层和内嵌图片上限，超出时可用单张画板的 `node-id` 链接补导。
- Adobe XD 插件尚未在真实 Adobe XD + UDT 环境中完成验证。
- 不提供设计稿在线编辑、CRDT 实时协同、多租户 SaaS 计费，也尚未接入短信验证码或微信/钉钉等社交登录（支持 OIDC SSO 与 SCIM，见 [SSO.md](SSO.md)）；跨成员更新依赖服务端保存、版本记录和 SSE 通知。
- 浏览器本地模式的数据按站点 origin 隔离，换域名或端口后需要在面板中导出并恢复本地备份；需要跨设备使用时请启用服务端。
- 容器镜像默认不带 Chromium，纯矢量画板的 `renderMode=full` 切图和组件库真实位图预览需要自行构建带 Chromium 的镜像。

## 参与

报告问题、提功能、改代码请看 [CONTRIBUTING.md](CONTRIBUTING.md)；安全问题请不要公开提交，见 [SECURITY.md](SECURITY.md)；值得注意的改动记在[更新日志](CHANGELOG.md)里。

## 许可证

代码以 [MIT 许可证](LICENSE) 发布；依赖和随仓库分发的第三方文件的许可见 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)（由 `npm run notices` 生成，依赖变化后重新运行）。
