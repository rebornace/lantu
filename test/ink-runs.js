const fs = require("fs");
const zlib = require("zlib");

function decodePng(file) {
  const buf = fs.readFileSync(file);
  let pos = 8, width = 0, height = 0, bitDepth = 0, colorType = 0;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos); pos += 4;
    const type = buf.toString("ascii", pos, pos + 4); pos += 4;
    const data = buf.subarray(pos, pos + len); pos += len + 4;
    if (type === "IHDR") { width = data.readUInt32BE(0); height = data.readUInt32BE(4); bitDepth = data[8]; colorType = data[9]; }
    else if (type === "IDAT") idat.push(data);
    else if (type === "IEND") break;
  }
  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : 1;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const out = Buffer.alloc(width * height * 4);
  let prev = Buffer.alloc(stride), offset = 0;
  for (let y = 0; y < height; y += 1) {
    const filter = raw[offset++];
    const line = raw.subarray(offset, offset + stride); offset += stride;
    const cur = Buffer.alloc(stride);
    for (let x = 0; x < stride; x += 1) {
      const a = x >= channels ? cur[x - channels] : 0;
      const b = prev[x];
      const c = x >= channels ? prev[x - channels] : 0;
      let v = line[x];
      if (filter === 1) v += a; else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      cur[x] = v & 255;
    }
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      out[i] = cur[x * channels]; out[i + 1] = cur[x * channels + 1]; out[i + 2] = cur[x * channels + 2];
      out[i + 3] = channels === 4 ? cur[x * channels + 3] : 255;
    }
    prev = cur;
  }
  return { width, height, data: out };
}

function inkRuns(img, y0, y1, threshold = 232, minGap = 4) {
  const columns = [];
  for (let x = 0; x < img.width; x += 1) {
    let hit = false;
    for (let y = y0; y < y1; y += 1) {
      const i = (y * img.width + x) * 4;
      if ((img.data[i] + img.data[i + 1] + img.data[i + 2]) / 3 < threshold) { hit = true; break; }
    }
    if (hit) columns.push(x);
  }
  const runs = [];
  let start = null, last = null;
  for (const x of columns) {
    if (start === null) start = last = x;
    else if (x - last <= minGap) last = x;
    else { runs.push([start, last, last - start + 1]); start = last = x; }
  }
  if (start !== null) runs.push([start, last, last - start + 1]);
  return runs;
}

function rowRuns(img, x0, x1, y0, y1, threshold = 232) {
  const rows = [];
  for (let y = y0; y < y1; y += 1) {
    let hit = false;
    for (let x = x0; x < x1; x += 1) {
      const i = (y * img.width + x) * 4;
      if ((img.data[i] + img.data[i + 1] + img.data[i + 2]) / 3 < threshold) { hit = true; break; }
    }
    if (hit) rows.push(y);
  }
  return rows.length ? [rows[0], rows[rows.length - 1]] : null;
}

const ref = decodePng(process.argv[2]);
const ours = decodePng(process.argv[3]);
const bands = {
  "status": [0, 44],
  "tabs": [48, 84],
  "hotrow": [90, 116],
  "cards": [118, 232],
  "catrow": [232, 262],
  "note": [335, 385],
  "illus": [390, 566],
  "hint": [572, 596],
  "button": [600, 645],
  "nav": [830, 896]
};
for (const [name, [y0, y1]] of Object.entries(bands)) {
  console.log("\n== " + name + " ref " + JSON.stringify(inkRuns(ref, y0, y1)) + "\n   " + name + " our " + JSON.stringify(inkRuns(ours, y0, y1)));
}
console.log("\nvertical extents tabs", JSON.stringify({ ref: rowRuns(ref, 0, 260, 40, 90), ours: rowRuns(ours, 0, 260, 40, 90) }));
console.log("vertical extents note", JSON.stringify({ ref: rowRuns(ref, 40, 380, 330, 390), ours: rowRuns(ours, 40, 380, 330, 390) }));
console.log("vertical extents hint", JSON.stringify({ ref: rowRuns(ref, 60, 360, 565, 600), ours: rowRuns(ours, 60, 360, 565, 600) }));
console.log("vertical extents button", JSON.stringify({ ref: rowRuns(ref, 140, 270, 596, 650), ours: rowRuns(ours, 140, 270, 596, 650) }));
