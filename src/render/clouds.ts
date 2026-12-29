// MERIDIAN - render/clouds.ts
// Volumetric cloud layer: raymarched cloud slab on a sky-following dome.
//
// Trade-off note (docs/OPEN_SOURCE_RESEARCH.md): procedural-terrains' cloud
// module is not standalone-importable (its dist/clouds.js is a 223-byte barrel
// re-export; the implementation is fused to their TerrainRenderPipeline), so
// this is our own implementation following the established literature
// (Beer's law extinction + powder term + Henyey-Greenstein phase, IQ-style
// 3D-noise density from a small Data3DTexture).
//
// Integration: coverage/altitude/wind come from the WeatherSystem via update();
// density fades near the horizon; night dims ambient. cloudShadowFactor()
// gives a cheap coverage-based sun modulation without GPU readback.

import * as THREE from 'three';

const VERT = /* glsl */ `
  out vec3 vWorldPos;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const FRAG = /* glsl */ `
  precision highp float;
  in vec3 vWorldPos;
  out vec4 fragColor;

  uniform sampler3D uNoise;       // RGBA: 4 octaves of base noise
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

  float hash(vec3 p) {
    p = fract(p * 0.3183099 + vec3(0.1, 0.2, 0.3));
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
  }

  // Density at a world point. Large-scale coverage from cheap 2D fbm + detail
  // from the 3D noise texture (4 octaves baked into RGBA channels).
  float density(vec3 p) {
    vec2 q = (p.xz + uWindOffset) * 0.00042;
    // large-scale coverage field (2 octaves, cheap)
    float c = 0.0;
    float a = 0.55;
    vec2 fq = q;
    for (int i = 0; i < 2; i++) {
      vec2 i2 = floor(fq), f2 = fract(fq);
      vec2 u2 = f2 * f2 * (3.0 - 2.0 * f2);
      float n = mix(
        mix(hash(vec3(i2, 7.0)), hash(vec3(i2 + vec2(1, 0), 7.0)), u2.x),
        mix(hash(vec3(i2 + vec2(0, 1), 7.0)), hash(vec3(i2 + 1.0, 7.0)), u2.x), u2.y);
      c += n * a; fq *= 2.13; a *= 0.5;
    }
    c /= 0.82;
    float cov = smoothstep(1.0 - uCoverage * 1.25, 1.15 - uCoverage * 0.9, c);
    if (cov <= 0.001) return 0.0;

    // vertical profile: rounded base/top falloff
    float hv = (p.y - uBaseH) / max(1.0, uTopH - uBaseH);
    float prof = smoothstep(0.0, 0.22, hv) * (1.0 - smoothstep(0.62, 1.0, hv));
    prof = max(prof, 0.0);

    // detail noise: 4 octaves packed in RGBA channels of a 64^3 texture
    vec3 np = (p + vec3(uWindOffset.x, 0.0, uWindOffset.y) * 0.85) * 0.00135;
    vec4 n4 = texture(uNoise, np);
    float d = dot(n4, vec4(0.5, 0.25, 0.15, 0.10));
    d = mix(d, d * 1.8, 0.5); // sharpen wisps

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
      // below the layer looking down/level: only sample a thin skirt so
      // the ground view keeps overcast darkening without full march cost
      float skirt = max(0.0, (uCoverage - 0.55) * 0.22);
      fragColor = vec4(mix(uAmbient * 0.9, uFogColor, 0.35) * skirt * (1.0 - uNight * 0.85), skirt * 0.85);
      if (skirt <= 0.001) discard;
      return;
    }
    t1 = min(t1, uMaxDist);
    if (t1 <= t0) { discard; }

    float stepLen = (t1 - t0) / float(uSteps);
    float t = t0 + stepLen * (hash(vec3(gl_FragCoord.xy, 0.0)) - 0.5) * 0.9; // dithered start kills banding

    float cosSun = dot(rd, uSunDir);
    float phase = mix(henyey(cosSun, 0.42), henyey(cosSun, -0.18), 0.35); // forward glow + back scatter
    float transmittance = 1.0;
    vec3 scatter = vec3(0.0);
    bool hit = false;

    for (int i = 0; i < 96; i++) {
      if (i >= uSteps || transmittance < 0.015) break;
      vec3 p = ro + rd * (t + stepLen * 0.5);
      float d = density(p);
      if (d > 0.004) {
        hit = true;
        // light march: 3 taps toward the sun for self-shadowing
        float shadow = 0.0;
        for (int j = 1; j <= 3; j++) {
          vec3 lp = p + uSunDir * float(j) * (28.0 + float(j) * 34.0);
          shadow += density(lp);
        }
        shadow = exp(-shadow * 1.35);
        float ext = d * stepLen * 0.055;
        float powder = 1.0 - exp(-d * 9.0);
        vec3 lum = uSunColor * phase * shadow * powder * 1.35 + uAmbient * (0.55 + 0.45 * shadow);
        float integ = ext * transmittance;
        scatter += lum * integ;
        transmittance *= exp(-ext);
      }
      t += stepLen;
    }

    if (!hit) discard;
    vec3 col = scatter;
    // aerial perspective: melt distant clouds into the fog color
    float haze = 1.0 - exp(-(t1 - t0) * 0.00016);
    col = mix(col, uFogColor * (1.0 - uNight * 0.7), haze * 0.65);
    float alpha = (1.0 - transmittance);
    alpha *= 1.0 - uNight * 0.25;
    fragColor = vec4(col, alpha);
  }
`;

export interface CloudQuality {
  /** raymarch steps (0 disables the layer) */
  steps: number;
  /** dome tessellation */
  segments: number;
}

export class CloudLayer {
  readonly mesh: THREE.Mesh;
  private mat: THREE.ShaderMaterial;
  private noise: THREE.Data3DTexture;
  private time = 0;
  private windPhase = 0;

  constructor(scene: THREE.Scene, quality: CloudQuality) {
    this.noise = CloudLayer.makeNoiseTexture();
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      glslVersion: THREE.GLSL3, // sampler3D requires GLSL ES 3.00
      uniforms: {
        uNoise: { value: this.noise },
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
      depthTest: false,
      fog: false,
    });
    this.mesh = new THREE.Mesh(
      new THREE.SphereGeometry(8600, quality.segments, Math.max(8, quality.segments >> 1)),
      this.mat,
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5; // after sky (default 0), before HUD
    scene.add(this.mesh);
  }

  /** 64^3 RGBA noise with frequency falloff per channel (base -> fine). */
  private static makeNoiseTexture(): THREE.Data3DTexture {
    const N = 64;
    const data = new Uint8Array(N * N * N * 4);
    // value-noise basis via integer lattice hashing
    const latt = new Float32Array(4096);
    let s = 0x9e3779b9;
    const rnd = () => {
      s ^= s << 13; s ^= s >>> 17; s ^= s << 5; s >>>= 0;
      return (s % 100000) / 100000;
    };
    for (let i = 0; i < latt.length; i++) latt[i] = rnd();
    const lat = (x: number, y: number, z: number) =>
      latt[((x & 63) * 64 + (y & 63)) * 64 + (z & 63)];
    const sm = (t: number) => t * t * (3 - 2 * t);
    const vnoise = (x: number, y: number, z: number) => {
      const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
      const xf = sm(x - xi), yf = sm(y - yi), zf = sm(z - zi);
      const c000 = lat(xi, yi, zi), c100 = lat(xi + 1, yi, zi);
      const c010 = lat(xi, yi + 1, zi), c110 = lat(xi + 1, yi + 1, zi);
      const c001 = lat(xi, yi, zi + 1), c101 = lat(xi + 1, yi, zi + 1);
      const c011 = lat(xi, yi + 1, zi + 1), c111 = lat(xi + 1, yi + 1, zi + 1);
      const x00 = c000 + (c100 - c000) * xf, x10 = c010 + (c110 - c010) * xf;
      const x01 = c001 + (c101 - c001) * xf, x11 = c011 + (c111 - c011) * xf;
      const y0 = x00 + (x10 - x00) * yf, y1 = x01 + (x11 - x01) * yf;
      return y0 + (y1 - y0) * zf;
    };
    let idx = 0;
    for (let z = 0; z < N; z++) {
      for (let y = 0; y < N; y++) {
        for (let x = 0; x < N; x++) {
          // wrap-friendly sampling (lattice mod 64 keeps tiles seamless)
          const f0 = vnoise(x * 0.5, y * 0.5, z * 0.5);
          const f1 = vnoise(x * 1.0 + 32, y * 1.0 + 32, z * 1.0 + 32);
          const f2 = vnoise(x * 2.0 + 64, y * 2.0 + 64, z * 2.0 + 64);
          const f3 = vnoise(x * 4.0 + 96, y * 4.0 + 96, z * 4.0 + 96);
          data[idx++] = f0 * 255;
          data[idx++] = f1 * 255;
          data[idx++] = f2 * 255;
          data[idx++] = f3 * 255;
        }
      }
    }
    const tex = new THREE.Data3DTexture(data, N, N, N);
    tex.format = THREE.RGBAFormat;
    tex.type = THREE.UnsignedByteType;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.wrapS = tex.wrapT = tex.wrapR = THREE.RepeatWrapping;
    tex.needsUpdate = true;
    return tex;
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
    // keep the dome centered on the camera (world-locked shader via cam pos)
    this.mesh.position.set(camPos.x, Math.min(camPos.y, 2000), camPos.z);
  }

  /** Quality: set march steps; 0 hides the layer. */
  setQuality(steps: number, segments: number): void {
    this.mat.uniforms.uSteps.value = steps;
    this.mesh.visible = steps > 0;
    if (this.mesh.geometry instanceof THREE.SphereGeometry) {
      const seg = Math.max(8, segments);
      if (this.mesh.geometry.parameters.widthSegments !== seg) {
        this.mesh.geometry.dispose();
        this.mesh.geometry = new THREE.SphereGeometry(8600, seg, Math.max(8, seg >> 1));
      }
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
    this.noise.dispose();
  }
}
