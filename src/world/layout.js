// Plans one showroom department. Pure data: no three.js here.
//
// The hall is grown from 3×3-cell "blocks" laid along a random self-avoiding walk,
// so the showroom path winds through the department like IKEA's does. In each block
// the path runs entry side → centre → exit side; the remaining cells are grouped into
// room settings of varying shapes that open onto the path. Products are arranged
// inside the rooms (against walls, on display tables, as islands, or hanging), and
// blocks are added until every product has a place — so the hall is sized to the
// category instead of being a fixed grid.
//
// Grid coordinates: cell (cx, cy), with +cy = north = world -z.

import { rng } from './textures.js';

export const DIM = {
  cell: 3.2,
  height: 6, // ceiling
  partitionH: 2.8,
  partitionT: 0.12,
  outerT: 0.4,
  doorH: 3.4,
  doorW: 2.6,
  gap: 0.45, // between products along a wall
};

const C = DIM.cell;
const SIDES = ['N', 'E', 'S', 'W'];
const DIR = { N: [0, 1], S: [0, -1], E: [1, 0], W: [-1, 0] };
const OPP = { N: 'S', S: 'N', E: 'W', W: 'E' };
const MID = { N: [1, 2], S: [1, 0], E: [2, 1], W: [0, 1] };
const key = (x, y) => `${x},${y}`;

/**
 * @param items  [{ product, info }] — only products with a 3D model
 * @param linkCount  departments we'd like doors to
 * @param seed  makes the plan deterministic per department
 */
export function planHall(items, linkCount, seed) {
  const units = groupUnits(items);
  const total = units.reduce((sum, u) => sum + u.w + DIM.gap, 0);
  if (!units.length) {
    // The "all departments" hub: just enough path for the doors.
    const plan = buildPlan(clamp(Math.ceil(linkCount / 2), 3, 10), seed, linkCount);
    decorate(plan, rng(seed + 1));
    return plan;
  }
  let blocks = Math.max(1, Math.ceil(total / 26));
  for (let attempt = 0; attempt < 30; attempt++) {
    const plan = buildPlan(blocks, seed, linkCount);
    const rand = rng(seed + blocks);
    const leftover = placeUnits(plan, units, rand, attempt >= 20);
    if (!leftover.length) {
      decorate(plan, rand);
      return plan;
    }
    const remaining = leftover.reduce((sum, u) => sum + u.w + DIM.gap, 0);
    blocks += Math.max(1, Math.floor(remaining / 30));
  }
  throw new Error('Could not lay out the department');
}

// --- Units: single products, or several small ones sharing a display table --------

function groupUnits(items) {
  const units = [];
  let table = null;
  for (const item of items) {
    const f = footprint(item);
    if (f.mount === 'table') {
      // Items of unknown size get a table to themselves, so if the model turns out to
      // be furniture it can be moved to the floor without disturbing anything else.
      if (!table || table.unknownSize || f.unknownSize || table.items.length >= 3 || table.used + f.w > 1.25) {
        table = { kind: 'table', mount: 'floor', items: [], used: 0, w: 1.4, d: 0.8, h: 0.76, unknownSize: f.unknownSize };
        units.push(table);
      }
      table.items.push({ ...item, ...f });
      table.used += f.w + 0.08;
    } else {
      table = null;
      units.push({ kind: 'single', ...item, ...f });
    }
  }
  return units;
}

function footprint({ product, info }) {
  // Articles without measurements are mostly small accessories: assume table-sized.
  const unknownSize = !info.dims && !product.dims;
  const dims = info.dims ?? product.dims ?? { w: 0.3, d: 0.3, h: 0.3 };
  const w = clamp(dims.w, 0.2, 4.2);
  const d = clamp(dims.d, 0.05, 2.6);
  const h = clamp(dims.h, 0.02, 3);
  let mount = info.mount;
  if (mount === 'floor' && h < 0.55 && w < 0.7 && d < 0.7) mount = 'table';
  return { w: Math.max(w, 0.35), d: mount === 'wall' ? Math.min(d, 0.4) : Math.max(d, 0.25), h, mount, unknownSize };
}

// --- Block walk and cells ------------------------------------------------------------

function buildPlan(blockCount, seed, linkCount) {
  const rand = rng(seed * 31 + blockCount);
  const walk = generateWalk(blockCount, rand);
  const blockSet = new Set(walk.map((b) => key(b.x, b.y)));
  const cells = new Map();
  const path = [];

  // Path cells: entry mid → centre → exit mid, block by block.
  walk.forEach((b, k) => {
    b.entry = k === 0 ? 'S' : sideTowards(b, walk[k - 1]);
    b.exit = k === walk.length - 1 ? b.exitSide : sideTowards(b, walk[k + 1]);
    for (const [i, j] of [MID[b.entry], [1, 1], MID[b.exit]]) {
      const cell = { cx: b.x * 3 + i, cy: b.y * 3 + j, kind: 'path', block: k, index: path.length };
      cells.set(key(cell.cx, cell.cy), cell);
      path.push(cell);
    }
    b.centerIndex = path.length - 2;
  });

  // Shortcut corridors through a block's outer side, for doors to other departments.
  const candidates = [];
  walk.forEach((b, k) => {
    for (const side of SIDES) {
      if (side === b.entry || side === b.exit) continue;
      if (blockSet.has(key(b.x + DIR[side][0], b.y + DIR[side][1]))) continue;
      candidates.push({ k, side });
    }
  });
  const wanted = Math.min(Math.max(0, linkCount - 1), candidates.length, 14);
  const shortcuts = [];
  for (let i = 0; i < wanted; i++) shortcuts.push(candidates[Math.floor(((i + 0.5) * candidates.length) / wanted)]);
  for (const { k, side } of shortcuts) {
    const b = walk[k];
    const [i, j] = MID[side];
    cells.set(key(b.x * 3 + i, b.y * 3 + j), { cx: b.x * 3 + i, cy: b.y * 3 + j, kind: 'shortcut', block: k, index: b.centerIndex, side });
  }

  // Rooms: the remaining cells of each block, grouped into 1–3 cell room settings.
  const rooms = [];
  walk.forEach((b, k) => {
    const local = [];
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        const cx = b.x * 3 + i;
        const cy = b.y * 3 + j;
        if (!cells.has(key(cx, cy))) local.push({ cx, cy, kind: 'room', block: k });
      }
    }
    for (const c of local) cells.set(key(c.cx, c.cy), c);
    const walkable = (c) => SIDES.some((s) => isWalkable(cells.get(key(c.cx + DIR[s][0], c.cy + DIR[s][1]))));
    // Union-find over the block's room cells.
    const parent = new Map(local.map((c) => [c, c]));
    const find = (c) => (parent.get(c) === c ? c : find(parent.get(c)));
    const size = (r) => local.filter((c) => find(c) === r).length;
    const neighbours = (c) => local.filter((o) => Math.abs(o.cx - c.cx) + Math.abs(o.cy - c.cy) === 1);
    for (const c of local) {
      if (walkable(c)) continue;
      // Corners that don't touch the path join a neighbouring room that does.
      const options = neighbours(c).filter(walkable);
      if (options.length) parent.set(find(c), find(options[Math.floor(rand() * options.length)]));
    }
    for (const c of local) {
      for (const o of neighbours(c)) {
        const a = find(c);
        const r = find(o);
        if (a !== r && rand() < 0.3 && size(a) + size(r) <= 3) parent.set(a, r);
      }
    }
    const groups = new Map();
    for (const c of local) {
      const r = find(c);
      if (!groups.has(r)) groups.set(r, []);
      groups.get(r).push(c);
    }
    for (const group of groups.values()) {
      const room = { id: rooms.length, cells: group, placements: [], rects: [], hangs: [], decor: [] };
      for (const c of group) c.room = room;
      rooms.push(room);
    }
  });

  const plan = { cells, path, walk, rooms, shortcuts };
  computeWorld(plan);
  computeRoomGeometry(plan);
  computeWalls(plan);
  computeDoors(plan);
  // Fill rooms in the order you meet them along the path.
  rooms.sort((a, b) => a.order - b.order);
  rooms.forEach((r, i) => (r.seq = i));
  plan.welcomeRoom = rooms[0];
  return plan;
}

function isWalkable(c) {
  return !!c && (c.kind === 'path' || c.kind === 'shortcut');
}

function sideTowards(a, b) {
  return SIDES.find((s) => a.x + DIR[s][0] === b.x && a.y + DIR[s][1] === b.y);
}

/** Random self-avoiding walk of `n` blocks inside a compact box, so the path winds. */
function generateWalk(n, rand) {
  for (let tries = 0; tries < 40; tries++) {
    const area = Math.ceil(n * (1.25 + tries * 0.05));
    const bw = Math.max(1, Math.round(Math.sqrt(area * 1.2)));
    const bh = Math.max(1, Math.ceil(area / bw));
    const start = { x: Math.floor(bw / 2), y: 0 };
    const visited = new Set([key(start.x, start.y)]);
    const walk = [start];
    let budget = 20000;
    const exitSideOf = (b) => {
      const free = ['N', 'E', 'W', 'S'].filter((s) => !(b === start && s === 'S') && !visited.has(key(b.x + DIR[s][0], b.y + DIR[s][1])));
      return free[0];
    };
    const step = () => {
      if (--budget < 0) return false;
      const cur = walk[walk.length - 1];
      if (walk.length === n) {
        cur.exitSide = exitSideOf(cur);
        return !!cur.exitSide;
      }
      const prev = walk[walk.length - 2];
      let order = [...SIDES].sort(() => rand() - 0.5);
      if (prev && rand() < 0.35) {
        // Sometimes keep going straight for a longer run.
        const straight = sideTowards(prev, cur);
        order = [straight, ...order.filter((s) => s !== straight)];
      }
      for (const s of order) {
        const next = { x: cur.x + DIR[s][0], y: cur.y + DIR[s][1] };
        if (next.x < 0 || next.y < 0 || next.x >= bw || next.y >= bh || visited.has(key(next.x, next.y))) continue;
        visited.add(key(next.x, next.y));
        walk.push(next);
        if (step()) return true;
        walk.pop();
        visited.delete(key(next.x, next.y));
      }
      return false;
    };
    if (step()) return walk;
  }
  // Fallback: a plain serpentine.
  const width = Math.max(1, Math.ceil(Math.sqrt(n)));
  const walk = [];
  for (let i = 0; i < n; i++) {
    const y = Math.floor(i / width);
    walk.push({ x: y % 2 ? width - 1 - (i % width) : i % width, y });
  }
  walk[n - 1].exitSide = 'N';
  return walk;
}

// --- World-space geometry --------------------------------------------------------------

function computeWorld(plan) {
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (const c of plan.cells.values()) {
    x0 = Math.min(x0, c.cx);
    x1 = Math.max(x1, c.cx);
    y0 = Math.min(y0, c.cy);
    y1 = Math.max(y1, c.cy);
  }
  const ox = (x0 + x1 + 1) / 2;
  const oy = (y0 + y1 + 1) / 2;
  for (const c of plan.cells.values()) {
    c.x = (c.cx + 0.5 - ox) * C;
    c.z = -(c.cy + 0.5 - oy) * C;
  }
  plan.bounds = { x0: (x0 - ox) * C, x1: (x1 + 1 - ox) * C, z0: -(y1 + 1 - oy) * C, z1: -(y0 - oy) * C };
  plan.origin = { ox, oy };
}

/** World direction of a grid side: N is -z. */
export function sideVector(side) {
  return { x: DIR[side][0], z: -DIR[side][1] };
}

function edgeMid(c, side) {
  const v = sideVector(side);
  return { x: c.x + (v.x * C) / 2, z: c.z + (v.z * C) / 2 };
}

function neighbour(plan, c, side) {
  return plan.cells.get(key(c.cx + DIR[side][0], c.cy + DIR[side][1]));
}

/** Per room: wall segments (merged, with inward normals) and openings onto the path. */
function computeRoomGeometry(plan) {
  for (const room of plan.rooms) {
    const edges = [];
    room.openings = [];
    for (const c of room.cells) {
      for (const side of SIDES) {
        const n = neighbour(plan, c, side);
        if (n?.room === room) continue;
        const inward = sideVector(OPP[side]);
        if (isWalkable(n)) {
          room.openings.push({ ...edgeMid(c, side), nx: inward.x, nz: inward.z, index: n.index });
          continue;
        }
        const m = edgeMid(c, side);
        const along = { x: Math.abs(inward.z), z: Math.abs(inward.x) };
        edges.push({
          ax: m.x - (along.x * C) / 2,
          az: m.z - (along.z * C) / 2,
          bx: m.x + (along.x * C) / 2,
          bz: m.z + (along.z * C) / 2,
          nx: inward.x,
          nz: inward.z,
          outer: !n,
        });
      }
    }
    room.segments = mergeEdges(edges).map((s) => ({ ...s, len: Math.hypot(s.bx - s.ax, s.bz - s.az), cursor: 0.15 }));
    room.order = Math.min(...room.openings.map((o) => o.index), Infinity);
    room.centroid = {
      x: room.cells.reduce((s, c) => s + c.x, 0) / room.cells.length,
      z: room.cells.reduce((s, c) => s + c.z, 0) / room.cells.length,
    };
  }
}

/** Merge collinear, touching edges with the same normal. */
function mergeEdges(edges) {
  const out = [];
  const groups = new Map();
  for (const e of edges) {
    const horizontal = e.az === e.bz;
    const k = `${horizontal ? 'h' : 'v'}:${(horizontal ? e.az : e.ax).toFixed(3)}:${e.nx}:${e.nz}:${e.outer}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(e);
  }
  for (const list of groups.values()) {
    const horizontal = list[0].az === list[0].bz;
    list.sort((a, b) => (horizontal ? a.ax - b.ax : a.az - b.az));
    let cur = { ...list[0] };
    for (const e of list.slice(1)) {
      const touches = horizontal ? Math.abs(e.ax - cur.bx) < 1e-6 : Math.abs(e.az - cur.bz) < 1e-6;
      if (touches) {
        cur.bx = e.bx;
        cur.bz = e.bz;
      } else {
        out.push(cur);
        cur = { ...e };
      }
    }
    out.push(cur);
  }
  return out;
}

/** Partition walls between rooms, and the building's outer walls. */
function computeWalls(plan) {
  const edges = [];
  // Cell edges with a wall on them, keyed from both sides (for line-of-sight tests).
  plan.wallEdges = new Set();
  for (const c of plan.cells.values()) {
    for (const side of SIDES) {
      const n = neighbour(plan, c, side);
      const m = edgeMid(c, side);
      const v = sideVector(side);
      const along = { x: Math.abs(v.z), z: Math.abs(v.x) };
      const seg = {
        ax: m.x - (along.x * C) / 2,
        az: m.z - (along.z * C) / 2,
        bx: m.x + (along.x * C) / 2,
        bz: m.z + (along.z * C) / 2,
        nx: -v.x,
        nz: -v.z,
      };
      if (!n) {
        edges.push({ ...seg, outer: true, side, cell: c });
        continue;
      }
      if (side !== 'N' && side !== 'E') continue; // each interior edge once
      const wall =
        (c.room && n.room && c.room !== n.room) ||
        (c.kind === 'path' && n.kind === 'path' && Math.abs(c.index - n.index) > 1) ||
        (c.kind === 'shortcut' && n.kind === 'shortcut');
      if (wall) {
        edges.push({ ...seg, outer: false });
        plan.wallEdges.add(`${c.cx},${c.cy},${side}`);
        plan.wallEdges.add(`${n.cx},${n.cy},${OPP[side]}`);
      }
    }
  }
  plan.outerEdges = edges.filter((e) => e.outer);
  plan.partitions = mergeEdges(edges.filter((e) => !e.outer).map((e) => ({ ...e, nx: 0, nz: 0 })));
}

function computeDoors(plan) {
  const { path, walk, shortcuts } = plan;
  const door = (cell, side, slotKind, index) => ({ ...edgeMid(cell, side), wall: side, width: DIM.doorW, slotKind, index, cell });
  const first = path[0];
  const last = path[path.length - 1];
  plan.doorSlots = [door(first, walk[0].entry, 'entrance', 0), door(last, walk[walk.length - 1].exit, 'exit', last.index)];
  for (const { k, side } of shortcuts) {
    const b = walk[k];
    const [i, j] = MID[side];
    const cell = plan.cells.get(key(b.x * 3 + i, b.y * 3 + j));
    plan.doorSlots.push(door(cell, side, 'shortcut', b.centerIndex));
  }
  const doorEdges = new Set(plan.doorSlots.map((d) => `${d.cell.cx},${d.cell.cy},${d.wall}`));
  plan.outerEdges = plan.outerEdges.filter((e) => !doorEdges.has(`${e.cell.cx},${e.cell.cy},${e.side}`));

  const next = path[1];
  const f = { x: next.x - first.x, z: next.z - first.z };
  const len = Math.hypot(f.x, f.z);
  plan.spawn = { x: first.x - (f.x / len) * 0.6, z: first.z - (f.z / len) * 0.6, yaw: Math.atan2(-f.x / len, -f.z / len) };
}

// --- Placing products in rooms ------------------------------------------------------------

function placeUnits(plan, units, rand, force) {
  const rooms = plan.rooms.filter((r) => r !== plan.welcomeRoom);
  let r = 0;
  let i = 0;
  let misses = 0;
  while (i < units.length && r < rooms.length) {
    const room = rooms[r];
    const unit = units[i];
    const maxItems = room.cells.length * 4;
    if (room.placements.length < maxItems && tryPlace(plan, room, unit, rand, force && misses >= 2)) {
      i++;
      misses = 0;
    } else {
      r++;
      misses++;
    }
  }
  return units.slice(i);
}

function tryPlace(plan, room, unit, rand, force) {
  if (unit.mount === 'ceiling') return hang(room, unit);
  const segments = [...room.segments].sort((a, b) => b.len - b.cursor - (a.len - a.cursor));
  for (const seg of segments) {
    if (unit.mount !== 'wall' && seg.blockedFloor) continue;
    if (alongWall(plan, room, seg, unit)) return true;
  }
  if (unit.mount !== 'wall' && island(plan, room, unit, rand)) return true;
  if (force) {
    // Last resort for oversized pieces: put it in the middle of the room.
    addPlacement(room, unit, room.centroid.x, room.centroid.z, facingOpening(room, room.centroid), null, 0);
    return true;
  }
  return false;
}

function alongWall(plan, room, seg, unit) {
  const dx = (seg.bx - seg.ax) / seg.len;
  const dz = (seg.bz - seg.az) / seg.len;
  const t = seg.cursor;
  if (t + unit.w + 0.15 > seg.len) return false;
  const off = DIM.partitionT / 2 + 0.03 + unit.d / 2;
  const x = seg.ax + dx * (t + unit.w / 2) + seg.nx * off;
  const z = seg.az + dz * (t + unit.w / 2) + seg.nz * off;
  const rect = rectFor(x, z, unit.w, unit.d, seg.nx, seg.nz, 0.12);
  if (!insideRoom(plan, room, rect) || overlaps(room, rect)) return false;
  // Keep a free strip in front of wall items so nothing hides them.
  const wallFace = { x: seg.ax + dx * (t + unit.w / 2) + seg.nx * (DIM.partitionT / 2), z: seg.az + dz * (t + unit.w / 2) + seg.nz * (DIM.partitionT / 2), nx: seg.nx, nz: seg.nz };
  addPlacement(room, unit, x, z, { x: seg.nx, z: seg.nz }, wallFace, 0, unit.mount === 'wall' ? rectFor(x, z, unit.w, 1.2, seg.nx, seg.nz, 0) : rect);
  seg.cursor = t + unit.w + DIM.gap;
  return true;
}

function island(plan, room, unit, rand) {
  const spots = room.cells.length > 1 ? [room.centroid, ...room.cells] : room.cells;
  for (const spot of spots) {
    const facing = facingOpening(room, spot);
    const rect = rectFor(spot.x, spot.z, unit.w, unit.d, facing.x, facing.z, 0.45);
    if (!insideRoom(plan, room, rect) || overlaps(room, rect)) continue;
    // A slight angle makes islands look arranged rather than lined up.
    addPlacement(room, unit, spot.x, spot.z, facing, null, (rand() - 0.5) * 0.5, rect);
    return true;
  }
  return false;
}

function hang(room, unit) {
  for (const c of room.cells) {
    for (const [ox, oz] of [
      [-0.75, -0.75],
      [0.75, 0.75],
      [0.75, -0.75],
      [-0.75, 0.75],
      [0, 0],
    ]) {
      const x = c.x + ox;
      const z = c.z + oz;
      if (room.hangs.some((h) => Math.hypot(h.x - x, h.z - z) < Math.max(1.1, unit.w + 0.2))) continue;
      room.hangs.push({ x, z });
      addPlacement(room, unit, x, z, facingOpening(room, { x, z }), null, 0, null);
      return true;
    }
  }
  return false;
}

function facingOpening(room, at) {
  let best = room.openings[0];
  let bestD = Infinity;
  for (const o of room.openings) {
    const d = Math.hypot(o.x - at.x, o.z - at.z);
    if (d < bestD) {
      bestD = d;
      best = o;
    }
  }
  return best ? { x: -best.nx, z: -best.nz } : { x: 0, z: 1 };
}

/** Axis-aligned footprint of a w×d item facing (fx, fz), padded by `pad`. */
function rectFor(x, z, w, d, fx, fz, pad) {
  const alongX = Math.abs(fz) > 0.5; // facing ±z → width runs along x
  const hx = (alongX ? w : d) / 2 + pad;
  const hz = (alongX ? d : w) / 2 + pad;
  return { x0: x - hx, x1: x + hx, z0: z - hz, z1: z + hz };
}

function overlaps(room, rect) {
  return room.rects.some((r) => rect.x0 < r.x1 && rect.x1 > r.x0 && rect.z0 < r.z1 && rect.z1 > r.z0);
}

function insideRoom(plan, room, rect) {
  const m = 0.04;
  const pts = [
    [rect.x0 + m, rect.z0 + m],
    [rect.x1 - m, rect.z0 + m],
    [rect.x0 + m, rect.z1 - m],
    [rect.x1 - m, rect.z1 - m],
    [(rect.x0 + rect.x1) / 2, (rect.z0 + rect.z1) / 2],
  ];
  return pts.every(([x, z]) => room.cells.some((c) => Math.abs(x - c.x) <= C / 2 && Math.abs(z - c.z) <= C / 2));
}

function addPlacement(room, unit, x, z, facing, wall, jitter, rect) {
  const rotY = Math.atan2(facing.x, facing.z) + jitter;
  const opening = nearestOpening(room, { x, z });
  const p = { unit, room, x, z, rotY, facing, wall, opening };
  room.placements.push(p);
  if (rect) room.rects.push(rect);
}

function nearestOpening(room, at) {
  return room.openings.reduce((best, o) => (!best || Math.hypot(o.x - at.x, o.z - at.z) < Math.hypot(best.x - at.x, best.z - at.z) ? o : best), null);
}

// --- Decor -------------------------------------------------------------------------------

function decorate(plan, rand) {
  for (const room of plan.rooms) {
    room.paint = Math.floor(rand() * 1000);
    if (room === plan.welcomeRoom) continue;
    // Art on the free end of longer walls.
    for (const seg of room.segments) {
      const free = seg.len - seg.cursor;
      if (free > 1.1 && rand() < 0.75) {
        const t = seg.cursor + free / 2;
        const dx = (seg.bx - seg.ax) / seg.len;
        const dz = (seg.bz - seg.az) / seg.len;
        room.decor.push({ type: 'art', x: seg.ax + dx * t + seg.nx * 0.08, z: seg.az + dz * t + seg.nz * 0.08, rotY: Math.atan2(seg.nx, seg.nz), size: 0.5 + rand() * 0.4 });
        // And a plant on the floor beneath it, if there's room.
        const px = seg.ax + dx * (seg.cursor + 0.45) + seg.nx * 0.45;
        const pz = seg.az + dz * (seg.cursor + 0.45) + seg.nz * 0.45;
        const rect = { x0: px - 0.35, x1: px + 0.35, z0: pz - 0.35, z1: pz + 0.35 };
        if (free > 0.9 && rand() < 0.6 && insideRoom(plan, room, rect) && !overlaps(room, rect)) {
          room.decor.push({ type: 'plant', x: px, z: pz, size: 0.9 + rand() * 0.5 });
          room.rects.push(rect);
        }
      }
    }
    // A rug under the middle of furnished rooms.
    const floorItems = room.placements.filter((p) => p.unit.mount === 'floor' && p.unit.kind === 'single').length;
    if (floorItems >= 1 && rand() < 0.7) {
      room.decor.push({ type: 'rug', x: room.centroid.x, z: room.centroid.z, w: 1.6 + rand() * 0.8, d: 1.2 + rand() * 0.6, rotY: rand() < 0.5 ? 0 : Math.PI / 2, color: Math.floor(rand() * 1000) });
    }
  }
}

/**
 * Can you see from (ax, az) to (bx, bz) at eye height? Walks the cells the segment
 * crosses (Amanatides & Woo) and fails on the first wall edge, or on leaving the
 * building. Partitions are taller than eye level, so they block the view entirely.
 */
export function lineOfSight(plan, ax, az, bx, bz) {
  const { ox, oy } = plan.origin;
  const gx0 = ax / C + ox;
  const gy0 = -az / C + oy;
  const gx1 = bx / C + ox;
  const gy1 = -bz / C + oy;
  let cx = Math.floor(gx0);
  let cy = Math.floor(gy0);
  const ex = Math.floor(gx1);
  const ey = Math.floor(gy1);
  const dx = gx1 - gx0;
  const dy = gy1 - gy0;
  const stepX = Math.sign(dx);
  const stepY = Math.sign(dy);
  const tDeltaX = stepX ? Math.abs(1 / dx) : Infinity;
  const tDeltaY = stepY ? Math.abs(1 / dy) : Infinity;
  let tMaxX = stepX > 0 ? (cx + 1 - gx0) * tDeltaX : stepX < 0 ? (gx0 - cx) * tDeltaX : Infinity;
  let tMaxY = stepY > 0 ? (cy + 1 - gy0) * tDeltaY : stepY < 0 ? (gy0 - cy) * tDeltaY : Infinity;
  for (let guard = 0; guard < 512 && (cx !== ex || cy !== ey); guard++) {
    const alongX = tMaxX < tMaxY;
    if ((alongX ? tMaxX : tMaxY) > 1) break;
    const side = alongX ? (stepX > 0 ? 'E' : 'W') : stepY > 0 ? 'N' : 'S';
    // Standing outside (in a door tunnel) nothing blocks until we're inside.
    if (plan.cells.has(key(cx, cy))) {
      if (plan.wallEdges.has(`${cx},${cy},${side}`)) return false;
      if (!plan.cells.has(key(cx + DIR[side][0], cy + DIR[side][1]))) return false;
    }
    if (alongX) {
      cx += stepX;
      tMaxX += tDeltaX;
    } else {
      cy += stepY;
      tMaxY += tDeltaY;
    }
  }
  return true;
}

export function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}
