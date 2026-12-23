/* Project design tokens: colours, typography, radii, shadows and CSS output.
   Pure service test. */
const assert = require("assert");
const { load } = require("../server/launch");

const tokensService = load("services/design-tokens");
const designA = {
  id: "a",
  name: "设计稿 A",
  artboards: [{
    name: "首页", width: 375, height: 812, background: "#F5F7FA",
    palette: [{ hex: "#2878FF", alpha: 1 }],
    layers: [
      { name: "标题", kind: "text", x: 24, y: 40, w: 220, h: 30, text: { content: "开始使用蓝兔", family: "PingFang SC", size: 24, weight: "600", lineHeight: 32, letterSpacing: 0, color: { hex: "#1F2126", alpha: 1 } } },
      { name: "按钮", kind: "shape", x: 24, y: 120, w: 160, h: 44, radius: 8, fill: { hex: "#2878FF", alpha: 1 }, shadow: "0 4px 12px rgba(40, 120, 255, 0.3)" },
      { name: "渐变", kind: "shape", x: 24, y: 200, w: 200, h: 80, gradient: "linear-gradient(90deg, #FF6B35 0%, #F7C948 100%)" },
      { name: "透明", kind: "shape", x: 0, y: 0, w: 10, h: 10, fill: { hex: "#FFFFFF", alpha: 0.5 }, radius: 8 },
      { name: "占位", kind: "text", x: 0, y: 0, w: 10, h: 10, placeholder: true, text: { family: "PingFang SC", size: 99 } }
    ]
  }]
};
const designB = {
  id: "b",
  name: "设计稿 B",
  artboards: [{
    name: "详情", width: 375, height: 667, background: "#FFFFFF",
    layers: [
      { name: "正文", kind: "text", x: 20, y: 20, w: 300, h: 24, text: { content: "说明文字", family: "PingFang SC", size: 16, weight: "400", lineHeight: 24, letterSpacing: 0.5, color: { hex: "#6B7280", alpha: 1 } } },
      { name: "卡片", kind: "shape", x: 20, y: 60, w: 300, h: 120, radius: 12, fill: { hex: "#FFFFFF", alpha: 1 }, border: { width: 1, color: { hex: "#E4E7EC", alpha: 1 } } }
    ]
  }]
};

const tokens = tokensService.collectDesignTokens([designA, designB]);
const css = tokensService.tokensCss(tokens);
const blue = tokens.colors.filter((color) => color.hex === "#2878FF")[0];
const title = tokens.typography.filter((type) => type.size === 24)[0];
const body = tokens.typography.filter((type) => type.size === 16)[0];
const alpha = tokens.colors.filter((color) => color.hex === "#FFFFFF" && color.alpha === 0.5)[0];

const results = {
  totals: tokens.totals,
  colors: tokens.colors.map((color) => ({ hex: color.hex, alpha: color.alpha, count: color.count, designs: color.designs })),
  typography: tokens.typography.map((type) => ({ family: type.family, size: type.size, weight: type.weight, count: type.count, sample: type.sample })),
  radii: tokens.radii,
  shadows: tokens.shadows,
  cssStart: css.slice(0, 300)
};

const checks = [
  [tokens.totals.designs === 2 && tokens.totals.boards === 2, "totals"],
  [blue && blue.count === 2 && blue.designs.length === 1, "colour count and source"],
  [alpha && alpha.count === 1, "alpha colour kept separately"],
  [tokens.colors.some((color) => color.hex === "#FF6B35") && tokens.colors.some((color) => color.hex === "#F7C948"), "gradient colours"],
  [title && title.family === "PingFang SC" && title.count === 1 && title.sample === "开始使用蓝兔", "typography"],
  [body && body.weight === "400" && body.count === 1, "body typography"],
  [tokens.typography.every((type) => type.size !== 99), "placeholder skipped"],
  [tokens.radii.some((radius) => radius.value === "8px" && radius.count === 2), "radius count"],
  [tokens.radii.some((radius) => radius.value === "12px"), "second radius"],
  [tokens.shadows.length === 1 && tokens.shadows[0].count === 1, "shadow"],
  [css.indexOf(":root {") === 0 && css.indexOf("--color-") > -1 && css.indexOf(".text-1 {") > -1, "css variables"],
  [css.indexOf("rgba(") > -1, "alpha css"]
];

try {
  checks.forEach(([ok, label]) => {
    assert.ok(ok, label);
    console.log("ok   - " + label);
  });
  console.log(JSON.stringify(results, null, 2));
  console.log(JSON.stringify({ failures: [] }));
} catch (error) {
  console.log(JSON.stringify(results, null, 2));
  console.log(JSON.stringify({ failures: [error.message] }));
  process.exitCode = 1;
}
