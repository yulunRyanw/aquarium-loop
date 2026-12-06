// The one lamp, the haze and the film's grade, as GLSL shared by the fish and the specks (copied from the front-only
// page, where they were matched to the reference clip). Changes here: the local lift is the page's own, worked out
// live from the frame (uLift holds stops, in the current view's screen space), and fish and specks are hidden
// behind the tank's surfaces by its depth (uSceneDepth).
import * as THREE from 'three';

export function lightUniforms(cam, tex) {
  const L = cam.lamp, H = cam.haze, P = L.profile;
  const d = new THREE.Vector3(...L.dir).normalize();
  // a basis across the lamp axis for the ripple pattern (as the film scene's ripple_gobo's travel direction)
  const td = new THREE.Vector3(1, 0.35, 0).addScaledVector(d, -new THREE.Vector3(1, 0.35, 0).dot(d)).normalize();
  const tb = new THREE.Vector3().crossVectors(d, td).normalize();
  return {
    uTime: { value: 0 },
    uEye: { value: new THREE.Vector3(...cam.eye) },
    uE0: { value: new THREE.Vector3(...cam.eye) },
    uR: { value: new THREE.Vector3(...cam.right) },
    uU: { value: new THREE.Vector3(...cam.up) },
    uF: { value: new THREE.Vector3(...cam.forward) },
    uTan: { value: new THREE.Vector2(cam.tan_half_x, cam.tan_half_y) },
    uLampPos: { value: new THREE.Vector3(...L.pos) },
    uLampDir: { value: d },
    uGoboA: { value: td },
    uGoboB: { value: tb },
    uLampCol: { value: new THREE.Vector3(...L.color) },
    uProf: { value: new THREE.Vector4(P.core_deg * Math.PI / 180, P.shoulder_deg * Math.PI / 180, P.shoulder_w, P.skirt_w) },
    uHaze: { value: new THREE.Vector4(H.haze, H.front, H.top, H.plume) },
    uHazeX: { value: new THREE.Vector3(Math.tan(H.plume_deg * Math.PI / 180), H.g, H.K) },
    uHazeCol: { value: new THREE.Vector3(...H.color) },
    uSurfK: { value: cam.surface_K },
    uLift: { value: tex.lift },
    uLiftMax: { value: cam.lift.stops },
    uMotion: { value: 1.0 },
    uSceneDepth: { value: null },
    uRes: { value: new THREE.Vector2(540, 960) },
  };
}

export const LIGHT_GLSL = /* glsl */`
uniform float uTime;
uniform vec3 uEye, uE0, uR, uU, uF;
uniform vec2 uTan;
uniform vec3 uLampPos, uLampDir, uGoboA, uGoboB, uLampCol;
uniform vec4 uProf;
uniform vec4 uHaze;
uniform vec3 uHazeX, uHazeCol;
uniform float uSurfK;
uniform sampler2D uLift;
uniform float uLiftMax;
uniform float uMotion;
uniform sampler2D uSceneDepth;
uniform vec2 uRes;

const vec3 LUMV = vec3(0.2126, 0.7152, 0.0722);
const float PI = 3.14159265;

// where a world point falls on the Blender plate (uv from the top-left), seen from the film's eye
vec2 plateUV(vec3 P) {
  vec3 v = P - uE0; float f = max(dot(v, uF), 1e-4);
  return vec2(0.5 + 0.5 * dot(v, uR) / (f * uTan.x), 0.5 - 0.5 * dot(v, uU) / (f * uTan.y));
}

float hash3(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float vnoise(vec3 x) {
  vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash3(i), hash3(i + vec3(1, 0, 0)), f.x), mix(hash3(i + vec3(0, 1, 0)), hash3(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(hash3(i + vec3(0, 0, 1)), hash3(i + vec3(1, 0, 1)), f.x), mix(hash3(i + vec3(0, 1, 1)), hash3(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}

// the lamp's profile on its axis (the film's lamp settings: core, shoulder, skirt), c = cos of the angle off the axis
float lampProfile(float c, float side) {
  float th = acos(clamp(c, -1.0, 1.0));
  float a = th / uProf.x, b = th / uProf.y;
  return exp(-a * a) + side * (uProf.z * exp(-b * b) + uProf.w * max(c, 0.0) * max(c, 0.0));
}
// in the open water off the core, the gap's rim and the fern shade much of the shoulder and skirt (the plate's
// walls get them; a fish or speck out in the clearing mostly does not). Live things take this share of them.
const float SIDE_LIVE = 0.55;

// the surface ripple breaking the light, projected along the lamp's rays (as ripple_gobo: two scales, travelling).
// a value-noise stand-in for Blender's 4D noise, amplitude 0.6 (the film's 0.75 is stronger on the plate's sand)
float gobo(vec3 P) {
  vec3 v = P - uLampPos; float t = max(dot(v, uLampDir), 0.01);
  vec2 q = vec2(dot(v, uGoboA), dot(v, uGoboB)) / t;
  float tt = uTime * uMotion;
  float n1 = vnoise(vec3(q * 16.0 + vec2(0.09 * 16.0 * tt, 0.0), 0.25 * tt));
  float n2 = vnoise(vec3(q * 55.0 + vec2(0.09 * 55.0 * tt, 3.7), 0.40 * tt + 7.3));
  float n = 0.65 * smoothstep(0.30, 0.72, n1) + 0.35 * smoothstep(0.30, 0.72, n2);
  return clamp(1.0 + (n - 0.5) * 2.0 * 0.6, 0.15, 1.9);
}

// irradiance from the lamp at P (no shadows: the fern's shade on the open water is not modelled)
vec3 lampIrr(vec3 P, out vec3 Ldir) {
  vec3 v = P - uLampPos; float r2 = max(dot(v, v), 1e-4); vec3 ld = v * inversesqrt(r2);
  Ldir = -ld;
  return uLampCol * (uSurfK * lampProfile(dot(ld, uLampDir), SIDE_LIVE) * gobo(P) / r2);
}

float hazeDensity(vec3 P) {
  float fr = uHaze.y + (1.0 - uHaze.y) * smoothstep(0.03, 0.15, P.y);
  float tp = 1.0 - (1.0 - uHaze.z) * smoothstep(0.33, 0.40, P.z);
  vec3 v = P - uLampPos; float t = dot(v, uLampDir);
  float perp = length(v - uLampDir * t);
  float R = max(t, 0.01) * uHazeX.x; float q = perp / R;
  return uHaze.x * fr * tp * (1.0 + uHaze.w * exp(-q * q));
}

// the beam's light scattered toward the eye between where the view ray enters the water and P (single scattering,
// 10 steps; scale fitted to the plate by)
vec3 hazeTo(vec3 P) {
  vec3 dir = normalize(P - uEye);
  float t0 = dir.y > 1e-4 ? (0.0 - uEye.y) / dir.y : 0.0;
  vec3 A = uEye + dir * t0;
  vec3 seg = P - A; float len = length(seg);
  if (len <= 0.0 || dot(seg, dir) < 0.0) return vec3(0.0);
  float g = uHazeX.y; float acc = 0.0;
  for (int i = 0; i < 10; i++) {
    vec3 Q = A + seg * ((float(i) + 0.5) / 10.0);
    vec3 v = Q - uLampPos; float r2 = dot(v, v); vec3 ld = v * inversesqrt(r2);
    float cs = dot(ld, dir);
    float ph = (1.0 - g * g) / (4.0 * PI * pow(1.0 + g * g - 2.0 * g * cs, 1.5));
    acc += hazeDensity(Q) * lampProfile(dot(ld, uLampDir), 1.0) / r2 * ph;
  }
  return uLampCol * uHazeCol * (uHazeX.z * acc * len / 10.0);
}

float liftAt(vec3 P) { vec2 q = clamp(plateUV(P), 0.0, 1.0); return texture2D(uLift, vec2(q.x, 1.0 - q.y)).r * uLiftMax; }

float curveL(float x) {
  const float k0 = 0.55; const float white = 4.0;
  return x < k0 ? x : k0 + (1.0 - k0) * (1.0 - exp(-(x - k0) / ((1.0 - k0) * white / 2.0)));
}
vec3 srgbEnc(vec3 x) {
  x = clamp(x, 0.0, 1.0);
  return mix(12.92 * x, 1.055 * pow(x, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, x));
}
// the film grade grade(), W flags: --ev 1.0 --toe 0.5 --sdesat 0.35 --chclip 0.7 --hiwarm 1,0.96,0.84 --gdesat 0.3
vec3 gradeLin(vec3 a, float liftStops) {
  a = max(a, 0.0) * 2.0 * exp2(liftStops);
  float L = dot(a, LUMV) + 1e-6;
  float Lt = curveL(L);
  Lt = sqrt(Lt * Lt + 0.0015 * 0.0015);
  vec3 ah = a;
  a *= Lt / L;
  vec3 ach = vec3(curveL(ah.r), curveL(ah.g), curveL(ah.b));
  a += (ach - a) * (0.7 * smoothstep(0.35, 0.9, Lt));
  Lt = dot(a, LUMV) + 1e-6;
  vec3 hw = vec3(1.0, 0.96, 0.84) / dot(vec3(1.0, 0.96, 0.84), LUMV);
  a += (clamp(Lt, 0.0, 1.0) * hw - a) * (smoothstep(0.75, 1.0, Lt) * 0.85);
  Lt = dot(a, LUMV);
  float k = 0.35 + 0.65 * smoothstep(0.004, 0.06, Lt);
  float gr = clamp((a.g - max(a.r, a.b)) / (Lt + 1e-4), 0.0, 1.0);
  k *= 1.0 - 0.3 * smoothstep(0.05, 0.5, gr) * (1.0 - smoothstep(0.25, 0.7, Lt));
  a = vec3(Lt) + (a - vec3(Lt)) * k;
  return srgbEnc(a);
}
`;
