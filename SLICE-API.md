# 切图 API 设计

目标：让 CLI / CI 不打开浏览器也能拿到切图，同时保持一条规则：

> 切图只能是「源图真实像素」或矢量重绘，不把低分辨率位图伪装成更高清。

## 0. 已实现（2026-11-23）

已落地底板裁剪 + Headless 重绘，代码在 `server/src/services/slices.ts` 和 `server/src/services/renderer.ts`：

- `POST /api/v1/projects/:id/designs/:designId/slices`
  - `mode`: `board` / `auto` / `manual`
  - `renderMode`: `auto` / `plate` / `full`
  - `boxes`: `[{ id, name, x, y, w, h }]`
  - `scales`: 最多 4 个，范围 1–4
- `GET /api/v1/slice-jobs/:jobId`
- `GET /api/v1/slice-jobs/:jobId/download`（ZIP，需 download 权限）
- `GET /api/v1/slice-jobs/:jobId/slices/:sliceId?scale=2`（单张 PNG）
- `GET /api/v1/projects/:id/slice-cache`
- CLI：`node cli/lantu.js slices ...`

实现约束：

- 底板来源：`board.visual.src` → `board.previewSrc` → `board.imageSrc` → `design.imageSrc`；
- 底板模式只接受内嵌 data URL；远程/临时 blob 返回 `422 remote_source`；
- 切图质量不会超过底板本身：蓝湖底板是导入时保存的 q90 预览，像素尺寸正确但不是无损原图；
- Figma 底板是导入时保存的预览倍率；服务端不保存 Figma Token，不会在切图时重新请求 4x；
- `auto` 默认优先底板；没有底板时自动走 Headless；
- 纯矢量画板用 `renderMode=full` 走 Headless 重绘；没有可用浏览器返回 `501 renderer_unavailable`；
- Headless 复用 `/render.html` + `design-import.js` 的 `boardHtml`，在 Chrome/Edge 里按 box 设置 viewport 和 `deviceScaleFactor` 截图；
- 生产镜像默认 `WITH_CHROMIUM=0`（不装 Chromium，底板切图可用）；需要 full 时用 `WITH_CHROMIUM=1` 重新构建（Chromium + WQY MicroHei 中文字体）；
- Headless 只重绘设计稿里已有的图层，不会重新下载蓝湖原图（Cookie 不落库）；
- 蓝湖画板如果开过「矢量文字」（`artboard.textSharp`），full 模式会重绘文字；否则仍显示底板图；
- `auto` 最多 50 个，`manual` 最多 200 个，单次最多 400 张；
- 单边 ≤ 8192px，单张 ≤ 40MP；
- 缓存 key 含渲染器版本、项目、设计稿、`updated_at`、画板、`renderMode`、box、倍率；
- 缓存目录 `DATA_DIR/slice-cache`，默认上限 4GB（`SLICE_CACHE_BYTES`）；
- 任务状态保存在内存，服务重启后任务消失，但缓存文件仍在。

验证脚本：`node test/slice-test.js`。


## 1. 现状

浏览器端 `sliceTargets()` 从画板 DOM 里找 `data-spec-kind="image"` 图层和 `<img>`，最多 12 个，然后用整板截图裁切，按 1x/2x/3x 输出。

优点：

- 和页面显示完全一致；
- 文字/形状/阴影/混合模式都已由浏览器渲染。

缺点：

- 只能在有人打开页面时导出；
- CI 不能直接调用；
- 大项目导出时占用浏览器内存。

## 2. 推荐方案：服务端 Headless Chromium

不要用纯 Node 重写一遍渲染器，维护成本会失控。推荐在服务端增加一个受控的 Chromium 渲染 worker：

```text
API -> slice job queue -> headless Chromium
    -> 加载同一套 board HTML / design JSON
    -> 截整板 PNG
    -> 按 box 裁切
    -> 写缓存 + manifest
```

### 为什么

- 复用现有 `design-import` 渲染逻辑、字体、阴影、蒙版；
- 蓝湖原图、Figma 2x/4x/SVG 都能走同一条路径；
- 与浏览器导出的结果一致；
- 以后可以扩展成缩略图、分享页预览、PDF。

### 备选方案

1. **只裁底板图片**：服务端直接裁 `previewSrc`。实现最快，但文字/矢量切片会丢失清晰度，只适合纯图片切图。
2. **客户端预渲染上传**：浏览器算好切图再上传缓存。实现简单，但 CI 必须先有人打开项目。
3. **Headless 渲染**：成本最高，但唯一能满足“CI 不打开浏览器”的方案。

建议：

- MVP 先做「底板裁剪」；
- 同一套 API 保留 `renderMode: "auto" | "plate" | "full"`；
- `full` 在部署了 Chromium worker 时启用，没有 worker 返回 501。

## 3. 切图对象

支持两种来源：

- `auto`：按当前规则自动识别图片图层；
- `manual`：调用方传 box，适合 CI 指定某个区域。

```json
{
  "boardIndex": 0,
  "mode": "auto",
  "boxes": [
    { "id": "cover", "name": "封面", "x": 20, "y": 100, "w": 374, "h": 220 }
  ],
  "scales": [1, 2, 3],
  "format": "png",
  "renderMode": "full"
}
```

规则：

- box 必须在画板范围内；
- 自动模式最多 50 个切图；
- 手动模式最多 200 个；
- 单边最大 8192px，总像素上限 40MP；
- 超过源图真实倍率的 scale 仍然输出，但 manifest 标记 `upscaled: true`。

## 4. 源图倍率

每个设计稿返回：

```json
{
  "sourceRatio": 2,
  "sourceKind": "lanhu-original",
  "scales": [1, 2, 3],
  "upscaledScales": [3]
}
```

- 蓝湖：原始 PNG 像素 / 设计尺寸；
- Figma：当前缓存到的 2x/4x，或 SVG 时标记 `vector: true`；
- Sketch/PSD 合成图：按实际图片像素；
- 矢量文字/形状不受源图倍率限制。

## 5. API

### 创建切图任务

```http
POST /api/v1/projects/:id/designs/:designId/slices
Authorization: Bearer ytk_xxx
Content-Type: application/json
```

响应：

```json
{
  "jobId": "slice_xxx",
  "status": "pending",
  "cached": false,
  "sourceRatio": 2
}
```

- 全部命中缓存时直接 `200` 返回 manifest；
- 否则返回 `202`，后台渲染。

### 查询任务

```http
GET /api/v1/slice-jobs/:jobId
```

```json
{
  "jobId": "slice_xxx",
  "status": "done",
  "progress": 1,
  "manifest": {
    "designId": "design-xxx",
    "boardIndex": 0,
    "generatedAt": "2026-11-23T...",
    "sourceRatio": 2,
    "slices": [
      {
        "id": "cover",
        "name": "封面",
        "x": 20, "y": 100, "w": 374, "h": 220,
        "scale": 2,
        "width": 748,
        "height": 440,
        "sourceRatio": 2,
        "upscaled": false,
        "sha256": "...",
        "path": "slices/封面@2x.png"
      }
    ]
  }
}
```

### 下载

```http
GET /api/v1/slice-jobs/:jobId/download?format=zip
GET /api/v1/slice-jobs/:jobId/slices/:sliceId?scale=2
```

- ZIP 结构：

```text
manifest.json
slices/封面@2x.png
slices/封面@3x.png
```

- 单张下载需要 download 权限；
- ZIP 同样需要 download 权限。

### 缓存管理

```http
GET    /api/v1/projects/:id/slice-cache
DELETE /api/v1/projects/:id/slice-cache
```

返回文件数、字节数、上限、命中率。

## 6. 缓存 key

```text
sha256(
  projectId |
  designId |
  designUpdatedAt |
  boardIndex |
  box.x,box.y,box.w,box.h |
  scale |
  format |
  renderMode |
  rendererVersion
)
```

- 设计稿更新或渲染器版本变化自动失效；
- 磁盘缓存目录：`DATA_DIR/slice-cache/`；
- 上限：`SLICE_CACHE_BYTES`，默认 4GB；
- 超限删最旧文件；
- 数据库只记任务和 manifest，不存图片二进制。

## 7. 权限与安全

- Token 必须属于项目；
- `read` 只能看 manifest；
- `download` 才能拿 PNG/ZIP；
- box 坐标、数量、像素上限严格校验；
- 渲染只加载项目内 design JSON 和白名单图片，不接受任意 URL；
- Headless 进程目前与主服务同为 `node` 用户；渲染页 CSP 只允许本地资源 + `data:` 图片，生产用 `--no-sandbox`，只应处理内部可信设计稿；
- 单任务超时 120s，最多同时 2 个渲染任务；
- 任务日志不记录 Token 和 Cookie。

## 8. CLI

```bash
# 自动切图
node cli/lantu.js slices --project <pid> --design <designId> --board 0 \
  --scales 1,2,3 --out ./slices

# 手动 box
node cli/lantu.js slices --project <pid> --design <designId> --board 0 \
  --box cover:20,100,374,220 --scales 2 --out ./slices

# 直接并入交付 ZIP
node cli/lantu.js pack --project <pid> --design <designId> --slices auto --out ./export
```

## 9. 实施阶段

### Phase 1：底板裁剪（1–2 天）

- `POST /slices`；
- `sourceRatio`、`upscaled`；
- 从 `previewSrc` / 原图裁切；
- ZIP + manifest；
- CLI `slices` / `pack --slices`；
- 缓存 key / 上限。

适合：蓝湖/Figma 图片型切图。

### Phase 2：Headless 完整渲染（已实现）

- ✅ 单个 Chromium/Edge 进程，页面复用 `design-import` 的 board HTML；
- ✅ 任意 box、文字/矢量、阴影/蒙版；
- ✅ 渲染队列串行、命令/页面超时；
- ✅ `renderMode=full` 强制重绘，`auto` 没有底板时自动重绘；
- ✅ 每个 box 设置 viewport + `deviceScaleFactor` 后截图，避免整板大图占内存；
- ✅ 与浏览器端 PNG 导出的 2x 像素对比：750×1624 同尺寸，平均差 0.12/255，差值 >16 的像素 0.22%；差异集中在文字抗锯齿和阴影边缘。

### Phase 3：CI 集成

- Webhook：设计稿更新触发切图；
- `manifest.json` 作为构建输入；
- 可选 CDN 回源。

## 10. 验收

1. 同一设计稿、同一 box、同一 scale 二次请求命中缓存；
2. 蓝湖 2x 画板请求 3x 时 manifest 明确 `upscaled: true`；
3. 手动 box 不能超出画板；
4. Token 无 download 权限时只能看 manifest；
5. CLI 只靠 Token 能生成 `slices.zip`；
6. Headless 与浏览器导出同一切图 PNG 尺寸一致，像素差异在可接受范围。
