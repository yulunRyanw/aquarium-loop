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
import { loadTank, waterUniforms, makeTankMeshes, WATER_GLSL, fishUniforms } from './tank.js';

const canvas = document.getElementById('view');
const Q = new URLSearchParams(location.search);
const CAP = Q.has('cap'), ORBIT = Q.has('orbit');
const A = './assets/';
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const FILM_W = 540, FILM_H = 960;    // the film's frame, in pixels of the picture
// the tank: the inside of its panes (metres; the scape outside them is not drawn), the glass, the waterline
const IN = { x0: 0.070, x1: 0.367, y0: 0.0, y1: 0.300, z0: 0.0, z1: 0.450 };
const GLASS = 0.006;
// turning (degrees): the yaw goes all the way round; the pitch from a little below to well above; where it rests on load
const PITCH_LO = -1, PITCH_HI = 15;
// away from the front the eye eases back (and the lens narrows to keep the tank's size): the hard keystone of a 32 cm
// eye goes. KEYE: how much farther, reached from FAR_A to FAR_B degrees of yaw
const QS = new URLSearchParams(location.search);
const KEYE = +(QS.get('keye') ?? 0.6), FAR_A = +(QS.get('fa') ?? 20), FAR_B = +(QS.get('fb') ?? 60);
// the tufts' depth pre-pass: tried, and slower on a tile-based GPU (which already shades only the nearest layer); ?pre
const PRE = new URLSearchParams(location.search).has('pre');
// the turn's sectors, each with its own list of the tufts seen from it
const SECT = +(new URLSearchParams(location.search).get('sect') || 8), SW = 360 / SECT;
const wrapYaw = (y) => ((y % 360) + 540) % 360 - 180;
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
// the rest range ends here (the lamp's full shadow set switches on at the middle of this range)
const NEW_FADE = [23, 29];
// the turned stills take over from the film's over this yaw range (the second number: the first turned camera's yaw)
const ANG_FADE = [23, 30];
// the room-light pictures' level over the lamp pictures (linear light), and the turn over which they come in (none in
// the rest range: the front picture as it was)
const FILL_K = 1.6, FILL_S = 1.6, FILL_FADE = [23, 45];
const FILM_K = [0.0003, 0.12, 0.20, 0.25];   // the black films from outside: base, sheen, the table's reach past the pane, the glow's share
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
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

// the turned views' stills: frontcams.json (up to eight cameras on the page's orbit, in the film camera's convention
// or as a matrix_world with lens and sensor, each with its yaw_deg and pitch_deg) and the pictures it names; none, if
// the files do not have them
async function loadSides(dir) {
  let J;
  try { const r = await fetch(dir + 'frontcams.json', { cache: 'no-store' }); if (!r.ok) return null; J = await r.json(); } catch (_) { return null; }
  // (an entry named film is the film camera itself: only its fill picture, fill_file, is taken from it)
  const cl = J.cams || J.cameras || [], all = Array.isArray(cl) ? cl : Object.entries(cl).map(([k, c]) => Object.assign({ name: k }, c));
  const cams = all.filter((c) => c.name !== 'film').slice(0, 8), film = all.find((c) => c.name === 'film');
  if (!cams.length) return null;
  const fills = cams.every((c) => c.fill_file);
  const [ims, fims, ffilm] = await Promise.all([Promise.all(cams.map((c) => loadImage(dir + c.file))),
    fills ? Promise.all(cams.map((c) => loadImage(dir + c.fill_file))) : null, fills && film && film.fill_file ? loadImage(dir + film.fill_file) : null]);
  return { J, cams, ims, fims, ffilm };
}
function sideCam(c, im) {
  const [W, H] = c.image_px || c.px || c.plate_px || [im.width, im.height], V = (a) => new THREE.Vector3(...a);
  let e, r, u, f;
  if (c.matrix_world) { const M = c.matrix_world, col = (k) => new THREE.Vector3(M[0][k], M[1][k], M[2][k]); r = col(0); u = col(1); f = col(2).negate(); e = col(3); }
  else { e = V(c.eye); r = V(c.right); u = V(c.up); f = V(c.forward); }
  r.normalize(); u.normalize(); f.normalize();
  let tx = c.tan_half_x ?? (c.tan_half && c.tan_half[0]), ty = c.tan_half_y ?? (c.tan_half && c.tan_half[1]);
  if (tx == null) {
    // Blender's sensor fit: AUTO puts the sensor width on the longer side; VERTICAL uses the sensor height
    const vert = c.sensor_fit === 'VERTICAL' || (c.sensor_fit !== 'HORIZONTAL' && H > W);
    const t = (c.sensor_fit === 'VERTICAL' ? (c.sensor_h_mm ?? c.sensor_w_mm) : c.sensor_w_mm) / (2 * c.lens_mm);
    if (vert) { ty = t; tx = t * W / H; } else { tx = t; ty = t * H / W; }
  }
  const sh = c.shift || [0, 0], m = Math.max(W, H);
  // (the frame's centre off the axis: as a tan, or as Blender-style shift)
  const cx = c.tan_center ? c.tan_center[0] / tx : 2 * sh[0] * m / W, cy = c.tan_center ? c.tan_center[1] / ty : 2 * sh[1] * m / H;
  return { name: c.name, e, r, u, f, tx, ty, cx, cy, W, H, tp: c.test_points || [], yawDeg: c.yaw_deg, pitchDeg: c.pitch_deg };
}

async function main() {
  const S = await (await fetch(A + 'scene.json')).json();
  const sideP = loadSides(CAP && Q.get('side') ? Q.get('side').replace(/\/?$/, '/') : A);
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
  tank.userData.U.uHasSeen.value = T.hasSeen ? 1 : 0;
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
  const kEye = (yaw) => 1 + KEYE * THREE.MathUtils.smoothstep(Math.abs(wrapYaw(yaw)), FAR_A, FAR_B);
  const rig = (yaw, pitch, e, r, u, f) => {
    const M = new THREE.Matrix4().makeRotationZ(yaw * Math.PI / 180).multiply(new THREE.Matrix4().makeRotationX(-pitch * Math.PI / 180));
    e.copy(E0).sub(PIV).multiplyScalar(kEye(yaw)).applyMatrix4(M).add(PIV);
    r.set(1, 0, 0).applyMatrix4(M); u.set(0, 0, 1).applyMatrix4(M); f.set(0, 1, 0).applyMatrix4(M);
  };
  const WIN = (() => {
    const g = GLASS, pts = [];
    for (const x of [IN.x0 - g, IN.x1 + g]) for (const y of [IN.y0 - g, IN.y1 + g]) for (const z of [-0.055, IN.z1]) pts.push(new THREE.Vector3(x, y, z));
    pts.push(new THREE.Vector3(0.205, 0.165, 0.525), new THREE.Vector3(0.25, IN.y1, 0.525));
    const e = new THREE.Vector3(), r = new THREE.Vector3(), u = new THREE.Vector3(), f = new THREE.Vector3(), v = new THREE.Vector3();
    let l = 9, rr = -9, b = 9, t = -9;
    for (let yaw = 0; yaw < 360; yaw += 7.5) for (const pitch of [PITCH_LO, 3, 7, 11, PITCH_HI]) {
      rig(yaw, pitch, e, r, u, f); const k = kEye(yaw);
      for (const p of pts) { v.copy(p).sub(e); const d = v.dot(f) / k; l = Math.min(l, v.dot(r) / d); rr = Math.max(rr, v.dot(r) / d); b = Math.min(b, v.dot(u) / d); t = Math.max(t, v.dot(u) / d); }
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
  const FAR = tank.userData.U.uFar, FZ = { value: null };
  let setSector = () => {};
  // the turned stills' cameras (index into uCW, and yaw about the tank's axis from the film's place, signed as the view's)
  let angCams = [], fillOn = false;
  const setAng = (yaw, pitch) => {
    const U = tank.userData.U, w = U.uCW.value; w.fill(0);
    const a = THREE.MathUtils.smoothstep(Math.abs(yaw), ANG_FADE[0], ANG_FADE[1]);
    // the cameras on the view's side, nearest the front first: before the first, it alone (faded in from the film's
    // still by uAng); between two, cross-faded; past the last, it alone
    const cs = angCams.filter((c) => Math.sign(c.yaw) === Math.sign(yaw)).sort((p, q) => Math.abs(p.yaw) - Math.abs(q.yaw));
    U.uAng.value = cs.length ? a : 0;
    U.uFillW.value = fillOn ? THREE.MathUtils.smoothstep(Math.abs(yaw), FILL_FADE[0], FILL_FADE[1]) : 0;
    if (!cs.length || a <= 0) return;
    const y = Math.abs(yaw), k = cs.findIndex((c) => Math.abs(c.yaw) > y);
    if (k === 0) w[cs[0].i] = 1;
    else if (k < 0) w[cs[cs.length - 1].i] = 1;
    else { const y0 = Math.abs(cs[k - 1].yaw), t = THREE.MathUtils.smoothstep(y, y0, Math.abs(cs[k].yaw)); w[cs[k - 1].i] = 1 - t; w[cs[k].i] = t; }
    // (the shader takes the two cameras with a share)
    const on = w.map((v, i) => [v, i]).filter((a) => a[0] > 0);
    U.uCI.value.set(on[0][1], (on[1] || on[0])[1]); U.uCW2.value.set(on[0][0], on[1] ? on[1][0] : 0);
    // near a camera's own place everything on screen is what it saw: its visibility test relaxes (fully within 3 deg)
    const rx = (i) => { const c = angCams.find((a) => a.i === i); return 1 - THREE.MathUtils.smoothstep(Math.hypot(Math.abs(yaw) - Math.abs(c.yaw), (pitch ?? REST.pitch) - c.pitch), 3, 12); };
    U.uRelax.value.set(rx(on[0][1]), on[1] ? rx(on[1][1]) : 0);
  };
  const NEW_T0 = Math.min(...(S.static.parts || []).filter((p) => /^pass[78]_/.test(p.name)).map((p) => p.t0), Infinity);
  function setView() {
    if (ORBIT) return;
    const yaw = wrapYaw(view.yaw + view.nudgeY), pitch = view.pitch + view.nudgeP;
    rig(yaw, pitch, camera.position, eR, eU, F);
    camera.up.copy(eU); camera.lookAt(camera.position.clone().add(F)); camera.updateMatrixWorld();
    const n = camera.near / kEye(yaw), L = -tanX - WIN.ox * TPX, T = tanY + WIN.oy * TPX;
    camera.projectionMatrix.makePerspective(L * n, (L + RT_W * TPX) * n, T * n, (T - RT_H * TPX) * n, camera.near, camera.far);
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    // how far from the film's place: what the film's camera did not see shows its stored light only as the view
    // leaves it, smoothly over the first part of the turn
    const r = Math.hypot(yaw / 20, pitch / 8);
    tank.userData.U.uLeanW.value = THREE.MathUtils.smoothstep(r, 0.0, 1.0);
    // and how far round from the front range (0 at rest and within the old turn, 1 from 42 deg): what only the film's place could
    // assume (its projected still, its gaps and openings) is tested properly here
    FAR.value = THREE.MathUtils.smoothstep(Math.abs(yaw), 32, 42);
    // the outer parts added for the turn fade in past the rest range (the rest view and its nudges stay as they were)
    tank.userData.U.uNewW.value = THREE.MathUtils.smoothstep(Math.abs(yaw), NEW_FADE[0], NEW_FADE[1]);
    const sh = Math.abs(yaw) > (NEW_FADE[0] + NEW_FADE[1]) / 2 ? 1 : 0;
    if (shReady && sh !== tank.userData.U.uNewSh.value) shadowPass(sh);
    setSector(yaw, pitch);
    setAng(yaw, pitch);
    // (the rest range's cheaper shader: nothing turned, no turned stills)
    tank.userData.setRest(tank.userData.U.uNewW.value <= 0 && FAR.value <= 0 && tank.userData.U.uAng.value <= 0 && tank.userData.U.uFillW.value <= 0);
    if (!S.static.sector_ranges && Number.isFinite(NEW_T0)) tank.children[0].geometry.setDrawRange(0, tank.userData.U.uNewW.value > 0 ? Infinity : NEW_T0 * 3);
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
  // the outer parts added for the turn cast the lamp's shadow only once they are drawn (withNew): the front range keeps
  // the shadow it had. The map is made again, at the load's time and with every group in, when the turn crosses
  let shReady = false, fullG = null;
  function shadowPass(withNew = 0) {
    const U = tank.userData.U, t0 = U.uSwT.value, K = tank.children, vis = K.map((m) => m.visible), geo = K.map((m) => m.geometry);
    const dr = Object.assign({}, K[0].geometry.drawRange);
    U.uNewSh.value = withNew; U.uSwT.value = 0; K.forEach((m, i) => { m.visible = true; if (fullG) m.geometry = fullG[i]; });
    K[0].geometry.setDrawRange(0, Infinity);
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
    U.uSwT.value = t0; K.forEach((m, i) => { m.visible = vis[i]; m.geometry = geo[i]; }); K[0].geometry.setDrawRange(dr.start, dr.count); shReady = true;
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
      uBP: { value: WU.uLP.value.clone().add(new THREE.Vector3(...BEAM_SHIFT)) }, uBD: { value: WU.uLD.value.clone().normalize() }, uFar: FAR }, WU),
    vertexShader: FSQ_VS,
    fragmentShader: /* glsl */`
      ${WATER_GLSL}
      ${RAY_GLSL}
      uniform sampler2D tCol, tScN, tScW, uStill; uniform vec3 uBP, uBD; uniform float uFar; uniform vec2 uK, uPx, uStillRange, uWin; uniform float uStillK, uLeanW; uniform vec4 uFilmR;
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
            // seen from any side: the same, away from every pane
            float inG = smoothstep(0.02, 0.04, min(min(S.x - ${IN.x0.toFixed(4)}, ${IN.x1.toFixed(4)} - S.x), min(S.y - ${IN.y0.toFixed(4)}, ${IN.y1.toFixed(4)} - S.y)));
            inside = mix(inside, inG, uFar);
            // seen from the film's place, where the film's fuller leaflets cover the gap, the film's picture
            vec3 v = inFilm ? texture2D(uStill, vec2(fuv.x, 1.0 - fuv.y)).rgb : vec3(0.0);
            vec3 sc = uStillK * max(exp2(v * (uStillRange.y - uStillRange.x) + uStillRange.x) - exp2(uStillRange.x), 0.0);
            vec3 g = vec3(${GAP.map((x) => x.toFixed(5)).join(', ')});
            bg = max(g, sc * (1.0 - uLeanW)) * inside;
            // the lamp felt from every side: just under the surface where its cone comes through, the lit water glows warm
            // (a share of the lamp's colour by its profile there; nothing in the film to fit it to)
            vec3 ls = normalize(S - uLP);
            bg += uFar * inside * uLC * 0.012 * lampProf(dot(ls, uLD)) / max(lampProf(1.0), 1e-4);
          }
        }
        surf += (1.0 - sv.a) * bg;
        // through the openings in the ceiling the view meets the surface from below, which mirrors what is under it
        // (total reflection): the growth just below the opening's lower edge, at the same distance again
        // (an opening: empty here or beside, with the ceiling on both sides along the row)
        if (inFilm && fuv.y > 0.95 && uFar < 0.5) {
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
        // turned round, the beam is seen through the openings at full length: held to a glow (a soft shoulder), so the
        // lit moss behind it still shows
        S *= 1.0 / (1.0 + uFar * 20.0 * dot(S, vec3(0.2126, 0.7152, 0.0722)));
        // the glow is a picture-space stand-in that holds only for views in through the front pane: turned, it fades
        // out toward the front pane's edges and is nothing through the side panes or over the rim
        if (uFar > 0.0) {
          vec4 vv = uInvProj * vec4(vUv * 2.0 - 1.0, 1.0, 1.0); vv /= vv.w; vec3 dr = normalize((uCamW * vv).xyz - uEye);
          float fw = 0.0;
          if (dr.y > 1e-4 && uEye.y < 0.0) {
            vec3 Pf = uEye + dr * (-uEye.y / dr.y);
            fw = smoothstep(0.0, 0.03, min(Pf.x - ${IN.x0.toFixed(4)}, ${IN.x1.toFixed(4)} - Pf.x)) * smoothstep(0.0, 0.01, Pf.z) * (1.0 - smoothstep(uWater - 0.01, uWater, Pf.z));
          }
          S *= mix(1.0, fw, uFar);
        }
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
      uniform vec3 uFE, uFR, uFU, uFF; uniform vec2 uFT; uniform sampler2D tFilmZ; uniform float uFar;
      vec2 filmUV(vec2 uv, float d) {
        vec2 s = (uv * vec2(${RT_W}.0, ${RT_H}.0) - vec2(${FILM_R.x}.0, ${FILM_R.y}.0)) / vec2(${FILM_W}.0, ${FILM_H}.0);
        if (d >= 1.0) return s;
        vec4 v = uInvProj * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0); v /= v.w;
        vec3 q = (uCamW * v).xyz - uFE; float z = dot(q, uFF);
        vec2 f = 0.5 + 0.5 * vec2(dot(q, uFR), dot(q, uFU)) / (max(z, 1e-4) * uFT);
        // turned well round: only where the film's camera met this surface first (else: not in the film's frame)
        if (uFar > 0.0 && all(greaterThanEqual(f, vec2(0.0))) && all(lessThanEqual(f, vec2(1.0)))) {
          float zf = texture2D(tFilmZ, f).r; if (zf <= 0.0 || z > zf + 0.004 + 0.008 * z) return vec2(-1.0);
        }
        return f;
      }
      bool inside01(vec2 f) { return all(greaterThanEqual(f, vec2(0.0))) && all(lessThanEqual(f, vec2(1.0))); }`;
  const filmU = () => ({ uFE: { value: E0 }, uFR: { value: new THREE.Vector3(...cam.right) }, uFU: { value: Up }, uFF: { value: F0 },
    uFT: { value: new THREE.Vector2(tanX, tanY) }, uInvProj: { value: invProj }, uCamW: { value: camera.matrixWorld }, tFilmZ: FZ, uFar: FAR });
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
      uEdge: { value: new THREE.Vector4(0.22, 0.62, 0.42, 1.0) }, uMean: { value: 0.01 }, uTableK: { value: 0.55 }, uFilm: { value: new THREE.Vector4(...FILM_K) }, uFar: FAR }),
    vertexShader: FSQ_VS,
    fragmentShader: /* glsl */`
      uniform sampler2D tDepth, tLin, tQ; uniform mat4 uInvProj, uCamW, uVP; uniform vec3 uEye; uniform vec4 uEdge, uFilm; uniform float uMean, uTableK, uFar; varying vec2 vUv;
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
      // the back and side panes' black film, from outside: a glossy near-black sheet. What it mirrors is the dim room:
      // a faint cool sheen, brighter toward the ceiling; below the horizon the dark satin table, its far edge a soft
      // lighter line, and near the tank's foot the tank's own glow on it (uFilm: x the base, y the sheen, z the
      // table's reach from the pane, w the glow's share of the tank's mean light). n: the pane's outward normal
      vec3 filmOut(vec3 Pe, vec3 d, vec3 n, vec2 uv) {
        // (the sheen held to about a third of a mirror at grazing angles: a glossy black sheet never turns white)
        vec3 r = reflect(d, n); float fr = min(fres(abs(dot(d, n))), 0.3);
        vec3 cool = vec3(0.60, 0.70, 0.92);
        vec3 env = cool * uFilm.y * (0.25 + 0.75 * smoothstep(-0.02, 0.4, r.z));
        if (r.z < 0.0) {
          vec3 Pt = Pe + r * ((-G - Pe.z) / r.z);
          float dy = dot(Pt - Pe, n);
          float onT = 1.0 - smoothstep(uFilm.z - 0.03, uFilm.z + 0.03, dy);
          float edge = exp(-pow((dy - uFilm.z) / 0.02, 2.0));
          // (along the pane: x for the back, y for a side)
          float s = abs(n.y) > 0.5 ? Pt.x : Pt.y, s0 = abs(n.y) > 0.5 ? BLO.x : BLO.y, s1 = abs(n.y) > 0.5 ? BHI.x : BHI.y;
          float near = exp(-max(dy, 0.0) / 0.03) * smoothstep(s0 - 0.03, s0, s) * (1.0 - smoothstep(s1, s1 + 0.03, s));
          // (beside a side pane the table gets less of the tank's light: none comes through the films, and the open
          // top's spill falls mostly behind; the front pane's mirror image of it, seen only at a slant, kept as low)
          vec3 tab = cool * uFilm.y * (0.3 * onT + 0.9 * edge) + vec3(1.0, 0.82, 0.6) * uFilm.w * uMean * near * (n.y > 0.5 ? 40.0 : 12.0);
          env = mix(env, tab, smoothstep(0.01, -0.04, r.z));
        }
        return vec3(uFilm.x) + env * fr;
      }
      // what a ray entering the glass at Pe through the face with normal n shows, given what lies behind (behind)
      // (film: false for the ray leaving through a pane from inside)
      vec3 glassF(vec3 Pe, vec3 d, vec3 n, vec3 behind, vec2 uv, bool film) {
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
        if (film && (n.y > 0.5 || abs(n.x) > 0.5)) return filmOut(Pe, d, n, uv);   // the back or a side pane from outside: its film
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
        // turned away from the front range, the front pane from outside mirrors the room faintly: clear glass, a few
        // per cent of what the glossy films give up to about 60 degrees off the normal, rising steeply past 70 (the
        // rest view keeps the film's frame as it is)
        if (film && n.y < -0.5 && uFar > 0.0) o += (filmOut(Pe, d, n, uv) - vec3(uFilm.x)) * uFar * (0.12 + 0.88 * smoothstep(0.45, 0.12, c));
        return o;
      }
      vec3 glass(vec3 Pe, vec3 d, vec3 n, vec3 behind, vec2 uv) { return glassF(Pe, d, n, behind, uv, true); }
      // the table (dark, satin): what it mirrors of the tank, softer the farther it lies from the reflected point
      vec3 table(vec3 d) {
        float tt = (-G - uEye.z) / d.z; vec3 Pt = uEye + d * tt;
        vec3 r = vec3(d.x, d.y, -d.z), rn; float tr;
        if (!enter(Pt, r, tr, rn)) return vec3(0.0);
        vec3 Q = Pt + r * tr; vec2 q = toUV(Q);
        float soft = smoothstep(0.004, 0.05, tr);
        vec3 seen = mix(texture2D(tLin, q).rgb, texture2D(tQ, q).rgb, soft);
        // a satin top: the reflection blurs and fades within a few centimetres of the tank's foot
        return glass(Q, r, rn, seen, q) * fres(-d.z) * uTableK * (1.0 - 0.5 * soft) * (1.0 - smoothstep(0.012, 0.045, Q.z));
      }
      void main() {
        vec3 col = texture2D(tLin, vUv).rgb;
        float dd = texture2D(tDepth, vUv).r;
        vec4 v = uInvProj * vec4(vUv * 2.0 - 1.0, min(dd, 0.99999) * 2.0 - 1.0, 1.0); v /= v.w;
        vec3 P = (uCamW * v).xyz, d = normalize(P - uEye);
        float ts = dd < 1.0 ? length(P - uEye) : 1e9;
        float t; vec3 n;
        if (enter(uEye, d, t, n) && t < ts + 1e-4) {
          // through the tank and out the far side (nothing inside met): the far pane's edges, seams and rim, and what is
          // beyond it (the table, or the dark room), seen back through that pane
          vec3 inv = 1.0 / (d + vec3(1e-7)); vec3 tf = max((BLO - uEye) * inv, (BHI - uEye) * inv);
          float tx = min(min(tf.x, tf.y), tf.z);
          if (ts > tx + 1e-4) {
            vec3 m = tx == tf.x ? vec3(sign(d.x), 0.0, 0.0) : tx == tf.y ? vec3(0.0, sign(d.y), 0.0) : vec3(0.0, 0.0, sign(d.z));
            vec3 Px = uEye + d * tx;
            // (out through the back or a side pane: its film's dull black inside, nothing beyond; the rest view kept as
            // the film's frame has it)
            col = glassF(Px, -d, m, col + (d.z < 0.0 ? table(d) * (m.y < 0.5 && abs(m.x) < 0.5 ? 1.0 : 1.0 - uFar) : vec3(0.0)), vUv, false);
          }
          col = glass(uEye + d * t, d, n, col, vUv);
        } else if (d.z < 0.0 && dd >= 1.0) {
          col = table(d);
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
    // otherwise food, where the tap's ray (through whichever pane faces the viewer) reaches the clearing, kept inside
    // where the fish swim
    // (an upright plane through the clearing's middle, square to the view's level direction: facing front, y = 0.14)
    const [lo, hi] = cam.fish_bounds;
    const fx = F.x, fy = F.y, cxm = (lo[0] + hi[0]) / 2;
    const t = ((cxm - camera.position.x) * fx + (0.14 - camera.position.y) * fy) / (ray.x * fx + ray.y * fy);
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
    view.yaw += dy;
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
    view.vy = clampV(view.vy, -240, 240); view.vp = clampV(view.vp, -40, 40);
    view.drag = false; down = null;
  };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  // (on the whole page, so the keys work before the picture has been clicked; the canvas also takes the focus at once)
  window.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || /^(INPUT|TEXTAREA|SELECT|BUTTON|A)$/.test(e.target.tagName || '')) return;
    // keyboard: Enter or space drops food in the middle of the frame; the arrow keys turn the tank
    if (e.key === 'Enter' || e.key === ' ') { const [lo, hi] = cam.fish_bounds; shoal.dropFood((lo[0] + hi[0]) / 2 + 0.03, 0.13); e.preventDefault(); return; }
    const step = { ArrowLeft: [15, 0], ArrowRight: [-15, 0], ArrowUp: [0, -3], ArrowDown: [0, 3] }[e.key];
    if (!step) return;
    view.ty = (view.ty ?? view.yaw) + step[0]; view.tp = clampV((view.tp ?? view.pitch) + step[1], PITCH_LO, PITCH_HI);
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
    renderer.setRenderTarget(rtScene); renderer.clear();
    if (PRE) {
      // the static mesh; then the tufts' depth alone; then their light where that depth is (see makeTankMeshes)
      const kids = tank.children, tu = tank.userData;
      kids.forEach((m, i) => { m.visible = i === 0; }); renderer.render(scene, camera);
      renderer.autoClear = false;
      kids.forEach((m, i) => { m.visible = i > 0; if (i > 0) m.material = tu.tuftPre; }); renderer.render(scene, camera);
      kids.forEach((m, i) => { if (i > 0) m.material = tu.tuftEq; }); renderer.render(scene, camera);
      kids.forEach((m) => { m.visible = true; m.material = m.userData.mat; });
    } else { renderer.render(scene, camera); renderer.autoClear = false; }
    renderer.render(objScene, camera); renderer.autoClear = true;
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
      if (red) { view.vy = view.vp = 0; view.pitch = clampV(view.pitch, PITCH_LO, PITCH_HI); }
      else {
        for (const [k, kv, lo, hi] of [['yaw', 'vy', -1e9, 1e9], ['pitch', 'vp', PITCH_LO, PITCH_HI]]) {
          const o = over(view[k], lo, hi);
          view[kv] *= Math.exp(-dt / (o ? 0.08 : 0.32));
          if (o) view[kv] -= o * 60 * dt;
          view[k] = clampV(view[k] + view[kv] * dt, lo - 3, hi + 3);
          if (Math.abs(view[kv]) < 0.02 && Math.abs(over(view[k], lo, hi)) < 0.01) view[kv] = 0;
        }
      }
    }
    if (view.ty == null) view.yaw = wrapYaw(view.yaw);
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
  const culled = { before: 0, after: 0, sectors: [] };
  function cullHidden() {
    // (the tufts added for the turn hide others only where they are drawn: uNewW)
    const idMat = (base) => new THREE.ShaderMaterial({ uniforms: { uBase: { value: base }, uClipLo: tank.userData.U.uClipLo, uClipHi: tank.userData.U.uClipHi, uNewW: tank.userData.U.uNewW }, side: THREE.DoubleSide,
      vertexShader: `attribute vec3 iPos; attribute vec4 iQuat; attribute float iScale; attribute float iNew; flat out float vId; out vec3 vW; uniform float uBase, uNewW;
        vec3 qrot(vec4 q, vec3 v) { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
        void main() { vId = uBase + float(gl_InstanceID) + 1.0; vW = iPos + qrot(iQuat, position * iScale); gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0);
          if (iNew > 0.5 && uNewW < 0.5) gl_Position = vec4(2.0, 2.0, 2.0, 1.0); }`,
      fragmentShader: `flat in float vId; in vec3 vW; uniform vec3 uClipLo, uClipHi;
        void main() { if (any(lessThan(vW, uClipLo)) || any(greaterThan(vW, uClipHi))) discard;
          float i = vId; gl_FragColor = vec4(mod(i, 256.0), mod(floor(i / 256.0), 256.0), floor(i / 65536.0), 255.0) / 255.0; }` });
    const kids = tank.children, saved = kids.map((m) => m.material);
    // (the old tufts kept only for the lamp's shadow, cast once above, are never drawn: out of the counts, no lists)
    const shOnly = kids.map((m) => !!m.geometry.userData.shadowOnly); kids.forEach((m, i) => { if (shOnly[i]) m.visible = false; });
    const bases = []; let base = 0;
    kids.forEach((m, i) => { if (i === 0) { m.material = tank.userData.occluder; return; } bases[i] = base; m.material = idMat(base); base += m.geometry.instanceCount; });
    const nS = base + 1;
    // a list per sector and per half of the pitch range (up to 7 deg; above): list 2q + h
    const NL = 2 * SECT, seenS = Array.from({ length: NL }, () => new Uint8Array(nS));
    const count = (cm, W2, H2, need, seen) => {
      const rtId = rt(W2, H2, { depthBuffer: true, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
      renderer.setRenderTarget(rtId); renderer.setClearColor(0x000000, 1); renderer.clear(); renderer.render(scene, cm);
      const px = new Uint8Array(W2 * H2 * 4); renderer.readRenderTargetPixels(rtId, 0, 0, W2, H2, px); rtId.dispose();
      const cnt = new Uint16Array(base + 1);
      for (let i = 0; i < W2 * H2; i++) { const id = px[4 * i] + 256 * px[4 * i + 1] + 65536 * px[4 * i + 2]; if (id && cnt[id - 1] < 65535) cnt[id - 1]++; }
      for (let k = 0; k < base; k++) if (cnt[k] >= need) seen[k] = 1;
    };
    // a tuft list per sector of the turn (SECT sectors centred on 0, SW, ...): what is seen from its ends (and a little
    // past them), between and its middle, low, level and high. The files may say this themselves (tufts.sector: a bit per
    // sector, SECT bits)
    const fromFiles = kids.every((m, i) => i === 0 || m.geometry.userData.sector);
    const v0 = { yaw: view.yaw, pitch: view.pitch, nudgeY: view.nudgeY, nudgeP: view.nudgeP };
    view.nudgeY = view.nudgeP = 0;
    if (fromFiles) {
      kids.forEach((m, i) => { if (i === 0) return; const sec = m.geometry.userData.sector; for (let k = 0; k < sec.length; k++) for (let q = 0; q < SECT; q++) if (sec[k] >> q & 1) seenS[2 * q][bases[i] + k] = seenS[2 * q + 1][bases[i] + k] = 1; });
    } else {
      // the front sector: the film's frame from the film's place at twice the size (a tuft on fewer than CULL_PX of those
      // pixels is dropped, as the front-only page did), and the front range the sixth pass turned through, at full size
      const fc = new THREE.PerspectiveCamera(camera.fov, FILM_W / FILM_H, camera.near, camera.far);
      fc.position.copy(E0); fc.up.copy(Up); fc.lookAt(E0.clone().add(F0)); fc.updateMatrixWorld();
      const seenF = new Uint8Array(nS);
      count(fc, FILM_W * 2, FILM_H * 2, CULL_PX, seenF);
      for (const [yw, pt] of [[0, 0], [-19, 0], [-9.5, 0], [16, 0], [-19, 7], [0, 7], [0, -1]]) {
        view.yaw = yw; view.pitch = pt; setView(); count(camera, RT_W, RT_H, CULL_SIDE, seenF);
      }
      // (the sixth pass's views at 32 deg lie outside this sector: what they kept that the rest view shows stays)
      const s32 = new Uint8Array(nS), sR = new Uint8Array(nS);
      for (const [yw, pt] of [[32, 0], [32, 7]]) { view.yaw = yw; view.pitch = pt; setView(); count(camera, RT_W, RT_H, CULL_SIDE, s32); }
      view.yaw = REST.yaw; view.pitch = REST.pitch; setView(); count(camera, RT_W, RT_H, 1, sR);
      for (let k = 0; k < nS; k++) seenF[k] |= s32[k] & sR[k];
      // (in the rest view's sector: the rest view is drawn as before)
      { const q0 = Math.round(REST.yaw / SW); for (let k = 0; k < nS; k++) seenS[2 * q0][k] |= seenF[k]; }
      // every sector (the front one too), at half the picture's size
      const need = Math.max(1, Math.round(CULL_SIDE / 4));
      for (let q = 0; q < SECT; q++) for (const dy of [-SW / 2 - 3, -SW / 6, SW / 6, SW / 2 + 3]) for (let h = 0; h < 2; h++) for (const pt of h ? [5.5, 10, PITCH_HI] : [PITCH_LO, 3.5, 8.5]) {
        view.yaw = q * SW + dy; view.pitch = pt; setView(); count(camera, RT_W >> 1, RT_H >> 1, need, seenS[2 * q + h]);
      }
    }
    Object.assign(view, v0);
    kids.forEach((m, i) => { m.material = saved[i]; });
    const perS = Array.from({ length: NL }, () => []);
    fullG = kids.map((m) => m.geometry);          // kept whole for the lamp's shadow made again on the turn
    kids.forEach((m, i) => {
      if (i === 0) { for (let q = 0; q < NL; q++) perS[q].push(m.geometry); return; }
      const g = m.geometry, n = g.instanceCount, b = bases[i];
      for (let q = 0; q < NL; q++) {
        const order = []; if (!shOnly[i]) for (let k = 0; k < n; k++) if (seenS[q][b + k]) order.push(k);
        const gq = new THREE.InstancedBufferGeometry();
        for (const nm of ['position', 'normal', 'aAlb']) gq.setAttribute(nm, g.attributes[nm]);
        gq.setIndex(g.index);
        for (const nm of ['iPos', 'iQuat', 'iScale', 'iLight', 'iDp', 'iDn', 'iNew', 'iSV0', 'iSV1', 'iSF']) {
          const at = g.attributes[nm]; if (!at) continue; const w = at.itemSize, a = new Float32Array(Math.max(order.length, 1) * w);
          for (let k = 0; k < order.length; k++) for (let c = 0; c < w; c++) a[k * w + c] = at.array[order[k] * w + c];
          gq.setAttribute(nm, new THREE.InstancedBufferAttribute(a, w));
        }
        gq.instanceCount = order.length; perS[q].push(gq);
        culled.sectors[q] = (culled.sectors[q] || 0) + order.length * T.groups[i - 1].tris;
        if (q === 2 * Math.round(REST.yaw / SW)) { culled.before += n * T.groups[i - 1].tris; culled.after += order.length * T.groups[i - 1].tris; }
      }
    });
    let cur = -1;
    setSector = (yaw, pitch) => {
      const q = ((Math.round(wrapYaw(yaw) / SW) % SECT) + SECT) % SECT, l = 2 * q + (pitch > 7 ? 1 : 0);
      if (l === cur) return; cur = l;
      kids.forEach((m, i) => { m.geometry = perS[l][i]; });
      const sr = S.static.sector_ranges;          // the static mesh's triangles per sector, if the files give them
      if (sr) kids[0].geometry.setDrawRange(sr[q][0] * 3, sr[q][1] * 3);
    };
    setView();
  }
  // ---- the ground's light just behind the front pane, for the substrate's face against it (rendered once, the whole set)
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
    const hw = (IN.x1 - IN.x0) / 2 + 0.004, tlo = V(-1, 0.001, -1), thi = V(2, 0.009, 0.06);
    const Tc = orthoMap(V(xc, 0.005, 0.2), V(0, 0, -1), V(0, 1, 0), hw, 0.004, 512, 4, tlo, thi, 0);
    const Tz = orthoMap(V(xc, 0.005, 0.2), V(0, 0, -1), V(0, 1, 0), hw, 0.004, 512, 4, tlo, thi, 2);
    // the light spreads sideways in the sand (and the height is taken smooth): blurred along the pane, about 1 cm
    const tmpT = rt(512, 4, { type: THREE.FloatType }), tmpZ = rt(512, 4, { type: THREE.FloatType }), Tz2 = rt(512, 4, { type: THREE.FloatType }), Tc2 = rt(512, 4, { type: THREE.FloatType });
    topMaps = { Tc2, Tz2 };
    blur2(Tc.rt, tmpT, Tc2, 512, 4, 16); blur2(Tz.rt, tmpZ, Tz2, 512, 4, 4);
    TU0.uTopMap.value = Tc2.texture; TU0.uTopZ.value = Tz2.texture; TU0.uTopX.value.set(xc - hw, xc + hw); TU0.uCutOn.value = 1;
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
        void main() { if (underSurface()) discard; vec3 n = normalize(vN); // lit from below by the open top, and a little by the dim room all round (so its thickness reads from any side)
          gl_FragColor = vec4(vec3(0.045, 0.043, 0.04) / 3.14159 * uUp * (max(-n.z, 0.0) + 0.3 * (0.55 + 0.45 * n.z)), 1.0); }` });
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
    const p1 = bodyB.clone(), p2 = new THREE.Vector3(bodyB.x, bodyB.y, za), p3 = new THREE.Vector3(bodyB.x, yb, za), p4 = new THREE.Vector3(bodyB.x, yb, IN.z1 + 0.005);
    const rod = new THREE.CylinderGeometry(0.0038, 0.0038, 1, 14, 1);
    along(rod, p1, p2); along(rod, p2, p3); along(rod, p3, p4);
    for (const p of [p2, p3]) { const k = new THREE.Mesh(new THREE.SphereGeometry(0.0045, 14, 10), matte); k.position.copy(p); objScene.add(k); }
    // the clamp: a cap over the back pane's rim and a jaw down each face of the glass
    const box = (w, d, h, x, y, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, d, h), matte); m.position.set(x, y, z); m.frustumCulled = false; objScene.add(m); };
    // (small: 16 mm wide, its jaws 14 mm deep, a thumb screw on the outer one, so the head and its lens show past it)
    box(0.016, GLASS + 0.007, 0.004, bodyB.x, yb, IN.z1 + 0.002);
    box(0.016, 0.003, 0.014, bodyB.x, yb - GLASS / 2 - 0.0015, IN.z1 - 0.007);
    box(0.012, 0.003, 0.011, bodyB.x, yb + GLASS / 2 + 0.0015, IN.z1 - 0.0055);
    along(new THREE.CylinderGeometry(0.0018, 0.0018, 1, 10, 1), new THREE.Vector3(bodyB.x, yb + GLASS / 2 + 0.003, IN.z1 - 0.008), new THREE.Vector3(bodyB.x, yb + GLASS / 2 + 0.010, IN.z1 - 0.008));
    { const k = new THREE.Mesh(new THREE.CylinderGeometry(0.0042, 0.0042, 0.003, 16, 1), matte); k.position.set(bodyB.x, yb + GLASS / 2 + 0.0115, IN.z1 - 0.008); k.rotation.x = Math.PI / 2; k.frustumCulled = false; objScene.add(k); }
  }
  // ---- the turned views' stills, projected the same way. Which camera saw what is decided once, here: each camera's
  // depth picture (the whole set, every tuft) is read back, and each vertex of the static mesh
  // (each tuft, over a sample of its vertices) keeps one visibility per camera (aSV0, aSV1; iSV0, iSV1), and the
  // blurred pictures' colour around it for what no camera saw first (aSF; iSF). The shader then only projects.
  const sideInfo = { n: 0 };
  {
    const SD = await sideP;
    if (SD && !Q.has('noside')) {
      const t0 = performance.now();
      const cs = SD.cams.map((c, i) => sideCam(c, SD.ims[i])), n = cs.length;
      // test points: where each lands against where the files say (pixels from the top left)
      sideInfo.err = cs.map((c) => {
        let mx = 0, sum = 0;
        for (const t of c.tp) {
          const d = new THREE.Vector3(...(t.p || t.world)).sub(c.e), z = d.dot(c.f);
          const qx = d.dot(c.r) / (z * c.tx) - c.cx, qy = d.dot(c.u) / (z * c.ty) - c.cy;
          const e = Math.hypot((0.5 + 0.5 * qx) * c.W - t.px[0], (0.5 - 0.5 * qy) * c.H - t.px[1]); mx = Math.max(mx, e); sum += e;
        }
        return { name: c.name, n: c.tp.length, max: +mx.toFixed(2), mean: +(sum / Math.max(c.tp.length, 1)).toFixed(2) };
      });
      if (CAP) console.log('turned stills, test points (px):', JSON.stringify(sideInfo.err));
      // the pictures, side by side at the largest one's size (each fills its tile)
      let TW = Math.max(...SD.ims.map((im) => im.width)), TH = Math.max(...SD.ims.map((im) => im.height));
      const lim = Math.min(renderer.capabilities.maxTextureSize, 8192), k = Math.min(1, lim / (n * TW)); TW = Math.round(TW * k); TH = Math.round(TH * k);
      const cv = document.createElement('canvas'); cv.width = n * TW; cv.height = TH;
      const g = cv.getContext('2d'); SD.ims.forEach((im, i) => g.drawImage(im, i * TW, 0, TW, TH));
      const tex = new THREE.Texture(cv); tex.flipY = false; tex.colorSpace = THREE.NoColorSpace; tex.generateMipmaps = false;
      tex.minFilter = tex.magFilter = THREE.LinearFilter; tex.needsUpdate = true;
      // the room-light pictures (lamp off: the dim room through the front and a warm spill from above), the same
      // frames side by side; and the film camera's own
      const asTex = (c) => { const t = new THREE.Texture(c); t.flipY = false; t.colorSpace = THREE.NoColorSpace; t.generateMipmaps = false; t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true; return t; };
      if (SD.fims) {
        const cf = document.createElement('canvas'); cf.width = n * TW; cf.height = TH;
        const gf = cf.getContext('2d'); SD.fims.forEach((im, i) => gf.drawImage(im, i * TW, 0, TW, TH));
        TU0.uFillA.value = asTex(cf); renderer.initTexture(TU0.uFillA.value);
        if (SD.ffilm) { TU0.uFillF.value = asTex(SD.ffilm); renderer.initTexture(TU0.uFillF.value); }
        TU0.uFillK.value = FILL_K; TU0.uFillS.value = FILL_S; fillOn = !!SD.ffilm;
      }
      // and blurred (about 6 mm at the panes), read here only: the surroundings' colour, for what no camera met first
      const BW = 48, BH = Math.round(BW * TH / TW), cb = document.createElement('canvas'); cb.width = n * BW; cb.height = BH;
      const gb = cb.getContext('2d', { willReadFrequently: true }); gb.imageSmoothingQuality = 'high'; gb.filter = 'blur(1.5px)';
      SD.ims.forEach((im, i) => { gb.save(); gb.beginPath(); gb.rect(i * BW, 0, BW, BH); gb.clip(); gb.drawImage(im, i * BW, 0, BW, BH); gb.restore(); });
      const blurPx = gb.getImageData(0, 0, n * BW, BH).data;
      // the depth pictures, one camera at a time, read back
      const ZW = 512, ZH = Math.round(ZW * TH / TW);
      const rtSZ = rt(ZW, ZH, { type: THREE.FloatType, depthBuffer: true, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
      const zc = new THREE.PerspectiveCamera(); zc.matrixAutoUpdate = false; zc.matrixWorldAutoUpdate = false;
      const fe = TU0.uFE.value.clone(), ff = TU0.uFF.value.clone();
      TU0.uDepthMode.value = 1; TU0.uSwOn.value = 0; TU0.uZAll.value = 1; tank.userData.setDepth(true); clip(true);
      const dr0 = Object.assign({}, tank.children[0].geometry.drawRange); tank.children[0].geometry.setDrawRange(0, Infinity);
      renderer.setClearColor(0x000000, 1);
      const Z = cs.map((c, i) => {
        const nr = 0.05;
        zc.projectionMatrix.makePerspective((-1 + c.cx) * c.tx * nr, (1 + c.cx) * c.tx * nr, (1 + c.cy) * c.ty * nr, (-1 + c.cy) * c.ty * nr, nr, 3.0);
        zc.projectionMatrixInverse.copy(zc.projectionMatrix).invert();
        zc.matrixWorld.makeBasis(c.r, c.u, c.f.clone().negate()).setPosition(c.e); zc.matrixWorldInverse.copy(zc.matrixWorld).invert();
        TU0.uFE.value.copy(c.e); TU0.uFF.value.copy(c.f);
        renderer.setRenderTarget(rtSZ); renderer.clear(); renderer.render(scene, zc);
        const px = new Float32Array(ZW * ZH * 4); renderer.readRenderTargetPixels(rtSZ, 0, 0, ZW, ZH, px);
        const z = new Float32Array(ZW * ZH); for (let j = 0; j < ZW * ZH; j++) z[j] = px[4 * j];
        TU0.uSE.value[i].copy(c.e); TU0.uSR.value[i].copy(c.r); TU0.uSU.value[i].copy(c.u); TU0.uSF.value[i].copy(c.f); TU0.uST.value[i].set(c.tx, c.ty, c.cx, c.cy);
        return z;
      });
      tank.userData.setDepth(false); TU0.uDepthMode.value = 0; TU0.uSwOn.value = 1; TU0.uZAll.value = 0; clip(true);
      TU0.uFE.value.copy(fe); TU0.uFF.value.copy(ff);
      renderer.setRenderTarget(null); rtSZ.dispose(); tank.children[0].geometry.setDrawRange(dr0.start, dr0.count);
      // and kept on the GPU side by side, for the shader's own soft test between cameras
      {
        const za = new Float32Array(n * ZW * ZH);
        for (let i = 0; i < n; i++) for (let y = 0; y < ZH; y++) za.set(Z[i].subarray(y * ZW, (y + 1) * ZW), y * n * ZW + i * ZW);
        const zt = new THREE.DataTexture(za, n * ZW, ZH, THREE.RedFormat, THREE.FloatType);
        zt.minFilter = zt.magFilter = THREE.NearestFilter; zt.generateMipmaps = false; zt.needsUpdate = true;
        TU0.uSZ.value = zt; TU0.uSZpx.value.set(1 / (n * ZW), 1 / ZH); TU0.uSZon.value = 1;
      }
      const en = SD.J.encoding || (SD.J.still_range ? { range: SD.J.still_range } : {});
      // a point's visibility to each camera (0..1), and the blurred pictures' encoded colour there (weight in [3])
      const CE = cs.map((c) => [c.e.x, c.e.y, c.e.z, c.r.x, c.r.y, c.r.z, c.u.x, c.u.y, c.u.z, c.f.x, c.f.y, c.f.z, c.tx, c.ty, c.cx, c.cy]);
      const zAt = (zz, x, y) => (x < 0 || y < 0 || x >= ZW || y >= ZH) ? 0 : zz[y * ZW + x];
      const vis = new Float32Array(8), fill = new Float32Array(4);
      const look = (x, y, z) => {
        vis.fill(0); fill.fill(0); let fw = 0;
        for (let i = 0; i < n; i++) {
          const C = CE[i], dx = x - C[0], dy = y - C[1], dz = z - C[2], zf = dx * C[9] + dy * C[10] + dz * C[11];
          if (zf < 0.02) continue;
          const qx = (dx * C[3] + dy * C[4] + dz * C[5]) / (zf * C[12]) - C[14], qy = (dx * C[6] + dy * C[7] + dz * C[8]) / (zf * C[13]) - C[15];
          if (Math.abs(qx) >= 1 || Math.abs(qy) >= 1) continue;
          const u = 0.5 + 0.5 * qx, v = 0.5 + 0.5 * qy, e = 1 - smooth(0.9, 1, Math.max(Math.abs(qx), Math.abs(qy)));
          // the blurred surroundings (any camera whose frame holds the place)
          const bx = Math.min(BW - 1, Math.floor(u * BW)) + i * BW, by = Math.min(BH - 1, Math.floor((1 - v) * BH)), o = 4 * (by * n * BW + bx);
          fill[0] += blurPx[o] * e; fill[1] += blurPx[o + 1] * e; fill[2] += blurPx[o + 2] * e; fw += e; fill[3] = Math.max(fill[3], e);
          // seen first: the farthest of five nearest depths (the middle and the four diagonals), within a tolerance
          const zz = Z[i], px = Math.floor(u * ZW), py = Math.floor(v * ZH);
          const zm = Math.max(zAt(zz, px, py), zAt(zz, px + 1, py + 1), zAt(zz, px - 1, py - 1), zAt(zz, px + 1, py - 1), zAt(zz, px - 1, py + 1));
          if (zm <= 0) continue;
          const tol = 0.003 + 0.008 * zf;
          vis[i] = 1 - smooth(0.5 * tol, tol, zf - zm);
        }
        if (fw > 0) { fill[0] /= fw * 255; fill[1] /= fw * 255; fill[2] /= fw * 255; }
      };
      const K = tank.children;
      // the static mesh: per vertex
      {
        const gS = K[0].geometry, P = gS.attributes.position, nv = P.count;
        const a0 = new Uint8Array(nv * 4), a1 = new Uint8Array(nv * 4), af = new Uint8Array(nv * 4);
        for (let j = 0; j < nv; j++) {
          look(P.getX(j), P.getY(j), P.getZ(j));
          for (let c = 0; c < 4; c++) { a0[4 * j + c] = Math.round(vis[c] * 255); a1[4 * j + c] = Math.round(vis[c + 4] * 255); af[4 * j + c] = Math.round(fill[c] * 255); }
        }
        gS.setAttribute('aSV0', new THREE.BufferAttribute(a0, 4, true)); gS.setAttribute('aSV1', new THREE.BufferAttribute(a1, 4, true)); gS.setAttribute('aSF', new THREE.BufferAttribute(af, 4, true));
      }
      // the tufts: per tuft, the mean over up to 24 of its vertices
      const qv = new THREE.Vector3(), qq = new THREE.Quaternion(), acc = new Float32Array(12);
      for (let m = 1; m < K.length; m++) {
        const gT = K[m].geometry, P = gT.attributes.position, nI = gT.attributes.iPos.count;
        const IP = gT.attributes.iPos.array, IQ = gT.attributes.iQuat.array, IS = gT.attributes.iScale.array;
        const st = Math.max(1, Math.floor(P.count / 24));
        const a0 = new Uint8Array(nI * 4), a1 = new Uint8Array(nI * 4), af = new Uint8Array(nI * 4);
        for (let k2 = 0; k2 < nI; k2++) {
          acc.fill(0); let ns = 0;
          qq.set(IQ[4 * k2], IQ[4 * k2 + 1], IQ[4 * k2 + 2], IQ[4 * k2 + 3]);
          for (let j = 0; j < P.count; j += st) {
            qv.set(P.getX(j), P.getY(j), P.getZ(j)).multiplyScalar(IS[k2]).applyQuaternion(qq);
            look(IP[3 * k2] + qv.x, IP[3 * k2 + 1] + qv.y, IP[3 * k2 + 2] + qv.z);
            for (let c = 0; c < 8; c++) acc[c] += vis[c];
            for (let c = 0; c < 3; c++) acc[8 + c] += fill[c] * fill[3];
            acc[11] += fill[3]; ns++;
          }
          for (let c = 0; c < 4; c++) { a0[4 * k2 + c] = Math.round(acc[c] / ns * 255); a1[4 * k2 + c] = Math.round(acc[c + 4] / ns * 255); }
          for (let c = 0; c < 3; c++) af[4 * k2 + c] = Math.round(acc[11] > 0 ? acc[8 + c] / acc[11] * 255 : 0);
          af[4 * k2 + 3] = Math.round(acc[11] / ns * 255);
        }
        gT.setAttribute('iSV0', new THREE.InstancedBufferAttribute(a0, 4, true)); gT.setAttribute('iSV1', new THREE.InstancedBufferAttribute(a1, 4, true)); gT.setAttribute('iSF', new THREE.InstancedBufferAttribute(af, 4, true));
      }
      // encoded as the film's still is (its log range, its exposure), unless the files say otherwise; rendered without
      // the water, so its loss on the way down is added as for the film's still (water: true, if it is in them)
      if (en.kind === 'srgb') TU0.uSideEnc.value.set(0, 0, 0, en.k ?? 1);
      else { const rg = en.range || S.still_range || [-14, 3]; TU0.uSideEnc.value.set(1, rg[0], rg[1], en.k ?? STILL_K); }
      TU0.uSideLT.value = SD.J.water ? 0 : 1;
      TU0.uSideA.value = tex; TU0.uSideN.value = n;
      // each camera's yaw from its place (about the tank's axis, from the film's), checked against the files' yaw_deg
      const a0 = Math.atan2(E0.y - PIV.y, E0.x - PIV.x);
      angCams = cs.map((c, i) => {
        let y = (Math.atan2(c.e.y - PIV.y, c.e.x - PIV.x) - a0) * 180 / Math.PI; y = ((y + 540) % 360) - 180;
        return { i, yaw: y, pitch: c.pitchDeg ?? REST.pitch, file: c.yawDeg };
      });
      if (CAP) console.log('turned stills, yaw from place / from the files:', JSON.stringify(angCams.map((c) => [+c.yaw.toFixed(2), c.file])));
      setView();
      renderer.initTexture(tex);
      renderer.getContext().finish();
      Object.assign(sideInfo, { n, names: cs.map((c) => c.name), ms: +(performance.now() - t0).toFixed(1), tile: [TW, TH], depth: [ZW, ZH],
        mb: +((n * TW * TH * 4) / 1048576).toFixed(1), tex });
    }
  }
  // ---- the back and side panes' black film, on their outsides: a plane on each for the depth (what is behind it, the
  // fish too, hides); their look is the glass pass's. What only they would show is not shaded at all (uBack)
  {
    // (one-sided, facing out: from inside the tank they are not drawn, the water beyond them as it was)
    const filmMat = new THREE.ShaderMaterial({
      vertexShader: 'void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'void main() { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); }' });
    const g = GLASS, quad = (a, b, c, d) => {
      const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([...a, ...b, ...c, ...d]), 3)); geo.setIndex([0, 1, 2, 0, 2, 3]);
      const m = new THREE.Mesh(geo, filmMat); m.frustumCulled = false; objScene.add(m);
    };
    const yb = IN.y1 + g, xl = IN.x0 - g, xr = IN.x1 + g, yf = IN.y0 - g, zt = IN.z1;
    quad([xl, yb, zt], [xr, yb, zt], [xr, yb, 0], [xl, yb, 0]);
    quad([xl, yf, zt], [xl, yb, zt], [xl, yb, 0], [xl, yf, 0]);
    quad([xr, yf, 0], [xr, yb, 0], [xr, yb, zt], [xr, yf, zt]);
    TU0.uBack.value.set(yb, zt, xl, xr); TU0.uBackY0.value = yf;
    TU0.uCutBox.value.set(IN.x0, IN.x1, IN.y0, IN.y1);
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
    TU.uFilmZ.value = rtZ.texture; FZ.value = rtZ.texture; filmZ.rt = rtZ; TU.uUseStill.value = Q.has('nostill') ? 0 : 1;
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
  const stats = { fps: 0, camera, shoal, WU, U, S, T, culled, gpuTime, profile, side: sideInfo };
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
  // measurement: the surface's place under every picture pixel (rows from the bottom; w = 0 where there is none)
  stats.probeAll = () => {
    const rtP = rt(RT_W, RT_H, { type: THREE.FloatType, depthBuffer: true, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    TU.uDepthMode.value = 2; tank.userData.setDepth(true);
    renderer.setClearColor(0x000000, 0); renderer.setRenderTarget(rtP); renderer.clear(); renderer.render(scene, camera); renderer.setClearColor(0x000000, 1);
    tank.userData.setDepth(false); TU.uDepthMode.value = 0;
    const b = new Float32Array(RT_W * RT_H * 4); renderer.readRenderTargetPixels(rtP, 0, 0, RT_W, RT_H, b); rtP.dispose(); return b;
  };
  // measurement: which outer parts (static vertices past static_old_verts, new tufts) the front pane shows from any
  // of the given places, the films hiding what is behind them (rest: with ?cap, for the files' strip)
  stats.scanVis = (yaws, pitches, ZW = 400) => {
    const K = tank.children, ZH = Math.round(ZW * RT_H / RT_W), oldV = (S.pass7 || {}).static_old_verts ?? Infinity;
    const rtV = rt(ZW, ZH, { type: THREE.FloatType, depthBuffer: true, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    const geo = K.map((m) => m.geometry), vis = K.map((m) => m.visible), dr = Object.assign({}, K[0].geometry.drawRange);
    K.forEach((m, i) => { if (fullG) m.geometry = fullG[i]; m.visible = !m.geometry.userData.shadowOnly; });
    K[0].geometry.setDrawRange(0, Infinity);
    const zc = new THREE.PerspectiveCamera(); zc.matrixAutoUpdate = false; zc.matrixWorldAutoUpdate = false;
    const e = new THREE.Vector3(), r = new THREE.Vector3(), u = new THREE.Vector3(), f = new THREE.Vector3();
    const fe = TU.uFE.value.clone(), ff = TU.uFF.value.clone();
    TU.uDepthMode.value = 1; TU.uSwOn.value = 0; TU.uZAll.value = 1; TU.uFilmCut.value = 1; tank.userData.setDepth(true); clip(true);
    const PS = T.staticGeo.attributes.position.array, nv = PS.length / 3, vS = new Uint8Array(nv);
    // the tufts' sample points (eight vertices of each new tuft)
    const tl = [];
    T.groups.forEach((g, gi) => { if (g.shadowOnly) return; const nw = g.geo.attributes.iNew.array, ix = [];
      for (let k = 0; k < g.count; k++) if (nw[k] > 0.5) ix.push(k);
      if (!ix.length) return;
      const P = g.geo.attributes.position, st = Math.max(1, Math.floor(P.count / 8)), IP = g.geo.attributes.iPos.array, IQ = g.geo.attributes.iQuat.array, IS = g.geo.attributes.iScale.array;
      const pts = new Float32Array(ix.length * 8 * 3), q = new THREE.Quaternion(), v = new THREE.Vector3(); let n = 0;
      ix.forEach((k, a) => { q.set(IQ[4 * k], IQ[4 * k + 1], IQ[4 * k + 2], IQ[4 * k + 3]);
        for (let j = 0, c = 0; c < 8; j += st, c++) { const jj = Math.min(j, P.count - 1); v.set(P.getX(jj), P.getY(jj), P.getZ(jj)).multiplyScalar(IS[k]).applyQuaternion(q);
          pts[n++] = IP[3 * k] + v.x; pts[n++] = IP[3 * k + 1] + v.y; pts[n++] = IP[3 * k + 2] + v.z; } });
      tl.push({ gi, j0: g.j0, ix, pts, seen: new Uint8Array(ix.length) }); });
    const z = new Float32Array(ZW * ZH * 4);
    for (const yaw of yaws) for (const pitch of pitches) {
      rig(yaw, pitch, e, r, u, f); const k = kEye(yaw), n = 0.01 / k, L = -tanX - WIN.ox * TPX, Tt = tanY + WIN.oy * TPX;
      zc.projectionMatrix.makePerspective(L * n, (L + RT_W * TPX) * n, Tt * n, (Tt - RT_H * TPX) * n, 0.01, 3.0);
      zc.matrixWorld.makeBasis(r, u, f.clone().negate()).setPosition(e); zc.matrixWorldInverse.copy(zc.matrixWorld).invert(); zc.position.copy(e);
      TU.uFE.value.copy(e); TU.uFF.value.copy(f);
      renderer.setClearColor(0x000000, 1); renderer.setRenderTarget(rtV); renderer.clear(); renderer.render(scene, zc);
      renderer.readRenderTargetPixels(rtV, 0, 0, ZW, ZH, z);
      const l = L / k, w = RT_W * TPX / k, t = Tt / k, h = RT_H * TPX / k;
      const at = (x, y) => (x < 0 || y < 0 || x >= ZW || y >= ZH) ? 0 : z[4 * (y * ZW + x)];
      const test = (x, y, zz) => { const dx = x - e.x, dy = y - e.y, dz = zz - e.z, zf = dx * f.x + dy * f.y + dz * f.z; if (zf < 0.02) return false;
        const tx = (dx * r.x + dy * r.y + dz * r.z) / zf, ty = (dx * u.x + dy * u.y + dz * u.z) / zf;
        const px = Math.floor((tx - l) / w * ZW), py = ZH - 1 - Math.floor((t - ty) / h * ZH);
        const zm = Math.max(at(px, py), at(px + 1, py + 1), at(px - 1, py - 1), at(px + 1, py - 1), at(px - 1, py + 1));
        return zm > 0 && zf - zm < 0.003 + 0.008 * zf; };
      for (let i = oldV; i < nv; i++) if (!vS[i] && test(PS[3 * i], PS[3 * i + 1], PS[3 * i + 2])) vS[i] = 1;
      for (const g of tl) for (let a = 0; a < g.ix.length; a++) { if (g.seen[a]) continue; for (let c = 0; c < 8; c++) { const o = (a * 8 + c) * 3; if (test(g.pts[o], g.pts[o + 1], g.pts[o + 2])) { g.seen[a] = 1; break; } } }
    }
    tank.userData.setDepth(false); TU.uDepthMode.value = 0; TU.uSwOn.value = 1; TU.uZAll.value = 0; TU.uFilmCut.value = 0; clip(true);
    TU.uFE.value.copy(fe); TU.uFF.value.copy(ff); renderer.setRenderTarget(null); rtV.dispose();
    K.forEach((m, i) => { m.geometry = geo[i]; m.visible = vis[i]; }); K[0].geometry.setDrawRange(dr.start, dr.count);
    // runs [start, length] of seen static vertices, and the seen new tufts' indices in the file
    const runs = (idx) => { const o = []; for (const i of idx) { if (o.length && o[o.length - 2] + o[o.length - 1] === i) o[o.length - 1]++; else o.push(i, 1); } return o; };
    const sv = []; for (let i = oldV; i < nv; i++) if (vS[i]) sv.push(i);
    const tv = []; for (const g of tl) g.ix.forEach((k, a) => { if (g.seen[a]) tv.push(g.j0 + k); });
    tv.sort((a, b) => a - b);
    return { nvNew: nv - oldV, nvSeen: sv.length, ntNew: tl.reduce((a, g) => a + g.ix.length, 0), ntSeen: tv.length, sRuns: runs(sv), tRuns: runs(tv) };
  };
  stats.skip = skip; stats.mats = { softMat, scatMat, blurSh, downMat, waterMat, quarterMat, glassMat, logMat, boxMat, liftMat, gradeMat, blurMat, grainMat, presentMat };
  stats.parts = { grainMat, renderer, rtLin, rtGrade, tank, draw, shadowPass, waterMat, scatMat, dofMat, BEAM, fishScene, objScene, specks, meshes };
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); cancelAnimationFrame(raf); });
  canvas.addEventListener('webglcontextrestored', () => location.reload());
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) cancelAnimationFrame(raf); else { last = performance.now(); raf = requestAnimationFrame(frame); }
  });
  // the fish in their places before the first picture (a capture draws without the loop)
  shoal.write(meshes); food.userData.update(shoal.flakes);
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
  if (!CAP) try { canvas.focus({ preventScroll: true }); } catch (_) { /* focus is a nicety */ }
}

main().catch((e) => { console.error(e); if (CAP) window.__tankError = String(e && e.stack || e); });
