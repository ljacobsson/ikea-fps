// Builds the unpacked extension into dist/.
//   node scripts/build.mjs          one-off build
//   node scripts/build.mjs --watch  rebuild world.js on change
import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const root = path.resolve(import.meta.dirname, '..');
const src = path.join(root, 'src');
const dist = path.join(root, 'dist');
const dracoDir = path.join(root, 'node_modules/three/examples/jsm/libs/draco/gltf');
const watch = process.argv.includes('--watch');

fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(path.join(dist, 'draco'), { recursive: true });
fs.mkdirSync(path.join(dist, 'icons'), { recursive: true });

for (const f of ['manifest.json', 'content.js', 'content.css', 'world.html', 'world.css']) {
  fs.copyFileSync(path.join(src, f), path.join(dist, f));
}

// --- Draco decoder -----------------------------------------------------------
// MV3 extension pages can't spawn blob: workers, which is how three's DRACOLoader
// normally boots its decoder. Instead we ship the exact same worker source as a
// static file: the emscripten wrapper followed by the body of DRACOWorker().
fs.copyFileSync(path.join(dracoDir, 'draco_decoder.wasm'), path.join(dist, 'draco/draco_decoder.wasm'));
const loaderSrc = fs.readFileSync(path.join(root, 'node_modules/three/examples/jsm/loaders/DRACOLoader.js'), 'utf8');
const start = loaderSrc.indexOf('function DRACOWorker() {');
const end = loaderSrc.lastIndexOf('export {');
if (start < 0 || end < 0) throw new Error('Could not locate DRACOWorker in DRACOLoader.js');
const fnSrc = loaderSrc.slice(start, end);
const workerBody = fnSrc.slice(fnSrc.indexOf('{') + 1, fnSrc.lastIndexOf('}'));
fs.writeFileSync(
  path.join(dist, 'draco/draco-worker.js'),
  ['/* draco decoder */', fs.readFileSync(path.join(dracoDir, 'draco_wasm_wrapper.js'), 'utf8'), '', '/* worker */', workerBody].join('\n'),
);

// --- Icons ---------------------------------------------------------------------
for (const size of [16, 32, 48, 128]) {
  fs.writeFileSync(path.join(dist, `icons/icon${size}.png`), drawIcon(size));
}

// --- World bundle ----------------------------------------------------------------
const options = {
  entryPoints: [path.join(src, 'world/main.js')],
  bundle: true,
  format: 'iife',
  outfile: path.join(dist, 'world.js'),
  minify: !watch,
  sourcemap: true,
  target: 'chrome120',
  legalComments: 'none',
  logLevel: 'info',
  // three's DRACOLoader resolves its default decoder paths from import.meta.url at
  // module load; an IIFE has no import.meta, so give it the page URL (we override
  // the paths in draco.js anyway).
  define: { 'import.meta.url': 'location.href' },
};
if (watch) {
  const ctx = await esbuild.context(options);
  await ctx.watch();
} else {
  await esbuild.build(options);
}

// Isometric yellow flat-pack box on IKEA blue, rendered with 4x supersampling.
function drawIcon(size) {
  const ss = 4;
  const n = size * ss;
  const px = new Float32Array(size * size * 4);
  const blue = [0, 88, 163];
  const faces = [
    { color: [255, 219, 0], poly: [[0.5, 0.18], [0.84, 0.36], [0.5, 0.54], [0.16, 0.36]] },
    { color: [230, 180, 0], poly: [[0.16, 0.36], [0.5, 0.54], [0.5, 0.88], [0.16, 0.7]] },
    { color: [200, 150, 0], poly: [[0.5, 0.54], [0.84, 0.36], [0.84, 0.7], [0.5, 0.88]] },
  ];
  const inside = (poly, x, y) => {
    let c = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i];
      const [xj, yj] = poly[j];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
    }
    return c;
  };
  const r = 0.2; // corner radius of the background tile
  for (let sy = 0; sy < n; sy++) {
    for (let sx = 0; sx < n; sx++) {
      const x = (sx + 0.5) / n;
      const y = (sy + 0.5) / n;
      const cx = Math.min(Math.max(x, r), 1 - r);
      const cy = Math.min(Math.max(y, r), 1 - r);
      if ((x - cx) ** 2 + (y - cy) ** 2 > r * r) continue;
      let col = blue;
      for (const f of faces) if (inside(f.poly, x, y)) col = f.color;
      const o = (Math.floor(sy / ss) * size + Math.floor(sx / ss)) * 4;
      px[o] += col[0];
      px[o + 1] += col[1];
      px[o + 2] += col[2];
      px[o + 3] += 255;
    }
  }
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const o = (y * size + x) * 4;
      const a = px[o + 3];
      const d = y * (size * 4 + 1) + 1 + x * 4;
      raw[d] = a ? px[o] / (a / 255) : 0;
      raw[d + 1] = a ? px[o + 1] / (a / 255) : 0;
      raw[d + 2] = a ? px[o + 2] / (a / 255) : 0;
      raw[d + 3] = a / (ss * ss);
    }
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
