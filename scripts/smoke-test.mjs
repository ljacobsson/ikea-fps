// End-to-end smoke test against the live ikea.com site.
//   node scripts/smoke-test.mjs [category-url]
// Needs a Chrome for Testing build (branded Chrome ignores --load-extension):
//   npx @puppeteer/browsers install chrome@stable   (or set CHROME_PATH)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const root = path.resolve(import.meta.dirname, '..');
const dist = path.join(root, 'dist');
const out = path.join(root, 'test-output');
const url = process.argv[2] ?? 'https://www.ikea.com/gb/en/cat/chest-of-drawers-drawer-units-st004/';
fs.mkdirSync(out, { recursive: true });

function findChrome() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const base = path.join(os.homedir(), '.cache/puppeteer/chrome');
  const builds = fs.existsSync(base) ? fs.readdirSync(base).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })) : [];
  for (const b of builds.reverse()) {
    const exe = path.join(base, b, 'chrome-linux64/chrome');
    if (fs.existsSync(exe)) return exe;
  }
  throw new Error('No Chrome for Testing found; set CHROME_PATH');
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await puppeteer.launch({
  executablePath: findChrome(),
  headless: true,
  args: [
    `--disable-extensions-except=${dist}`,
    `--load-extension=${dist}`,
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--window-size=1280,800',
    '--autoplay-policy=no-user-gesture-required',
  ],
  defaultViewport: { width: 1280, height: 800 },
});

const errors = [];
try {
  const page = await browser.newPage();
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warn') errors.push(`[${m.type()}] ${m.text()}`);
  });
  page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.click('#onetrust-accept-btn-handler', { timeout: 8000 }).catch(() => {});
  await page.waitForSelector('.ikea-fps-enter', { timeout: 20000 });
  await page.screenshot({ path: path.join(out, '01-button.png') });
  console.log('button: ok');

  await page.click('.ikea-fps-enter');
  let world = null;
  for (let i = 0; i < 50 && !world; i++) {
    world = page.frames().find((f) => f.url().startsWith('chrome-extension://'));
    if (!world) await sleep(200);
  }
  if (!world) throw new Error('world iframe did not appear');

  const t0 = Date.now();
  await world.waitForFunction(() => !document.getElementById('start-button').disabled || /fel|wrong/i.test(document.getElementById('start-status').textContent), {
    timeout: 120000,
    polling: 500,
  });
  const status = await world.$eval('#start-status', (e) => e.textContent);
  console.log(`start screen: "${status}" after ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  await page.screenshot({ path: path.join(out, '02-start.png') });

  const summary = await world.evaluate(() => {
    const { state } = window.__ikeaFps;
    return {
      dept: state.dept?.name,
      products: state.floor?.displays.length,
      blocks: state.plan?.walk.length,
      size: state.plan && `${(state.plan.bounds.x1 - state.plan.bounds.x0).toFixed(0)}x${(state.plan.bounds.z1 - state.plan.bounds.z0).toFixed(0)}m`,
      doors: state.hall?.doors.map((d) => `${d.wall}:${d.kind}:${d.name}`),
      people: state.crowd?.people.length,
    };
  });
  console.log('world:', JSON.stringify(summary, null, 1));

  // Start (pointer lock is unavailable headless, so enable the controller directly).
  await world.evaluate(() => {
    const w = window.__ikeaFps;
    w.play();
    w.player.enabled = true;
    // Stand on the path at the opening of the n-th room, looking in.
    window.__lookIntoRoom = (n) => {
      const rooms = w.state.plan.rooms.filter((r) => r.placements.length);
      const room = rooms[Math.min(n, rooms.length - 1)];
      const o = room.openings[0];
      w.player.teleport(o.x - o.nx * 1.4, o.z - o.nz * 1.4, Math.atan2(-o.nx, -o.nz));
      w.player.pitch = -0.15;
      w.player.sync();
    };
  });
  await sleep(4000);
  await page.screenshot({ path: path.join(out, '03-entrance.png') });
  console.log('at entrance:', await world.evaluate(() => {
    const { state } = window.__ikeaFps;
    const st = state.floor.stats;
    const drawn = state.floor.displays.filter((d) => d.group.visible).length;
    const people = state.crowd.people.filter((p) => p.root.visible).length;
    return `${drawn}/${st.total} displays drawn, ${people}/${state.crowd.people.length} people drawn`;
  }));

  // Walk down the main aisle a bit.
  await world.evaluate(() => window.__ikeaFps.player.keys.add('KeyW'));
  await sleep(2500);
  await world.evaluate(() => window.__ikeaFps.player.keys.delete('KeyW'));

  // Stand at the opening of the first room looking in, and wait for models.
  await world.evaluate(() => window.__lookIntoRoom(1));
  const t1 = Date.now();
  await world
    .waitForFunction(() => window.__ikeaFps.state.floor.stats.loaded >= 6, { timeout: 90000, polling: 1000 })
    .catch(() => console.log('  (fewer than 6 models loaded in time)'));
  const stats = await world.evaluate(() => {
    const f = window.__ikeaFps.state.floor;
    return { ...f.stats, states: f.displays.reduce((acc, d) => ((acc[d.state] = (acc[d.state] ?? 0) + 1), acc), {}) };
  });
  console.log(`models after ${((Date.now() - t1) / 1000).toFixed(1)}s:`, JSON.stringify(stats));
  await sleep(1500);
  await page.screenshot({ path: path.join(out, '04-products.png') });

  // Look straight at a loaded product to check the hover card.
  const hovered = await world.evaluate(async () => {
    const { state, player } = window.__ikeaFps;
    const d = state.floor.displays.find((x) => x.state === 'model' && x.mount === 'floor');
    if (!d) return null;
    const f = d.spec.opening;
    // Stand in the room opening and aim at the middle of the product.
    const c = d.pickBox.getCenter(d.pickBox.min.clone());
    const sx = f.x - f.nx * 0.3;
    const sz = f.z - f.nz * 0.3;
    player.teleport(sx, sz, Math.atan2(-(c.x - sx), -(c.z - sz)));
    player.pitch = Math.atan2(c.y - 1.65, Math.hypot(c.x - sx, c.z - sz));
    player.sync();
    // Headless software rendering runs at a few fps; give it some frames.
    await new Promise((r) => setTimeout(r, 2500));
    return state.hover?.product.name ?? `none (target ${d.product.name}, enabled=${player.enabled}, dist=${Math.hypot(c.x - sx, c.z - sz).toFixed(1)})`;
  });
  console.log('hover:', hovered);
  await page.screenshot({ path: path.join(out, '05-hover.png') });

  // Scroll-zoom on a product from too far away to inspect it normally.
  const zoomed = await world.evaluate(async () => {
    const { state, player, camera } = window.__ikeaFps;
    const d = state.hover ?? state.floor.displays.find((x) => x.state === 'model');
    const c = d.pickBox.getCenter(d.pickBox.min.clone());
    const yaw = player.yaw;
    // Back off 9 m along the current view direction, keep aiming at the product.
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    player.position.set(c.x - fx * 9, 0, c.z - fz * 9);
    player.pitch = Math.atan2(c.y - 1.65, 9);
    player.sync();
    const before = await new Promise((r) => setTimeout(() => r(state.hover?.product.name ?? 'none'), 2000));
    for (let i = 0; i < 6; i++) window.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, cancelable: true }));
    await new Promise((r) => setTimeout(r, 4000));
    return `before zoom: ${before}; after: ${state.hover?.product.name ?? 'none'} (fov ${camera.fov.toFixed(0)}°, ${document.getElementById('zoom').textContent})`;
  });
  console.log('zoom:', zoomed);
  await page.screenshot({ path: path.join(out, '05b-zoom.png') });

  // Every model should stream in (no cap), but only those in view get drawn.
  const t3 = Date.now();
  await world
    .waitForFunction(() => {
      const st = window.__ikeaFps.state.floor.stats;
      return st.loaded + window.__ikeaFps.state.floor.displays.filter((d) => d.state === 'error').length >= st.total;
    }, { timeout: 240000, polling: 2000 })
    .catch(() => console.log('  (not all models loaded in time)'));
  console.log(`all models after ${((Date.now() - t3) / 1000).toFixed(1)}s:`, JSON.stringify(await world.evaluate(() => window.__ikeaFps.state.floor.stats)));

  // Close-up of a shopper.
  await world.evaluate(async () => {
    const { state, player } = window.__ikeaFps;
    const p = state.crowd.people.find((x) => !x.hidden && x.kind === 'adult') ?? state.crowd.people[0];
    const yaw = p.heading;
    // Stand 2 m in front of them, facing them.
    player.teleport(p.pos.x + Math.sin(yaw) * 2, p.pos.y + Math.cos(yaw) * 2, yaw);
    player.pitch = -0.12;
    player.sync();
    await new Promise((r) => setTimeout(r, 1500));
  });
  await page.screenshot({ path: path.join(out, '06b-shopper.png') });

  // Other mount types: wall (mirrors), ceiling (pendants), table (small items).
  for (const [id, name] of [
    ['products', 'hub'],
    ['20489', 'mirrors'],
    ['18750', 'ceiling-lamps'],
    ['16045', 'mugs'],
  ]) {
    await world.evaluate((catId) => {
      const { state, goThrough } = window.__ikeaFps;
      goThrough({ kind: 'link', node: state.catalog.get(catId), front: { x: 0, z: 0 }, inward: { x: 0, z: 1 } });
    }, id);
    await world.waitForFunction((catId) => window.__ikeaFps.state.dept?.id === catId && !window.__ikeaFps.state.transitioning, { timeout: 120000, polling: 500 }, id);
    const info = await world.evaluate(() => {
      const { state, player } = window.__ikeaFps;
      if (state.floor.displays.length) window.__lookIntoRoom(1);
      else player.teleport(state.plan.spawn.x, state.plan.spawn.z, state.plan.spawn.yaw);
      const mounts = state.floor.displays.reduce((acc, d) => ((acc[d.mount] = (acc[d.mount] ?? 0) + 1), acc), {});
      return `${state.dept.name} (${state.plan.walk.length} blocks): ${JSON.stringify(mounts)}`;
    });
    await world
      .waitForFunction(() => window.__ikeaFps.state.floor.stats.loaded >= Math.min(4, window.__ikeaFps.state.floor.displays.length), { timeout: 60000, polling: 1000 })
      .catch(() => {});
    await sleep(1500);
    await page.screenshot({ path: path.join(out, `07-${name}.png`) });
    console.log(' ', info);
  }

  // Walk through the far-centre door into another department.
  const target = await world.evaluate(() => {
    const { state, player } = window.__ikeaFps;
    const door = state.hall.doors.find((d) => d.kind === 'link');
    // Face out of the hall, towards the door.
    player.teleport(door.front.x, door.front.z, Math.atan2(door.inward.x, door.inward.z));
    player.keys.add('KeyW');
    return door.name;
  });
  console.log('walking through door to:', target);
  const t2 = Date.now();
  await world
    .waitForFunction((name) => window.__ikeaFps.state.dept?.name === name && !window.__ikeaFps.state.transitioning, { timeout: 120000, polling: 500 }, target)
    .catch(async (err) => {
      const debug = await world.evaluate(() => ({
        fade: document.getElementById('fade-text').textContent,
        transitioning: window.__ikeaFps.state.transitioning,
        pos: window.__ikeaFps.player.position.toArray(),
      }));
      console.log('transition stuck:', JSON.stringify(debug));
      throw err;
    });
  console.log(`transition took ${((Date.now() - t2) / 1000).toFixed(1)}s`);
  await world.evaluate(() => window.__ikeaFps.player.keys.delete('KeyW'));
  await sleep(4000);
  await page.screenshot({ path: path.join(out, '06-next-department.png') });
  console.log('arrived in:', await world.evaluate(() => window.__ikeaFps.state.dept.name));
} finally {
  console.log(errors.length ? `console errors/warnings:\n  ${errors.slice(0, 30).join('\n  ')}` : 'no console errors');
  await browser.close();
}
