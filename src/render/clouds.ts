// MERIDIAN - render/clouds.ts
// Volumetric cloud layer: raymarched cloud slab on a sky-following dome.
//
// Trade-off note (docs/OPEN_SOURCE_RESEARCH.md): procedural-terrains' cloud
// module is not standalone-importable (its dist/clouds.js is a 223-byte barrel
// re-export; the implementation is fused to their TerrainRenderPipeline), so
// this is our own implementation following the established literature
// (Beer's law extinction + powder term + Henyey-Greenstein phase).
//
// Implementation notes:
// - GLSL ES 1.00 (three default): verified empirically that custom GLSL3
//   ShaderMaterials do not render in the SwiftShader test context; GLSL1 does.
//   3D detail noise is therefore ALU value noise, not a sampler3D texture.
// - Dome radius 3500 sits under the camera far plane in every preset (low's
//   far is 4000), so no far-plane tricks are needed.
// - depthTest on: terrain/buildings occlude clouds naturally; depthWrite off.

import * as THREE from 'three';

const VERT = /* glsl */ `
  varying vec3 vWorldPos;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const FRAG = /* glsl */ `
  precision highp float;
  varying vec3 vWorldPos;

  uniform vec3 uCamPos;
  uniform vec3 uSunDir;           // normalized, toward the sun
  uniform vec3 uSunColor;
  uniform vec3 uAmbient;
  uniform vec3 uFogColor;
  uniform float uCoverage;        // 0..1 weather cloud coverage
  uniform float uDensityMul;      // storm thickness multiplier
  uniform vec2 uWindOffset;       // world-space cloud advection offset
  uniform float uBaseH;           // cloud layer base altitude (m)
  uniform float uTopH;            // cloud layer top altitude (m)
  uniform float uNight;           // 0 day .. 1 night
  uniform int uSteps;             // quality preset controls this
  uniform float uMaxDist;         // march distance cap (m)

  const float PI = 3.14159265;

  // Hoskins-style hash: stable for medium coordinates (the sin-based classic
  // loses fract precision on SwiftShader once dot() grows past ~1e4)
  float hash(vec3 p) {
    p = fract(p * 0.3183099 + vec3(0.1, 0.2, 0.3));
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
  }

  float vnoise(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float n000 = hash(i);
    float n100 = hash(i + vec3(1.0, 0.0, 0.0));
    float n010 = hash(i + vec3(0.0, 1.0, 0.0));
    float n110 = hash(i + vec3(1.0, 1.0, 0.0));
    float n001 = hash(i + vec3(0.0, 0.0, 1.0));
    float n101 = hash(i + vec3(1.0, 0.0, 1.0));
    float n011 = hash(i + vec3(0.0, 1.0, 1.0));
    float n111 = hash(i + vec3(1.0, 1.0, 1.0));
    float x00 = mix(n000, n100, f.x);
    float x10 = mix(n010, n110, f.x);
    float x01 = mix(n001, n101, f.x);
    float x11 = mix(n011, n111, f.x);
    return mix(mix(x00, x10, f.y), mix(x01, x11, f.y), f.z);
  }

  // Density at a world point. Large-scale coverage from 2D fbm (2 octaves)
  // + detail from ALU 3D value noise (3 octaves).
  float density(vec3 p, int detailOct) {
    vec2 q = (p.xz + uWindOffset) * 0.004; // ~250m coverage cells, 118m octave 2
    // large-scale coverage field: 2 octaves so cells break up organically
    vec2 i2 = floor(q), f2 = fract(q);
    vec2 u2 = f2 * f2 * (3.0 - 2.0 * f2);
    float n00 = hash(vec3(i2, 7.0));
    float n10 = hash(vec3(i2 + vec2(1.0, 0.0), 7.0));
    float n01 = hash(vec3(i2 + vec2(0.0, 1.0), 7.0));
    float n11 = hash(vec3(i2 + vec2(1.0, 1.0), 7.0));
    float c1 = mix(mix(n00, n10, u2.x), mix(n01, n11, u2.x), u2.y);
    vec2 q2 = q * 2.13 + 31.7;
    vec2 i3 = floor(q2), f3 = fract(q2);
    vec2 u3 = f3 * f3 * (3.0 - 2.0 * f3);
    float m00 = hash(vec3(i3, 13.0));
    float m10 = hash(vec3(i3 + vec2(1.0, 0.0), 13.0));
    float m01 = hash(vec3(i3 + vec2(0.0, 1.0), 13.0));
    float m11 = hash(vec3(i3 + vec2(1.0, 1.0), 13.0));
    float c = c1 * 0.68 + mix(mix(m00, m10, u3.x), mix(m01, m11, u3.x), u3.y) * 0.32;
    // 3D y-variation (~550m features) breaks coverage columns into distinct
    // puffs instead of full-slab icicles
    float yvar = vnoise(vec3(q * 0.9, (p.y + uWindOffset.x * 0.15) * 0.0018));
    c *= mix(0.72, 1.28, yvar);
    float cov = smoothstep(1.0 - uCoverage * 1.25, 1.15 - uCoverage * 0.9, c);
    if (cov <= 0.001) return 0.0;

    // vertical profile: rounded base/top falloff
    float hv = (p.y - uBaseH) / max(1.0, uTopH - uBaseH);
    float prof = smoothstep(0.0, 0.22, hv) * (1.0 - smoothstep(0.62, 1.0, hv));
    prof = max(prof, 0.0);

    // detail noise: octaves at 1.1km / 490m / 220m features (220m stays
    // above the ~44m march step so vertical banding doesn't alias)
    vec3 np = (p + vec3(uWindOffset.x, 0.0, uWindOffset.y) * 0.85) * 0.0009;
    float d = 0.0;
    if (detailOct >= 3) {
      d = vnoise(np) * 0.45 + vnoise(np * 2.3 + 19.3) * 0.3 + vnoise(np * 5.1 + 47.1) * 0.25;
    } else {
      d = vnoise(np) * 0.6 + vnoise(np * 2.3 + 19.3) * 0.4;
    }
    d = mix(d, d * 1.6, 0.35); // gentle wisp sharpening

    float dens = cov * prof * d * uDensityMul;
    // fade far away so the slab edge dissolves into haze
    float dist = length(p - uCamPos);
    dens *= 1.0 - smoothstep(uMaxDist * 0.55, uMaxDist, dist);
    return max(dens, 0.0);
  }

  float henyey(float cosT, float g) {
    float g2 = g * g;
    return (1.0 - g2) / (4.0 * PI * pow(1.0 + g2 - 2.0 * g * cosT, 1.5));
  }

  void main() {
    vec3 ro = uCamPos;
    vec3 rd = normalize(vWorldPos - uCamPos);

    // intersect slab [uBaseH, uTopH] (camera may be inside/below/above)
    float t0, t1;
    if (rd.y > 0.0) {
      float tb = (uBaseH - ro.y) / rd.y;
      float tt = (uTopH - ro.y) / rd.y;
      if (tt <= 0.0) { discard; }
      t0 = max(tb, 0.0);
      t1 = tt;
    } else if (ro.y > uBaseH) {
      // looking down from inside/above the layer
      t0 = 0.0;
      t1 = (uBaseH - ro.y) / rd.y;
      if (t1 <= 0.0) { discard; }
    } else {
      // below the layer looking down/level: thin overcast skirt only
      float skirt = max(0.0, (uCoverage - 0.55) * 0.2);
      if (skirt <= 0.004) discard;
      vec3 skirtCol = mix(uAmbient * 0.9, uFogColor, 0.35) * (1.0 - uNight * 0.85);
      gl_FragColor = vec4(skirtCol, skirt);
      return;
    }
    t1 = min(t1, uMaxDist);
    if (t1 <= t0) { discard; }

    float stepLen = (t1 - t0) / float(uSteps);
    // dithered start kills banding
    float t = t0 + stepLen * (hash(vec3(gl_FragCoord.xy, 3.7)) - 0.5) * 0.9;

    float cosSun = dot(rd, uSunDir);
    float phase = mix(henyey(cosSun, 0.42), henyey(cosSun, -0.18), 0.35);
    float transmittance = 1.0;
    vec3 scatter = vec3(0.0);
    bool hit = false;

    for (int i = 0; i < 96; i++) {
      if (i >= uSteps || transmittance < 0.015) break;
      vec3 p = ro + rd * (t + stepLen * 0.5);
      float d = density(p, 3);
      if (d > 0.004) {
        hit = true;
        // light march: 3 taps toward the sun for self-shadowing (1 octave)
        float shadow = 0.0;
        for (int j = 1; j <= 3; j++) {
          vec3 lp = p + uSunDir * (28.0 + float(j) * 34.0);
          shadow += density(lp, 1);
        }
        shadow = exp(-shadow * 1.35);
        float ext = d * stepLen * 0.055;
        float powder = 1.0 - exp(-d * 9.0);
        vec3 lum = uSunColor * phase * shadow * powder * 1.5 + uAmbient * (0.72 + 0.28 * shadow);
        scatter += lum * (ext * transmittance);
        transmittance *= exp(-ext);
      }
      t += stepLen;
    }

    if (!hit) discard;
    vec3 col = scatter;
    // aerial perspective: melt distant clouds into the fog color
    float haze = 1.0 - exp(-(t1 - t0) * 0.00016);
    col = mix(col, uFogColor * (1.0 - uNight * 0.7), haze * 0.65);
    float alpha = (1.0 - transmittance) * (1.0 - uNight * 0.25);
    gl_FragColor = vec4(col, alpha);
  }
`;

export interface CloudQuality {
  /** raymarch steps (0 disables the layer) */
  steps: number;
  /** dome tessellation */
  segments: number;
}

const DOME_RADIUS = 3500; // under the low preset's far plane (4000)

export class CloudLayer {
  readonly mesh: THREE.Mesh;
  private mat: THREE.ShaderMaterial;
  private time = 0;
  private windPhase = 0;
  private segments: number;

  constructor(scene: THREE.Scene, quality: CloudQuality) {
    this.segments = quality.segments;
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: {
        uCamPos: { value: new THREE.Vector3() },
        uSunDir: { value: new THREE.Vector3(0.4, 0.6, 0.3) },
        uSunColor: { value: new THREE.Color(0xfff0d8) },
        uAmbient: { value: new THREE.Color(0x8fa8c8) },
        uFogColor: { value: new THREE.Color(0x9db8d2) },
        uCoverage: { value: 0.35 },
        uDensityMul: { value: 1.0 },
        uWindOffset: { value: new THREE.Vector2() },
        uBaseH: { value: 1150 },
        uTopH: { value: 2900 },
        uNight: { value: 0 },
        uSteps: { value: quality.steps },
        uMaxDist: { value: 9000 },
      },
      transparent: true,
      depthWrite: false,
      side: THREE.BackSide,
      fog: false,
    });
    this.mesh = new THREE.Mesh(
      new THREE.SphereGeometry(DOME_RADIUS, quality.segments, Math.max(8, quality.segments >> 1)),
      this.mat,
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5; // after the sky, before HUD
    scene.add(this.mesh);
  }

  /**
   * Per-frame update.
   * @param weather weather snapshot: coverage 0..1, storm thickness, wind m/s + dir rad
   * @param nightF 0 day .. 1 night
   */
  update(
    dtS: number,
    camPos: { x: number; y: number; z: number },
    sunDir: THREE.Vector3,
    sunColor: THREE.Color,
    fogColor: THREE.Color,
    weather: { coverage: number; stormMul: number; windMs: number; windDirRad: number },
    nightF: number,
  ): void {
    this.time += dtS;
    this.windPhase += dtS * weather.windMs * 0.5;
    const u = this.mat.uniforms;
    (u.uCamPos.value as THREE.Vector3).set(camPos.x, camPos.y, camPos.z);
    (u.uSunDir.value as THREE.Vector3).copy(sunDir).normalize();
    (u.uSunColor.value as THREE.Color).copy(sunColor);
    (u.uAmbient.value as THREE.Color).copy(fogColor).multiplyScalar(0.85 + 0.3 * (1 - nightF));
    (u.uFogColor.value as THREE.Color).copy(fogColor);
    u.uCoverage.value = weather.coverage;
    u.uDensityMul.value = weather.stormMul;
    (u.uWindOffset.value as THREE.Vector2).set(
      Math.cos(weather.windDirRad) * this.windPhase,
      Math.sin(weather.windDirRad) * this.windPhase,
    );
    u.uNight.value = nightF;
    // keep the dome centered on the camera
    this.mesh.position.set(camPos.x, Math.min(camPos.y, 2000), camPos.z);
  }

  /** Quality: set march steps; 0 hides the layer. */
  setQuality(steps: number, segments: number): void {
    this.mat.uniforms.uSteps.value = steps;
    this.mesh.visible = steps > 0;
    if (this.segments !== segments) {
      this.segments = segments;
      this.mesh.geometry.dispose();
      this.mesh.geometry = new THREE.SphereGeometry(DOME_RADIUS, segments, Math.max(8, segments >> 1));
    }
  }

  /**
   * Cheap cloud-shadow factor for sun modulation (no readback): overcast
   * softens direct sun. 1 = clear, ~0.35 = heavy overcast.
   */
  static cloudShadowFactor(coverage: number): number {
    return 1 - Math.min(1, Math.max(0, coverage)) * 0.65;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mat.dispose();
  }
}
