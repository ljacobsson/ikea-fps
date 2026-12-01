// Shared materials, textures and prop builders. Created once and reused by every hall.
import * as THREE from 'three';
import { arrowCanvas, artCanvas, concreteCanvas, toTexture, wallCanvas, woodCanvas } from './textures.js';

export function createKit(renderer) {
  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const tex = (canvas, opts) => toTexture(canvas, { anisotropy: aniso, ...opts });

  const concrete = tex(concreteCanvas(), { repeat: [1, 1] });
  const wall = tex(wallCanvas(), { repeat: [1, 1] });
  const wood = tex(woodCanvas());
  const arrow = tex(arrowCanvas());
  const woodFloor = tex(woodCanvas(), { repeat: [1, 1] });
  const art = Array.from({ length: 8 }, (_, i) => tex(artCanvas(i + 1)));

  const std = (params) => new THREE.MeshStandardMaterial(params);
  const mats = {
    floor: std({ map: concrete, color: 0xf2f2f2, roughness: 0.42, metalness: 0.0 }),
    woodFloor: std({ map: woodFloor, color: 0xf4e9da, roughness: 0.5 }),
    partition: std({ color: 0xf4f3f0, roughness: 0.9 }),
    frameOak: std({ map: wood, color: 0xe8d2b0, roughness: 0.6 }),
    frameBlack: std({ color: 0x202020, roughness: 0.5 }),
    pot: std({ color: 0xf0ede6, roughness: 0.6 }),
    potTerracotta: std({ color: 0xb8643f, roughness: 0.85 }),
    leaf: std({ color: 0x3f6b35, roughness: 0.7 }),
    leafLight: std({ color: 0x5e8c43, roughness: 0.7 }),
    fraktaYellow: std({ color: 0xffd200, roughness: 0.4 }),
    paper: std({ color: 0xfafafa, roughness: 0.9 }),
    ghost: std({ color: 0xffffff, roughness: 0.3, transparent: true, opacity: 0.18, depthWrite: false }),
    wall: std({ map: wall, roughness: 0.9 }),
    ceiling: std({ color: 0x3b4048, roughness: 1 }),
    duct: std({ color: 0xb8bcc2, roughness: 0.35, metalness: 0.85 }),
    stem: std({ map: wood, color: 0x8a6a4a, roughness: 0.9 }),
    ikeaBlue: std({ color: 0x0058a3, roughness: 0.5 }),
    ikeaYellow: std({ color: 0xffd300, roughness: 0.45 }),
    white: std({ color: 0xf2f1ee, roughness: 0.6 }),
    tableTop: std({ map: wood, color: 0xffffff, roughness: 0.6 }),
    black: std({ color: 0x1b1b1b, roughness: 0.6 }),
    metal: std({ color: 0xa9adb3, roughness: 0.35, metalness: 0.8 }),
    darkMetal: std({ color: 0x4a4e55, roughness: 0.5, metalness: 0.6 }),
    rubber: std({ color: 0x151515, roughness: 0.9 }),
    fraktaBlue: std({ color: 0x1356b8, roughness: 0.35, metalness: 0.05 }),
    lightFixture: new THREE.MeshBasicMaterial({ color: 0xfffdf0 }),
    lightHousing: std({ color: 0xd9dbde, roughness: 0.5, metalness: 0.5 }),
    arrow: new THREE.MeshBasicMaterial({
      map: arrow,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    }),
  };

  const colorMats = new Map();
  const colorMat = (hex, roughness = 0.75) => {
    const key = `${hex}:${roughness}`;
    if (!colorMats.has(key)) colorMats.set(key, std({ color: hex, roughness }));
    return colorMats.get(key);
  };

  const geo = {
    box: new THREE.BoxGeometry(1, 1, 1),
    cyl: new THREE.CylinderGeometry(0.5, 0.5, 1, 12),
    wheel: new THREE.CylinderGeometry(0.06, 0.06, 0.04, 12).rotateZ(Math.PI / 2),
    sphere: new THREE.SphereGeometry(0.5, 14, 10),
    pot: new THREE.CylinderGeometry(0.5, 0.38, 1, 16),
    plane: new THREE.PlaneGeometry(1, 1),
    floorQuad: new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
  };

  const artMats = art.map((map) => std({ map, roughness: 0.8 }));

  return { mats, geo, colorMat, artMats, textures: { concrete, wall, wood, woodFloor, arrow }, anisotropy: aniso };
}

/** Unit-box mesh scaled to w×h×d, positioned by its center. Shares geometry. */
export function box(kit, w, h, d, mat, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(kit.geo.box, mat);
  m.scale.set(w, h, d);
  m.position.set(x, y, z);
  return m;
}

export function cyl(kit, r, h, mat, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(kit.geo.cyl, mat);
  m.scale.set(r * 2, h, r * 2);
  m.position.set(x, y, z);
  return m;
}

function shadowed(group) {
  group.traverse((o) => {
    if (o.isMesh && !o.material.transparent) o.castShadow = true;
  });
  return group;
}

/** Small-item shopping trolley with a blue FRAKTA bag. Faces +z (handle at -z). */
export function shoppingTrolley(kit, { bag = true } = {}) {
  const g = new THREE.Group();
  const { mats } = kit;
  for (const [x, z] of [
    [-0.22, -0.35],
    [0.22, -0.35],
    [-0.2, 0.35],
    [0.2, 0.35],
  ]) {
    const w = new THREE.Mesh(kit.geo.wheel, mats.rubber);
    w.position.set(x, 0.06, z);
    g.add(w);
  }
  g.add(box(kit, 0.46, 0.03, 0.8, mats.metal, 0, 0.17, 0));
  g.add(box(kit, 0.03, 0.75, 0.03, mats.metal, -0.24, 0.55, -0.4));
  g.add(box(kit, 0.03, 0.75, 0.03, mats.metal, 0.24, 0.55, -0.4));
  g.add(box(kit, 0.03, 0.35, 0.03, mats.metal, -0.24, 0.35, 0.38));
  g.add(box(kit, 0.03, 0.35, 0.03, mats.metal, 0.24, 0.35, 0.38));
  // Wire basket.
  const basket = mats.metal;
  g.add(box(kit, 0.5, 0.02, 0.78, basket, 0, 0.55, 0));
  g.add(box(kit, 0.02, 0.32, 0.78, basket, -0.25, 0.71, 0));
  g.add(box(kit, 0.02, 0.32, 0.78, basket, 0.25, 0.71, 0));
  g.add(box(kit, 0.5, 0.32, 0.02, basket, 0, 0.71, 0.39));
  g.add(box(kit, 0.5, 0.32, 0.02, basket, 0, 0.71, -0.39));
  const handle = cyl(kit, 0.022, 0.56, mats.ikeaYellow, 0, 0.98, -0.43);
  handle.rotation.z = Math.PI / 2;
  g.add(handle);
  if (bag) {
    g.add(box(kit, 0.44, 0.34, 0.3, mats.fraktaBlue, 0, 0.78, 0.15));
    g.add(box(kit, 0.04, 0.18, 0.02, mats.ikeaYellow, -0.1, 1.0, 0.15));
    g.add(box(kit, 0.04, 0.18, 0.02, mats.ikeaYellow, 0.1, 1.0, 0.15));
  }
  return shadowed(g);
}

/** Potted plant: a pot with a cluster of foliage blobs. */
export function pottedPlant(kit, rand, size = 1) {
  const g = new THREE.Group();
  const { mats } = kit;
  const potH = 0.35 * size;
  const pot = new THREE.Mesh(kit.geo.pot, rand() > 0.5 ? mats.pot : mats.potTerracotta);
  pot.scale.set(0.4 * size, potH, 0.4 * size);
  pot.position.y = potH / 2;
  g.add(pot);
  const stemH = 0.3 + rand() * 0.9 * size;
  g.add(cyl(kit, 0.02 * size, stemH, mats.stem, 0, potH + stemH / 2, 0));
  const blobs = 5 + Math.floor(rand() * 5);
  for (let i = 0; i < blobs; i++) {
    const leaf = new THREE.Mesh(kit.geo.sphere, rand() > 0.5 ? mats.leaf : mats.leafLight);
    const r = (0.25 + rand() * 0.3) * size;
    leaf.scale.set(r, r * (0.6 + rand() * 0.5), r);
    const a = rand() * Math.PI * 2;
    const d = rand() * 0.25 * size;
    leaf.position.set(Math.cos(a) * d, potH + stemH + (rand() - 0.3) * 0.4 * size, Math.sin(a) * d);
    g.add(leaf);
  }
  return shadowed(g);
}

/** Framed print for a partition wall. Faces +z. */
export function framedArt(kit, rand, w, h) {
  const g = new THREE.Group();
  const frame = rand() > 0.5 ? kit.mats.frameOak : kit.mats.frameBlack;
  g.add(box(kit, w + 0.06, h + 0.06, 0.03, frame, 0, 0, 0));
  const mat = kit.artMats[Math.floor(rand() * kit.artMats.length)];
  const art = new THREE.Mesh(kit.geo.plane, mat);
  art.scale.set(w, h, 1);
  art.position.z = 0.017;
  g.add(art);
  return g;
}
