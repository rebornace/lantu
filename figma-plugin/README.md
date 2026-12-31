简体中文 | [English](README.en.md)

# 蓝兔 Figma 插件

在 Figma 里选中画板，直接发送到自己的蓝兔项目。

## 1. 安装

1. 打开 Figma 桌面版；
2. 菜单 **Plugins → Development → Import plugin from manifest…**；
3. 选择 `figma-plugin/manifest.json`；
4. 之后在 **Plugins → Development** 里运行「蓝兔 · 发送到蓝兔」。

插件是纯本地文件，不需要发布到 Figma Community。如果 Figma 要求 manifest 里有 `id`，先在 Figma 里新建一个 Development 插件，把生成的 id 填到 `manifest.json`。

## 2. 创建 Token

蓝兔项目 → 项目设置 → **开发者**：

- 创建一个 Token；
- 勾选 **允许写入设计稿（导入 JSON）**；
- 建议设置 7 / 30 天有效期；
- 复制 `ytk_...`。

Token 只保存在 Figma 本地（`figma.clientStorage`），不会写进设计稿。

## 3. 使用

1. 在插件里填写蓝兔地址，例如 `https://design.example.com`；
2. 粘贴 Token，点 **验证**；
3. 在 Figma 画布上选中一个或多个 Frame / Component / Instance；
4. 选择导出倍率（默认 2x）；
5. 选择 **目标设计稿**：默认「新建设计稿」；验证 Token 后会列出项目里的现有设计稿，选一个即可覆盖更新（旧版会自动归档）；
6. 点 **读取选中画板**；
7. 点 **发送到蓝兔**。

发送成功后可以点「在浏览器打开项目」。插件会记住上次发送的目标设计稿，后续再次发送默认覆盖同一份，避免重复堆稿。

限制：

- 一次最多 20 张画板；
- 每张画板最多 500 个图层；
- 画板以 PNG 作为显示底图；文字/形状图层用于标注和测量；
- 图片、渐变、阴影等已烘焙在 PNG 里，不会单独导出切图；
- 覆盖时会保留旧版本，可在蓝兔版本历史里恢复。

## 4. 数据格式

插件生成的设计稿：

```json
{
  "id": "figma-...",
  "name": "文件 · 首页",
  "format": "figma-plugin",
  "parserVersion": 1,
  "fileName": "文件.fig",
  "source": "figma-plugin",
  "artboards": [
    {
      "name": "首页",
      "width": 375,
      "height": 812,
      "background": "#FFFFFF",
      "previewSrc": "data:image/png;base64,...",
      "previewWidth": 750,
      "previewHeight": 1624,
      "layers": [
        {
          "name": "标题",
          "kind": "text",
          "x": 24,
          "y": 34,
          "w": 220,
          "h": 30,
          "depth": 1,
          "text": { "content": "首页", "size": 22, "weight": "600", "family": "Inter" },
          "fill": { "hex": "#1F2126", "alpha": 1 }
        }
      ]
    }
  ]
}
```

然后调用：

```http
GET /api/plugin/designs
Authorization: Bearer ytk_...
```

返回项目现有设计稿的 `id / name / artboards / layers / updatedAt`，用于插件里的「目标设计稿」下拉。覆盖时把同一个 `id` 放进 POST 的 JSON 即可，服务端会更新原设计稿并把旧内容归档到版本历史。

```http
POST /api/plugin/designs
Authorization: Bearer ytk_...
Content-Type: application/json
```

这个接口只接受 Bearer Token，不接受登录 Cookie；`/api/plugin/*` 对插件 iframe 返回 `Access-Control-Allow-Origin: *`，不需要额外配置 `CORS_ORIGIN`。

## 5. 常见问题

**验证失败 / 网络错误**

- 检查服务端地址是否能从本机访问；
- 正式环境用 HTTPS；本机 HTTP 可能被 Figma 的混合内容策略拦截；
- 如果服务端是 HTTP（本机测试），插件会自动使用 `http://`；
- 确认 Token 没有过期、没有被撤销。

**发送失败：这个 Token 没有写入权限**

- 回到项目设置 → 开发者，重新创建一个勾选「允许写入」的 Token。

**文字位置有偏差**

- 插件使用 Figma 的绝对坐标和字体信息；Figma 的自动布局、旋转、混合模式等复杂效果仍以 PNG 为准；
- 文字图层主要用于标注，不会覆盖 PNG 的显示。

**图片没有单独切图**

- 当前版本把整张画板导出为 PNG；图片、图标、渐变都在 PNG 里；
- 需要单独切图时，用项目的 CLI `slices` 或标注页切图。

## 6. 测试

```bash
node test/figma-plugin-test.js
```

测试会用 mock 的 Figma API 运行 `code.js`，检查生成的设计稿 JSON，再把它发到临时服务端的 `/api/plugin/designs`，验证 CORS、Token 权限和落库。
