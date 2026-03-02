// deno-lint-ignore-file no-import-prefix

import { assertEquals } from "jsr:@std/assert@1";
import { decode } from "./mod.ts";
import sharp from "npm:sharp@^0.34.5";
import pixelmatch from "npm:pixelmatch@7";

async function check(raw: Uint8Array, w: number, h: number, channels: 3 | 4): Promise<void> {
  const webp = new Uint8Array(
    await sharp(raw, { raw: { width: w, height: h, channels } }).webp({ lossless: true }).toBuffer(),
  );
  const ref = await sharp(webp).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const expected = new Uint8Array(ref.data.buffer, ref.data.byteOffset, ref.data.byteLength);
  const actual = decode(webp);
  assertEquals(actual.width, ref.info.width);
  assertEquals(actual.height, ref.info.height);
  assertEquals(pixelmatch(actual.data, expected, undefined, actual.width, actual.height, { threshold: 0 }), 0);
}

let seed = 42;
function lcg(): number {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed;
}

// Synthetic generators

type Generator = {
  name: string;
  channels: 3 | 4;
  sizes: [number, number][];
  fill: (raw: Uint8Array, w: number, h: number) => void;
};

const generators: Generator[] = [
  {
    name: "solid",
    channels: 3,
    sizes: [[1, 1], [64, 64]],
    fill(raw) {
      for (let i = 0; i < raw.length; i += 3) {
        raw[i] = 100;
        raw[i + 1] = 150;
        raw[i + 2] = 200;
      }
    },
  },
  {
    name: "palette 2",
    channels: 3,
    sizes: [[3, 3], [64, 64]],
    fill(raw, w, h) {
      for (let i = 0; i < w * h; i++) {
        const v = (i & 1) * 255;
        raw[i * 3] = raw[i * 3 + 1] = raw[i * 3 + 2] = v;
      }
    },
  },
  {
    name: "palette 4",
    channels: 3,
    sizes: [[64, 64]],
    fill(raw, w, h) {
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
    sizes: [[64, 64], [127, 63]],
    fill(raw, w, h) {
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
    sizes: [[128, 128]],
    fill(raw, w, h) {
      // Local LCG to avoid mutating global seed; chaotic distribution defeats predictor transform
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
    sizes: [[256, 256], [100, 50]],
    fill(raw, w, h) {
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
    sizes: [[128, 128]],
    fill(raw, w, h) {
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
    sizes: [[64, 64], [256, 256], [50, 100]],
    fill(raw, w, h) {
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 3;
          const base = (x * 0.7 + y * 0.3) & 255;
          raw[i] = (base + ((lcg() >>> 23) & 31)) & 255;
          raw[i + 1] = (base + (lcg() & 31) + 30) & 255;
          raw[i + 2] = (base + (lcg() & 31) + 60) & 255;
        }
      }
    },
  },
  {
    name: "random",
    channels: 3,
    sizes: [[128, 128], [127, 63]],
    fill(raw) {
      for (let i = 0; i < raw.length; i++) raw[i] = (lcg() >>> 23) & 255;
    },
  },
  {
    name: "alpha",
    channels: 4,
    sizes: [[64, 64], [128, 128]],
    fill(raw, w, h) {
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 4;
          const base = (x * 0.7 + y * 0.3) & 255;
          raw[i] = (base + ((lcg() >>> 23) & 31)) & 255;
          raw[i + 1] = (base + (lcg() & 31) + 30) & 255;
          raw[i + 2] = (base + (lcg() & 31) + 60) & 255;
          raw[i + 3] = ((x * y) >> 2) & 255;
        }
      }
    },
  },
  {
    name: "binary alpha",
    channels: 4,
    sizes: [[64, 64]],
    fill(raw, w, h) {
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 4;
          raw[i] = (x * 4) & 255;
          raw[i + 1] = (y * 4) & 255;
          raw[i + 2] = 128;
          raw[i + 3] = ((x + y) & 1) * 255;
        }
      }
    },
  },
  {
    name: "transparent",
    channels: 4,
    sizes: [[32, 32]],
    fill(raw) {
      raw.fill(0);
    },
  },
];

for (const gen of generators) {
  for (const [w, h] of gen.sizes) {
    Deno.test(`${gen.name} ${w}x${h}`, async () => {
      const raw = new Uint8Array(w * h * gen.channels);
      gen.fill(raw, w, h);
      await check(raw, w, h, gen.channels);
    });
  }
}
