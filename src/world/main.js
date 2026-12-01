import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { Ambience } from './audio.js';
import { connectBridge } from './bridge.js';
import { PackagedDRACOLoader } from './draco.js';
import { buildHall } from './hall.js';
import { Hud } from './hud.js';
import { strings } from './i18n.js';
import { Catalog, IkeaApi, ROOT_ID } from './ikea.js';
import { createKit } from './kit.js';
import { DIM, clamp, planHall } from './layout.js';
import { Crowd } from './people.js';
import { Player } from './player.js';
import { ProductFloor } from './products.js';
import { hashString } from './textures.js';

const MAX_PRODUCTS = 240;
const SHADOW_EXTENT = 26;

const params = new URLSearchParams(location.hash.slice(1));
const ru = params.get('ru') ?? 'se';
const lc = params.get('lc') ?? 'sv';
const s = strings(lc);
document.documentElement.lang = lc;
const hud = new Hud(s);

// --- Renderer & scene ------------------------------------------------------------
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
const MAX_PIXEL_RATIO = Math.min(devicePixelRatio, 1.5);
renderer.setPixelRatio(MAX_PIXEL_RATIO);
renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
// Shadows are re-rendered every other frame (see frame()); halves the shadow pass.
renderer.shadowMap.autoUpdate = false;
document.getElementById('viewport').appendChild(renderer.domElement);

const scene = new THREE.Scene();
const haze = new THREE.Color(0xcdd0d4);
scene.background = haze;
scene.fog = new THREE.Fog(haze, 32, 110);
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.55;

const BASE_FOV = 72;
const MIN_FOV = 15;
const camera = new THREE.PerspectiveCamera(BASE_FOV, innerWidth / innerHeight, 0.05, 220);
// Scroll to zoom: the wheel sets a target field of view that the camera eases to.
const zoom = { target: BASE_FOV };
addEventListener(
  'wheel',
  (e) => {
    if (!player.enabled) return;
    e.preventDefault();
    zoom.target = THREE.MathUtils.clamp(zoom.target * Math.exp(e.deltaY * 0.0015), MIN_FOV, BASE_FOV);
  },
  { passive: false },
);
scene.add(new THREE.HemisphereLight(0xfffbf2, 0x8f8b84, 1.25));
const sun = new THREE.DirectionalLight(0xfff3df, 1.6);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -SHADOW_EXTENT, right: SHADOW_EXTENT, top: SHADOW_EXTENT, bottom: -SHADOW_EXTENT, near: 1, far: 70 });
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.025;
scene.add(sun, sun.target);

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

const kit = createKit(renderer);
const draco = new PackagedDRACOLoader();
draco.setWorkerLimit(2);
const gltfLoader = new GLTFLoader();
gltfLoader.setDRACOLoader(draco);
const player = new Player(camera, renderer.domElement);
const ambience = new Ambience();
const raycaster = new THREE.Raycaster();

const state = {
  bridge: null,
  api: null,
  catalog: null,
  started: false,
  transitioning: false,
  dept: null,
  hall: null,
  floor: null,
  crowd: null,
  plan: null,
  colliders: [],
  hover: null,
};

// --- Departments -------------------------------------------------------------------

async function loadDepartment(id, onProgress) {
  const { api, catalog } = state;
  let node = catalog.get(id);
  if (!node) {
    // Not in the menu tree (campaign pages etc.): hang it off the root.
    node = { id, name: params.get('title') || id, url: null, image: null, parent: catalog.root, children: [] };
    catalog.nodes.set(id, node);
  }
  onProgress(0.05, s.loadingProducts);
  const { products, total } = node.id === ROOT_ID ? { products: [], total: 0 } : await api.search(node.id, MAX_PRODUCTS);
  let done = 0;
  const infos = await mapLimit(products, 8, async (p) => {
    const info = await api.modelInfo(p.id).catch(() => null);
    done++;
    onProgress(0.1 + (0.8 * done) / products.length, s.checkingStock(done, products.length));
    return info;
  });
  onProgress(0.95, s.building);
  const links = catalog.links(node);
  // Only articles IKEA has a 3D model for go on display.
  const items = products.map((product, i) => ({ product, info: infos[i] })).filter((it) => it.info);
  const plan = planHall(items, links.length, hashString(node.id));
  // Entrance leads back up the tree; the end of the path and the shortcuts lead on.
  const [entrance, ...onward] = plan.doorSlots;
  const doors = [
    { ...entrance, ...(node.parent ? { kind: 'back', node: node.parent } : { kind: 'exit', node: null }) },
    ...onward.map((slot, i) => (links[i] ? { ...slot, kind: 'link', node: links[i] } : { ...slot, kind: 'exit', node: null })),
  ];
  return { node, total, items, plan, doors };
}

function showDepartment({ node, total, items, plan, doors }, fromId) {
  teardown();
  const aisleBase = 10 + (hashString(node.id) % 40);
  const hall = buildHall({ kit, plan, doors, dept: node, s, api: state.api, aisleBase, productCount: items.length });
  const floor = new ProductFloor({
    kit,
    api: state.api,
    s,
    plan,
    aisleBase,
    gltfLoader,
    prepare: (object) => renderer.compileAsync(object, camera, scene).catch(() => {}),
  });
  const crowdSize = clamp(Math.round(plan.path.length * 0.35), 4, 14);
  const crowd = new Crowd({ kit, plan, doors: hall.doors, s, count: crowdSize, seed: hashString(node.id) });
  scene.add(hall.group, floor.group, crowd.group);
  Object.assign(state, { dept: node, hall, floor, crowd, plan, colliders: [...hall.colliders, ...floor.colliders] });

  zoom.target = camera.fov = BASE_FOV;
  camera.updateProjectionMatrix();
  player.lookScale = 1;
  const arrival = fromId && hall.doors.find((d) => d.node?.id === fromId);
  if (arrival) player.teleport(arrival.front.x, arrival.front.z, Math.atan2(-arrival.inward.x, -arrival.inward.z));
  else player.teleport(plan.spawn.x, plan.spawn.z, plan.spawn.yaw);

  const count = !items.length ? s.noProducts : items.length < total ? s.showing(items.length, total) : s.items(items.length);
  hud.setDept(node, state.catalog.ancestors(node), count);
  hud.setMap(plan, hall.doors);
  history.replaceState(null, '', `#${new URLSearchParams({ ru, lc, cat: node.id })}`);
  return count;
}

function teardown() {
  if (!state.hall) return;
  scene.remove(state.hall.group, state.floor.group, state.crowd.group);
  state.hall.dispose();
  state.floor.dispose();
  state.crowd.dispose();
  state.hall = state.floor = state.crowd = null;
  state.hover = null;
  hud.setProduct(null);
}

async function goThrough(door) {
  if (state.transitioning) return;
  state.transitioning = true;
  player.enabled = false;
  hud.setDoorHint(null);
  if (door.kind === 'exit') {
    await hud.fade(true, s.exit);
    state.bridge.close();
    return;
  }
  const label = s.entering(door.node.name);
  await hud.fade(true, label);
  const fromId = state.dept.id;
  try {
    const data = await loadDepartment(door.node.id, (_, text) => hud.setFadeText(label, text));
    showDepartment(data, fromId);
  } catch (err) {
    console.error(err);
    hud.fade(true, `${s.error}: ${err.message}`);
    await new Promise((r) => setTimeout(r, 1800));
    // Step back out of the doorway.
    player.teleport(door.front.x, door.front.z, Math.atan2(-door.inward.x, -door.inward.z));
  }
  await hud.fade(false);
  state.transitioning = false;
  player.enabled = isLocked();
  if (!isLocked()) hud.showPause(true);
}

// --- Input & screens ------------------------------------------------------------------

const isLocked = () => document.pointerLockElement === renderer.domElement;

function lock() {
  try {
    const p = renderer.domElement.requestPointerLock();
    p?.catch?.(() => {});
  } catch {
    /* pointer lock refused (e.g. too soon after Esc) */
  }
}

function play() {
  state.started = true;
  hud.showStart(false);
  hud.showPause(false);
  hud.showHud(true);
  ambience.start();
  lock();
}

document.addEventListener('pointerlockchange', () => {
  const locked = isLocked();
  player.enabled = locked && !state.transitioning;
  if (state.started && !state.transitioning) hud.showPause(!locked);
});

hud.el.startButton.addEventListener('click', play);
hud.el.resume.addEventListener('click', play);
hud.el.site.addEventListener('click', () => state.dept?.url && state.bridge.navigate(state.dept.url));
hud.el.leave.addEventListener('click', () => state.bridge?.close());
hud.el.close.addEventListener('click', () => state.bridge?.close());
renderer.domElement.addEventListener('click', () => state.started && !isLocked() && play());

addEventListener('keydown', (e) => {
  if (e.code === 'KeyM') ambience.toggle();
  if (e.code === 'KeyE' && player.enabled && state.hover) {
    window.open(state.hover.product.url, '_blank', 'noopener');
  }
});

// --- Main loop -------------------------------------------------------------------------

const center = new THREE.Vector2(0, 0);
let last = performance.now();
let stepDistance = 0;
let hudTimer = 0;

let frameCount = 0;
function frame(now) {
  renderer.shadowMap.needsUpdate = frameCount++ % 2 === 0;
  const elapsed = now - last;
  const dt = Math.min(0.05, elapsed / 1000);
  last = now;
  if (state.hall) {
    tick(dt);
    state.floor.drainUploads(renderer);
    adaptResolution(elapsed);
  }
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}

// Adaptive resolution: drop the pixel ratio when frames are slow, raise it again
// when we're comfortably keeping up (frames pinned at the display's refresh rate).
const quality = { avg: 16.7, timer: 0, scale: 1 };
function adaptResolution(elapsed) {
  if (elapsed > 250 || document.hidden) return; // tab switches, hitches while loading
  quality.avg += (elapsed - quality.avg) * 0.05;
  quality.timer += elapsed;
  if (quality.timer < 1500) return;
  quality.timer = 0;
  const before = quality.scale;
  if (quality.avg > 20) quality.scale = Math.max(0.5, quality.scale * 0.85);
  else if (quality.avg < 17.5 && quality.scale < 1) quality.scale = Math.min(1, quality.scale * 1.08);
  if (quality.scale === before) return;
  renderer.setPixelRatio(Math.max(0.5, MAX_PIXEL_RATIO * quality.scale));
  // Below ~70% resolution, halve the shadow map too.
  const shadowSize = quality.scale < 0.7 ? 1024 : 2048;
  if (sun.shadow.mapSize.x !== shadowSize) {
    sun.shadow.mapSize.set(shadowSize, shadowSize);
    sun.shadow.map?.dispose();
    sun.shadow.map = null;
  }
}

function tick(dt) {
  if (Math.abs(camera.fov - zoom.target) > 0.01) {
    camera.fov += (zoom.target - camera.fov) * Math.min(1, dt * 12);
    camera.updateProjectionMatrix();
    player.lookScale = camera.fov / BASE_FOV;
  }
  hud.setZoom(BASE_FOV / camera.fov);
  const moved = player.update(dt, state.colliders, state.crowd.obstacles);
  camera.updateMatrixWorld();
  state.floor.cull(camera);
  state.crowd.cull(state.plan, camera);
  stepDistance += moved;
  if (stepDistance > 0.78) {
    stepDistance = 0;
    ambience.step(moved / dt > 4);
  }
  state.crowd.update(dt, player);
  state.floor.update(dt, player.position);

  // What are we looking at?
  if (player.enabled) {
    raycaster.setFromCamera(center, camera);
    // Zoomed in, you can inspect products farther away.
    const hit = state.floor.pick(raycaster.ray, 7 * Math.max(1, BASE_FOV / camera.fov));
    if (hit !== state.hover) {
      state.hover = hit;
      state.floor.setHighlight(hit);
    }
  } else if (state.hover) {
    state.hover = null;
    state.floor.setHighlight(null);
  }

  // Doors: walk in to change department; show a hint when approaching one.
  let hint = null;
  let hintDist = 9;
  const p = player.position;
  const fwd = player.forward;
  for (const door of state.hall.doors) {
    const t = door.trigger;
    if (!state.transitioning && p.x > t.x0 && p.x < t.x1 && p.z > t.z0 && p.z < t.z1) {
      goThrough(door);
      break;
    }
    // Only hint at doors roughly ahead of us.
    const dx = door.x - p.x;
    const dz = door.z - p.z;
    const d = Math.hypot(dx, dz);
    const ahead = (dx * fwd.x + dz * fwd.y) / Math.max(d, 0.01);
    if (d < hintDist && ahead > 0.5) {
      hintDist = d;
      hint = door;
    }
  }

  // Keep the shadow frustum centred on the player, snapped to texels to avoid shimmer.
  const texel = (SHADOW_EXTENT * 2) / sun.shadow.mapSize.x;
  const sx = Math.round(p.x / texel) * texel;
  const sz = Math.round(p.z / texel) * texel;
  sun.position.set(sx + 7, 30, sz + 9);
  sun.target.position.set(sx, 0, sz);

  hudTimer -= dt;
  if (hudTimer <= 0) {
    hudTimer = 0.1;
    if (state.hover) hud.refreshProduct(state.hover);
    else hud.setProduct(null);
    hud.setDoorHint(hint && !state.transitioning ? `${hint.kind === 'back' ? `↩ ${s.backTo}` : hint.kind === 'exit' ? '↩' : `→ ${s.goTo}`} ${hint.name}` : null);
    const stats = state.floor.stats;
    hud.setStream(stats.total ? s.streaming(stats) : '');
    hud.drawMap(player, state.crowd.people);
  }
}

// --- Boot ---------------------------------------------------------------------------------

async function boot() {
  hud.showStart(true);
  hud.setProgress(0.02, s.connecting);
  requestAnimationFrame(frame);
  try {
    state.bridge = await connectBridge();
    state.api = new IkeaApi(state.bridge, ru, lc);
    const tree = await state.bridge.catalog();
    state.catalog = new Catalog(tree, { rootName: s.allDepartments, siteBase: state.api.siteBase });
    const startId = params.get('cat') ?? ROOT_ID;
    const node = state.catalog.get(startId);
    hud.el.startDept.textContent = node?.name ?? params.get('title') ?? '';
    const data = await loadDepartment(startId, (f, text) => hud.setProgress(f, text));
    hud.setReady(showDepartment(data));
    hud.fade(false);
  } catch (err) {
    console.error(err);
    hud.setProgress(0, `${s.error}: ${err.message}`);
    hud.fade(false);
  }
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

boot();

// Handy for debugging from the console (and for automated smoke tests).
window.__ikeaFps = { state, player, scene, camera, renderer, play, goThrough, DIM };
