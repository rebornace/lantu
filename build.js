const fs = require("fs");
const path = require("path");
const esbuild = require("esbuild");

const root = __dirname;
const out = path.join(root, "dist");
const src = path.join(root, "public");

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
  const from = path.join(src, entry.name);
  const to = path.join(out, entry.name);
  if (entry.isDirectory()) {
    fs.cpSync(from, to, { recursive: true });
  } else {
    fs.copyFileSync(from, to);
  }
}

const xdPlugin = path.join(root, "xd-plugin");
if (fs.existsSync(xdPlugin)) {
  fs.cpSync(xdPlugin, path.join(out, "xd-plugin"), { recursive: true });
}

const figmaPlugin = path.join(root, "figma-plugin");
if (fs.existsSync(figmaPlugin)) {
  fs.cpSync(figmaPlugin, path.join(out, "figma-plugin"), { recursive: true });
}

async function buildVendor() {
  fs.mkdirSync(path.join(out, "vendor"), { recursive: true });
  const bundles = [
    ["src/psd-import.js", "vendor/psd-import.js"],
    ["src/fig-import.js", "vendor/fig-import.js"],
    ["src/figma-url.js", "vendor/figma-url.js"],
    ["src/lanhu-url.js", "vendor/lanhu-url.js"],
    ["src/design-diff.js", "vendor/design-diff.js"],
    ["src/delivery-check.js", "vendor/delivery-check.js"],
    ["src/delivery-fix.js", "vendor/delivery-fix.js"],
    ["src/design-code.js", "vendor/design-code.js"],
    ["src/design-tokens.js", "vendor/design-tokens.js"],
    ["src/sync.js", "vendor/sync.js"]
  ];
  for (const [entry, target] of bundles) {
    const result = await esbuild.build({
      entryPoints: [path.join(root, entry)],
      outfile: path.join(out, target),
      bundle: true,
      minify: true,
      sourcemap: false,
      format: "iife",
      platform: "browser",
      target: ["es2020"],
      legalComments: "none",
      logLevel: "silent"
    });
    if (result.errors.length) {
      throw new Error(result.errors.map((error) => error.text).join("\n"));
    }
    console.log("Bundled " + target + " (" + Math.round(fs.statSync(path.join(out, target)).size / 1024) + " KB)");
  }
}

buildVendor()
  .then(() => {
    /* Stamp the static asset URLs so a browser that cached the old
       max-age=86400 JavaScript cannot keep running yesterday's renderer. */
    const stamp = String(Date.now());
    const htmlPath = path.join(out, "index.html");
    if (fs.existsSync(htmlPath)) {
      const html = fs.readFileSync(htmlPath, "utf8").replace(/__BUILD__/g, stamp);
      fs.writeFileSync(htmlPath, html);
    }
    console.log("Built static site into app/dist");
  })
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
