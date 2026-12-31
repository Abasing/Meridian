// One-off HiZ verification: teleport to mountain-flanked spots, read hiz stats.
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';

const PORT = 4174;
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
  await page.waitForTimeout(8000); // let chunks stream + hiz passes run

  const spots = [
    ['city', 260, 240],
    ['pass-foot', -400, 2400],
    ['cinder-valley', -300, 2900],
    ['north-pass-road', -560, 3200],
    ['lake-north', -400, 3700],
  ];
  for (const [name, x, z] of spots) {
    await page.evaluate((pos) => {
      const g = window.__game;
      g.spawnFromProfile({ x: pos[0], y: g.worldModel.terrainHeight(pos[0], pos[1]) + 1.5, z: pos[1], heading: 0 });
    }, [x, z]);
    await page.waitForTimeout(9000); // stream + several hiz passes
    const s = await page.evaluate(() => {
      const g = window.__game;
      const d = g.hiz.stats;
      const vis = g.rc.scene.children.filter((c) => c.isMesh && c.visible).length;
      return { occ: d.occluded, tested: d.tested, passes: d.passes, visibleMeshRoots: vis, chunks: g.terrain.chunkCount() };
    });
    console.log(`${name}: occluded=${s.occ} tested=${s.tested} passes=${s.passes} chunks=${s.chunks} visibleRoots=${s.visibleMeshRoots}`);
  }
  console.log('page errors:', errors.length ? errors : 'none');
  await browser.close();
} finally { server.kill(); }
