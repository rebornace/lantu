简体中文 | [English](README.en.md)

# 监控与告警（Prometheus + Alertmanager）

这是可选的监控栈，和 Lantu 应用分开运行，通过内部网络抓取 `lantu:8787/metrics`。不会暴露 Lantu 的端口，Prometheus/Alertmanager 端口只绑定 `127.0.0.1`。

## 1. 设置指标 Token

在 `/srv/lantu/.env.production` 添加一个足够长的随机值（不要提交到仓库）：

```bash
METRICS_TOKEN=$(openssl rand -hex 24)
# 写入 .env.production 后重建应用，让容器拿到新变量
docker compose --env-file .env.production -f docker-compose.prod.yml up -d lantu
```

把同一个值写入监控目录的 token 文件（Docker 挂载为 `/etc/prometheus/lantu-token`）：

```bash
cd /srv/lantu/deploy/monitoring
printf '%s' '这里填 METRICS_TOKEN 的值' > lantu-token
chmod 600 lantu-token
# prom/prometheus 容器以 nobody (uid 65534) 运行，需要让它能读这个文件
sudo chown 65534:65534 lantu-token
```

`deploy/monitoring/lantu-token` 已在 `.gitignore` 中忽略。也可以不落盘到仓库目录，自行把文件挂载到 `/etc/prometheus/lantu-token`。

## 2. 启动监控栈

```bash
cd /srv/lantu/deploy/monitoring
docker compose up -d
docker compose ps
```

- Prometheus：`http://127.0.0.1:9090`（本机或通过 SSH 隧道访问，不要把端口开到公网）
- Alertmanager：`http://127.0.0.1:9093`
- 在 Prometheus → Status → Targets 中确认 `lantu` 为 UP。

监控 compose 会加入外部网络 `lantu_default`（与应用 prod compose 的默认网络同名）；如果改名了 Lantu 项目的 compose 项目名，需要同步修改 `deploy/monitoring/docker-compose.yml` 的 `networks.lantu.name`。

## 3. 告警规则

`alerts.yml` 默认包含：

| 告警 | 表达式 | 说明 |
| --- | --- | --- |
| `LantuDown` | `up{job="lantu"} == 0` | 实例不可达，2 分钟 |
| `LantuHttp5xx` | `increase(lantu_http_5xx_total[5m]) > 0` | 最近 5 分钟出现 5xx |
| `LantuBackupFailed` | `lantu_backup_ok == 0` | 最近一次备份失败，15 分钟 |
| `LantuBackupStale` | `lantu_backup_age_seconds > 129600` | 超过 36 小时没有成功备份 |
| `LantuRendererUnavailable` | `lantu_renderer_available == 0` | 没有 Headless 渲染器提示 |

Lantu `/metrics` 还输出 `lantu_http_requests_total{method,status}`、用户/项目/文件/评论计数、数据库/存储大小、进程内存和备份时间戳，可按需添加规则。

Alertmanager 默认只打印/显示告警。要真正通知到飞书、企微、钉钉或邮件，在 `alertmanager.yml` 的 `receivers.default` 下添加 `webhook_configs` 或 `email_configs`，然后：

```bash
docker compose restart alertmanager
# Prometheus 配置修改后可热加载
curl -X POST http://127.0.0.1:9090/-/reload
```

## 4. 验证方式

在服务器上可以直接模拟一次 404 并确认 4xx 计数增加：

```bash
docker compose --env-file /srv/lantu/.env.production -f /srv/lantu/docker-compose.prod.yml exec -T lantu \
  node -e "Promise.all([fetch('http://127.0.0.1:8787/metrics').then(r=>r.text())]).then(t=>console.log(t.includes('lantu_http_requests_total')))"
```

或在 Prometheus 查询 `lantu_http_5xx_total`、`lantu_backup_age_seconds`、`up{job="lantu"}`。备份恢复演练用 `deploy/backup-drill.sh --yes`（不会修改线上数据）。

## 5. 安全

- 不要把 9090/9093 直接暴露到公网；远程查看用 SSH 端口转发或加认证的反向代理。
- `lantu-token` 与 `METRICS_TOKEN` 保持 `600` 权限，不写进仓库、截图或日志。
- 如果不再使用监控栈，`docker compose down` 即可；数据卷保留在 `lantu-monitoring_prometheus-data` 等卷里。
