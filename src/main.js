// The aquarium as real-time 3D: a glass tank standing on a dark table in a dark room, lit by its one lamp. Inside, the
// scape as geometry (the film's own still projected from the film's camera, stored light elsewhere; tank.js); the beam
// is live, a lit cone in the water with the lamp's shadows cut into it; then the fish, specks, food, grade and grain.
// Everything, the glass, the table and the room included, is drawn into one low-resolution picture at the film's pixel
// size: facing front, its middle 540 x 960 is the film's frame. The visitor turns the tank by dragging (or with the
// arrow keys), taps the water to drop food, taps near a fish to make the shoal dart.
// ?orbit=1: a free orbit. With ?cap: ?yaw=&pitch= (degrees) set the view.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { lightUniforms, LIGHT_GLSL } from './light.js';
import { makeFishMeshes, Shoal } from './fish.js';
import { makeSpecks, makeFood } from './specks.js';
import { loadTank, waterUniforms, makeTankMeshes, makeDressing, WATER_GLSL, fishUniforms } from './tank.js';

const canvas = document.getElementById('view');
const Q = new URLSearchParams(location.search);
const CAP = Q.has('cap'), ORBIT = Q.has('orbit');
const A = './assets/';
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const FILM_W = 540, FILM_H = 960;    // the film's frame, in pixels of the picture
// the tank: the inside of its panes (metres; the scape outside them is not drawn), the glass, the waterline
const IN = { x0: 0.070, x1: 0.367, y0: 0.0, y1: 0.300, z0: 0.0, z1: 0.450 };
const GLASS = 0.006;
// turning (degrees): the limits keep every view on dressed faces; where the tank rests on load
// yaw < 0 shows the left side pane: that way the near-black left rock wall swings across the front, so it stops sooner
const YAW_LO = -19, YAW_HI = 32, PITCH_LO = -1, PITCH_HI = 7;
const REST = { yaw: 14, pitch: 3 };
// the front-only page's grain, fitted to the clip there, scaled here to the clip's high-passed grain in the beam and
// its frame-to-frame correlation. the scales.
const GRAIN = { slow: 0.056 * 0.1, fresh: 0.031 * 1.0, chroma: 0.010 * 0.5 };
const FISH_BLUR = '0.70';
const MARCH = 32;                     // steps through the water per pixel for the beam (drawn at a third of the size)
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
const CULL_SIDE = +(new URLSearchParams(location.search).get('cullside') || 12);   // and from the turned places, this many at the picture's size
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
  const E0 = new THREE.Vector3(...cam.eye), F0 = new THREE.Vector3(...cam.forward), Up = new THREE.Vector3(...cam.up);
  const F = F0.clone();                                 // the current view's forward
  const [tanX, tanY] = cam.film_tan;
  camera.position.copy(E0); camera.up.copy(Up); camera.lookAt(E0.clone().add(F));
  camera.fov = 2 * Math.atan(tanY) * 180 / Math.PI; camera.aspect = FILM_W / FILM_H; camera.near = 0.01; camera.far = 3.0;
  camera.updateProjectionMatrix(); camera.updateMatrixWorld();
  // The picture: the film's frame widened at the film's own pixel size, a fixed window in the camera, so that facing
  // front its middle is the film's picture pixel for pixel. The camera turns about the tank's upright axis (and tips
  // about a level one) through the tank's middle at the eye's height. The window holds the tank, its lamp and its
  // reflection at every turn within the limits; the film's frame sits at an offset of whole 18 px steps (the beam's
  // and the lift's coarser grids then fall on the film's).
  const TPX = 2 * tanY / FILM_H;                         // tan of the view angle per pixel
  const PIV = new THREE.Vector3((IN.x0 + IN.x1) / 2, (IN.y0 + IN.y1) / 2, E0.z);
  const rig = (yaw, pitch, e, r, u, f) => {
    const M = new THREE.Matrix4().makeRotationZ(yaw * Math.PI / 180).multiply(new THREE.Matrix4().makeRotationX(-pitch * Math.PI / 180));
    e.copy(E0).sub(PIV).applyMatrix4(M).add(PIV);
    r.set(1, 0, 0).applyMatrix4(M); u.set(0, 0, 1).applyMatrix4(M); f.set(0, 1, 0).applyMatrix4(M);
  };
  const WIN = (() => {
    const g = GLASS, pts = [];
    for (const x of [IN.x0 - g, IN.x1 + g]) for (const y of [IN.y0 - g, IN.y1 + g]) for (const z of [-0.055, IN.z1]) pts.push(new THREE.Vector3(x, y, z));
    pts.push(new THREE.Vector3(0.205, 0.165, 0.525), new THREE.Vector3(0.25, IN.y1, 0.525));
    const e = new THREE.Vector3(), r = new THREE.Vector3(), u = new THREE.Vector3(), f = new THREE.Vector3(), v = new THREE.Vector3();
    let l = 9, rr = -9, b = 9, t = -9;
    for (const yaw of [YAW_LO, YAW_LO / 2, 0, YAW_HI / 2, YAW_HI]) for (const pitch of [PITCH_LO, PITCH_HI]) {
      rig(yaw, pitch, e, r, u, f);
      for (const p of pts) { v.copy(p).sub(e); const d = v.dot(f); l = Math.min(l, v.dot(r) / d); rr = Math.max(rr, v.dot(r) / d); b = Math.min(b, v.dot(u) / d); t = Math.max(t, v.dot(u) / d); }
    }
    const up18 = (px) => Math.ceil(px / 18) * 18, m = 24;
    const ox = up18((-tanX - l) / TPX + m), oy = up18((t - tanY) / TPX + m);
    const w = ox + FILM_W + up18((rr - tanX) / TPX + m), h = oy + FILM_H + up18((-tanY - b) / TPX + m);
    return { ox, oy, w, h };
  })();
  const RT_W = WIN.w, RT_H = WIN.h;
  // the film's frame in the picture, GL pixels (x from the left, y from the bottom)
  const FILM_R = new THREE.Vector4(WIN.ox, RT_H - WIN.oy - FILM_H, FILM_W, FILM_H);
  const view = { yaw: REST.yaw, pitch: REST.pitch, vy: 0, vp: 0, ty: null, tp: null, nudgeY: 0, nudgeP: 0, tiltY: 0, tiltP: 0, drag: false };
  if (CAP && Q.has('yaw')) view.yaw = +Q.get('yaw');
  if (CAP && Q.has('pitch')) view.pitch = +Q.get('pitch');
  const eR = new THREE.Vector3(), eU = new THREE.Vector3();
  function setView() {
    if (ORBIT) return;
    const yaw = view.yaw + view.nudgeY, pitch = view.pitch + view.nudgeP;
    rig(yaw, pitch, camera.position, eR, eU, F);
    camera.up.copy(eU); camera.lookAt(camera.position.clone().add(F)); camera.updateMatrixWorld();
    const n = camera.near, L = -tanX - WIN.ox * TPX, T = tanY + WIN.oy * TPX;
    camera.projectionMatrix.makePerspective(L * n, (L + RT_W * TPX) * n, T * n, (T - RT_H * TPX) * n, n, camera.far);
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    // how far from the film's place: what the film's camera did not see shows its stored light only as the view
    // leaves it, smoothly over the first part of the turn
    const r = Math.hypot(yaw / 20, pitch / 8);
    tank.userData.U.uLeanW.value = THREE.MathUtils.smoothstep(r, 0.0, 1.0);
  }
  // the scape is cut at the panes; the lamp's shadow and the film camera's depth keep the film's whole set
  const clip = (on) => { tank.userData.U.uClipLo.value.set(on ? IN.x0 : -1, on ? IN.y0 : -1, -1); tank.userData.U.uClipHi.value.set(on ? IN.x1 : 2, on ? IN.y1 : 2, 2); };
  clip(true);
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
  const skip = new Set();              // measurement: passes left out
  const pass = (mat, target) => { if (skip.has(mat)) return; postMesh.material = mat; renderer.setRenderTarget(target); renderer.render(post, postCam); };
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
    tank.userData.setDepth(true); clip(false);
    renderer.setClearColor(0xffffff, 1);
    renderer.setRenderTarget(rtSh); renderer.clear(); renderer.render(scene, lampCam);
    renderer.setClearColor(0x000000, 1);
    tank.userData.setDepth(false); clip(true);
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
        vec3 lo = vec3(${IN.x0.toFixed(4)}, ${IN.y0.toFixed(4)}, 0.0), hi = vec3(${IN.x1.toFixed(4)}, ${IN.y1.toFixed(4)}, uWater);
        vec3 inv = 1.0 / (dir + vec3(1e-7));
        vec3 ta = (lo - uEye) * inv, tb = (hi - uEye) * inv;
        vec3 tn = min(ta, tb), tf = max(ta, tb);
        t0 = max(max(tn.x, tn.y), max(tn.z, 0.0)); t1 = min(min(tf.x, tf.y), min(tf.z, tHit));
        return t1 > t0;
      }`;
  const camU = () => ({ tDepth: { value: depthTex }, uInvProj: { value: invProj }, uCamW: { value: camera.matrixWorld }, uEye: { value: camera.position } });
  // the light the water scatters toward the eye (single scattering of the lamp, its shadows cut in), at half size
  const SC_W = RT_W / 3, SC_H = RT_H / 3;   // the beam's scatter is drawn at a third of the size and blurred (it has no fine detail)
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
          float j = h12(gl_FragCoord.xy - vec2(${FILM_R.x / 3}.0, ${FILM_R.y / 3}.0) + 17.0 * mod(uF, 61.0));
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
      uStill: tank.userData.U.uStill, uStillRange: tank.userData.U.uStillRange, uStillK: tank.userData.U.uStillK, uLeanW: tank.userData.U.uLeanW,
      uFilmR: { value: FILM_R }, uWin: { value: new THREE.Vector2(RT_W, RT_H) },
      uBP: { value: WU.uLP.value.clone().add(new THREE.Vector3(...BEAM_SHIFT)) }, uBD: { value: WU.uLD.value.clone().normalize() } }, WU),
    vertexShader: FSQ_VS,
    fragmentShader: /* glsl */`
      ${WATER_GLSL}
      ${RAY_GLSL}
      uniform sampler2D tCol, tScN, tScW, uStill; uniform vec3 uBP, uBD; uniform vec2 uK, uPx, uStillRange, uWin; uniform float uStillK, uLeanW; uniform vec4 uFilmR;
      void main() {
        vec2 fuv = (vUv * uWin - uFilmR.xy) / uFilmR.zw;     // where in the film's frame (facing front, the film's picture)
        bool inFilm = all(greaterThanEqual(fuv, vec2(0.0))) && all(lessThanEqual(fuv, vec2(1.0)));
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
            float inside = smoothstep(0.02, 0.04, S.y) * step(${IN.x0.toFixed(4)}, S.x) * step(S.x, ${IN.x1.toFixed(4)}) * step(S.y, ${IN.y1.toFixed(4)});
            // seen from the film's place, where the film's fuller leaflets cover the gap, the film's picture
            vec3 v = inFilm ? texture2D(uStill, vec2(fuv.x, 1.0 - fuv.y)).rgb : vec3(0.0);
            vec3 sc = uStillK * max(exp2(v * (uStillRange.y - uStillRange.x) + uStillRange.x) - exp2(uStillRange.x), 0.0);
            vec3 g = vec3(${GAP.map((x) => x.toFixed(5)).join(', ')});
            bg = max(g, sc * (1.0 - uLeanW)) * inside;
          }
        }
        surf += (1.0 - sv.a) * bg;
        // through the openings in the ceiling the view meets the surface from below, which mirrors what is under it
        // (total reflection): the growth just below the opening's lower edge, at the same distance again
        // (an opening: empty here or beside, with the ceiling on both sides along the row)
        if (inFilm && fuv.y > 0.95) {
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
        // turned away from the film's place: where the surface stands nearer than the beam (a wall in front of it), the
        // blurred glow cannot sit on it (facing front uLeanW is 0 and nothing changes)
        if (uLeanW > 0.0) {
          float dd = texture2D(tDepth, vUv).r;
          if (dd < 1.0) {
            vec4 v = uInvProj * vec4(vUv * 2.0 - 1.0, dd * 2.0 - 1.0, 1.0); v /= v.w;
            vec3 P = (uCamW * v).xyz, d = normalize(P - uEye), w0 = uEye - uBP;
            float b = dot(d, uBD), tb = (b * dot(uBD, w0) - dot(d, w0)) / max(1.0 - b * b, 1e-4);
            S *= 1.0 - smoothstep(0.01, 0.035, tb - length(P - uEye)) * uLeanW;
          }
        }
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
  // the film's place of what a pixel shows (the map sticks to the scape as the tank turns); where nothing of the
  // scape is, the film's frame on the picture
  const FILM_GLSL = /* glsl */`
      uniform vec3 uFE, uFR, uFU, uFF; uniform vec2 uFT;
      vec2 filmUV(vec2 uv, float d) {
        vec2 s = (uv * vec2(${RT_W}.0, ${RT_H}.0) - vec2(${FILM_R.x}.0, ${FILM_R.y}.0)) / vec2(${FILM_W}.0, ${FILM_H}.0);
        if (d >= 1.0) return s;
        vec4 v = uInvProj * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0); v /= v.w;
        vec3 q = (uCamW * v).xyz - uFE; float z = dot(q, uFF);
        return 0.5 + 0.5 * vec2(dot(q, uFR), dot(q, uFU)) / (max(z, 1e-4) * uFT);
      }
      bool inside01(vec2 f) { return all(greaterThanEqual(f, vec2(0.0))) && all(lessThanEqual(f, vec2(1.0))); }`;
  const filmU = () => ({ uFE: { value: E0 }, uFR: { value: new THREE.Vector3(...cam.right) }, uFU: { value: Up }, uFF: { value: F0 },
    uFT: { value: new THREE.Vector2(tanX, tanY) }, uInvProj: { value: invProj }, uCamW: { value: camera.matrixWorld } });
  const softMat = new THREE.ShaderMaterial({ uniforms: Object.assign({ tSrc: { value: null }, tSig: { value: softTex }, uDir: { value: new THREE.Vector2() },
      uR: { value: new THREE.Vector2(...SOFT_RANGE) }, uFlat: { value: -1 }, tDepth: { value: depthTex }, uFirst: { value: 1 } }, filmU()), vertexShader: FSQ_VS,
    // the first pass weighs the surfaces only (an empty pixel adds nothing, so a leaf's edge does not darken toward
    // the empty black): it writes the softened colour premultiplied by its coverage, and the coverage in alpha
    fragmentShader: `uniform sampler2D tSrc, tSig, tDepth; uniform vec2 uDir, uR; uniform float uFlat, uFirst; varying vec2 vUv;
      uniform mat4 uInvProj, uCamW;
      ${FILM_GLSL}
      void main() { vec2 f = filmUV(vUv, texture2D(tDepth, vUv).r);
        float sg = uFlat > 0.0 ? uFlat : inside01(f) ? mix(uR.x, uR.y, texture2D(tSig, vec2(f.x, 1.0 - f.y)).r) : ${SOFT.toFixed(2)};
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
  const cocK = (0.035 / cam.dof.fstop) * 0.035 / (cam.dof.focus - 0.035) / 0.024 * FILM_W;   // CoC px = cocK |z - f| / z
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
  // ---- the glass, the table and the room, worked out per pixel on the lit picture (linear light, before the grade):
  // the panes' loss at a slant, their edges, the silicone in the corners, the waterline, the rim; and the table's
  // dim, soft reflection of all that. Nothing is lit here that the tank does not light: the edges and the waterline
  // carry the tank's own light from just inside them (tQ: the picture blurred at a quarter size).
  const QW = Math.ceil(RT_W / 4), QH = Math.ceil(RT_H / 4);
  const rtQ = rt(QW, QH, { type: HF }), rtQT = rt(QW, QH, { type: HF }), rtQB = rt(QW, QH, { type: HF });
  const quarterMat = new THREE.ShaderMaterial({ uniforms: { tSrc: { value: rtLin.texture }, uPx: { value: new THREE.Vector2(1 / RT_W, 1 / RT_H) } }, vertexShader: FSQ_VS,
    fragmentShader: `uniform sampler2D tSrc; uniform vec2 uPx; varying vec2 vUv;
      void main() { vec3 s = vec3(0.0); for (int y = 0; y < 2; y++) for (int x = 0; x < 2; x++) s += texture2D(tSrc, vUv + (vec2(float(x), float(y)) - 0.5) * 2.0 * uPx).rgb; gl_FragColor = vec4(s * 0.25, 1.0); }`,
    depthTest: false, depthWrite: false });
  const rtLin2 = rt(RT_W, RT_H, { type: HF });
  const G6 = GLASS.toFixed(4);
  const glassMat = new THREE.ShaderMaterial({
    uniforms: Object.assign(camU(), { tLin: { value: rtLin.texture }, tQ: { value: rtQB.texture }, uVP: { value: new THREE.Matrix4() },
      uEdge: { value: new THREE.Vector4(0.22, 0.62, 0.42, 1.0) }, uMean: { value: 0.01 }, uTableK: { value: 0.55 } }),
    vertexShader: FSQ_VS,
    fragmentShader: /* glsl */`
      uniform sampler2D tDepth, tLin, tQ; uniform mat4 uInvProj, uCamW, uVP; uniform vec3 uEye; uniform vec4 uEdge; uniform float uMean, uTableK; varying vec2 vUv;
      const vec3 ILO = vec3(${IN.x0.toFixed(4)}, ${IN.y0.toFixed(4)}, 0.0), IHI = vec3(${IN.x1.toFixed(4)}, ${IN.y1.toFixed(4)}, ${IN.z1.toFixed(4)});
      const float G = ${G6}, WL = ${S.water.toFixed(4)};
      const vec3 BLO = ILO - vec3(G, G, G), BHI = vec3(IHI.xy + vec2(G), IHI.z);
      vec2 toUV(vec3 P) { vec4 c = uVP * vec4(P, 1.0); return c.xy / c.w * 0.5 + 0.5; }
      float fres(float c) { float m = 1.0 - clamp(c, 0.0, 1.0); return 0.04 + 0.96 * m * m * m * m * m; }
      // the ray's entry into the glass box (and the face's outward normal)
      bool enter(vec3 o, vec3 d, out float t, out vec3 n) {
        vec3 inv = 1.0 / (d + vec3(1e-7)); vec3 ta = (BLO - o) * inv, tb = (BHI - o) * inv;
        vec3 tn = min(ta, tb), tf = max(ta, tb);
        t = max(max(tn.x, tn.y), tn.z); float t1 = min(min(tf.x, tf.y), tf.z);
        if (t1 < max(t, 0.0) || t < 0.0) return false;
        n = t == tn.x ? vec3(-sign(d.x), 0.0, 0.0) : t == tn.y ? vec3(0.0, -sign(d.y), 0.0) : vec3(0.0, 0.0, -sign(d.z));
        return true;
      }
      // a pane's edge seen end-on (or the light caught inside the glass at the rim): the long path through green
      // glass, lit by the tank's light just inside it
      vec3 edgeL(vec2 uv, float k) { vec3 l = texture2D(tQ, uv).rgb; return uEdge.rgb * (dot(l, vec3(0.3, 0.5, 0.2)) * 0.18 + uMean * 0.03) * k; }
      // what a ray entering the glass at Pe through the face with normal n shows, given what lies behind (behind)
      vec3 glass(vec3 Pe, vec3 d, vec3 n, vec3 behind, vec2 uv) {
        float c = abs(dot(d, n));
        vec3 dr = refract(d, n, 1.0 / 1.5);
        float cr = abs(dot(dr, n));
        vec3 Pi = Pe + dr * (G / max(cr, 0.05));
        // the panes' loss at a slant, as a share of the loss head-on (facing front nothing changes)
        vec3 T = vec3((1.0 - fres(c)) / 0.96) * pow(vec3(0.985, 0.995, 0.988), vec3(1.0 / cr - 1.0));
        if (n.z > 0.5) {                                 // from above: the open top, or a pane's top edge
          if (all(greaterThan(Pe.xy, ILO.xy)) && all(lessThan(Pe.xy, IHI.xy))) return behind;
          return edgeL(uv, 1.4);
        }
        if (n.z < -0.5) return behind * T;
        if (Pe.z < 0.0) return edgeL(uv, 1.8);          // the bottom pane's edge: where the tank stands
        bool front = abs(n.y) > 0.5;
        // the face's own edges: the front and back panes run the full width, the side panes sit between them
        if (!front && (Pe.y < ILO.y || Pe.y > IHI.y)) return edgeL(uv, 1.2);
        if (Pi.z > IHI.z) return edgeL(uv, 1.3);          // caught at the rim from inside the glass
        if (front && (Pi.x < ILO.x || Pi.x > IHI.x)) return edgeL(uv, 1.0) * T;   // a side pane's edge, end-on
        if (!front && (Pi.y < ILO.y || Pi.y > IHI.y)) return edgeL(uv, 1.0) * T;
        // silicone in the inside corners: a dark bead
        float a = front ? min(Pi.x - ILO.x, IHI.x - Pi.x) : min(Pi.y - ILO.y, IHI.y - Pi.y);
        float sil = 1.0 - smoothstep(0.0025, 0.0045, min(a, Pi.z));
        vec3 o = behind * T;
        o = mix(o, o * 0.12 + edgeL(uv, 0.25), sil);
        // the waterline on the glass: the meniscus climbs the pane and turns the tank's light toward the eye
        float m = smoothstep(WL - 0.0011, WL - 0.0004, Pi.z) * (1.0 - smoothstep(WL + 0.0004, WL + 0.0011, Pi.z));
        vec3 lit = max(texture2D(tQ, uv).rgb, texture2D(tQ, uv - vec2(0.0, 0.006)).rgb);
        o = mix(o, lit * vec3(0.95, 1.0, 1.02) * 0.45, m * 0.85);
        return o;
      }
      void main() {
        vec3 col = texture2D(tLin, vUv).rgb;
        float dd = texture2D(tDepth, vUv).r;
        vec4 v = uInvProj * vec4(vUv * 2.0 - 1.0, min(dd, 0.99999) * 2.0 - 1.0, 1.0); v /= v.w;
        vec3 P = (uCamW * v).xyz, d = normalize(P - uEye);
        float ts = dd < 1.0 ? length(P - uEye) : 1e9;
        float t; vec3 n;
        if (enter(uEye, d, t, n) && t < ts + 1e-4) {
          col = glass(uEye + d * t, d, n, col, vUv);
        } else if (d.z < 0.0 && dd >= 1.0) {
          // the table (dark, satin): what it mirrors of the tank, softer the farther it lies from the reflected point
          float tt = (-G - uEye.z) / d.z; vec3 Pt = uEye + d * tt;
          vec3 r = vec3(d.x, d.y, -d.z), rn; float tr;
          col = vec3(0.0);
          if (enter(Pt, r, tr, rn)) {
            vec3 Q = Pt + r * tr; vec2 q = toUV(Q);
            float soft = smoothstep(0.004, 0.05, tr);
            vec3 seen = mix(texture2D(tLin, q).rgb, texture2D(tQ, q).rgb, soft);
            // a satin top: the reflection blurs and fades within a few centimetres of the tank's foot
            col = glass(Q, r, rn, seen, q) * fres(-d.z) * uTableK * (1.0 - 0.5 * soft) * (1.0 - smoothstep(0.012, 0.045, Q.z));
          }
        }
        gl_FragColor = vec4(col, 1.0);
      }`,
    depthTest: false, depthWrite: false,
  });
  function glassPass() {
    pass(quarterMat, rtQ);
    blur2(rtQ, rtQT, rtQB, QW, QH, 2.5);
    glassMat.uniforms.uVP.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    pass(glassMat, rtLin2);
  }
  const graded = DOF_K > 0 ? rtDof : rtLin2;
  // the local lift is worked out over the film's frame in the picture and held at its edges beyond (the film's
  // exposure, as the eye takes it in the middle of the tank)
  const logMat = new THREE.ShaderMaterial({ uniforms: { tSrc: { value: graded.texture }, uPx: { value: new THREE.Vector2(1 / RT_W, 1 / RT_H) } },
    vertexShader: FSQ_VS, fragmentShader: `uniform sampler2D tSrc; uniform vec2 uPx; varying vec2 vUv;
      void main() { vec2 o = floor(vUv * vec2(${LW}.0, ${LH}.0)) * 9.0 + vec2(${FILM_R.x}.0, ${FILM_R.y}.0); float s = 0.0;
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
      void main() { vec2 fuv = clamp((vUv * vec2(${RT_W}.0, ${RT_H}.0) - vec2(${FILM_R.x}.0, ${FILM_R.y}.0)) / vec2(${FILM_W}.0, ${FILM_H}.0), 0.0, 1.0);
        gl_FragColor = vec4(gradeLin(texture2D(tSrc, vUv).rgb, texture2D(tL, fuv).r), 1.0); }`, depthTest: false, depthWrite: false });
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
  const pxPerTan = FILM_H / (2 * tanY);
  specks.material.uniforms.uPx.value = pxPerTan; specks.material.uniforms.uDpr.value = 1;
  food.material.uniforms.uPx.value = pxPerTan; food.material.uniforms.uDpr.value = 1;
  const blurMat = new THREE.ShaderMaterial({
    uniforms: { tSrc: { value: null }, uDir: { value: new THREE.Vector2() } }, vertexShader: FSQ_VS,
    fragmentShader: `uniform sampler2D tSrc; uniform vec2 uDir; varying vec2 vUv;
      void main() { vec4 s = vec4(0.0); float wt = 0.0;
        for (int i = -3; i <= 3; i++) { float w = exp(-0.5 * float(i * i) / (${FISH_BLUR} * ${FISH_BLUR})); s += texture2D(tSrc, vUv + uDir * float(i)) * w; wt += w; }
        gl_FragColor = s / wt; }`, depthTest: false, depthWrite: false });
  const grainMat = new THREE.ShaderMaterial({
    uniforms: Object.assign({ tSrc: { value: rtGrade.texture }, tFish: { value: rtBlurB.texture }, tAmp: { value: grainTex }, tDepth: { value: depthTex },
      uAmp: { value: 16 / 3.158 }, uF: { value: 0 }, uK: { value: new THREE.Vector3(GRAIN.slow, GRAIN.fresh, GRAIN.chroma) } }, filmU()),
    vertexShader: FSQ_VS,
    fragmentShader: /* glsl */`
      uniform sampler2D tSrc, tFish, tAmp, tDepth; uniform float uF, uAmp; uniform vec3 uK; varying vec2 vUv;
      uniform mat4 uInvProj, uCamW;
      ${FILM_GLSL}
      // off the film's frame (the glass, the table, the room, the scape the film did not see): the film's grain
      // amplitude at the same brightness (the median of the measured map in bins of the picture's brightness)
      float ampAt(float L) {
        const float xs[8] = float[8](0.0, 2.5, 7.5, 15.0, 30.0, 60.0, 110.0, 200.0);
        const float ys[8] = float[8](0.0, 3.0, 13.0, 27.0, 58.0, 107.0, 124.0, 77.0);
        float x = L * 255.0, a = ys[7];
        for (int i = 0; i < 7; i++) if (x < xs[i + 1]) { a = mix(ys[i], ys[i + 1], (x - xs[i]) / (xs[i + 1] - xs[i])); break; }
        return a / 255.0;
      }
      float h(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z) - 0.5; }
      float lat(vec2 q, float t) { vec2 i = floor(q), f = fract(q);
        return mix(mix(h(vec3(i, t)), h(vec3(i + vec2(1, 0), t)), f.x), mix(h(vec3(i + vec2(0, 1), t)), h(vec3(i + vec2(1, 1), t)), f.x), f.y); }
      void main() {
        vec4 fsh = texture2D(tFish, vUv);
        vec3 c = texture2D(tSrc, vUv).rgb * (1.0 - fsh.a) + fsh.rgb;
        vec2 q = (gl_FragCoord.xy - vec2(${FILM_R.x}.0, ${FILM_R.y}.0)) / 2.6;
        float k = uF / 10.0, k0 = floor(k), w = smoothstep(0.0, 1.0, k - k0);
        float slow = mix(lat(q, k0), lat(q + 17.3, k0 + 1.0), w) / sqrt(1.0 - 2.0 * w * (1.0 - w));
        float fresh = lat(q + 41.7, 1000.0 + uF);
        float n = slow * uK.x + fresh * uK.y;
        vec2 f = filmUV(vUv, texture2D(tDepth, vUv).r);
        float a = inside01(f) ? texture2D(tAmp, vec2(f.x, 1.0 - f.y)).r : ampAt(dot(c, vec3(0.2126, 0.7152, 0.0722)));
        float s = pow(a * uAmp, 0.85);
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
    // the picture whole, as large as fits (the room's black on whichever sides are spare)
    cssH = Math.min(vh, Math.floor(vw * RT_H / RT_W)); cssW = Math.round(cssH * RT_W / RT_H);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (CAP) { cssW = RT_W; cssH = RT_H; Object.assign(canvas.style, { position: 'absolute', left: '0', top: '0' }); }
    renderer.setPixelRatio(dpr); renderer.setSize(cssW, cssH, true);
  }
  window.addEventListener('resize', resize); resize();

  // ---- input: drag (or the arrow keys) turns the tank, with a little inertia and soft limits; the phone's tilt
  // nudges it a few degrees; a tap drops food or startles the shoal
  const DRAG_DEG = 70;                  // degrees of turn for a drag across the whole picture
  const clampV = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const over = (v, lo, hi) => (v > hi ? v - hi : v < lo ? v - lo : 0);
  let tilt0 = null;
  function onTilt(e) {
    if (e.beta == null || e.gamma == null) return;
    if (!tilt0) tilt0 = { b: e.beta, g: e.gamma };
    // the rest position drifts slowly, so the tank re-centres when the phone is held a new way
    tilt0.b += (e.beta - tilt0.b) * 0.004; tilt0.g += (e.gamma - tilt0.g) * 0.004;
    const gx = clampV((e.gamma - tilt0.g) / 18, -1, 1), gy = clampV((e.beta - tilt0.b) / 18, -1, 1);
    view.tiltY = -gx * 4; view.tiltP = gy * 1.5;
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
      const t = tmp.set(...best.p).sub(camera.position).dot(F) / ray.dot(F);   // at the fish's depth along the view
      shoal.startle([camera.position.x + ray.x * t, camera.position.y + ray.y * t, camera.position.z + ray.z * t]);
      return;
    }
    // otherwise food, where the tap's ray (through the turned glass) reaches the clearing (y about 0.14), kept inside
    // where the fish swim
    const t = (0.14 - camera.position.y) / ray.y;
    const [lo, hi] = cam.fish_bounds;
    const x = Math.max(lo[0] + 0.01, Math.min(hi[0] - 0.01, camera.position.x + ray.x * t));
    const y = Math.max(lo[1] + 0.005, Math.min(hi[1] - 0.01, camera.position.y + ray.y * t));
    shoal.dropFood(x, y);
  }
  let down = null;
  // a drag may start anywhere on the page (the black beside the tank too); a tap only counts on the picture
  document.addEventListener('pointerdown', (e) => {
    askTilt(); if (down) return;
    if (e.target !== canvas && e.target !== document.body && e.target !== document.documentElement) return;
    down = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), lx: e.clientX, ly: e.clientY, lt: performance.now() };
    view.ty = view.tp = null; view.vy = view.vp = 0;
    try { canvas.setPointerCapture(e.pointerId); } catch (_) { /* not every pointer can be captured */ }
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!down || e.pointerId !== down.id || ORBIT) return;
    if (!view.drag && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 8) return;
    view.drag = true;
    const r = canvas.getBoundingClientRect(), k = DRAG_DEG / Math.min(r.width, window.innerWidth), now = performance.now();
    // past a limit the turn gives less and less (a soft stop)
    const give = (o) => 1 / (1 + Math.abs(o) / 2.5) ** 2;
    const dy = -(e.clientX - down.lx) * k, dp = (e.clientY - down.ly) * k * 0.6;
    view.yaw = clampV(view.yaw + dy * give(over(view.yaw, YAW_LO, YAW_HI)), YAW_LO - 3, YAW_HI + 3);
    view.pitch = clampV(view.pitch + dp * give(over(view.pitch, PITCH_LO, PITCH_HI)), PITCH_LO - 1.5, PITCH_HI + 1.5);
    const dt = Math.max(now - down.lt, 1) / 1000, a = Math.min(1, dt / 0.05);
    view.vy += (dy / dt - view.vy) * a; view.vp += (dp / dt - view.vp) * a;
    down.lx = e.clientX; down.ly = e.clientY; down.lt = now;
  });
  const release = (e) => {
    if (!down || e.pointerId !== down.id) return;
    const r = canvas.getBoundingClientRect(), on = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    if (!view.drag && !ORBIT && on && e.type === 'pointerup' && performance.now() - down.t < 600) tap(e.clientX, e.clientY);
    if (performance.now() - down.lt > 80 || reduced.matches) view.vy = view.vp = 0;   // held still before letting go: no throw
    view.vy = clampV(view.vy, -120, 120); view.vp = clampV(view.vp, -40, 40);
    view.drag = false; down = null;
  };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  canvas.addEventListener('keydown', (e) => {
    // keyboard: Enter or space drops food in the middle of the frame; the arrow keys turn the tank
    if (e.key === 'Enter' || e.key === ' ') { const [lo, hi] = cam.fish_bounds; shoal.dropFood((lo[0] + hi[0]) / 2 + 0.03, 0.13); e.preventDefault(); return; }
    const step = { ArrowLeft: [8, 0], ArrowRight: [-8, 0], ArrowUp: [0, -2], ArrowDown: [0, 2] }[e.key];
    if (!step) return;
    view.ty = clampV((view.ty ?? view.yaw) + step[0], YAW_LO, YAW_HI); view.tp = clampV((view.tp ?? view.pitch) + step[1], PITCH_LO, PITCH_HI);
    view.vy = view.vp = 0; e.preventDefault();
  });

  // ---- a frame
  let f24 = 0, f24t = 0, tSec = 0;
  // the heavy passes only cover the tank's rectangle on the picture (its glass, lamp and reflection, with room for the
  // blurs); the rest of the picture is the dark room
  const boxPts = [];
  for (const x of [IN.x0 - GLASS, IN.x1 + GLASS]) for (const y of [IN.y0 - GLASS, IN.y1 + GLASS]) for (const z of [-0.06, IN.z1]) boxPts.push(new THREE.Vector3(x, y, z));
  boxPts.push(new THREE.Vector3(...S.lamp.pos).setZ(0.54), new THREE.Vector3(S.lamp.pos[0], IN.y1, 0.54));
  const vq = new THREE.Vector3(), frameRTs = [];
  function setRect() {
    // (the film's frame always: the lift is read there)
    let x0 = FILM_R.x / RT_W * 2 - 1, x1 = (FILM_R.x + FILM_W) / RT_W * 2 - 1, y0 = FILM_R.y / RT_H * 2 - 1, y1 = (FILM_R.y + FILM_H) / RT_H * 2 - 1;
    for (const p of boxPts) { vq.copy(p).project(camera); x0 = Math.min(x0, vq.x); x1 = Math.max(x1, vq.x); y0 = Math.min(y0, vq.y); y1 = Math.max(y1, vq.y); }
    const m = 40;
    const u0 = Math.max(0, (x0 * 0.5 + 0.5) - m / RT_W), u1 = Math.min(1, (x1 * 0.5 + 0.5) + m / RT_W);
    const v0 = Math.max(0, (y0 * 0.5 + 0.5) - m / RT_H), v1 = Math.min(1, (y1 * 0.5 + 0.5) + m / RT_H);
    for (const r of frameRTs) {
      const w = r.width, h = r.height, a = Math.floor(u0 * w), b = Math.floor(v0 * h);
      r.scissor.set(a, b, Math.ceil(u1 * w) - a, Math.ceil(v1 * h) - b); r.scissorTest = !ORBIT;
    }
  }
  // the lift is a wide, slow blur of the picture: between input it is brought up to date every other frame
  let liftN = 0;
  function draw(liftNow = true) {
    camera.updateMatrixWorld();
    if (!frameRTs.length) frameRTs.push(rtScene, rtSoftT, rtSoft, rtScat, rtScT, rtScN, rtScQ, rtScQT, rtScW, rtLin, rtQ, rtQT, rtQB, rtLin2, rtGrade, rtFish, rtBlurA, rtBlurB);
    setRect();
    // the scatter's blurs reach past the rectangle: what lies outside it must be black, not an earlier view's
    for (const r of [rtScat, rtScT, rtScN, rtScQ, rtScQT, rtScW]) { r.scissorTest = false; renderer.setRenderTarget(r); renderer.clear(); r.scissorTest = !ORBIT; }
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
    renderer.autoClear = false; renderer.render(objScene, camera); renderer.autoClear = true;
    waterPass();
    mark('glass');
    glassPass();
    mark('dof');
    if (DOF_K > 0) pass(dofMat, rtDof);
    mark('lift + grade');
    if (liftNow) {
      pass(logMat, rtLa);
      for (let i = 0; i < 3; i++) {
        boxMat.uniforms.tSrc.value = rtLa.texture; boxMat.uniforms.uDir.value.set(1 / LW, 0); pass(boxMat, rtLb);
        boxMat.uniforms.tSrc.value = rtLb.texture; boxMat.uniforms.uDir.value.set(0, 1 / LH); pass(boxMat, rtLa);
      }
      pass(liftMat, rtLift);
    }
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
    // the room outside the rectangle: black (the grain is nothing on black)
    rtPic.scissor.copy(rtGrade.scissor); rtPic.scissorTest = false; renderer.setRenderTarget(rtPic); renderer.clear(); rtPic.scissorTest = !ORBIT;
    pass(grainMat, rtPic);
    pass(presentMat, null);
    mark(null);
  }
  // the turn between input: the throw coasts and dies away; past a limit a spring brings it back; a key's step eases in.
  // With reduced motion: no coasting, no spring (the turn is held at the limits), a key's step is taken at once.
  function stepView(dt) {
    const red = reduced.matches;
    if (view.ty != null || view.tp != null) {
      const e = red ? 1 : 1 - Math.exp(-dt / 0.18);
      if (view.ty != null) { view.yaw += (view.ty - view.yaw) * e; if (Math.abs(view.ty - view.yaw) < 0.01) view.ty = null; }
      if (view.tp != null) { view.pitch += (view.tp - view.pitch) * e; if (Math.abs(view.tp - view.pitch) < 0.01) view.tp = null; }
    }
    if (!view.drag) {
      if (red) { view.vy = view.vp = 0; view.yaw = clampV(view.yaw, YAW_LO, YAW_HI); view.pitch = clampV(view.pitch, PITCH_LO, PITCH_HI); }
      else {
        for (const [k, kv, lo, hi] of [['yaw', 'vy', YAW_LO, YAW_HI], ['pitch', 'vp', PITCH_LO, PITCH_HI]]) {
          const o = over(view[k], lo, hi);
          view[kv] *= Math.exp(-dt / (o ? 0.08 : 0.32));
          if (o) view[kv] -= o * 60 * dt;
          view[k] = clampV(view[k] + view[kv] * dt, lo - 3, hi + 3);
          if (Math.abs(view[kv]) < 0.02 && Math.abs(over(view[k], lo, hi)) < 0.01) view[kv] = 0;
        }
      }
    }
    const e = 1 - Math.exp(-dt / 0.4);
    view.nudgeY += (view.tiltY - view.nudgeY) * e; view.nudgeP += (view.tiltP - view.nudgeP) * e;
  }
  function advance(dt) {
    stepView(dt);
    setView();
    tSec += dt;
    f24t += dt; while (f24t >= 1 / 24) { f24t -= 1 / 24; f24++; }
    shoal.step(dt); shoal.write(meshes);
    food.userData.update(shoal.flakes);
    if (controls) controls.update();
    draw((liftN++ & 1) === 0);
  }
  shadowPass();
  // ---- what the front view can see: an ID picture of the tufts at twice the size (the surfaces as occluders), read
  // once; each tuft group then draws its seen instances only (they are moved to the front of its buffers). The debug
  // orbit keeps them all.
  const culled = { before: 0, after: 0 };
  function cullHidden() {
    const idMat = (base) => new THREE.ShaderMaterial({ uniforms: { uBase: { value: base }, uClipLo: tank.userData.U.uClipLo, uClipHi: tank.userData.U.uClipHi }, side: THREE.DoubleSide,
      vertexShader: `attribute vec3 iPos; attribute vec4 iQuat; attribute float iScale; flat out float vId; out vec3 vW; uniform float uBase;
        vec3 qrot(vec4 q, vec3 v) { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
        void main() { vId = uBase + float(gl_InstanceID) + 1.0; vW = iPos + qrot(iQuat, position * iScale); gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0); }`,
      fragmentShader: `flat in float vId; in vec3 vW; uniform vec3 uClipLo, uClipHi;
        void main() { if (any(lessThan(vW, uClipLo)) || any(greaterThan(vW, uClipHi))) discard;
          float i = vId; gl_FragColor = vec4(mod(i, 256.0), mod(floor(i / 256.0), 256.0), floor(i / 65536.0), 255.0) / 255.0; }` });
    const kids = tank.children, saved = kids.map((m) => m.material);
    const bases = []; let base = 0;
    kids.forEach((m, i) => { if (i === 0) { m.material = tank.userData.occluder; return; } bases[i] = base; m.material = idMat(base); base += m.geometry.instanceCount; });
    const seen = new Uint8Array(base + 1);
    const count = (cm, W2, H2, need) => {
      const rtId = rt(W2, H2, { depthBuffer: true, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
      renderer.setRenderTarget(rtId); renderer.setClearColor(0x000000, 1); renderer.clear(); renderer.render(scene, cm);
      const px = new Uint8Array(W2 * H2 * 4); renderer.readRenderTargetPixels(rtId, 0, 0, W2, H2, px); rtId.dispose();
      const cnt = new Uint16Array(base + 1);
      for (let i = 0; i < W2 * H2; i++) { const id = px[4 * i] + 256 * px[4 * i + 1] + 65536 * px[4 * i + 2]; if (id && cnt[id - 1] < 65535) cnt[id - 1]++; }
      for (let k = 0; k < base; k++) if (cnt[k] >= need) seen[k] = 1;
    };
    // the film's frame from the film's place at twice the size: a tuft on fewer than CULL_PX of those pixels (under a
    // pixel of the picture) is dropped, as the front-only page did
    const fc = new THREE.PerspectiveCamera(camera.fov, FILM_W / FILM_H, camera.near, camera.far);
    fc.position.copy(E0); fc.up.copy(Up); fc.lookAt(E0.clone().add(F0)); fc.updateMatrixWorld();
    count(fc, FILM_W * 2, FILM_H * 2, CULL_PX);
    // and the whole picture, at the picture's size, from the places the turning reaches: a tuft on any pixel stays
    const v0 = { yaw: view.yaw, pitch: view.pitch, nudgeY: view.nudgeY, nudgeP: view.nudgeP };
    view.nudgeY = view.nudgeP = 0;
    for (const [yw, pt] of [[0, 0], [YAW_LO, 0], [YAW_LO / 2, 0], [YAW_HI / 2, 0], [YAW_HI, 0], [YAW_LO, PITCH_HI], [YAW_HI, PITCH_HI], [0, PITCH_HI], [0, PITCH_LO]]) {
      view.yaw = yw; view.pitch = pt; setView(); count(camera, RT_W, RT_H, CULL_SIDE);
    }
    Object.assign(view, v0); setView();
    kids.forEach((m, i) => { m.material = saved[i]; });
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
  }
  // ---- the scape's outer faces, as the film's set built them, pressed onto the side and back panes: their stored light
  // rendered once from outside (the whole set, before the cull); and the ground's light just behind the front pane,
  // for the substrate's face against it
  const objScene = new THREE.Scene();
  let topMaps = null;
  const TU0 = tank.userData.U;
  function orthoMap(pos, look, up, hw, hh, w, h, lo, hi, mode) {
    const oc = new THREE.OrthographicCamera(-hw, hw, hh, -hh, 0.001, 1.5);
    oc.position.copy(pos); oc.up.copy(up); oc.lookAt(pos.clone().add(look)); oc.updateMatrixWorld();
    const r = rt(w, h, { type: mode || h < 8 ? THREE.FloatType : HF, depthBuffer: true });
    TU0.uClipLo.value.copy(lo); TU0.uClipHi.value.copy(hi);
    if (mode) { TU0.uDepthMode.value = mode; tank.userData.setDepth(true); }
    renderer.setClearColor(0x000000, 0); renderer.setRenderTarget(r); renderer.clear(); renderer.render(scene, oc); renderer.setClearColor(0x000000, 1);
    if (mode) { tank.userData.setDepth(false); TU0.uDepthMode.value = 0; }
    clip(true);
    return { rt: r, tex: r.texture, vp: new THREE.Matrix4().multiplyMatrices(oc.projectionMatrix, oc.matrixWorldInverse) };
  }
  {
    const V = (x, y, z) => new THREE.Vector3(x, y, z), all0 = V(-1, -1, -1), all1 = V(2, 2, 2), Z = V(0, 0, 1);
    const yc = (IN.y0 + IN.y1) / 2, xc = (IN.x0 + IN.x1) / 2, zc = IN.z1 / 2, hz = IN.z1 / 2 + 0.002;
    const L = orthoMap(V(IN.x0 - 0.2, yc, zc), V(1, 0, 0), Z, (IN.y1 - IN.y0) / 2 + 0.002, hz, 256, 384, all0, all1, 0);
    const R = orthoMap(V(IN.x1 + 0.2, yc, zc), V(-1, 0, 0), Z, (IN.y1 - IN.y0) / 2 + 0.002, hz, 256, 384, all0, all1, 0);
    const B = orthoMap(V(xc, IN.y1 + 0.2, zc), V(0, -1, 0), Z, (IN.x1 - IN.x0) / 2 + 0.002, hz, 256, 384, all0, all1, 0);
    const hw = (IN.x1 - IN.x0) / 2 + 0.004, tlo = V(-1, 0.001, -1), thi = V(2, 0.009, 0.06);
    const Tc = orthoMap(V(xc, 0.005, 0.2), V(0, 0, -1), V(0, 1, 0), hw, 0.004, 512, 4, tlo, thi, 0);
    const Tz = orthoMap(V(xc, 0.005, 0.2), V(0, 0, -1), V(0, 1, 0), hw, 0.004, 512, 4, tlo, thi, 2);
    // the light spreads sideways in the sand (and the height is taken smooth): blurred along the pane, about 1 cm
    const tmpT = rt(512, 4, { type: THREE.FloatType }), tmpZ = rt(512, 4, { type: THREE.FloatType }), Tz2 = rt(512, 4, { type: THREE.FloatType }), Tc2 = rt(512, 4, { type: THREE.FloatType });
    topMaps = { Tc2, Tz2 };
    blur2(Tc.rt, tmpT, Tc2, 512, 4, 16); blur2(Tz.rt, tmpZ, Tz2, 512, 4, 4);
    TU0.uTopMap.value = Tc2.texture; TU0.uTopZ.value = Tz2.texture; TU0.uTopX.value.set(xc - hw, xc + hw); TU0.uCutOn.value = 1;
    const ztop = 0.4178, e = 0.0002;
    const quad = (a, b, c, d) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([...a, ...b, ...c, ...a, ...c, ...d]), 3)); return g; };
    const xl = IN.x0 + e, xr = IN.x1 - e, yb = IN.y1 - e;
    const dress = makeDressing([
      { map: L.tex, vp: L.vp, geo: quad([xl, 0, 0], [xl, IN.y1, 0], [xl, IN.y1, ztop], [xl, 0, ztop]) },
      { map: R.tex, vp: R.vp, geo: quad([xr, 0, 0], [xr, IN.y1, 0], [xr, IN.y1, ztop], [xr, 0, ztop]) },
      { map: B.tex, vp: B.vp, geo: quad([IN.x0, yb, 0], [IN.x1, yb, 0], [IN.x1, yb, ztop], [IN.x0, yb, ztop]) },
    ]);
    objScene.add(dress);
  }
  // ---- the lamp: a plain matte spot with a 2 cm lens, on a thin arm clamped to the back pane's top edge. It is lit
  // only from below, by the light leaving the tank's open top; its lens is the lamp itself.
  // Seen from under the water (from every place the turning reaches) the surface turns the view back (total
  // reflection): what is above the water shows only through the air above it, never through the surface.
  const lampU = { uUp: { value: 0.0 }, uEye: { value: camera.position } };
  const ABOVE_GLSL = `uniform vec3 uEye; varying vec3 vW;
    bool underSurface() { if (uEye.z >= ${S.water.toFixed(4)} || vW.z <= ${S.water.toFixed(4)}) return false;
      vec3 q = mix(uEye, vW, (${S.water.toFixed(4)} - uEye.z) / (vW.z - uEye.z));
      return q.x > ${IN.x0.toFixed(4)} && q.x < ${IN.x1.toFixed(4)} && q.y > ${IN.y0.toFixed(4)} && q.y < ${IN.y1.toFixed(4)}; }`;
  {
    const LP = new THREE.Vector3(...S.lamp.pos), LD = new THREE.Vector3(...S.lamp.dir).normalize();
    const matte = new THREE.ShaderMaterial({ uniforms: lampU,
      vertexShader: 'varying vec3 vN, vW; void main() { vN = normalize(mat3(modelMatrix) * normal); vW = (modelMatrix * vec4(position, 1.0)).xyz; gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0); }',
      fragmentShader: `uniform float uUp; varying vec3 vN; ${ABOVE_GLSL}
        void main() { if (underSurface()) discard; vec3 n = normalize(vN); gl_FragColor = vec4(vec3(0.045, 0.043, 0.04) / 3.14159 * uUp * max(-n.z, 0.0), 1.0); }` });
    const lens = new THREE.ShaderMaterial({ uniforms: { uL: { value: new THREE.Vector3(...S.lamp.color).multiplyScalar(40) }, uEye: lampU.uEye },
      vertexShader: 'varying vec3 vW; void main() { vW = (modelMatrix * vec4(position, 1.0)).xyz; gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0); }',
      fragmentShader: `uniform vec3 uL; ${ABOVE_GLSL} void main() { if (underSurface()) discard; gl_FragColor = vec4(uL, 1.0); }`, side: THREE.DoubleSide });
    const along = (geo, a, b) => {                    // a cylinder from a to b
      const m = new THREE.Mesh(geo, matte), d = b.clone().sub(a);
      m.position.copy(a).add(b).multiplyScalar(0.5); m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize());
      m.scale.set(1, d.length(), 1); m.frustumCulled = false; objScene.add(m); return m;
    };
    const bodyA = LP.clone().addScaledVector(LD, -0.003), bodyB = LP.clone().addScaledVector(LD, -0.048);
    along(new THREE.CylinderGeometry(0.0155, 0.0155, 1, 28, 1), bodyA, bodyB);
    const cap = new THREE.Mesh(new THREE.CircleGeometry(0.0105, 24), lens);
    cap.position.copy(LP.clone().addScaledVector(LD, -0.0029)); cap.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), LD); cap.frustumCulled = false; objScene.add(cap);
    const yb = IN.y1 + GLASS / 2, za = 0.535;
    const p1 = bodyB.clone(), p2 = new THREE.Vector3(bodyB.x, bodyB.y, za), p3 = new THREE.Vector3(bodyB.x, yb, za), p4 = new THREE.Vector3(bodyB.x, yb, IN.z1 + 0.004);
    const rod = new THREE.CylinderGeometry(0.0022, 0.0022, 1, 10, 1);
    along(rod, p1, p2); along(rod, p2, p3); along(rod, p3, p4);
    for (const p of [p2, p3]) { const k = new THREE.Mesh(new THREE.SphereGeometry(0.0026, 10, 8), matte); k.position.copy(p); objScene.add(k); }
    const clampG = new THREE.BoxGeometry(0.022, GLASS + 0.008, 0.026);
    const cl = new THREE.Mesh(clampG, matte); cl.position.set(bodyB.x, yb, IN.z1 - 0.004); cl.frustumCulled = false; objScene.add(cl);
  }
  if (!ORBIT) cullHidden();
  const filmZ = {};
  // ---- the film's still, projected from the film's camera; its depth picture decides what that camera saw
  const TU = tank.userData.U;
  TU.uStill.value = stillTex; TU.uFE.value.copy(E0); TU.uFR.value.set(...cam.right); TU.uFU.value.copy(Up); TU.uFF.value.copy(F0);
  TU.uFT.value.set(tanX, tanY); TU.uStillK.value = STILL_K; if (S.still_range) TU.uStillRange.value.set(...S.still_range);
  {
    const filmCam = new THREE.PerspectiveCamera(camera.fov, FILM_W / FILM_H, 0.01, 3.0);
    filmCam.position.copy(E0); filmCam.up.copy(Up); filmCam.lookAt(E0.clone().add(F0)); filmCam.updateMatrixWorld();
    const rtZ = rt(FILM_W, FILM_H, { type: THREE.FloatType, depthBuffer: true, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    TU.uDepthMode.value = 1; TU.uSwOn.value = 0; tank.userData.setDepth(true); clip(false);
    renderer.setRenderTarget(rtZ); renderer.clear(); renderer.render(scene, filmCam);
    tank.userData.setDepth(false); TU.uDepthMode.value = 0; TU.uSwOn.value = 1; clip(true);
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
  stats.seek = (k) => { setView(); shoal.seek(k / 24); tSec = k / 24; f24 = k; f24t = 0; shoal.write(meshes); draw(); return k; };
  // the view (degrees); 0, 0 is the film's place
  stats.turn = (yaw, pitch = 0) => { Object.assign(view, { yaw, pitch, vy: 0, vp: 0, ty: null, tp: null, nudgeY: 0, nudgeP: 0, tiltY: 0, tiltP: 0 }); setView(); draw(); return [yaw, pitch]; };
  stats.viewState = view; stats.WIN = WIN; stats.IN = IN;
  stats.bench = (n = 20) => { gl.finish(); const t0 = performance.now(); for (let i = 0; i < n; i++) { advance(1 / 60); gl.finish(); } return (performance.now() - t0) / n; };
  stats.view = (p, t) => { camera.position.set(...p); if (controls) { controls.target.set(...t); controls.update(); } else camera.lookAt(...t); draw(); };
  stats.read = () => { const b = new Uint8Array(RT_W * RT_H * 4); renderer.readRenderTargetPixels(rtPic, 0, 0, RT_W, RT_H, b); return b; };
  // measurement (with ?cap&recv=URL): send the picture as a PNG to a receiver
  stats.save = async (name, url = Q.get('recv'), film = false) => {
    const b = stats.read(), c = new OffscreenCanvas(RT_W, RT_H), g2 = c.getContext('2d'), im = g2.createImageData(RT_W, RT_H);
    for (let y = 0; y < RT_H; y++) im.data.set(b.subarray((RT_H - 1 - y) * RT_W * 4, (RT_H - y) * RT_W * 4), y * RT_W * 4);
    for (let i = 3; i < im.data.length; i += 4) im.data[i] = 255;
    g2.putImageData(im, 0, 0);
    if (film) { const c2 = new OffscreenCanvas(FILM_W, FILM_H); c2.getContext('2d').drawImage(c, -WIN.ox, -WIN.oy); return stats.post(name, c2, url); }
    return stats.post(name, c, url);
  };
  stats.post = async (name, c, url = Q.get('recv')) => {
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
    renderer.readRenderTargetPixels(rtDbg, FILM_R.x + x0, FILM_R.y + FILM_H - y1, w, h, b);
    const m = [0, 0, 0]; for (let i = 0; i < w * h; i++) for (let k = 0; k < 3; k++) m[k] += b[4 * i + k] / (w * h);
    return m.map((v) => +v.toFixed(5));
  };

  stats.tap = tap;
  stats.filmZ = (x0, x1, y0, y1) => { const w = x1 - x0, h = y1 - y0, b = new Float32Array(w * h * 4);
    renderer.readRenderTargetPixels(filmZ.rt, x0, FILM_H - y1, w, h, b); const o = []; for (let i = 0; i < w * h; i++) o.push(b[4 * i]); return o; };
  stats.tune = tune;
  // measurement: show the part of the picture (or of a sheet canvas) from (x, y) at the window's top-left, 1:1
  stats.pan = (x, y, el = canvas) => { el.style.left = -x + 'px'; el.style.top = -y + 'px'; return [x, y]; };
  stats.showSheet = (c) => { let el = document.getElementById('sheet'); if (el) el.remove();
    el = document.createElement('canvas'); el.id = 'sheet'; el.width = c.width; el.height = c.height; el.getContext('2d').drawImage(c, 0, 0);
    Object.assign(el.style, { position: 'absolute', left: '0', top: '0', width: c.width + 'px', height: c.height + 'px', zIndex: 5, imageRendering: 'pixelated' });
    document.body.appendChild(el); return [c.width, c.height]; };
  // measurement: the picture as a canvas (the whole window, or a box of it: x, y, w, h from the top-left)
  stats.canvasOf = (x = 0, y = 0, w = RT_W, h = RT_H) => {
    const b = stats.read(), c = new OffscreenCanvas(w, h), g2 = c.getContext('2d'), im = g2.createImageData(w, h);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const si = ((RT_H - 1 - (y + j)) * RT_W + x + i) * 4, di = (j * w + i) * 4; im.data[di] = b[si]; im.data[di + 1] = b[si + 1]; im.data[di + 2] = b[si + 2]; im.data[di + 3] = 255; }
    g2.putImageData(im, 0, 0); return c;
  };
  stats.readTop = () => { const o = {}; for (const k of ['Tc2', 'Tz2']) { const b = new Float32Array(512 * 4 * 4); renderer.readRenderTargetPixels(topMaps[k], 0, 0, 512, 4, b); o[k] = []; for (let i = 0; i < 512; i += 32) o[k].push([b[(512 * 2 + i) * 4], b[(512 * 2 + i) * 4 + 1], b[(512 * 2 + i) * 4 + 2]].map((v) => +v.toFixed(4))); } return o; };
  // measurement: where the surface under picture pixels is (a list of [x, y] from the top-left), in the current view
  stats.probe = (list) => {
    const rtP = rt(RT_W, RT_H, { type: THREE.FloatType, depthBuffer: true, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    TU.uDepthMode.value = 2; tank.userData.setDepth(true);
    renderer.setClearColor(0x000000, 0); renderer.setRenderTarget(rtP); renderer.clear(); renderer.render(scene, camera); renderer.setClearColor(0x000000, 1);
    tank.userData.setDepth(false); TU.uDepthMode.value = 0;
    const b = new Float32Array(4), o = list.map(([x, y]) => { renderer.readRenderTargetPixels(rtP, x, RT_H - 1 - y, 1, 1, b); return b[3] > 0 ? [+b[0].toFixed(4), +b[1].toFixed(4), +b[2].toFixed(4)] : null; });
    rtP.dispose(); return o;
  };
  stats.skip = skip; stats.mats = { softMat, scatMat, blurSh, downMat, waterMat, quarterMat, glassMat, logMat, boxMat, liftMat, gradeMat, blurMat, grainMat, presentMat };
  stats.parts = { grainMat, renderer, rtLin, rtGrade, tank, draw, shadowPass, waterMat, scatMat, dofMat, BEAM };
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); cancelAnimationFrame(raf); });
  canvas.addEventListener('webglcontextrestored', () => location.reload());
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) cancelAnimationFrame(raf); else { last = performance.now(); raf = requestAnimationFrame(frame); }
  });
  // the tank's mean light inside (the film's frame, facing front): what the glass's edges and the waterline carry
  {
    const v0 = { yaw: view.yaw, pitch: view.pitch };
    view.yaw = 0; view.pitch = 0; setView(); draw();
    const m = stats.boxMean('lin', 0, FILM_W, 0, FILM_H);
    glassMat.uniforms.uMean.value = 0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2];
    // the light leaving the open top, on the lamp's underside: the fern's crown and the lit water under it, about
    // twice the tank's mean seen over about half the sky below
    lampU.uUp.value = glassMat.uniforms.uMean.value * 2.0 * 0.5 * Math.PI;
    Object.assign(view, v0); setView(); draw();
  }
  raf = requestAnimationFrame(frame);
  canvas.classList.add('on');
}

main().catch((e) => { console.error(e); if (CAP) window.__tankError = String(e && e.stack || e); });
