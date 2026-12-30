// MERIDIAN - render/water.ts
// Ocean (Aldermere Bay) + frozen lake (Vetrost). Ocean: animated normal
// perturbation, fresnel mix of sky color, sun specular — plane follows the
// player horizontally. Frozen lake: bright ice-like material; the terrain
// flattening already makes it physically drivable (ice grip comes from
// worldgen.surfaceAt -> sim/surface.ts).

import * as THREE from 'three';

export class WaterRenderer {
  private ocean: THREE.Mesh;
  private lake: THREE.Mesh;
  private oceanMat: THREE.ShaderMaterial;
  private riverMat: THREE.ShaderMaterial | null = null;
  private time = 0;
  private riverTime = 0;

  constructor(private scene: THREE.Scene, seaLevel = 0, lakeLevel = 612) {
    // ocean
    this.oceanMat = new THREE.ShaderMaterial({
      transparent: true,
      uniforms: {
        uTime: { value: 0 },
        uSunDir: { value: new THREE.Vector3(0.4, 0.8, 0.2) },
        uSkyColor: { value: new THREE.Color(0x9db8d2) },
        uDeepColor: { value: new THREE.Color(0x14344e) },
      },
      vertexShader: /* glsl */ `
        uniform float uTime;
        varying vec3 vWorld;
        varying vec3 vNormalW;
        void main() {
          vec3 p = position;
          vec4 w = modelMatrix * vec4(p, 1.0);
          // gentle two-wave displacement
          w.y += sin(w.x * 0.11 + uTime * 1.4) * 0.35 + sin(w.z * 0.09 + uTime * 1.1) * 0.3;
          float dx = cos(w.x * 0.11 + uTime * 1.4) * 0.35 * 0.11;
          float dz = cos(w.z * 0.09 + uTime * 1.1) * 0.3 * 0.09;
          vNormalW = normalize(vec3(-dx, 1.0, -dz));
          vWorld = w.xyz;
          gl_Position = projectionMatrix * viewMatrix * w;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uSunDir; uniform vec3 uSkyColor; uniform vec3 uDeepColor; uniform float uTime;
        varying vec3 vWorld; varying vec3 vNormalW;
        void main() {
          vec3 viewDir = normalize(cameraPosition - vWorld);
          vec3 n = normalize(vNormalW);
          // small ripple normals
          float r1 = sin(vWorld.x * 0.9 + uTime * 2.2) * sin(vWorld.z * 0.8 - uTime * 1.7);
          n = normalize(n + vec3(r1 * 0.02, 0.0, r1 * 0.02));
          float fres = pow(1.0 - max(dot(n, viewDir), 0.0), 3.0);
          vec3 col = mix(uDeepColor, uSkyColor, fres * 0.85);
          // sun specular
          vec3 h = normalize(viewDir + uSunDir);
          float spec = pow(max(dot(n, h), 0.0), 220.0) * 2.2;
          col += vec3(spec);
          float alpha = mix(0.86, 0.96, fres);
          gl_FragColor = vec4(col, alpha);
        }
      `,
    });
    this.ocean = new THREE.Mesh(new THREE.PlaneGeometry(9000, 9000, 96, 96), this.oceanMat);
    this.ocean.rotation.x = -Math.PI / 2;
    this.ocean.position.y = seaLevel;
    this.ocean.renderOrder = 1;
    scene.add(this.ocean);

    // frozen lake
    const lakeMat = new THREE.MeshStandardMaterial({
      color: 0xcfe0ec, roughness: 0.32, metalness: 0.1,
      transparent: true, opacity: 0.94,
    });
    this.lake = new THREE.Mesh(new THREE.CircleGeometry(430, 40), lakeMat);
    this.lake.rotation.x = -Math.PI / 2;
    this.lake.position.set(-400, lakeLevel + 0.05, 3380);
    scene.add(this.lake);
  }


  /**
   * River water ribbon: follows the worldgen river samples, 13 m wide, using
   * the ocean shader so it shimmers with the same light. Per-vertex heights
   * mean the river visibly descends from the mountains to the sea.
   * Bridges/fords from road flattening cross above it.
   */
  buildRiver(world: import('../sim/worldgen').WorldModel): void {
    const samples: Array<{ x: number; z: number; waterY: number; s: number }> = [];
    const L = world.river.length;
    const step = 6;
    for (let s = 2; s <= L - 2; s += step) {
      const p = world.river.pointAt(s);
      const ri = world.riverInfo(p.x, p.y);
      if (!ri) continue;
      samples.push({ x: p.x, z: p.y, waterY: ri.waterY + 0.15, s });
    }
    if (samples.length < 2) return;
    const verts: number[] = [];
    const idxs: number[] = [];
    const halfW = 6.5;
    for (let i = 0; i < samples.length; i++) {
      const a = samples[Math.max(0, i - 1)];
      const b = samples[Math.min(samples.length - 1, i + 1)];
      let tx = b.x - a.x, tz = b.z - a.z;
      const len = Math.hypot(tx, tz) || 1;
      tx /= len; tz /= len;
      const px = tz * halfW, pz = -tx * halfW;
      const y = samples[i].waterY;
      verts.push(samples[i].x + px, y, samples[i].z + pz);
      verts.push(samples[i].x - px, y, samples[i].z - pz);
      if (i > 0) {
        const k = (i - 1) * 2;
        idxs.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
      }
    }
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(new Float32Array(verts), 3));
    // flow UVs: u across the channel, v = arc distance along it (for advection)
    const uvAttr: number[] = [];
    for (let i = 0; i < samples.length; i++) {
      uvAttr.push(0, samples[i].s / 100, 1, samples[i].s / 100);
    }
    geom.setAttribute('uvR', new THREE.BufferAttribute(new Float32Array(uvAttr), 2));
    geom.setIndex(idxs);
    geom.computeVertexNormals();
    // frozen mountain river (waterY > 540) gets an ice surface; the lower
    // reaches flow with the ocean shader. Segments classify by their sample;
    // 2 verts per sample (left/right), 2 triangles per segment.
    const frozen: number[][] = [];
    const liquid: number[][] = [];
    for (let i = 1; i < samples.length; i++) {
      const k = (i - 1) * 2;
      const tri = [k, k + 1, k + 2, k + 1, k + 3, k + 2];
      (samples[i].waterY > 540 ? frozen : liquid).push(tri);
    }
    const iceMat = new THREE.MeshStandardMaterial({ color: 0xcfe0ec, roughness: 0.32, metalness: 0.1 });
    // River material: dedicated shader — flow-advected ripples (UV.v drifts
    // downstream with uFlow), foam streaks, fresnel + sun specular. Separate
    // from the ocean so the sea keeps its own look.
    const riverMat = new THREE.ShaderMaterial({
      transparent: true,
      uniforms: {
        uTime: { value: 0 },
        uSunDir: { value: new THREE.Vector3(0.4, 0.8, 0.2) },
        uSkyColor: { value: new THREE.Color(0x9db8d2) },
        uDeepColor: { value: new THREE.Color(0x1d4258) },
      },
      vertexShader: /* glsl */ `
        varying vec3 vWorld;
        varying vec2 vUvR;
        void main() {
          vec4 w = modelMatrix * vec4(position, 1.0);
          vWorld = w.xyz;
          vUvR = uvR;
          gl_Position = projectionMatrix * viewMatrix * w;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform vec3 uSunDir;
        uniform vec3 uSkyColor;
        uniform vec3 uDeepColor;
        varying vec3 vWorld;
        varying vec2 vUvR;
        void main() {
          vec3 viewDir = normalize(cameraPosition - vWorld);
          // flow-advected ripples: pattern drifts downstream with time
          float down = vUvR.y * 60.0 - uTime * 2.8;
          float across = vUvR.x * 9.0;
          float r1 = sin(across + down * 0.4) * sin(down * 0.8 - uTime * 0.6);
          float r2 = sin(across * 2.3 - down * 0.7 + 1.3);
          vec3 n = normalize(vec3(r1 * 0.06 + r2 * 0.03, 1.0, r2 * 0.05));
          float fres = pow(1.0 - max(dot(n, viewDir), 0.0), 3.0);
          vec3 col = mix(uDeepColor, uSkyColor, fres * 0.8);
          vec3 h = normalize(viewDir + uSunDir);
          col += vec3(pow(max(dot(n, h), 0.0), 160.0) * 1.8);
          // foam streaks: intermittent bands drifting downstream
          float foamBand = smoothstep(0.82, 1.0, sin(vUvR.y * 9.0 - uTime * 0.55));
          float bankFoam = smoothstep(0.42, 0.5, abs(vUvR.x - 0.5)) * 0.5;
          float foam = foamBand * 0.16 + bankFoam * 0.1;
          col += vec3(foam * 0.4);
          float alpha = mix(0.82, 0.94, fres);
          gl_FragColor = vec4(col, alpha);
        }
      `,
    });
    this.riverMat = riverMat;
    const buildSub = (triList: number[][], mat: THREE.Material, withUv = false) => {
      if (!triList.length) return;
      const g = new THREE.BufferGeometry();
      const pv: number[] = [];
      const pu: number[] = [];
      const ii: number[] = [];
      const remap = new Map<number, number>();
      for (const tri of triList) {
        for (const vi of tri) {
          if (!remap.has(vi)) {
            remap.set(vi, pv.length / 3);
            pv.push(verts[vi * 3], verts[vi * 3 + 1], verts[vi * 3 + 2]);
            if (withUv) pu.push(uvAttr[vi * 2], uvAttr[vi * 2 + 1]);
          }
        }
        ii.push(remap.get(tri[0])!, remap.get(tri[1])!, remap.get(tri[2])!);
      }
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pv), 3));
      if (withUv) g.setAttribute('uvR', new THREE.BufferAttribute(new Float32Array(pu), 2));
      g.setIndex(ii);
      g.computeVertexNormals();
      const m = new THREE.Mesh(g, mat);
      m.renderOrder = 1;
      m.frustumCulled = false;
      this.scene.add(m);
    };
    buildSub(liquid, riverMat, true);
    buildSub(frozen, iceMat);
  }

  update(dt: number, playerX: number, playerZ: number, sunDir: THREE.Vector3, skyColor: THREE.Color): void {
    this.time += dt;
    this.oceanMat.uniforms.uTime.value = this.time;
    if (this.riverMat) {
      // river flows visibly faster than the sea swell
      this.riverTime += dt * 1.6;
      this.riverMat.uniforms.uTime.value = this.riverTime;
      (this.riverMat.uniforms.uSunDir.value as THREE.Vector3).copy(sunDir);
      (this.riverMat.uniforms.uSkyColor.value as THREE.Color).copy(skyColor);
    }
    (this.oceanMat.uniforms.uSunDir.value as THREE.Vector3).copy(sunDir);
    (this.oceanMat.uniforms.uSkyColor.value as THREE.Color).copy(skyColor);
    this.ocean.position.x = playerX;
    this.ocean.position.z = playerZ;
  }
}
