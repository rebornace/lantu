简体中文 | [English](CONTRIBUTING.en.md)

# 贡献指南

蓝兔欢迎各种形式的贡献：报告问题、改进文档、修 bug、提想法或直接实现功能。不必先写得很完美，先把问题说清楚就好。

## 报告问题和提功能

- 先搜一下已有 issue，避免重复。
- 新开 issue 用模板，写清楚做了什么、预期看到什么、实际看到了什么；能附复现步骤或可以公开的示例文件最好。
- 不要贴不能公开的设计文件、登录 Cookie、访问令牌或个人信息。
- 安全问题不要开公开 issue，见 [SECURITY.md](SECURITY.md)。

想改代码前，可以先开 issue 说说要解决什么问题、现在哪里不够用，避免做完才发现方向不对。

## 本地开发

需要 Node.js 20 或更新版本；页面测试需要 Chrome 或 Edge。

```bash
git clone https://github.com/rebornace/lantu.git
cd lantu
npm ci
npm run build          # 页面与浏览器端设计稿解析器
npm run server:build   # 服务端 TypeScript
```

目录结构和各模块说明见 [ARCHITECTURE.md](ARCHITECTURE.md)。浏览器装在非常见位置时，用 `CHROME_PATH` 指向可执行文件。

## 约定

- 代码注释和提交说明用英文；提交说明第一行是祈使句，正文说明为什么。
- 界面文字以中文为主；文档同时维护简体中文和英文，改文档时两边一起改。
- 页面保持原生 JavaScript（`var`、函数表达式、不用框架），服务端用 TypeScript。
- 行为改动要有测试：在 `package.json` 登记 `test:<名字>`，`npm test` 会自动带上。
- 不要把个人路径、联系方式或不能公开的设计文件写进仓库；`npm run test:repo-hygiene` 会检查。
- 依赖变化后运行 `npm run notices`，更新 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)。

## 测试

```bash
npm test                          # 全部测试，按顺序运行
ONLY=cloud,live npm test          # 只跑其中几个（名字不带 test: 前缀）
TEST_LIMIT_MS=600000 npm test     # 调整单个测试时限（默认 5 分钟）
npm run test:repo-hygiene         # 检查仓库是否可以公开
```

完整输出和汇总写在 `test/out/all/`。`test:postgres` 与 `test:redis` 优先使用 `TEST_POSTGRES_URL` / `TEST_REDIS_URL`，未设置时会尝试启动本机的 PostgreSQL / Redis，找不到则跳过。CI 会在推送到 `main` 和 PR 时运行构建与完整测试；提交前跑一下相关测试即可，改了页面或服务端最好跑完整 `npm test`。

## 提交

`main` 通过 pull request 合入，CI 通过后合并。

## 许可

贡献的代码以 [MIT 许可证](LICENSE) 发布。
