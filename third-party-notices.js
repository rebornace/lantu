/* Writes THIRD-PARTY-NOTICES.md: the runtime dependencies, the libraries that
   are bundled into the browser scripts (with their whole licence text, because
   a bundle does not carry the licence files), and the third-party files that
   are kept in the repository. Run `npm run notices` after a dependency changes. */
const fs = require("fs");
const path = require("path");
const esbuild = require("esbuild");

const root = __dirname;
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

/* Every package that ends up inside dist/vendor, read the way build.js bundles
   them (the entry list is taken from build.js so the two cannot drift). */
async function bundledPackages() {
  const entries = [];
  read("build.js").replace(/\["(src\/[^"]+\.js)", "(vendor\/[^"]+\.js)"\]/g, (line, entry) => { entries.push(entry); return line; });
  if (!entries.length) throw new Error("no bundle entries found in build.js");
  const names = new Set();
  for (const entry of entries) {
    const result = await esbuild.build({
      entryPoints: [path.join(root, entry)],
      bundle: true,
      write: false,
      metafile: true,
      format: "iife",
      platform: "browser",
      alias: { "kiwi-schema": path.join(root, "src", "kiwi-safe.js") },
      logLevel: "silent"
    });
    for (const input of Object.keys(result.metafile.inputs)) {
      const match = /node_modules[\\/]((?:@[^\\/]+[\\/])?[^\\/]+)/.exec(input);
      if (match) names.add(match[1].replace(/\\/g, "/"));
    }
  }
  return Array.from(names).sort();
}

/* A package's licence text: the licence file in the package, or the copy kept
   in licenses/ for a package that ships without one. */
function packageOf(name) {
  const dir = path.join(root, "node_modules", ...name.split("/"));
  const meta = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
  let text = "";
  for (const entry of fs.readdirSync(dir)) {
    if (/^(licen[cs]e|copying|notice)(\.[a-z]+)?$/i.test(entry) && fs.statSync(path.join(dir, entry)).isFile()) {
      text = fs.readFileSync(path.join(dir, entry), "utf8");
      break;
    }
  }
  if (!text) {
    const kept = path.join(root, "licenses", name + ".txt");
    if (fs.existsSync(kept)) text = fs.readFileSync(kept, "utf8");
  }
  return {
    name,
    version: meta.version || "",
    license: typeof meta.license === "string" ? meta.license : JSON.stringify(meta.license || ""),
    source: String((meta.repository && (meta.repository.url || meta.repository)) || meta.homepage || "")
      .replace(/^git\+/, "").replace(/^git:\/\//, "https://").replace(/^github:/, "https://github.com/")
      .replace(/^([\w.-]+\/[\w.-]+)$/, "https://github.com/$1").replace(/\.git$/, ""),
    text
  };
}

/* The native libraries a dependency brings along, which its own licence line
   does not show. Their versions are read from the lockfile and from the
   source, so that they follow an update. */
function nativeLibraries() {
  const lock = JSON.parse(read("package-lock.json"));
  const libvips = Array.from(new Set(Object.entries(lock.packages)
    .filter(([name]) => /^node_modules\/@img\/sharp-libvips-/.test(name))
    .map(([, item]) => item.version))).sort();
  const sqlite = /#define SQLITE_VERSION\s+"([^"]+)"/.exec(read(path.join("node_modules", "better-sqlite3", "deps", "sqlite3", "sqlite3.c")));
  return [
    "- `sharp`（Apache-2.0）在运行时加载预编译的 **libvips** 和它依赖的库；它们在各平台的 `@img/sharp-libvips-*` 包里（当前 " +
      libvips.join(" / ") + "），随 `sharp` 按平台安装，Docker 镜像里也是这样。这些包以 **LGPL-3.0-or-later** 声明：libvips、glib、" +
      "librsvg、libheif、pango 等按 LGPLv3 使用，其余是 MIT、BSD 一类，逐个库的许可见包内的 `README.md`。蓝兔只通过 `sharp` 的 " +
      "JavaScript 接口使用它们，不修改，也不把它们编进自己的代码：它们是随 npm 包原样分发的动态库，可以换成自己编译的版本" +
      "（安装 `sharp` 时设 `SHARP_FORCE_GLOBAL_LIBVIPS=1`，用系统里 `pkg-config` 找得到的 libvips）。libvips 的源码见 " +
      "<https://github.com/libvips/libvips>，预编译包的构建脚本和各依赖库的版本见 <https://github.com/lovell/sharp-libvips>。",
    "- `better-sqlite3`（MIT）编进了 **SQLite** 的合并源码（当前 " + (sqlite ? sqlite[1] : "版本未知") + "）。SQLite 的作者放弃了对源码的版权，" +
      "见源码开头的说明和 <https://www.sqlite.org/copyright.html>。"
  ];
}

async function main() {
  const pkg = JSON.parse(read("package.json"));
  const bundled = (await bundledPackages()).map(packageOf);
  const withoutText = bundled.filter((item) => !item.text);
  if (withoutText.length) throw new Error("no licence file in the package or in licenses/: " + withoutText.map((item) => item.name).join(", "));

  const reference = JSON.parse(read(path.join("test", "real", "package", "package.json")));
  const rows = Object.keys(pkg.dependencies).sort().map((name) => {
    const item = packageOf(name);
    return "| `" + item.name + "` | " + item.version + " | " + item.license + " | " + (item.source ? "<" + item.source + ">" : "") + " |";
  });

  const lines = [
    "# 第三方声明 / Third-party notices",
    "",
    "蓝兔自身的代码以 MIT 许可证发布，见 [LICENSE](LICENSE)。本文件列出随蓝兔一起分发的第三方代码和文件。",
    "由 `npm run notices` 生成，依赖变化后重新运行；请不要手工修改。",
    "",
    "## 运行时依赖",
    "",
    "`package.json` 的直接依赖。间接依赖的许可证全文在各自包目录里（`node_modules/<包名>/LICENSE`），随依赖一起分发。",
    "",
    "| 包 | 版本 | 许可证 | 来源 |",
    "|---|---|---|---|",
    ...rows,
    "",
    "## 依赖自带的本地库",
    "",
    ...nativeLibraries(),
    "",
    "## 打进浏览器脚本的库",
    "",
    "下面的库由 esbuild 打包进 `dist/vendor/` 的脚本。打包后的文件不带各库的许可证文件，所以许可证全文收录在这里。",
    ""
  ];
  for (const item of bundled) {
    lines.push("### " + item.name + " " + item.version + "（" + item.license + "）" + (item.source ? "，<" + item.source + ">" : ""), "", "```", item.text.trim(), "```", "");
  }
  lines.push(
    "## 随仓库分发的第三方文件",
    "",
    "- `test/real/package/`：`" + reference.name + "` " + reference.version + "，" + reference.license + "，<" +
      String(reference.repository).replace(/^github:/, "https://github.com/") + ">。Sketch 各版本、各功能的参考文件，只用于测试；许可证全文在同目录的 `LICENSE.md`，请保留。",
    "",
    "## Docker 镜像",
    "",
    "`server/Dockerfile` 在 `node:22-slim` 之上安装 Debian 的 `gosu`；`WITH_CHROMIUM=1` 时再安装 `chromium` 和 `fonts-wqy-microhei`。它们各自的许可见镜像内 `/usr/share/doc/<包名>/copyright`。",
    ""
  );
  fs.writeFileSync(path.join(root, "THIRD-PARTY-NOTICES.md"), lines.join("\n"));
  console.log("Wrote THIRD-PARTY-NOTICES.md: " + rows.length + " runtime dependencies, " + bundled.map((item) => item.name).join(", "));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
