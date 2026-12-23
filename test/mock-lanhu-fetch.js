/* Preloaded into the test server: answers Lanhu's API and CDN from fixtures. */
const fs = require("fs");

const record = process.env.LANHU_MOCK_LOG || "";
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64"
);

function json(body) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
}

const realFetch = globalThis.fetch;

async function answer(input, init) {
  const url = String(input);
  const headers = (init && init.headers) || {};
  const cookie = headers.Cookie || headers.cookie || "";
  if (record) {
    fs.appendFileSync(record, JSON.stringify({
      url: url.split("?")[0],
      process: /x-oss-process=/.test(url),
      cookie: cookie ? "present" : "none"
    }) + "\n");
  }
  if (url.indexOf("https://lanhuapp.com/api/account/user_teams") === 0) {
    return json({
      code: "00000",
      result: [
        { team_id: "t-1", team_name: "Mock 蓝湖团队", role: "owner", member_num: 3 }
      ]
    });
  }
  if (url.indexOf("https://lanhuapp.com/workbench/api/workbench/abstractfile/list") === 0) {
    const body = init && init.body ? JSON.parse(String(init.body)) : {};
    const fid = String(body.fid || "all");
    const pageNo = Number(body.pageNo || 1);
    if (body.tenantId === "page-team" && fid === "all") {
      const rows = pageNo === 1
        ? Array.from({ length: 100 }, (_, index) => ({ sourceType: "dc_prj", sourceId: "page-" + index, sourceName: "分页项目 " + index }))
        : [{ sourceType: "dc_prj", sourceId: "page-100", sourceName: "分页项目 100" }];
      return json({ code: "00000", result: { list: rows, total: 101 } });
    }
    if (fid === "f-1") {
      return json({
        code: "00000",
        result: { list: [
          { sourceType: "dc_prj", sourceId: "p-2", sourceName: "子文件夹项目", sourceThumbnail: "https://cdn.lanhuapp.com/cover.png", updateTime: "2026-11-21" }
        ], total: 1 }
      });
    }
    return json({
      code: "00000",
      result: { list: [
        { sourceType: "dc_prj", sourceId: "p-1", sourceName: "Mock 蓝湖项目", sourceThumbnail: "https://cdn.lanhuapp.com/cover.png", updateTime: "2026-11-20" },
        { sourceType: "folder", sourceId: "f-1", sourceName: "文件夹" }
      ], total: 2 }
    });
  }
  /* Lanhu sends its names HTML-escaped ("制品&amp;心愿单", "搜索&#x2F;粮坑-活动"), and the
     image ids of a group are not in the order of the project-wide image list. */
  if (url.indexOf("https://lanhuapp.com/api/project/images") === 0) {
    const projectId = new URL(url).searchParams.get("project_id");
    if (projectId === "p-big") {
      return json({
        code: "00000",
        data: {
          name: "大项目",
          images: Array.from({ length: 600 }, (_, index) => ({
            id: 1000 + index, name: "画板 " + index, width: 375, height: 812, url: "https://cdn.lanhuapp.com/cover.png"
          }))
        }
      });
    }
    return json({
      code: "00000",
      data: {
        name: "Mock &amp; 蓝湖项目",
        images: [
          { id: 11, name: "搜索&#x2F;首页", width: 375, height: 812, url: "https://cdn.lanhuapp.com/cover.png", update_time: "2026-11-20" },
          { id: 12, name: "详情&apos;s", width: 375, height: 667, url: "https://cdn.lanhuapp.com/cover.png" },
          { id: 13, name: "未分组页面", width: 375, height: 667, url: "https://cdn.lanhuapp.com/cover.png" }
        ]
      }
    });
  }
  if (url.indexOf("https://lanhuapp.com/api/project/project_sectors") === 0) {
    return json({
      code: "00000",
      data: {
        order_type: "name",
        sectors: [
          { id: "sec-root", name: "基础&amp;页面", parent_id: null, order: 1, images: [12, 11] },
          { id: "sec-child", name: "详情页", parent_id: "sec-root", order: 1, images: [12] }
        ]
      }
    });
  }
  if (url.indexOf("https://lanhuapp.com/api/project/image") === 0) {
    return json({
      code: "00000",
      result: { versions: [{ json_url: "https://cdn.lanhuapp.com/schema.json" }] }
    });
  }
  if (url.indexOf("https://cdn.lanhuapp.com/schema.json") === 0) {
    return json({
      meta: { device: "iOS @2x" },
      artboard: {
        frame: { left: 0, top: 0, width: 750, height: 1624 },
        layers: [{
          name: "标题", type: "textLayer",
          frame: { left: 30, top: 80, width: 300, height: 44 },
          text: {
            value: "蓝湖标题",
            style: {
              color: { value: "rgba(31,33,38,1)" },
              font: { name: "PingFang SC", size: 22, fontWeight: 600, lineHeight: { value: 30 } }
            }
          }
        }]
      }
    });
  }
  if (url.indexOf("https://cdn.lanhuapp.com/cover.png") === 0 || url.indexOf("http://cdn.lanhuapp.com/cover.png") === 0) {
    return new Response(png, { status: 200, headers: { "content-type": "image/png" } });
  }
  /* A CDN address that leads somewhere else: to a host inside the server's own
     network, to the same picture over plain http, or to another allowed address. */
  if (url.indexOf("https://cdn.lanhuapp.com/redirect.png") === 0) {
    return new Response(null, { status: 302, headers: { location: "http://169.254.169.254/latest/meta-data/" } });
  }
  if (url.indexOf("http://169.254.169.254/latest/meta-data/") === 0) {
    return new Response("instance-metadata", { status: 200, headers: { "content-type": "text/plain" } });
  }
  if (url.indexOf("https://cdn.lanhuapp.com/down.png") === 0) {
    return new Response(null, { status: 302, headers: { location: "http://cdn.lanhuapp.com/cover.png" } });
  }
  if (url.indexOf("https://cdn.lanhuapp.com/moved.png") === 0) {
    return new Response(null, { status: 302, headers: { location: "https://cdn.lanhuapp.com/cover.png" } });
  }
  return realFetch(input, init);
}

/* Like the real fetch: a redirect is followed for a caller that did not say
   `redirect: "manual"`, and every hop of it is written to the log. */
globalThis.fetch = async function (input, init) {
  const response = await answer(input, init);
  const status = response.status;
  if ((status === 301 || status === 302 || status === 303 || status === 307 || status === 308) &&
    !(init && init.redirect === "manual")) {
    const location = response.headers.get("location");
    if (location) return globalThis.fetch(location, init);
  }
  return response;
};
