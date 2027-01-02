[简体中文](README.md) | English

# Monitoring and alerts (Prometheus + Alertmanager)

An optional monitoring stack that runs separately from Lantu and scrapes `lantu:8787/metrics` over the internal Docker network. Lantu's port is not published; Prometheus and Alertmanager ports bind to `127.0.0.1` only.

## 1. Set a metrics token

Add a long random value to `/srv/lantu/.env.production` (never commit it):

```bash
METRICS_TOKEN=$(openssl rand -hex 24)
# After writing it to .env.production, recreate the app so the container sees it
docker compose --env-file .env.production -f docker-compose.prod.yml up -d lantu
```

Write the same value to the monitoring token file (mounted as `/etc/prometheus/lantu-token`):

```bash
cd /srv/lantu/deploy/monitoring
printf '%s' 'the METRICS_TOKEN value' > lantu-token
chmod 600 lantu-token
# prom/prometheus runs as nobody (uid 65534); let it read the file
sudo chown 65534:65534 lantu-token
```

`deploy/monitoring/lantu-token` is ignored by git. You can also mount a file from elsewhere to `/etc/prometheus/lantu-token`.

## 2. Start the stack

```bash
cd /srv/lantu/deploy/monitoring
docker compose up -d
docker compose ps
```

- Prometheus: `http://127.0.0.1:9090` (use the host or an SSH tunnel; do not expose it publicly)
- Alertmanager: `http://127.0.0.1:9093`
- In Prometheus → Status → Targets, confirm `lantu` is UP.

The monitoring compose joins the external network `lantu_default` (the default network of the production compose project). If you renamed the Lantu compose project, update `networks.lantu.name` in `deploy/monitoring/docker-compose.yml`.

## 3. Alert rules

`alerts.yml` includes:

| Alert | Expression | Meaning |
| --- | --- | --- |
| `LantuDown` | `up{job="lantu"} == 0` | Instance unreachable for 2 minutes |
| `LantuHttp5xx` | `increase(lantu_http_5xx_total[5m]) > 0` | Any 5xx response in the last 5 minutes |
| `LantuBackupFailed` | `lantu_backup_ok == 0` | Latest backup failed for 15 minutes |
| `LantuBackupStale` | `lantu_backup_age_seconds > 129600` | No successful backup for over 36 hours |
| `LantuRendererUnavailable` | `lantu_renderer_available == 0` | No headless renderer hint |

Lantu `/metrics` also exposes `lantu_http_requests_total{method,status}`, user/project/file/comment counts, database/storage size, process memory and backup timestamps; add rules as needed.

Alertmanager only displays alerts by default. To deliver notifications to Feishu, WeCom, DingTalk, email, etc., add `webhook_configs` or `email_configs` under `receivers.default` in `alertmanager.yml`, then:

```bash
docker compose restart alertmanager
# Reload Prometheus after config changes
curl -X POST http://127.0.0.1:9090/-/reload
```

## 4. Verify

From the server you can check the metrics endpoint and HTTP counters:

```bash
docker compose --env-file /srv/lantu/.env.production -f /srv/lantu/docker-compose.prod.yml exec -T lantu \
  node -e "Promise.all([fetch('http://127.0.0.1:8787/metrics').then(r=>r.text())]).then(t=>console.log(t.includes('lantu_http_requests_total')))"
```

Or query `lantu_http_5xx_total`, `lantu_backup_age_seconds`, `up{job="lantu"}` in Prometheus. For the backup/restore drill run `deploy/backup-drill.sh --yes` (it does not touch live data).

## 5. Security

- Never expose 9090/9093 publicly; use SSH port forwarding or an authenticated reverse proxy.
- Keep `lantu-token` and `METRICS_TOKEN` at mode 600; never write them in git, screenshots or logs.
- To remove the monitoring stack, run `docker compose down`; named volumes stay until removed.
