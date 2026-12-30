/**
 * Generates a rich medieval pixel-art landscape backdrop (320x200) for the Mini RTS menu.
 * Follows Pixelcore aesthetic laws:
 *   - 5 distinct depth planes (sky -> far peaks -> mid hills -> forest valley -> castle ridge)
 *   - Atmospheric haze per plane (no dark corners)
 *   - Warm sunset key light, crisp silhouette, glowing keep windows & campfires
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const OUT_PATH = path.join(__dirname, '..', 'client', 'assets', 'sprites', 'menu_backdrop.png');
const W = 320;
const H = 200;
const buf = Buffer.alloc(W * H * 4);

const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  CRC_TABLE[n] = c >>> 0;
}
function crc32(b) {
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = CRC_TABLE[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}
function px(x, y, hex, a = 255) {
  x = Math.round(x);
  y = Math.round(y);
  if (x < 0 || y < 0 || x >= W || y >= H) return;
  const r = (hex >> 16) & 255, g = (hex >> 8) & 255, b = hex & 255;
  const i = (y * W + x) * 4;
  if (a === 255 || buf[i + 3] === 0) {
    buf[i] = r; buf[i + 1] = g; buf[i + 2] = b; buf[i + 3] = a;
  } else {
    const sa = a / 255, da = buf[i + 3] / 255, oa = sa + da * (1 - sa);
    buf[i] = Math.round((r * sa + buf[i] * da * (1 - sa)) / oa);
    buf[i + 1] = Math.round((g * sa + buf[i + 1] * da * (1 - sa)) / oa);
    buf[i + 2] = Math.round((b * sa + buf[i + 2] * da * (1 - sa)) / oa);
    buf[i + 3] = Math.round(oa * 255);
  }
}
function rect(x, y, w, h, hex, a = 255) {
  for (let dy = 0; dy < h; dy++) for (let dx = 0; dx < w; dx++) px(x + dx, y + dy, hex, a);
}
function circle(cx, cy, r, hex, a = 255) {
  for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++) {
    for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
      if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) px(x, y, hex, a);
    }
  }
}

// Deterministic hash
function hash(n) {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}

// 1. Sky Plane — banded twilight-to-amber sunset
const skyBands = [
  [0, 26, 0x1d2740],
  [26, 22, 0x293654],
  [48, 22, 0x424a68],
  [70, 18, 0x6c5a6c],
  [88, 16, 0xa8705e],
  [104, 16, 0xd8935a],
  [120, 26, 0xf2c276],
];
for (const [y0, h, col] of skyBands) rect(0, y0, W, h, col);
// Crisp Bayer dither seam between sky bands
for (let i = 1; i < skyBands.length; i++) {
  const y = skyBands[i][0];
  const prev = skyBands[i - 1][2];
  for (let x = 0; x < W; x += 2) {
    if ((x / 2) % 2 === 0) px(x, y, prev);
    else px(x + 1, y - 1, skyBands[i][2]);
  }
}
// Stars in upper sky (sparse, <0.1% frame)
for (let i = 0; i < 24; i++) {
  const sx = Math.floor(hash(i * 3.1) * W);
  const sy = Math.floor(hash(i * 7.3) * 46);
  px(sx, sy, i % 3 === 0 ? 0xfff3d0 : 0xcad6f0);
}

// Setting sun behind mountain saddle
circle(162, 108, 20, 0xffe09c, 95);
circle(162, 108, 14, 0xfff0c4);

// Layered sunlit clouds
function drawCloud(cx, cy, w, h) {
  for (let dx = -w; dx <= w; dx++) {
    const t = 1 - Math.abs(dx / w);
    const ch = Math.max(1, Math.floor(h * (0.45 + 0.55 * t) + Math.sin(dx * 0.28) * 2));
    rect(cx + dx, cy - ch, 1, ch, 0xf2cca0, 185);
    rect(cx + dx, cy - Math.max(1, Math.floor(ch * 0.45)), 1, Math.max(1, Math.floor(ch * 0.45)), 0xbf7e6b, 185);
  }
}
drawCloud(68, 56, 34, 9);
drawCloud(242, 48, 40, 11);
drawCloud(136, 78, 24, 6);

// 2. Far Mountain Range (cool atmospheric slate)
for (let x = 0; x < W; x++) {
  const ridge = Math.floor(
    114 -
    Math.abs(Math.sin(x * 0.017 + 0.4)) * 34 -
    Math.abs(Math.sin(x * 0.043 + 1.2)) * 12
  );
  rect(x, ridge, 1, H - ridge, 0x454a60);
  // Warm rim highlight on sun-facing slope
  const next = Math.floor(
    114 -
    Math.abs(Math.sin((x + 1) * 0.017 + 0.4)) * 34 -
    Math.abs(Math.sin((x + 1) * 0.043 + 1.2)) * 12
  );
  if ((x < 162 && ridge > next) || (x >= 162 && ridge < next)) {
    rect(x, ridge, 1, 3, 0x7d6574);
  }
}

// 3. Mid Hills (muted pine-teal haze)
for (let x = 0; x < W; x++) {
  const y = Math.floor(126 + Math.sin(x * 0.022 + 0.8) * 12 + Math.cos(x * 0.05) * 4);
  rect(x, y, 1, H - y, 0x344a3c);
  rect(x, y, 1, 2, 0x4c6848);
}

// Winding valley river catching golden sunset reflection
for (let y = 136; y < 176; y++) {
  const t = (y - 136) / 40;
  const cx = Math.floor(156 + Math.sin(t * Math.PI * 1.4) * 28);
  const rw = Math.floor(4 + t * 18);
  rect(cx - rw, y, rw * 2, 1, 0x314e6b);
  if (y % 2 === 0) {
    rect(cx - Math.floor(rw * 0.4), y, Math.max(2, Math.floor(rw * 0.8)), 1, 0xd8a86a, 175);
  }
}

// 4. Distant Castle Keep on Left Hill Ridge
const castX = 48;
const castY = 104;
// Hill pedestal
for (let x = 0; x < 120; x++) {
  const h = Math.floor(144 - Math.sin((x / 120) * Math.PI) * 24);
  rect(x, h, 1, H - h, 0x263829);
}
// Keep walls
rect(castX, castY + 12, 42, 22, 0x2a2d36);
rect(castX + 2, castY + 14, 38, 20, 0x393d48);
// Left & Right Towers
rect(castX - 6, castY, 14, 34, 0x2a2d36);
rect(castX - 4, castY + 2, 10, 32, 0x393d48);
rect(castX + 34, castY - 4, 15, 38, 0x2a2d36);
rect(castX + 36, castY - 2, 11, 36, 0x393d48);
// Crenellations
for (let x = castX - 6; x < castX + 8; x += 4) rect(x, castY - 3, 2, 3, 0x4a4f5c);
for (let x = castX + 34; x < castX + 49; x += 4) rect(x, castY - 7, 2, 3, 0x4a4f5c);
for (let x = castX + 8; x < castX + 34; x += 5) rect(x, castY + 9, 3, 3, 0x4a4f5c);
// Pointed roof & banner
rect(castX + 37, castY - 12, 9, 5, 0x2d5894);
rect(castX + 39, castY - 16, 5, 4, 0x3b7dd8);
rect(castX + 41, castY - 25, 1, 9, 0x1a1510);
rect(castX + 42, castY - 24, 9, 5, 0x3b7dd8);
rect(castX + 42, castY - 24, 9, 2, 0x76b1f7);
// Warm glowing castle windows
rect(castX + 1, castY + 10, 3, 5, 0xffd06b);
rect(castX + 40, castY + 6, 3, 5, 0xffd06b);
rect(castX + 18, castY + 18, 4, 6, 0xf0a84a);
// Gate glow
rect(castX + 14, castY + 28, 12, 6, 0x18130e);

// 5. Right Hill Outpost & Campfire
for (let x = 200; x < W; x++) {
  const h = Math.floor(148 - Math.sin(((x - 200) / 120) * Math.PI) * 20);
  rect(x, h, 1, H - h, 0x223325);
}
// Watchtower silhouette
rect(252, 114, 14, 24, 0x242830);
rect(250, 110, 18, 6, 0x8a2c26);
rect(257, 118, 4, 5, 0xffc85e);
rect(258, 101, 1, 9, 0x18130e);
rect(259, 102, 8, 4, 0xc94038);
// Warm campfire
circle(238, 134, 6, 0xff9a38, 70);
rect(236, 132, 4, 4, 0xffd46b);
rect(237, 130, 2, 3, 0xfff0aa);

// 6. Foreground Pine Forest Silhouette (framing bottom cleanly)
function drawPine(cx, baseY, h) {
  const w = Math.floor(h * 0.45);
  for (let i = 0; i < h; i++) {
    const t = i / h;
    const hw = Math.max(1, Math.floor(w * t * (0.7 + 0.3 * ((i % 5) / 4))));
    rect(cx - hw, baseY - h + i, hw * 2, 1, i % 6 < 2 ? 0x17261c : 0x1e3023);
  }
}
for (let x = -4; x < W + 8; x += 11) {
  if (x > 110 && x < 205) continue; // keep center river valley open for hero title
  const treeH = 22 + Math.floor(hash(x * 1.9) * 22);
  drawPine(x, H, treeH);
}
// Solid bottom earth band
for (let x = 0; x < W; x++) {
  const fy = Math.floor(172 + Math.sin(x * 0.035) * 4);
  rect(x, fy, 1, H - fy, 0x162219);
}

// Save PNG
const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(W, 0);
ihdr.writeUInt32BE(H, 4);
ihdr[8] = 8;
ihdr[9] = 6;
const raw = Buffer.alloc((W * 4 + 1) * H);
for (let y = 0; y < H; y++) {
  raw[y * (W * 4 + 1)] = 0;
  buf.copy(raw, y * (W * 4 + 1) + 1, y * W * 4, (y + 1) * W * 4);
}
const png = Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
fs.writeFileSync(OUT_PATH, png);
console.log(`Generated medieval landscape backdrop (${W}x${H}) at ${OUT_PATH}`);
