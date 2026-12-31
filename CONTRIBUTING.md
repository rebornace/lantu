简体中文 | [English](CONTRIBUTING.en.md)

# 贡献指南

蓝兔欢迎各种形式的贡献：报告问题、改进文档、修正错误、提出和实现新功能。动手之前请读一读本页；参与这个社区要遵守[行为准则](CODE_OF_CONDUCT.md)。

## 报告问题

先搜一搜已有的 issue，避免重复。新开 issue 请用模板，写清楚做了什么、预期看到什么、实际看到了什么。

- 能附上复现步骤最好；和某份设计文件有关的，请附一份**可以公开**的文件或项目链接。
- 不要附上不能公开的设计文件、登录 Cookie、访问令牌和个人信息。
- 安全问题不要开公开的 issue，见 [SECURITY.md](SECURITY.md)。

## 提功能

先开一个 issue 说明要解决的是什么问题、现在的做法哪里不够用，再写代码。这样能在动手之前对齐方向，省去返工。

## 改代码

### 准备

需要 Node.js 20 或更新的版本。页面测试要用到 Chrome 或 Edge。

```bash
git clone https://github.com/rebornace/lantu.git
cd lantu
npm ci
npm run build          # 页面：public/ 复制到 dist/，设计文件解析器打成浏览器脚本
npm run server:build   # 服务端：TypeScript 编译到 server/build/
```

浏览器装在非常见的位置时，设置 `CHROME_PATH` 指向可执行文件。

### 认识代码

| 位置 | 内容 |
| --- | --- |
| `public/` | 页面。不依赖框架的原生 JavaScript：`app.js` 是工作台，`project.js` 是项目页和标注，`cloud.js` 负责和服务端通信。 |
| `src/` | 设计文件解析器（Sketch、PSD、Figma），由 `build.js` 打成 `dist/vendor/` 下的浏览器脚本。 |
| `server/` | 可选的服务端：Fastify + Kysely + SQLite，TypeScript。源码在 `server/src/`，表结构和迁移按顺序写在 `server/src/db.ts` 里。 |
| `cli/`、`figma-plugin/`、`xd-plugin/` | 命令行工具，以及 Figma 和 Adobe XD 的两个插件。 |
| `test/` | 测试脚本，每个都是能单独运行的 Node 程序。 |
| `ARCHITECTURE.md` | 架构、技术栈、项目目录结构、数据流和权限模型。 |
| `SERVER.md`、`CLI.md`、`deploy/README.md` | 服务端的接口、安全边界和备份，命令行工具，以及用 Docker 部署的步骤。 |

### 约定

- **语言**：代码注释和提交说明用英文，提交说明的第一行是一句祈使句，说清楚这个提交让什么发生了，正文说明为什么。界面文字以中文为主；项目文档同时维护简体中文和英文两个版本（对应的 `.en.md` 文件），修改文档时请同步更新两种语言。
- **页面代码**保持现有的写法：`var`、函数表达式、不引入前端框架；服务端是 TypeScript。
- **行为改动要有测试**。测试输出 `ok   - …` 和 `FAIL - …` 两类行，失败时退出码不是 0。把脚本登记成 `package.json` 里的 `test:<名字>`，`npm test` 就会带上它。
- **不要把属于个人的东西写进仓库**：个人机器上的路径、联系方式、没有授权公开的设计文件。`npm run test:repo-hygiene` 会检查这些，CI 上也跑。
- **依赖有变化**时运行 `npm run notices`，重新生成 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)。

### 测试

```bash
npm test                          # 依次运行 package.json 里的全部 test:* 脚本
ONLY=cloud,live npm test          # 只跑其中几个（名字不带 test: 前缀）
TEST_LIMIT_MS=600000 npm test     # 调整单个测试的时限（默认 5 分钟）
npm run test:repo-hygiene         # 检查仓库是否可以公开
```

测试按顺序逐个运行，完整输出和汇总写在 `test/out/all/`。使用无头浏览器的测试会通过 `test/browser.js` 查找 Chrome 或 Edge；浏览器装在非常见位置时，设置 `CHROME_PATH` 指向可执行文件。CI 会在每次推送到 `main` 和每个 pull request 上执行构建与完整测试。

服务端和权限相关的测试大多会在临时目录里启动真实服务端并用一次性数据库验证；切图和页面测试还会启动无头浏览器。`npm run test:hardening` 单独覆盖安全边界、限流、上传和响应头；单独的 `test:<名字>` 脚本可以直接运行。仓库是否适合公开由 `npm run test:repo-hygiene` 检查：不得包含个人机器路径、私钥或服务令牌，也不能包含维护者配置在 `HYGIENE_DENY` / `git config hygiene.deny` 中的私有字符串。

### 提交

`main` 上的改动都通过 pull request 合入，CI（在 Linux 上跑 `npm test`）必须通过。提交前在本地跑一遍和改动相关的测试；改了页面或服务端的，最好把整个 `npm test` 跑一遍。

## 许可

贡献进来的代码以 [MIT 许可证](LICENSE) 发布，和仓库里其余的代码一样。
