// deno-lint-ignore-file no-import-prefix

import { decode } from "./mod.ts";
import sharp from "npm:sharp@^0.34.5";
import { decode as jsquashDecode } from "npm:@jsquash/webp@1";

async function toWebp(input: sharp.Sharp): Promise<Uint8Array> {
  return new Uint8Array(await input.webp({ lossless: true }).toBuffer());
}

let seed = 42;
function lcg(): number {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed;
}

// Generators: each returns raw pixel buffer for a given size

type Generator = {
  name: string;
  channels: 3 | 4;
  fill: (raw: Uint8Array, w: number, h: number) => void;
};

const generators: Generator[] = [
  {
    name: "palette 2",
    channels: 3,
    fill(raw, w, h) {
      // 2 colors → 1-bit packing (packing=3)
      for (let i = 0; i < w * h; i++) {
        const v = (i & 1) * 255;
        raw[i * 3] = raw[i * 3 + 1] = raw[i * 3 + 2] = v;
      }
    },
  },
  {
    name: "palette 4",
    channels: 3,
    fill(raw, w, h) {
      // 4 colors → 2-bit packing (packing=2)
      const colors = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 0]];
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const c = colors[(x + y * 2) & 3];
          const i = (y * w + x) * 3;
          raw[i] = c[0];
          raw[i + 1] = c[1];
          raw[i + 2] = c[2];
        }
      }
    },
  },
  {
    name: "palette 16",
    channels: 3,
    fill(raw, w, h) {
      // 16 colors → 4-bit packing (packing=1)
      const blockSize = Math.max(1, w >> 2);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const idx = (Math.trunc(y / blockSize) * 4 + Math.trunc(x / blockSize)) & 15;
          const i = (y * w + x) * 3;
          raw[i] = idx * 17;
          raw[i + 1] = (15 - idx) * 17;
          raw[i + 2] = (idx * 37) & 255;
        }
      }
    },
  },
  {
    name: "palette 256",
    channels: 3,
    fill(raw, w, h) {
      // 256 colors, chaotic spatial distribution → color_indexing (packing=0)
      let s = 7;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          s = (s * 1103515245 + 12345) & 0x7fffffff;
          const idx = (s >>> 23) & 255;
          const i = (y * w + x) * 3;
          raw[i] = idx;
          raw[i + 1] = (idx * 127 + 64) & 255;
          raw[i + 2] = (idx * 53) & 255;
        }
      }
    },
  },
  {
    name: "gradient",
    channels: 3,
    fill(raw, w, h) {
      // Smooth gradient
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 3;
          raw[i] = (x * 255 / w) & 255;
          raw[i + 1] = (y * 255 / h) & 255;
          raw[i + 2] = ((x + y) * 127 / (w + h)) & 255;
        }
      }
    },
  },
  {
    name: "repeated",
    channels: 3,
    fill(raw, w, h) {
      // Tiled 8x8 pattern
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 3;
          const tx = x & 7;
          const ty = y & 7;
          raw[i] = (tx * 36) & 255;
          raw[i + 1] = (ty * 36) & 255;
          raw[i + 2] = ((tx + ty) * 18) & 255;
        }
      }
    },
  },
  {
    name: "photo-like",
    channels: 3,
    fill(raw, w, h) {
      // Spatially correlated noise
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 3;
          const base = (x * 0.7 + y * 0.3) & 255;
          raw[i] = (base + ((lcg() >>> 23) & 31)) & 255;
          raw[i + 1] = (base + ((lcg() >>> 23) & 31) + 30) & 255;
          raw[i + 2] = (base + ((lcg() >>> 23) & 31) + 60) & 255;
        }
      }
    },
  },
  {
    name: "alpha",
    channels: 4,
    fill(raw, w, h) {
      // Photo-like with varying transparency
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 4;
          const base = (x * 0.7 + y * 0.3) & 255;
          raw[i] = (base + ((lcg() >>> 23) & 31)) & 255;
          raw[i + 1] = (base + ((lcg() >>> 23) & 31) + 30) & 255;
          raw[i + 2] = (base + ((lcg() >>> 23) & 31) + 60) & 255;
          raw[i + 3] = ((x * y) >> 2) & 255;
        }
      }
    },
  },
];

const sizes = [32, 64, 128, 256, 512, 1024, 2048, 4096, 8192];

// Generate all combinations

const images = new Map<string, Uint8Array>();

for (const gen of generators) {
  for (const size of sizes) {
    const raw = new Uint8Array(size * size * gen.channels);
    gen.fill(raw, size, size);
    const webp = await toWebp(sharp(raw, { raw: { width: size, height: size, channels: gen.channels } }));

    const key = `${gen.name} ${size}x${size}`;
    images.set(key, webp);
  }
}

// Register benchmarks

for (const [key, webp] of images) {
  Deno.bench({ name: "@nktkas/webp", group: key, baseline: true }, () => {
    decode(webp);
  });

  Deno.bench({ name: "sharp", group: key }, async () => {
    await sharp(webp).raw().toBuffer({ resolveWithObject: true });
  });

  Deno.bench({ name: "@jsquash/webp", group: key }, async () => {
    await jsquashDecode(webp.buffer as ArrayBuffer);
  });
}
