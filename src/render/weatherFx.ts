// MERIDIAN - render/weatherFx.ts
// Precipitation (rain streaks / snowfall with wind drift, camera-wrapped
// volume), dynamic fog, and headlight beams. Driven by sim/weather.ts output.

import * as THREE from 'three';
import type { WeatherSample } from '../sim/weather';

const MAX_PARTICLES = 4200;

export class WeatherFx {
  private points: THREE.Points;
  private mat: THREE.ShaderMaterial;
  private geom: THREE.BufferGeometry;
  private headlight: THREE.SpotLight;
  private headlightTarget = new THREE.Object3D();
  private time = 0;

  constructor(scene: THREE.Scene, private fog: THREE.Fog) {
    const positions = new Float32Array(MAX_PARTICLES * 3);
    const seeds = new Float32Array(MAX_PARTICLES);
    for (let i = 0; i < MAX_PARTICLES; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 160;
      positions[i * 3 + 1] = Math.random() * 70;
      positions[i * 3 + 2] = (Math.random() - 0.5) * 160;
      seeds[i] = Math.random() * 1000;
    }
    this.geom = new THREE.BufferGeometry();
    this.geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    this.geom.setAttribute('seed', new THREE.BufferAttribute(seeds, 1));

    this.mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uTime: { value: 0 },
        uCamPos: { value: new THREE.Vector3() },
        uWind: { value: new THREE.Vector2() },
        uMode: { value: 0 }, // 0 = none, 1 = rain, 2 = snow
        uOpacity: { value: 0 },
        uCount: { value: 1 }, // density fraction 0..1 (quality preset)
        uFogColor: { value: new THREE.Color(0x9db8d2) },
      },
      vertexShader: /* glsl */ `
        uniform float uTime; uniform vec3 uCamPos; uniform vec2 uWind; uniform float uMode; uniform float uCount;
        attribute float seed;
        varying float vAlpha;
        void main() {
          // particle-count gate: seeds are rand()*1000; kill the tail of the pool
          float gate = step(seed, uCount * 1000.0);
          if (gate < 0.5) { gl_PointSize = 0.0; gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
          vec3 p = position;
          float fall = uMode == 1.0 ? 42.0 : 5.0; // m/s
          float flutter = uMode == 2.0 ? sin(uTime * 2.0 + seed) * 1.5 : 0.0;
          p.y -= mod(uTime * fall + seed * 7.0, 70.0);
          p.x += uWind.x * (uTime * 0.5 + seed) * (uMode == 2.0 ? 1.0 : 0.25) + flutter;
          p.z += uWind.y * (uTime * 0.5 + seed) * (uMode == 2.0 ? 1.0 : 0.25) + flutter;
          // wrap into a box around the camera
          p = mod(p - uCamPos + 80.0, 160.0) - 80.0 + uCamPos;
          if (p.y < uCamPos.y - 30.0) p.y += 70.0;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = uMode == 1.0 ? 90.0 / -mv.z : 130.0 / -mv.z;
          vAlpha = clamp((160.0 - length(p.xy - uCamPos.xy)) / 160.0, 0.0, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uMode; uniform float uOpacity; uniform vec3 uFogColor;
        varying float vAlpha;
        void main() {
          if (uOpacity < 0.01) discard;
          vec2 d = gl_PointCoord - 0.5;
          float a = uMode == 1.0
            ? smoothstep(0.5, 0.0, abs(d.x) * 6.0 + abs(d.y) * 0.5)   // streak
            : smoothstep(0.5, 0.1, length(d));                          // flake
          gl_FragColor = vec4(uFogColor, a * vAlpha * uOpacity);
        }
      `,
    });
    this.points = new THREE.Points(this.geom, this.mat);
    this.points.frustumCulled = false;
    scene.add(this.points);

    this.headlight = new THREE.SpotLight(0xf5ecd7, 0, 90, 0.5, 0.55, 1.4);
    this.headlight.castShadow = false;
    scene.add(this.headlight);
    scene.add(this.headlightTarget);
    this.headlight.target = this.headlightTarget;
  }

  /** Call per frame with the car transform. */
  /** Quality preset: fraction of the particle pool that renders. */
  setDensity(f: number): void {
    this.mat.uniforms.uCount.value = Math.max(0.05, Math.min(1, f));
  }

  update(dt: number, cam: THREE.Camera, sample: WeatherSample, carObj: { pos: THREE.Vector3; fwd: THREE.Vector3 } | undefined, nightF: number): void {
    this.time += dt;
    this.mat.uniforms.uTime.value = this.time;
    (this.mat.uniforms.uCamPos.value as THREE.Vector3).setFromMatrixPosition(cam.matrixWorld);

    const raining = sample.precipRate > 0.3;
    const mode = !raining ? 0 : sample.temperatureC <= 1 ? 2 : 1;
    this.mat.uniforms.uMode.value = mode;
    const density = mode === 0 ? 0 : Math.min(1, sample.precipRate / 12) * 0.85;
    this.mat.uniforms.uOpacity.value = density;
    (this.mat.uniforms.uWind.value as THREE.Vector2).set(
      Math.cos(sample.windDirRad) * sample.windSpeed * 0.3,
      Math.sin(sample.windDirRad) * sample.windSpeed * 0.3,
    );
    (this.mat.uniforms.uFogColor.value as THREE.Color).copy(this.fog.color);
    this.points.visible = mode !== 0;

    // fog: density 0..1 -> near/far squeeze
    const fogD = sample.fogDensity;
    this.fog.near = 120 - fogD * 100;
    this.fog.far = 2600 - fogD * 2100;

    // headlights at night or in heavy precipitation
    if (carObj) {
      const on = nightF > 0.55 || fogD > 0.45 || (raining && mode === 1);
      this.headlight.intensity = on ? 260 : 0;
      this.headlight.position.copy(carObj.pos).addScaledVector(carObj.fwd, 1.8);
      this.headlight.position.y += 0.7;
      this.headlightTarget.position.copy(carObj.pos).addScaledVector(carObj.fwd, 24);
      this.headlightTarget.position.y -= 0.6;
    }
  }
}
