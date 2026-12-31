import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
const PORT = 4177;
const URL = `http://127.0.0.1:${PORT}/`;
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  let up = false;
  for (let i = 0; i < 30 && !up; i++) { await sleep(500); try { up = (await fetch(URL)).ok; } catch {} }
  const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader', '--disable-gpu-sandbox'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL, { waitUntil: 'load', timeout: 60000 });
  await page.waitForFunction(() => window.__game && document.getElementById('loading')?.style.display === 'none', null, { timeout: 180000, polling: 500 });
  await page.waitForTimeout(8000);
  await page.evaluate(() => { window.__game.worldTimeH = 9.2; });
  const info = await page.evaluate(() => {
    const g = window.__game;
    // confirm CSM is live: cascade lights exist in the scene
    const dirLights = g.rc.scene.children.filter((c) => c.isDirectionalLight);
    return { dirLights: dirLights.length, csm: !!g.csmShadows, cascades: g.csmShadows?.csm.lights.length ?? 0,
             sunInScene: dirLights.includes(g.rc.sun) };
  });
  console.log('csm state:', JSON.stringify(info));
  // forest edge midday — tree shadows across the road
  await page.evaluate(() => {
    const g = window.__game;
    g.spawnFromProfile({ x: -3000, y: g.worldModel.terrainHeight(-3000, 620) + 1.2, z: 620, heading: 1.4 });
  });
  await page.waitForTimeout(12000);
  await page.screenshot({ path: 'e2e-artifacts/csm-shadows-on.png' });
  // disable cascade shadows live and re-shoot — a pixel diff between the two
  // IS the shadow field: same pose, same time, only castShadow toggled
  await page.evaluate(() => { window.__game.csmShadows.setShadowsEnabled(false); });
  await page.waitForTimeout(2500);
  await page.screenshot({ path: 'e2e-artifacts/csm-shadows-off.png' });
  // re-enable for the HUD screenshot parity
  await page.evaluate(() => { window.__game.csmShadows.setShadowsEnabled(true); });
  console.log('shots ok, errors:', errors.length ? errors : 'none');
  await browser.close();
} finally { server.kill(); }
