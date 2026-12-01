// First-person controller: pointer-lock mouse look, WASD movement, and
// circle-vs-AABB collision against the hall's 2D colliders.
import * as THREE from 'three';

const EYE = 1.65;
const RADIUS = 0.32;
const WALK = 2.9;
const RUN = 5.6;

export class Player {
  constructor(camera, element) {
    this.camera = camera;
    this.element = element;
    this.position = new THREE.Vector3();
    this.velocity = new THREE.Vector2();
    this.yaw = 0;
    this.pitch = 0;
    this.keys = new Set();
    this.enabled = false;
    this.bob = 0;
    this.distance = 0;
    this.lookScale = 1; // mouse sensitivity, lowered while zoomed in
    camera.rotation.order = 'YXZ';

    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      this.keys.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
    document.addEventListener('mousemove', (e) => {
      if (!this.enabled || document.pointerLockElement !== this.element) return;
      const k = 0.0022 * this.lookScale;
      this.yaw -= e.movementX * k;
      this.pitch = THREE.MathUtils.clamp(this.pitch - e.movementY * k, -1.35, 1.35);
    });
  }

  teleport(x, z, yaw) {
    this.position.set(x, 0, z);
    this.velocity.set(0, 0);
    this.yaw = yaw;
    this.pitch = -0.05;
    this.sync();
  }

  get forward() {
    return new THREE.Vector2(-Math.sin(this.yaw), -Math.cos(this.yaw));
  }

  update(dt, boxes, circles) {
    let ix = 0;
    let iz = 0;
    if (this.enabled) {
      const k = this.keys;
      if (k.has('KeyW') || k.has('ArrowUp')) iz -= 1;
      if (k.has('KeyS') || k.has('ArrowDown')) iz += 1;
      if (k.has('KeyA') || k.has('ArrowLeft')) ix -= 1;
      if (k.has('KeyD') || k.has('ArrowRight')) ix += 1;
    }
    const len = Math.hypot(ix, iz);
    const target = new THREE.Vector2();
    if (len > 0) {
      const speed = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') ? RUN : WALK;
      const sin = Math.sin(this.yaw);
      const cos = Math.cos(this.yaw);
      // Rotate the local input (x right, z back) by yaw.
      target.set((ix * cos + iz * sin) / len, (-ix * sin + iz * cos) / len).multiplyScalar(speed);
    }
    this.velocity.lerp(target, Math.min(1, dt * (len > 0 ? 10 : 14)));

    const before = this.position.clone();
    this.position.x += this.velocity.x * dt;
    this.position.z += this.velocity.y * dt;
    for (let i = 0; i < 3; i++) {
      for (const b of boxes) this.pushOutOfBox(b);
      for (const c of circles) this.pushOutOfCircle(c);
    }
    const moved = Math.hypot(this.position.x - before.x, this.position.z - before.z);
    this.distance += moved;
    this.bob += moved * 2.1;
    this.sync(Math.min(1, this.velocity.length() / WALK));
    return moved;
  }

  pushOutOfBox(b) {
    const p = this.position;
    if (p.x < b.x0 - RADIUS || p.x > b.x1 + RADIUS || p.z < b.z0 - RADIUS || p.z > b.z1 + RADIUS) return;
    const cx = Math.min(Math.max(p.x, b.x0), b.x1);
    const cz = Math.min(Math.max(p.z, b.z0), b.z1);
    const dx = p.x - cx;
    const dz = p.z - cz;
    const d2 = dx * dx + dz * dz;
    if (d2 > 1e-8) {
      if (d2 >= RADIUS * RADIUS) return;
      const d = Math.sqrt(d2);
      p.x = cx + (dx / d) * RADIUS;
      p.z = cz + (dz / d) * RADIUS;
      return;
    }
    // Center is inside the box: leave by the shortest side.
    const exits = [
      [p.x - b.x0 + RADIUS, -1, 0],
      [b.x1 - p.x + RADIUS, 1, 0],
      [p.z - b.z0 + RADIUS, 0, -1],
      [b.z1 - p.z + RADIUS, 0, 1],
    ].sort((a, c) => a[0] - c[0]);
    p.x += exits[0][1] * exits[0][0];
    p.z += exits[0][2] * exits[0][0];
  }

  pushOutOfCircle(c) {
    const dx = this.position.x - c.x;
    const dz = this.position.z - c.z;
    const min = RADIUS + c.r;
    const d2 = dx * dx + dz * dz;
    if (d2 >= min * min || d2 < 1e-8) return;
    const d = Math.sqrt(d2);
    this.position.x = c.x + (dx / d) * min;
    this.position.z = c.z + (dz / d) * min;
  }

  sync(bobAmount = 0) {
    const bobY = Math.sin(this.bob * 2) * 0.035 * bobAmount;
    const bobX = Math.cos(this.bob) * 0.02 * bobAmount;
    this.camera.position.set(this.position.x + bobX * Math.cos(this.yaw), EYE + bobY, this.position.z - bobX * Math.sin(this.yaw));
    this.camera.rotation.set(this.pitch, this.yaw, 0);
  }
}
