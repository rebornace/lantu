# 技术栈

蓝兔优先选择依赖少、单机即可部署、便于备份和迁移的技术组合。下面的内容描述当前仓库的实际实现，而不是一份尚未落地的备选方案。

## 总览

| 层 | 技术与说明 |
| --- | --- |
| 页面 | `public/` 下的原生 JavaScript 与手写 CSS，不依赖前端框架；`app.js` 负责工作台，`project.js` 负责项目页、标注与代码工作台，`cloud.js` 负责服务端通信 |
| 设计稿解析 | 浏览器内解析，源码在 `src/`；Sketch 读取 ZIP/JSON，PSD/PSB 使用 `ag-psd`，Figma 使用 `openfig-core` 与 kiwi 解释器，SVG/图片按几何与像素生成图层；`build.js` 用 esbuild 打包到 `dist/vendor/` |
| 服务端 | `server/src/`：Fastify 5 + TypeScript；`server/index.js` 只是启动器，源码比构建新时自动编译 |
| 数据库 | SQLite（`better-sqlite3`）+ Kysely；迁移集中在 `server/src/db.ts`，`schema_migrations` 记录版本；查询集中在 `server/src/repositories/` |
| 文件存储 | 本地磁盘或任意 S3 兼容对象存储（AWS SDK v3：AWS S3、阿里云 OSS、MinIO、R2 等）；原始文件按内容寻址（SHA-256） |
| 实时更新 | 服务端事件流 `GET /api/events`（SSE），用于评论、版本、通知和页面刷新；不引入 WebSocket/CRDT 服务 |
| 鉴权 | 邮箱/手机号 + 密码；scrypt 每用户盐；会话 Cookie 与 API Token 在数据库中只存 SHA-256 哈希 |
| 命令行 | `cli/lantu.js`，只依赖 Node.js 内置模块 |
| 插件 | `figma-plugin/` 与 `xd-plugin/` 均为声明式插件，使用项目写入 Token 调用 `/api/plugin/*` |
| 部署 | Docker 两段构建 + Docker Compose + Caddy 自动 HTTPS；备份脚本支持 SQLite 在线快照、本地文件与 S3 异地备份 |
| 测试 | Node 测试脚本 + 无头 Chrome/Edge（经 `test/browser.js` 探测），GitHub Actions 在 Linux 上运行完整套件 |

## 页面与构建

- `npm run build` 将 `public/` 复制到 `dist/`，并用 esbuild 把 `src/` 的解析器打成浏览器脚本放到 `dist/vendor/`。
- 页面可以只作为静态站点运行（浏览器本地模式），也可以由 `npm run serve` 在同一端口提供静态文件和 `/api/*`（云端模式）。页面启动时通过 `/api/health` 判断是否有可用服务端。
- 页面代码保持现有写法：`var`、函数表达式、不引入前端框架；服务端使用 TypeScript。

## 服务端结构

```text
server/
  index.js           启动器
  launch.js          编译判定与加载
  src/config.ts      环境变量
  src/db.ts          Kysely 实例与迁移
  src/repositories/  SQL 查询
  src/services/      业务规则（鉴权、代码生成、切图、组件候选等）
  src/routes/        Fastify 路由
  src/storage.ts     本地盘 / S3 驱动
  src/app.ts         Fastify 装配（CORS、Cookie、上传、静态兜底）
```

- 解析在设计稿导入时于浏览器完成，服务端保存解析后的设计稿 JSON（gzip 后存入 SQLite）和原始文件，不重新执行 Sketch/PSD/Figma 解析。
- 单进程 + SQLite 足以支撑一个团队的自部署实例；数据库文件与本地文件位于 `DATA_DIR`，可整体备份。
- 更换 PostgreSQL 时主要改动 `server/src/db.ts` 的客户端和迁移中的少量方言；只要 SQL 继续收敛在 `repositories/`，路由、服务和前端无需跟着改。

## 安全与运维组件

- 请求限流、分享密码锁定、代理信任、CSP 与出站请求白名单都在服务端实现，细节见 [SERVER.md](SERVER.md) 与 [SECURITY.md](SECURITY.md)。
- 结构化 JSON 请求日志写到 stdout；`/api/health` 与 `/metrics` 提供健康状态和 Prometheus 指标。
- `npm run backup` / `npm run restore` 处理数据库与本地文件；配置 `BACKUP_S3_*` 后自动上传异地副本。

## 扩展方向

- 多实例部署时可以为限流、会话和事件流引入共享存储（如 Redis），并将 SQLite 迁移到 PostgreSQL。
- 大文件解析、缩略图和切图如果超出单机承载能力，可以拆分为独立 Worker 和异步任务队列；当前版本保持单进程部署的简单性。
- 任何扩展都应保持「凭据只留在浏览器、SQL 只在 repositories、设计稿默认私有」这几条边界。
