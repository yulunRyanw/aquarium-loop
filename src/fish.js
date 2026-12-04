// Ten ember tetras: the film's fish mesh (assets/ember.json, from the film's ember.py), drawn instanced, the
// body wave and turning bend in the vertex shader, lit by the one lamp, hazed by the beam in front of them and graded
// like the plate. A small steering model swims them as a loose shoal in the film's fish bounds: they move along their
// heading (no sideways slide), burst and coast, favour the beam, keep in front of the plate's surfaces, come to food
// and dart from a tap.
import * as THREE from 'three';
import { LIGHT_GLSL } from './light.js';

const N = 10;
const TL = 0.021;                      // total length (m), ember.py SL 16.5 mm
const SLm = 0.0165;

export function makeFishMeshes(fishJson, U) {
  const nv = fishJson.s.length;
  const parts = fishJson.part;
  const body = [], fins = [];
  const I = fishJson.index;
  for (let t = 0; t < I.length; t += 3) {
    const p = parts[I[t]];
    ((p >= 1 && p <= 4) ? fins : body).push(I[t], I[t + 1], I[t + 2]);
  }
  const base = new THREE.BufferGeometry();
  base.setAttribute('position', new THREE.Float32BufferAttribute(fishJson.pos, 3));
  base.setAttribute('aCol', new THREE.Float32BufferAttribute(fishJson.col, 4));
  base.setAttribute('aS', new THREE.Float32BufferAttribute(fishJson.s, 1));
  base.setAttribute('aPart', new THREE.Float32BufferAttribute(parts, 1));
  base.setIndex(I);
  base.computeVertexNormals();
  const inst = {
    aWave: new THREE.InstancedBufferAttribute(new Float32Array(N * 4), 4),   // phase, amplitude, bend, tint
  };
  inst.aWave.setUsage(THREE.DynamicDrawUsage);
  function geoWith(tris) {
    const g = new THREE.BufferGeometry();
    for (const k of ['position', 'normal', 'aCol', 'aS', 'aPart']) g.setAttribute(k, base.getAttribute(k));
    g.setIndex(tris);
    g.setAttribute('aWave', inst.aWave);
    return g;
  }
  const vert = /* glsl */`
    attribute vec4 aCol; attribute float aS; attribute float aPart; attribute vec4 aWave;
    varying vec3 vP; varying vec3 vN; varying vec4 vCol; varying float vPart; varying float vTint;
    const float SL = ${SLm};
    float envA(float x) { return 0.02 - 0.08 * x + 0.16 * x * x; }
    float waveAt(float x, float ph) { return envA(x) * sin(6.2832 * x - ph); }
    void main() {
      float s = aS; float ph = aWave.x;
      // the travelling wave (Videler & Hess envelope, wavelength 1 L); past the caudal base the fin follows the tangent
      float sc = min(s, 1.0);
      float w = waveAt(sc, ph);
      if (s > 1.0) { float dw = (waveAt(1.0, ph) - waveAt(0.999, ph)) / 0.001; w = waveAt(1.0, ph) + dw * (s - 1.0); }
      float bc = min(s, 1.0); float bend = 0.55 * (bc - 0.40) * (bc - 0.40) - 0.02;
      if (s > 1.0) bend += 1.1 * 0.6 * (s - 1.0);
      vec3 p = position;
      p.y += SL * (aWave.y * w + aWave.z * bend);
      vec4 wp = modelMatrix * instanceMatrix * vec4(p, 1.0);
      vP = wp.xyz;
      vN = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
      vCol = aCol; vPart = aPart; vTint = aWave.w;
      gl_Position = projectionMatrix * viewMatrix * wp;
    }`;
  const frag = (isFin) => /* glsl */`
    ${LIGHT_GLSL}
    varying vec3 vP; varying vec3 vN; varying vec4 vCol; varying float vPart; varying float vTint;
    void main() {
      vec3 N = normalize(vN); vec3 V = normalize(uEye - vP);
      if (dot(N, V) < 0.0) N = -N;
      vec3 Ld; vec3 E = lampIrr(vP, Ld) * 0.7;   // GUESS: a see-through 2 cm fish returns less than a solid one
      vec3 alb = vCol.rgb * mix(vec3(1.0), vec3(1.0, 0.86, 0.72), vTint);
      float ndl = dot(N, Ld);
      float wrap = max(ndl * 0.65 + 0.35, 0.0);
      // light through the clear flesh (the film's skin is part transparent over an orange volume): orange, from behind
      float through = (0.45 + 0.55 * max(-ndl, 0.0)) * vCol.a * 0.9;
      float rim = pow(1.0 - max(dot(N, V), 0.0), 3.0);
      // GUESS: bounce light in the clearing, so fish out of the beam read as dim shapes, as in the film
      vec3 amb = vec3(0.010, 0.015, 0.012);
      vec3 col = alb * (E * (wrap + through * alb) / PI + amb) + E * rim * 0.06 * alb;
      if (vPart > 4.5) col = vec3(0.02, 0.015, 0.012) * (E / PI + amb) + E * 0.02 * pow(max(dot(reflect(-Ld, N), V), 0.0), 20.0);
      col += hazeTo(vP);
      vec3 disp = gradeLin(col, liftAt(vP));
      ${isFin ? 'float a = 0.30 + 0.45 * smoothstep(0.05, 0.6, length(E) * 0.05); gl_FragColor = vec4(disp, a);' : 'gl_FragColor = vec4(disp, 1.0);'}
    }`;
  const matBody = new THREE.ShaderMaterial({ uniforms: U, vertexShader: vert, fragmentShader: frag(false) });
  const matFin = new THREE.ShaderMaterial({ uniforms: U, vertexShader: vert, fragmentShader: frag(true), transparent: true, depthWrite: false, side: THREE.DoubleSide });
  const meshBody = new THREE.InstancedMesh(geoWith(body), matBody, N);
  const meshFin = new THREE.InstancedMesh(geoWith(fins), matFin, N);
  meshFin.instanceMatrix = meshBody.instanceMatrix;     // one set of matrices for both
  for (const m of [meshBody, meshFin]) { m.frustumCulled = false; m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); }
  meshBody.renderOrder = 1; meshFin.renderOrder = 3;
  return { meshBody, meshFin, inst };
}

// ---------------------------------------------------------------- the shoal
function rnd(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
const v3 = () => [0, 0, 0];
const len = (a) => Math.hypot(a[0], a[1], a[2]);

export class Shoal {
  constructor(cam, surfaceAt, motion) {
    this.cam = cam; this.surfaceAt = surfaceAt; this.motion = motion;
    const [lo, hi] = cam.fish_bounds;
    this.lo = lo; this.hi = hi;
    const L = cam.lamp; this.LP = L.pos; const d = L.dir; const dn = Math.hypot(...d); this.LD = d.map((x) => x / dn);
    const r = rnd(7);
    this.r = r;
    this.fish = [];
    for (let i = 0; i < N; i++) {
      const p = [lo[0] + 0.03 + r() * (hi[0] - lo[0] - 0.06), lo[1] + 0.02 + r() * (hi[1] - lo[1] - 0.06), lo[2] + 0.08 + r() * (hi[2] - lo[2] - 0.12)];
      const yaw = r() * Math.PI * 2;
      this.fish.push({
        p, yaw, pitch: 0, speed: 0.02, yawRate: 0, bank: 0,
        size: 0.90 + r() * 0.18, tint: i % 2 ? 1 : 0,
        phase: r() * 6.28, amp: 0.2, bendS: 0,
        cruise: 0.6 + r() * 1.2,          // L/s, ember README: cruise 0.6-1.8 L/s
        zPref: lo[2] + 0.06 + r() * (hi[2] - lo[2] - 0.10), seed: r() * 100, burstT: r() * 2, beamWant: 0, beamT: 4 + r() * 10,
        target: null, react: 0, dart: 0, dartDir: null, regroup: 0, eatPause: 0,
      });
    }
    this.flakes = [];
    this.t = 0;
  }

  beamXY(z) {           // the lamp axis at height z
    const t = (this.LP[2] - z) / -this.LD[2];
    return [this.LP[0] + this.LD[0] * t, this.LP[1] + this.LD[1] * t];
  }

  dropFood(x, y) {
    const r = this.r; const n = 5 + Math.floor(r() * 4);
    for (let k = 0; k < n; k++) {
      this.flakes.push({ // GUESS: they appear just under the ceiling's growth (the surface itself is hidden above the frame), and sink
        p: [x + (r() - 0.5) * 0.014, y + (r() - 0.5) * 0.012, 0.372 - r() * 0.008], vz: -(0.006 + r() * 0.004),
        ph: r() * 6.28, size: 0.6 + r() * 0.6, rest: 0, alive: true, age: 0 });
    }
    for (const f of this.fish) { f.react = 0.25 + this.r() * 1.2; }
  }

  startle(P) {
    for (const f of this.fish) {
      const dx = f.p[0] - P[0], dy = f.p[1] - P[1], dz = f.p[2] - P[2];
      const d = Math.hypot(dx, dy, dz);
      if (d < 0.09) {
        let dir = [dx / (d + 1e-6), dy / (d + 1e-6), dz / (d + 1e-6) * 0.4];
        dir[0] += (this.r() - 0.5) * 0.5; dir[1] += (this.r() - 0.5) * 0.5;
        const n = len(dir); dir = dir.map((x) => x / n);
        f.dart = (0.45 + 0.25 * this.r()) * (1 - d / 0.09 * 0.4);
        f.dartDir = dir; f.regroup = 3.5 + this.r() * 1.5; f.target = null;
      }
    }
  }

  step(dt) {
    const M = this.motion.value;               // 1, or slower for prefers-reduced-motion
    dt *= M;
    this.t += dt;
    const { lo, hi } = this;
    const F = this.cam.forward;
    // ---- food
    for (const k of this.flakes) {
      if (!k.alive) continue;
      k.age += dt;
      if (!k.rest) {
        k.p[2] += k.vz * dt;
        k.p[0] += Math.sin(this.t * 1.3 + k.ph) * 0.0015 * dt;
        k.p[1] += Math.cos(this.t * 1.1 + k.ph) * 0.0010 * dt;
        const s = this.surfaceAt(k.p);
        if (k.p[2] < 0.035 || (s.surf < Infinity && s.f > s.surf - 0.002 && k.age > 1.5)) k.rest = 1;
      } else {
        k.rest += dt;
        if (k.rest > 25) k.alive = false;
      }
    }
    this.flakes = this.flakes.filter((k) => k.alive);
    const live = this.flakes.filter((k) => (!k.rest || k.rest < 8) && k.p[2] < hi[2] + 0.005);

    for (const f of this.fish) {
      const Ls = TL * f.size;
      const des = v3();              // desired direction (unnormalised), and a desired speed in m/s
      let want = f.cruise * Ls;
      // wander: a slow, smooth per-fish heading noise, mostly level
      const t = this.t;
      des[0] += Math.cos(f.seed + t * 0.21) + 0.5 * Math.cos(f.seed * 2.3 + t * 0.47);
      // GUESS: mostly across the tank, side-on to the glass, as the film's shoal crosses the light
      des[1] += 0.45 * (Math.sin(f.seed * 1.7 + t * 0.17) + 0.5 * Math.sin(f.seed * 0.7 + t * 0.53));
      des[2] += 0.35 * Math.sin(f.seed * 3.1 + t * 0.13);
      // each fish keeps to its own depth band, which wanders slowly (the film's shoal fills the clearing's height)
      const zp = f.zPref + 0.05 * Math.sin(f.seed * 0.37 + t * 0.05);
      des[2] += Math.max(-1, Math.min(1, (zp - f.p[2]) * 25));
      // keep heading: fish do not turn on a whim
      const hx = Math.cos(f.yaw) * Math.cos(f.pitch), hy = Math.sin(f.yaw) * Math.cos(f.pitch), hz = Math.sin(f.pitch);
      des[0] += hx * 1.6 + Math.sign(hx) * 0.5; des[1] += hy * 1.6; des[2] += hz * 1.6;
      // the shoal: cohesion to near neighbours, separation, a little alignment
      let cx = 0, cy = 0, cz = 0, cn = 0, ax = 0, ay = 0;
      for (const g of this.fish) {
        if (g === f) continue;
        const dx = g.p[0] - f.p[0], dy = g.p[1] - f.p[1], dz = g.p[2] - f.p[2];
        const d = Math.hypot(dx, dy, dz);
        if (d < 0.06) { cx += dx; cy += dy; cz += dz; cn++; ax += Math.cos(g.yaw); ay += Math.sin(g.yaw); }
        const sep = 1.25 * SLm * 1.3;
        if (d < sep * 1.6) { const w = (sep * 1.6 - d) / (sep * 1.6) * 6.0; des[0] -= dx / (d + 1e-5) * w; des[1] -= dy / (d + 1e-5) * w; des[2] -= dz / (d + 1e-5) * w; }
      }
      const coh = f.regroup > 0 ? 2.0 : 0.45;
      if (cn) { const n = Math.hypot(cx, cy, cz) + 1e-6; const w = coh * Math.min(1, n / 0.05); des[0] += cx / n * w; des[1] += cy / n * w; des[2] += cz / n * w * 0.5; des[0] += ax / cn * 0.3; des[1] += ay / cn * 0.3; }
      else { // alone: drift back toward the clearing's middle
        const mx = (lo[0] + hi[0]) / 2 - f.p[0], my = (lo[1] + hi[1]) / 2 - f.p[1]; des[0] += mx * 8; des[1] += my * 8;
      }
      // the beam: now and then a fish wants to swim slowly through the light (the film's shoal sends pairs and loners)
      f.beamT -= dt;
      if (f.beamT <= 0) { f.beamWant = f.beamWant ? 0 : 1; f.beamT = f.beamWant ? 3 + this.r() * 4 : 5 + this.r() * 9; }
      const [bx, by] = this.beamXY(f.p[2]);
      const bdx = bx - f.p[0], bdy = by - f.p[1]; const bd = Math.hypot(bdx, bdy);
      if (f.beamWant) { des[0] += bdx / (bd + 1e-4) * Math.min(1.5, bd / 0.02); des[1] += bdy / (bd + 1e-4) * Math.min(1.5, bd / 0.02); if (bd < 0.03) want *= 0.6; }
      else { des[0] += bdx * 1.2; des[1] += bdy * 1.2; }             // a weak pull: the beam is where the shoal lives
      // food
      if (live.length && f.react > 0) f.react -= dt;
      if (live.length && f.react <= 0 && f.dart <= 0) {
        let best = null, bdist = 1e9;
        for (const k of live) { const d = Math.hypot(k.p[0] - f.p[0], k.p[1] - f.p[1], k.p[2] - f.p[2]); if (d < bdist) { bdist = d; best = k; } }
        if (best) {
          const head = [f.p[0] + hx * 0.4 * Ls, f.p[1] + hy * 0.4 * Ls, f.p[2] + hz * 0.4 * Ls];
          const dx = best.p[0] - head[0], dy = best.p[1] - head[1], dz = best.p[2] - head[2];
          const d = Math.hypot(dx, dy, dz);
          const w = 6.0;
          des[0] += dx / (d + 1e-5) * w; des[1] += dy / (d + 1e-5) * w; des[2] += dz / (d + 1e-5) * w;
          want = Math.max(want, Math.min(3.5 * Ls, d * 2.5 + 0.6 * Ls));
          if (d < 0.0045 && f.eatPause <= 0) { best.alive = false; f.eatPause = 0.5 + this.r() * 0.6; f.dart = 0.08; f.dartDir = [hx, hy, hz]; }
        }
      }
      if (f.eatPause > 0) { f.eatPause -= dt; want *= 0.4; }
      // bounds: soft walls 1.4 cm inside the box
      const m = 0.014;
      for (let a = 0; a < 3; a++) {
        const lo_ = (a === 2 ? lo[a] : lo[a]) + m, hi_ = hi[a] - m;
        if (f.p[a] < lo_) des[a] += (lo_ - f.p[a]) * 260;
        if (f.p[a] > hi_) des[a] -= (f.p[a] - hi_) * 260;
      }
      if (f.p[2] > 0.40) des[2] -= (f.p[2] - 0.40) * 600;
      // surfaces: keep 3 cm in front of whatever the plate shows behind (rock, plants, sand)
      const s = this.surfaceAt(f.p);
      if (s.surf < Infinity) {
        const gap = s.surf - s.f;
        if (gap < 0.03) {
          const w = (0.03 - gap) * 120;
          des[0] -= F[0] * w + (f.p[0] - bx) * w * 6; des[1] -= F[1] * w + (f.p[1] - by) * w * 6; des[2] -= F[2] * w;
          if (gap < 0) { for (let a = 0; a < 3; a++) f.p[a] -= F[a] * Math.min(-gap, 0.01) * dt * 4; }
        }
      }
      // turn toward the desired direction at a fish's turn rate, then swim along the heading
      let dyaw = Math.atan2(des[1], des[0]) - f.yaw; dyaw = Math.atan2(Math.sin(dyaw), Math.cos(dyaw));
      let dpit = Math.atan2(des[2], Math.hypot(des[0], des[1])) - f.pitch;
      let maxTurn = 3.8;                                             // 220 deg/s (ember README)
      if (f.dart > 0) {                                              // the C-start: a fast turn and a burst
        const dd = f.dartDir; dyaw = Math.atan2(dd[1], dd[0]) - f.yaw; dyaw = Math.atan2(Math.sin(dyaw), Math.cos(dyaw));
        dpit = Math.atan2(dd[2], Math.hypot(dd[0], dd[1])) - f.pitch;
        maxTurn = 14; want = 5.0 * Ls; f.dart -= dt;
      }
      const turn = Math.max(-maxTurn * dt, Math.min(maxTurn * dt, dyaw * Math.min(1, 6 * dt)));
      f.yawRate = turn / Math.max(dt, 1e-4);
      f.yaw += turn;
      f.pitch += Math.max(-1.5 * dt, Math.min(1.5 * dt, dpit * 3 * dt));
      f.pitch = Math.max(-0.45, Math.min(0.45, f.pitch));
      // burst and coast: thrust comes in beats; a coasting fish slows
      f.burstT -= dt;
      let thrust = 0;
      if (f.burstT <= 0) { f.burstT = 0.7 + this.r() * 1.3; f.kick = 0.25 + this.r() * 0.2; }
      if (f.kick > 0) { f.kick -= dt; thrust = 1; }
      const target = want * (thrust ? 1.35 : 0.8);
      const acc = target > f.speed ? (f.dart > 0 ? 1.2 : 0.06) : 0.035;
      f.speed += Math.max(-acc * dt, Math.min(acc * dt, target - f.speed));
      if (f.regroup > 0) f.regroup -= dt;
      const ch = Math.cos(f.pitch);
      f.p[0] += Math.cos(f.yaw) * ch * f.speed * dt;
      f.p[1] += Math.sin(f.yaw) * ch * f.speed * dt;
      f.p[2] += Math.sin(f.pitch) * f.speed * dt;
      // the body: tail-beat frequency from speed (Bainbridge), amplitude rising with speed and thrust
      const U = f.speed / Ls;
      const fr = Math.max(1.6, Math.min(7, (4 * U + 4) / 3)) * (thrust || f.dart > 0 ? 1 : 0.6);
      f.phase += 6.2832 * fr * dt;
      const ampT = Math.min(1, 0.15 + 0.3 * U + (thrust ? 0.25 : 0) + (f.dart > 0 ? 0.6 : 0));
      f.amp += (ampT - f.amp) * Math.min(1, 8 * dt);
      const bT = Math.max(-1, Math.min(1, f.yawRate / 3.8));
      f.bendS += (bT - f.bendS) * Math.min(1, 10 * dt);
      f.bank += (-0.25 * bT - f.bank) * Math.min(1, 4 * dt);
    }
  }

  write(meshes) {
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(0, 0, 0, 'ZYX'), s = new THREE.Vector3(), p = new THREE.Vector3();
    const w = meshes.inst.aWave.array;
    this.fish.forEach((f, i) => {
      e.set(f.bank, -f.pitch, f.yaw, 'ZYX');
      q.setFromEuler(e); s.setScalar(f.size); p.set(...f.p);
      m.compose(p, q, s);
      meshes.meshBody.setMatrixAt(i, m);
      w[4 * i] = f.phase; w[4 * i + 1] = f.amp; w[4 * i + 2] = f.bendS * 1.6; w[4 * i + 3] = f.tint;
    });
    meshes.meshBody.instanceMatrix.needsUpdate = true;
    meshes.inst.aWave.needsUpdate = true;
  }
}
