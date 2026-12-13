/*
 * Generates the Avenoris application icons.
 *
 * The icons are drawn here instead of shipped as an opaque binary so the mark,
 * the palette and the maskable safe area stay auditable in the repository.
 * Output: deploy/os/icons/*.png (opaque RGBA, no external service).
 */
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const root = fileURLToPath(new URL("..", import.meta.url));
const outDir = join(root, "deploy/os/icons");
mkdirSync(outDir, { recursive: true });

const BG = [19, 17, 15];
const EDGE = [42, 37, 32];
const INK = [238, 232, 221];
const ACCENT = [198, 131, 86];

/* The monogram is drawn from three polygons: two legs and a crossbar. */
const GLYPH = [
  [[0.455, 0.255], [0.525, 0.255], [0.345, 0.755], [0.275, 0.755]],
  [[0.475, 0.255], [0.545, 0.255], [0.725, 0.755], [0.655, 0.755]],
  [[0.372, 0.545], [0.628, 0.545], [0.628, 0.618], [0.372, 0.618]],
];

const CRC = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return (buffer) => {
    let c = 0xffffffff;
    for (let i = 0; i < buffer.length; i += 1) c = table[(c ^ buffer[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
})();

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(CRC(body), 0);
  return Buffer.concat([length, body, crc]);
}

function encodePng(size, pixels) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // RGBA
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y += 1) {
    const row = y * (size * 4 + 1);
    raw[row] = 0;
    pixels.copy(raw, row + 1, y * size * 4, (y + 1) * size * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function inside(polygon, x, y) {
  let hit = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const [xi, yi] = polygon[i];
    const [xj, yj] = polygon[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

/* 3x3 supersampling gives a clean edge at every size, including the 32 px
   favicon, without an image library. Full-bleed means the background reaches
   every edge: Android and iOS apply their own mask, so a transparent corner
   would show as a black notch. */
function render(size, glyphScale, { fullBleed = false, radius = 0.2 } = {}) {
  const pixels = Buffer.alloc(size * size * 4);
  const samples = 3;
  const dot = { x: 0.5, y: 0.812, r: 0.036 };
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let bgHits = 0;
      let glyphHits = 0;
      let accentHits = 0;
      let edgeHits = 0;
      for (let sy = 0; sy < samples; sy += 1) {
        for (let sx = 0; sx < samples; sx += 1) {
          const u = (x + (sx + 0.5) / samples) / size;
          const v = (y + (sy + 0.5) / samples) / size;
          const inset = 0.004;
          let inShape = true;
          if (!fullBleed) {
            const cx = Math.min(Math.max(u, radius + inset), 1 - radius - inset);
            const cy = Math.min(Math.max(v, radius + inset), 1 - radius - inset);
            inShape =
              Math.hypot(u - cx, v - cy) <= radius - inset &&
              u >= inset &&
              u <= 1 - inset &&
              v >= inset &&
              v <= 1 - inset;
          }
          if (!inShape) continue;
          bgHits += 1;
          const edge = fullBleed
            ? u < 0.004 || u > 0.996 || v < 0.004 || v > 0.996
            : u < 0.012 || u > 0.988 || v < 0.012 || v > 0.988;
          if (edge) edgeHits += 1;
          const gu = (u - 0.5) / glyphScale + 0.5;
          const gv = (v - 0.5) / glyphScale + 0.5;
          for (const polygon of GLYPH) {
            if (inside(polygon, gu, gv)) {
              glyphHits += 1;
              break;
            }
          }
          if (Math.hypot(u - dot.x, v - dot.y) <= dot.r * glyphScale) accentHits += 1;
        }
      }
      const total = samples * samples;
      const offset = (y * size + x) * 4;
      const edgeMix = Math.min(1, edgeHits / total);
      const base = BG.map((value, index) => value + (EDGE[index] - value) * edgeMix);
      let color = base;
      if (bgHits) {
        const glyphMix = glyphHits / total;
        const accentMix = accentHits / total;
        color = base.map(
          (value, index) =>
            value * (1 - glyphMix) +
            INK[index] * glyphMix +
            (ACCENT[index] - INK[index]) * glyphMix * accentMix,
        );
      }
      const alpha = Math.round(255 * Math.min(1, bgHits / total));
      pixels[offset] = Math.round(color[0]);
      pixels[offset + 1] = Math.round(color[1]);
      pixels[offset + 2] = Math.round(color[2]);
      pixels[offset + 3] = alpha;
    }
  }
  return encodePng(size, pixels);
}

const outputs = [
  ["icon-192.png", 192, 0.78, { fullBleed: true }],
  ["icon-512.png", 512, 0.78, { fullBleed: true }],
  ["icon-maskable-192.png", 192, 0.9, { fullBleed: true, radius: 0 }],
  ["icon-maskable-512.png", 512, 0.9, { fullBleed: true, radius: 0 }],
  ["apple-touch-icon.png", 180, 0.76, { fullBleed: true, radius: 0 }],
  ["favicon-32.png", 32, 0.84, { fullBleed: true, radius: 0 }],
];

for (const [name, size, scale, options] of outputs) {
  const png = render(size, scale, options);
  writeFileSync(join(outDir, name), png);
  console.log(`${name} ${size}x${size} ${(png.length / 1024).toFixed(1)} KiB`);
}
