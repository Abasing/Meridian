// Verify: far-city impostors swap in beyond 1250m and billboard.
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
const PORT = 4175;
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
  const read = () => page.evaluate(() => {
    const g = window.__game;
    // city mesh is the occluder registered from props; impostor count from the group
    const cityVisible = g.rc.scene.children.some((c) => c.children?.some((k) => k.isInstancedMesh && k.visible));
    return { camX: Math.round(g.rc.camera.position.x), camZ: Math.round(g.rc.camera.position.z) };
  });
  // teleport far from the city (mountains) — impostors should swap in
  await page.evaluate(() => {
    const g = window.__game;
    g.spawnFromProfile({ x: -2600, y: g.worldModel.terrainHeight(-2600, 900) + 1.5, z: 900, heading: 0 });
  });
  await page.waitForTimeout(9000);
  const far = await page.evaluate(() => {
    const g = window.__game;
    // find the impostor mesh: instanced mesh with count>0 in the props group that is visible
    let impostorVisible = null, cityMeshVisible = null;
    g.rc.scene.traverse((o) => {
      if (o.isInstancedMesh && o.geometry?.attributes?.uv && !o.geometry?.attributes?.aPhase && !o.geometry?.attributes?.aSide) {
        impostorVisible = o.visible && o.count;
      }
      if (o.isMesh && o.geometry?.attributes?.color && o.geometry?.attributes?.uv && o.geometry.attributes.position.count > 1000) cityMeshVisible = o.visible;
    });
    return { impostorVisible, cityMeshVisible };
  });
  console.log('far from city:', JSON.stringify(far));
  // teleport back into the city — real mesh returns
  await page.evaluate(() => {
    const g = window.__game;
    g.spawnFromProfile({ x: 260, y: g.worldModel.terrainHeight(260, 240) + 1.5, z: 240, heading: 0 });
  });
  await page.waitForTimeout(9000);
  const near = await page.evaluate(() => {
    const g = window.__game;
    let impostorVisible = null, cityMeshVisible = null;
    g.rc.scene.traverse((o) => {
      if (o.isInstancedMesh && o.geometry?.attributes?.uv && !o.geometry?.attributes?.aPhase && !o.geometry?.attributes?.aSide) impostorVisible = o.visible && o.count;
      if (o.isMesh && o.geometry?.attributes?.color && o.geometry?.attributes?.uv && o.geometry.attributes.position.count > 1000) cityMeshVisible = o.visible;
    });
    return { impostorVisible, cityMeshVisible };
  });
  console.log('near city:', JSON.stringify(near));
  console.log('page errors:', errors.length ? errors : 'none');
  await browser.close();
} finally { server.kill(); }
