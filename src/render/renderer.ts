// MERIDIAN - render/renderer.ts
// Renderer bootstrap: WebGL2, ACES tone mapping, fog, sun + hemisphere light.
// Sky (Preetham, three example MIT) + CSM land next; slice 1 keeps one
// directional light with PCF soft shadows.

import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';

function clamp(v: number, lo: number, hi: number) { return v < lo ? lo : v > hi ? hi : v; }

export interface RenderContext {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  sun: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
  sky: Sky;
  skyUniforms: Record<string, THREE.IUniform>;
  updateEnvironment(skyCol: number, groundCol: number, sunDir: THREE.Vector3): void;
}

export function createRenderer(canvas: HTMLCanvasElement): RenderContext {
  const renderer = new THREE.WebGLRenderer({
    canvas, antialias: true, powerPreference: 'high-performance',
    stencil: false,
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.85;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0x9db8d2, 300, 2600);

  const camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.3, 6000);

  const sun = new THREE.DirectionalLight(0xfff2dd, 3.2);
  sun.position.set(120, 180, 60);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.near = 10;
  sun.shadow.camera.far = 900;
  const shadowExtent = 120;
  sun.shadow.camera.left = -shadowExtent;
  sun.shadow.camera.right = shadowExtent;
  sun.shadow.camera.top = shadowExtent;
  sun.shadow.camera.bottom = -shadowExtent;
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.03;
  scene.add(sun);
  scene.add(sun.target);

  const hemi = new THREE.HemisphereLight(0xbdd5ee, 0x4a4436, 0.9);
  scene.add(hemi);

  // Image-based lighting: PMREM environment from a tiny gradient sky. This is
  // what gives every metalness/clearcoat material real reflections — without
  // it the vehicle paint reads as flat gray (dataset recipe: 100% pixelRatio,
  // ACES, soft shadows, and an environment for PBR).
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  function buildEnvScene(skyCol: number, groundCol: number, sunX: number, sunY: number, sunZ: number): THREE.Scene {
    const s = new THREE.Scene();
    const geo = new THREE.SphereGeometry(50, 16, 8);
    const mat = new THREE.MeshBasicMaterial({ side: THREE.BackSide });
    // vertical gradient baked into vertex colors
    const cols: number[] = [];
    const pos = geo.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      const t = clamp((pos.getY(i) + 50) / 100, 0, 1);
      const top = new THREE.Color(skyCol);
      const bot = new THREE.Color(groundCol);
      const c = bot.clone().lerp(top, t);
      cols.push(c.r, c.g, c.b);
    }
    geo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    mat.vertexColors = true;
    s.add(new THREE.Mesh(geo, mat));
    const sunDisc = new THREE.Mesh(
      new THREE.SphereGeometry(4, 8, 8),
      new THREE.MeshBasicMaterial({ color: 0xfff2dd }),
    );
    sunDisc.position.set(sunX * 45, sunY * 45, sunZ * 45);
    s.add(sunDisc);
    return s;
  }
  let lastEnvKey = '';
  function updateEnvironment(skyCol: number, groundCol: number, sunDir: THREE.Vector3): void {
    const key = `${skyCol}|${groundCol}|${sunDir.x.toFixed(2)}|${sunDir.y.toFixed(2)}`;
    if (key === lastEnvKey) return;
    lastEnvKey = key;
    const envScene = buildEnvScene(skyCol, groundCol, sunDir.x, sunDir.y, sunDir.z);
    const rt = pmrem.fromScene(envScene, 0.04);
    scene.environment = rt.texture;
    // terrain/props keep mostly sun+hemi lighting; vehicles get reflections
    scene.environmentIntensity = 0.45;
  }
  updateEnvironment(0xbdd5ee, 0x4a4436, new THREE.Vector3(0.4, 0.8, 0.2));

  const sky = new Sky();
  sky.scale.setScalar(9000);
  const skyUniforms = sky.material.uniforms as unknown as Record<string, THREE.IUniform>;
  skyUniforms.turbidity.value = 4.5;
  skyUniforms.rayleigh.value = 1.6;
  skyUniforms.mieCoefficient.value = 0.004;
  skyUniforms.mieDirectionalG.value = 0.75;
  scene.add(sky);

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  return { renderer, scene, camera, sun, hemi, sky, skyUniforms, updateEnvironment };
}

/** Update sun direction for a time of day (0..24h). Returns normalized sun dir. */
export function setSunAngle(rc: RenderContext, timeH: number, scene: THREE.Scene): void {
  const t = (timeH / 24) * Math.PI * 2 - Math.PI / 2; // 6h sunrise, 18h sunset
  const elev = Math.sin(t) * 1.25; // exaggerated arc for gameplay day length
  const azim = Math.cos(t);
  const dir = new THREE.Vector3(azim, Math.max(elev, -0.35), 0.35).normalize();
  const sunDir = dir.y > 0 ? dir : new THREE.Vector3(0.4, 0.15, 0.35).normalize();
  rc.sun.position.set(sunDir.x * 400, sunDir.y * 400, sunDir.z * 400);
  rc.skyUniforms.sunPosition.value.copy(sunDir);
  // ambient + fog tint follow elevation
  const dayF = Math.max(0, Math.min(1, sunDir.y * 2.2));
  rc.hemi.intensity = 0.22 + 0.5 * dayF;
  rc.sun.intensity = 0.12 + 2.15 * dayF;
  const fog = scene.fog as THREE.Fog;
  const dusk = new THREE.Color(0xc98a5a), day = new THREE.Color(0x9db8d2), night = new THREE.Color(0x101521);
  const c = night.clone().lerp(dusk, Math.max(0, Math.min(1, sunDir.y * 4))).lerp(day, dayF);
  fog.color.copy(c);
  rc.renderer.toneMappingExposure = 0.55 + 0.45 * dayF;
}
