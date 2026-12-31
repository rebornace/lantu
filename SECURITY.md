简体中文 | [English](SECURITY.en.md)

# 安全策略

## 报告漏洞

**请不要在公开 issue 里报告安全问题。** 请通过 GitHub 私下报告：仓库页面 **Security** → **Report a vulnerability**（<https://github.com/rebornace/lantu/security/advisories/new>）。

写清楚影响范围（哪一页、哪个接口、哪种部署方式）、复现步骤和严重程度即可；细节的复现脚本可以私下再给。收到后会尽快回复。修复通过 pull request 合入 `main` 并记在[更新日志](CHANGELOG.md)；公开前请留出合理时间。

## 范围

- 只维护 `main` 分支的最新代码。
- 蓝兔是自部署项目，部署者对自己的实例负责。请按[部署文档](deploy/README.md)部署（HTTPS、`COOKIE_SECURE=1`、默认关闭注册、接口限流），及时更新，并把未加密的备份放在访问受控的位置。
- 以下不在范围内：需要先拿到团队所有者或管理员账号、或者服务器文件系统才能做到的事；自行关闭安全默认值的实例；蓝湖、Figma 等第三方服务自身的问题。蓝湖项目导入需要使用者自己的 Cookie，Cookie 只留在浏览器里。
