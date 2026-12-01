// Other customers (and a few yellow-shirted co-workers) shopping in the hall.
// People walk along the lane network, stop to look at products, push trolleys,
// carry FRAKTA bags, and wander off to other departments through the doors.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { cyl, shoppingTrolley } from './kit.js';
import { lineOfSight } from './layout.js';
import { bubbleCanvas, rng, toTexture } from './textures.js';

const SKIN = [0xf6d3b8, 0xeac3a0, 0xd9a47e, 0xc68642, 0x8d5524, 0x6b3e1f, 0xf1c27d, 0xe0ac69];
const HAIR = [0x2b1b10, 0x3d2817, 0x6b4423, 0xa67b5b, 0xd8b26e, 0x151515, 0x8c8c8c, 0xb5523b, 0xe8e0d0];
const SHIRT = [0x2f4858, 0x86bbd8, 0x33658a, 0xf26419, 0xf6ae2d, 0x9c3848, 0x5a5a5a, 0xe8e8e8, 0x2a9d8f, 0x264653, 0xe76f51, 0x6d597a, 0x355070, 0xb56576, 0x1b1b1b, 0x7f8c6b, 0xc9ada7];
const PANTS = [0x23395b, 0x2e4a7a, 0x1b1b1b, 0x3a3a3a, 0x6f5e4a, 0xcbb994, 0x4a5a3a, 0x5b6f8c];
const STAFF_SHIRT = 0xffcb05;
const STAFF_PANTS = 0x1d2f5c;

export class Crowd {
  constructor({ kit, plan, doors, s, count, seed }) {
    this.kit = kit;
    this.doors = doors;
    this.s = s;
    this.rand = rng(seed);
    this.group = new THREE.Group();
    this.people = [];
    this.bubbleTextures = new Map();
    this.time = 0;
    this.points = plan.path.map((c) => ({ x: c.x, z: c.z }));
    // Spots just inside each room's opening, from which people look at a product.
    this.browseSpots = [];
    for (const room of plan.rooms) {
      for (const p of room.placements) {
        if (!p.opening) continue;
        this.browseSpots.push({
          x: p.opening.x + p.opening.nx * 0.55,
          z: p.opening.z + p.opening.nz * 0.55,
          index: p.opening.index,
          lookAt: { x: p.x, z: p.z },
        });
      }
    }

    for (let i = 0; i < count; i++) this.spawn(this.rand() < 0.08 ? 'staff' : this.rand() < 0.14 ? 'kid' : 'adult');
    this.spawn('staff');
  }

  spawn(kind) {
    const rand = this.rand;
    const person = makePerson(this.kit, rand, kind);
    const index = Math.floor(rand() * this.points.length);
    const p = {
      ...person,
      kind,
      speed: kind === 'kid' ? 1.15 + rand() * 0.3 : kind === 'staff' ? 0.9 + rand() * 0.2 : 0.85 + rand() * 0.45,
      pos: new THREE.Vector2(),
      // Each person keeps to their own side of the path.
      offset: { x: (rand() - 0.5) * 1.4, z: (rand() - 0.5) * 1.4 },
      index,
      heading: rand() * Math.PI * 2,
      path: [],
      wait: 0,
      phase: rand() * Math.PI * 2,
      lookAt: null,
      bubble: null,
      bubbleTime: 0,
      lastBump: -10,
      lastGreet: -30,
      hidden: 0,
    };
    const start = this.pathPoint(p, index);
    p.pos.set(start.x, start.z);
    p.root.position.set(start.x, 0, start.z);
    this.group.add(p.root);
    this.people.push(p);
    this.plan_(p);
    return p;
  }

  pathPoint(p, index) {
    const c = this.points[index];
    return { x: c.x + p.offset.x, z: c.z + p.offset.z, index };
  }

  /** Waypoints along the path from the person's current index to `to`. */
  route(p, to) {
    const out = [];
    const step = to >= p.index ? 1 : -1;
    for (let i = p.index + step; step > 0 ? i <= to : i >= to; i += step) out.push(this.pathPoint(p, i));
    return out;
  }

  plan_(p) {
    const r = this.rand();
    p.lookAt = null;
    p.exitDoor = null;
    p.browse = null;
    if (p.kind === 'staff' && r < 0.5) {
      p.path = [];
      p.wait = 6 + this.rand() * 10;
      return;
    }
    if (r < 0.62 && this.browseSpots.length) {
      // Most shoppers drift along the path and stop at something nearby.
      const near = this.browseSpots.filter((b) => Math.abs(b.index - p.index) < 12);
      const list = near.length ? near : this.browseSpots;
      const spot = list[Math.floor(this.rand() * list.length)];
      p.path = [...this.route(p, spot.index), { x: spot.x + (this.rand() - 0.5) * 0.4, z: spot.z + (this.rand() - 0.5) * 0.4 }];
      p.browse = spot;
    } else if (r < 0.88 || !this.doors.length || p.kind === 'staff') {
      p.path = this.route(p, Math.floor(this.rand() * this.points.length));
    } else {
      const door = this.doors[Math.floor(this.rand() * this.doors.length)];
      p.path = [...this.route(p, door.index), door.front, door.inside];
      p.exitDoor = door;
    }
  }

  /** Hide people behind walls or out of view (they still walk around). */
  cull(plan, camera) {
    this.frustum ??= new THREE.Frustum();
    this.projScreen ??= new THREE.Matrix4();
    this.sphere ??= new THREE.Sphere(new THREE.Vector3(), 1.4);
    this.projScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.projScreen);
    const { x, z } = camera.position;
    for (const p of this.people) {
      if (p.hidden > 0) continue;
      this.sphere.center.set(p.pos.x, 0.9, p.pos.y);
      p.root.visible = this.frustum.intersectsSphere(this.sphere) && lineOfSight(plan, x, z, p.pos.x, p.pos.y);
    }
  }

  /** Circles the player collides with. */
  get obstacles() {
    return this.people.filter((p) => !p.hidden).map((p) => ({ x: p.pos.x, z: p.pos.y, r: p.kind === 'kid' ? 0.22 : 0.3, person: p }));
  }

  update(dt, player) {
    this.time += dt;
    const ppos = new THREE.Vector2(player.position.x, player.position.z);
    const positions = this.people.filter((o) => !o.hidden).map((o) => o.pos);
    positions.push(ppos);
    for (const p of this.people) {
      if (p.hidden > 0) {
        p.hidden -= dt;
        if (p.hidden <= 0) this.reenter(p);
        continue;
      }
      let moving = false;
      if (p.wait > 0) {
        p.wait -= dt;
        if (p.lookAt) this.turnTowards(p, Math.atan2(p.lookAt.x - p.pos.x, p.lookAt.z - p.pos.y), dt * 3);
        if (p.wait <= 0) {
          if (p.browse) {
            // Step back onto the path before heading elsewhere.
            p.path = [this.pathPoint(p, p.browse.index)];
            p.browse = null;
            p.lookAt = null;
          } else this.plan_(p);
        }
      } else if (p.path.length) {
        const target = p.path[0];
        const to = new THREE.Vector2(target.x - p.pos.x, target.z - p.pos.y);
        const dist = to.length();
        if (dist < 0.15) {
          if (target.index !== undefined) p.index = target.index;
          p.path.shift();
          if (!p.path.length) this.arrive(p);
        } else {
          to.divideScalar(dist);
          // Personal space: slow down and sidestep when someone is right ahead.
          let speed = p.speed;
          const side = new THREE.Vector2(-to.y, to.x);
          let push = 0;
          for (const o of positions) {
            if (o === p.pos) continue;
            const dx = o.x - p.pos.x;
            const dy = o.y - p.pos.y;
            const d = Math.hypot(dx, dy);
            if (d > 1.4 || d < 1e-4) continue;
            const ahead = (dx * to.x + dy * to.y) / d;
            if (ahead > 0.55) {
              speed *= Math.min(1, Math.max(0.15, (d - 0.5) / 0.9));
              push += (dx * side.x + dy * side.y > 0 ? -1 : 1) * (1.4 - d);
            }
          }
          const step = Math.min(dist, speed * dt);
          p.pos.x += to.x * step + side.x * push * dt * 0.6;
          p.pos.y += to.y * step + side.y * push * dt * 0.6;
          this.turnTowards(p, Math.atan2(to.x, to.y), dt * 6);
          moving = step > 0.002;
          p.phase += step * (p.kind === 'kid' ? 7.5 : 5.2);
        }
      } else {
        this.plan_(p);
      }

      // Bumping into the player.
      const pd = p.pos.distanceTo(ppos);
      if (pd < 0.62 && this.time - p.lastBump > 4) {
        p.lastBump = this.time;
        this.say(p, pick(this.rand, this.s.sorry));
      } else if (p.kind === 'staff' && pd < 2.6 && this.time - p.lastGreet > 25) {
        p.lastGreet = this.time;
        this.say(p, pick(this.rand, this.s.greetings));
      }
      if (pd < 0.45) {
        const away = p.pos.clone().sub(ppos).normalize();
        p.pos.addScaledVector(away, (0.45 - pd) * 0.5);
      }

      this.animate(p, moving, dt);
      if (p.bubble) {
        p.bubbleTime -= dt;
        p.bubble.material.opacity = Math.min(1, p.bubbleTime * 2);
        if (p.bubbleTime <= 0) {
          p.root.remove(p.bubble);
          p.bubble.material.dispose();
          p.bubble = null;
        }
      }
    }
  }

  arrive(p) {
    if (p.exitDoor) {
      p.hidden = 3 + this.rand() * 12;
      p.root.visible = false;
      return;
    }
    if (p.browse) {
      p.lookAt = p.browse.lookAt;
      p.wait = 3 + this.rand() * 8;
    } else {
      p.wait = this.rand() < 0.3 ? 1 + this.rand() * 3 : 0.01;
    }
  }

  reenter(p) {
    const door = this.doors[Math.floor(this.rand() * this.doors.length)];
    p.pos.set(door.inside.x, door.inside.z);
    p.heading = Math.atan2(door.inward.x, door.inward.z);
    p.index = door.index;
    p.path = [door.front, this.pathPoint(p, door.index)];
    p.exitDoor = null;
    p.browse = null;
    p.root.visible = true;
  }

  turnTowards(p, target, k) {
    let d = target - p.heading;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    p.heading += d * Math.min(1, k);
  }

  animate(p, moving, dt) {
    p.root.position.set(p.pos.x, 0, p.pos.y);
    p.root.rotation.y = p.heading;
    p.amp = THREE.MathUtils.lerp(p.amp ?? 0, moving ? 1 : 0, Math.min(1, dt * 6));
    const s = Math.sin(p.phase);
    const c = Math.cos(p.phase);
    const a = p.amp;
    // Thighs swing; knees bend while the leg swings forward.
    p.legL.hip.rotation.x = s * 0.5 * a;
    p.legR.hip.rotation.x = -s * 0.5 * a;
    p.legL.knee.rotation.x = a * (0.08 + 0.75 * Math.max(0, c));
    p.legR.knee.rotation.x = a * (0.08 + 0.75 * Math.max(0, -c));
    if (p.armSwing) {
      p.armL.shoulder.rotation.x = -s * 0.4 * a;
      p.armR.shoulder.rotation.x = s * 0.4 * a;
      p.armL.elbow.rotation.x = -0.2 - a * (0.15 + 0.25 * Math.max(0, s));
      p.armR.elbow.rotation.x = -0.2 - a * (0.15 + 0.25 * Math.max(0, -s));
    }
    p.body.position.y = Math.abs(Math.cos(p.phase)) * 0.035 * a;
    // Idle: a little breathing and looking around.
    const t = this.time + p.phase;
    p.head.rotation.y = (1 - a) * Math.sin(t * 0.4) * 0.35;
    p.torso.scale.y = 1 + Math.sin(t * 1.6) * 0.012 * (1 - a);
  }

  say(p, text) {
    if (!this.bubbleTextures.has(text)) this.bubbleTextures.set(text, toTexture(bubbleCanvas(text)));
    if (p.bubble) {
      p.root.remove(p.bubble);
      p.bubble.material.dispose();
    }
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.bubbleTextures.get(text), transparent: true, depthTest: false }));
    sprite.scale.set(1.2, 0.375, 1);
    sprite.position.y = p.height + 0.4;
    sprite.renderOrder = 10;
    p.root.add(sprite);
    p.bubble = sprite;
    p.bubbleTime = 2.2;
  }

  dispose() {
    for (const p of this.people) {
      p.bubble?.material.dispose();
    }
    for (const t of this.bubbleTextures.values()) t.dispose();
  }
}

function pick(rand, list) {
  return list[Math.floor(rand() * list.length)];
}

// --- Smooth body-part geometry, cached and shared between people ----------------------
const geoCache = new Map();
function cached(key, make) {
  if (!geoCache.has(key)) geoCache.set(key, make());
  return geoCache.get(key);
}

/** A limb hanging down from its joint at y = 0: rounded ends, tapering from r0 to r1. */
function limb(r0, r1, len) {
  return cached(`limb:${r0.toFixed(3)}:${r1.toFixed(3)}:${len.toFixed(3)}`, () => {
    const pts = [];
    for (let i = 0; i <= 6; i++) {
      const a = -Math.PI / 2 + (i / 6) * (Math.PI / 2);
      pts.push(new THREE.Vector2(Math.max(1e-4, r1 * Math.cos(a)), -len + r1 + r1 * Math.sin(a)));
    }
    for (let i = 0; i <= 6; i++) {
      const a = (i / 6) * (Math.PI / 2);
      pts.push(new THREE.Vector2(Math.max(1e-4, r0 * Math.cos(a)), -r0 + r0 * Math.sin(a)));
    }
    return new THREE.LatheGeometry(pts, 14);
  });
}

/** Torso from waist (y = 0) to the base of the neck (y = len): narrow waist, chest, rounded shoulders. */
function torsoGeometry(len, width) {
  return cached(`torso:${len.toFixed(3)}:${width.toFixed(3)}`, () => {
    const profile = [
      [0.0, 0.0],
      [0.82, 0.0],
      [0.86, 0.12],
      [0.84, 0.3],
      [0.92, 0.55],
      [1.0, 0.74],
      [0.96, 0.86],
      [0.7, 0.95],
      [0.32, 1.0],
      [0.0, 1.0],
    ];
    const pts = profile.map(([r, y]) => new THREE.Vector2(Math.max(1e-4, r * width), y * len));
    return new THREE.LatheGeometry(pts, 20);
  });
}

const sphereGeo = new THREE.SphereGeometry(1, 20, 14);
const hairCapGeo = new THREE.SphereGeometry(1, 20, 10, 0, Math.PI * 2, 0, Math.PI * 0.56);

/** Procedural person. Faces +z; feet at y = 0. */
function makePerson(kit, rand, kind) {
  const staff = kind === 'staff';
  const kid = kind === 'kid';
  const height = kid ? 1.05 + rand() * 0.3 : 1.58 + rand() * 0.32;
  const s = height / 1.75;
  const bulk = kid ? 0.85 : 0.9 + rand() * 0.3;
  const skin = kit.colorMat(pick(rand, SKIN), 0.7);
  const shirt = kit.colorMat(staff ? STAFF_SHIRT : pick(rand, SHIRT), 0.85);
  const pants = kit.colorMat(staff ? STAFF_PANTS : pick(rand, PANTS), 0.9);
  const hair = kit.colorMat(pick(rand, HAIR), 0.9);
  const shoes = kit.colorMat(rand() > 0.5 ? 0x222222 : rand() > 0.5 ? 0xeeeeee : 0x6b4a2b, 0.6);
  const longSleeves = staff || rand() < 0.5;

  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const mesh = (geo, mat, parent) => {
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = true;
    parent.add(m);
    return m;
  };
  const q = (v) => Math.round(v * 200) / 200; // quantize so geometries are shared

  const legLen = 0.86 * s;
  const thighLen = legLen * 0.5;
  const shinLen = legLen * 0.5;
  const torsoLen = 0.56 * s;
  const headR = 0.112 * s * (kid ? 1.15 : 1);
  const hipY = legLen;

  // Legs: hip → knee → ankle, with a rounded shoe.
  const makeLeg = (side) => {
    const hip = new THREE.Group();
    hip.position.set(side * 0.092 * s * bulk, hipY, 0);
    body.add(hip);
    mesh(limb(q(0.085 * s * bulk), q(0.062 * s * bulk), q(thighLen + 0.04 * s)), pants, hip);
    const knee = new THREE.Group();
    knee.position.y = -thighLen;
    hip.add(knee);
    mesh(limb(q(0.062 * s * bulk), q(0.048 * s), q(shinLen - 0.02 * s)), pants, knee);
    const shoe = mesh(sphereGeo, shoes, knee);
    shoe.scale.set(0.055 * s, 0.045 * s, 0.13 * s);
    shoe.position.set(0, -shinLen + 0.025 * s, 0.045 * s);
    return { hip, knee };
  };
  const legL = makeLeg(-1);
  const legR = makeLeg(1);

  // Pelvis, torso and (for staff) a name badge.
  const pelvis = mesh(sphereGeo, pants, body);
  pelvis.scale.set(0.175 * s * bulk, 0.11 * s, 0.12 * s * bulk);
  pelvis.position.y = hipY + 0.02 * s;
  const torso = mesh(torsoGeometry(q(torsoLen), q(0.19 * s * bulk)), shirt, body);
  torso.scale.z = 0.66;
  torso.position.y = hipY + 0.03 * s;
  if (staff) {
    const badge = mesh(kit.geo.box, kit.mats.white, body);
    badge.scale.set(0.07, 0.04, 0.01);
    badge.position.set(0.08 * s, hipY + torsoLen * 0.72, 0.115 * s * bulk);
  }

  // Head: neck, skull, nose, ears, eyes and hair.
  const neckY = hipY + torsoLen + 0.02 * s;
  const head = new THREE.Group();
  head.position.y = neckY + headR * 0.9;
  body.add(head);
  const neck = mesh(limb(q(0.048 * s), q(0.05 * s), q(0.12 * s)), skin, head);
  neck.position.y = -headR * 0.45;
  const skull = mesh(sphereGeo, skin, head);
  skull.scale.set(headR * 0.88, headR * 1.05, headR * 0.98);
  const nose = mesh(sphereGeo, skin, head);
  nose.scale.set(headR * 0.13, headR * 0.18, headR * 0.16);
  nose.position.set(0, -headR * 0.05, headR * 0.95);
  for (const side of [-1, 1]) {
    const ear = mesh(sphereGeo, skin, head);
    ear.scale.set(headR * 0.08, headR * 0.2, headR * 0.14);
    ear.position.set(side * headR * 0.87, 0, 0);
    const eye = new THREE.Mesh(sphereGeo, kit.mats.black);
    eye.scale.setScalar(headR * 0.085);
    eye.position.set(side * headR * 0.33, headR * 0.14, headR * 0.88);
    head.add(eye);
  }
  const cap = mesh(hairCapGeo, hair, head);
  cap.scale.set(headR * 0.95, headR * 1.1, headR * 1.04);
  cap.rotation.x = -0.3;
  cap.position.set(0, headR * 0.04, -headR * 0.03);
  if (rand() < 0.4 && !staff) {
    const long = mesh(limb(q(headR * 0.75), q(headR * 0.55), q(headR * (1.5 + rand()))), hair, head);
    long.scale.z = 0.55;
    long.position.set(0, headR * 0.5, -headR * 0.5);
  }

  // Arms: shoulder → elbow → hand.
  const shoulderY = neckY - 0.06 * s;
  const armLen = 0.6 * s;
  const upperLen = armLen * 0.48;
  const foreLen = armLen * 0.42;
  const makeArm = (side) => {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * 0.2 * s * bulk, shoulderY, 0);
    shoulder.rotation.z = side * 0.07;
    body.add(shoulder);
    mesh(limb(q(0.058 * s * bulk), q(0.046 * s * bulk), q(upperLen + 0.03 * s)), shirt, shoulder);
    const elbow = new THREE.Group();
    elbow.position.y = -upperLen;
    elbow.rotation.x = -0.2;
    shoulder.add(elbow);
    mesh(limb(q(0.045 * s * bulk), q(0.035 * s), q(foreLen)), longSleeves ? shirt : skin, elbow);
    const hand = new THREE.Group();
    hand.position.y = -foreLen;
    elbow.add(hand);
    const palm = mesh(sphereGeo, skin, hand);
    palm.scale.set(0.035 * s, 0.05 * s, 0.025 * s);
    palm.position.y = -0.02 * s;
    return { shoulder, elbow, hand };
  };
  const armL = makeArm(-1);
  const armR = makeArm(1);

  // Accessories.
  let armSwing = true;
  const r = rand();
  if (!kid && !staff && r < 0.08) {
    const cart = shoppingTrolley(kit);
    cart.position.z = 0.75 * s;
    root.add(cart);
    for (const arm of [armL, armR]) {
      arm.shoulder.rotation.x = -0.95;
      arm.elbow.rotation.x = -0.45;
    }
    armSwing = false;
  } else if (!kid && !staff && r < 0.42) {
    // The big yellow showroom bag, hanging from the shoulder at hip height.
    const bag = new THREE.Group();
    const bagH = 0.38 * s;
    const bagTop = -0.36 * s;
    mesh(roundedBox(0.2 * s, bagH, 0.5 * s, 0.03), kit.mats.fraktaYellow, bag).position.y = bagTop - bagH / 2;
    for (const z of [-0.12, 0.12]) {
      const strap = mesh(roundedBox(0.02, -bagTop, 0.035, 0.008), kit.mats.fraktaYellow, bag);
      strap.position.set(-0.06 * s, bagTop / 2, z * s);
    }
    bag.position.set(0.34 * s * bulk, shoulderY, 0);
    body.add(bag);
    armR.shoulder.rotation.z = 0.32;
  } else if (!staff && r < 0.55) {
    // Blue FRAKTA bag carried in one hand.
    const bag = new THREE.Group();
    mesh(roundedBox(0.42 * s, 0.34 * s, 0.2 * s, 0.03), kit.mats.fraktaBlue, bag).position.y = -0.24 * s;
    for (const x of [-0.08, 0.08]) {
      const strap = mesh(roundedBox(0.03, 0.12 * s, 0.02, 0.008), kit.mats.ikeaYellow, bag);
      strap.position.set(x * s, -0.03 * s, 0);
    }
    armR.hand.add(bag);
  } else if (!kid && r < 0.72) {
    // Shopping list and pencil, held up in front.
    const list = mesh(kit.geo.box, kit.mats.paper, armL.hand);
    list.scale.set(0.11, 0.004, 0.16);
    list.position.set(0.02, -0.04 * s, 0.06);
    list.rotation.x = 0.35;
    armL.shoulder.rotation.x = -0.45;
    armL.elbow.rotation.x = -1.25;
    armL.shoulder.rotation.z = -0.15;
    const pencil = cyl(kit, 0.005, 0.09, kit.mats.frameOak, 0, -0.04 * s, 0.02);
    pencil.rotation.x = 1.2;
    armR.hand.add(pencil);
    armR.shoulder.rotation.x = -0.35;
    armR.elbow.rotation.x = -1.15;
    armR.shoulder.rotation.z = 0.12;
    armSwing = false;
  }

  return { root, body, torso, head, legL, legR, armL, armR, armSwing, height };
}

function roundedBox(w, h, d, radius) {
  return cached(`rbox:${w.toFixed(3)}:${h.toFixed(3)}:${d.toFixed(3)}:${radius}`, () => new RoundedBoxGeometry(w, h, d, 3, Math.min(radius, w / 2, h / 2, d / 2)));
}
