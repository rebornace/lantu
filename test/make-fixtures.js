/* Builds small, self-made fixtures for the upload flow test. */
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const out = path.join(__dirname, "fixtures");
fs.mkdirSync(out, { recursive: true });

const artboard = {
  _class: "artboard",
  name: "登录页",
  frame: { x: 0, y: 0, width: 375, height: 812 },
  backgroundColor: { red: 1, green: 1, blue: 1, alpha: 1 },
  layers: [
    {
      _class: "rectangle", name: "顶部渐变",
      frame: { x: 0, y: 0, width: 375, height: 220 },
      fixedRadius: 0,
      style: { fills: [{ fillType: 0, color: { red: 0.157, green: 0.471, blue: 1, alpha: 1 } }] }
    },
    {
      _class: "text", name: "页面标题",
      frame: { x: 24, y: 88, width: 280, height: 44 },
      attributedString: {
        string: "欢迎回来",
        attributes: [{
          attributes: {
            MSAttributedStringFontAttribute: { attributes: { name: "PingFangSC-Semibold", size: 28 } },
            MSAttributedStringColorAttribute: { red: 1, green: 1, blue: 1, alpha: 1 },
            paragraphStyle: { alignment: 0 }
          }
        }]
      },
      style: {}
    },
    {
      _class: "rectangle", name: "输入框",
      frame: { x: 24, y: 300, width: 327, height: 48 },
      fixedRadius: 10,
      style: {
        fills: [{ fillType: 0, color: { red: 0.973, green: 0.977, blue: 0.985, alpha: 1 } }],
        borders: [{ isEnabled: true, thickness: 1, color: { red: 0.894, green: 0.898, blue: 0.91, alpha: 1 } }]
      }
    },
    {
      _class: "text", name: "输入提示",
      frame: { x: 40, y: 316, width: 200, height: 20 },
      attributedString: {
        string: "手机号 / 邮箱",
        attributes: [{
          attributes: {
            MSAttributedStringFontAttribute: { attributes: { name: "PingFangSC-Regular", size: 14 } },
            MSAttributedStringColorAttribute: { red: 0.117, green: 0.129, blue: 0.149, alpha: 0.55 }
          }
        }]
      },
      style: {}
    },
    {
      _class: "rectangle", name: "登录按钮",
      frame: { x: 24, y: 372, width: 327, height: 48 },
      fixedRadius: 24,
      style: { fills: [{ fillType: 0, color: { red: 0.157, green: 0.471, blue: 1, alpha: 1 } }] }
    },
    {
      _class: "text", name: "按钮文字",
      frame: { x: 24, y: 386, width: 327, height: 21 },
      attributedString: {
        string: "登录 / 注册",
        attributes: [{
          attributes: {
            MSAttributedStringFontAttribute: { attributes: { name: "PingFangSC-Medium", size: 15 } },
            MSAttributedStringColorAttribute: { red: 1, green: 1, blue: 1, alpha: 1 },
            paragraphStyle: { alignment: 2 }
          }
        }]
      },
      style: {}
    },
    {
      _class: "bitmap", name: "品牌插图",
      frame: { x: 24, y: 452, width: 120, height: 80 },
      image: { _ref: "photo" },
      style: {}
    },
    {
      _class: "symbolInstance", name: "状态组件",
      frame: { x: 24, y: 552, width: 120, height: 32 },
      symbolID: "abc",
      style: {}
    }
  ]
};

const doc = {
  _class: "document",
  pages: [
    { _class: "MSJSONFileReference", _ref: "pages/PAGE1" }
  ]
};
const page = { _class: "page", name: "页面 1", layers: [artboard] };

const richDoc = {
  _class: "document",
  pages: [
    { _class: "MSJSONFileReference", _ref: "pages/PAGE1" },
    { _class: "MSJSONFileReference", _ref: "pages/SYM" }
  ],
  layerStyles: {
    _class: "sharedStyleContainer",
    objects: [{
      _class: "sharedStyle", do_objectID: "SHARED-FILL", name: "品牌/主色",
      value: { _class: "style", fills: [{ fillType: 0, color: { red: 0.157, green: 0.471, blue: 1, alpha: 1 } }] }
    }]
  },
  layerTextStyles: {
    _class: "sharedTextStyleContainer",
    objects: [{
      _class: "sharedStyle", do_objectID: "SHARED-TEXT", name: "标题/一级",
      value: {
        _class: "style",
        textStyle: {
          encodedAttributes: {
            MSAttributedStringFontAttribute: { attributes: { name: "SFProDisplay-Bold", size: 30 } },
            MSAttributedStringColorAttribute: { red: 0.11, green: 0.13, blue: 0.15, alpha: 1 },
            paragraphStyle: { alignment: 0, maximumLineHeight: 38 }
          }
        }
      }
    }]
  }
};

const symbolMaster = {
  _class: "symbolMaster", name: "组件 / 主按钮", symbolID: "SYM-BTN",
  frame: { x: 0, y: 0, width: 160, height: 44 },
  backgroundColor: { red: 1, green: 1, blue: 1, alpha: 1 },
  layers: [
    {
      _class: "rectangle", do_objectID: "BTN-BG", name: "按钮底",
      frame: { x: 0, y: 0, width: 160, height: 44 }, fixedRadius: 22,
      style: { fills: [{ fillType: 0, color: { red: 0.157, green: 0.471, blue: 1, alpha: 1 } }] }
    },
    {
      _class: "text", do_objectID: "BTN-LABEL", name: "按钮文字",
      frame: { x: 20, y: 12, width: 120, height: 20 },
      attributedString: {
        string: "继续",
        attributes: [{
          attributes: {
            MSAttributedStringFontAttribute: { attributes: { name: "PingFangSC-Medium", size: 14 } },
            MSAttributedStringColorAttribute: { red: 1, green: 1, blue: 1, alpha: 1 },
            paragraphStyle: { alignment: 2 }
          }
        }]
      },
      style: {}
    }
  ]
};

const richArtboard = {
  _class: "artboard", name: "交付页",
  frame: { x: 0, y: 0, width: 390, height: 844 },
  backgroundColor: { red: 1, green: 1, blue: 1, alpha: 1 },
  layers: [
    {
      _class: "rectangle", do_objectID: "HERO", name: "渐变头图",
      frame: { x: 0, y: 0, width: 390, height: 220 }, fixedRadius: 0,
      style: {
        fills: [{
          fillType: 1,
          gradient: {
            gradientType: 0,
            from: { x: 0, y: 0.5 },
            to: { x: 1, y: 0.5 },
            stops: [
              { position: 0.2, color: { red: 0.157, green: 0.471, blue: 1, alpha: 1 } },
              { position: 0.8, color: { red: 0.62, green: 0.76, blue: 1, alpha: 1 } }
            ]
          }
        }]
      }
    },
    {
      _class: "rectangle", do_objectID: "SHARED-RECT", name: "共享样式按钮",
      frame: { x: 24, y: 260, width: 180, height: 48 }, fixedRadius: 10,
      sharedStyleID: "SHARED-FILL", style: {}
    },
    {
      _class: "text", do_objectID: "SHARED-TITLE", name: "共享标题",
      frame: { x: 24, y: 330, width: 300, height: 46 },
      attributedString: {
        string: "共享样式标题",
        attributes: [{
          attributes: {
            MSAttributedStringFontAttribute: { attributes: { name: "SFProDisplay-Bold", size: 30 } },
            MSAttributedStringColorAttribute: { red: 0.11, green: 0.13, blue: 0.15, alpha: 1 },
            paragraphStyle: { alignment: 0 }
          }
        }]
      },
      sharedStyleID: "SHARED-TEXT", style: {}
    },
    {
      _class: "symbolInstance", do_objectID: "INST-1", name: "主按钮实例",
      frame: { x: 24, y: 410, width: 160, height: 44 }, symbolID: "SYM-BTN",
      overrideValues: [{ overrideName: "BTN-LABEL_stringValue", value: "立即查看" }],
      style: {}
    }
  ]
};
const symbolPage = { _class: "page", name: "组件", layers: [richArtboard, symbolMaster] };

const crcTable = (() => {
  const table = [];
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();
function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) crc = crcTable[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
function u16(v) { return Buffer.from([v & 255, (v >>> 8) & 255]); }
function u32(v) { return Buffer.from([v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255]); }
function zip(files, compressed) {
  const method = compressed ? 8 : 0;
  const chunks = [];
  const central = [];
  let offset = 0;
  files.forEach((file) => {
    const name = Buffer.from(file.name, "utf8");
    const raw = Buffer.from(file.data);
    const body = compressed ? zlib.deflateRawSync(raw) : raw;
    const crc = crc32(raw);
    const local = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), u16(20), u16(0), u16(method), u16(0), u16(0),
      u32(crc), u32(body.length), u32(raw.length), u16(name.length), u16(0)]);
    chunks.push(local, name, body);
    central.push(Buffer.concat([Buffer.from([0x50, 0x4b, 0x01, 0x02]), u16(20), u16(20), u16(0), u16(method), u16(0), u16(0),
      u32(crc), u32(body.length), u32(raw.length), u16(name.length), u16(0), u16(0), u16(0), u16(0), u32(0), u32(offset), name]));
    offset += local.length + name.length + body.length;
  });
  const centralStart = offset;
  const centralSize = central.reduce((sum, item) => sum + item.length, 0);
  return Buffer.concat([
    ...chunks,
    ...central,
    Buffer.from([0x50, 0x4b, 0x05, 0x06]), u16(0), u16(0), u16(files.length), u16(files.length),
    u32(centralSize), u32(centralStart), u16(0)
  ]);
}

const pixel = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

const sketchFiles = [
  { name: "document.json", data: JSON.stringify(doc) },
  { name: "pages/PAGE1.json", data: JSON.stringify(page) },
  { name: "pages/SYM.json", data: JSON.stringify(symbolPage) },
  { name: "images/photo.png", data: pixel }
];
fs.writeFileSync(path.join(out, "login.sketch"), zip(sketchFiles, false));
fs.writeFileSync(path.join(out, "login-deflate.sketch"), zip(sketchFiles, true));
fs.writeFileSync(path.join(out, "rich.sketch"), zip([
  { name: "document.json", data: JSON.stringify(richDoc) },
  { name: "pages/PAGE1.json", data: JSON.stringify(page) },
  { name: "pages/SYM.json", data: JSON.stringify(symbolPage) },
  { name: "images/photo.png", data: pixel }
], true));

const legacyDoc = { _class: "document", pages: [{ _class: "MSJSONFileReference", _ref: "pages/PAGE1" }] };
const legacyPage = { _class: "page", name: "页面 1", layers: [artboard] };
fs.writeFileSync(path.join(out, "legacy.sketch"), zip([
  { name: "document.json", data: JSON.stringify(legacyDoc) },
  { name: "pages/PAGE1.json", data: JSON.stringify(legacyPage) },
  { name: "images/photo.png", data: pixel }
], true));

/* Official Sketch reference documents (sketch-hq/sketch-document, MIT) are
   folders of JSON. Pack each one as a .sketch file for a real-format test. */
const realBase = path.join(__dirname, "real", "package", "files", "118");
function zipFolder(dir) {
  const files = [];
  (function walk(current, prefix) {
    fs.readdirSync(current, { withFileTypes: true }).forEach((entry) => {
      const full = path.join(current, entry.name);
      const name = prefix + entry.name;
      if (entry.isDirectory()) walk(full, name + "/");
      else files.push({ name, data: fs.readFileSync(full) });
    });
  })(dir, "");
  return zip(files, true);
}
if (fs.existsSync(realBase)) {
  for (const name of fs.readdirSync(realBase)) {
    const dir = path.join(realBase, name);
    if (!fs.statSync(dir).isDirectory()) continue;
    fs.writeFileSync(path.join(out, "real-" + name + ".sketch"), zipFolder(dir));
  }
}

module.exports = { out };
