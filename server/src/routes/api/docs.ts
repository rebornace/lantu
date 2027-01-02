import type { FastifyInstance } from "fastify";

/* OpenAPI document and the human-readable API guide. */

export function apiDocsRoutes(app: FastifyInstance) {
  app.get("/api/v1/openapi.json", async (_req, reply) => {
    /* path parameters of the routes below, named once */
    const idParam = { name: "id", in: "path", required: true, schema: { type: "string" } };
    const designIdParam = { name: "designId", in: "path", required: true, schema: { type: "string" } };
    const tokenIdParam = { name: "tokenId", in: "path", required: true, schema: { type: "string" } };
    const folderIdParam = { name: "folderId", in: "path", required: true, schema: { type: "string" } };
    const fileIdParam = { name: "fileId", in: "path", required: true, schema: { type: "string" } };
    const teamIdParam = { name: "teamId", in: "path", required: true, schema: { type: "string" } };
    const userIdParam = { name: "userId", in: "path", required: true, schema: { type: "string" } };
    const groupIdParam = { name: "groupId", in: "path", required: true, schema: { type: "string" } };
    const inviteIdParam = { name: "inviteId", in: "path", required: true, schema: { type: "string" } };
    const linkIdParam = { name: "linkId", in: "path", required: true, schema: { type: "string" } };
    const requestIdParam = { name: "requestId", in: "path", required: true, schema: { type: "string" } };
    const joinTokenParam = { name: "token", in: "path", required: true, schema: { type: "string" } };
    const query = (name: string, description?: string) => ({ name, in: "query", schema: { type: "string" }, description });
    const json = (schema: Record<string, unknown>) => ({ required: true, content: { "application/json": { schema } } });
    return reply.header("cache-control", "public, max-age=300").send({
      openapi: "3.0.3",
      info: {
        title: "蓝兔 API",
        version: "1.0.0",
        description: "API Token 带权限范围（read / download / write / manage / team）。项目级 Token 只管一个项目；账号级 Token 还能列出和新建项目、管理文件夹、查看回收站与搜索，以及管理团队（成员、用户组、邀请链接、加入申请、访问矩阵与审计；改动团队需要 team 权限）。write 可导入/覆盖设计稿，manage 可改项目设置、分享、Token 与 Webhook。"
      },
      servers: [{ url: "/" }],
      security: [{ bearerAuth: [] }],
      components: {
        securitySchemes: {
          bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "ytk_..." }
        }
      },
      paths: {
        "/api/v1/token": { get: { summary: "当前 Token 与项目", responses: { "200": { description: "Token 元数据与项目" }, "401": { description: "Token 无效" } } } },
        "/api/v1/tokens": {
          get: { summary: "账号级 Token：自己的个人 Token 和授权给 OAuth 客户端的 Token，不带令牌本身（账号级 Token）", responses: { "200": { description: "Token 列表" }, "403": { description: "Token 属于某个项目" } } },
          post: { summary: "创建账号级 Token（账号级 Token，需 manage 权限）；能操作 Token 所属账号可打开的全部项目，权限不能超过创建它的 Token", requestBody: json({ type: "object", properties: { name: { type: "string" }, scopes: { type: "array", items: { type: "string", enum: ["read", "download", "write", "manage", "team"] } }, expiresInDays: { type: "integer" } } }), responses: { "201": { description: "record 和 token；token 只在这一刻出现" }, "403": { description: "Token 属于某个项目，或要授予自己没有的权限" } } }
        },
        "/api/v1/tokens/{tokenId}": { delete: { summary: "撤销账号级 Token（账号级 Token，需 manage 权限）；项目的 Token 在项目里撤销", parameters: [tokenIdParam], responses: { "200": { description: "已撤销" }, "404": { description: "Token 不存在" } } } },
        "/api/v1/projects": {
          get: { summary: "项目列表：项目级 Token 只有它所属的那一个，账号级 Token 是能打开的全部；可传 limit/offset 分页", parameters: [query("limit", "每页项目数，默认 100，最大 500"), query("offset", "跳过的项目数，默认 0")], responses: { "200": { description: "项目列表；分页时带 total、limit、offset、hasMore" }, "401": { description: "Token 无效" } } },
          post: { summary: "新建项目（账号级 Token，需 manage 权限）；Token 所属账号成为项目管理员", requestBody: json({ type: "object", required: ["name"], properties: { name: { type: "string" }, folder: { type: "string", description: "文件夹 id；all 或不填为未分类" }, category: { type: "string", enum: ["mobile", "web"] }, cover: { type: "string", description: "预设 phone / web / system / brand / flow / doc / folder，或 PNG、JPEG、WebP 的 data URL" }, canvas: { type: "object", description: "画布分组、设计稿归属、元素与交互原型" }, teamId: { type: "string", description: "建在那个团队；不填为自己的团队" } } }), responses: { "201": { description: "新项目" }, "400": { description: "名称为空、封面或画布无效" }, "403": { description: "Token 属于某个项目、没有管理权限，或不能在那个团队建项目" } } }
        },
        "/api/v1/projects/{id}": {
          get: { summary: "项目详情：名称、所在文件夹与团队、评论验收是否开启、画布分组", parameters: [idParam], responses: { "200": { description: "项目" }, "404": { description: "项目不存在或 Token 不属于它" } } },
          patch: { summary: "修改项目（需 manage 权限）：名称、文件夹、类别、封面、评论验收、画布", parameters: [idParam], requestBody: json({ type: "object", properties: { name: { type: "string" }, folder: { type: "string" }, category: { type: "string", enum: ["mobile", "web"] }, cover: { type: "string" }, approvalEnabled: { type: "boolean", description: "开启后评论可以指定验收人并通过" }, canvas: { type: "object" } } }), responses: { "200": { description: "修改后的项目" }, "400": { description: "封面或画布无效" }, "403": { description: "没有管理权限" }, "404": { description: "项目不存在或 Token 不属于它" } } },
          delete: { summary: "把项目移进回收站（需 manage 权限）；retentionDays 天内可从 /api/v1/trash 恢复", parameters: [idParam], responses: { "200": { description: "已移进回收站" }, "403": { description: "没有管理权限" }, "404": { description: "项目不存在或 Token 不属于它" } } }
        },
        "/api/v1/projects/{id}/members": {
          get: { summary: "项目成员与角色，以及当前账号的角色和是否可管理", parameters: [idParam], responses: { "200": { description: "{ members, me }" }, "404": { description: "项目不存在或没有权限" } } },
          post: { summary: "添加项目成员（需 manage 权限）：已有账号直接加入，须先是团队成员；项目创建者保留 manager", parameters: [idParam], requestBody: json({ type: "object", properties: { userId: { type: "string" }, account: { type: "string", description: "邮箱、手机号或账号；与 userId 二选一" }, role: { type: "string", enum: ["manager", "editor", "viewer"], description: "默认 viewer" } } }), responses: { "201": { description: "成员" }, "400": { description: "对方还不是团队成员" }, "403": { description: "没有管理权限，或不能降低创建者角色" }, "404": { description: "账号还没注册" } } }
        },
        "/api/v1/projects/{id}/members/batch": {
          post: { summary: "批量添加项目成员（需 manage 权限）；跳过创建者与非团队成员", parameters: [idParam], requestBody: json({ type: "object", properties: { userIds: { type: "array", items: { type: "string" } }, role: { type: "string", enum: ["manager", "editor", "viewer"] } } }), responses: { "200": { description: "{ ok, added, skipped, role }" }, "400": { description: "没有选择成员" }, "403": { description: "没有管理权限" } } }
        },
        "/api/v1/projects/{id}/members/remove": {
          post: { summary: "批量移出项目成员（需 manage 权限）；跳过创建者与非成员", parameters: [idParam], requestBody: json({ type: "object", properties: { userIds: { type: "array", items: { type: "string" } } } }), responses: { "200": { description: "{ ok, removed, skipped }" }, "400": { description: "没有选择成员" }, "403": { description: "没有管理权限" } } }
        },
        "/api/v1/projects/{id}/members/{userId}": {
          patch: { summary: "修改项目成员角色（需 manage 权限）；创建者必须保留 manager", parameters: [idParam, userIdParam], requestBody: json({ type: "object", required: ["role"], properties: { role: { type: "string", enum: ["manager", "editor", "viewer"] } } }), responses: { "200": { description: "{ ok, role }" }, "400": { description: "角色无效" }, "403": { description: "没有管理权限或不能降低创建者角色" }, "404": { description: "不是项目成员" } } },
          delete: { summary: "移出项目成员；移出他人需 manage 权限，自己离开需 write 或 manage 权限；创建者不可移除", parameters: [idParam, userIdParam], responses: { "200": { description: "{ ok }" }, "403": { description: "权限不足或不能移除创建者" }, "404": { description: "不是项目成员" } } }
        },
        "/api/v1/folders": {
          get: { summary: "团队的文件夹，各带里面的项目数（账号级 Token）", parameters: [{ name: "teamId", in: "query", schema: { type: "string" }, description: "不填为自己的第一个团队" }], responses: { "200": { description: "团队与文件夹列表" }, "403": { description: "Token 属于某个项目" }, "404": { description: "团队不存在或没有权限" } } },
          post: { summary: "新建文件夹（账号级 Token，需 write 权限）；团队成员及以上", requestBody: json({ type: "object", properties: { name: { type: "string" }, parentId: { type: "string", description: "上级文件夹；不填为顶层" }, teamId: { type: "string", description: "不填为自己的第一个团队" } } }), responses: { "201": { description: "新文件夹" }, "400": { description: "名称为空，或上级文件夹不存在、不属于这个团队、是它自己或它的下级" }, "403": { description: "Token 属于某个项目，或只是团队访客" }, "404": { description: "团队不存在或没有权限" } } }
        },
        "/api/v1/folders/{folderId}": {
          patch: { summary: "重命名或移动文件夹（账号级 Token，需 write 权限）", parameters: [folderIdParam], requestBody: json({ type: "object", properties: { name: { type: "string" }, parentId: { type: "string", description: "新的上级；空字符串为顶层" } } }), responses: { "200": { description: "修改后的文件夹" }, "400": { description: "名称为空，或不能移到那里" }, "403": { description: "Token 属于某个项目，或只是团队访客" }, "404": { description: "文件夹不存在" } } },
          delete: { summary: "删除文件夹（账号级 Token，需 write 权限）；里面的项目和子文件夹上移一层，不删除任何项目", parameters: [folderIdParam], responses: { "200": { description: "已删除" }, "403": { description: "Token 属于某个项目，或只是团队访客" }, "404": { description: "文件夹不存在" } } }
        },
        "/api/v1/trash": { get: { summary: "回收站：被删除的项目、谁删的、还剩几天（账号级 Token）；超过 30 天的会被清掉", responses: { "200": { description: "项目列表与保留天数" }, "403": { description: "Token 属于某个项目" } } } },
        "/api/v1/trash/{id}/restore": { post: { summary: "从回收站恢复项目（账号级 Token，需 manage 权限）", parameters: [idParam], responses: { "200": { description: "恢复后的项目" }, "404": { description: "回收站里没有这个项目" } } } },
        "/api/v1/trash/{id}": { delete: { summary: "彻底删除回收站里的项目，文件一并删除，不可恢复（账号级 Token，需 manage 权限）", parameters: [idParam], responses: { "200": { description: "已删除，带删掉的文件数" }, "404": { description: "回收站里没有这个项目" } } } },
        "/api/v1/search": { get: { summary: "搜索：项目名，设计稿的名、画板、图层、文字和颜色，结果带命中的行；项目 Token 只搜它所属的项目，账号级 Token 搜能打开的全部项目", parameters: [{ name: "q", in: "query", required: true, schema: { type: "string" } }, { name: "projectId", in: "query", schema: { type: "string" }, description: "只搜这个项目" }, { name: "teamId", in: "query", schema: { type: "string" }, description: "账号级 Token：只搜这个团队" }, { name: "starred", in: "query", schema: { type: "string" }, description: "账号级 Token：1 时只搜收藏的项目" }, { name: "limit", in: "query", schema: { type: "integer" }, description: "设计稿每页条数，默认 20，最大 50" }, { name: "offset", in: "query", schema: { type: "integer" } }, { name: "projectLimit", in: "query", schema: { type: "integer" }, description: "账号级 Token：默认 8，最大 50" }, { name: "projectOffset", in: "query", schema: { type: "integer" } }], responses: { "200": { description: "设计稿的命中带命中的行与 designHasMore；账号级 Token 另有项目的命中与分页" }, "404": { description: "项目 Token 指定了别的项目" } } } },
        "/api/v1/resources": { get: { summary: "团队资源：跨项目汇总的真实颜色、字体、圆角、阴影与来源（账号级 Token）；按设计和修订缓存", parameters: [{ name: "teamId", in: "query", schema: { type: "string" } }], responses: { "200": { description: "tokens、项目与生成时间，带 cached" }, "403": { description: "Token 属于某个项目" } } } },
        "/api/v1/resources/export": { get: { summary: "导出设计 token（账号级 Token）：DTCG / CSS 变量 / Tailwind v3 / Tailwind v4 @theme / JSON，可加统一前缀", parameters: [query("teamId"), { name: "format", in: "query", schema: { type: "string", enum: ["dtcg", "css", "tailwind", "tailwind4", "json"] }, description: "默认 dtcg" }, query("prefix", "可选统一前缀，如 ds → ds-color-1"), { name: "download", in: "query", schema: { type: "string", enum: ["1"] }, description: "1 时直接下载导出文件，否则返回包含 content 等元数据的 JSON" }], responses: { "200": { description: "{ format, fileName, mime, content, generatedAt, projects, totals }，或 download=1 时的文件内容" }, "400": { description: "format 或 prefix 无效" }, "403": { description: "Token 属于某个项目" } } } },
        "/api/v1/projects/{id}/copy": { post: { summary: "复制项目为模板（需 write 权限）：复制设计稿，默认连原始文件；评论、版本、分享、Token、Webhook 与收藏不带走", parameters: [idParam], requestBody: json({ type: "object", properties: { name: { type: "string", description: "不填为「原名 副本」" }, includeFiles: { type: "boolean" }, includeMembers: { type: "boolean", description: "默认不带入成员，只有复制者" } } }), responses: { "201": { description: "新项目与复制的设计稿、文件数" }, "403": { description: "没有写入权限" }, "404": { description: "项目不存在或 Token 不属于它" } } } },
        "/api/v1/projects/{id}/star": {
          put: { summary: "收藏项目（只影响 Token 所属账号的收藏）", parameters: [idParam], responses: { "200": { description: "已收藏" } } },
          delete: { summary: "取消收藏", parameters: [idParam], responses: { "200": { description: "已取消" } } }
        },
        "/api/v1/projects/{id}/components": { get: { summary: "项目已确认组件清单（名称、尺寸、token、变体、来源）", parameters: [idParam], responses: { "200": { description: "组件清单" } } } },
        "/api/v1/projects/{id}/designs": {
          post: { summary: "导入/覆盖设计稿（需 write 权限）", parameters: [idParam], requestBody: { required: true, content: { "application/json": { schema: { type: "object", description: "id、name、format、parserVersion、artboards；覆盖时自动归档旧版本" } } } }, responses: { "201": { description: "已保存" }, "400": { description: "设计稿格式无效" }, "403": { description: "没有写入权限" } } },
          get: { summary: "设计稿列表", parameters: [idParam], responses: { "200": { description: "设计稿元数据" } } }
        },
        "/api/v1/projects/{id}/designs/{designId}": {
          get: { summary: "完整设计稿 JSON", parameters: [idParam, designIdParam], responses: { "200": { description: "设计稿" }, "404": { description: "设计稿不存在" } } },
          delete: { summary: "删除设计稿（需 write 权限）；历史版本一并删除", parameters: [idParam, designIdParam], responses: { "200": { description: "{ ok, removed }" }, "403": { description: "没有写入权限" } } }
        },
        "/api/v1/projects/{id}/audit": {
          get: { summary: "项目访问审计（需 manage 权限且为项目管理员）：谁打开、下载、分享、修改过；可按 actor、kind、from、to 过滤", parameters: [idParam, query("actor"), query("kind"), query("from"), query("to"), query("limit", "默认 50，最大 500"), query("offset")], responses: { "200": { description: "事件、可选的成员、总数与分页" }, "403": { description: "不是项目管理员或没有 manage 权限" } } }
        },
        "/api/v1/projects/{id}/designs/{designId}/context": {
          get: { summary: "给 Agent 的精简设计上下文：按 token 预算裁剪的画板、文字、真实 token、评论与原型（只读）", parameters: [idParam, designIdParam, query("maxTokens", "预算，默认 4000，最小 256，最大 32000"), query("resources", "逗号分隔：boards,text,tokens,comments,prototype,layers；默认不含 prototype/layers"), query("boardIndex", "只看某张画板")], responses: { "200": { description: "{ context, maxTokens, estimatedTokens, truncated, availableResources }" }, "404": { description: "设计稿不存在" } } }
        },
        "/api/v1/projects/{id}/designs/{designId}/changes": {
          get: { summary: "设计稿语义 diff：画板、图层字段、文字样式与设计 token 的增删改，默认对比最新历史版本与当前版本", parameters: [idParam, designIdParam, query("from", "版本号或 current；不填为最新历史版本"), query("to", "版本号或 current；不填为 current"), query("limit", "每类明细上限，默认 100，最大 500")], responses: { "200": { description: "{ design, from, to, changed, summary, details, truncated }" }, "404": { description: "设计稿或版本不存在，或没有历史版本" } } }
        },
        "/api/v1/projects/{id}/designs/{designId}/render": {
          get: { summary: "把设计稿的一张画板渲染成 PNG（有底板时直接裁底板，无需 Chromium）；传 layerIndex 或 x,y,w,h 可裁剪图层/区域，支持 scale、padding；as=base64 返回 JSON", parameters: [idParam, designIdParam, query("boardIndex", "默认 0"), { name: "as", in: "query", schema: { type: "string", enum: ["base64"] } }, query("layerIndex", "裁剪指定图层（优先于 x/y/w/h）"), query("x"), query("y"), query("w"), query("h"), query("scale", "0.25–4，默认 1"), query("padding", "0–64，默认 0")], responses: { "200": { description: "PNG 或 base64 JSON（含 contentPath、尺寸；裁剪时带 crop、source、layer，最大 8 MB）" }, "400": { description: "画板、图层或裁剪参数无效" }, "422": { description: "无法渲染（没有底板、没有有效尺寸等）" }, "501": { description: "纯矢量画板需要 Headless 渲染但没有可用浏览器" }, "504": { description: "渲染超时" } } }
        },
        "/api/v1/projects/{id}/designs/{designId}/qa": {
          get: { summary: "规则化设计 QA（只读、不调用模型）：WCAG AA 文字对比度、触控目标尺寸（最低 24px，建议 44px）、文字溢出估算、Token/样式一致性（近似重复的颜色/字号/圆角）；返回按画板分组的图层级问题和修复建议，支持 Markdown/CSV 导出", parameters: [idParam, designIdParam, query("boardIndex", "只检查这张画板"), query("category", "逗号分隔：contrast,touch,overflow,consistency"), query("severity", "逗号分隔：error,warning"), query("minTouchSize", "建议触控尺寸 24–96，默认 44"), { name: "format", in: "query", schema: { type: "string", enum: ["json", "markdown", "csv"] }, description: "默认 json" }, { name: "download", in: "query", schema: { type: "string", enum: ["1"] }, description: "1 时直接下载报告文件" }], responses: { "200": { description: "QA 报告（ok、standard、filters、totals、categories、issues、boards）或导出包装 { format, fileName, mime, content, generatedAt, totals } 或下载内容" }, "400": { description: "boardIndex、category、severity、format 或 minTouchSize 无效" }, "404": { description: "设计稿不存在" } } }
        },
        "/api/v1/projects/{id}/designs/{designId}/verify": {
          post: { summary: "实现验证：把实现截图与设计稿画板做像素对比，保存基线、截图、差异高亮图与历史记录，返回差异比例、区域、包围盒、diffLayers（按图层/组件定位与裁剪框、期望样式、Token 提示）、unmatchedDiffPixels 和宽高比；ok 需要差异比例达标且宽高比一致", parameters: [idParam, designIdParam], requestBody: json({ type: "object", properties: { boardIndex: { type: "integer" }, screenshotBase64: { type: "string", description: "截图的 base64（可带 data URL 前缀），最大 8 MB；与 screenshotUrl 二选一" }, screenshotUrl: { type: "string", description: "让服务端抓取截图地址（最多 8 MB），内网地址受 WEBHOOK_ALLOW_PRIVATE 控制，只跟随同源跳转" }, threshold: { type: "number", description: "允许的差异像素比例，默认 0.02" }, tolerance: { type: "number", description: "单通道色差容限 0–255，默认 24" }, commit: { type: "string", description: "可选 Git 提交或版本标识" }, branch: { type: "string", description: "可选分支名" }, label: { type: "string", description: "可选标签" } } }), responses: { "200": { description: "{ check: { id, algorithm, ok, diffRatio, matchRatio, diffPixels, totalPixels, dimensions, baseline, differenceBox, regions, diffLayers, unmatchedDiffPixels, images, createdAt, createdBy, commit, branch, label } }" }, "400": { description: "截图无效或参数无效" }, "413": { description: "截图超过 8 MB 或像素过大" }, "422": { description: "设计稿无法渲染" } } }
        },
        "/api/v1/projects/{id}/designs/{designId}/verifications": {
          get: { summary: "实现验证历史（新的在前），可按画板过滤和分页；每个设计稿保留最近 50 条", parameters: [idParam, designIdParam, query("boardIndex"), query("limit", "默认 20，最大 100"), query("offset")], responses: { "200": { description: "{ verifications, total, limit, offset, hasMore }" }, "400": { description: "boardIndex 无效" } } }
        },
        "/api/v1/projects/{id}/verifications/{verificationId}": {
          get: { summary: "读取单次实现验证记录、结果与图片路径", parameters: [idParam, { name: "verificationId", in: "path", required: true, schema: { type: "string" } }], responses: { "200": { description: "{ verification }" }, "404": { description: "验证记录不存在" } } }
        },
        "/api/v1/projects/{id}/verifications/{verificationId}/images/{kind}": {
          get: { summary: "读取验证图片（PNG）：baseline（设计基线）、screenshot（实现截图）或 diff（差异高亮图）；as=base64 返回 JSON；传 x,y,w,h（可选 scale 0.25–4）返回裁剪区域", parameters: [idParam, { name: "verificationId", in: "path", required: true, schema: { type: "string" } }, { name: "kind", in: "path", required: true, schema: { type: "string", enum: ["baseline", "screenshot", "diff"] } }, { name: "as", in: "query", schema: { type: "string", enum: ["base64"] } }, query("x"), query("y"), query("w"), query("h"), query("scale", "0.25–4，默认 1")], responses: { "200": { description: "PNG 或 base64 JSON（最大 8 MB；裁剪时带 crop、width、height）" }, "400": { description: "图片类型或裁剪参数无效" }, "404": { description: "验证记录不存在" } } }
        },
        "/api/v1/projects/{id}/design-tokens/export": {
          get: { summary: "项目级 token 导出（项目 Token 或账号级 Token）：DTCG / CSS / Tailwind v3 / Tailwind v4 @theme / JSON，应用项目 Token 别名与可选统一前缀", parameters: [idParam, { name: "format", in: "query", schema: { type: "string", enum: ["dtcg", "css", "tailwind", "tailwind4", "json"] }, description: "默认 dtcg" }, query("prefix", "可选统一前缀，同时作用于别名与默认名"), { name: "download", in: "query", schema: { type: "string", enum: ["1"] }, description: "1 时直接下载文件" }], responses: { "200": { description: "{ format, fileName, mime, content, generatedAt, projects, totals } 或下载内容" }, "400": { description: "format 或 prefix 无效" } } }
        },
        "/api/v1/projects/{id}/design-tokens/drift": {
          post: { summary: "Token 漂移检测：解析仓库里的 token 文件并与当前项目真实 token（含项目别名和前缀）对比，输出新增、删除、改值以及最新导出内容", parameters: [idParam], requestBody: json({ type: "object", required: ["content"], properties: { format: { type: "string", enum: ["dtcg", "css", "tailwind", "tailwind4", "json"], description: "token 文件格式，默认 dtcg" }, content: { type: "string", description: "仓库里的 token 文件内容，最大 5 MB" }, prefix: { type: "string", description: "生成仓库文件时使用的统一前缀（可选）" } } }), responses: { "200": { description: "{ format, drifted, summary, changes: { added, removed, changed }, current }" }, "400": { description: "格式、前缀或文件内容无法解析" }, "413": { description: "文件超过 5 MB" } } }
        },
        "/api/v1/projects/{id}/design-tokens/aliases": {
          get: { summary: "读取项目 Token 别名与当前 Token 清单（含规范 tokenKey，可用于设置别名）", parameters: [idParam], responses: { "200": { description: "{ aliases, tokens }" } } },
          put: { summary: "设置或删除项目 Token 别名（需 write 权限）：别名小写、项目内唯一、不能与自动编号名冲突；传 null 或空串删除", parameters: [idParam], requestBody: json({ type: "object", required: ["aliases"], properties: { aliases: { type: "object", additionalProperties: { type: ["string", "null"] }, description: "tokenKey → 别名" } } }), responses: { "200": { description: "{ aliases }" }, "400": { description: "tokenKey、别名或冲突错误" }, "403": { description: "没有写入权限" } } }
        },
        "/api/v1/projects/{id}/designs/{designId}/delivery": { get: { summary: "交付用标注 JSON（含交付检查 checklist：颜色/字体/切图/标注缺口）", parameters: [idParam, designIdParam], responses: { "200": { description: "画板、图层、文字、颜色、评论、文件清单与交付检查结果" } } } },
        "/api/v1/projects/{id}/designs/{designId}/package": { get: { summary: "交付 ZIP", parameters: [idParam, designIdParam, { name: "files", in: "query", schema: { type: "string" }, description: "1 时打包原始文件，需要 download 权限" }, { name: "assets", in: "query", schema: { type: "string" }, description: "1 时打包 data URL 图层图片" }], responses: { "200": { description: "delivery.zip" }, "403": { description: "没有下载权限" } } } },
        "/api/v1/projects/{id}/designs/{designId}/slices": { post: { summary: "创建切图任务", parameters: [idParam, designIdParam], requestBody: { required: true, content: { "application/json": { schema: { type: "object", properties: { boardIndex: { type: "integer" }, mode: { type: "string", enum: ["board", "auto", "manual", "marked"], description: "marked 使用标注页标记的切图及各自倍率" }, renderMode: { type: "string", enum: ["auto", "plate", "full"], description: "auto 有底板就裁底板，没有就走 Headless；full 强制浏览器重绘" }, boxes: { type: "array", items: { type: "object", properties: { id: { type: "string" }, name: { type: "string" }, x: { type: "number" }, y: { type: "number" }, w: { type: "number" }, h: { type: "number" }, scales: { type: "array", items: { type: "number" } } } } }, scales: { type: "array", items: { type: "number" } } } } } } }, responses: { "200": { description: "全部命中缓存，直接返回 manifest" }, "202": { description: "任务已创建，轮询 job" }, "422": { description: "画板没有可用底板图片" }, "501": { description: "需要 Headless 渲染但没有可用浏览器" } } } },
        "/api/v1/slice-jobs/{jobId}": { get: { summary: "查询切图任务", parameters: [{ name: "jobId", in: "path", required: true, schema: { type: "string" } }], responses: { "200": { description: "任务状态与 manifest" } } } },
        "/api/v1/slice-jobs/{jobId}/download": { get: { summary: "下载切图 ZIP（需 download 权限）；as=base64 时返回 JSON，最多 8 MB", parameters: [{ name: "jobId", in: "path", required: true, schema: { type: "string" } }, { name: "as", in: "query", schema: { type: "string", enum: ["base64"] } }], responses: { "200": { description: "slices.zip 或 base64 JSON（含 contentPath）" }, "403": { description: "没有下载权限" }, "409": { description: "任务未完成或已过期" }, "413": { description: "as=base64 时压缩包超过 8 MB" } } } },
        "/api/v1/slice-jobs/{jobId}/slices/{sliceId}": { get: { summary: "下载单张切图（需 download 权限）；as=base64 时返回 JSON，最多 8 MB", parameters: [{ name: "jobId", in: "path", required: true, schema: { type: "string" } }, { name: "sliceId", in: "path", required: true, schema: { type: "string" } }, { name: "scale", in: "query", schema: { type: "number" } }, { name: "as", in: "query", schema: { type: "string", enum: ["base64"] } }], responses: { "200": { description: "PNG 或 base64 JSON（含 contentPath）" }, "403": { description: "没有下载权限" }, "413": { description: "as=base64 时切图超过 8 MB" } } } },
        "/api/v1/projects/{id}/slice-cache": { get: { summary: "切图缓存用量", parameters: [idParam], responses: { "200": { description: "文件数、字节数、上限" } } } },
        "/api/v1/projects/{id}/comments": {
          get: { summary: "评论：全部，或只看某个状态、某张设计稿上的；最早的在前面", parameters: [idParam, { name: "status", in: "query", schema: { type: "string", enum: ["open", "resolved", "approved"] } }, { name: "designId", in: "query", schema: { type: "string" } }], responses: { "200": { description: "评论列表，带状态、验收人和作者名" }, "400": { description: "status 无效" } } },
          post: { summary: "创建评论（需 write 权限）；项目成员会收到通知，Webhook 收到 comment.created", parameters: [idParam], requestBody: { required: true, content: { "application/json": { schema: { type: "object", required: ["body"], properties: { body: { type: "string" }, designId: { type: "string" }, parentId: { type: "string", description: "回复的评论" }, boardIndex: { type: "integer" }, x: { type: "number" }, y: { type: "number" }, mentions: { type: "array", items: { type: "string" }, description: "要 @ 的成员名字或账号" }, reviewerId: { type: "string", description: "验收人的用户 id；项目需开启评论验收" } } } } } }, responses: { "201": { description: "已创建" }, "400": { description: "内容为空、回复的评论不存在、验收未开启或验收人不在项目里" }, "403": { description: "没有写入权限" }, "404": { description: "设计稿不存在" } } }
        },
        "/api/v1/projects/{id}/comments/{commentId}": {
          get: { summary: "读取一条评论", parameters: [idParam, { name: "commentId", in: "path", required: true, schema: { type: "string" } }], responses: { "200": { description: "评论" }, "404": { description: "评论不存在" } } },
          patch: { summary: "修改评论（需 write 权限）", parameters: [idParam, { name: "commentId", in: "path", required: true, schema: { type: "string" } }], requestBody: { required: true, content: { "application/json": { schema: { type: "object", properties: { body: { type: "string", description: "只能改自己写的评论" }, status: { type: "string", enum: ["open", "resolved", "approved"] }, resolved: { type: "boolean", description: "status 的简写：true 为 resolved，false 为 open" }, reviewerId: { type: "string", description: "指定验收人，空字符串清除；项目需开启评论验收" } } } } } }, responses: { "200": { description: "修改后的评论" }, "400": { description: "没有要修改的内容、状态无效、评论验收未开启、验收人不在项目里" }, "403": { description: "没有写入权限；只能修改自己的评论；只有指定验收人或项目管理员可以通过" }, "404": { description: "评论不存在" } } }
        },
        "/api/v1/projects/{id}/designs/{designId}/versions": { get: { summary: "设计稿的历史版本", parameters: [idParam, designIdParam], responses: { "200": { description: "版本列表" } } } },
        "/api/v1/projects/{id}/designs/{designId}/versions/{versionNo}": { get: { summary: "读取一个历史版本", parameters: [idParam, designIdParam, { name: "versionNo", in: "path", required: true, schema: { type: "integer", minimum: 1 } }], responses: { "200": { description: "版本的元数据和完整设计稿" }, "404": { description: "版本不存在" } } } },
        "/api/v1/projects/{id}/designs/{designId}/versions/{versionNo}/restore": { post: { summary: "恢复一个历史版本（需 write 权限；当前版本先归档）", parameters: [idParam, designIdParam, { name: "versionNo", in: "path", required: true, schema: { type: "integer", minimum: 1 } }], responses: { "200": { description: "恢复后的设计稿" }, "403": { description: "没有写入权限" }, "404": { description: "版本不存在" } } } },
        "/api/v1/projects/{id}/share": {
          get: { summary: "项目分享设置（需 manage 权限）", parameters: [idParam], responses: { "200": { description: "分享设置；没有分享时为空" } } },
          post: { summary: "创建或修改项目分享链接（需 manage 权限）", parameters: [idParam], requestBody: { required: true, content: { "application/json": { schema: { type: "object", properties: { expiresInDays: { type: "integer" }, allowDownload: { type: "boolean" }, allowVersions: { type: "boolean" }, watermark: { type: "boolean" }, password: { type: "string" } } } } } }, responses: { "200": { description: "分享设置" }, "403": { description: "没有管理权限" } } },
          delete: { summary: "删除项目分享链接（需 manage 权限）", parameters: [idParam], responses: { "200": { description: "已删除" } } }
        },
        "/api/v1/projects/{id}/tokens": {
          get: { summary: "项目的 API Token（需 manage 权限）", parameters: [idParam], responses: { "200": { description: "Token 列表，不带令牌本身" } } },
          post: { summary: "创建项目 API Token（需 manage 权限）", parameters: [idParam], requestBody: { required: true, content: { "application/json": { schema: { type: "object", properties: { name: { type: "string" }, scopes: { type: "array", items: { type: "string", enum: ["read", "download", "write", "manage"] } }, expiresInDays: { type: "integer" } } } } } }, responses: { "201": { description: "record 和 token；token 只在这一刻出现" }, "403": { description: "没有管理权限，或要授予自己没有的权限" } } }
        },
        "/api/v1/projects/{id}/tokens/{tokenId}": { delete: { summary: "撤销项目 API Token（需 manage 权限）", parameters: [idParam, tokenIdParam], responses: { "200": { description: "已撤销" }, "404": { description: "Token 不存在" } } } },
        "/api/v1/projects/{id}/webhook": {
          get: { summary: "项目 Webhook（需 manage 权限）", parameters: [idParam], responses: { "200": { description: "Webhook 设置，不带密钥" } } },
          put: { summary: "创建或修改项目 Webhook（需 manage 权限）", parameters: [idParam], requestBody: { required: true, content: { "application/json": { schema: { type: "object", properties: { url: { type: "string" }, secret: { type: "string" }, events: { type: "array", items: { type: "string" } }, format: { type: "string", enum: ["generic", "feishu", "wecom", "dingtalk"] }, enabled: { type: "boolean" }, notifyFailures: { type: "boolean" } } } } } }, responses: { "200": { description: "Webhook 设置" }, "400": { description: "地址或格式无效" }, "403": { description: "没有管理权限" } } },
          delete: { summary: "删除项目 Webhook（需 manage 权限）", parameters: [idParam], responses: { "200": { description: "已删除" } } }
        },
        "/api/v1/projects/{id}/webhook/deliveries": {
          get: { summary: "Webhook 投递记录（需 manage 权限）", parameters: [idParam, { name: "limit", in: "query", schema: { type: "integer" } }, { name: "event", in: "query", schema: { type: "string" } }, { name: "ok", in: "query", schema: { type: "string", description: "1 或 0" } }], responses: { "200": { description: "投递记录" } } },
          delete: { summary: "清空 Webhook 投递记录（需 manage 权限）", parameters: [idParam], responses: { "200": { description: "{ ok, removed }" }, "403": { description: "没有管理权限" } } }
        },
        "/api/v1/projects/{id}/webhook/deliveries/{deliveryId}/resend": {
          post: { summary: "重发一条 Webhook 投递（需 manage 权限）", parameters: [idParam, { name: "deliveryId", in: "path", required: true, schema: { type: "string" } }], responses: { "200": { description: "{ result }" }, "403": { description: "没有管理权限" }, "404": { description: "投递记录不存在" } } }
        },
        "/api/v1/projects/{id}/webhook/test": { post: { summary: "发送一条 Webhook 测试（需 manage 权限）", parameters: [idParam], responses: { "200": { description: "投递结果" }, "409": { description: "没有配置 Webhook" } } } },
        "/api/v1/projects/{id}/files": {
          get: { summary: "原始文件列表", parameters: [idParam], responses: { "200": { description: "文件列表" } } },
          post: {
            summary: "上传文件（需 write 权限）：请求体是文件的字节（application/octet-stream，带 x-file-name 等 x-file-* 头，与页面相同），或者是 JSON——字节放在 contentBase64，或者给 url 让服务端自己去取（内网地址需要服务端开启 WEBHOOK_ALLOW_PRIVATE=1）。同一项目里相同的内容只保留一份",
            parameters: [idParam],
            requestBody: {
              required: true,
              content: {
                "application/octet-stream": { schema: { type: "string", format: "binary" } },
                "application/json": {
                  schema: {
                    type: "object",
                    properties: {
                      name: { type: "string" },
                      contentBase64: { type: "string" },
                      url: { type: "string" },
                      kind: { type: "string", description: "image、sketch、psd、figma、font、doc 等" },
                      boards: { type: "integer" },
                      meta: { type: "object", description: "页面保存的文件信息，例如各画板的名称和尺寸" }
                    }
                  }
                }
              }
            },
            responses: {
              "201": { description: "新文件" },
              "200": { description: "内容已存在：原有文件，带 duplicate: true" },
              "400": { description: "文件为空、contentBase64 无效、地址无效、不允许或取不到" },
              "403": { description: "没有写入权限" },
              "413": { description: "超过服务端上传上限" }
            }
          }
        },
        "/api/v1/projects/{id}/files/{fileId}": {
          get: { summary: "一个文件的记录：名称、大小、哈希、contentPath", parameters: [idParam, fileIdParam], responses: { "200": { description: "文件" }, "404": { description: "文件不存在" } } },
          delete: { summary: "从项目里删除文件（需 manage 权限）；内容没有别的文件在用时一并删除", parameters: [idParam, fileIdParam], responses: { "200": { description: "已删除，带 removedBlob" }, "403": { description: "没有管理权限" }, "404": { description: "文件不存在" } } }
        },
        "/api/v1/projects/{id}/files/{fileId}/content": {
          get: {
            summary: "下载原始文件（需 download 权限）；as=base64 时返回 JSON，字节放在 contentBase64，最多 8 MB",
            parameters: [idParam, fileIdParam, { name: "as", in: "query", schema: { type: "string", enum: ["base64"] } }],
            responses: { "200": { description: "文件内容" }, "403": { description: "没有下载权限" }, "413": { description: "as=base64 时文件超过 8 MB" } }
          }
        },
        "/api/v1/components": {
          get: { summary: "组件库：从设计稿挖掘的候选（含 ignored / confirmed 状态）、团队合并的组件分组与统计（账号级 Token）；按团队隔离，分页返回（默认 50，最大 200）", parameters: [query("teamId", "不填为账号能打开的全部项目所在的团队范围"), query("q", "按候选名称或 key 不区分大小写过滤"), query("limit", "每页候选数，默认 50，最大 200"), query("offset", "跳过的候选数，默认 0")], responses: { "200": { description: "候选、total/limit/offset/hasMore、分组、统计、项目与缓存状态" }, "403": { description: "Token 属于某个项目" } } }
        },
        "/api/v1/components/preview/{key}": {
          get: { summary: "组件候选的真实像素预览 PNG；as=base64 时返回 JSON（contentBase64）", parameters: [{ name: "key", in: "path", required: true, schema: { type: "string" } }, query("teamId"), { name: "as", in: "query", schema: { type: "string", enum: ["base64"] } }], responses: { "200": { description: "PNG 或 base64 JSON" }, "400": { description: "候选 key 或结构哈希无效" }, "404": { description: "候选不存在、没有来源或预览不存在" }, "502": { description: "渲染失败" }, "504": { description: "渲染超时" } } }
        },
        "/api/v1/components/feedback": {
          post: { summary: "忽略或恢复一个组件候选（只影响 Token 所属账号；需 write 权限）", requestBody: json({ type: "object", required: ["key"], properties: { key: { type: "string" }, ignored: { type: "boolean", description: "默认 true" } } }), responses: { "200": { description: "{ ok, key, ignored }" }, "400": { description: "候选 key 无效" }, "403": { description: "Token 属于某个项目或没有 write 权限" } } }
        },
        "/api/v1/components/confirm": {
          post: { summary: "确认或取消确认组件候选进入团队组件库（需 write 权限；访客不可编辑，团队角色受限）", requestBody: json({ type: "object", required: ["key"], properties: { key: { type: "string" }, confirmed: { type: "boolean", description: "默认 true" }, teamId: { type: "string" } } }), responses: { "200": { description: "{ ok, key, confirmed }" }, "400": { description: "候选 key 无效" }, "403": { description: "没有组件库编辑权限或没有 write 权限" } } }
        },
        "/api/v1/components/groups": {
          post: { summary: "把多个组件候选合并为一个团队组件分组（需 write 权限；1–50 个候选）", requestBody: json({ type: "object", required: ["keys"], properties: { keys: { type: "array", items: { type: "string" } }, name: { type: "string" }, teamId: { type: "string" } } }), responses: { "200": { description: "{ ok, group }" }, "400": { description: "没有有效候选、超过 50 个，或没有编辑权限" }, "403": { description: "没有组件库编辑权限或没有 write 权限" } } }
        },
        "/api/v1/components/groups/suggested": {
          post: { summary: "把同名同尺寸的候选建议保存为团队分组（需 write 权限）", requestBody: json({ type: "object", properties: { confidence: { type: "string", enum: ["high", "medium", "all"] }, teamId: { type: "string" } } }), responses: { "200": { description: "{ ok, applied, suggestions }" }, "403": { description: "没有组件库编辑权限或没有 write 权限" }, "409": { description: "组件库尚未扫描" } } }
        },
        "/api/v1/components/groups/{key}": {
          delete: { summary: "拆分（删除）团队组件分组（需 write 权限）", parameters: [{ name: "key", in: "path", required: true, schema: { type: "string" } }, query("teamId")], responses: { "200": { description: "{ ok, key }" }, "400": { description: "分组 key 无效" }, "403": { description: "没有组件库编辑权限或没有 write 权限" } } }
        },
        "/api/v1/components/usage": {
          get: { summary: "组件库覆盖率与使用情况：已确认组件、使用来源与分组、已映射/未映射、按使用次数加权的覆盖率、未关联的 Code Map（账号级 Token）；可按项目或设计稿限定范围", parameters: [query("teamId"), query("projectId", "只统计这个项目的设计稿与组件"), query("designId", "只统计这个设计稿的组件（可同时传 projectId）")], responses: { "200": { description: "{ summary, components, groups, unmapped, orphanCodeMaps, projects, stats, filters }" }, "403": { description: "Token 属于某个项目" } } }
        },
        "/api/v1/components/code-maps": {
          get: { summary: "组件到代码的映射（含生成的 Code Connect 文件；账号级 Token）；分页返回（默认 50，最大 200）", parameters: [query("teamId"), query("q", "按组件名或结构哈希不区分大小写过滤"), query("limit", "每页映射数，默认 50，最大 200"), query("offset", "跳过的映射数，默认 0")], responses: { "200": { description: "{ maps, canEdit, shared, total, limit, offset, hasMore }" }, "403": { description: "Token 属于某个项目" } } }
        },
        "/api/v1/components/code-maps/export": {
          get: { summary: "导出全部 Code Connect 文件与映射清单 ZIP（账号级 Token）", parameters: [query("teamId")], responses: { "200": { description: "code-connect.zip" }, "403": { description: "Token 属于某个项目" } } }
        },
        "/api/v1/components/code-maps/{structureHash}": {
          put: { summary: "创建或更新组件代码映射（需 write 权限）；自动生成 React / Vue 的 Code Connect 文件，可用 codeConnect 覆盖", parameters: [{ name: "structureHash", in: "path", required: true, schema: { type: "string" } }], requestBody: json({ type: "object", properties: { map: { type: "object" }, codeConnect: { type: "object", properties: { react: { type: "string" }, vue: { type: "string" } } }, teamId: { type: "string" } } }), responses: { "200": { description: "{ ok, map }" }, "400": { description: "结构哈希或映射无效，或 Code Connect 文件过大" }, "403": { description: "没有组件库编辑权限或没有 write 权限" } } },
          delete: { summary: "删除组件代码映射（需 write 权限）", parameters: [{ name: "structureHash", in: "path", required: true, schema: { type: "string" } }, query("teamId")], responses: { "200": { description: "{ ok }" }, "400": { description: "结构哈希无效" }, "403": { description: "没有组件库编辑权限或没有 write 权限" }, "404": { description: "组件映射不存在" } } }
        },
        "/api/v1/components/code-maps/import": {
          post: { summary: "解析 Code Connect 文件（最多 20 个，只解析不保存；需 write 权限）", requestBody: json({ type: "object", required: ["files"], properties: { files: { type: "array", items: { type: "object", properties: { name: { type: "string" }, text: { type: "string" } } } } } }), responses: { "200": { description: "{ parsed, unparsed, errors }" }, "400": { description: "没有文件" } } }
        },
        "/api/v1/notifications": {
          get: { summary: "账号的通知：最近 50 条与未读数（账号级 Token）", responses: { "200": { description: "{ notifications, unread }" }, "403": { description: "Token 属于某个项目" } } }
        },
        "/api/v1/notifications/read": {
          post: { summary: "把通知标为已读（账号级 Token，需 write 权限）；不给 ids 时全部标为已读", requestBody: json({ type: "object", properties: { ids: { type: "array", items: { type: "string" }, description: "要标记的通知 id；不填为全部" } } }), responses: { "200": { description: "{ ok, changed, unread }" }, "403": { description: "Token 属于某个项目或没有 write 权限" } } }
        },
        "/api/v1/teams": {
          get: { summary: "账号所在的团队及自己的角色（账号级 Token）", responses: { "200": { description: "团队列表" }, "403": { description: "Token 属于某个项目" } } },
          post: { summary: "新建团队（账号级 Token，需 team 权限）；创建者成为所有者", requestBody: json({ type: "object", required: ["name"], properties: { name: { type: "string" } } }), responses: { "201": { description: "新团队" }, "400": { description: "名称为空" }, "403": { description: "Token 属于某个项目或没有 team 权限" } } }
        },
        "/api/v1/teams/{teamId}": {
          get: { summary: "团队详情：名称、所有者、加入审批、席位上限与自己的角色（账号级 Token）", parameters: [teamIdParam], responses: { "200": { description: "团队" }, "404": { description: "团队不存在或没有权限" } } },
          patch: { summary: "修改团队（账号级 Token，需 team 权限）：名称与加入审批；传 ownerId 时移交所有者（仅所有者）", parameters: [teamIdParam], requestBody: json({ type: "object", properties: { name: { type: "string" }, joinApproval: { type: "boolean" }, ownerId: { type: "string", description: "新所有者的用户 id；仅所有者可移交" } } }), responses: { "200": { description: "修改后的团队，或移交后的 { ok, ownerId }" }, "400": { description: "名称为空" }, "403": { description: "权限不足或不是所有者" }, "404": { description: "团队或成员不存在" }, "409": { description: "目标已经是所有者" } } }
        },
        "/api/v1/teams/{teamId}/members": {
          get: { summary: "团队成员、角色、最后在线时间与所属用户组（账号级 Token）", parameters: [teamIdParam], responses: { "200": { description: "成员列表" }, "404": { description: "团队不存在或没有权限" } } },
          post: { summary: "邀请或添加成员（账号级 Token，需 team 权限）；已有账号直接加入，未知账号留下待接受邀请", parameters: [teamIdParam], requestBody: json({ type: "object", required: ["account"], properties: { account: { type: "string", description: "邮箱、手机号或账号" }, role: { type: "string", enum: ["admin", "member", "viewer"] } } }), responses: { "201": { description: "{ member } 或 { invite }" }, "400": { description: "账号或角色无效" }, "403": { description: "权限不足" }, "404": { description: "团队不存在或没有权限" }, "409": { description: "已经是成员或已经邀请过" } } }
        },
        "/api/v1/teams/{teamId}/members/{userId}": {
          patch: { summary: "修改成员角色（账号级 Token，需 team 权限；管理员只能改权限比自己低的成员）", parameters: [teamIdParam, userIdParam], requestBody: json({ type: "object", required: ["role"], properties: { role: { type: "string", enum: ["admin", "member", "viewer"] } } }), responses: { "200": { description: "已修改" }, "400": { description: "角色无效" }, "403": { description: "权限不足或不能修改所有者" }, "404": { description: "成员不在团队里" } } },
          delete: { summary: "移除成员（账号级 Token，需 team 权限）；最后一位所有者不可移除", parameters: [teamIdParam, userIdParam], responses: { "200": { description: "已移除" }, "403": { description: "权限不足或不能移除所有者" }, "404": { description: "成员不在团队里" }, "409": { description: "团队至少要有 1 位所有者" } } }
        },
        "/api/v1/teams/{teamId}/members/{userId}/groups": {
          put: { summary: "设置成员所属用户组（账号级 Token，需 team 权限）；整组替换", parameters: [teamIdParam, userIdParam], requestBody: json({ type: "object", properties: { groupIds: { type: "array", items: { type: "string" } } } }), responses: { "200": { description: "已应用的用户组 id" }, "403": { description: "权限不足" }, "404": { description: "成员不在团队里" } } }
        },
        "/api/v1/teams/{teamId}/groups": {
          get: { summary: "团队用户组及成员数（账号级 Token）", parameters: [teamIdParam], responses: { "200": { description: "用户组列表" } } },
          post: { summary: "新建用户组（账号级 Token，需 team 权限）", parameters: [teamIdParam], requestBody: json({ type: "object", required: ["name"], properties: { name: { type: "string" } } }), responses: { "201": { description: "新用户组" }, "400": { description: "名称为空" }, "403": { description: "权限不足" }, "409": { description: "已经有同名用户组" } } }
        },
        "/api/v1/teams/{teamId}/groups/{groupId}": {
          patch: { summary: "重命名用户组（账号级 Token，需 team 权限）", parameters: [teamIdParam, groupIdParam], requestBody: json({ type: "object", required: ["name"], properties: { name: { type: "string" } } }), responses: { "200": { description: "已重命名" }, "400": { description: "名称为空" }, "403": { description: "权限不足" }, "404": { description: "用户组不存在" } } },
          delete: { summary: "删除用户组（账号级 Token，需 team 权限）", parameters: [teamIdParam, groupIdParam], responses: { "200": { description: "已删除" }, "403": { description: "权限不足" }, "404": { description: "用户组不存在" } } }
        },
        "/api/v1/teams/{teamId}/invites": {
          get: { summary: "待接受的成员邀请（账号级 Token，需 team 权限，且为管理员）", parameters: [teamIdParam], responses: { "200": { description: "邀请列表" }, "403": { description: "权限不足或没有 team 权限" } } }
        },
        "/api/v1/teams/{teamId}/invites/{inviteId}": {
          delete: { summary: "撤销邀请（账号级 Token，需 team 权限）", parameters: [teamIdParam, inviteIdParam], responses: { "200": { description: "已撤销" }, "403": { description: "权限不足" } } }
        },
        "/api/v1/teams/{teamId}/join": {
          post: { summary: "加入团队（账号级 Token，需 team 权限）；开启加入审批时提交申请，否则直接加入", parameters: [teamIdParam], responses: { "200": { description: "已加入或已有待处理申请" }, "201": { description: "已提交加入申请" }, "403": { description: "权限不足" }, "404": { description: "团队不存在" } } }
        },
        "/api/v1/teams/{teamId}/join-links": {
          get: { summary: "团队加入链接（账号级 Token，需 team 权限，且为管理员）", parameters: [teamIdParam], responses: { "200": { description: "链接列表，含 active" }, "403": { description: "权限不足或没有 team 权限" } } },
          post: { summary: "创建加入链接（账号级 Token，需 team 权限）", parameters: [teamIdParam], requestBody: json({ type: "object", properties: { role: { type: "string", enum: ["viewer", "member"] }, expiresInDays: { type: "integer", minimum: 1, maximum: 30, description: "默认 7 天" } } }), responses: { "201": { description: "新链接，含 token" }, "403": { description: "权限不足" } } }
        },
        "/api/v1/teams/{teamId}/join-links/{linkId}": {
          delete: { summary: "撤销加入链接（账号级 Token，需 team 权限）", parameters: [teamIdParam, linkIdParam], responses: { "200": { description: "已撤销" }, "403": { description: "权限不足" } } }
        },
        "/api/v1/join/{token}": {
          get: { summary: "预览加入链接（公开，无需登录）", security: [], parameters: [joinTokenParam], responses: { "200": { description: "团队名称、链接角色、是否需要审批与过期时间" }, "404": { description: "链接已失效或团队不存在" } } },
          post: { summary: "接受加入链接（账号级 Token，需 team 权限）；开启审批或席位已满时的结果见返回", parameters: [joinTokenParam], responses: { "200": { description: "已加入或已有待处理申请" }, "201": { description: "已提交加入申请" }, "401": { description: "Token 无效" }, "403": { description: "没有 team 权限或团队席位已满" }, "404": { description: "链接已失效或团队不存在" } } }
        },
        "/api/v1/teams/{teamId}/requests": {
          get: { summary: "加入申请（账号级 Token，需 team 权限，且为管理员）；默认 status=pending", parameters: [teamIdParam, query("status", "pending、approved、rejected 等")], responses: { "200": { description: "申请列表" }, "403": { description: "权限不足或没有 team 权限" } } }
        },
        "/api/v1/teams/{teamId}/requests/{requestId}/approve": {
          post: { summary: "通过加入申请（账号级 Token，需 team 权限；通过后成为 member）", parameters: [teamIdParam, requestIdParam], responses: { "200": { description: "已通过" }, "403": { description: "权限不足" }, "404": { description: "申请不存在" }, "409": { description: "申请已经处理过" } } }
        },
        "/api/v1/teams/{teamId}/requests/{requestId}/reject": {
          post: { summary: "拒绝加入申请（账号级 Token，需 team 权限）", parameters: [teamIdParam, requestIdParam], responses: { "200": { description: "已拒绝" }, "403": { description: "权限不足" }, "404": { description: "申请不存在" }, "409": { description: "申请已经处理过" } } }
        },
        "/api/v1/teams/{teamId}/access": {
          get: { summary: "项目访问矩阵：团队成员与各项目的成员角色（账号级 Token，需 team 权限，且为管理员）", parameters: [teamIdParam], responses: { "200": { description: "成员与项目访问" }, "403": { description: "权限不足或没有 team 权限" } } }
        },
        "/api/v1/teams/{teamId}/audit": {
          get: { summary: "团队跨项目审计（账号级 Token，需 team 权限，且为管理员）；可按 actor、kind、project、from、to 过滤", parameters: [teamIdParam, query("actor"), query("kind"), query("project"), query("from"), query("to"), query("limit", "默认 50，最大 500"), query("offset")], responses: { "200": { description: "事件、可选的成员与项目、总数与分页" }, "403": { description: "权限不足或没有 team 权限" } } }
        }
      }
    });
  });

  app.get("/api/v1/docs", async (_req, reply) => {
    return reply.type("text/html; charset=utf-8").send(`<!doctype html>
<html lang="zh-CN"><meta charset="utf-8"><title>蓝兔 API</title>
<style>body{font:14px/1.7 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;max-width:900px;margin:40px auto;padding:0 20px;color:#1f2126}code{background:#f3f5f9;padding:2px 5px;border-radius:4px}a{color:#2878ff}li{margin:6px 0}</style>
<h1>蓝兔 API</h1><p>Token 在项目设置 → 开发者创建。OpenAPI 文件：<a href="/api/v1/openapi.json"><code>/api/v1/openapi.json</code></a></p>
<ul>
<li><code>GET /api/v1/token</code></li>
<li><code>GET /api/v1/projects</code></li>
<li><code>GET /api/v1/projects/:id</code></li>
<li><code>GET /api/v1/projects/:id/designs</code></li>
<li><code>POST /api/v1/projects/:id/designs</code>（导入/覆盖设计稿，需 write 权限）</li>
<li><code>GET|DELETE /api/v1/projects/:id/designs/:designId</code>（删除需 write 权限）</li>
<li><code>GET /api/v1/projects/:id/audit</code>（项目管理员）</li>
<li><code>GET /api/v1/projects/:id/designs/:designId/context?maxTokens=4000&amp;resources=boards,text,tokens,comments</code>（Agent 精简上下文）</li>
<li><code>GET /api/v1/projects/:id/designs/:designId/changes?from=1&amp;to=current</code>（语义 diff）</li>
<li><code>GET /api/v1/projects/:id/designs/:designId/render?boardIndex=0</code>、<code>…/render?boardIndex=0&amp;layerIndex=2&amp;scale=2</code>（整板或图层/区域裁剪渲染）、<code>POST …/verify</code>（截图对比，保存验证历史与差异高亮图，返回图层级 diffLayers）</li>
<li><code>GET /api/v1/projects/:id/designs/:designId/qa?format=json|markdown|csv</code>（规则化设计 QA：对比度、触控尺寸、文字溢出、样式一致性）</li>
<li><code>GET …/designs/:designId/verifications</code>、<code>GET /api/v1/projects/:id/verifications/:verificationId</code>、<code>GET …/verifications/:verificationId/images/:kind?x=…&amp;y=…&amp;w=…&amp;h=…</code>（验证历史、图片与裁剪）</li>
<li><code>GET /api/v1/resources/export?format=dtcg|css|tailwind|tailwind4|json</code>、<code>GET /api/v1/projects/:id/design-tokens/export?prefix=</code>（导出设计 token，项目级会应用别名）</li>
<li><code>POST /api/v1/projects/:id/design-tokens/drift</code>（Token 漂移检测）、<code>GET|PUT /api/v1/projects/:id/design-tokens/aliases</code>（Token 别名）</li>
<li><code>GET /api/v1/components/usage</code>（组件覆盖率）</li>
<li><code>GET /api/v1/projects/:id/designs/:designId/delivery</code></li>
<li><code>GET /api/v1/projects/:id/designs/:designId/package?files=1&amp;assets=1</code>（ZIP）</li>
<li><code>POST /api/v1/projects/:id/designs/:designId/slices</code>（创建切图任务）</li>
<li><code>GET /api/v1/slice-jobs/:jobId</code></li>
<li><code>GET /api/v1/slice-jobs/:jobId/download</code>（ZIP，需 download 权限）</li>
<li><code>GET /api/v1/slice-jobs/:jobId/slices/:sliceId?scale=2</code>（单张 PNG，需 download 权限）</li>
<li><code>GET /api/v1/projects/:id/comments?status=open&amp;designId=…</code></li>
<li><code>POST /api/v1/projects/:id/comments</code>（创建评论，需 write 权限）</li>
<li><code>GET /api/v1/projects/:id/comments/:commentId</code></li>
<li><code>PATCH /api/v1/projects/:id/comments/:commentId</code>（改内容、解决 / 重开 / 通过、指定验收人，需 write 权限）</li>
<li><code>GET /api/v1/projects/:id/designs/:designId/versions</code> 和 <code>…/versions/:versionNo</code></li>
<li><code>POST /api/v1/projects/:id/designs/:designId/versions/:versionNo/restore</code>（需 write 权限）</li>
<li><code>GET|POST|DELETE /api/v1/projects/:id/share</code>（需 manage 权限）</li>
<li><code>GET|POST /api/v1/projects/:id/tokens</code>、<code>DELETE …/tokens/:tokenId</code>（需 manage 权限）</li>
<li><code>GET|PUT|DELETE /api/v1/projects/:id/webhook</code>、<code>GET|DELETE …/webhook/deliveries</code>、<code>POST …/webhook/deliveries/:deliveryId/resend</code>、<code>POST …/webhook/test</code>（需 manage 权限）</li>
<li><code>GET|POST /api/v1/projects/:id/files</code>（上传需 write 权限：字节流或 JSON 的 contentBase64 / url）</li>
<li><code>GET|DELETE /api/v1/projects/:id/files/:fileId</code>（删除需 manage 权限）、<code>GET …/content?as=base64</code>（需 download 权限）</li>
<li><code>GET /api/v1/components</code>、<code>GET …/components/preview/:key</code>、<code>POST …/components/feedback|confirm|groups|groups/suggested</code>、<code>DELETE …/components/groups/:key</code>（账号级 Token；改动需 write 权限，团队角色受限）</li>
<li><code>GET …/components/code-maps</code>、<code>GET …/code-maps/export</code>、<code>PUT|DELETE …/code-maps/:structureHash</code>、<code>POST …/code-maps/import</code>（账号级 Token；改动需 write 权限）</li>
<li><code>GET|POST /api/v1/projects/:id/members</code>、<code>POST …/members/batch|remove</code>、<code>PATCH|DELETE …/members/:userId</code>（管理需 manage 权限；自己离开需 write 或 manage 权限）</li>
<li><code>GET /api/v1/notifications</code>、<code>POST /api/v1/notifications/read</code>（账号级 Token；标记已读需 write 权限）</li>
<li><code>GET|POST /api/v1/teams</code>（账号级 Token；新建需 team 权限）</li>
<li><code>GET|PATCH /api/v1/teams/:teamId</code>（修改与移交所有者需 team 权限）</li>
<li><code>GET|POST /api/v1/teams/:teamId/members</code>、<code>PATCH|DELETE …/members/:userId</code>、<code>PUT …/members/:userId/groups</code>（写需 team 权限）</li>
<li><code>GET|POST /api/v1/teams/:teamId/groups</code>、<code>PATCH|DELETE …/groups/:groupId</code>（写需 team 权限）</li>
<li><code>GET /api/v1/teams/:teamId/invites</code>、<code>DELETE …/invites/:inviteId</code>（需 team 权限）</li>
<li><code>GET|POST /api/v1/teams/:teamId/join-links</code>、<code>DELETE …/join-links/:linkId</code>（读/写需 team 权限）</li>
<li><code>GET /api/v1/join/:token</code>（公开预览）、<code>POST /api/v1/join/:token</code>（接受，需 team 权限）</li>
<li><code>POST /api/v1/teams/:teamId/join</code>（加入或申请，需 team 权限）</li>
<li><code>GET /api/v1/teams/:teamId/requests</code>、<code>POST …/requests/:requestId/approve|reject</code>（读/写需 team 权限）</li>
<li><code>GET /api/v1/teams/:teamId/access</code>、<code>GET /api/v1/teams/:teamId/audit</code>（需 team 权限的管理员）</li>
</ul>
<p>切图默认优先裁底板；纯矢量画板加 <code>renderMode: "full"</code> 走 Headless 渲染。</p>
<p>CLI 用法见项目里的 <code>CLI.md</code>。</p></html>`);
  });
}
