// Product displays in the room settings: an IKEA shelf tag per article, display
// tables for small items, and each article's real 3D model. Every model is streamed
// in (nearest first) and kept; each frame only displays inside the view are drawn.
import * as THREE from 'three';
import { formatArticle } from './ikea.js';
import { DIM, lineOfSight } from './layout.js';
import { box, cyl } from './kit.js';
import { IKEA_YELLOW, priceTagCanvas, toTexture } from './textures.js';

const TAG_RADIUS = 16;
const VIEW_DISTANCE = 60;
const NEAR_RADIUS = 20; // models closer than this load 4 at a time…
const MAX_CONCURRENT = 4; // …farther ones two at a time, so parsing doesn't eat frames
const UPLOADS_PER_FRAME = 2;
const MAX_TAGS_PER_TICK = 2;
const PARSE_SPACING = 60; // ms between model parses, so loading never stacks up in one frame
const TEXTURE_MAX = 512;
const HANG_TOP = 2.75; // top of hanging lamps

/** Rotate a local (x, z) offset by rotY, three.js style. */
function rotate(lx, lz, rotY) {
  const c = Math.cos(rotY);
  const s = Math.sin(rotY);
  return { x: lx * c + lz * s, z: -lx * s + lz * c };
}

export class ProductFloor {
  constructor({ kit, api, s, plan, aisleBase, gltfLoader, prepare }) {
    this.plan = plan;
    this.prepare = prepare; // compiles a model's shaders off the main thread before it's shown
    this.parseQueue = Promise.resolve();
    this.kit = kit;
    this.api = api;
    this.s = s;
    this.gltfLoader = gltfLoader;
    this.group = new THREE.Group();
    this.active = 0;
    this.tickTimer = 0;
    this.disposed = false;
    this.colliders = [];
    this.uploads = []; // textures of freshly loaded models, uploaded a few per frame

    const blank = document.createElement('canvas');
    blank.width = 64;
    blank.height = 80;
    const g = blank.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, 64, 80);
    g.fillStyle = '#111';
    g.fillRect(0, 60, 64, 20);
    g.fillStyle = IKEA_YELLOW;
    g.fillRect(6, 26, 40, 10);
    this.blankTagMaterial = new THREE.MeshBasicMaterial({ map: toTexture(blank) });

    // Self-serve pickup locations printed on the tags: one "aisle" per pair of rooms.
    this.displays = [];
    this.tables = [];
    let bin = 0;
    for (const room of plan.rooms) {
      const aisle = aisleBase + Math.floor(room.seq / 2);
      if (room.seq % 2 === 0) bin = 0;
      for (const p of room.placements) {
        if (p.unit.kind === 'table') {
          this.buildTable(p);
          const items = p.unit.items;
          const total = items.reduce((sum, it) => sum + it.w, 0) + 0.12 * (items.length - 1);
          let cursor = -total / 2;
          for (const it of items) {
            const off = rotate(cursor + it.w / 2, 0, p.rotY);
            cursor += it.w + 0.12;
            this.displays.push(
              new Display(this, { ...it, mount: 'table', x: p.x + off.x, z: p.z + off.z, rotY: p.rotY, baseY: 0.76, table: p, tableOffset: cursor - it.w / 2 - 0.12, location: { aisle, bin: ++bin }, opening: p.opening }),
            );
          }
        } else {
          this.displays.push(new Display(this, { ...p.unit, x: p.x, z: p.z, rotY: p.rotY, wall: p.wall, baseY: 0.02, location: { aisle, bin: ++bin }, opening: p.opening }));
        }
      }
    }

    this.highlight = new THREE.Box3Helper(new THREE.Box3(), 0xffd300);
    this.highlight.visible = false;
    this.group.add(this.highlight);
  }

  buildTable(p) {
    const { kit } = this;
    const t = new THREE.Group();
    t.position.set(p.x, 0, p.z);
    t.rotation.y = p.rotY;
    const tw = 1.4;
    const td = 0.75;
    const top = box(kit, tw, 0.04, td, kit.mats.tableTop, 0, 0.74, 0);
    top.castShadow = top.receiveShadow = true;
    t.add(top);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) t.add(box(kit, 0.04, 0.72, 0.04, kit.mats.white, sx * (tw / 2 - 0.05), 0.36, sz * (td / 2 - 0.05)));
    this.group.add(t);
    const swap = Math.abs(Math.sin(p.rotY)) > 0.5;
    const hx = (swap ? td : tw) / 2;
    const hz = (swap ? tw : td) / 2;
    p.tableGroup = t;
    this.tables.push(p);
    p.tableCollider = { x0: p.x - hx, x1: p.x + hx, z0: p.z - hz, z1: p.z + hz };
    this.colliders.push(p.tableCollider);
  }

  get stats() {
    let loaded = 0;
    let visible = 0;
    for (const d of this.displays) {
      if (d.state === 'model') loaded++;
      if (d.state === 'model' && d.group.visible) visible++;
    }
    return { loaded, total: this.displays.length, visible, pending: this.active };
  }

  /**
   * Draw only displays that are in the camera frustum, not too far away, and not
   * hidden behind walls (line of sight to the centre or a corner of the item).
   */
  cull(camera) {
    this.projScreen ??= new THREE.Matrix4();
    this.frustum ??= new THREE.Frustum();
    this.projScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.projScreen);
    const { x: px, z: pz } = camera.position;
    for (const d of this.displays) {
      const dx = d.x - px;
      const dz = d.z - pz;
      d.group.visible = dx * dx + dz * dz < VIEW_DISTANCE * VIEW_DISTANCE && this.frustum.intersectsSphere(d.sphere) && this.inSight(d.pickBox, px, pz);
    }
    for (const t of this.tables) t.tableGroup.visible = false;
    for (const d of this.displays) {
      const t = d.spec.table;
      if (t && d.group.visible && !t.tableRemoved) t.tableGroup.visible = true;
    }
  }

  inSight(box, px, pz) {
    const { min, max } = box;
    const inset = 0.08;
    const x0 = min.x + inset;
    const x1 = max.x - inset;
    const z0 = min.z + inset;
    const z1 = max.z - inset;
    return (
      lineOfSight(this.plan, px, pz, (min.x + max.x) / 2, (min.z + max.z) / 2) ||
      lineOfSight(this.plan, px, pz, x0, z0) ||
      lineOfSight(this.plan, px, pz, x1, z0) ||
      lineOfSight(this.plan, px, pz, x0, z1) ||
      lineOfSight(this.plan, px, pz, x1, z1)
    );
  }

  update(dt, pos) {
    this.tickTimer -= dt;
    if (this.tickTimer > 0) return;
    this.tickTimer = 0.25;

    const ranked = this.displays.map((d) => ({ d, dist: Math.hypot(d.x - pos.x, d.z - pos.z) }));
    // Shelf tags are only drawn up close; far away they fall back to a blank card.
    let tagBudget = MAX_TAGS_PER_TICK;
    for (const { d, dist } of ranked) {
      if (dist > TAG_RADIUS * 2) d.hideTag();
      else if (dist < TAG_RADIUS && !d.tagTexture && tagBudget > 0) {
        d.showTag();
        tagBudget--;
      }
    }
    // Load every model, nearest first; background ones trickle in.
    const candidates = ranked.filter((r) => r.d.wantsLoad).sort((a, b) => a.dist - b.dist);
    for (const { d, dist } of candidates) {
      if (this.active >= (dist < NEAR_RADIUS ? MAX_CONCURRENT : 2)) break;
      d.load();
    }
  }

  /** Upload a few pending textures to the GPU, so models don't stutter into view. */
  drainUploads(renderer) {
    for (let i = 0; i < UPLOADS_PER_FRAME && this.uploads.length; i++) {
      const tex = this.uploads.shift();
      if (tex.image) renderer.initTexture(tex);
    }
  }

  /** Closest display hit by the ray within `maxDist`. */
  pick(ray, maxDist = 7) {
    let best = null;
    let bestDist = maxDist;
    const hit = new THREE.Vector3();
    for (const d of this.displays) {
      const dx = d.x - ray.origin.x;
      const dz = d.z - ray.origin.z;
      if (dx * dx + dz * dz > (maxDist + 3) ** 2) continue;
      if (!ray.intersectBox(d.pickBox, hit)) continue;
      const dist = hit.distanceTo(ray.origin);
      if (dist < bestDist) {
        bestDist = dist;
        best = d;
      }
    }
    return best;
  }

  setHighlight(display) {
    if (!display) {
      this.highlight.visible = false;
      return;
    }
    this.highlight.box.copy(display.pickBox).expandByScalar(0.04);
    this.highlight.visible = true;
  }

  dispose() {
    this.disposed = true;
    for (const d of this.displays) d.dispose();
    this.blankTagMaterial.map.dispose();
    this.blankTagMaterial.dispose();
    this.highlight.dispose();
  }
}

class Display {
  /**
   * spec: { product, info, w, d, h, mount, x, z, rotY, baseY, wall?, table?, location, opening }
   */
  constructor(floor, spec) {
    this.floor = floor;
    this.spec = spec;
    this.product = spec.product;
    this.info = spec.info;
    this.mount = spec.mount;
    this.location = spec.location;
    this.x = spec.x;
    this.z = spec.z;
    this.state = 'idle'; // idle | loading | model | error
    this.token = 0; // bumped on unload so in-flight loads know they're stale
    this.group = new THREE.Group();
    floor.group.add(this.group);

    const { kit } = floor;
    const { mats } = kit;
    const { x, z, rotY, w, d, h, mount } = spec;
    const add = (o) => (this.group.add(o), o);

    // Until the model arrives, a translucent volume of the right size stands in for it.
    const gy = mount === 'wall' ? 1.45 : mount === 'ceiling' ? HANG_TOP - h / 2 : spec.baseY + h / 2;
    this.placeholder = add(box(kit, w, h, d, mats.ghost, x, gy, z));
    this.placeholder.rotation.y = rotY;
    this.pickBox = new THREE.Box3().setFromObject(this.placeholder);
    this.sphere = new THREE.Sphere();
    this.updateSphere();

    if (mount === 'ceiling') {
      add(cyl(kit, 0.006, DIM.height - HANG_TOP, mats.darkMetal, x, (DIM.height + HANG_TOP) / 2, z));
    }

    // Shelf tag: a card on the table edge, or a stand at the front-left corner.
    const tag = add(new THREE.Group());
    this.tagGroup = tag;
    tag.rotation.y = rotY;
    let card;
    if (mount === 'table') {
      const pos = rotate(spec.tableOffset ?? 0, 0.3, rotY);
      tag.position.set(spec.table.x + pos.x, 0.76, spec.table.z + pos.z);
      card = new THREE.Mesh(kit.geo.plane, floor.blankTagMaterial);
      card.scale.set(0.12, 0.16, 1);
      card.position.set(0, 0.07, 0);
      card.rotation.x = -0.6;
      tag.add(card);
      tag.add(Object.assign(box(kit, 0.01, 0.1, 0.01, mats.darkMetal, 0, 0.04, -0.02)));
    } else {
      const local = mount === 'ceiling' ? { x: -0.5, z: 0.7 } : { x: -(w / 2) + 0.12, z: d / 2 + (mount === 'wall' ? 0.45 : 0.28) };
      const pos = rotate(local.x, local.z, rotY);
      tag.position.set(x + pos.x, 0, z + pos.z);
      tag.add(cyl(kit, 0.012, 1.0, mats.darkMetal, 0, 0.5, 0));
      card = new THREE.Mesh(kit.geo.plane, floor.blankTagMaterial);
      card.scale.set(0.34, 0.45, 1);
      card.position.set(0, 1.15, 0.01);
      card.rotation.x = -0.32;
      tag.add(card);
      const back = box(kit, 0.36, 0.47, 0.01, mats.darkMetal, 0, 1.15, 0);
      back.rotation.x = -0.32;
      tag.add(back);
    }
    this.tagCard = card;

    // Floor items block the player; table items are covered by the table's collider.
    const swap = Math.abs(Math.sin(rotY)) > 0.5;
    const hx = (swap ? d : w) / 2;
    const hz = (swap ? w : d) / 2;
    this.collider = mount === 'floor' || mount === 'wall' ? { x0: x - hx, x1: x + hx, z0: z - hz, z1: z + hz } : null;
    if (this.collider) floor.colliders.push(this.collider);
  }

  /** Culling sphere, with a little slack so shadows of just off-screen items don't pop. */
  updateSphere() {
    this.pickBox.getBoundingSphere(this.sphere);
    this.sphere.radius += 1.5;
  }

  get wantsLoad() {
    return this.state === 'idle';
  }

  showTag() {
    const { aisle, bin } = this.location;
    const canvas = priceTagCanvas(this.product, { s: this.floor.s, aisle, bin, article: formatArticle(this.product.id) });
    this.tagTexture = toTexture(canvas, { anisotropy: this.floor.kit.anisotropy });
    this.floor.uploads.push(this.tagTexture);
    this.tagCard.material = new THREE.MeshBasicMaterial({ map: this.tagTexture });
  }

  hideTag() {
    if (!this.tagTexture) return;
    this.tagCard.material.dispose();
    this.tagTexture.dispose();
    this.tagTexture = null;
    this.tagCard.material = this.floor.blankTagMaterial;
  }

  async load() {
    this.state = 'loading';
    const token = ++this.token;
    const stale = () => token !== this.token || this.floor.disposed;
    this.floor.active++;
    try {
      await this.loadModel(stale);
    } catch (err) {
      console.warn('[ikea-fps] failed to load', this.product.id, err);
      if (!stale()) this.state = 'error';
    } finally {
      this.floor.active--;
    }
  }

  async loadModel(stale) {
    const buffer = await this.floor.api.arrayBuffer(this.info.url);
    if (stale()) return;
    // One parse at a time, spaced out and in idle time where possible.
    const floor = this.floor;
    const turn = floor.parseQueue.then(() => new Promise((r) => (window.requestIdleCallback ?? setTimeout)(r, { timeout: 200 })));
    let release;
    floor.parseQueue = turn.then(() => new Promise((r) => (release = r)));
    await turn;
    let gltf;
    try {
      if (stale()) return;
      gltf = await this.floor.gltfLoader.parseAsync(buffer, '');
    } finally {
      setTimeout(release, PARSE_SPACING);
    }
    const root = gltf.scene;
    const textures = await downscaleTextures(root, TEXTURE_MAX);
    if (stale()) return disposeObject(root);
    this.floor.uploads.push(...textures);

    root.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = true;
        o.receiveShadow = true;
      }
    });
    if (this.mount === 'wall') {
      // Some wall assets (mirrors, frames) are authored lying flat, front facing +y.
      // Stand those up so the front faces +z like everything else.
      const raw = new THREE.Box3().setFromObject(root).getSize(new THREE.Vector3());
      if (raw.y < Math.min(raw.x, raw.z) * 0.5) root.rotation.x = Math.PI / 2;
    }
    const holder = new THREE.Group();
    holder.add(root);
    holder.rotation.y = this.spec.rotY;
    holder.updateMatrixWorld(true);
    let bounds = new THREE.Box3().setFromObject(holder);
    let size = bounds.getSize(new THREE.Vector3());
    if (Math.max(size.x, size.y, size.z) > 20) {
      // A few assets are authored in centimeters.
      root.scale.setScalar(0.01);
      holder.updateMatrixWorld(true);
      bounds = new THREE.Box3().setFromObject(holder);
      size = bounds.getSize(new THREE.Vector3());
    }
    const center = bounds.getCenter(new THREE.Vector3());
    const { x, z, wall, table } = this.spec;
    let { mount, baseY } = this.spec;
    if (mount === 'table' && table?.unit.unknownSize && (Math.max(size.x, size.z) > 1.0 || size.y > 0.8)) {
      // IKEA had no size for this article and it turned out to be furniture: put it
      // on the floor where its (otherwise empty) table stood.
      table.tableRemoved = true;
      table.tableGroup.visible = false;
      mount = 'floor';
      baseY = 0.02;
      this.collider = table.tableCollider;
      this.tagGroup.visible = false;
    }
    let px = x - center.x;
    let pz = z - center.z;
    let py;
    if (mount === 'wall') py = Math.max(0.15, 1.45 - size.y / 2) - bounds.min.y;
    else if (mount === 'ceiling') py = HANG_TOP - bounds.max.y;
    else py = baseY - bounds.min.y;
    if (wall) {
      // Push the back of the item up against the wall it stands by.
      const gap = 0.02;
      if (Math.abs(wall.nx) > 0.5) px += wall.nx > 0 ? wall.x + gap - (bounds.min.x + px) : wall.x - gap - (bounds.max.x + px);
      else pz += wall.nz > 0 ? wall.z + gap - (bounds.min.z + pz) : wall.z - gap - (bounds.max.z + pz);
    }
    holder.position.set(px, py, pz);
    // Compile shaders asynchronously (KHR_parallel_shader_compile) so a new material
    // variant doesn't freeze the frame it first appears in.
    await this.floor.prepare?.(holder);
    if (stale()) return disposeObject(holder);
    this.group.add(holder);
    this.model = holder;
    this.placeholder.visible = false;

    // Refine pick volume (and collision) from the real model.
    holder.updateMatrixWorld(true);
    const world = new THREE.Box3().setFromObject(holder);
    this.pickBox.copy(world);
    this.updateSphere();
    if (this.collider) {
      this.collider.x0 = world.min.x;
      this.collider.x1 = world.max.x;
      this.collider.z0 = world.min.z;
      this.collider.z1 = world.max.z;
    }
    this.state = 'model';
  }

  unload() {
    this.hideTag();
    this.token++;
    if (this.state === 'loading') this.state = 'idle'; // in-flight result gets discarded
    if (this.model) {
      disposeObject(this.model);
      this.group.remove(this.model);
      this.model = null;
      this.placeholder.visible = true;
    }
    if (this.state === 'model') this.state = 'idle';
  }

  dispose() {
    this.unload();
    this.state = 'disposed';
  }
}

async function downscaleTextures(root, max) {
  const textures = new Set();
  root.traverse((o) => {
    if (!o.isMesh) return;
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      for (const v of Object.values(m)) if (v?.isTexture) textures.add(v);
    }
  });
  await Promise.all(
    [...textures].map(async (tex) => {
      const img = tex.image;
      if (!img || !(img.width > max || img.height > max) || typeof ImageBitmap === 'undefined' || !(img instanceof ImageBitmap)) return;
      const scale = max / Math.max(img.width, img.height);
      tex.image = await createImageBitmap(img, {
        resizeWidth: Math.round(img.width * scale),
        resizeHeight: Math.round(img.height * scale),
        resizeQuality: 'high',
      });
      img.close();
      tex.anisotropy = 4;
      tex.needsUpdate = true;
    }),
  );
  return [...textures];
}

function disposeObject(root) {
  root.traverse((o) => {
    if (!o.isMesh) return;
    o.geometry.dispose();
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      for (const v of Object.values(m)) {
        if (v?.isTexture) {
          v.image?.close?.();
          v.dispose();
        }
      }
      m.dispose();
    }
  });
}
