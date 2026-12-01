// Builds the static geometry of one showroom department from a layout plan.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { DIM, sideVector } from './layout.js';
import { box, cyl, framedArt, pottedPlant } from './kit.js';
import { IKEA_BLUE, IKEA_YELLOW, hashString, portalCanvas, rng, signCanvas, toTexture } from './textures.js';

const C = DIM.cell;
const TUNNEL = 3.5;
const FRAME_BACK = 0.31; // the door frame reaches 0.3 m into the tunnel
const DOOR_ROT = { N: 0, S: Math.PI, E: -Math.PI / 2, W: Math.PI / 2 };
// Soft wall paints and rug colours for the room settings.
const PAINTS = [0xe8e2d6, 0xc9d6cf, 0xd9c7b8, 0xb8c6d4, 0xefe9dd, 0x9fb3a3, 0xd6b8a4, 0x8fa5b5, 0xf2efe8, 0xe3d3c0, 0x6f8a80, 0xcfc6e0];
const RUGS = [0xd8cfc0, 0x8a9a8c, 0xc4a484, 0x5d6b7a, 0xe6e0d4, 0xa86f5b, 0x3e4a52];

/**
 * @param doors [{ ...doorSlot, node, kind: 'link'|'back'|'exit' }]
 */
export function buildHall({ kit, plan, doors, dept, s, api, productCount }) {
  const group = new THREE.Group();
  const colliders = [];
  const disposables = [];
  const instanced = new Map();
  const rand = rng(hashString(dept.id));
  const H = DIM.height;
  const { bounds } = plan;
  const { mats } = kit;
  let disposed = false;

  const track = (x) => (disposables.push(x), x);
  const add = (obj, parent = group) => (parent.add(obj), obj);
  const collide = (x0, x1, z0, z1) =>
    colliders.push({ x0: Math.min(x0, x1), x1: Math.max(x0, x1), z0: Math.min(z0, z1), z1: Math.max(z0, z1) });
  const signTexture = (canvas) => track(toTexture(canvas, { anisotropy: kit.anisotropy }));
  const signMaterial = (tex) =>
    track(new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: 0.45, roughness: 0.7 }));
  const plane = (w, h, mat) => {
    const m = new THREE.Mesh(kit.geo.plane, mat);
    m.scale.set(w, h, 1);
    return m;
  };
  // Collect transforms per key and emit one InstancedMesh each at the end.
  const inst = (key, mat, x, y, z, sx, sy, sz, { color = null, rotY = 0, cast = true, geometry = kit.geo.box } = {}) => {
    if (!instanced.has(key)) instanced.set(key, { mat, geometry, cast, items: [] });
    instanced.get(key).items.push({ x, y, z, sx, sy, sz, color, rotY });
  };
  const faceRot = (nx, nz) => Math.atan2(nx, nz);

  // --- Floors & ceiling ------------------------------------------------------------
  const W = bounds.x1 - bounds.x0;
  const L = bounds.z1 - bounds.z0;
  const cx = (bounds.x0 + bounds.x1) / 2;
  const cz = (bounds.z0 + bounds.z1) / 2;
  const floorGeo = track(new THREE.PlaneGeometry(W, L));
  scaleUV(floorGeo, W / 4, L / 4);
  floorGeo.rotateX(-Math.PI / 2);
  const floor = add(new THREE.Mesh(floorGeo, mats.floor));
  floor.position.set(cx, 0, cz);
  floor.receiveShadow = true;

  const ceiling = add(plane(W, L, mats.ceiling));
  ceiling.rotation.x = Math.PI / 2;
  ceiling.position.set(cx, H, cz);
  const ductAlongX = W > L;
  for (const off of [-0.25, 0.25]) {
    const duct = add(cyl(kit, 0.4, ductAlongX ? W : L, mats.duct, ductAlongX ? cx : cx + off * W, H - 0.9, ductAlongX ? cz + off * L : cz));
    if (ductAlongX) duct.rotation.z = Math.PI / 2;
    else duct.rotation.x = Math.PI / 2;
  }

  for (const c of plan.cells.values()) {
    if (c.room) inst('wood', mats.woodFloor, c.x, 0.01, c.z, C, 0.02, C, { cast: false });
    inst('downlight', mats.lightFixture, c.x, H - 0.03, c.z, 0.35, 0.02, 0.35, { geometry: kit.geo.cyl, cast: false });
    inst('downlightRing', mats.lightHousing, c.x, H - 0.02, c.z, 0.45, 0.02, 0.45, { geometry: kit.geo.cyl, cast: false });
  }

  // --- Outer walls (with a blue band) and room partitions ------------------------
  const outerGeo = track(new THREE.BoxGeometry(C, H, DIM.outerT));
  scaleBoxUV(outerGeo, C, H, DIM.outerT);
  const lintelH = H - DIM.doorH - 0.3;
  const lintelGeo = track(new THREE.BoxGeometry(C, lintelH, DIM.outerT));
  scaleBoxUV(lintelGeo, C, lintelH, DIM.outerT);
  const outerWall = (e, geometry, y, solid) => {
    const mx = (e.ax + e.bx) / 2 - (e.nx * DIM.outerT) / 2;
    const mz = (e.az + e.bz) / 2 - (e.nz * DIM.outerT) / 2;
    inst(`outer:${geometry.uuid}`, mats.wall, mx, y, mz, 1, 1, 1, { geometry, rotY: faceRot(e.nx, e.nz), cast: false });
    const fx = (e.ax + e.bx) / 2 + e.nx * 0.01;
    const fz = (e.az + e.bz) / 2 + e.nz * 0.01;
    inst('band', mats.ikeaBlue, fx, 4.2, fz, C, 0.7, 1, { geometry: kit.geo.plane, rotY: faceRot(e.nx, e.nz), cast: false });
    inst('stripe', mats.ikeaYellow, fx, 3.78, fz, C, 0.1, 1, { geometry: kit.geo.plane, rotY: faceRot(e.nx, e.nz), cast: false });
    if (solid) collide(e.ax - e.nx * DIM.outerT, e.bx, e.az - e.nz * DIM.outerT, e.bz);
  };
  for (const e of plan.outerEdges) outerWall(e, outerGeo, H / 2, true);
  for (const d of doors) {
    const v = sideVector(d.wall);
    const along = { x: Math.abs(v.z), z: Math.abs(v.x) };
    outerWall(
      { ax: d.x - (along.x * C) / 2, az: d.z - (along.z * C) / 2, bx: d.x + (along.x * C) / 2, bz: d.z + (along.z * C) / 2, nx: -v.x, nz: -v.z },
      lintelGeo,
      DIM.doorH + 0.3 + lintelH / 2,
      false,
    );
  }

  for (const p of plan.partitions) {
    const len = Math.hypot(p.bx - p.ax, p.bz - p.az);
    const alongX = Math.abs(p.bz - p.az) < 1e-6;
    const mx = (p.ax + p.bx) / 2;
    const mz = (p.az + p.bz) / 2;
    const t = DIM.partitionT;
    inst('partition', mats.partition, mx, DIM.partitionH / 2, mz, alongX ? len + t : t, DIM.partitionH, alongX ? t : len + t);
    inst('cap', mats.frameOak, mx, DIM.partitionH + 0.02, mz, alongX ? len + t + 0.02 : t + 0.04, 0.04, alongX ? t + 0.04 : len + t + 0.02, { cast: false });
    if (alongX) collide(p.ax - t / 2, p.bx + t / 2, mz - t / 2, mz + t / 2);
    else collide(mx - t / 2, mx + t / 2, p.az - t / 2, p.bz + t / 2);
  }

  // --- Room settings: paint, art, plants, rugs -------------------------------------
  for (const room of plan.rooms) {
    const paint = kit.colorMat(PAINTS[room.paint % PAINTS.length], 0.95);
    for (const seg of room.segments) {
      const off = seg.outer ? 0.012 : DIM.partitionT / 2 + 0.004;
      const p = add(plane(seg.len - 0.02, DIM.partitionH - 0.04, paint));
      p.position.set((seg.ax + seg.bx) / 2 + seg.nx * off, (DIM.partitionH - 0.04) / 2, (seg.az + seg.bz) / 2 + seg.nz * off);
      p.rotation.y = faceRot(seg.nx, seg.nz);
    }
    for (const d of room.decor) {
      if (d.type === 'art') {
        const art = add(framedArt(kit, rand, d.size, d.size * 1.3));
        art.position.set(d.x, 1.7, d.z);
        art.rotation.y = d.rotY;
      } else if (d.type === 'plant') {
        const plant = add(pottedPlant(kit, rand, d.size));
        plant.position.set(d.x, 0.02, d.z);
        collide(d.x - 0.3, d.x + 0.3, d.z - 0.3, d.z + 0.3);
      } else if (d.type === 'rug') {
        const rug = add(box(kit, d.w, 0.012, d.d, kit.colorMat(RUGS[d.color % RUGS.length], 1), d.x, 0.026, d.z));
        rug.rotation.y = d.rotY;
        rug.receiveShadow = true;
      }
    }
  }

  // --- Doors to other departments -----------------------------------------------------
  const builtDoors = doors.map((d) => buildDoor({ ...d, rot: DOOR_ROT[d.wall] }));

  function buildDoor(door) {
    const g = add(new THREE.Group());
    g.position.set(door.x, 0, door.z);
    g.rotation.y = door.rot;
    const w = door.width;
    const dh = DIM.doorH;
    add(box(kit, 0.3, dh + 0.3, 0.6, mats.ikeaBlue, -w / 2 - 0.15, (dh + 0.3) / 2, 0), g);
    add(box(kit, 0.3, dh + 0.3, 0.6, mats.ikeaBlue, w / 2 + 0.15, (dh + 0.3) / 2, 0), g);
    add(box(kit, w + 0.6, 0.3, 0.6, mats.ikeaBlue, 0, dh + 0.15, 0), g);
    // Tunnel out of the hall, closed by a glowing view of the next department.
    const tFloor = add(plane(w, TUNNEL, mats.floor), g);
    tFloor.rotation.x = -Math.PI / 2;
    tFloor.position.set(0, 0.002, -TUNNEL / 2);
    // The tunnel starts just behind the frame (which is 0.6 deep) so no faces overlap
    // the frame's and z-fight.
    const tLen = TUNNEL - FRAME_BACK;
    const tMid = -(FRAME_BACK + TUNNEL) / 2;
    add(box(kit, 0.2, dh, tLen, mats.wall, -w / 2 - 0.1, dh / 2, tMid), g);
    add(box(kit, 0.2, dh, tLen, mats.wall, w / 2 + 0.1, dh / 2, tMid), g);
    add(box(kit, w + 0.4, 0.2, tLen, mats.ceiling, 0, dh + 0.1, tMid), g);

    const name = door.kind === 'exit' ? s.exit : door.node.name;
    const label = door.kind === 'back' ? s.backTo : door.kind === 'exit' ? '' : s.goTo;
    const portal = add(plane(w, dh, track(new THREE.MeshBasicMaterial({ map: signTexture(portalCanvas(name, label)) }))), g);
    portal.position.set(0, dh / 2, -TUNNEL + 0.01);

    const signW = 4.2;
    const signRows = () => [...(label ? [{ text: label, size: 46, color: IKEA_YELLOW }] : []), { text: name, size: 96, color: '#fff' }];
    const tex = signTexture(signCanvas({ width: 1024, height: 256, bg: IKEA_BLUE, rows: signRows() }));
    const sign = add(plane(signW, signW / 4, signMaterial(tex)), g);
    sign.position.set(0, dh + 0.4 + signW / 8, 0.32);
    add(box(kit, signW + 0.1, signW / 4 + 0.1, 0.06, mats.darkMetal, 0, dh + 0.4 + signW / 8, 0.27), g);
    if (door.node?.image) {
      api
        .imageBitmap(door.node.image, 256)
        .then((bitmap) => {
          if (!disposed) {
            tex.image = signCanvas({ width: 1024, height: 256, bg: IKEA_BLUE, rows: signRows(), image: bitmap });
            tex.needsUpdate = true;
          }
          bitmap.close();
        })
        .catch(() => {});
    }

    const toWorld = (lx, lz) => ({
      x: door.x + lx * Math.cos(door.rot) + lz * Math.sin(door.rot),
      z: door.z - lx * Math.sin(door.rot) + lz * Math.cos(door.rot),
    });
    const swap = Math.abs(Math.sin(door.rot)) > 0.5;
    const worldBox = (bx, bz, hx, hz) => {
      const c = toWorld(bx, bz);
      const [ex, ez] = swap ? [hz, hx] : [hx, hz];
      return { x0: c.x - ex, x1: c.x + ex, z0: c.z - ez, z1: c.z + ez };
    };
    for (const b of [worldBox(-w / 2 - 0.1, -TUNNEL / 2, 0.1, TUNNEL / 2), worldBox(w / 2 + 0.1, -TUNNEL / 2, 0.1, TUNNEL / 2), worldBox(0, -TUNNEL - 0.1, w / 2, 0.1)]) {
      collide(b.x0, b.x1, b.z0, b.z1);
    }
    return {
      ...door,
      name,
      trigger: worldBox(0, -TUNNEL / 2 - 0.6, w / 2, TUNNEL / 2 - 0.6),
      front: toWorld(0, 1.8),
      inside: toWorld(0, -TUNNEL + 0.8),
      inward: { x: Math.sin(door.rot), z: Math.cos(door.rot) },
    };
  }

  // --- The path: arrows, linear lights, shortcut signs --------------------------------
  const { path } = plan;
  const exitDoor = builtDoors.find((d) => d.slotKind === 'exit');
  path.forEach((c, i) => {
    const next = path[i + 1] ?? exitDoor;
    const fx = next.x - c.x;
    const fz = next.z - c.z;
    const len = Math.hypot(fx, fz) || 1;
    const rotY = Math.atan2(-fx / len, -fz / len);
    inst('arrow', mats.arrow, c.x, 0.012, c.z, 1.2, 1, 1.2, { geometry: kit.geo.floorQuad, cast: false, rotY });
    inst('fixture', mats.lightFixture, c.x, H - 0.9, c.z, 0.16, 0.05, 2.4, { cast: false, rotY });
    inst('housing', mats.lightHousing, c.x, H - 0.84, c.z, 0.24, 0.08, 2.5, { cast: false, rotY });
  });
  for (const door of builtDoors.filter((d) => d.slotKind === 'shortcut')) {
    const center = path[door.index];
    const cell = door.cell;
    inst('arrow', mats.arrow, cell.x, 0.012, cell.z, 1.1, 1, 1.1, { geometry: kit.geo.floorQuad, cast: false, rotY: door.rot });
    // "Shortcut" sign hanging where the corridor leaves the path, readable from both sides.
    const bx = (center.x + cell.x) / 2;
    const bz = (center.z + cell.z) / 2;
    const faceY = Math.atan2(center.x - cell.x, center.z - cell.z);
    const tex = signTexture(
      signCanvas({ width: 1024, height: 300, bg: IKEA_BLUE, rows: [{ text: `${s.shortcut} →`, size: 70, color: IKEA_YELLOW }, { text: door.name, size: 84, color: '#fff' }] }),
    );
    const mat = signMaterial(tex);
    for (const flip of [0, Math.PI]) {
      const sign = add(plane(2.8, 0.82, mat));
      sign.position.set(bx, 3.7, bz);
      sign.rotation.y = faceY + flip;
      sign.translateZ(0.02);
    }
    inst('cable', mats.darkMetal, bx, (4.1 + H) / 2, bz, 0.02, H - 4.1, 0.02, { cast: false });
  }

  // --- Department sign over the first stretch of path ------------------------------------
  {
    const parentName = doors.find((d) => d.kind === 'back')?.node?.name;
    const front = signCanvas({
      width: 1024,
      height: 256,
      bg: IKEA_YELLOW,
      rows: [
        { text: s.welcome, size: 34, color: IKEA_BLUE },
        { text: dept.name, size: 96, color: IKEA_BLUE },
        { text: productCount ? s.items(productCount) : s.noProducts, size: 32, color: '#222' },
      ],
    });
    const back = signCanvas({
      width: 1024,
      height: 256,
      bg: IKEA_BLUE,
      rows: parentName
        ? [
            { text: `↓ ${s.backTo}`, size: 40, color: IKEA_YELLOW },
            { text: parentName, size: 90, color: '#fff' },
          ]
        : [{ text: `↓ ${s.exit}`, size: 110, color: IKEA_YELLOW }],
    });
    const a = path[1];
    const b = path[2] ?? exitDoor;
    // Face back towards the entrance.
    const rotY = Math.atan2(-(b.x - a.x), -(b.z - a.z));
    const sw = 3;
    const sy = 3.9;
    const f = add(plane(sw, sw / 4, signMaterial(signTexture(front))));
    f.position.set(a.x, sy, a.z);
    f.rotation.y = rotY;
    f.translateZ(0.04);
    const bk = add(plane(sw, sw / 4, signMaterial(signTexture(back))));
    bk.position.set(a.x, sy, a.z);
    bk.rotation.y = rotY + Math.PI;
    bk.translateZ(0.04);
    const frame = add(box(kit, sw + 0.1, sw / 4 + 0.1, 0.06, mats.darkMetal, a.x, sy, a.z));
    frame.rotation.y = rotY;
    inst('cable', mats.darkMetal, a.x, (sy + sw / 8 + H) / 2, a.z, 0.02, H - sy - sw / 8, 0.02, { cast: false });
  }

  // --- Welcome room: yellow bags, pencils & tape measures, department map --------------
  {
    const room = plan.welcomeRoom;
    const spots = [];
    for (const seg of [...room.segments].sort((a, b) => b.len - a.len)) {
      const dx = (seg.bx - seg.ax) / seg.len;
      const dz = (seg.bz - seg.az) / seg.len;
      for (let t = 0.9; t + 0.8 < seg.len; t += 1.6) {
        spots.push({ x: seg.ax + dx * t + seg.nx * 0.5, z: seg.az + dz * t + seg.nz * 0.5, rotY: faceRot(seg.nx, seg.nz) });
      }
    }
    const builders = [bagStand, pencilStation, mapBoard, (p) => plantAt(p, 1.3)];
    spots.slice(0, builders.length).forEach((p, i) => builders[i](p));
  }

  function propGroup(p) {
    const g = add(new THREE.Group());
    g.position.set(p.x, 0, p.z);
    g.rotation.y = p.rotY;
    collide(p.x - 0.6, p.x + 0.6, p.z - 0.6, p.z + 0.6);
    return g;
  }

  function bagStand(p) {
    const g = propGroup(p);
    add(box(kit, 0.06, 1.7, 0.06, mats.metal, -0.55, 0.85, 0), g);
    add(box(kit, 0.06, 1.7, 0.06, mats.metal, 0.55, 0.85, 0), g);
    add(box(kit, 1.2, 0.05, 0.05, mats.metal, 0, 1.68, 0), g);
    for (let i = 0; i < 4; i++) add(box(kit, 0.24, 0.6, 0.1, mats.fraktaYellow, -0.39 + i * 0.26, 1.3, 0.04), g).castShadow = true;
    const sign = add(plane(1.2, 0.3, signMaterial(signTexture(signCanvas({ width: 512, height: 128, bg: IKEA_BLUE, rows: [{ text: s.bags, size: 52, color: IKEA_YELLOW }] })))), g);
    sign.position.set(0, 1.95, 0);
  }

  function pencilStation(p) {
    const g = propGroup(p);
    add(box(kit, 0.6, 1.0, 0.45, mats.white, 0, 0.5, 0), g).castShadow = true;
    add(box(kit, 0.54, 0.1, 0.38, mats.tableTop, 0, 1.05, 0), g);
    for (let i = 0; i < 14; i++) {
      const pencil = add(cyl(kit, 0.006, 0.09, mats.frameOak, -0.18 + rand() * 0.16, 1.15, -0.1 + rand() * 0.2), g);
      pencil.rotation.set((rand() - 0.5) * 0.5, 0, (rand() - 0.5) * 0.5);
    }
    for (let i = 0; i < 3; i++) add(box(kit, 0.12, 0.004, 0.18, mats.paper, 0.12, 1.102 + i * 0.004, (i - 1) * 0.02), g);
    const sign = add(plane(1.0, 0.25, signMaterial(signTexture(signCanvas({ width: 512, height: 128, bg: IKEA_BLUE, rows: [{ text: s.pencils, size: 42, color: '#fff' }] })))), g);
    sign.position.set(0, 1.5, 0);
    add(box(kit, 0.03, 0.3, 0.03, mats.metal, 0, 1.24, 0), g);
  }

  function mapBoard(p) {
    const links = doors.filter((d) => d.kind === 'link').slice(0, 8);
    if (!links.length) return;
    const g = propGroup(p);
    const rows = [{ text: s.map, size: 56, color: IKEA_YELLOW }, ...links.map((d) => ({ text: d.node.name, size: 40, color: '#fff' }))];
    const ch = 140 + links.length * 50;
    const mh = (1.2 * ch) / 512;
    const board = add(plane(1.2, mh, signMaterial(signTexture(signCanvas({ width: 512, height: ch, bg: IKEA_BLUE, rows })))), g);
    board.position.set(0, 0.6 + mh / 2, 0.03);
    add(box(kit, 1.28, mh + 0.08, 0.05, mats.darkMetal, 0, 0.6 + mh / 2, 0), g);
    add(box(kit, 0.08, 0.6, 0.08, mats.darkMetal, 0, 0.3, 0), g);
  }

  function plantAt(p, size) {
    const plant = add(pottedPlant(kit, rand, size));
    plant.position.set(p.x, 0.02, p.z);
    collide(p.x - 0.3, p.x + 0.3, p.z - 0.3, p.z + 0.3);
  }

  // --- Emit instanced meshes -------------------------------------------------------------
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  for (const [, { mat, geometry, cast, items }] of instanced) {
    const mesh = new THREE.InstancedMesh(geometry, mat, items.length);
    items.forEach((it, i) => {
      q.setFromAxisAngle(up, it.rotY);
      m4.compose(new THREE.Vector3(it.x, it.y, it.z), q, new THREE.Vector3(it.sx, it.sy, it.sz));
      mesh.setMatrixAt(i, m4);
      if (it.color) mesh.setColorAt(i, it.color);
    });
    mesh.castShadow = cast;
    mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    track(mesh);
    group.add(mesh);
  }

  mergeStatic(group, track);

  return {
    group,
    colliders,
    doors: builtDoors,
    dispose() {
      disposed = true;
      for (const d of disposables) d.dispose();
    },
  };
}

/**
 * The hall is static, so fold every plain mesh that shares a material (and shadow
 * flags) into one mesh. Plants, paint, frames, rugs, props and door frames go from
 * ~1000 draw calls to a few dozen. (Per-area merging was tried: it doubled the draw
 * calls to save ~15% of triangles, which are cheap here.)
 */
function mergeStatic(group, track) {
  group.updateMatrixWorld(true);
  const buckets = new Map();
  group.traverse((o) => {
    if (!o.isMesh || o.isInstancedMesh || Array.isArray(o.material)) return;
    const key = `${o.material.uuid}:${o.castShadow}:${o.receiveShadow}`;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(o);
  });
  for (const meshes of buckets.values()) {
    if (meshes.length < 2) continue;
    let parts = meshes.map((m) => {
      const g = m.geometry.clone();
      for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(name)) g.deleteAttribute(name);
      g.applyMatrix4(m.matrixWorld);
      return g;
    });
    if (!parts.every((g) => g.index)) parts = parts.map((g) => (g.index ? g.toNonIndexed() : g));
    const merged = mergeGeometries(parts);
    parts.forEach((g) => g.dispose());
    if (!merged) continue; // incompatible attributes: leave these meshes as they are
    const mesh = new THREE.Mesh(merged, meshes[0].material);
    mesh.castShadow = meshes[0].castShadow;
    mesh.receiveShadow = meshes[0].receiveShadow;
    track(merged);
    group.add(mesh);
    for (const m of meshes) m.removeFromParent();
  }
}

function scaleUV(geo, su, sv) {
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * su, uv.getY(i) * sv);
}

/** Make box UVs world-scaled so a shared repeating texture tiles every `tile` meters. */
function scaleBoxUV(geo, w, h, d, tile = 4) {
  const uv = geo.attributes.uv;
  const faces = [
    [d, h],
    [d, h],
    [w, d],
    [w, d],
    [w, h],
    [w, h],
  ];
  for (let f = 0; f < 6; f++) {
    for (let v = 0; v < 4; v++) {
      const i = f * 4 + v;
      uv.setXY(i, (uv.getX(i) * faces[f][0]) / tile, (uv.getY(i) * faces[f][1]) / tile);
    }
  }
}
