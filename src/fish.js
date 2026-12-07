// (Copied from the front-only page; the fish are hidden by the tank's depth (uSceneDepth).)
// Ten ember tetras: the film's fish mesh (assets/ember.json) with a rounded body section (about 0.44 as wide as deep
// at its widest, a thin tail stalk, domed eyes; the fins thin sheets), drawn instanced, the
// body wave and turning bend in the vertex shader, lit by the one lamp, hazed by the beam in front of them and graded
// like the plate. Idle, they swim the reference clip's own shoal (assets/shoal.json: the film's baked 240-frame plan,
// replayed in time). Food or a tap hands them to a small steering model (burst and coast, the beam, the plate's
// surfaces, food, the dart); when that is over each fish swims back to where its plan has got to and blends into it.
import * as THREE from 'three';
import { LIGHT_GLSL } from './light.js';
import { FISH3D_GLSL } from './tank.js';

const N = 10;
const TL = 0.021;                      // total length (m); standard length 16.5 mm
const SLm = 0.0165;
export const LOOK = { pow: 0.38, pale: 0.6, haze: 0.2, fill: 5.5, light: 6.0, alpha: 0.9, wrap: [-0.35, 0.60, 0.06], blue: 0.5, satMin: 0.40, orange: [1.0, 0.70, 0.42],
  // the body's own pattern and shading: x dense pigment on the back and tail stalk, y the abdomen's see-through share,
  // z its paleness, w the back's allowed paleness (how far under satMin the lit back may go)
  body: [0.25, 0.60, 0.10, 0.10],
  // x the lamp's light through thin flesh and fins from behind, y the gill cover's sheen, z the iris ring's sheen,
  // w the colour depth that varies from fish to fish
  detail: [0.5, 0.15, 0.004, 0.12],
  cream: [1.0, 0.92, 0.68],         // the lit band's own pale (the clip's 254, 238, 185 at its brightest), under the floor
  deep: [1.0, 0.56, 0.22],          // and the shaded fish's deep orange (the clip's 135, 84, 40 out of the beam)
  // the floor's x brightness under which it turns deep, y (no longer used: the band below sets the cream), z how far it
  // rises in shade
  floor: [1.0, 0.6, 0.40],
  // the side's bands: x the flank's extra saturation floor, y the flank's brightness, z the narrow highlight's centre
  // height on the body, w the darkening at the outline (a crisp edge, not a soft fade)
  band: [0.22, 1.08, 0.66, 0.45],
  flank: [1.0, 0.60, 0.30, 1.0] };  // the flank's deep orange in the light; w how far the lit band rises toward full brightness

export function makeFishMeshes(fishJson, U) {
  U.FISH = { value: new THREE.Vector4(LOOK.pow, LOOK.pale, LOOK.haze, LOOK.fill) }; U.FISH_E = { value: LOOK.light }; U.FISH_WRAP = { value: new THREE.Vector3(...LOOK.wrap) }; U.FISH_T = { value: new THREE.Vector4(...LOOK.orange, LOOK.satMin) };
  U.FISH_B = { value: new THREE.Vector4(...LOOK.body) }; U.FISH_D = { value: new THREE.Vector4(...LOOK.detail) }; U.FISH_C = { value: new THREE.Vector3(...LOOK.cream) }; U.FISH_X = { value: new THREE.Vector4(LOOK.blue, ...LOOK.floor) }; U.FISH_K = { value: new THREE.Vector3(...LOOK.deep) };
  U.FISH_G = { value: new THREE.Vector4(...LOOK.band) }; U.FISH_F = { value: new THREE.Vector4(...LOOK.flank) };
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
  // body: (height on the body ring, 0 belly .. 1 back; 0); fins: (base .. edge, fin code + 0.9 leading edge); eyes: the disc
  base.setAttribute('aQ', new THREE.Float32BufferAttribute(fishJson.q, 2));
  base.setIndex(I);
  base.computeVertexNormals();
  const inst = {
    aWave: new THREE.InstancedBufferAttribute(new Float32Array(N * 4), 4),   // phase, amplitude, bend, tint
  };
  inst.aWave.setUsage(THREE.DynamicDrawUsage);
  function geoWith(tris) {
    const g = new THREE.BufferGeometry();
    for (const k of ['position', 'normal', 'aCol', 'aS', 'aPart', 'aQ']) g.setAttribute(k, base.getAttribute(k));
    g.setIndex(tris);
    g.setAttribute('aWave', inst.aWave);
    return g;
  }
  const vert = /* glsl */`
    attribute vec4 aCol; attribute float aS; attribute float aPart; attribute vec4 aWave; attribute vec2 aQ;
    varying vec3 vP; varying vec3 vN; varying vec4 vCol; varying float vPart; varying float vTint;
    varying vec2 vQ; varying float vS; varying float vVar;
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
      vCol = aCol; vPart = aPart; vTint = aWave.w; vQ = aQ; vS = s;
      vVar = fract(sin(float(gl_InstanceID) * 12.9898 + 4.1) * 43758.5453) * 2.0 - 1.0;   // each fish's own colour depth
      gl_Position = projectionMatrix * viewMatrix * wp;
    }`;
  // look constants, fitted to the clip by: x pow toward pale, y its share, z haze wash, w shade fill
  const frag = (isFin) => /* glsl */`
    ${LIGHT_GLSL}
    ${FISH3D_GLSL}
    uniform vec4 FISH; uniform float FISH_E;
    const float FISH_A = ${LOOK.alpha.toFixed(3)};
    uniform vec3 FISH_WRAP; uniform vec4 FISH_T; uniform vec4 FISH_B; uniform vec4 FISH_D; uniform vec3 FISH_C; uniform vec4 FISH_X; uniform vec3 FISH_K; uniform vec4 FISH_G; uniform vec4 FISH_F;
    varying vec3 vP; varying vec3 vN; varying vec4 vCol; varying float vPart; varying float vTint;
    varying vec2 vQ; varying float vS; varying float vVar;
    void main() {
      if (gl_FragCoord.z > texture2D(uSceneDepth, gl_FragCoord.xy / uRes).r + 1e-6) discard;   // behind the tank
      vec3 N = normalize(vN); vec3 V = normalize(uEye - vP);
      if (dot(N, V) < 0.0) N = -N;
      // the 3D lamp: its shadow (the fern and the rim shade fish that swim under them) and the water's loss on the way down
      vec3 Ld; vec3 E = lampIrr(vP, Ld) * FISH_E * lampVis3(vP) * lampT3(vP);
      float ndl = dot(N, Ld);
      float nv = max(dot(N, V), 0.0);
      bool eye = vPart > 4.5;
      float h = vQ.x, s = vS;
      // the body's pattern: denser orange-red along the back and on the tail stalk; the abdomen thin and see-through
      float dense = isFin(0.0) * max(smoothstep(0.60, 0.92, h), smoothstep(0.72, 0.94, s));
      float belly = isFin(0.0) * (1.0 - smoothstep(0.12, 0.50, h)) * smoothstep(0.12, 0.22, s) * (1.0 - smoothstep(0.52, 0.70, s));
      float code = floor(vQ.y + 0.01), lead = clamp(fract(vQ.y + 0.01) / 0.9, 0.0, 1.0);
      vec3 alb = vCol.rgb;
      if (${isFin ? 'true' : 'false'}) {
        // fins: clear sheets, the film's fin orange at their bases fading to clear; the dorsal's leading edge darker
        alb = mix(vec3(0.88, 0.42, 0.12), vec3(0.90, 0.62, 0.40), smoothstep(0.2, 0.9, h));
        if (code > 3.5 && code < 4.5) alb = mix(vec3(0.86, 0.32, 0.08), vec3(0.90, 0.55, 0.32), smoothstep(0.35, 1.0, h));
        alb = mix(alb, vec3(0.30, 0.07, 0.03), lead * step(code, 1.5));
      } else if (!eye) {
        alb = mix(alb, vec3(0.80, 0.19, 0.03), FISH_B.x * dense);
        alb = mix(alb, vec3(0.94, 0.74, 0.52), FISH_B.z * belly);
      }
      alb *= vec3(1.0, vTint, vTint > 0.945 ? 0.85 : 0.75);
      // the clip's fish are paler than the film model's fifth-pass orange: pale apricot in the light, dull brown-orange
      // in shade; denser where the pigment is (and a little from fish to fish)
      float share = FISH.y * (1.0 - 0.35 * dense) * (1.0 - FISH_D.w * vVar);
      alb = mix(alb, pow(alb, vec3(FISH.x)), clamp(share, 0.0, 1.0));
      alb.b = max(alb.b, alb.g * FISH_X.x);       // the clip's fish are apricot, not pure orange: a little blue in the body
      // lit from above: a soft step over the turn of the rounded back; the upper body takes the lamp, the flank turns
      // away from it and the belly is in the body's own shade
      float wrap = 1.15 * smoothstep(FISH_WRAP.x, FISH_WRAP.y, ndl);
      float through = FISH_WRAP.z * vCol.a;  // light through the clear flesh, any side
      // the lamp behind a thin part (tail stalk, fins): its light comes through toward the eye
      float thin = ${isFin ? '1.0' : 'smoothstep(0.80, 1.0, s) * 0.5 + belly * 0.3'};
      through += FISH_D.x * thin * max(-ndl, 0.0);
      vec3 amb = vec3(0.012, 0.016, 0.013) * FISH.w;
      vec3 col = alb * (E * (wrap + through * alb) / PI + amb);
      vec3 Hh = normalize(Ld + V);
      if (!${isFin ? 'true' : 'false'} && !eye) {
        // the gill cover's small, soft sheen
        float oper = smoothstep(0.15, 0.19, s) * (1.0 - smoothstep(0.24, 0.29, s)) * smoothstep(0.25, 0.40, h) * (1.0 - smoothstep(0.62, 0.78, h));
        col += E / PI * FISH_D.y * oper * pow(max(dot(N, Hh), 0.0), 3.0) * vec3(1.0, 0.92, 0.78);
      }
      if (eye) {
        // the eye: a dark pupil, a lighter ring, the upper iris orange-red (the lamp is strong: these albedos are low so that
        // the eye stays darker than the body after the grade)
        float r = length(vQ);
        vec3 ea = mix(vec3(0.030, 0.026, 0.018), vec3(0.060, 0.018, 0.005), smoothstep(-0.05, 0.30, vQ.y));
        ea = mix(vec3(0.002, 0.0017, 0.0017), ea, smoothstep(0.42, 0.52, r));
        ea = mix(ea, vec3(0.010, 0.006, 0.004), smoothstep(0.82, 0.98, r));
        float ring = smoothstep(0.42, 0.52, r) * (1.0 - smoothstep(0.72, 0.86, r)) * (1.0 - 0.7 * smoothstep(-0.05, 0.30, vQ.y));
        // (no sharp highlight: the eye is a pixel or two, and a glint there would flicker as the fish swims)
        col = ea * (E * (0.20 + 0.35 * max(ndl, 0.0)) / PI + amb) + E / PI * FISH_D.z * ring * vec3(0.9, 0.78, 0.55);
      }
      // the beam's haze between the eye and the fish washes it toward the beam's cool white
      col += hazeTo(vP) * FISH.z;
      vec3 disp = gradeLin(col, liftAt(vP));
      // never paler than the clip's fish: what falls under the floor goes to orange at the same peak (fitted so that,
      // after the water and the grain, the fish in the beam read as the clip's 204, 168, 118)
      float mx = max(max(disp.r, disp.g), disp.b), sat = (mx - min(min(disp.r, disp.g), disp.b)) / max(mx, 1e-4);
      // only a narrow band along the lit back and a thin belly line go to the clip's cream-yellow (never to white);
      // the flank between them is a deeper, more saturated orange, a little darker than the band
      float band = isFin(0.0) * smoothstep(FISH_G.z - 0.09, FISH_G.z - 0.02, h) * (1.0 - smoothstep(FISH_G.z + 0.06, FISH_G.z + 0.13, h));
      float bline = isFin(0.0) * (1.0 - smoothstep(0.06, 0.16, h)) * 0.6;
      float backL = max(band, bline) * 0.8;
      // out of the lamp's light the floor is higher and deeper: a dim fish is a deep orange, not a grey-brown
      float eL = dot(E, vec3(0.2126, 0.7152, 0.0722)) / FISH_E;
      float darkL = 1.0 - smoothstep(0.3, 2.0, eL) * smoothstep(FISH_X.y - 0.3, FISH_X.y, mx);
      float flank = isFin(0.0) * (1.0 - backL / 0.8) * (1.0 - darkL);
      float smin = FISH_T.a - FISH_B.w * backL + FISH_X.w * darkL + FISH_G.x * flank;
      vec3 tgt = mix(mix(mix(FISH_T.rgb, FISH_F.rgb, flank), FISH_C, backL), FISH_K, darkL);
      if (!eye) disp = mix(disp, mx * mix(1.0, FISH_G.y, flank) * tgt, smoothstep(smin + 0.12, smin, sat));
      // the band takes the lamp: where it is lit it rises toward full brightness (still cream, never white)
      if (!eye) disp = mix(disp, FISH_C, FISH_F.w * band * smoothstep(0.45, 0.85, mx) * (1.0 - darkL));
      // the outline darkens a little as the side turns away (crisper against the water than a soft fade)
      if (!eye) disp *= mix(1.0 - FISH_G.w, 1.0, smoothstep(0.08, 0.45, nv));
      // see-through, soft at the outline: the silhouette fades over the last part of the curve
      float edge = smoothstep(0.0, 0.22, nv);
      ${isFin
    ? `float a = (code > 4.5 ? 0.16 : 0.42) * (1.0 - 0.75 * smoothstep(0.1, 1.0, h)) + 0.35 * lead * step(code, 1.5);
      a *= (0.55 + 0.45 * smoothstep(0.05, 0.6, length(E) * 0.05)) * edge; gl_FragColor = vec4(disp, a);`
    : 'gl_FragColor = vec4(disp, FISH_A * (1.0 - FISH_B.y * belly) * edge);'}
    }`.replace(/isFin\(0\.0\)/g, isFin ? '0.0' : '1.0');
  const matBody = new THREE.ShaderMaterial({ uniforms: U, vertexShader: vert, fragmentShader: frag(false), transparent: true });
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
  constructor(cam, surfaceAt, motion, plan) {
    this.cam = cam; this.surfaceAt = surfaceAt; this.motion = motion; this.plan = plan;
    this.pt = 0;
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
        mode: 'plan', w: 1, calm: 0, bendV: 0,
      });
      const pf = plan.fish[i];
      this.fish[i].size = pf.scale;
      this.fish[i].tint = pf.tint;
    }
    this.fish.forEach((f, i) => this.applyPlan(f, i, 1));
    this.flakes = [];
    this.t = 0;
  }

  // the plan at time t (s): linear between its 24 fps frames; yaw carries its whole turns from loop to loop
  sample(i, t) {
    const P = this.plan.P, S = this.plan.stride, pf = this.plan.fish[i], a = pf.f;
    const fl = t * this.plan.fps, k0 = Math.floor(fl), u = fl - k0;
    const loop = Math.floor(k0 / P), k = k0 - loop * P, k1 = k + 1;
    const o = new Array(9);
    for (let c = 0; c < 9; c++) {
      const v0 = a[k * S + c];
      let v1 = k1 < P ? a[k1 * S + c] : a[c];
      if (c === 3 && k1 >= P) v1 += pf.yaw_off;
      o[c] = v0 + (v1 - v0) * u;
    }
    o[3] += loop * pf.yaw_off;
    return o;
  }

  applyPlan(f, i, w) {
    const o = this.sample(i, this.pt);
    const amp = Math.hypot(o[6], o[7]), ph = Math.atan2(-o[7], o[6]);
    if (w >= 1) {
      const dt = 1 / 24, o2 = this.sample(i, this.pt + dt);
      f.speed = Math.hypot(o2[0] - o[0], o2[1] - o[1], o2[2] - o[2]) / dt;
      f.p = [o[0], o[1], o[2]]; f.yaw = o[3]; f.pitch = o[4]; f.bank = o[5];
      f.amp = amp; f.phase = ph; f.bendV = o[8];
      return;
    }
    const e = w * w * (3 - 2 * w);           // blend the steering pose into the plan's
    for (let a = 0; a < 3; a++) f.p[a] += (o[a] - f.p[a]) * e;
    let dy = o[3] - f.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); f.yaw += dy * e;
    f.pitch += (o[4] - f.pitch) * e; f.bank += (o[5] - f.bank) * e;
    let dp = ph - f.phase; dp = Math.atan2(Math.sin(dp), Math.cos(dp)); f.phase += dp * e;
    f.amp += (amp - f.amp) * e; f.bendV += (o[8] - f.bendV) * e;
  }

  release(f) { if (f.mode !== 'free') { f.mode = 'free'; f.w = 0; f.calm = 0; f.yawRate = 0; f.bendS = f.bendV / 1.6; } }

  seek(t) {
    this.pt = t; this.flakes = [];
    this.fish.forEach((f, i) => { f.mode = 'plan'; f.w = 1; f.dart = 0; f.regroup = 0; f.react = 0; f.eatPause = 0; this.applyPlan(f, i, 1); });
  }

  beamXY(z) {           // the lamp axis at height z
    const t = (this.LP[2] - z) / -this.LD[2];
    return [this.LP[0] + this.LD[0] * t, this.LP[1] + this.LD[1] * t];
  }

  dropFood(x, y) {
    const r = this.r; const n = 5 + Math.floor(r() * 4);
    for (let k = 0; k < n; k++) {
      this.flakes.push({ // they appear just under the ceiling's growth (the surface itself is hidden above the frame), and sink
        p: [x + (r() - 0.5) * 0.014, y + (r() - 0.5) * 0.012, 0.372 - r() * 0.008], vz: -(0.006 + r() * 0.004),
        ph: r() * 6.28, size: 0.6 + r() * 0.6, rest: 0, alive: true, age: 0 });
    }
    for (const f of this.fish) { this.release(f); f.react = 0.25 + this.r() * 1.2; }
  }

  startle(P) {
    for (const f of this.fish) {
      const dx = f.p[0] - P[0], dy = f.p[1] - P[1], dz = f.p[2] - P[2];
      const d = Math.hypot(dx, dy, dz);
      if (d < 0.09) {
        this.release(f);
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
    this.t += dt; this.pt += dt;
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

    this.fish.forEach((f, i) => {
      if (f.mode === 'plan') { this.applyPlan(f, i, 1); return; }
      // free: once there is no food to chase and the dart is over, swim back to the plan, then blend into it
      if (!live.length && f.dart <= 0 && f.regroup <= 0 && f.eatPause <= 0) f.calm += dt; else f.calm = 0;
      if (f.mode === 'free' && f.calm > 1.5) f.mode = 'return';
      if (f.mode !== 'free' && (live.length || f.dart > 0)) { f.mode = 'free'; f.w = 0; }
      const Ls = TL * f.size;
      const des = v3();              // desired direction (unnormalised), and a desired speed in m/s
      let want = f.cruise * Ls;
      // wander: a slow, smooth per-fish heading noise, mostly level
      const t = this.t;
      des[0] += Math.cos(f.seed + t * 0.21) + 0.5 * Math.cos(f.seed * 2.3 + t * 0.47);
      // mostly across the tank, side-on to the glass, as the film's shoal crosses the light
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
      if (f.mode !== 'free') {                 // back to the plan: head for where it has got to
        const o = this.sample(i, this.pt);
        const dx = o[0] - f.p[0], dy = o[1] - f.p[1], dz = o[2] - f.p[2], d = Math.hypot(dx, dy, dz);
        const w = 5.0;
        des[0] += dx / (d + 1e-5) * w; des[1] += dy / (d + 1e-5) * w; des[2] += dz / (d + 1e-5) * w;
        want = Math.max(f.cruise * Ls, Math.min(3.0 * Ls, d * 1.5));
        if (d < 0.012 && f.mode === 'return') f.mode = 'blend';
      }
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
      f.bendV = f.bendS * 1.6;
      if (f.mode === 'blend') {
        f.w = Math.min(1, f.w + dt / 1.5);
        this.applyPlan(f, i, f.w);
        if (f.w >= 1) { f.mode = 'plan'; this.applyPlan(f, i, 1); }
      }
    });
  }

  write(meshes) {
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(0, 0, 0, 'ZYX'), s = new THREE.Vector3(), p = new THREE.Vector3();
    const w = meshes.inst.aWave.array;
    this.fish.forEach((f, i) => {
      e.set(f.bank, -f.pitch, f.yaw, 'ZYX');
      q.setFromEuler(e); s.setScalar(f.size); p.set(...f.p);
      m.compose(p, q, s);
      meshes.meshBody.setMatrixAt(i, m);
      w[4 * i] = f.phase; w[4 * i + 1] = f.amp; w[4 * i + 2] = f.bendV; w[4 * i + 3] = f.tint[1];
    });
    meshes.meshBody.instanceMatrix.needsUpdate = true;
    meshes.inst.aWave.needsUpdate = true;
  }
}
