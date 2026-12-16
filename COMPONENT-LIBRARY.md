# 组件库 / 设计规范解析 spike

> 日期：2026-11-25  
> 状态：候选挖掘、`/api/components`、只读组件库页面、`component_snapshots` 快照持久化、用户忽略/恢复、团队共享的逐候选确认、候选详情（token/变体/来源/JSON 复制）、团队共享的手动合并/拆分、同名建议合并持久化、可选 AI 命名、真实位图预览（有渲染器时）、交付组件清单和组件到代码映射（Code Connect 生成 / 导入 / 导出）已完成；尚无 AI 变体识别和候选提升。  
> 脚本：`test/component-spike.js`、`test/component-miner-test.js`、`test/component-library-test.js`、`test/component-scan.js`  
> 命令：`npm run test:components`、`npm run test:component-miner`、`npm run test:component-library`、`npm run scan:components`  
> 结果：`test/out/component-spike.json`、`test/out/component-candidates-kit.json`

## 0. 口径（以此为准）

生产组件库**不从上传的 Sketch / Figma 原始文件里扫描组件**，而是消费已经保存的统一设计结果。

但“解析结果”分成两种情况：

### A. 现有线上设计稿

已经保存的 `designs.payload` 只有展开后的图层树，没有原始 `symbolMaster / INSTANCE` 身份。  
因此不能精确还原“主件—实例”，但可以从图层结构里挖掘**组件候选**：

- 重复出现的组合结构；
- 组合名称、层级路径、尺寸、样式、子图层类型；
- 使用次数和来源项目/设计稿/画板；
- 结构相似但样式/尺寸不同的变体候选。

结果标记为“候选组件”，并带置信度，不冒充原始组件主件。

### B. 后续新导入

解析器在生成 payload 时，如果来源本身有组件身份，就额外写入精确 `components` 字段：

### 能力平衡口径

组件提取只有一条链路：

```text
所有设计稿 designs.payload ─→ 同一个 component-miner ─→ 候选
```

- 不为 Sketch / Figma / `.fig` / 插件 / 旧稿建立不同的“精确组件”通道；
- 不把 Symbol / INSTANCE / `componentId` 当作组件身份，也不让新导入比老稿多出能力；
- 源解析器可以继续展开 Symbol / INSTANCE 用于画布渲染，但组件库不读取这些身份字段；
- 所有设计稿使用同一套结构指纹、命名清洗、置信度、变体、嵌套、来源和预览规则。

AI 后续只对候选做命名、合并、拆分和变体识别建议，不补造原始主件关系。

### 各来源能力

| 来源 | 产出统一 payload | 组件提取 |
|---|---|---|
| Sketch | 是 | 同一 miner |
| Figma `.fig` | 是 | 同一 miner |
| 蓝湖链接 | 是（symbol 身份已被适配器丢弃） | 同一 miner |
| Adobe XD 插件 | 是 | 同一 miner |
| PSD | 分组完整时 | 同一 miner |
| SVG / 图片 | 否 | 不做 |

组件库始终面向 `designs.payload` 的候选挖掘，不要求用户重新上传设计稿；也不引入“新导入更精确”的旁路。

## 1. 这次验证什么

团队资源库现在只能提取颜色、字体、圆角、阴影。要判断能否做“自动组件库”，先回答：

1. 真实 Sketch / Figma 文件里能不能稳定拿到组件主件和实例？
2. 能不能建立主件到实例的引用？
3. 能不能按组件统计使用次数和来源？
4. 能不能提取变体？
5. 现有解析器的输出是否已经保留这些信息？

## 2. 真实文件结果

| 文件 | 大小 | 主件记录 | 实例 | 已解析实例 | 空引用实例 | 重名主件 | 耗时 |
|---|---:|---:|---:|---:|---:|---:|---:|
| `medium-complex.fig` | 0.83 MB | 18 Symbol | 15 | 15 | 0 | 0 | 80 ms |
| `real-symbols.sketch` | 3 KB | 1 | 1 | 1 | 0 | 0 | 1 ms |
| `real-library-symbols.sketch` | 3.6 KB | 2（外部库） | 1 | 1 | 0 | 1 | 2 ms |
| `antdesign-kit.sketch` | 29 MB | 91（来自 94 个外部 Symbol） | 526 | 289 | 237 | 47 | 1.4 s |

关键数字：

- Ant Design Kit 只有 **44 个唯一组件名**，却有 **91 条主件记录**；
- 526 个实例中，289 个能解析到主件；
- 237 个实例的 `symbolID` 是空字符串，是设计文件里的空占位，不是缺失主件；
- 0 个“有 ID 但找不到主件”的实例。

## 3. 结论

### 可以做

- 从 Figma `.fig` 的 `SYMBOL` / `INSTANCE` 拿到主件、实例、引用关系；
- 从 Sketch 的本地 `symbolMaster` 和 `document.foreignSymbols` 拿到外部库主件；
- 按主件统计实例使用次数；
- 保留来源文件、页面、主件 ID、尺寸、名称路径；
- 对 29 MB / 526 实例文件在 1.4 秒内完成组件侧扫描。

### 不能直接承诺

- **变体自动提取**：这次使用的 `.fig` fixture 没有 `COMPONENT_SET`，也没有显式 `variantProperties`；Sketch 组件也没有统一变体字段。  
  现阶段只能稳定拿到组件主件、实例、使用次数和名称路径。变体需要新的真实 Figma 组件集文件再验证。
- **只靠名字合并组件**：Ant Design Kit 里 91 条主件只有 44 个唯一名称，重名 47 条。名字只能用于展示和搜索，不能作为唯一键。
- **所有实例都能还原**：空 `symbolID` 的 237 个实例应标记为“空引用/缺失实例”，不能伪造组件。

### 当前生产解析器的问题

现有导入为了渲染，会把 Symbol / Component 实例展开成普通图层：

- Sketch 的 `symbolInstance` 展开后只留下普通图层；
- Figma 的 `INSTANCE` 展开后只留下普通 group / 子图层；
- 最终保存的设计稿 payload 只有 `name / kind / x / y / w / h / fill / text / svg...`，没有 `componentKey`、`instanceOf`、`variant`。

所以组件库第一步不是写页面，而是让解析结果额外保留组件身份，同时不改变现有画布渲染。

## 3.1 统一解析结果契约

组件信息应在解析结果里，和现有 `artboards / layers` 同级，不直接依赖原始文件：

```json
{
  "parserVersion": 7,
  "components": {
    "masters": [
      {
        "localKey": "figma:1:2",
        "libraryKey": "",
        "sourceType": "figma-symbol",
        "name": "face/Calm",
        "namePath": ["face", "Calm"],
        "variants": {},
        "boardIndex": null,
        "layerId": "l-2",
        "page": "Internal Only Canvas",
        "hidden": true,
        "size": { "w": 289, "h": 293 },
        "tokens": { "colors": ["#1F2126"], "fonts": [], "radii": [], "shadows": [] }
      }
    ],
    "instances": [
      {
        "localKey": "figma:1:69",
        "masterKey": "figma:1:46",
        "boardIndex": 0,
        "layerId": "l-69",
        "overrides": {},
        "size": { "w": 473, "h": 567 }
      }
    ],
    "stats": {
      "masters": 18,
      "instances": 15,
      "resolved": 15,
      "emptyReferences": 0
    }
  }
}
```

现有图层也可以加一个轻量引用，方便点击画布组件跳到组件库：

```json
{
  "component": {
    "role": "instance",
    "masterKey": "figma:1:46"
  }
}
```

规则：

- `localKey` 只在单份设计稿内稳定，用于实例解析；
- `libraryKey` 用于跨文件识别同一外部库组件，没有就留空；
- 主件不复制整棵图层树，预览和 token 通过 `layerId / boardIndex` 回指；
- 实例只存引用和 override，不复制主件内容；
- 组件解析失败时保留 `emptyReferences` 计数，不生成假组件；
- 组件主件可以在隐藏页面，`hidden` 只影响画板列表，不影响组件库。

## 3.2 存量候选组件算法（第一版）

输入只有 `designs.payload` 的 `artboards / layers`，不读原始文件。

### 步骤

1. **还原树**  
   按 `parent` 把扁平图层还原成组合树；叶子节点不单独算组件。

2. **筛候选组合**  
   只保留有子图层、面积不是整张画板、不是背景占位的组合。  
   组合名称命中 `button/card/nav/icon/input/tab/按钮/卡片/导航/输入/标签` 时提高权重。

3. **生成结构指纹**  
   对子树做归一化：

   - 图层类型顺序；
   - 相对尺寸和相对位置分桶；
   - 填充/描边/圆角/阴影/字体；
   - 忽略绝对坐标、绝对文本内容、实例差异；
   - 名称只作为辅助，不作为唯一键。

4. **跨画板/设计稿聚类**  
   相同或近似指纹的组合归为一簇。  
   至少在 2 个画板/设计稿出现，才算“重复候选”；只出现一次但名称明确时进入“低置信候选”。

5. **变体候选**  
   同一结构簇内，尺寸、颜色、圆角、文本样式有差异时，分成变体候选；不直接覆盖设计稿。

6. **置信度**  
   - 高：重复 + 语义名称 + 结构稳定；
   - 中：重复但名称不明确；
   - 低：只出现一次，仅名称像组件；
   - 空引用/孤立占位不进入组件库。

7. **代表实例**  
   选使用最多或结构最完整的一个作为预览来源，但不称其为“原始主件”。

### 不能恢复的东西

- 原始主件 ID；
- 原始实例指向；
- 精确变体轴和 override 语义；
- 设计者手动标记的组件状态。

这些不从源文件旁路补，也不在现有 payload 上伪造；AI 只能给出版本化建议，不能声称是原始主件关系。

### 3.3 存量 payload 试算（本地样本，不是验收）

已实现候选挖掘服务和测试：

- `server/src/services/component-miner.ts`：纯解析结果输入，不读原始文件；
- `test/component-miner-test.js`：结构重复、变体、背景过滤、低置信单例的合成测试；
- `test/component-scan.js`：对现有 SQLite 库中的 `designs.payload` 做一次试跑。

本地样本结果（`35` 份设计稿 / `80` 个画板 / `286` 个组合）：

- 候选：14 个；
- 高置信：0；
- 中置信：14；
- 低置信：0；
- 跳过背景：66 个；
- 扫描耗时：8ms。

这批样本是 `medium-complex` 插画稿的多个项目副本，候选主要是 `Person / BODY / HEAD / Explanation` 这类插画内部分组，不是 UI 组件，所以没有高置信；这恰好说明正式评估必须用真实 UI 项目，不能拿插画副本当验收。

合成测试结果：按钮在主/次变体、两个项目、四个画板中重复出现，识别为高置信 8 次使用、2 个变体；卡片重复 4 次；单例横幅为低置信；全屏背景和唯一未命名分组被过滤。

样本里仍存在项目副本导致的次数膨胀，正式统计需要按设计稿/项目去重或至少同时展示 `occurrences / uniqueDesigns / uniqueProjects`。

### 已知误差

- 同一结构但语义不同的组件会先合并，需要 AI 或人工拆分；
- 嵌套组合会同时进入候选，父组件和子组件可能重复计数；
- 项目副本会让 `occurrences` 膨胀，必须同时看 `uniqueDesigns / uniqueProjects`；
- 文字宽度不同可能把同一组件拆成两个结构簇；
- 单例组件除非名称明确，否则不会进入候选。

### 3.4 真实 UI Kit 试跑

用真实 `antdesign-kit.sketch` 在线导入成一份 72 画板 / 21,708 图层的项目（本地 `component-kit-mww7fiqq`），再对保存后的 payload 跑候选扫描。补充“父级语义名优先、代码名降级、通用名降级、嵌套标记”后：

- 组合节点：3,032 个；
- 候选：383 个；
- 高置信：21 个；
- 中置信：176 个；
- 低置信：186 个；
- 带嵌套标记：51 个（其中高置信 7 个）；
- 跳过背景：7 个；
- 跳过无名单例：497 个；
- 扫描耗时：约 0.13–0.15 秒。

高置信样例：

- `下拉菜单`：30 次、7 个样式变体，显示路径包含父级 `矩形备份 3`；
- `一级导航`：30 次；
- `源列表备份`：16 次、2 个变体；
- `一级菜单`：15 次、2 个变体；
- `标签项`：6 次、3 个变体。

说明：真实 UI 稿确实能挖出组件信号。调优后高置信候选是可用的，但中置信仍有大量文本/状态类组合，页面默认只展示高置信；勾选「隐藏嵌套」可进一步从 21 个高置信中隐藏 7 个嵌套项。页面还会把同名同尺寸的多个结构簇合并成一张卡并标记「建议合并」，高置信 21 个候选显示为 16 组，中置信 197 个候选显示为 138 组；合并不修改服务端候选。

剩余噪声：

1. 组件名可能是文本内容或残留图层名，如 `引导用户按照流程完成任务的导航条。`；
2. 嵌套组合会重复出现，部分高置信候选带有 `nested=true`；
3. 同名组件可能因为结构差异分成多簇，例如多个 `一级导航` / `下拉菜单` 簇。

所以第一版组件库上线前，应先补：

- 用父级分组/页面补全 `namePath` 和展示名；
- 过滤或折叠嵌套候选；
- 通用名和代码名默认降为低置信；
- UI 默认只展示高置信，中置信折叠，低置信不展示；
- 同名同尺寸但结构不同的候选先并列展示，不自动合并。

复现命令：

```bash
npm run scan:components -- --db <sqlite> --project <projectId> --out <report.json>
```

## 4. 建议的组件索引 schema

```json
{
  "key": "sketch:<libraryID>:<originalSymbolID>",
  "format": "sketch",
  "sourceFile": "antdesign-kit.sketch",
  "sourceProjectId": "proj_xxx",
  "sourceDesignId": "design_xxx",
  "sourceBoardId": "board_xxx",
  "page": "组件分类-亮色",
  "symbolId": "local-symbol-id",
  "remoteId": "original-library-symbol-id",
  "library": "Ant Design 5.0 / 组件",
  "name": "2.导航/5.Breadcrumb面包屑/亮色/Default",
  "namePath": ["2.导航", "5.Breadcrumb面包屑", "亮色", "Default"],
  "variants": {},
  "size": { "w": 200, "h": 40 },
  "preview": [
    { "kind": "group", "x": 0, "y": 0, "w": 1, "h": 1, "fill": "transparent", "stroke": "#DCE3EE", "radius": 0, "text": false }
  ],
  "hidden": false,
  "confidence": "medium",
  "evidence": "repeated_structure",
  "exact": false,
  "nested": true,
  "nestedUnder": "cand:...",
  "usageCount": 12,
  "instances": [
    {
      "designId": "design_xxx",
      "boardId": "board_xxx",
      "layerId": "layer_xxx",
      "x": 24,
      "y": 80,
      "w": 200,
      "h": 40
    }
  ],
  "tokens": {
    "colors": ["#2878FF"],
    "fonts": [["PingFang SC", 14, "500"]],
    "radii": ["8px"],
    "shadows": []
  },
  "preview": {
    "kind": "component",
    "ref": "design_xxx/layer_xxx"
  },
  "updatedAt": "2026-11-25T13:40:55.233Z"
}
```

### 唯一键策略

- Sketch 本地主件：`sketch:<symbolID>`
- Sketch 外部库主件：`sketch:<libraryID>:<originalSymbolID>`
- Figma 主件：`figma:<fileIdentity>:<nodeGuid>`
- 不按名称、不按画板名、不按组件显示名做唯一键。
- 同一项目内重传同一文件：按主件 ID 更新。
- 不同项目同名组件：各自独立。
- 复制项目：组件随新项目重新建立索引，不跨项目共享实例引用。

### 变体策略

- 有显式变体字段时写入 `variants`；
- 没有显式字段时只保留 `namePath`，不自动合并成“按钮/主要/大”这类变体；
- 以后可以加“名称建议分组”，但必须显示为建议，不能默认合并。

## 5. 第一版范围

### 做

- 从**现有线上设计稿 payload** 挖掘组件候选，不要求重新上传；
- 结构指纹聚类、使用次数、来源项目/设计稿/画板；
- 语义名称加权，名称只作为辅助；
- 候选置信度：高 / 中 / 低；
- 变体候选：同结构但尺寸/颜色/圆角/文本样式不同；
- 组件候选预览和跳到来源；
- 名称路径搜索、项目筛选；
- 点击复制组件名、尺寸、颜色/字体/圆角；
- 候选 key 基于设计稿 + 结构指纹 + 代表层，重传后重新计算。

### 不做

- 保证恢复原始主件/实例关系；
- 用名称直接合并组件；
- 手工创建组件；
- 组件审批、发布、废弃流程；
- 组件和代码仓库双向同步；
- 自动推断变体并覆盖设计稿；
- AI 对话推荐；
- 公开设计规范站点。

## 6. 需要补的验证

1. **存量命中率**：在真实项目上统计候选数量、重复结构、误报和漏报。
2. **结构指纹稳定性**：跨画板、跨设计稿、跨项目副本时，是否能把同一组件归到一簇。
3. **变体候选质量**：同结构不同样式时，变体候选是否可读，是否需要人工确认。
4. **组件预览成本**：已接真实位图预览（渲染代表画板并裁剪候选区域），按设计稿修订号和区域缓存；渲染器不可用或单张失败时回退 SVG。需要继续观察首屏渲染耗时、缓存命中率和并发表现。
5. **旧数据回填**：全团队扫描 100/500/1000 份设计稿的耗时、内存和增量更新策略。
6. **能力一致性**：不同导入来源产出的 `designs.payload` 必须经过同一 miner；补跨来源 parity 测试，禁止源文件专属组件通道。

## 7. 分阶段实现建议

1. **候选聚类层**：服务端读取现有 `designs.payload`，还原组合树，生成结构指纹和候选簇；不读原始文件；
2. **索引层**：组件候选表按设计稿 revision 增量更新，设计稿保存/删除/恢复时刷新；旧设计稿做一次后台回填；
3. **API**：候选列表、分页、置信度、项目/名称/使用次数筛选；
4. **页面**：工作台「组件库（候选）」，只读卡片、置信度、使用来源、跳到代表实例；
5. **能力一致性**：不引入源文件专属通道；增加来源无关的 parity 回归测试；
6. **AI 层**：对候选做命名、合并、拆分、变体识别；AI 建议单独存，不覆盖结构证据。

第一步和第二步完成后，才值得做 UI；否则会变成按名字猜组件的伪组件库。

现有设计稿**不需要重新导入**，也不会因为导入方式不同而获得不同的组件提取能力。

## 8. 当前边界

现在已经实现：

- 候选挖掘服务 `server/src/services/component-miner.ts`；
- `GET /api/components`（按设计稿 revision 缓存，不读原始文件）；
- 工作台「组件库」只读弹窗；
- 合成测试、API 测试、存量扫描工具；
- `component_snapshots` 快照持久化，服务重启后复用；缓存键带 `COMPONENT_MINER_VERSION`，算法或命名规则变化时旧快照自动失效；
- `component_feedback` 按用户忽略/恢复候选，忽略只影响自己，不改变团队确认；
- `component_shared_confirmations` 按团队确认/取消确认候选，支持「只看已确认」；
- 候选详情弹窗：结构预览、样式 token、变体（默认/配色/字体标签）、判定依据（语义名、复用次数、结构簇、嵌套）、全部来源和可复制的结构化 JSON；
- `component_shared_groups` / `component_shared_group_members` 按团队保存手动合并展示分组，可自定义名称、拆分恢复自动分组，不修改候选；`source=auto` 表示由同名建议合并持久化；
- 共享范围按当前账号可访问项目所属团队计算，单团队部署下全员共享；迁移 `033_component_shared` 会尽力回填旧的按用户确认/分组；
- 共享写操作按团队角色：owner/admin/member 可编辑，team viewer 只读；确认、合并、拆分、建议合并和 AI 命名写入团队审计；
- 「应用建议合并」把高置信同名同尺寸结构簇一次性持久化为团队分组，跳过已有分组；
- 可选 AI 命名：OpenAI-compatible `AI_NAMING_URL`/`AI_NAMING_KEY`/`AI_NAMING_MODEL` 或 Anthropic `ANTHROPIC_API_KEY`/`ANTHROPIC_MODEL`；按批生成并缓存到 `component_ai_names`，未配置时隐藏入口；
- 已确认组件导出 JSON / Markdown 清单（名称、尺寸、token、变体、来源）；
- 交付集成：`GET /api/v1/projects/:id/components`、设计 `delivery.components`、ZIP `components.json` / `components.md`、CLI `components` 命令和 `delivery` 数量提示；
- `GET /api/components/preview/:key` 真实位图预览：渲染代表画板并裁剪候选区域，PNG 缓存；渲染器不可用时页面回退 SVG；
- 展示名清洗（启发式，非 AI）：去掉「备份/拷贝/副本」后缀、重复短语和句末标点；
- 键盘与焦点：Esc 关闭详情/组件库，桌面打开聚焦搜索、移动端聚焦关闭按钮，卡片提供「详情」按钮，关闭后回到触发位置；
- 大型 JSON 响应在客户端支持时自动 gzip（真实组件库 1.3MB → 约 85KB），不影响不支持 gzip 的脚本客户端；
- 默认高置信，中置信可切换，低置信默认隐藏。

还没有：

- AI 变体识别和候选提升（当前变体是启发式 token 标签）；
- 明确不采用 Symbol/INSTANCE 精确组件旁路，保持单一提取能力。

下一步应先观察真实团队项目里高置信候选的可用性，再决定是否加入 AI 变体识别或继续提升候选质量。
