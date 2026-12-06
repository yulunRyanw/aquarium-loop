// The still tank as real geometry: every surface of the film's scene with the film's one lamp stored on it.
// static: rock, sand, stones, roots, twigs and the plants, merged into one draw, light and colour per vertex;
// tufts: the moss tufts, grains, gravel and litter as instances of small prototypes, one stored light per tuft and
// six directional ratios (the light arriving from each side of the tuft), so each tuft is shaded across its form.
// What the water does to the lamp's light on its way down (loss in the haze and the plume, the moving ripple) is
// applied live here, so the stored light is the light without the water.
import * as THREE from 'three';

async function gunzip(url) {
  const r = await fetch(url); if (!r.ok) throw new Error(url + ' ' + r.status);
  const buf = await r.arrayBuffer();
  const b = new Uint8Array(buf, 0, 2);
  if (b[0] !== 0x1f || b[1] !== 0x8b) return buf;       // already decoded by the server
  return new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}
const TYPES = { int32: Int32Array, uint16: Uint16Array, int8: Int8Array, uint8: Uint8Array, uint32: Uint32Array, float32: Float32Array, float16: Uint16Array, int16: Int16Array };
function arrays(buf, meta) {
  const o = {};
  for (const [k, [off, dt, shape]] of Object.entries(meta.arrays)) {
    const n = shape.reduce((a, b) => a * b, 1);
    o[k] = new TYPES[dt](buf, off, n); o[k].dtype = dt; o[k].shape = shape;
  }
  return o;
}
function half(h) {
  const s = (h & 0x8000) ? -1 : 1, e = (h >> 10) & 0x1f, f = h & 0x3ff;
  if (e === 0) return s * Math.pow(2, -14) * (f / 1024);
  if (e === 31) return f ? NaN : s * Infinity;
  return s * Math.pow(2, e - 15) * (1 + f / 1024);
}

export async function loadTank(A, S) {
  const [sb, tb, pb] = await Promise.all([gunzip(A + S.static.file), gunzip(A + S.tufts.file), gunzip(A + S.protos.file)]);
  const st = arrays(sb, S.static), tu = arrays(tb, S.tufts), pr = arrays(pb, S.protos);
  const [b0, b1] = S.box; const [g0, g1] = S.rgbm;
  const rgbmScale = (e) => Math.pow(2, e * (g1 - g0) / 255 + g0);
  // planes (component-major); positions as per-plane wrapping deltas, triangles as deltas of the flat list
  const undelta16 = (a, n, k) => { const o = new Float32Array(n * k); for (let c = 0; c < k; c++) { let v = 0;
    for (let i = 0; i < n; i++) { v = (v + a[c * n + i]) & 65535; o[3 * i + c] = b0[c] + v / 65535 * (b1[c] - b0[c]); } } return o; };
  // ---- static
  const nv = S.static.verts;
  const pos = undelta16(st.pos, nv, 3);
  const lgt = new Float32Array(nv * 3), col = new Float32Array(nv * 4), ph = new Float32Array(nv), lbop = new Float32Array(nv * 2);
  const [lb0, lb1] = S.static.lb_range;
  for (let i = 0; i < nv; i++) {
    const m = rgbmScale(st.light[3 * nv + i]) / 255;
    for (let k = 0; k < 3; k++) lgt[3 * i + k] = st.light[k * nv + i] * m;
    for (let k = 0; k < 3; k++) { const c = st.col[k * nv + i] / 255; col[4 * i + k] = c * c; }
    col[4 * i + 3] = st.col[3 * nv + i] / 255 * S.static.sw_max;
    ph[i] = st.ph[i] / 255 * 6.2832;
    const q = st.lb[i]; lbop[2 * i] = q === 0 ? 0 : Math.pow(2, (q - 1) / 254 * (lb1 - lb0) + lb0);
    lbop[2 * i + 1] = st.op[i] / 255;
  }
  const tri = new Uint32Array(st.tri.length); { let v = 0; for (let i = 0; i < tri.length; i++) { v += st.tri[i]; tri[i] = v; } }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aLight', new THREE.BufferAttribute(lgt, 3));
  g.setAttribute('aCol', new THREE.BufferAttribute(col, 4));
  g.setAttribute('aPh', new THREE.BufferAttribute(ph, 1));
  g.setAttribute('aLbOp', new THREE.BufferAttribute(lbop, 2));
  g.setIndex(new THREE.BufferAttribute(tri, 1));
  // ---- prototypes and their instances (sorted by prototype)
  const P = S.protos, per = S.tufts.per_proto;
  const groups = [];
  let v0 = 0, t0 = 0, i0 = 0;
  const N = S.tufts.count;
  const iPos = new Float32Array(N * 3), iQuat = new Float32Array(N * 4), iScale = new Float32Array(N), iLight = new Float32Array(N * 4),
    iDp = new Float32Array(N * 3), iDn = new Float32Array(N * 3);
  iPos.set(undelta16(tu.pos, N, 3));
  for (let i = 0; i < N; i++) {
    let qn = 0; for (let k = 0; k < 4; k++) { iQuat[4 * i + k] = tu.quat[k * N + i] / 127; qn += iQuat[4 * i + k] ** 2; }
    qn = Math.sqrt(qn) || 1; for (let k = 0; k < 4; k++) iQuat[4 * i + k] /= qn;
    iScale[i] = half(tu.scale[i]);
    const m = rgbmScale(tu.light[3 * N + i]) / 255;
    for (let k = 0; k < 3; k++) iLight[4 * i + k] = tu.light[k * N + i] * m;
    const d = (k) => tu.dirs[k * N + i] / 255;
    let s = 0; for (let k = 0; k < 6; k++) s += d(k);
    iLight[4 * i + 3] = Math.max(s / 6, 1e-3);
    iDp[3 * i] = d(0); iDn[3 * i] = d(1); iDp[3 * i + 1] = d(2); iDn[3 * i + 1] = d(3); iDp[3 * i + 2] = d(4); iDn[3 * i + 2] = d(5);
  }
  for (let p = 0; p < P.names.length; p++) {
    const nvp = P.nv[p], ntp = P.nt[p], cnt = per[p];
    if (cnt > 0) {
      const gg = new THREE.InstancedBufferGeometry();
      const pp = new Float32Array(nvp * 3), nn = new Float32Array(nvp * 3), cc = new Float32Array(nvp * 3);
      for (let i = 0; i < nvp; i++) for (let k = 0; k < 3; k++) {
        pp[3 * i + k] = pr.pos[3 * (v0 + i) + k]; nn[3 * i + k] = pr.nrm[4 * (v0 + i) + k] / 127;
        const c = pr.col[4 * (v0 + i) + k] / 255; cc[3 * i + k] = c * c;
      }
      gg.setAttribute('position', new THREE.BufferAttribute(pp, 3));
      gg.setAttribute('normal', new THREE.BufferAttribute(nn, 3));
      gg.setAttribute('aAlb', new THREE.BufferAttribute(cc, 3));
      gg.setIndex(new THREE.BufferAttribute(new Uint16Array(pr.tri.subarray(3 * t0, 3 * (t0 + ntp))), 1));
      const sl = (a, w) => new THREE.InstancedBufferAttribute(a.slice(w * i0, w * (i0 + cnt)), w);
      gg.setAttribute('iPos', sl(iPos, 3)); gg.setAttribute('iQuat', sl(iQuat, 4)); gg.setAttribute('iScale', sl(iScale, 1));
      gg.setAttribute('iLight', sl(iLight, 4)); gg.setAttribute('iDp', sl(iDp, 3)); gg.setAttribute('iDn', sl(iDn, 3));
      gg.instanceCount = cnt;
      groups.push({ geo: gg, name: P.names[p], kind: P.kind[p], count: cnt, tris: ntp });
    }
    v0 += nvp; t0 += ntp; i0 += cnt;
  }
  return { staticGeo: g, groups };
}

// ---------------------------------------------------------------- the lamp and the water, in GLSL
// uniforms made by waterUniforms(); the density model is the film's water volume (scene.mat_water_volume) and the
// lamp the film's one spot (scene.build_lamp): core, shoulder and skirt, inverse square, the ripple gobo.
export function waterUniforms(S) {
  const L = S.lamp, H = S.haze, Pf = L.profile;
  const d = new THREE.Vector3(...L.dir).normalize();
  const td = new THREE.Vector3(1, 0.35, 0).addScaledVector(d, -new THREE.Vector3(1, 0.35, 0).dot(d)).normalize();
  const tb = new THREE.Vector3().crossVectors(d, td).normalize();
  return {
    uT: { value: 0 },
    uLP: { value: new THREE.Vector3(...L.pos) }, uLD: { value: d },
    uLB1: { value: new THREE.Vector3(1, 0, 0) }, uLB2: { value: new THREE.Vector3(0, 1, 0) },
    uGA: { value: td }, uGB: { value: tb },
    uLC: { value: new THREE.Vector3(...L.color) },
    uLProf: { value: new THREE.Vector4(Pf.core_deg * Math.PI / 180, Pf.shoulder_deg * Math.PI / 180, Pf.shoulder_w, Pf.skirt_w) },
    uLI: { value: L.energy / (4 * Math.PI) * S.beam_k },
    uShadow: { value: null }, uShadowW: { value: null }, uShTan: { value: 2.5 }, uPenK: { value: 0.35 },
    uHz: { value: new THREE.Vector4(H.haze, H.front, H.top, H.plume) },
    uHz2: { value: new THREE.Vector3(Math.tan(H.plume_deg * Math.PI / 180), H.g, 1.0) },
    uHzCol: { value: new THREE.Vector3(...H.color) }, uAbs: { value: new THREE.Vector3(...H.absorb) },
    uWater: { value: S.water }, uGoboAmp: { value: S.gobo_amp }, uMotion: { value: 1 }, uWispK: { value: 1 },
  };
}

export const WATER_GLSL = /* glsl */`
uniform float uT, uWater, uGoboAmp, uLI, uShTan, uMotion, uPenK, uWispK;
uniform vec3 uLP, uLD, uLB1, uLB2, uGA, uGB, uLC, uHzCol, uAbs, uHz2;
uniform vec4 uLProf, uHz;
uniform sampler2D uShadow, uShadowW;
const float PI_ = 3.14159265;
float hsh3(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float vnz(vec3 x) {
  vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hsh3(i), hsh3(i + vec3(1, 0, 0)), f.x), mix(hsh3(i + vec3(0, 1, 0)), hsh3(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(hsh3(i + vec3(0, 0, 1)), hsh3(i + vec3(1, 0, 1)), f.x), mix(hsh3(i + vec3(0, 1, 1)), hsh3(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
// the lamp's profile, c = cos of the angle off its axis
float lampProf(float c) {
  float th = acos(clamp(c, -1.0, 1.0));
  float a = th / uLProf.x, b = th / uLProf.y;
  return exp(-a * a) + uLProf.z * exp(-b * b) + uLProf.w * max(c, 0.0) * max(c, 0.0);
}
// the surface ripple breaking the light (as the front-only page's stand-in for the film's ripple_gobo), mean about 1
float gobo(vec3 P) {
  vec3 v = P - uLP; float t = max(dot(v, uLD), 0.01);
  vec2 q = vec2(dot(v, uGA), dot(v, uGB)) / t;
  float tt = uT * uMotion;
  float n1 = vnz(vec3(q * 16.0 + vec2(0.09 * 16.0 * tt, 0.0), 0.25 * tt));
  float n2 = vnz(vec3(q * 55.0 + vec2(0.09 * 55.0 * tt, 3.7), 0.40 * tt + 7.3));
  float n = 0.65 * smoothstep(0.30, 0.72, n1) + 0.35 * smoothstep(0.30, 0.72, n2);
  return clamp(1.0 + (n - 0.5) * 2.0 * uGoboAmp, 0.1, 2.0);
}
// the lamp's shadow (variance shadow map of the distance from the lamp, blurred: a soft edge, as the 2 cm lens gives)
float vsmVis(vec2 m, float d) {
  if (d <= m.x) return 1.0;
  float var = max(m.y - m.x * m.x, 2e-6);
  float p = var / (var + (d - m.x) * (d - m.x));
  return smoothstep(0.3, 1.0, p);       // less light bleeding
}
vec2 shadowUV(vec3 P, out float d) {
  vec3 v = P - uLP; float z = dot(v, uLD);
  d = length(v) - 0.004;
  if (z <= 0.002) return vec2(-1.0);    // behind the lamp
  return 0.5 + 0.5 * vec2(dot(v, uLB1), dot(v, uLB2)) / (z * uShTan);
}
bool offMap(vec2 uv) { return any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0))); }
float lampVis(vec3 P) {
  float d; vec2 uv = shadowUV(P, d);
  if (offMap(uv)) return 0.0;            // outside its map (beyond about 68 deg): no light
  return vsmVis(texture2D(uShadow, uv).rg, d);
}
// in the water: the shadow's edge widens with the distance behind whatever casts it (the 2 cm lens and the water's
// forward scatter). A second, wider-blurred map gives the mean depth of the casters around and the wide edge; the
// sharp and wide answers are mixed by how far behind the caster P lies. uPenK, the blur widths.
float lampVisSoft(vec3 P) {
  float d; vec2 uv = shadowUV(P, d);
  if (offMap(uv)) return 0.0;
  vec2 mw = texture2D(uShadowW, uv).rg;
  float pen = clamp((d - mw.x) / max(mw.x, 0.02), 0.0, 4.0);
  return mix(vsmVis(texture2D(uShadow, uv).rg, d), vsmVis(mw, d), smoothstep(0.0, uPenK, pen));
}
float plumeG(vec3 P) {
  vec3 v = P - uLP; float t = dot(v, uLD);
  float perp = length(v - uLD * t);
  float q = perp / (max(t, 0.01) * uHz2.x);
  return exp(-q * q);
}
float topF(float z) { return 1.0 - (1.0 - uHz.z) * smoothstep(uWater - 0.09, uWater - 0.02, z); }
// the haze density (scattering per metre), as the film's water volume; wisp: the plume's static noise
float hazeDens(vec3 P, bool wisp) {
  float fr = uHz.y + (1.0 - uHz.y) * smoothstep(0.03, 0.15, P.y);
  float w = wisp ? mix(1.0, 0.5 + vnz(P * 22.0), uWispK) : 1.0;
  return uHz.x * fr * topF(P.z) * (1.0 + uHz.w * plumeG(P) * w);
}
// what is left of the lamp's light after the water between the surface and P (absorption, and the haze and the
// plume scattering it away). Along a ray from the lamp the plume's profile is constant (it is a cone about the lamp).
vec3 lampT(vec3 P) {
  if (P.z >= uWater) return vec3(1.0);
  vec3 rd = normalize(P - uLP);
  float cz = max(-rd.z, 0.15);
  float L = (uWater - P.z) / cz;
  float ti = 0.0;                           // the integral of topF from P.z to the surface
  for (int i = 0; i < 4; i++) { float z = mix(P.z, uWater, (float(i) + 0.5) / 4.0); ti += topF(z); }
  ti *= (uWater - P.z) / 4.0 / cz;
  float hz = uHz.x * (1.0 + uHz.w * plumeG(P));
  return exp(-(uAbs * L + uHzCol * hz * ti));
}
// the live part of the light on a stored surface: the water's loss, and the ripple where the lamp reaches it
vec3 surfLive(vec3 P) {
  float vis = lampVis(P);
  return lampT(P) * (1.0 + (gobo(P) - 1.0) * vis);
}
`;

// for the copied fish (whose own GLSL, light.js, has the lamp and the haze under other names): the 3D lamp's shadow
// and the water's loss on the way down, with uniforms of their own (fishUniforms)
export function fishUniforms(WU) {
  return { u3Shadow: WU.uShadow, u3LB1: WU.uLB1, u3LB2: WU.uLB2, u3ShTan: WU.uShTan, u3Water: WU.uWater, u3Abs: WU.uAbs };
}
export const FISH3D_GLSL = /* glsl */`
uniform sampler2D u3Shadow; uniform vec3 u3LB1, u3LB2, u3Abs; uniform float u3ShTan, u3Water;
float lampVis3(vec3 P) {
  vec3 v = P - uLampPos; float z = dot(v, uLampDir);
  if (z <= 0.002) return 0.0;
  vec2 uv = 0.5 + 0.5 * vec2(dot(v, u3LB1), dot(v, u3LB2)) / (z * u3ShTan);
  if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) return 0.0;
  vec2 m = texture2D(u3Shadow, uv).rg; float d = length(v) - 0.004;
  if (d <= m.x) return 1.0;
  float var = max(m.y - m.x * m.x, 2e-6); float p = var / (var + (d - m.x) * (d - m.x));
  return smoothstep(0.3, 1.0, p);
}
vec3 lampT3(vec3 P) {
  if (P.z >= u3Water) return vec3(1.0);
  vec3 rd = normalize(P - uLampPos); float cz = max(-rd.z, 0.15);
  float L = (u3Water - P.z) / cz;
  vec3 v = P - uLampPos; float t = dot(v, uLampDir); float q = length(v - uLampDir * t) / (max(t, 0.01) * uHazeX.x);
  float hz = uHaze.x * (1.0 + uHaze.w * exp(-q * q));
  float ti = 0.0;
  for (int i = 0; i < 4; i++) { float z = mix(P.z, u3Water, (float(i) + 0.5) / 4.0); ti += 1.0 - (1.0 - uHaze.z) * smoothstep(u3Water - 0.09, u3Water - 0.02, z); }
  ti *= (u3Water - P.z) / 4.0 / cz;
  return exp(-(u3Abs * L + uHazeCol * hz * ti));
}
`;

const STATIC_VS = /* glsl */`
uniform float uSwT, uSwOn;
attribute vec3 aLight; attribute vec4 aCol; attribute float aPh; attribute vec2 aLbOp;
varying vec3 vP; varying vec3 vR; varying vec3 vL; varying vec3 vA; varying vec2 vLbOp;
void main() {
  vec3 p = position; vR = position;
  float w = aCol.w;
  if (w > 0.0 && uSwOn > 0.5) {       // the film's sway (assets/plants common.sway), from the same per-vertex amplitude and phase
    float ph = aPh + (p.x + p.y * 0.7) * 40.0;
    float h1 = sin(uSwT + ph), h2 = sin(2.0 * uSwT + 1.7 * ph), c1 = cos(uSwT + 1.3 * ph);
    p += w * vec3(0.75 * h1 + 0.25 * h2, 0.6 * c1, 0.15 * h2);
  }
  vP = p; vL = aLight; vA = aCol.rgb; vLbOp = aLbOp;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;
const TUFT_VS = /* glsl */`
attribute vec3 aAlb; attribute vec3 iPos; attribute vec4 iQuat; attribute float iScale; attribute vec4 iLight; attribute vec3 iDp; attribute vec3 iDn;
varying vec3 vP; varying vec3 vR; varying vec3 vL; varying vec3 vA; varying vec2 vLbOp;
vec3 qrot(vec4 q, vec3 v) { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
void main() {
  vec3 p = iPos + qrot(iQuat, position * iScale);
  vec3 n = normalize(normal); vec3 w = n * n;
  // the six stored directions, blended by the local normal (an ambient cube per tuft)
  float r = w.x * (n.x > 0.0 ? iDp.x : iDn.x) + w.y * (n.y > 0.0 ? iDp.y : iDn.y) + w.z * (n.z > 0.0 ? iDp.z : iDn.z);
  vP = p; vR = p; vL = iLight.rgb * (r / iLight.a); vA = aAlb; vLbOp = vec2(1.0);
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;
// What the film's camera saw: the film's own still (surfaces lit by the one lamp, no water) projected from that camera
// onto every surface it saw, so the sand, stones, rock and moss carry the film's own shading. Where the film's camera
// saw nothing (hidden behind something nearer in its depth map, or outside its frame) the stored vertex light stands
// in: the light leaving the side the normal points to; seen from behind, a thin leaf shows its other side's (x: that
// light over this side's), a solid's open edge its dark inside (x = 0). y: coverage, for the see-through strands.
// granular noise: cells of 1/k metres, each its own brightness, softened at the edges
const GRAIN_GLSL = /* glsl */`
float hs2(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float grains(vec2 q, float k) { vec2 x = q * k, i = floor(x), f = fract(x);
  float e = smoothstep(0.0, 0.25, min(min(f.x, f.y), min(1.0 - f.x, 1.0 - f.y)));
  return hs2(i) * (0.45 + 0.55 * e); }`;
const SURF_FS = /* glsl */`
${WATER_GLSL}
uniform sampler2D uStill, uFilmZ; uniform vec3 uFE, uFR, uFU, uFF; uniform vec2 uFT, uStillRange; uniform float uUseStill, uStillK, uLeanW;
uniform vec3 uClipLo, uClipHi; uniform sampler2D uTopMap, uTopZ; uniform vec2 uTopX; uniform float uCutOn;
varying vec3 vP; varying vec3 vR; varying vec3 vL; varying vec3 vA; varying vec2 vLbOp;
${GRAIN_GLSL}
// The substrate pressed against the front pane (the set's own front face of the ground, below the film's frame): a
// layer of dark soil under pale sand, lit only by the light that soaks down from the lit ground just behind the glass
// (uTopMap: its light along x, and its height), fading over the first centimetre.
vec3 cutFace(vec3 R) {
  vec2 tu = vec2((R.x - uTopX.x) / (uTopX.y - uTopX.x), 0.5);
  vec4 tp = vec4(texture2D(uTopMap, tu).rgb, texture2D(uTopZ, tu).z);
  float dz = max(min(tp.a, 0.034) - R.z, 0.0);
  float soil = 0.010 + 0.003 * vnz(vec3(R.x * 140.0, 1.7, 0.0)) + 0.0015 * vnz(vec3(R.x * 600.0, 4.2, 0.0));
  float g = grains(R.xz, 2600.0), p = grains(R.xz + 3.1, 700.0);
  vec3 alb = R.z < soil ? vec3(0.09, 0.075, 0.06) * (0.5 + g) : vec3(1.0, 0.94, 0.80) * (0.55 + 0.6 * g) * (0.75 + 0.5 * p);
  // the light behind, over the sand's own colour there, soaking down
  return tp.rgb * alb * exp(-dz / 0.012) * smoothstep(-0.001, 0.0005, tp.a - R.z);
}
void main() {
  // the tank's panes: what lies outside them is not drawn
  if (any(lessThan(vR, uClipLo)) || any(greaterThan(vR, uClipHi))) discard;
  vec3 c = vL * (gl_FrontFacing ? 1.0 : vLbOp.x) * vA; float op = vLbOp.y; bool seen = false;
  vec3 d = vR - uFE; float z = dot(d, uFF);
  if (uUseStill > 0.5 && z > 0.02) {
    vec2 q = vec2(dot(d, uFR), dot(d, uFU)) / (z * uFT);
    if (abs(q.x) < 1.0 && abs(q.y) < 1.0) {
      // the farthest of the 3 x 3 nearest depths: the sway moves a leaf a little off where the film's camera saw it
      vec2 zu = 0.5 + 0.5 * q, zp = 1.0 / vec2(textureSize(uFilmZ, 0)); float zm = 0.0, z0 = 1e9;
      for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) { float t = texture2D(uFilmZ, zu + vec2(float(i), float(j)) * zp).r; zm = max(zm, t); z0 = t > 0.0 ? min(z0, t) : z0; }
      vec3 v = texture2D(uStill, vec2(0.5 + 0.5 * q.x, 0.5 - 0.5 * q.y)).rgb;
      vec3 sc = uStillK * max(exp2(v * (uStillRange.y - uStillRange.x) + uStillRange.x) - exp2(uStillRange.x), 0.0);
      if (z0 > 1e8) {
        // the film's camera saw nothing here (the gap between leaflets at rest): a leaf the sway brings in keeps
        // its stored light
      } else if (z <= zm + 0.02 + 0.05 * z) {
        c = sc; op = 1.0; seen = true;   // the still already holds a strand's share over what is behind it
      } else if (uLeanW < 1.0) {
        // hidden from the film's camera behind something nearer (most often a fern leaflet, which the page's lighter
        // mesh draws thinner than the film's): seen from the film's place, the film's picture is still the answer
        c = mix(sc, c, uLeanW); seen = uLeanW < 0.5;
      }
    }
  }
  // the still holds the lamp's light as the film's camera saw it: only the water's loss on the way down is added
  // (the bake has neither); the moving dapple goes on the stored light only
  vec3 o = c * (seen ? lampT(vP) : surfLive(vP));
  if (uCutOn > 0.5 && !seen && vR.y < 0.0012 && vR.z < 0.045) o = cutFace(vR);
  gl_FragColor = vec4(o == o ? clamp(o, 0.0, 64.0) : vec3(0.0), op);   // a stray tuft's stored light can be out of range
}`;
// depth pictures: uDepthMode 0, the distance from the lamp (its variance shadow map; see-through strands cast a share
// of a shadow); 1, the depth along the film camera's axis (strands under half covering do not hide what is behind);
// 2, the surface's place
const DEPTH_FS = /* glsl */`
uniform vec3 uLP, uFE, uFF, uClipLo, uClipHi; uniform float uDepthMode;
varying vec3 vP; varying vec3 vR; varying vec3 vL; varying vec3 vA; varying vec2 vLbOp;
float hc(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
void main() {
  if (any(lessThan(vR, uClipLo)) || any(greaterThan(vR, uClipHi))) discard;
  if (uDepthMode > 1.5) { if (vLbOp.y < 0.5) discard; gl_FragColor = vec4(vR, 1.0); return; }   // where the surface is
  if (uDepthMode > 0.5) { if (vLbOp.y < 0.5) discard; gl_FragColor = vec4(dot(vR - uFE, uFF), 0.0, 0.0, 1.0); return; }
  if (hc(gl_FragCoord.xy) > vLbOp.y) discard; float d = length(vP - uLP); gl_FragColor = vec4(d, d * d, 0.0, 1.0);
}`;

export function makeTankMeshes(T, WU) {
  const swU = { uSwT: { value: 0 }, uSwOn: { value: 1 }, uDepthMode: { value: 0 }, uStill: { value: null }, uFilmZ: { value: null }, uUseStill: { value: 0 },
    uFE: { value: new THREE.Vector3() }, uFR: { value: new THREE.Vector3() }, uFU: { value: new THREE.Vector3() }, uFF: { value: new THREE.Vector3() },
    uFT: { value: new THREE.Vector2() }, uStillRange: { value: new THREE.Vector2(-14, 3) }, uStillK: { value: 1 }, uLeanW: { value: 0 },
    uClipLo: { value: new THREE.Vector3(-1, -1, -1) }, uClipHi: { value: new THREE.Vector3(2, 2, 2) },
    uTopMap: { value: null }, uTopZ: { value: null }, uTopX: { value: new THREE.Vector2(0, 1) }, uCutOn: { value: 0 } };
  const U = Object.assign({}, WU, swU);
  const mk = (vs, fs) => new THREE.ShaderMaterial({ uniforms: U, vertexShader: vs, fragmentShader: fs, side: THREE.DoubleSide, alphaToCoverage: fs === SURF_FS });
  const matS = mk(STATIC_VS, SURF_FS), depS = mk(STATIC_VS, DEPTH_FS);
  const matT = mk(TUFT_VS, SURF_FS), depT = mk(TUFT_VS, DEPTH_FS);
  const group = new THREE.Group();
  const stat = new THREE.Mesh(T.staticGeo, matS); stat.frustumCulled = false;
  stat.userData = { mat: matS, dep: depS };
  group.add(stat);
  for (const gr of T.groups) {
    const m = new THREE.Mesh(gr.geo, matT); m.frustumCulled = false; m.userData = { mat: matT, dep: depT };
    group.add(m);
  }
  // black, the panes' cut kept: what hides the tufts in the pictures that decide which tufts are drawn
  group.userData.occluder = new THREE.ShaderMaterial({ uniforms: U, vertexShader: STATIC_VS, side: THREE.DoubleSide,
    fragmentShader: `uniform vec3 uClipLo, uClipHi; varying vec3 vR;
      void main() { if (any(lessThan(vR, uClipLo)) || any(greaterThan(vR, uClipHi))) discard; gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); }` });
  group.userData.setDepth = (on) => group.children.forEach((m) => { m.material = on ? m.userData.dep : m.userData.mat; });
  group.userData.U = U;
  return group;
}

// The scape where it meets the side and back panes: its own outer faces as they were built (the film's set had them
// facing its wider glass), pressed onto the pane. uMap holds their light, rendered once from outside (uMapVP), and a
// granular soil and moss texture breaks it up at the scale of grains.
export function makeDressing(planes) {
  const mats = [];
  const group = new THREE.Group();
  for (const pl of planes) {
    const mat = new THREE.ShaderMaterial({
      uniforms: { uMap: { value: pl.map }, uMapVP: { value: pl.vp } },
      side: THREE.DoubleSide,
      vertexShader: `varying vec3 vW; void main() { vW = (modelMatrix * vec4(position, 1.0)).xyz; gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0); }`,
      fragmentShader: `uniform sampler2D uMap; uniform mat4 uMapVP; varying vec3 vW;
        ${WATER_GLSL}
        ${GRAIN_GLSL}
        void main() {
          vec4 q = uMapVP * vec4(vW, 1.0); vec2 uv = q.xy / q.w * 0.5 + 0.5;
          vec3 c = vec3(0.0); float wt = 0.0;
          // a little softened: the faces' light seen through soil and moss pressed flat
          for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) { vec2 o = vec2(float(i), float(j)) / vec2(textureSize(uMap, 0)); c += texture2D(uMap, uv + o).rgb; wt += 1.0; }
          c /= wt;
          vec2 t = vec2(vW.y + vW.x, vW.z);
          float g = grains(t, 1500.0), m = vnz(vec3(t * 260.0, 0.5)), b = vnz(vec3(t * 55.0, 2.5));
          c *= (0.35 + 0.9 * g) * (0.55 + 0.9 * m) * (0.6 + 0.8 * b);
          gl_FragColor = vec4(c, 1.0);
        }`,
    });
    const m = new THREE.Mesh(pl.geo, mat); m.frustumCulled = false;
    group.add(m); mats.push(mat);
  }
  return group;
}
