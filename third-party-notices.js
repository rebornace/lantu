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
