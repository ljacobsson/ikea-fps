// Procedural canvas textures: nothing here is downloaded, so the store works with
// whatever IKEA's APIs return and nothing else.
import * as THREE from 'three';

export const FONT = 'Verdana, "Noto Sans", "DejaVu Sans", Arial, sans-serif';
export const IKEA_BLUE = '#0058a3';
export const IKEA_YELLOW = '#ffdb00';

export function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashString(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  return h >>> 0;
}

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')];
}

export function toTexture(canvas, { repeat = null, srgb = true, anisotropy = 8 } = {}) {
  const tex = new THREE.CanvasTexture(canvas);
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = anisotropy;
  if (repeat) {
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeat[0], repeat[1]);
  }
  return tex;
}

/** Draw `fn(x, y)` at all wrap-around offsets so the result tiles seamlessly. */
function wrapped(size, x, y, r, fn) {
  for (const dx of [-size, 0, size]) {
    for (const dy of [-size, 0, size]) {
      if (x + dx + r < 0 || x + dx - r > size || y + dy + r < 0 || y + dy - r > size) continue;
      fn(x + dx, y + dy);
    }
  }
}

/** Polished warehouse concrete; one tile covers 4×4 m with 2 m slab joints. */
export function concreteCanvas() {
  const size = 1024;
  const [c, g] = makeCanvas(size, size);
  const rand = rng(7);
  g.fillStyle = '#a7aaad';
  g.fillRect(0, 0, size, size);
  for (let i = 0; i < 70; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 60 + rand() * 220;
    const light = rand() > 0.5;
    wrapped(size, x, y, r, (px, py) => {
      const grad = g.createRadialGradient(px, py, 0, px, py, r);
      grad.addColorStop(0, light ? 'rgba(255,255,255,0.07)' : 'rgba(40,40,45,0.07)');
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = grad;
      g.fillRect(px - r, py - r, r * 2, r * 2);
    });
  }
  for (let i = 0; i < 26000; i++) {
    const v = rand();
    g.fillStyle = v > 0.5 ? `rgba(255,255,255,${0.05 + rand() * 0.08})` : `rgba(30,30,30,${0.04 + rand() * 0.08})`;
    g.fillRect(rand() * size, rand() * size, 1 + rand() * 2, 1 + rand() * 2);
  }
  // Slab joints.
  g.strokeStyle = 'rgba(55,55,60,0.45)';
  g.lineWidth = 2;
  for (const p of [1, size / 2]) {
    g.beginPath();
    g.moveTo(p, 0);
    g.lineTo(p, size);
    g.moveTo(0, p);
    g.lineTo(size, p);
    g.stroke();
  }
  return c;
}


/** Painted block wall, one tile ≈ 4×4 m. */
export function wallCanvas() {
  const size = 512;
  const [c, g] = makeCanvas(size, size);
  const rand = rng(3);
  g.fillStyle = '#e6e7e8';
  g.fillRect(0, 0, size, size);
  for (let i = 0; i < 9000; i++) {
    g.fillStyle = `rgba(0,0,0,${rand() * 0.04})`;
    g.fillRect(rand() * size, rand() * size, 2, 2);
  }
  g.strokeStyle = 'rgba(120,120,125,0.25)';
  g.lineWidth = 2;
  const rowH = size / 10;
  for (let r = 0; r < 10; r++) {
    const y = r * rowH;
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(size, y);
    g.stroke();
    const offset = r % 2 ? size / 10 : 0;
    for (let x = offset; x < size; x += size / 5) {
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x, y + rowH);
      g.stroke();
    }
  }
  return c;
}

export function woodCanvas() {
  const w = 512;
  const h = 512;
  const [c, g] = makeCanvas(w, h);
  const rand = rng(11);
  g.fillStyle = '#dcc39a';
  g.fillRect(0, 0, w, h);
  for (let i = 0; i < 220; i++) {
    const y = rand() * h;
    g.strokeStyle = `rgba(${120 + rand() * 40},${80 + rand() * 30},40,${0.05 + rand() * 0.12})`;
    g.lineWidth = 1 + rand() * 3;
    g.beginPath();
    g.moveTo(0, y);
    for (let x = 0; x <= w; x += 32) g.lineTo(x, y + Math.sin(x * 0.02 + i) * 3);
    g.stroke();
  }
  return c;
}

export function arrowCanvas() {
  const [c, g] = makeCanvas(256, 256);
  g.fillStyle = 'rgba(255, 210, 0, 0.92)';
  g.beginPath();
  g.moveTo(128, 18);
  g.lineTo(226, 120);
  g.lineTo(166, 120);
  g.lineTo(166, 238);
  g.lineTo(90, 238);
  g.lineTo(90, 120);
  g.lineTo(30, 120);
  g.closePath();
  g.fill();
  return c;
}

function fitFont(g, text, maxWidth, size, weight = 'bold', min = 10) {
  let s = size;
  do {
    g.font = `${weight} ${s}px ${FONT}`;
    if (g.measureText(text).width <= maxWidth) break;
    s -= 2;
  } while (s > min);
  return s;
}

function wrapLines(g, text, maxWidth, maxLines) {
  const words = String(text).split(/\s+/);
  const lines = [];
  let line = '';
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (g.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = w;
      if (lines.length === maxLines) break;
    } else {
      line = test;
    }
  }
  if (lines.length < maxLines && line) lines.push(line);
  if (lines.length === maxLines && words.join(' ').length > lines.join(' ').length) {
    lines[maxLines - 1] = lines[maxLines - 1].replace(/\s*\S*$/, '…');
  }
  return lines;
}

/**
 * Generic sign: rows of centered text on a solid background.
 * rows: [{ text, size, color, weight }]
 */
export function signCanvas({ width = 1024, height = 256, bg = IKEA_BLUE, rows, border = null, image = null }) {
  const [c, g] = makeCanvas(width, height);
  g.fillStyle = bg;
  g.fillRect(0, 0, width, height);
  if (border) {
    g.strokeStyle = border;
    g.lineWidth = height * 0.04;
    g.strokeRect(g.lineWidth / 2, g.lineWidth / 2, width - g.lineWidth, height - g.lineWidth);
  }
  let textLeft = width * 0.05;
  let textWidth = width * 0.9;
  if (image) {
    const pad = height * 0.1;
    const s = height - pad * 2;
    g.fillStyle = '#fff';
    g.fillRect(width - s - pad, pad, s, s);
    const scale = Math.min(s / image.width, s / image.height) * 0.92;
    const iw = image.width * scale;
    const ih = image.height * scale;
    g.drawImage(image, width - pad - s / 2 - iw / 2, pad + s / 2 - ih / 2, iw, ih);
    textWidth = width - s - pad * 3 - textLeft;
  }
  const total = rows.reduce((sum, r) => sum + r.size * 1.15, 0);
  let y = (height - total) / 2;
  g.textBaseline = 'top';
  g.textAlign = 'center';
  for (const row of rows) {
    const size = fitFont(g, row.text, textWidth, row.size, row.weight ?? 'bold');
    g.fillStyle = row.color ?? '#fff';
    g.fillText(row.text, textLeft + textWidth / 2, y + (row.size - size) / 2);
    y += row.size * 1.15;
  }
  return c;
}


/**
 * IKEA-style shelf tag: name, description, price, and the self-serve pickup location.
 */
export function priceTagCanvas(product, { s, aisle, bin, article }) {
  const W = 512;
  const H = 680;
  const [c, g] = makeCanvas(W, H);
  const pad = 30;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, W, H);
  g.textAlign = 'left';
  g.textBaseline = 'top';

  let y = pad;
  g.fillStyle = '#111';
  fitFont(g, product.name.toUpperCase(), W - pad * 2, 64, '900');
  g.fillText(product.name.toUpperCase(), pad, y);
  y += 76;

  g.font = `400 30px ${FONT}`;
  g.fillStyle = '#333';
  for (const line of wrapLines(g, product.type, W - pad * 2, 2)) {
    g.fillText(line, pad, y);
    y += 38;
  }
  if (product.measure) {
    g.font = `400 26px ${FONT}`;
    g.fillStyle = '#666';
    g.fillText(product.measure, pad, y + 4);
    y += 40;
  }

  y = Math.max(y + 16, 250);
  const offer = !!product.prevPrice;
  if (offer) {
    g.fillStyle = IKEA_YELLOW;
    g.fillRect(pad - 10, y - 8, W - pad * 2 + 20, 150);
  }
  g.fillStyle = '#111';
  fitFont(g, product.price, W - pad * 2, 104, '900');
  g.fillText(product.price, pad, y);
  y += 112;
  if (offer) {
    g.font = `400 22px ${FONT}`;
    g.fillStyle = '#333';
    const label = `${product.priceLabel ?? ''} ${product.prevPrice}`.trim();
    g.fillText(label, pad, y);
  }
  y += 50;

  if (product.rating) {
    g.font = `400 26px ${FONT}`;
    g.fillStyle = '#111';
    const stars = Math.round(product.rating);
    g.fillText('★'.repeat(stars) + '☆'.repeat(5 - stars), pad, y);
    g.fillStyle = '#666';
    g.fillText(`(${product.ratingCount})`, pad + 170, y);
  }

  // Pickup band at the bottom.
  const bandH = 170;
  g.fillStyle = '#111';
  g.fillRect(0, H - bandH, W, bandH);
  g.fillStyle = IKEA_YELLOW;
  g.font = `bold 24px ${FONT}`;
  g.fillText(s.pickup.toUpperCase(), pad, H - bandH + 18);
  g.fillStyle = '#fff';
  g.font = `bold 30px ${FONT}`;
  g.fillText(`${s.aisle}`, pad, H - bandH + 58);
  g.fillText(`${s.bin}`, W / 2, H - bandH + 58);
  g.font = `900 56px ${FONT}`;
  g.fillText(String(aisle), pad, H - bandH + 92);
  g.fillText(String(bin).padStart(2, '0'), W / 2, H - bandH + 92);
  g.fillStyle = '#111';
  g.font = `400 22px ${FONT}`;
  g.fillText(`${s.article} ${article}`, pad, H - bandH - 36);
  return c;
}

/** Glowing "next department" backdrop seen through a doorway. */
export function portalCanvas(name, subtitle) {
  const W = 1024;
  const H = 1024;
  const [c, g] = makeCanvas(W, H);
  const grad = g.createRadialGradient(W / 2, H * 0.55, 40, W / 2, H * 0.55, W * 0.75);
  grad.addColorStop(0, '#fffdf2');
  grad.addColorStop(0.5, '#f3ead0');
  grad.addColorStop(1, '#c9b98e');
  g.fillStyle = grad;
  g.fillRect(0, 0, W, H);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = IKEA_BLUE;
  fitFont(g, name, W * 0.85, 110, '900');
  g.fillText(name, W / 2, H * 0.36);
  g.font = `bold 48px ${FONT}`;
  g.fillStyle = '#333';
  g.fillText(subtitle, W / 2, H * 0.48);
  g.fillStyle = IKEA_YELLOW;
  g.font = `900 200px ${FONT}`;
  g.fillText('↑', W / 2, H * 0.72);
  return c;
}

export function bubbleCanvas(text) {
  const [c, g] = makeCanvas(512, 160);
  g.font = `bold 52px ${FONT}`;
  const w = Math.min(480, g.measureText(text).width + 60);
  const x = (512 - w) / 2;
  g.fillStyle = 'rgba(255,255,255,0.96)';
  g.strokeStyle = 'rgba(0,0,0,0.25)';
  g.lineWidth = 4;
  g.beginPath();
  g.roundRect(x, 8, w, 100, 30);
  g.moveTo(236, 106);
  g.lineTo(256, 150);
  g.lineTo(276, 106);
  g.fill();
  g.stroke();
  g.fillStyle = '#111';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, 256, 60, w - 30);
  return c;
}

/** Simple abstract poster art, in the spirit of IKEA's frame inserts. */
export function artCanvas(seed) {
  const [c, g] = makeCanvas(256, 320);
  const rand = rng(seed * 97);
  const palettes = [
    ['#efe6d8', '#c96f4a', '#2f4858', '#e9b44c'],
    ['#f4f1ea', '#1d3557', '#a8dadc', '#e63946'],
    ['#e9e4dc', '#6b705c', '#cb997e', '#3f4238'],
    ['#f7efe5', '#264653', '#2a9d8f', '#f4a261'],
    ['#fdfaf3', '#111111', '#d4a373', '#ccd5ae'],
  ];
  const pal = palettes[Math.floor(rand() * palettes.length)];
  g.fillStyle = pal[0];
  g.fillRect(0, 0, 256, 320);
  const style = seed % 4;
  for (let i = 0; i < 5; i++) {
    g.fillStyle = pal[1 + Math.floor(rand() * 3)];
    g.globalAlpha = 0.85;
    if (style === 0) {
      g.beginPath();
      g.arc(40 + rand() * 176, 50 + rand() * 220, 20 + rand() * 70, 0, Math.PI * 2);
      g.fill();
    } else if (style === 1) {
      g.fillRect(rand() * 200, rand() * 260, 30 + rand() * 120, 20 + rand() * 120);
    } else if (style === 2) {
      g.beginPath();
      const x = 30 + rand() * 196;
      g.arc(x, 320, 40 + rand() * 90, Math.PI, 0);
      g.fill();
    } else {
      g.lineWidth = 6 + rand() * 18;
      g.strokeStyle = g.fillStyle;
      g.beginPath();
      g.moveTo(rand() * 256, rand() * 320);
      g.bezierCurveTo(rand() * 256, rand() * 320, rand() * 256, rand() * 320, rand() * 256, rand() * 320);
      g.stroke();
    }
  }
  g.globalAlpha = 1;
  return c;
}
