/* Compiles server/src with tsc when the sources are newer than the build, so
   `node server/index.js` keeps working the way it always has (tests, Docker,
   npm run serve) without a separate build step to remember. */
"use strict";

const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const here = __dirname;
const srcDir = path.join(here, "src");
const buildDir = path.join(here, "build");
const tsconfig = path.join(here, "tsconfig.json");

function newestTime(dir) {
  let newest = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) newest = Math.max(newest, newestTime(full));
    else newest = Math.max(newest, fs.statSync(full).mtimeMs);
  }
  return newest;
}

function ensureBuild() {
  const entry = path.join(buildDir, "index.js");
  const built = fs.existsSync(entry);
  if (built) {
    const newestSrc = newestTime(srcDir);
    const newestOut = newestTime(buildDir);
    if (newestSrc <= newestOut) return;
  }
  /* TypeScript 7 leaves its compiler out of the package's exports, so the package
     is what gets resolved and the compiler is taken from its folder */
  let tsc = "";
  try {
    const found = path.join(path.dirname(require.resolve("typescript/package.json")), "bin", "tsc");
    tsc = fs.existsSync(found) ? found : "";
  } catch (error) {
    tsc = "";
  }
  if (!tsc) {
    if (built) return;
    throw new Error(
      "server/build 不存在，而运行环境里没有 TypeScript（npm ci --omit=dev 装不到）。" +
        "请在构建镜像或部署包里先运行 npm run server:build。"
    );
  }
  process.stderr.write("编译服务端 TypeScript…\n");
  execFileSync(process.execPath, [tsc, "-p", tsconfig], {
    stdio: "inherit",
    cwd: here
  });
}

function load(name) {
  ensureBuild();
  return require(path.join(buildDir, name));
}

module.exports = { ensureBuild, load, buildDir };
