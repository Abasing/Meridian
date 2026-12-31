import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
const PORT = 4176;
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
  await page.waitForTimeout(6000);
  // 1: Cinderpeak chalet property structure (spawn beside it)
  await page.evaluate(() => {
    const g = window.__game;
    g.spawnFromProfile({ x: -545, y: g.worldModel.terrainHeight(-545, 3415) + 1.2, z: 3415, heading: Math.PI });
  });
  await page.waitForTimeout(12000);
  await page.screenshot({ path: 'e2e-artifacts/chalet.png' });
  console.log('chalet shot ok');
  // 2: far view of the city from the eastern hills — impostors should be live
  await page.evaluate(() => {
    const g = window.__game;
    g.spawnFromProfile({ x: 1750, y: g.worldModel.terrainHeight(1750, 260) + 6, z: 260, heading: 2.99 });
  });
  await page.waitForTimeout(16000);
  const far = await page.evaluate(() => {
    const g = window.__game;
    let impostor = null;
    g.rc.scene.traverse((o) => {
      if (o.isInstancedMesh && o.geometry?.attributes?.uv && !o.geometry?.attributes?.aPhase && !o.geometry?.attributes?.aSide) impostor = o.visible;
    });
    return { impostor, dist: Math.round(Math.hypot(g.rc.camera.position.x, g.rc.camera.position.z)) };
  });
  console.log('far view:', JSON.stringify(far));
  await page.screenshot({ path: 'e2e-artifacts/city-impostors.png' });
  console.log('page errors:', errors.length ? errors : 'none');
  await browser.close();
} finally { server.kill(); }
