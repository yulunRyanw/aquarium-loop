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
  // per vertex, packed in one float: 1 if the film's camera saw it (static.seen; without it all count as seen and the
  // depth test decides), + 2 on the outer parts past static_old_verts (those that can be seen through the front pane
  // from the turn; drawn only past the rest range), + 8 on the rock skins (seen at a turn they take strata)
  const P7 = S.pass7 || {}, oldV = P7.static_old_verts ?? nv;
  const seenV = new Float32Array(nv);
  for (let i = 0; i < nv; i++) seenV[i] = (st.seen ? (st.seen[i] > 0 ? 1 : 0) : 1) + (i >= oldV ? 2 : 0);
  for (const p of S.static.parts || []) if (p.name === 'Surround' || /^pass[78]_Surround_outer_rock$/.test(p.name)) for (let i = p.v0; i < p.v0 + p.nv; i++) seenV[i] += 8;
  // the outer drapes came out of the export with no colour (black) and solid: they take the colour and see-through
  // of the front's drapes, vertex by vertex from a scattered pick of them
  const partOf = (n) => (S.static.parts || []).find((p) => p.name === n);
  const dOld = partOf('R_Wall_drapes'), dNew = (partOf('pass8_R_Outer_drapes') || partOf('pass7_R_Outer_drapes'));
  if (dOld && dNew) {
    for (let i = dNew.v0; i < dNew.v0 + dNew.nv; i++) {
      if (Math.max(st.col[i], st.col[nv + i], st.col[2 * nv + i]) >= 24) continue;
      const j = dOld.v0 + ((Math.imul(i, 2654435761) >>> 0) % dOld.nv);
      for (let k = 0; k < 3; k++) col[4 * i + k] = col[4 * j + k];
      lbop[2 * i + 1] = 0.55;
    }
  }
  g.setAttribute('aSeen', new THREE.BufferAttribute(seenV, 1));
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
      // each prototype's run: the old tufts, the ones added for the turn, then (when the files have them) old ones
      // kept only to cast the lamp's shadow as before: a group of their own, never drawn
      const oldN = P7.tufts_old_per_proto ? P7.tufts_old_per_proto[p] : cnt, newN = P7.tufts_new_per_proto ? P7.tufts_new_per_proto[p] : cnt - oldN;
      const shN = P7.tufts_shadow_per_proto ? P7.tufts_shadow_per_proto[p] : 0;
      const mk = (j0, n, shadowOnly) => {
        const g2 = shadowOnly ? new THREE.InstancedBufferGeometry() : gg;
        if (shadowOnly) { for (const nm of ['position', 'normal', 'aAlb']) g2.setAttribute(nm, gg.attributes[nm]); g2.setIndex(gg.index); }
        const sl = (a, w) => new THREE.InstancedBufferAttribute(a.slice(w * j0, w * (j0 + n)), w);
        g2.setAttribute('iPos', sl(iPos, 3)); g2.setAttribute('iQuat', sl(iQuat, 4)); g2.setAttribute('iScale', sl(iScale, 1));
        g2.setAttribute('iLight', sl(iLight, 4)); g2.setAttribute('iDp', sl(iDp, 3)); g2.setAttribute('iDn', sl(iDn, 3));
        const iNew = new Float32Array(n); if (!shadowOnly) for (let k = oldN; k < n; k++) iNew[k] = 1;
        g2.setAttribute('iNew', new THREE.InstancedBufferAttribute(iNew, 1));
        g2.instanceCount = n; g2.userData.shadowOnly = shadowOnly;
        if (tu.sector) g2.userData.sector = tu.sector.slice(j0, j0 + n);   // a bit per 45 deg sector of the turn: seen from there
        groups.push({ geo: g2, name: P.names[p], kind: P.kind[p], count: n, tris: ntp, shadowOnly, j0 });
      };
      if (oldN + newN > 0) mk(i0, oldN + newN, false);
      if (shN > 0) mk(i0 + oldN + newN, shN, true);
    }
    v0 += nvp; t0 += ntp; i0 += cnt;
  }
  return { staticGeo: g, groups, hasSeen: !!st.seen };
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
attribute vec3 aLight; attribute vec4 aCol; attribute float aPh; attribute vec2 aLbOp; attribute float aSeen;
attribute vec4 aSV0, aSV1, aSF;
varying vec3 vP; varying vec3 vR; varying vec3 vL; varying vec3 vA; varying vec2 vLbOp; varying float vSeen;
varying vec4 vSV0, vSV1, vSF;
void main() {
  vSeen = aSeen; vSV0 = aSV0; vSV1 = aSV1; vSF = aSF;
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
attribute vec3 aAlb; attribute vec3 iPos; attribute vec4 iQuat; attribute float iScale; attribute vec4 iLight; attribute vec3 iDp; attribute vec3 iDn; attribute float iNew;
attribute vec4 iSV0, iSV1, iSF;
varying vec3 vP; varying vec3 vR; varying vec3 vL; varying vec3 vA; varying vec2 vLbOp; varying float vSeen;
varying vec4 vSV0, vSV1, vSF;
vec3 qrot(vec4 q, vec3 v) { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
void main() {
  vSeen = 1.0 + 2.0 * iNew; vSV0 = iSV0; vSV1 = iSV1; vSF = iSF;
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
// The back and side panes carry a black film on their outsides: nothing below the rim shows through them, so what
// lies only behind one of them is not shaded (uBack: the back film's y, the rim's height, the side films' x; uBackY0:
// the front of the side films)
const BACK_GLSL = /* glsl */`
uniform vec4 uBack; uniform float uBackY0;
bool behindBack(vec3 R) {
  vec3 E = cameraPosition;
  if (E.y > uBack.x && R.y < uBack.x) { vec3 c = mix(E, R, (uBack.x - E.y) / (R.y - E.y)); if (c.z < uBack.y && c.x > uBack.z && c.x < uBack.w) return true; }
  if (E.x > uBack.w && R.x < uBack.w) { vec3 c = mix(E, R, (uBack.w - E.x) / (R.x - E.x)); if (c.z < uBack.y && c.y > uBackY0 && c.y < uBack.x) return true; }
  if (E.x < uBack.z && R.x > uBack.z) { vec3 c = mix(E, R, (uBack.z - E.x) / (R.x - E.x)); if (c.z < uBack.y && c.y > uBackY0 && c.y < uBack.x) return true; }
  return false;
}`;
const SURF_FS = /* glsl */`
${WATER_GLSL}
uniform sampler2D uStill, uFilmZ; uniform vec3 uFE, uFR, uFU, uFF; uniform vec2 uFT, uStillRange; uniform float uUseStill, uStillK, uLeanW;
uniform vec3 uClipLo, uClipHi; uniform sampler2D uTopMap, uTopZ; uniform vec2 uTopX; uniform float uCutOn, uFar, uHasSeen;
varying vec3 vP; varying vec3 vR; varying vec3 vL; varying vec3 vA; varying vec2 vLbOp; varying float vSeen;
varying vec4 vSV0, vSV1, vSF;
${GRAIN_GLSL}
${BACK_GLSL}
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
// The room's dim cool light: the side and back panes are filmed black, so only what comes in from above at the back
// (uRoomK: strength, fall-off length, the top light's share; uCutBox: the inside's x and y range)
uniform vec4 uRoomK; uniform vec3 uRoomC; uniform vec4 uCutBox; uniform float uNewW;
float hc2(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec3 room(vec3 R, vec3 n) {
  float e = uRoomK.z * (0.12 + 0.88 * max(dot(n, vec3(0.0, 0.5, 0.866)), 0.0)) * exp(-max(uCutBox.w - R.y, 0.0) / (2.0 * uRoomK.y)) * smoothstep(0.15, 0.40, R.z);
  return uRoomC * uRoomK.x * e;
}
// the rock's own strata where the room light shows it: leaning bands of lighter and darker stone
float strata(vec3 R) {
  float lean = R.z + 0.18 * R.x - 0.10 * R.y + 0.006 * vnz(R * 40.0);
  float b = vnz(vec3(lean * 160.0, R.x * 8.0 + R.y * 8.0, 1.3)), f = vnz(R * 420.0);
  return 0.6 + 0.8 * smoothstep(0.15, 0.9, b) * (0.7 + 0.6 * f);
}
// The turned views' stills (up to eight cameras on the page's orbit, rendered through the front pane), projected like
// the film's: each camera's picture where that camera met the surface first (decided once at load per vertex, or per
// tuft: vSV0, vSV1, one visibility per camera), softly at its frame's edge. Which cameras count is the current view's
// business (uCW: each camera's share, at most two non-zero, summing to 1): a surface seen by both blends them by
// share, by one only shows it more as the view nears that camera. a: how much of the blend the pictures hold.
// uSideA: the pictures side by side; uST: tan of the half angles and the frame's shift; uSideEnc: x 1 for the film's
// log encoding (y, z its range), else sRGB; w the exposure.
uniform sampler2D uSideA; uniform vec3 uFbK; uniform float uSideN, uSideLT, uAng; uniform float uCW[8]; uniform vec3 uSE[8], uSR[8], uSU[8], uSF[8]; uniform vec4 uST[8];
uniform vec4 uSideEnc; uniform sampler2D uFillA, uFillF; uniform float uFillK, uFillW, uFillS;
// the room light's colour pushed (uFillS) against the shared grade's greying of the darks it lands in
vec3 fillSat(vec3 f) { float l = dot(f, vec3(0.2126, 0.7152, 0.0722)); return max(vec3(l) + (f - vec3(l)) * uFillS, 0.0); }
vec3 sideDec(vec3 v) { return uSideEnc.w * (uSideEnc.x > 0.5 ? max(exp2(v * (uSideEnc.z - uSideEnc.y) + uSideEnc.y) - exp2(uSideEnc.y), 0.0) : pow(v, vec3(2.2))); }
// (fillOut: the same blend of the room-light pictures, already at their level and turn weight)
vec3 fillOut;
// inside a box, softly (5 mm at its faces)
float boxIn(vec3 R, vec3 lo, vec3 hi) { vec3 a = smoothstep(lo, lo + 0.005, R) * (1.0 - smoothstep(hi - 0.005, hi, R)); return a.x * a.y * a.z; }
// one camera's share at R: its weight (wc times visibility, framing and facing) and, where that is above 0, its picture
// and room-light picture added into acc, accF
// each camera's depth along its axis (uSZ: the depth pictures side by side, 0 where it saw nothing), tested softly
// per fragment with a few mm of bias (four taps a texel apart, so moss carpets do not mottle); uRelax: per active
// camera, 1 when the view is at that camera (all on screen is then what it saw: no test), 0 from about 12 deg away
uniform sampler2D uSZ; uniform vec2 uSZpx, uRelax; uniform float uSZon;
float seenBy(int i, vec2 q, float z) {
  vec2 t = vec2((float(i) + clamp(0.5 + 0.5 * q.x, 0.001, 0.999)) / uSideN, 0.5 + 0.5 * q.y);
  float tol = 0.003 + 0.006 * z, s = 0.0;
  for (int k = 0; k < 4; k++) {
    vec2 o = vec2(k == 1 || k == 3 ? 1.0 : -1.0, k >= 2 ? 1.0 : -1.0) * 0.5 * uSZpx;
    float zm = texture2D(uSZ, t + o).r;
    s += zm <= 0.0 ? 1.0 : 1.0 - smoothstep(tol, 2.0 * tol, z - zm);
  }
  return 0.25 * s;
}
void angleOne(int i, float wc, float v, float rx, vec3 R, vec3 n, inout vec3 acc, inout vec3 accF, inout float den) {
  if (wc <= 0.0) return;
  vec3 d = R - uSE[i]; float z = dot(d, uSF[i]); if (z < 0.02) return;
  vec2 q = vec2(dot(d, uSR[i]), dot(d, uSU[i])) / (z * uST[i].xy) - uST[i].zw;
  if (abs(q.x) >= 1.0 || abs(q.y) >= 1.0) return;
  if (uSZon > 0.5 && rx < 1.0) v = mix(seenBy(i, q, z), 1.0, rx); else v = mix(v, 1.0, rx);
  if (v < 0.02) return;
  // (a surface the camera met almost edge-on holds a smear of its pixels: let it go, unless the view is at the camera)
  float f = abs(dot(n, normalize(uSE[i] - R)));
  float w = wc * smoothstep(0.02, 1.0, v) * mix(smoothstep(0.03, 0.15, f), 1.0, rx) * (1.0 - smoothstep(0.9, 1.0, max(abs(q.x), abs(q.y))));
  if (w <= 0.0) return;
  vec2 au = vec2((float(i) + clamp(0.5 + 0.5 * q.x, 0.001, 0.999)) / uSideN, 0.5 - 0.5 * q.y);
  acc += sideDec(texture2D(uSideA, au).rgb) * w; den += w;
  if (uFillW > 0.0) accF += sideDec(texture2D(uFillA, au).rgb) * w;
}
// the view's two cameras (uCI: their indices, uCW2: their shares, summing to 1)
uniform ivec2 uCI; uniform vec2 uCW2;
float visOf(int i) { return i < 4 ? vSV0[i] : vSV1[i - 4]; }
vec4 angleStill(vec3 R, vec3 n) {
  vec3 acc = vec3(0.0), accF = vec3(0.0); float den = 0.0;
  angleOne(uCI.x, uCW2.x, visOf(uCI.x), uRelax.x, R, n, acc, accF, den);
  angleOne(uCI.y, uCW2.y, visOf(uCI.y), uRelax.y, R, n, acc, accF, den);
  fillOut = den > 0.0 ? fillSat(accF / den) * uFillK * uFillW : vec3(0.0);
  return den > 0.0 ? vec4(acc / den, min(1.0, 2.0 * den)) : vec4(0.0);
}
// anything brighter than lit moss held down and kept coloured (uFbK: x the level above which light is compressed,
// y the slope above it, z the fill's level)
vec3 holdLit(vec3 c, vec3 alb, float k) {
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722)); if (l <= uFbK.x) return c;
  float m = uFbK.x + (l - uFbK.x) * uFbK.y;
  vec3 tint = alb / max(dot(alb, vec3(0.2126, 0.7152, 0.0722)), 1e-4);
  return mix(c, mix(c, l * tint, 0.5) * (m / l), k);
}
// what no camera saw first (a recess, an inside seen through an opening): moss in shade, dark and soft. The colour of
// the pictures around the place (blurred, per vertex: vSF, its weight in a), held to a dark moss level and hue
vec4 shadeFill(vec3 R) {
  vec3 moss = vec3(0.55, 1.0, 0.35);
  vec3 f = vSF.a > 0.0 ? sideDec(vSF.rgb) : moss * uFbK.z; float l = dot(f, vec3(0.2126, 0.7152, 0.0722)) + 1e-6;
  // moss texture: clumps and fine fronds (so a surface no picture holds is not a flat polygon)
  float n1 = vnz(R * 1500.0), tx = (0.6 + 0.5 * vnz(R * 260.0)) * (0.3 + 1.2 * n1 * n1);
  vec3 hue = mix(moss, vec3(0.35, 0.8, 0.30), n1);
  return vec4(mix(f / l, hue, 0.6) * min(l * 0.5, uFbK.z) * tx, 1.0);
}
void main() {
  // the tank's panes: what lies outside them is not drawn
  if (any(lessThan(vR, uClipLo)) || any(greaterThan(vR, uClipHi))) discard;
  // the packed flags (see the loader): film camera saw it, an outer part (none are downloaded now: the side panes
  // are filmed black), a cut face, rock
  float fRock = step(7.5, vSeen), f0 = vSeen - 8.0 * fRock;
  float fCut = step(3.5, f0), fRem = f0 - 4.0 * fCut, fNew = step(1.5, fRem), fSeen = fRem - 2.0 * fNew;
#ifdef REST
  if (fNew > 0.5) discard;
#else
  // the outer parts fade in as the view leaves the rest range (uNewW, 0 there: the rest view as it was)
  if (fNew > 0.5 && hc2(gl_FragCoord.xy + 17.0) >= uNewW) discard;
  // (and anything poking out through the side or back panes: their films hide it)
  if (behindBack(vR) || vR.x > uBack.w || vR.x < uBack.z || vR.y > uBack.x) discard;
  vec3 gn = normalize(cross(dFdx(vR), dFdy(vR))); if (dot(gn, cameraPosition - vR) < 0.0) gn = -gn;
#endif
  vec3 c = vL * (gl_FrontFacing ? 1.0 : vLbOp.x) * vA; float op = vLbOp.y; bool seen = false;
  vec3 cB = c; float opB = op, wG = 0.0; vec3 scG = vec3(0.0), scF = vec3(0.0);
  vec3 d = vR - uFE; float z = dot(d, uFF);
  if (uUseStill > 0.5 && z > 0.02) {
    vec2 q = vec2(dot(d, uFR), dot(d, uFU)) / (z * uFT);
    if (abs(q.x) < 1.0 && abs(q.y) < 1.0) {
      // the farthest of the 3 x 3 nearest depths: the sway moves a leaf a little off where the film's camera saw it
      vec2 zu = 0.5 + 0.5 * q, zp = 1.0 / vec2(textureSize(uFilmZ, 0)); float zm = 0.0, z0 = 1e9;
      for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) { float t = texture2D(uFilmZ, zu + vec2(float(i), float(j)) * zp).r; zm = max(zm, t); z0 = t > 0.0 ? min(z0, t) : z0; }
      vec3 v = texture2D(uStill, vec2(0.5 + 0.5 * q.x, 0.5 - 0.5 * q.y)).rgb;
      vec3 sc = uStillK * max(exp2(v * (uStillRange.y - uStillRange.x) + uStillRange.x) - exp2(uStillRange.x), 0.0);
#ifndef REST
      // the film camera's room-light picture, as the turn leaves the rest range (scF; added after the water's loss,
      // which is the lamp's)
      if (uFillW > 0.0) { vec3 vf = texture2D(uFillF, vec2(0.5 + 0.5 * q.x, 0.5 - 0.5 * q.y)).rgb; scF = uFillK * uFillW * uStillK * fillSat(max(exp2(vf * (uStillRange.y - uStillRange.x) + uStillRange.x) - exp2(uStillRange.x), 0.0)); }
      if (uFar > 0.0 && z0 < 1e8) {
        // away from the front range: the still only where the film's camera met this surface first (its depth, close),
        // on the side facing that camera, inside its frame (and where the files mark it seen), with soft edges
        float tol = 0.003 + 0.008 * z;
        vec3 gn = cross(dFdx(vR), dFdy(vR));
        float facing = smoothstep(0.0, 0.15, dot(gn, cameraPosition - vR) * dot(gn, uFE - vR) / max(dot(gn, gn) * length(cameraPosition - vR) * length(uFE - vR), 1e-12));
        float edge = 1.0 - smoothstep(0.9, 1.0, max(abs(q.x), abs(q.y)));
        wG = (1.0 - smoothstep(0.5 * tol, tol, z - zm)) * facing * edge * (uHasSeen > 0.5 ? fSeen : 1.0);
      }
#endif
      scG = sc;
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
  vec3 o;
#ifdef REST
  o = c * (seen ? lampT(vP) : surfLive(vP));
#else
  // the stored light: the outer parts' holds the lamp and its warm spill (baked with no water), so no live lamp term,
  // only the water's loss and a share that brings their top ledges to the renders' level
  // (worked out once, where first needed)
  vec3 stl = vec3(-1.0);
#define STORED (stl.x < 0.0 ? (stl = fNew > 0.5 ? cB * 0.65 * lampT(vP) : cB * surfLive(vP)) : stl)
  o = seen ? c * lampT(vP) + scF : (fNew > 0.5 || c == cB ? STORED : c * surfLive(vP));
  if (uFar > 0.0 && uAng < 1.0) {
    // turned past the front range (where the film's place no longer stands in: the old test is all or nothing there),
    // the old test and the new one blended, and each light worked out only where it is used
    float w = mix(seen ? 1.0 : 0.0, wG, uFar);
    // what the film's camera did not take: the stored light (and, with the turned stills, their surroundings' fill)
    vec3 fb = vec3(0.0);
    if (w < 1.0) {
      fb = holdLit(STORED + uFar * vA * (fRock > 0.5 ? strata(vR) : 1.0) * room(vR, gn), vA, uFar);
      // (that light is smooth over a whole tuft or polygon: on green surfaces a fine moss texture over it, about its
      // own mean, so what no picture holds is not a soft blob)
      float mg = fRock > 0.5 ? 0.0 : smoothstep(0.02, 0.12, (vA.g - max(vA.r, vA.b)) / max(vA.g, 1e-3));
      if (mg > 0.0) { float n1 = vnz(vR * 1500.0); fb *= mix(1.0, (0.6 + 0.5 * vnz(vR * 260.0)) * (0.3 + 1.2 * n1 * n1) / 0.6, 0.7 * mg * uFar); }
      if (uSideN > 0.5) fb = mix(fb, shadeFill(vR).rgb, uFar);
    }
    o = fb * (1.0 - w) + (w > 0.0 ? (scG * lampT(vP) + scF) * w : vec3(0.0));
    op = mix(opB, 1.0, w); seen = w > 0.5;
  }
  if (uAng > 0.0) {
    // the turned stills, by the view's share (uAng: 0 in the rest range, 1 from the first turned camera on): where
    // the cameras in use met the surface, their pictures; elsewhere the stored light and the fill
    vec4 s = angleStill(vR, gn);
    vec3 fa = s.a < 1.0 ? shadeFill(vR).rgb : vec3(0.0);
    vec3 a = mix(fa, s.rgb * (uSideLT > 0.5 ? lampT(vP) : vec3(1.0)) + fillOut, s.a);
    o = mix(o, a, uAng); op = mix(op, mix(opB, 1.0, s.a), uAng); seen = seen || s.a * uAng > 0.5;
    // two places the renders hold as smooth lit sheets: the slab at the right flank's front end, sunk to a shadowed
    // recess (about 0.17 of its picture), and the old moss-skin sheets at front-left, a little darker; both with a fine
    // moss texture over them, in the turned views only
    float bS = boxIn(vR, vec3(0.312, 0.006, 0.119), vec3(0.356, 0.066, 0.321)), bL = boxIn(vR, vec3(0.066, 0.018, 0.195), vec3(0.104, 0.048, 0.292));
    if (bS + bL > 0.0) { float n1 = vnz(vR * 1500.0), tx = (0.45 + 0.7 * vnz(vR * 260.0)) * (0.15 + 1.5 * n1 * n1) / 0.52; o *= mix(1.0, tx * (bS > bL ? 0.2 : 0.6), min(bS + bL, 1.0) * uAng); }
  }
#endif
  if (uCutOn > 0.5 && !seen && vR.y < 0.0012 && vR.z < 0.045) o = cutFace(vR);
  gl_FragColor = vec4(o == o ? clamp(o, 0.0, 64.0) : vec3(0.0), op);   // a stray tuft's stored light can be out of range
}`;
// depth pictures: uDepthMode 0, the distance from the lamp (its variance shadow map; see-through strands cast a share
// of a shadow); 1, the depth along the film camera's axis (strands under half covering do not hide what is behind);
// 2, the surface's place
const DEPTH_FS = /* glsl */`
uniform vec3 uLP, uFE, uFF, uClipLo, uClipHi; uniform float uDepthMode, uNewW, uNewSh, uZAll, uFilmCut;
${BACK_GLSL}
varying vec3 vP; varying vec3 vR; varying vec3 vL; varying vec3 vA; varying vec2 vLbOp; varying float vSeen;
float hc(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
void main() {
  if (any(lessThan(vR, uClipLo)) || any(greaterThan(vR, uClipHi))) discard;
  // the outer parts added for the turn: never in the film camera's depth (it did not see them), in the lamp's only
  // with uNewSh, and in the place picture only as far as they are drawn (uNewW)
  float f0 = vSeen - 8.0 * step(7.5, vSeen); bool isNew = f0 - 4.0 * step(3.5, f0) > 1.5;
  if (isNew && (uDepthMode > 1.5 ? hc(gl_FragCoord.xy + 17.0) >= uNewW : uDepthMode > 0.5 ? uZAll < 0.5 : uNewSh < 0.5)) discard;
  if (uDepthMode > 1.5) { if (vLbOp.y < 0.5) discard; gl_FragColor = vec4(vR, 1.0 + vSeen); return; }   // where the surface is (w: 1 + its flags)
  if (uDepthMode > 0.5) { if (vLbOp.y < 0.5 || (uFilmCut > 0.5 && behindBack(vR))) discard; gl_FragColor = vec4(dot(vR - uFE, uFF), 0.0, 0.0, 1.0); return; }
  if (hc(gl_FragCoord.xy) > vLbOp.y) discard; float d = length(vP - uLP); gl_FragColor = vec4(d, d * d, 0.0, 1.0);
}`;

const V8 = (f) => Array.from({ length: 8 }, f);
export function makeTankMeshes(T, WU) {
  const swU = { uSwT: { value: 0 }, uSwOn: { value: 1 }, uDepthMode: { value: 0 }, uStill: { value: null }, uFilmZ: { value: null }, uUseStill: { value: 0 },
    uFE: { value: new THREE.Vector3() }, uFR: { value: new THREE.Vector3() }, uFU: { value: new THREE.Vector3() }, uFF: { value: new THREE.Vector3() },
    uFT: { value: new THREE.Vector2() }, uStillRange: { value: new THREE.Vector2(-14, 3) }, uStillK: { value: 1 }, uLeanW: { value: 0 },
    uClipLo: { value: new THREE.Vector3(-1, -1, -1) }, uClipHi: { value: new THREE.Vector3(2, 2, 2) },
    uTopMap: { value: null }, uTopZ: { value: null }, uTopX: { value: new THREE.Vector2(0, 1) }, uCutOn: { value: 0 }, uFar: { value: 0 }, uHasSeen: { value: 0 },
    uCutBox: { value: new THREE.Vector4(0, 1, 0, 1) },
    uRoomK: { value: new THREE.Vector4(0.12, 0.016, 0.5, 0) }, uRoomC: { value: new THREE.Vector3(0.60, 0.70, 0.92) },
    uNewW: { value: 1 }, uNewSh: { value: 1 }, uZAll: { value: 0 }, uFilmCut: { value: 0 },
    uSideA: { value: null }, uFbK: { value: new THREE.Vector3(0.03, 0.15, 0.01) }, uSideN: { value: 0 }, uSideLT: { value: 1 }, uAng: { value: 0 }, uFillA: { value: null }, uFillF: { value: null }, uFillK: { value: 0 }, uFillW: { value: 0 }, uFillS: { value: 1 }, uCI: { value: new THREE.Vector2(0, 0) }, uCW2: { value: new THREE.Vector2(0, 0) }, uSZ: { value: null }, uSZpx: { value: new THREE.Vector2(0, 0) }, uRelax: { value: new THREE.Vector2(0, 0) }, uSZon: { value: 0 }, uCW: { value: V8(() => 0) },
    uSE: { value: V8(() => new THREE.Vector3()) }, uSR: { value: V8(() => new THREE.Vector3()) },
    uSU: { value: V8(() => new THREE.Vector3()) }, uSF: { value: V8(() => new THREE.Vector3()) },
    uST: { value: V8(() => new THREE.Vector4(1, 1, 0, 0)) }, uSideEnc: { value: new THREE.Vector4(0, -14, 3, 1) },
    uBack: { value: new THREE.Vector4(9, 0, -9, 9) }, uBackY0: { value: -9 } };
  const U = Object.assign({}, WU, swU);
  const mk = (vs, fs) => new THREE.ShaderMaterial({ uniforms: U, vertexShader: vs, fragmentShader: fs, side: THREE.DoubleSide, alphaToCoverage: fs === SURF_FS });
  const matS = mk(STATIC_VS, SURF_FS), depS = mk(STATIC_VS, DEPTH_FS);
  const matT = mk(TUFT_VS, SURF_FS), depT = mk(TUFT_VS, DEPTH_FS);
  const restOf = (m) => { const r = m.clone(); r.uniforms = U; r.defines = { REST: 1 }; return r; };
  const matS0 = restOf(matS), matT0 = restOf(matT);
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
    fragmentShader: `uniform vec3 uClipLo, uClipHi; uniform float uNewW; varying vec3 vR; varying float vSeen;
      void main() { if (any(lessThan(vR, uClipLo)) || any(greaterThan(vR, uClipHi))) discard;
        float f0 = vSeen - 8.0 * step(7.5, vSeen); if (uNewW < 0.5 && f0 - 4.0 * step(3.5, f0) > 1.5) discard;   // (the outer parts hide only where drawn)
        gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); }` });
  // the tufts in two steps (a depth pre-pass): their depth alone, then their light only where that depth is, so the
  // costly shading runs once per covered sample instead of once per layer of leaves
  group.userData.tuftPre = new THREE.ShaderMaterial({ uniforms: U, vertexShader: TUFT_VS, side: THREE.DoubleSide, colorWrite: false,
    fragmentShader: `uniform vec3 uClipLo, uClipHi; varying vec3 vR; ${BACK_GLSL}
      void main() { if (any(lessThan(vR, uClipLo)) || any(greaterThan(vR, uClipHi)) || behindBack(vR)) discard; gl_FragColor = vec4(0.0); }` });
  group.userData.tuftEq = new THREE.ShaderMaterial({ uniforms: U, vertexShader: TUFT_VS, fragmentShader: SURF_FS, side: THREE.DoubleSide,
    alphaToCoverage: true, depthWrite: false });
  // the rest range's variant (setRest(true): no outer parts drawn, not turned past the front range)
  const tuftEqF = group.userData.tuftEq, tuftEq0 = restOf(tuftEqF); let rest = false;
  group.userData.setRest = (on) => {
    if (on === rest) return; rest = on;
    group.children.forEach((m, i) => { const was = m.material === m.userData.mat; m.userData.mat = i === 0 ? (on ? matS0 : matS) : (on ? matT0 : matT); if (was) m.material = m.userData.mat; });
    group.userData.tuftEq = on ? tuftEq0 : tuftEqF;
  };
  group.userData.setDepth = (on) => group.children.forEach((m) => { m.material = on ? m.userData.dep : m.userData.mat; });
  group.userData.U = U;
  return group;
}

