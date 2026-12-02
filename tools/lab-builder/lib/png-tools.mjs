/**
 * Small PNG tools for the visual gate, in pure Node (node:zlib only): read a PNG into RGB, write RGB as a PNG, scale
 * with area averaging, and draw slide numbers (a tiny digit font) so a contact sheet can be read without a viewer's help.
 * Local QA tooling only; the portal never imports this file.
 */

import zlib from "node:zlib";

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let c = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) c = CRC_TABLE[(c ^ buffer[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
}

/** An RGB image: `{ width, height, data }` with `data` a Uint8Array of width * height * 3 bytes. */
export function createImage(width, height, fill = [255, 255, 255]) {
  const data = new Uint8Array(width * height * 3);
  for (let i = 0; i < width * height; i += 1) {
    data[i * 3] = fill[0];
    data[i * 3 + 1] = fill[1];
    data[i * 3 + 2] = fill[2];
  }
  return { width, height, data };
}

/** Decode an 8-bit, non-interlaced PNG (gray, RGB, palette, gray+alpha, or RGBA) into RGB; alpha is laid over white. */
export function decodePng(buffer) {
  if (!buffer.subarray(0, 8).equals(SIGNATURE)) throw new Error("not a PNG file");
  let pos = 8;
  let header = null;
  let palette = null;
  const parts = [];
  while (pos < buffer.length) {
    const length = buffer.readUInt32BE(pos);
    const type = buffer.toString("ascii", pos + 4, pos + 8);
    const body = buffer.subarray(pos + 8, pos + 8 + length);
    if (type === "IHDR") header = { width: body.readUInt32BE(0), height: body.readUInt32BE(4), depth: body[8], colorType: body[9], interlace: body[12] };
    else if (type === "PLTE") palette = body;
    else if (type === "IDAT") parts.push(body);
    else if (type === "IEND") break;
    pos += 12 + length;
  }
  if (!header) throw new Error("PNG has no header");
  if (header.depth !== 8 || header.interlace !== 0) throw new Error(`unsupported PNG (depth ${header.depth}, interlace ${header.interlace})`);
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[header.colorType];
  if (!channels) throw new Error(`unsupported PNG color type ${header.colorType}`);
  const raw = zlib.inflateSync(Buffer.concat(parts));
  const { width, height } = header;
  const stride = width * channels;
  const rows = new Uint8Array(stride * height);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)];
    const src = y * (stride + 1) + 1;
    const dst = y * stride;
    for (let x = 0; x < stride; x += 1) {
      const left = x >= channels ? rows[dst + x - channels] : 0;
      const up = y ? rows[dst - stride + x] : 0;
      const upLeft = y && x >= channels ? rows[dst - stride + x - channels] : 0;
      let value = raw[src + x];
      if (filter === 1) value += left;
      else if (filter === 2) value += up;
      else if (filter === 3) value += (left + up) >> 1;
      else if (filter === 4) {
        const p = left + up - upLeft;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - upLeft);
        value += pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
      }
      rows[dst + x] = value & 0xff;
    }
  }
  const data = new Uint8Array(width * height * 3);
  for (let i = 0; i < width * height; i += 1) {
    let r;
    let g;
    let b;
    let a = 255;
    if (header.colorType === 2 || header.colorType === 6) {
      r = rows[i * channels];
      g = rows[i * channels + 1];
      b = rows[i * channels + 2];
      if (header.colorType === 6) a = rows[i * channels + 3];
    } else if (header.colorType === 3) {
      const index = rows[i];
      r = palette[index * 3];
      g = palette[index * 3 + 1];
      b = palette[index * 3 + 2];
    } else {
      r = g = b = rows[i * channels];
      if (header.colorType === 4) a = rows[i * channels + 1];
    }
    if (a < 255) {
      r = Math.round((r * a + 255 * (255 - a)) / 255);
      g = Math.round((g * a + 255 * (255 - a)) / 255);
      b = Math.round((b * a + 255 * (255 - a)) / 255);
    }
    data[i * 3] = r;
    data[i * 3 + 1] = g;
    data[i * 3 + 2] = b;
  }
  return { width, height, data };
}

/** Encode an RGB image as a PNG buffer. */
export function encodePng({ width, height, data }) {
  const stride = width * 3;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0;
    Buffer.from(data.buffer, data.byteOffset + y * stride, stride).copy(raw, y * (stride + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([SIGNATURE, chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw, { level: 6 })), chunk("IEND", Buffer.alloc(0))]);
}

/** Scale an RGB image down (or up) to the given size by averaging the source pixels each target pixel covers. */
export function resizeImage(image, width, height) {
  const out = createImage(width, height);
  const sx = image.width / width;
  const sy = image.height / height;
  for (let y = 0; y < height; y += 1) {
    const y0 = Math.floor(y * sy);
    const y1 = Math.max(y0 + 1, Math.min(image.height, Math.ceil((y + 1) * sy)));
    for (let x = 0; x < width; x += 1) {
      const x0 = Math.floor(x * sx);
      const x1 = Math.max(x0 + 1, Math.min(image.width, Math.ceil((x + 1) * sx)));
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      for (let yy = y0; yy < y1; yy += 1) {
        for (let xx = x0; xx < x1; xx += 1) {
          const i = (yy * image.width + xx) * 3;
          r += image.data[i];
          g += image.data[i + 1];
          b += image.data[i + 2];
          n += 1;
        }
      }
      const o = (y * width + x) * 3;
      out.data[o] = Math.round(r / n);
      out.data[o + 1] = Math.round(g / n);
      out.data[o + 2] = Math.round(b / n);
    }
  }
  return out;
}

/** Copy `source` onto `target` with its top-left corner at (x, y). */
export function blit(target, source, x, y) {
  for (let row = 0; row < source.height; row += 1) {
    const ty = y + row;
    if (ty < 0 || ty >= target.height) continue;
    for (let col = 0; col < source.width; col += 1) {
      const tx = x + col;
      if (tx < 0 || tx >= target.width) continue;
      const s = (row * source.width + col) * 3;
      const t = (ty * target.width + tx) * 3;
      target.data[t] = source.data[s];
      target.data[t + 1] = source.data[s + 1];
      target.data[t + 2] = source.data[s + 2];
    }
  }
}

export function fillRect(image, x, y, width, height, color) {
  for (let row = Math.max(0, y); row < Math.min(image.height, y + height); row += 1) {
    for (let col = Math.max(0, x); col < Math.min(image.width, x + width); col += 1) {
      const i = (row * image.width + col) * 3;
      image.data[i] = color[0];
      image.data[i + 1] = color[1];
      image.data[i + 2] = color[2];
    }
  }
}

/** A hollow rectangle `thickness` pixels wide. */
export function strokeRect(image, x, y, width, height, color, thickness = 3) {
  fillRect(image, x, y, width, thickness, color);
  fillRect(image, x, y + height - thickness, width, thickness, color);
  fillRect(image, x, y, thickness, height, color);
  fillRect(image, x + width - thickness, y, thickness, height, color);
}

const DIGITS = {
  0: ["111", "101", "101", "101", "111"],
  1: ["010", "110", "010", "010", "111"],
  2: ["111", "001", "111", "100", "111"],
  3: ["111", "001", "111", "001", "111"],
  4: ["101", "101", "111", "001", "001"],
  5: ["111", "100", "111", "001", "111"],
  6: ["111", "100", "111", "101", "111"],
  7: ["111", "001", "001", "001", "001"],
  8: ["111", "101", "111", "101", "111"],
  9: ["111", "101", "111", "001", "111"],
};

/** Draw a number in white on a dark tag at (x, y); `scale` is the size of one font pixel. */
export function drawNumber(image, value, x, y, { scale = 4, fg = [255, 255, 255], bg = [20, 20, 20] } = {}) {
  const text = String(value);
  const w = text.length * 4 * scale + scale;
  fillRect(image, x, y, w, 7 * scale, bg);
  [...text].forEach((ch, index) => {
    const glyph = DIGITS[ch];
    if (!glyph) return;
    glyph.forEach((row, ry) => {
      [...row].forEach((bit, rx) => {
        if (bit === "1") fillRect(image, x + scale + index * 4 * scale + rx * scale, y + scale + ry * scale, scale, scale, fg);
      });
    });
  });
}
