const fs = require("fs");
const zlib = require("zlib");

function decodePng(file) {
  const buf = fs.readFileSync(file);
  let pos = 8;
  let width = 0, height = 0, bitDepth = 0, colorType = 0;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos); pos += 4;
    const type = buf.toString("ascii", pos, pos + 4); pos += 4;
    const data = buf.subarray(pos, pos + len); pos += len + 4;
    if (type === "IHDR") {
      width = data.readUInt32BE(0); height = data.readUInt32BE(4);
      bitDepth = data[8]; colorType = data[9];
    } else if (type === "IDAT") idat.push(data);
    else if (type === "IEND") break;
  }
  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 0 ? 1 : 0;
  if (!channels || bitDepth !== 8) throw new Error("unsupported png " + colorType + "/" + bitDepth);
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const out = Buffer.alloc(width * height * 4);
  let prev = Buffer.alloc(stride);
  let offset = 0;
  for (let y = 0; y < height; y += 1) {
    const filter = raw[offset++];
    const line = raw.subarray(offset, offset + stride); offset += stride;
    const cur = Buffer.alloc(stride);
    for (let x = 0; x < stride; x += 1) {
      const a = x >= channels ? cur[x - channels] : 0;
      const b = prev[x];
      const c = x >= channels ? prev[x - channels] : 0;
      let v = line[x];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      cur[x] = v & 255;
    }
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      out[i] = cur[x * channels];
      out[i + 1] = cur[x * channels + 1];
      out[i + 2] = cur[x * channels + 2];
      out[i + 3] = channels === 4 ? cur[x * channels + 3] : 255;
    }
    prev = cur;
  }
  return { width, height, data: out };
}

function darkest(img, x0, y0, x1, y1) {
  let best = null, lum = 999, sr = 0, sg = 0, sb = 0, n = 0;
  for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) {
    const i = (y * img.width + x) * 4;
    const l = (img.data[i] + img.data[i + 1] + img.data[i + 2]) / 3;
    if (l < 245) { sr += img.data[i]; sg += img.data[i + 1]; sb += img.data[i + 2]; n += 1; }
    if (l < lum) {
      lum = l;
      best = [img.data[i], img.data[i + 1], img.data[i + 2]];
    }
  }
  return { darkest: best, avgInk: n ? [Math.round(sr / n), Math.round(sg / n), Math.round(sb / n)] : null, inkPixels: n };
}

const ref = decodePng(process.argv[2]);
const ours = decodePng(process.argv[3]);
const regions = {
  "关注": [16, 50, 70, 80],
  "订阅": [104, 50, 160, 80],
  "发现": [196, 50, 252, 80],
  "热门粮坑": [16, 95, 80, 112],
  "全部": [370, 95, 400, 112],
  "图文": [14, 230, 60, 256],
  "连载": [88, 230, 132, 256],
  "企划": [150, 230, 190, 256],
  "最新": [352, 230, 400, 256],
  "注释": [60, 342, 360, 378],
  "空提示": [90, 575, 320, 592],
  "按钮": [155, 605, 260, 640],
  "底栏图文": [0, 848, 60, 890],
  "底栏拓展": [88, 848, 150, 890],
  "底栏消息": [250, 848, 320, 890],
  "底栏我的": [355, 848, 414, 890]
};
for (const [name, box] of Object.entries(regions)) {
  console.log(name, "REF", JSON.stringify(darkest(ref, ...box)), "OURS", JSON.stringify(darkest(ours, ...box)));
}
