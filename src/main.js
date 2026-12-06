// The aquarium as real-time 3D: the tank as geometry, lit by its one lamp (the film's own still projected from the
// film's camera, stored light elsewhere; tank.js), drawn into a fixed 540 x 960 picture; the beam is live, a lit cone
// in the water with the lamp's shadows cut into it; then the fish, specks, food, grade and grain. The visitor leans
// by moving the pointer or tilting the phone, taps the water to drop food, taps near a fish to make the shoal dart.
// ?orbit=1: a free orbit.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { lightUniforms, LIGHT_GLSL } from './light.js';
import { makeFishMeshes, Shoal } from './fish.js';
import { makeSpecks, makeFood } from './specks.js';
import { loadTank, waterUniforms, makeTankMeshes, WATER_GLSL, fishUniforms } from './tank.js';

const canvas = document.getElementById('view');
const Q = new URLSearchParams(location.search);
const CAP = Q.has('cap'), ORBIT = Q.has('orbit');
const A = './assets/';
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
// metres of eye travel at the limits, measured against the tank's shell (no outer faces or bare panels in view)
const LEAN_X = 0.025, LEAN_Z = 0.015, LEAN_DOWN = 0.010;
const RT_W = 540, RT_H = 960;
// the front-only page's grain, fitted to the clip there, scaled here to the clip's high-passed grain in the beam and
// its frame-to-frame correlation. the scales.
const GRAIN = { slow: 0.056 * 0.1, fresh: 0.031 * 1.0, chroma: 0.010 * 0.5 };
const FISH_BLUR = '0.70';
const MARCH = 32;                     // steps through the water per pixel for the beam (drawn at a third of the size)
const SC_W = 180, SC_H = 320;         // the beam's scatter is drawn at a third of the size and blurred (it has no fine detail)
// the beam as the film's water gives it: what scatters once (a narrow blur: the lens and the march's jitter), plus a
// wide halo standing in for the light the water scatters many times. the widths and the halo's share, fitted
// to the clip's beam profiles.
const BEAM = { near: 1.0, wide: 9.0, kNear: 0.70, kWide: 0.45 };
// the lamp's profile in the water (core and shoulder widths in degrees, the shoulder's and the skirt's shares): the
// film's (6 and 14 deg, 0.09 skirt) gives a column 12-18 px wider than the clip's; fitted to the clip's widths and its
// even top (what the film's water takes off the edges of the cone, which single scattering leaves on)
const BEAM_PROF = [7, 10, 0.75, 0.04];
// the column as the clip shows it sits about 15 px left of where the lamp's axis puts it, and is even across: the
// scatter's own lamp place, moved along x (metres), and its strength, fitted to the clip's profiles at three heights
const BEAM_SHIFT = [-0.006, 0, 0], BEAM_LI = 0.93;
// what the surface's total reflection keeps, seen through the ceiling's openings (water to air, steep)
const MIRROR = 0.9;
// what the gaps behind the fern show (linear): the lit water turned back by the surface, fitted to the clip's
// grey there
const GAP = [0.0040, 0.0047, 0.0043];
// the film's frames are a denoised path-traced render: no pixel-sized sparkle on the moss and the sand. The surfaces
// are softened by a small Gaussian before the water. sigma, fitted to the fine-detail measure.
const SOFT = 0.5;                     // used where the map is not (the debug orbit and ?nosoftmap)
const SOFT_RANGE = [0.3, 2.0];        // assets/soft.png's 0 and 255
// the still's light over the film's: an exposure fitted to the clip (a still with the water surface in matches one without)
const STILL_K = 0.88;
// the film's depth of field: the projected still already holds it (Cycles rendered it with the film camera's lens),
// so the page adds none (DOF_K 0 skips the pass; DOF_K scales its blur circles).
const DOF_K = 0.0;
const CULL_PX = 3;                    // the front view draws a tuft only if it covers this many pixels at twice the size
// the wide-edged shadow map (in its own texels), used whole in the water (uPenK): the static shadows of the leaves
// cut lines into the column that the film's swaying leaves and soft lamp do not; blur and share fitted.
const SHADOW_W = 512, SHADOW_W_BLUR = 25.0, PEN_K = 0.05;
const SHADOW = 2048;                  // the lamp's shadow map, and its blur (texels): about the 2 cm lens's soft edge
const SHADOW_BLUR = 8.0;

async function loadImage(url) {
  const r = await fetch(url); if (!r.ok) throw new Error(url + ' ' + r.status);
  return createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none', imageOrientation: 'none' });
}

const FSQ_VS = 'varying vec2 vUv; void main(){ vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }';

async function main() {
  const S = await (await fetch(A + 'scene.json')).json();
  const cam = S.cam;
  const [imG, fishJson, plan, T, imS, imSoft] = await Promise.all([loadImage(A + 'grain.png'), fetch(A + 'ember.json').then((r) => r.json()),
    fetch(A + 'shoal.json').then((r) => r.json()), loadTank(A, S), loadImage(A + 'still.jpg'), loadImage(A + 'soft.png')]);
  const stillTex = new THREE.Texture(imS); stillTex.flipY = false; stillTex.colorSpace = THREE.NoColorSpace; stillTex.generateMipmaps = false;
  stillTex.minFilter = stillTex.magFilter = THREE.LinearFilter; stillTex.needsUpdate = true;
  const grainTex = new THREE.Texture(imG); grainTex.flipY = false; grainTex.colorSpace = THREE.NoColorSpace; grainTex.generateMipmaps = false;
  grainTex.minFilter = grainTex.magFilter = THREE.LinearFilter; grainTex.needsUpdate = true;

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', alpha: false });
  renderer.setClearColor(0x000000, 1);
  const gl = renderer.getContext();
  const HF = THREE.HalfFloatType;
  const rt = (w, h, o = {}) => new THREE.WebGLRenderTarget(w, h, Object.assign({ depthBuffer: false, colorSpace: THREE.NoColorSpace,
    minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false }, o));

  // ---- the tank
  const WU = waterUniforms(S);
  WU.uLProf.value.set(BEAM_PROF[0] * Math.PI / 180, BEAM_PROF[1] * Math.PI / 180, BEAM_PROF[2], BEAM_PROF[3]);
  WU.uPenK.value = PEN_K; WU.uWispK.value = 0;     // a smooth column: no static wisps in the plume
  const tank = makeTankMeshes(T, WU);
  const scene = new THREE.Scene(); scene.add(tank);
  const camera = new THREE.PerspectiveCamera();
  const E0 = new THREE.Vector3(...cam.eye), F = new THREE.Vector3(...cam.forward), Up = new THREE.Vector3(...cam.up);
  const [tanX, tanY] = cam.film_tan;
  camera.position.copy(E0); camera.up.copy(Up); camera.lookAt(E0.clone().add(F));
  camera.fov = 2 * Math.atan(tanY) * 180 / Math.PI; camera.aspect = RT_W / RT_H; camera.near = 0.01; camera.far = 3.0;
  camera.updateProjectionMatrix(); camera.updateMatrixWorld();
  // the view: an off-axis frustum through a fixed window (the film's frame at the front glass), from a leaning eye
  const Rt = new THREE.Vector3(...cam.right);
  const Dw = -cam.glass - cam.eye[1];                   // forward distance from the eye to the glass's outer face
  const lean = { x: 0, z: 0, tx: 0, tz: 0 };
  function setView() {
    if (ORBIT) return;
    const near = camera.near, far = camera.far, k = near / Dw, hh = Dw * tanY, hw = Dw * tanX, cx = -lean.x, cz = -lean.z;
    camera.position.copy(E0).addScaledVector(Rt, lean.x).addScaledVector(Up, lean.z);
    camera.updateMatrixWorld();
    camera.projectionMatrix.makePerspective((cx - hw) * k, (cx + hw) * k, (cz + hh) * k, (cz - hh) * k, near, far);
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    // how far from the film's place: what the film's camera did not see shows its stored light only as the eye leaves it
    const r = Math.hypot(lean.x / LEAN_X, lean.z / LEAN_Z);
    tank.userData.U.uLeanW.value = THREE.MathUtils.smoothstep(r, 0.1, 0.6);
  }
  let controls = null;
  if (ORBIT) {
    controls = new OrbitControls(camera, canvas);
    controls.target.set(0.225, 0.15, 0.20); controls.update();
    tank.userData.U.uLeanW.value = 1;
  }

  // ---- the lamp's shadow: distance and distance squared from the lamp, blurred (a variance shadow map). Once: the
  // tank does not move apart from a few mm of sway.
  const lampCam = new THREE.PerspectiveCamera(2 * Math.atan(WU.uShTan.value) * 180 / Math.PI, 1, 0.004, 1.2);
  lampCam.position.copy(WU.uLP.value);
  lampCam.up.set(0, 1, 0); lampCam.lookAt(WU.uLP.value.clone().add(WU.uLD.value)); lampCam.updateMatrixWorld();
  WU.uLB1.value.setFromMatrixColumn(lampCam.matrixWorld, 0); WU.uLB2.value.setFromMatrixColumn(lampCam.matrixWorld, 1);
  const rtSh = rt(SHADOW, SHADOW, { type: THREE.FloatType, depthBuffer: true }), rtShB = rt(SHADOW, SHADOW, { type: THREE.FloatType });
  const quad = new THREE.BufferGeometry();
  quad.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  const post = new THREE.Scene(), postCam = new THREE.Camera();
  const postMesh = new THREE.Mesh(quad); postMesh.frustumCulled = false; post.add(postMesh);
  const pass = (mat, target) => { postMesh.material = mat; renderer.setRenderTarget(target); renderer.render(post, postCam); };
  // a separable Gaussian, sigma in texels of uDir (taps out to 3 sigma, at most 40 each side)
  const gaussMat = () => new THREE.ShaderMaterial({ uniforms: { tSrc: { value: null }, uDir: { value: new THREE.Vector2() }, uSig: { value: 1 } }, vertexShader: FSQ_VS,
    fragmentShader: `uniform sampler2D tSrc; uniform vec2 uDir; uniform float uSig; varying vec2 vUv;
      void main() { vec4 s = vec4(0.0); float wt = 0.0; int r = int(ceil(3.0 * uSig));
        for (int i = -40; i <= 40; i++) { if (i < -r || i > r) continue; float w = exp(-0.5 * float(i * i) / (uSig * uSig)); s += texture2D(tSrc, vUv + uDir * float(i)) * w; wt += w; }
        gl_FragColor = s / wt; }`, depthTest: false, depthWrite: false });
  const blurSh = gaussMat();
  const blur2 = (src, tmp, dst, w, h, sig) => {
    blurSh.uniforms.uSig.value = Math.max(sig, 0.05);
    blurSh.uniforms.tSrc.value = src.texture; blurSh.uniforms.uDir.value.set(1 / w, 0); pass(blurSh, tmp);
    blurSh.uniforms.tSrc.value = tmp.texture; blurSh.uniforms.uDir.value.set(0, 1 / h); pass(blurSh, dst);
  };
  const rtShW = rt(SHADOW_W, SHADOW_W, { type: THREE.FloatType }), rtShW2 = rt(SHADOW_W, SHADOW_W, { type: THREE.FloatType });
  const downMat = new THREE.ShaderMaterial({ uniforms: { tSrc: { value: null }, uPx: { value: 1 / SHADOW } }, vertexShader: FSQ_VS,
    fragmentShader: `uniform sampler2D tSrc; uniform float uPx; varying vec2 vUv;
      void main() { vec4 s = vec4(0.0); for (int y = 0; y < 2; y++) for (int x = 0; x < 2; x++) s += texture2D(tSrc, vUv + (vec2(float(x), float(y)) - 0.5) * 2.0 * uPx); gl_FragColor = s * 0.25; }`,
    depthTest: false, depthWrite: false });
  const tune = { shW: SHADOW_W_BLUR };
  function shadowPass() {
    tank.userData.setDepth(true);
    renderer.setClearColor(0xffffff, 1);
    renderer.setRenderTarget(rtSh); renderer.clear(); renderer.render(scene, lampCam);
    renderer.setClearColor(0x000000, 1);
    tank.userData.setDepth(false);
    blur2(rtSh, rtShB, rtSh, SHADOW, SHADOW, SHADOW_BLUR);
    WU.uShadow.value = rtSh.texture;
    downMat.uniforms.tSrc.value = rtSh.texture; pass(downMat, rtShW);
    blur2(rtShW, rtShW2, rtShW, SHADOW_W, SHADOW_W, tune.shW);
    WU.uShadowW.value = rtShW.texture;
  }

  // ---- targets: the surfaces (linear light, 4x MSAA, with depth), the water in front of them, the lift, the grade
  const depthTex = new THREE.DepthTexture(RT_W, RT_H); depthTex.type = THREE.UnsignedIntType;
  const rtScene = rt(RT_W, RT_H, { type: HF, samples: 4, depthBuffer: true, depthTexture: depthTex });
  const rtLin = rt(RT_W, RT_H, { type: HF });
  const rtSoft = rt(RT_W, RT_H, { type: HF }), rtSoftT = rt(RT_W, RT_H, { type: HF });
  const LW = 60, LH = 107;            // the grade's local lift: a block mean by 9, then three box passes
  const rtLa = rt(LW, LH, { type: THREE.FloatType }), rtLb = rt(LW, LH, { type: THREE.FloatType }), rtLift = rt(LW, LH, { type: THREE.FloatType });
  const rtGrade = rt(RT_W, RT_H);
  const rtFish = rt(RT_W, RT_H, { samples: 4, depthBuffer: true });
  const rtBlurA = rt(RT_W, RT_H), rtBlurB = rt(RT_W, RT_H);
  const rtPic = rt(RT_W, RT_H, { magFilter: CAP ? THREE.NearestFilter : THREE.LinearFilter });

  const invProj = new THREE.Matrix4();
  const RAY_GLSL = /* glsl */`
      uniform sampler2D tDepth; uniform mat4 uInvProj, uCamW; uniform vec3 uEye; varying vec2 vUv;
      // the view ray through this pixel, and where it is in the water (the tank's inside up to the surface)
      bool waterSpan(vec2 uv, out vec3 dir, out float t0, out float t1) {
        float d = texture2D(tDepth, uv).r;
        vec4 v = uInvProj * vec4(uv * 2.0 - 1.0, min(d, 0.99999) * 2.0 - 1.0, 1.0); v /= v.w;
        vec3 P = (uCamW * v).xyz;
        dir = normalize(P - uEye);
        float tHit = d < 1.0 ? length(P - uEye) : 3.0;
        vec3 lo = vec3(0.0), hi = vec3(0.45, 0.30, uWater);
        vec3 inv = 1.0 / (dir + vec3(1e-7));
        vec3 ta = (lo - uEye) * inv, tb = (hi - uEye) * inv;
        vec3 tn = min(ta, tb), tf = max(ta, tb);
        t0 = max(max(tn.x, tn.y), max(tn.z, 0.0)); t1 = min(min(tf.x, tf.y), min(tf.z, tHit));
        return t1 > t0;
      }`;
  const camU = () => ({ tDepth: { value: depthTex }, uInvProj: { value: invProj }, uCamW: { value: camera.matrixWorld }, uEye: { value: camera.position } });
  // the light the water scatters toward the eye (single scattering of the lamp, its shadows cut in), at half size
  const rtScat = rt(SC_W, SC_H, { type: HF }), rtScT = rt(SC_W, SC_H, { type: HF }), rtScN = rt(SC_W, SC_H, { type: HF });
  const rtScQ = rt(SC_W / 2, SC_H / 2, { type: HF }), rtScQT = rt(SC_W / 2, SC_H / 2, { type: HF }), rtScW = rt(SC_W / 2, SC_H / 2, { type: HF });
  const scatMat = new THREE.ShaderMaterial({
    uniforms: Object.assign(camU(), { uF: { value: 0 } }, WU),
    vertexShader: FSQ_VS,
    fragmentShader: /* glsl */`
      ${WATER_GLSL}
      ${RAY_GLSL}
      uniform float uF;
      float hg(float c, float g) { return (1.0 - g * g) / (4.0 * PI_ * pow(1.0 + g * g - 2.0 * g * c, 1.5)); }
      float h12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
      void main() {
        vec3 dir; float t0, t1; vec3 S = vec3(0.0);
        if (waterSpan(vUv, dir, t0, t1)) {
          vec3 Tc = vec3(1.0);
          float ds = (t1 - t0) / float(${MARCH});
          float j = h12(gl_FragCoord.xy + 17.0 * mod(uF, 61.0));
          for (int i = 0; i < ${MARCH}; i++) {
            float t = t0 + (float(i) + j) * ds;
            vec3 Qp = uEye + dir * t;
            float dn = hazeDens(Qp, true);
            vec3 lv = Qp - uLP; float r2 = max(dot(lv, lv), 1e-4); vec3 ld = lv * inversesqrt(r2);
            vec3 E = uLC * (uLI * lampProf(dot(ld, uLD)) / r2 * gobo(Qp) * lampVisSoft(Qp)) * lampT(Qp);
            S += Tc * uHzCol * dn * hg(dot(ld, -dir), uHz2.y) * E * ds;
            Tc *= exp(-(uAbs + uHzCol * dn) * ds);
          }
        }
        gl_FragColor = vec4(S, 1.0);
      }`,
    depthTest: false, depthWrite: false,
  });
  scatMat.uniforms.uLP = { value: WU.uLP.value.clone().add(new THREE.Vector3(...BEAM_SHIFT)) };
  scatMat.uniforms.uLI = { value: WU.uLI.value * BEAM_LI };
  // full size: the surfaces seen through the water (its loss along the view ray), plus the scatter, blurred narrow and wide
  const waterMat = new THREE.ShaderMaterial({
    uniforms: Object.assign(camU(), { tCol: { value: rtSoft.texture }, tScN: { value: rtScN.texture }, tScW: { value: rtScW.texture },
      uK: { value: new THREE.Vector2(BEAM.kNear, BEAM.kWide) }, uPx: { value: new THREE.Vector2(1 / RT_W, 1 / RT_H) },
      uStill: tank.userData.U.uStill, uStillRange: tank.userData.U.uStillRange, uStillK: tank.userData.U.uStillK, uLeanW: tank.userData.U.uLeanW }, WU),
    vertexShader: FSQ_VS,
    fragmentShader: /* glsl */`
      ${WATER_GLSL}
      ${RAY_GLSL}
      uniform sampler2D tCol, tScN, tScW, uStill; uniform vec2 uK, uPx, uStillRange; uniform float uStillK, uLeanW;
      void main() {
        // the softened surfaces, premultiplied by their coverage: what they leave uncovered (a gap, and a leaf's soft
        // edge over it) shows what lies beyond
        vec4 sv = texture2D(tCol, vUv);
        vec3 surf = sv.rgb, bg = vec3(0.0);
        // beyond a gap the view goes up and meets the surface from below, which turns it back into the lit water (total
        // reflection): a dim grey of the water's own colour, where that meeting is inside the tank
        {
          vec4 v = uInvProj * vec4(vUv * 2.0 - 1.0, 1.0, 1.0); v /= v.w;
          vec3 dir = normalize((uCamW * v).xyz - uEye);
          if (dir.z > 0.01) {
            vec3 S = uEye + dir * ((uWater - uEye.z) / dir.z);
            float inside = smoothstep(0.02, 0.04, S.y) * step(0.0, S.x) * step(S.x, 0.45) * step(S.y, 0.30);
            // seen from the film's place, where the film's fuller leaflets cover the gap, the film's picture
            vec3 v = texture2D(uStill, vec2(vUv.x, 1.0 - vUv.y)).rgb;
            vec3 sc = uStillK * max(exp2(v * (uStillRange.y - uStillRange.x) + uStillRange.x) - exp2(uStillRange.x), 0.0);
            vec3 g = vec3(${GAP.map((x) => x.toFixed(5)).join(', ')});
            bg = max(g, sc * (1.0 - uLeanW)) * inside;
          }
        }
        surf += (1.0 - sv.a) * bg;
        // through the openings in the ceiling the view meets the surface from below, which mirrors what is under it
        // (total reflection): the growth just below the opening's lower edge, at the same distance again
        // (an opening: empty here or beside, with the ceiling on both sides along the row)
        if (vUv.y > 0.95) {
          float e = 0.0;
          for (int i = -1; i <= 1; i++) for (int j = -1; j <= 1; j++) e = max(e, step(1.0, texture2D(tDepth, vUv + vec2(float(i), float(j)) * uPx).r));
          bool l = false, r = false;
          for (int i = 2; i <= 60; i++) {
            l = l || texture2D(tDepth, vUv - vec2(float(i) * uPx.x, 0.0)).r < 1.0;
            r = r || texture2D(tDepth, vUv + vec2(float(i) * uPx.x, 0.0)).r < 1.0;
          }
          if (e > 0.0 && l && r) {
            for (int j = 2; j <= 60; j++) {
              vec2 q = vUv - vec2(0.0, float(j) * uPx.y);
              if (texture2D(tDepth, q).r < 1.0 && texture2D(tDepth, q - vec2(0.0, uPx.y)).r < 1.0) { surf = texture2D(tCol, vUv - vec2(0.0, float(2 * j + 1) * uPx.y)).rgb * ${MIRROR.toFixed(2)}; break; }
            }
          }
        }
        vec3 dir; float t0, t1; vec3 Tc = vec3(1.0);
        if (waterSpan(vUv, dir, t0, t1)) {
          float ds = (t1 - t0) / 8.0; vec3 od = vec3(0.0);
          for (int i = 0; i < 8; i++) od += (uAbs + uHzCol * hazeDens(uEye + dir * (t0 + (float(i) + 0.5) * ds), false)) * ds;
          Tc = exp(-od);
        }
        vec3 S = uK.x * texture2D(tScN, vUv).rgb + uK.y * texture2D(tScW, vUv).rgb;
        gl_FragColor = vec4(surf * Tc + S, 1.0);
      }`,
    depthTest: false, depthWrite: false,
  });
  // measurement (with ?cap): GPU time per stage (stats.profile)
  let prof = null;
  const mark = (name) => {
    if (!prof) return;
    if (prof.cur) gl.endQuery(prof.ext.TIME_ELAPSED_EXT);
    prof.cur = null; if (!name) return;
    const q = gl.createQuery(); gl.beginQuery(prof.ext.TIME_ELAPSED_EXT, q); prof.cur = q; prof.list.push([name, q]);
  };
  // the softening, with the sigma of the video's measured softness map, block by block
  const softTex = new THREE.Texture(imSoft); softTex.flipY = false; softTex.colorSpace = THREE.NoColorSpace; softTex.generateMipmaps = false;
  softTex.minFilter = softTex.magFilter = THREE.LinearFilter; softTex.needsUpdate = true;
  const softMat = new THREE.ShaderMaterial({ uniforms: { tSrc: { value: null }, tSig: { value: softTex }, uDir: { value: new THREE.Vector2() },
      uR: { value: new THREE.Vector2(...SOFT_RANGE) }, uFlat: { value: -1 }, tDepth: { value: depthTex }, uFirst: { value: 1 } }, vertexShader: FSQ_VS,
    // the first pass weighs the surfaces only (an empty pixel adds nothing, so a leaf's edge does not darken toward
    // the empty black): it writes the softened colour premultiplied by its coverage, and the coverage in alpha
    fragmentShader: `uniform sampler2D tSrc, tSig, tDepth; uniform vec2 uDir, uR; uniform float uFlat, uFirst; varying vec2 vUv;
      void main() { float sg = uFlat > 0.0 ? uFlat : mix(uR.x, uR.y, texture2D(tSig, vec2(vUv.x, 1.0 - vUv.y)).r);
        vec4 s = vec4(0.0); float wt = 0.0;
        for (int i = -5; i <= 5; i++) {
          float w = exp(-0.5 * float(i * i) / (sg * sg)); vec2 u = vUv + uDir * float(i);
          vec4 t = texture2D(tSrc, u);
          if (uFirst > 0.5) t = texture2D(tDepth, u).r < 1.0 ? vec4(t.rgb, 1.0) : vec4(0.0);
          s += t * w; wt += w;
        }
        gl_FragColor = s / wt; }`, depthTest: false, depthWrite: false });
  function soften() {
    softMat.uniforms.uFlat.value = stats.soft ?? (ORBIT || Q.has('nosoftmap') ? SOFT : -1);
    softMat.uniforms.uFirst.value = 1; softMat.uniforms.tSrc.value = rtScene.texture; softMat.uniforms.uDir.value.set(1 / RT_W, 0); pass(softMat, rtSoftT);
    softMat.uniforms.uFirst.value = 0; softMat.uniforms.tSrc.value = rtSoftT.texture; softMat.uniforms.uDir.value.set(0, 1 / RT_H); pass(softMat, rtSoft);
  }
  function waterPass() {
    mark('soften');
    soften();
    mark('scatter');
    pass(scatMat, rtScat);
    mark('scatter blurs');
    blur2(rtScat, rtScT, rtScN, SC_W, SC_H, BEAM.near);
    downMat.uniforms.tSrc.value = rtScat.texture; downMat.uniforms.uPx.value = 1 / SC_W; pass(downMat, rtScQ);
    downMat.uniforms.uPx.value = 1 / SHADOW;
    blur2(rtScQ, rtScQT, rtScW, SC_W / 2, SC_H / 2, BEAM.wide / 2);
    mark('water composite');
    pass(waterMat, rtLin);
  }
  // the film camera's depth of field: 35 mm at f/8 focused at 0.425 m (camera.json dof). A gather blur: each pixel
  // takes the neighbours whose own blur circle reaches it, so near things blur over far ones and not the reverse.
  const rtDof = rt(RT_W, RT_H, { type: HF });
  const cocK = (0.035 / cam.dof.fstop) * 0.035 / (cam.dof.focus - 0.035) / 0.024 * RT_W;   // CoC px = cocK |z - f| / z
  const dofMat = new THREE.ShaderMaterial({ uniforms: { tSrc: { value: rtLin.texture }, tDepth: { value: depthTex },
      uPx: { value: new THREE.Vector2(1 / RT_W, 1 / RT_H) }, uNF: { value: new THREE.Vector2(0.01, 3.0) }, uDK: { value: DOF_K } }, vertexShader: FSQ_VS,
    fragmentShader: `uniform sampler2D tSrc, tDepth; uniform vec2 uPx, uNF; uniform float uDK; varying vec2 vUv;
      float coc(vec2 uv) { float d = texture2D(tDepth, uv).r; float z = uNF.x * uNF.y / (uNF.y - d * (uNF.y - uNF.x));
        return min(uDK * ${cocK.toFixed(4)} * abs(z - ${cam.dof.focus.toFixed(4)}) / z, 9.0); }
      void main() {
        vec3 s = texture2D(tSrc, vUv).rgb; float wt = 1.0;
        for (int i = 0; i < 20; i++) {
          float r = 4.5 * sqrt((float(i) + 0.5) / 20.0), a = float(i) * 2.39996;
          vec2 o = vec2(cos(a), sin(a)) * r;
          vec2 uv = vUv + o * uPx;
          float w = smoothstep(r - 0.5, r + 0.5, 0.5 * coc(uv));
          s += texture2D(tSrc, uv).rgb * w; wt += w;
        }
        gl_FragColor = vec4(s / wt, 1.0); }`, depthTest: false, depthWrite: false });
  const LUMV = 'vec3(0.2126, 0.7152, 0.0722)';
  const G = cam.grade;
  const graded = DOF_K > 0 ? rtDof : rtLin;
  const logMat = new THREE.ShaderMaterial({ uniforms: { tSrc: { value: graded.texture }, uPx: { value: new THREE.Vector2(1 / RT_W, 1 / RT_H) } },
    vertexShader: FSQ_VS, fragmentShader: `uniform sampler2D tSrc; uniform vec2 uPx; varying vec2 vUv;
      void main() { vec2 o = floor(vUv * vec2(${LW}.0, ${LH}.0)) * 9.0; float s = 0.0;
        for (int y = 0; y < 9; y++) for (int x = 0; x < 9; x++) {
          vec3 a = texture2D(tSrc, (o + vec2(float(x), float(y)) + 0.5) * uPx).rgb * ${Math.pow(2, G.ev).toFixed(4)};
          s += log2(dot(max(a, 0.0), ${LUMV}) + 1e-6 + 1e-4); }
        gl_FragColor = vec4(s / 81.0, 0.0, 0.0, 1.0); }`, depthTest: false, depthWrite: false });
  const boxMat = new THREE.ShaderMaterial({ uniforms: { tSrc: { value: null }, uDir: { value: new THREE.Vector2() } }, vertexShader: FSQ_VS,
    fragmentShader: `uniform sampler2D tSrc; uniform vec2 uDir; varying vec2 vUv;
      void main() { float s = 0.0; for (int i = -2; i <= 2; i++) s += texture2D(tSrc, clamp(vUv + uDir * float(i), 0.0, 1.0)).r; gl_FragColor = vec4(s / 5.0, 0.0, 0.0, 1.0); }`,
    depthTest: false, depthWrite: false });
  rtLa.texture.minFilter = rtLa.texture.magFilter = rtLb.texture.minFilter = rtLb.texture.magFilter = THREE.NearestFilter;
  const liftMat = new THREE.ShaderMaterial({ uniforms: { tSrc: { value: rtLa.texture } }, vertexShader: FSQ_VS,
    fragmentShader: `uniform sampler2D tSrc; varying vec2 vUv;
      void main() { float b = texture2D(tSrc, vUv).r; gl_FragColor = vec4(clamp(${G.hdr.toFixed(3)} * (${G.pivot.toFixed(2)} - b), 0.0, ${G.lift.toFixed(2)}), 0.0, 0.0, 1.0); }`,
    depthTest: false, depthWrite: false });

  // the fish and specks (copied): their lighting and grade
  const U = lightUniforms(cam, { lift: rtLift.texture });
  U.uSceneDepth.value = depthTex; U.uRes.value.set(RT_W, RT_H);
  Object.assign(U, fishUniforms(WU));
  U.uTan.value.set(tanX, tanY);
  const gradeMat = new THREE.ShaderMaterial({ uniforms: Object.assign({ tSrc: { value: graded.texture }, tL: { value: rtLift.texture } }, U),
    vertexShader: FSQ_VS, fragmentShader: `${LIGHT_GLSL}
      uniform sampler2D tSrc, tL; varying vec2 vUv;
      void main() { gl_FragColor = vec4(gradeLin(texture2D(tSrc, vUv).rgb, texture2D(tL, vUv).r), 1.0); }`, depthTest: false, depthWrite: false });
  const fishScene = new THREE.Scene();
  const meshes = makeFishMeshes(fishJson, U);
  fishScene.add(meshes.meshBody, meshes.meshFin);
  const motion = { value: reduced.matches ? 0.55 : 1.0 };
  const setMotion = () => { motion.value = reduced.matches ? 0.55 : 1.0; U.uMotion.value = WU.uMotion.value = motion.value; };
  setMotion(); reduced.addEventListener('change', setMotion);
  const shoal = new Shoal(cam, () => ({ surf: Infinity, f: 0 }), motion, plan);
  const specks = makeSpecks(cam, U, 900);
  fishScene.add(specks);
  const food = makeFood(U, 64);
  fishScene.add(food);
  const pxPerTan = RT_H / (2 * tanY);
  specks.material.uniforms.uPx.value = pxPerTan; specks.material.uniforms.uDpr.value = 1;
  food.material.uniforms.uPx.value = pxPerTan; food.material.uniforms.uDpr.value = 1;
  const blurMat = new THREE.ShaderMaterial({
    uniforms: { tSrc: { value: null }, uDir: { value: new THREE.Vector2() } }, vertexShader: FSQ_VS,
    fragmentShader: `uniform sampler2D tSrc; uniform vec2 uDir; varying vec2 vUv;
      void main() { vec4 s = vec4(0.0); float wt = 0.0;
        for (int i = -3; i <= 3; i++) { float w = exp(-0.5 * float(i * i) / (${FISH_BLUR} * ${FISH_BLUR})); s += texture2D(tSrc, vUv + uDir * float(i)) * w; wt += w; }
        gl_FragColor = s / wt; }`, depthTest: false, depthWrite: false });
  const grainMat = new THREE.ShaderMaterial({
    uniforms: { tSrc: { value: rtGrade.texture }, tFish: { value: rtBlurB.texture }, tAmp: { value: grainTex }, uOff: { value: 0 },
      uAmp: { value: 16 / 3.158 }, uF: { value: 0 }, uK: { value: new THREE.Vector3(GRAIN.slow, GRAIN.fresh, GRAIN.chroma) } },
    vertexShader: FSQ_VS,
    fragmentShader: /* glsl */`
      uniform sampler2D tSrc, tFish, tAmp; uniform float uF, uOff, uAmp; uniform vec3 uK; varying vec2 vUv;
      float h(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z) - 0.5; }
      float lat(vec2 q, float t) { vec2 i = floor(q), f = fract(q);
        return mix(mix(h(vec3(i, t)), h(vec3(i + vec2(1, 0), t)), f.x), mix(h(vec3(i + vec2(0, 1), t)), h(vec3(i + vec2(1, 1), t)), f.x), f.y); }
      void main() {
        vec4 fsh = texture2D(tFish, vUv);
        vec3 c = texture2D(tSrc, vUv).rgb * (1.0 - fsh.a) + fsh.rgb;
        vec2 q = gl_FragCoord.xy / 2.6;
        float k = uF / 10.0, k0 = floor(k), w = smoothstep(0.0, 1.0, k - k0);
        float slow = mix(lat(q, k0), lat(q + 17.3, k0 + 1.0), w) / sqrt(1.0 - 2.0 * w * (1.0 - w));
        float fresh = lat(q + 41.7, 1000.0 + uF);
        float n = slow * uK.x + fresh * uK.y;
        vec2 fp = vec2((gl_FragCoord.x + uOff) / 540.0, 1.0 - gl_FragCoord.y / 960.0);
        float s = pow(texture2D(tAmp, fp).r * uAmp, 0.85);
        vec3 ch = vec3(lat(q + 5.1, k0 + 300.0), lat(q + 9.7, k0 + 600.0), lat(q + 3.3, k0 + 900.0));
        gl_FragColor = vec4(c + (n + ch * uK.z) * s, 1.0);
      }`, depthTest: false, depthWrite: false });
  // in the debug orbit the grain map (measured on the front view) means nothing; a flat mid level is used
  const presentMat = new THREE.ShaderMaterial({ uniforms: { tSrc: { value: rtPic.texture } }, vertexShader: FSQ_VS,
    fragmentShader: 'uniform sampler2D tSrc; varying vec2 vUv; void main(){ gl_FragColor = vec4(texture2D(tSrc, vUv).rgb, 1.0); }',
    depthTest: false, depthWrite: false });

  let cssW = 1, cssH = 1;
  function resize() {
    const vw = window.innerWidth, vh = window.innerHeight;
    // the picture whole, 9:16, as large as fits (bars on whichever sides are spare)
    cssH = Math.min(vh, Math.floor(vw * 16 / 9)); cssW = Math.round(cssH * 9 / 16);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (CAP) { cssW = RT_W / dpr; cssH = RT_H / dpr; Object.assign(canvas.style, { position: 'absolute', left: '0', top: '0' }); }
    renderer.setPixelRatio(dpr); renderer.setSize(cssW, cssH, true);
  }
  window.addEventListener('resize', resize); resize();

  // ---- input: lean with the pointer (mouse, pen) or the phone's tilt; tap for food or to startle
  let haveTilt = false;
  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch' && (haveTilt || !e.isPrimary)) return;
    const r = canvas.getBoundingClientRect();
    const nx = ((e.clientX - r.left) / r.width) * 2 - 1, ny = ((e.clientY - r.top) / r.height) * 2 - 1;
    lean.tx = Math.max(-1, Math.min(1, nx)) * LEAN_X;
    lean.tz = -Math.max(-1, Math.min(1, ny)) * (ny > 0 ? LEAN_DOWN : LEAN_Z);
  });
  canvas.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') { lean.tx = 0; lean.tz = 0; } });
  let tilt0 = null;
  function onTilt(e) {
    if (e.beta == null || e.gamma == null) return;
    haveTilt = true;
    if (!tilt0) tilt0 = { b: e.beta, g: e.gamma };
    // the rest position drifts slowly, so the tank re-centres when the phone is held a new way
    tilt0.b += (e.beta - tilt0.b) * 0.004; tilt0.g += (e.gamma - tilt0.g) * 0.004;
    const gx = Math.max(-1, Math.min(1, (e.gamma - tilt0.g) / 18)), gy = Math.max(-1, Math.min(1, (e.beta - tilt0.b) / 18));
    lean.tx = gx * LEAN_X; lean.tz = gy * (gy < 0 ? LEAN_DOWN : LEAN_Z);
  }
  let asked = false;
  function askTilt() {
    if (asked) return; asked = true;
    const D = window.DeviceOrientationEvent;
    if (!D) return;
    if (typeof D.requestPermission === 'function') {
      D.requestPermission().then((r) => { if (r === 'granted') window.addEventListener('deviceorientation', onTilt); }).catch(() => {});
    } else window.addEventListener('deviceorientation', onTilt);
  }
  if (window.DeviceOrientationEvent && typeof window.DeviceOrientationEvent.requestPermission !== 'function') askTilt();
  const ray = new THREE.Vector3(), tmp = new THREE.Vector3();
  function tap(clientX, clientY) {
    const r = canvas.getBoundingClientRect();
    const nx = ((clientX - r.left) / r.width) * 2 - 1, ny = 1 - ((clientY - r.top) / r.height) * 2;
    ray.set(nx, ny, 0.5).unproject(camera).sub(camera.position).normalize();
    // near a fish (within about 3.5 % of the frame's width on screen, a fish length or so)? the shoal darts
    let best = null, bd = 1e9;
    for (const f of shoal.fish) {
      tmp.set(...f.p).project(camera);
      const d = Math.hypot((tmp.x - nx) * r.width / 2, (tmp.y - ny) * r.height / 2);
      if (d < bd) { bd = d; best = f; }
    }
    if (best && bd < Math.max(18, r.width * 0.035)) {
      const t = tmp.set(...best.p).sub(camera.position).dot(F) / ray.dot(F);
      shoal.startle([camera.position.x + ray.x * t, camera.position.y + ray.y * t, camera.position.z + ray.z * t]);
      return;
    }
    // otherwise food, where the tap's ray reaches the clearing (y about 0.14), kept inside where the fish swim
    const t = (0.14 - camera.position.y) / ray.y;
    const [lo, hi] = cam.fish_bounds;
    const x = Math.max(lo[0] + 0.01, Math.min(hi[0] - 0.01, camera.position.x + ray.x * t));
    const y = Math.max(lo[1] + 0.005, Math.min(hi[1] - 0.01, camera.position.y + ray.y * t));
    shoal.dropFood(x, y);
  }
  let down = null;
  canvas.addEventListener('pointerdown', (e) => { askTilt(); down = { x: e.clientX, y: e.clientY, t: performance.now() }; });
  canvas.addEventListener('pointerup', (e) => {
    if (!down) return;
    if (!ORBIT && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 12 && performance.now() - down.t < 600) tap(e.clientX, e.clientY);
    down = null;
  });
  canvas.addEventListener('keydown', (e) => {          // keyboard: Enter or space drops food in the middle of the frame
    if (e.key === 'Enter' || e.key === ' ') { const [lo, hi] = cam.fish_bounds; shoal.dropFood((lo[0] + hi[0]) / 2 + 0.03, 0.13); e.preventDefault(); }
  });

  // ---- a frame
  let f24 = 0, f24t = 0, tSec = 0;
  function draw() {
    camera.updateMatrixWorld();
    invProj.copy(camera.projectionMatrixInverse);
    // the copied fish/speck shaders find the lift by projecting through these (the current view)
    U.uE0.value.copy(camera.position);
    U.uR.value.setFromMatrixColumn(camera.matrixWorld, 0); U.uU.value.setFromMatrixColumn(camera.matrixWorld, 1);
    U.uF.value.setFromMatrixColumn(camera.matrixWorld, 2).negate();
    U.uEye.value.copy(camera.position);
    WU.uT.value = tSec; U.uTime.value = tSec;
    tank.userData.U.uSwT.value = 2 * Math.PI * ((tSec * 24 + 1) % 240) / 240;
    scatMat.uniforms.uF.value = f24;
    mark('surfaces');
    renderer.setRenderTarget(rtScene); renderer.clear(); renderer.render(scene, camera);
    waterPass();
    mark('dof');
    if (DOF_K > 0) pass(dofMat, rtDof);
    mark('lift + grade');
    pass(logMat, rtLa);
    for (let i = 0; i < 3; i++) {
      boxMat.uniforms.tSrc.value = rtLa.texture; boxMat.uniforms.uDir.value.set(1 / LW, 0); pass(boxMat, rtLb);
      boxMat.uniforms.tSrc.value = rtLb.texture; boxMat.uniforms.uDir.value.set(0, 1 / LH); pass(boxMat, rtLa);
    }
    pass(liftMat, rtLift);
    pass(gradeMat, rtGrade);
    specks.material.uniforms.uF24.value = f24 % 4800;
    mark('fish + specks');
    renderer.setClearColor(0x000000, 0);
    renderer.setRenderTarget(rtFish); renderer.clear(); renderer.render(fishScene, camera);
    renderer.setClearColor(0x000000, 1);
    blurMat.uniforms.tSrc.value = rtFish.texture; blurMat.uniforms.uDir.value.set(1 / RT_W, 0); pass(blurMat, rtBlurA);
    blurMat.uniforms.tSrc.value = rtBlurA.texture; blurMat.uniforms.uDir.value.set(0, 1 / RT_H); pass(blurMat, rtBlurB);
    grainMat.uniforms.uF.value = f24 % 4800;
    mark('grain + present');
    pass(grainMat, rtPic);
    pass(presentMat, null);
    mark(null);
  }
  function advance(dt) {
    const ease = 1 - Math.exp(-dt / (reduced.matches ? 0.6 : 0.3)), lim = reduced.matches ? 0.5 : 1.0;
    lean.x += (lean.tx * lim - lean.x) * ease; lean.z += (lean.tz * lim - lean.z) * ease;
    setView();
    tSec += dt;
    f24t += dt; while (f24t >= 1 / 24) { f24t -= 1 / 24; f24++; }
    shoal.step(dt); shoal.write(meshes);
    food.userData.update(shoal.flakes);
    if (controls) controls.update();
    draw();
  }
  shadowPass();
  // ---- what the front view can see: an ID picture of the tufts at twice the size (the surfaces as occluders), read
  // once; each tuft group then draws its seen instances only (they are moved to the front of its buffers). The debug
  // orbit keeps them all.
  const culled = { before: 0, after: 0 };
  function cullHidden() {
    const W2 = RT_W * 2, H2 = RT_H * 2;
    const rtId = rt(W2, H2, { depthBuffer: true, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    const idMat = (base) => new THREE.ShaderMaterial({ uniforms: { uBase: { value: base } }, side: THREE.DoubleSide,
      vertexShader: `attribute vec3 iPos; attribute vec4 iQuat; attribute float iScale; flat out float vId; uniform float uBase;
        vec3 qrot(vec4 q, vec3 v) { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
        void main() { vId = uBase + float(gl_InstanceID) + 1.0; gl_Position = projectionMatrix * viewMatrix * vec4(iPos + qrot(iQuat, position * iScale), 1.0); }`,
      fragmentShader: `flat in float vId; void main() { float i = vId; gl_FragColor = vec4(mod(i, 256.0), mod(floor(i / 256.0), 256.0), floor(i / 65536.0), 255.0) / 255.0; }` });
    const blackMat = new THREE.MeshBasicMaterial({ color: 0x000000, side: THREE.DoubleSide });
    const kids = tank.children, saved = kids.map((m) => m.material);
    const bases = []; let base = 0;
    kids.forEach((m, i) => { if (i === 0) { m.material = blackMat; return; } bases[i] = base; m.material = idMat(base); base += m.geometry.instanceCount; });
    renderer.setRenderTarget(rtId); renderer.setClearColor(0x000000, 1); renderer.clear(); renderer.render(scene, camera);
    const px = new Uint8Array(W2 * H2 * 4); renderer.readRenderTargetPixels(rtId, 0, 0, W2, H2, px);
    kids.forEach((m, i) => { m.material = saved[i]; });
    // a tuft that shows on fewer than CULL_PX of the double-size pixels (under a pixel of the picture) is dropped
    const cnt = new Uint16Array(base + 1);
    for (let i = 0; i < W2 * H2; i++) { const id = px[4 * i] + 256 * px[4 * i + 1] + 65536 * px[4 * i + 2]; if (id && cnt[id - 1] < 65535) cnt[id - 1]++; }
    const seen = cnt.map((c) => (c >= CULL_PX ? 1 : 0));
    kids.forEach((m, i) => {
      if (i === 0) return;
      const g = m.geometry, n = g.instanceCount, b = bases[i];
      const order = []; for (let k = 0; k < n; k++) if (seen[b + k]) order.push(k);
      const nv = order.length; for (let k = 0; k < n; k++) if (!seen[b + k]) order.push(k);
      for (const nm of ['iPos', 'iQuat', 'iScale', 'iLight', 'iDp', 'iDn']) {
        const at = g.attributes[nm], w = at.itemSize, src = at.array.slice();
        for (let k = 0; k < n; k++) for (let c = 0; c < w; c++) at.array[k * w + c] = src[order[k] * w + c];
        at.needsUpdate = true;
      }
      g.userData.all = n; g.instanceCount = nv;
      culled.before += n * T.groups[i - 1].tris; culled.after += nv * T.groups[i - 1].tris;
    });
    rtId.dispose();
  }
  if (!ORBIT) cullHidden();
  const filmZ = {};
  // ---- the film's still, projected from the film's camera; its depth picture decides what that camera saw
  const TU = tank.userData.U;
  TU.uStill.value = stillTex; TU.uFE.value.copy(E0); TU.uFR.value.set(...cam.right); TU.uFU.value.copy(Up); TU.uFF.value.copy(F);
  TU.uFT.value.set(tanX, tanY); TU.uStillK.value = STILL_K; if (S.still_range) TU.uStillRange.value.set(...S.still_range);
  {
    const filmCam = new THREE.PerspectiveCamera(camera.fov, RT_W / RT_H, 0.01, 3.0);
    filmCam.position.copy(E0); filmCam.up.copy(Up); filmCam.lookAt(E0.clone().add(F)); filmCam.updateMatrixWorld();
    const rtZ = rt(RT_W, RT_H, { type: THREE.FloatType, depthBuffer: true, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    TU.uDepthMode.value = 1; TU.uSwOn.value = 0; tank.userData.setDepth(true);
    renderer.setRenderTarget(rtZ); renderer.clear(); renderer.render(scene, filmCam);
    tank.userData.setDepth(false); TU.uDepthMode.value = 0; TU.uSwOn.value = 1;
    TU.uFilmZ.value = rtZ.texture; filmZ.rt = rtZ; TU.uUseStill.value = Q.has('nostill') ? 0 : 1;
  }
  // measurement (with ?cap): GPU time of whole frames (EXT_disjoint_timer_query_webgl2), which the browser's frame pacing and a
  // hidden pane do not touch; and wall time over n frames with a finish after each
  const gpuTime = async (n = 30) => {
    const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2'); if (!ext) return null;
    const qs = [];
    for (let i = 0; i < n; i++) { const q = gl.createQuery(); gl.beginQuery(ext.TIME_ELAPSED_EXT, q); advance(1 / 60); gl.endQuery(ext.TIME_ELAPSED_EXT); qs.push(q); }
    const ms = [];
    for (const q of qs) {
      while (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) await new Promise((r) => setTimeout(r, 5));
      if (!gl.getParameter(ext.GPU_DISJOINT_EXT)) ms.push(gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6);
    }
    ms.sort((a, b) => a - b);
    return { n: ms.length, median: ms[ms.length >> 1], p90: ms[Math.floor(ms.length * 0.9)] };
  };
  let last = performance.now(), raf = 0, frames = 0, fpsT = last;
  const profile = async (n = 20) => {
    const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2'); if (!ext) return null;
    const acc = {};
    for (let i = 0; i < n; i++) {
      prof = { ext, list: [], cur: null }; advance(1 / 60); const L = prof.list; prof = null;
      for (const [nm, q] of L) {
        while (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) await new Promise((r) => setTimeout(r, 2));
        (acc[nm] = acc[nm] || []).push(gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6);
      }
    }
    const o = {}; for (const [k, v] of Object.entries(acc)) { v.sort((a, b) => a - b); o[k] = +v[v.length >> 1].toFixed(2); }
    return o;
  };
  const stats = { fps: 0, camera, shoal, WU, U, S, T, culled, gpuTime, profile };
  if (CAP || ORBIT) window.__tank = stats;
  function frame(now) {
    raf = requestAnimationFrame(frame);
    if (CAP) return;
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    advance(dt);
    frames++; if (now - fpsT > 1000) { stats.fps = frames * 1000 / (now - fpsT); frames = 0; fpsT = now; }
  }
  stats.tick = async (n = 1) => {
    for (let i = 0; i < n; i++) { advance(1 / 60); if (i % 4 === 3) { gl.finish(); await new Promise((r) => setTimeout(r, 8)); } }
    return n;
  };
  // frame k of the clip's 24 fps loop: idle fish, grain, ripple, sway (the clip's frame k is the film's frame k + 1)
  stats.seek = (k) => { lean.x = lean.z = lean.tx = lean.tz = 0; setView(); shoal.seek(k / 24); tSec = k / 24; f24 = k; f24t = 0; shoal.write(meshes); draw(); return k; };
  stats.bench = (n = 20) => { gl.finish(); const t0 = performance.now(); for (let i = 0; i < n; i++) { advance(1 / 60); gl.finish(); } return (performance.now() - t0) / n; };
  stats.view = (p, t) => { camera.position.set(...p); if (controls) { controls.target.set(...t); controls.update(); } else camera.lookAt(...t); draw(); };
  stats.read = () => { const b = new Uint8Array(RT_W * RT_H * 4); renderer.readRenderTargetPixels(rtPic, 0, 0, RT_W, RT_H, b); return b; };
  // measurement (with ?cap&recv=URL): send the picture as a PNG to a receiver
  stats.save = async (name, url = Q.get('recv')) => {
    const b = stats.read(), c = new OffscreenCanvas(RT_W, RT_H), g2 = c.getContext('2d'), im = g2.createImageData(RT_W, RT_H);
    for (let y = 0; y < RT_H; y++) im.data.set(b.subarray((RT_H - 1 - y) * RT_W * 4, (RT_H - y) * RT_W * 4), y * RT_W * 4);
    for (let i = 3; i < im.data.length; i += 4) im.data[i] = 255;
    g2.putImageData(im, 0, 0);
    const blob = await c.convertToBlob({ type: 'image/png' });
    const r = await fetch(url + '?name=' + encodeURIComponent(name), { method: 'POST', body: blob });
    return r.status;
  };
  // measurement: the mean linear value of a box (x0, x1, y0, y1 in the 540 x 960 frame, from the top) of an inner picture
  const rtDbg = rt(RT_W, RT_H, { type: THREE.FloatType });
  const copyMat = new THREE.ShaderMaterial({ uniforms: { tSrc: { value: null } }, vertexShader: FSQ_VS,
    fragmentShader: 'uniform sampler2D tSrc; varying vec2 vUv; void main(){ gl_FragColor = vec4(texture2D(tSrc, vUv).rgb, 1.0); }', depthTest: false, depthWrite: false });
  stats.boxMean = (which, x0, x1, y0, y1) => {
    copyMat.uniforms.tSrc.value = { scene: rtScene, lin: rtLin, scat: rtScN, wide: rtScW }[which].texture; pass(copyMat, rtDbg);
    const w = x1 - x0, h = y1 - y0, b = new Float32Array(w * h * 4);
    renderer.readRenderTargetPixels(rtDbg, x0, RT_H - y1, w, h, b);
    const m = [0, 0, 0]; for (let i = 0; i < w * h; i++) for (let k = 0; k < 3; k++) m[k] += b[4 * i + k] / (w * h);
    return m.map((v) => +v.toFixed(5));
  };
  stats.lean = (x, z) => { lean.x = lean.tx = x; lean.z = lean.tz = z; setView(); draw(); };
  stats.tap = tap;
  stats.filmZ = (x0, x1, y0, y1) => { const w = x1 - x0, h = y1 - y0, b = new Float32Array(w * h * 4);
    renderer.readRenderTargetPixels(filmZ.rt, x0, RT_H - y1, w, h, b); const o = []; for (let i = 0; i < w * h; i++) o.push(b[4 * i]); return o; };
  stats.tune = tune;
  stats.parts = { grainMat, renderer, rtLin, rtGrade, tank, draw, shadowPass, waterMat, scatMat, dofMat, BEAM };
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); cancelAnimationFrame(raf); });
  canvas.addEventListener('webglcontextrestored', () => location.reload());
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) cancelAnimationFrame(raf); else { last = performance.now(); raf = requestAnimationFrame(frame); }
  });
  raf = requestAnimationFrame(frame);
  canvas.classList.add('on');
}

main().catch((e) => { console.error(e); if (CAP) window.__tankError = String(e && e.stack || e); });
