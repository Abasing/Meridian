// MERIDIAN - scripts/e2e.mjs
// Automated end-to-end run of the ACTUAL game in headless Chromium:
// boot → drive (speed telemetry asserted) → menu → flagship spawn → capture.
// Catches runtime crashes and broken game loops that unit tests cannot see.
// Usage: npm run build && node scripts/e2e.mjs
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';

const PORT = 4173;
const URL = `http://127.0.0.1:${PORT}/`;
const ART = 'e2e-artifacts';
mkdirSync(ART, { recursive: true });

// serve the production build
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'], { stdio: 'ignore' });
server.on('error', (e) => { console.error('preview server failed:', e); process.exit(1); });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let exitCode = 1;
let browser;
try {
  // wait for the server socket
  let up = false;
  for (let i = 0; i < 30 && !up; i++) {
    await sleep(500);
    try {
      const res = await fetch(URL);
      up = res.ok;
    } catch { /* not up yet */ }
  }
  if (!up) throw new Error('preview server never came up');

  browser = await chromium.launch({
    args: ['--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader', '--disable-gpu-sandbox'],
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e)));

  await page.goto(URL, { waitUntil: 'load', timeout: 60000 });
  await page.waitForFunction(
    () => window.__game && document.getElementById('loading')?.style.display === 'none',
    null,
    { timeout: 180000, polling: 500 },
  );
  console.log('boot: ok');
  await page.screenshot({ path: `${ART}/01-boot.png` });

  // HiZ occlusion culling: the depth pre-pass runs and culls chunks
  // (verified live: 5-11 culled at boot with SwiftShader's short view)
  await page.waitForTimeout(4000);
  const hiz = await page.evaluate(() => ({
    occ: window.__game.hiz.stats.occluded,
    tested: window.__game.hiz.stats.tested,
    passes: window.__game.hiz.stats.passes,
  }));
  if (!(hiz.passes > 0 && hiz.tested > 10 && hiz.occ >= 1)) {
    throw new Error(`HiZ occlusion inactive: ${JSON.stringify(hiz)}`);
  }
  console.log(`hiz: ${hiz.occ} occluded of ${hiz.tested} occluders (${hiz.passes} passes)`);

  // the car spawns airborne (30m) and chunk physics streams in — wait for
  // ground contact before asserting driving (SwiftShader runs ~10x slow-mo)
  await page.waitForFunction(
    () => window.__game.car.telemetry.wheelContacts >= 3,
    null,
    { timeout: 120000, polling: 1000 },
  );
  console.log('wheels on ground');

  // drive: hold W, poll until the car actually moves
  await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW', key: 'w' })));
  let speed = 0;
  for (let i = 0; i < 50; i++) {
    await page.waitForTimeout(1000);
    speed = await page.evaluate(() => Math.round(window.__game.car.telemetry.speedKmh));
    if (speed > 2) break;
  }
  await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW', key: 'w' })));
  console.log(`drive: ${speed} km/h`);
  if (!(speed > 2)) throw new Error(`car did not drive (${speed} km/h)`);
  await page.screenshot({ path: `${ART}/02-driving.png` });

  // menu opens on Escape and CLOSES on a second Escape
  await page.keyboard.press('Escape');
  await page.waitForTimeout(600);
  const menuOpen = await page.evaluate(() => window.__game.screen !== 'none');
  if (!menuOpen) throw new Error('menu did not open on Escape');
  await page.screenshot({ path: `${ART}/03-menu.png` });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(600);
  const menuClosed = await page.evaluate(() => window.__game.screen === 'none');
  if (!menuClosed) throw new Error('menu did not close on second Escape');

  // flagship: grant + spawn (exercises the 220k-tri LOD build path)
  await page.evaluate(() => {
    const g = window.__game;
    g.profile.credits = 999999;
    g.profile.licenses.racing = true;
    if (!g.profile.vehicles.some((v) => v.id === 'kagayaki_rs9')) {
      g.profile.vehicles.push({ id: 'kagayaki_rs9', upgrades: {}, condition: { engine: 1, susp: 1, tires: 1, body: 1 }, odometerKm: 0, paint: 0xc9302c });
    }
    g.profile.activeVehicle = g.profile.vehicles.length - 1;
    g.spawnFromProfile();
  });
  await page.waitForTimeout(4000);
  const tris = await page.evaluate(() => {
    const g = window.__game;
    const lod = g.view.root.children.find((c) => c.isLOD);
    let n = 0;
    if (lod) lod.traverse((o) => { if (o.isMesh && o.geometry) { const i = o.geometry.getIndex(); n += i ? i.count / 3 : 0; } });
    return Math.round(n);
  });
  console.log(`flagship: ${tris} tris (LOD0)`);
  if (tris < 100000) throw new Error(`flagship LOD0 unexpectedly small: ${tris}`);
  await page.screenshot({ path: `${ART}/04-flagship.png` });

  // air career: grant the trainer, take off from Meridian Intl, assert climb
  await page.evaluate(() => {
    const g = window.__game;
    if (!g.profile.aircraft.some((a) => a.id === 'sparrow_152')) {
      g.profile.aircraft.push({ id: 'sparrow_152', hours: 0, condition: 1 });
    }
    g.enterFlyMode('sparrow_152');
  });
  await page.waitForTimeout(1500);
  // full throttle; rotate (elevator) once airspeed builds, like a real pilot
  await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW', key: 'w' })));
  let rotated = false;
  let agl = 0;
  for (let i = 0; i < 220; i++) {
    await page.waitForTimeout(1000);
    agl = await page.evaluate(() => {
      const g = window.__game;
      if (g.mode !== 'fly' || !g.aircraft) return -1;
      return g.aircraft.position.y - g.worldModel.terrainHeight(g.aircraft.position.x, g.aircraft.position.z);
    });
    if (!rotated && i > 70) {
      rotated = true;
      await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowUp', key: 'ArrowUp' })));
    }
    if (agl > 12) break;
  }
  await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW', key: 'w' })));
  await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keyup', { code: 'ArrowUp', key: 'ArrowUp' })));
  console.log(`flight: ${Math.round(agl)} m AGL`);
  if (!(agl > 12)) throw new Error(`aircraft did not take off (${Math.round(agl)} m AGL)`);
  await page.screenshot({ path: `${ART}/05-takeoff.png` });

  // formation flight: land the trainer (teleport to the runway, legit exit),
  // grant the jet, start the event, confirm the leader + band HUD are live
  await page.evaluate(() => {
    const g = window.__game;
    // settle the trainer back onto the runway so exitFlyMode accepts it
    const y = g.worldModel.terrainHeight(1250, 550);
    g.aircraft.body.setTranslation({ x: 1250, y: y + 2.2, z: 550 }, true);
    g.aircraft.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    g.aircraft.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
  });
  await page.waitForTimeout(2500);
  await page.evaluate(() => {
    const g = window.__game;
    g.exitFlyMode();
    if (!g.profile.aircraft.some((a) => a.id === 'vanguard_t2')) {
      g.profile.aircraft.push({ id: 'vanguard_t2', hours: 0, condition: 1 });
    }
    const def = {
      id: 'e2e_formation', name: 'E2E Formation', type: 'flight', routeId: 'n_pass',
      laps: 0, aiCount: 1, rewardTier: 4, licenseReq: 'air_private',
      formation: true, targetScore: 5, durationS: 25, description: 'e2e',
    };
    g.startFlightEvent(def);
  });
  await page.waitForTimeout(2500);
  const formState = await page.evaluate(() => {
    const g = window.__game;
    const huds = Array.from(document.querySelectorAll('div[style*="130px"]'));
    return {
      mode: g.mode,
      jet: g.activeAircraftId ?? null,
      leader: !!g.formationLeader,
      hudVisible: huds.some((h) => h.style.display === 'block' && h.textContent.includes('FORMATION')),
    };
  });
  console.log(`formation: mode=${formState.mode} jet=${formState.jet} leader=${formState.leader} hud=${formState.hudVisible}`);
  if (!(formState.jet === 'vanguard_t2' && formState.leader && formState.hudVisible)) {
    throw new Error(`formation event did not start: ${JSON.stringify(formState)}`);
  }
  await page.screenshot({ path: `${ART}/06-formation.png` });

  if (pageErrors.length) throw new Error(`page errors: ${pageErrors.join(' | ')}`);
  console.log('E2E PASS — boot, drive, menu, flagship, takeoff, no page errors');
  exitCode = 0;
} catch (e) {
  console.error('E2E FAIL:', e);
  try {
    if (browser) await browser.screenshot({ path: `${ART}/99-failure.png` });
  } catch { /* best effort */ }
} finally {
  try { await browser?.close(); } catch { /* ignore */ }
  server.kill();
}
process.exit(exitCode);
