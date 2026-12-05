// The aquarium, live. The still tank is a plate over its own depth (plate.js): at its centre, exactly the reference
// clip's tank (its temporal median); the fish, specks and food are three.js lit by a model of the one lamp (light.js).
// Everything is drawn into a fixed 960-pixel-high picture (the clip's 540 x 960), given the clip's moving grain at 24
// steps a second, and shown scaled to the window with smooth filtering, as a video player would. The visitor leans by
// moving the pointer or tilting the phone, taps the water to drop food, taps near a fish to make the shoal dart.
import * as THREE from 'three';
import { lightUniforms } from './light.js';
import { decodeDepth, makeSurfaceLookup, makePlate } from './plate.js';
import { makeFishMeshes, Shoal } from './fish.js';
import { makeSpecks, makeFood } from './specks.js';

const canvas = document.getElementById('view');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const A = './assets/';

const RT_H = 960;                     // the picture's height in pixels (the clip's)
const CAP = new URLSearchParams(location.search).has('cap');   // test mode: picture shown 1:1 at the top left, clock stopped
// grain sizes (display units, 0-1) for the slow and fresh shares and a little colour: fitted by tools/compare.py
const GRAIN = { slow: 0.056, fresh: 0.031, chroma: 0.010 };
const FISH_BLUR = '0.70';             // px of gaussian on the fish layer (GUESS; the clip's fish are soft at the outline)
const LEAN_X = 0.025, LEAN_Z = 0.015, LEAN_DOWN = 0.010;   // metres of eye travel at the limits (checked against the plate)

async function loadImage(url) {
  const r = await fetch(url); if (!r.ok) throw new Error(url + ' ' + r.status);
  const b = await r.blob();
  return createImageBitmap(b, { colorSpaceConversion: 'none', premultiplyAlpha: 'none', imageOrientation: 'none' });
}
function texFrom(img, mip) {
  const t = new THREE.Texture(img);
  t.flipY = false; t.colorSpace = THREE.NoColorSpace;
  t.generateMipmaps = mip; t.minFilter = mip ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter; t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.anisotropy = 4;
  t.needsUpdate = true; return t;
}

async function main() {
  const cam = await (await fetch(A + 'camera.json')).json();
  const [imA, imB, imD, imL, imG, imS, fishJson] = await Promise.all([
    loadImage(A + cam.plate.a), loadImage(A + cam.plate.b).catch(() => null), loadImage(A + cam.depth.file), loadImage(A + cam.lift.file),
    loadImage(A + cam.grain.file), loadImage(A + cam.sway.file),
    fetch(A + 'ember.json').then((r) => r.json())]);
  const plan = await (await fetch(A + 'shoal.json')).json();
  const tex = { a: texFrom(imA, true), b: imB ? texFrom(imB, true) : null, lift: texFrom(imL, false), grain: texFrom(imG, false), sway: texFrom(imS, false) };
  tex.sway.minFilter = tex.sway.magFilter = THREE.NearestFilter;
  if (!tex.b) tex.b = tex.a;

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', alpha: false });
  renderer.setClearColor(0x000000, 1);
  renderer.autoClear = true;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera();
  camera.matrixAutoUpdate = true;

  const U = lightUniforms(cam, tex);
  const depth = decodeDepth(imD, cam);
  const surfaceAt = makeSurfaceLookup(depth, cam);
  const plate = makePlate(depth, cam, tex, U, cam.sway);
  scene.add(plate);
  const meshes = makeFishMeshes(fishJson, U);
  scene.add(meshes.meshBody, meshes.meshFin);
  const motion = { value: reduced.matches ? 0.55 : 1.0 };
  U.uMotion.value = motion.value;
  reduced.addEventListener('change', () => { motion.value = reduced.matches ? 0.55 : 1.0; U.uMotion.value = motion.value; });
  const shoal = new Shoal(cam, surfaceAt, motion, plan);
  const specks = makeSpecks(cam, U, 900);
  scene.add(specks);
  const food = makeFood(U, 64);
  scene.add(food);

  // ---- the picture: the scene into a fixed-size target (4x MSAA), then the clip's grain at that size, then shown
  // scaled to the canvas. Grain measured against the clip's median (tools/video_stats.py): luminance noise in blobs of
  // about 2 px (autocorrelation 0.70 at 1 px, 0.30 at 2, 0 at 4), most of it slow (frame-to-frame correlation 0.78,
  // gone by about 10 frames) with a small fresh share; its size grows with the square root of the picture's level.
  const rtScene = new THREE.WebGLRenderTarget(4, 4, { samples: 4, depthBuffer: true, colorSpace: THREE.NoColorSpace });
  const rtPic = new THREE.WebGLRenderTarget(4, 4, { depthBuffer: false, colorSpace: THREE.NoColorSpace,
    minFilter: THREE.LinearFilter, magFilter: CAP ? THREE.NearestFilter : THREE.LinearFilter });
  // the fish are drawn on their own (over the plate's depth) and softened by a small blur before they join the picture:
  // the clip's fish are soft at the outline (depth of field and motion over a 24-sample frame)
  const rtFish = new THREE.WebGLRenderTarget(4, 4, { samples: 4, depthBuffer: true, colorSpace: THREE.NoColorSpace });
  const rtBlurA = new THREE.WebGLRenderTarget(4, 4, { depthBuffer: false, colorSpace: THREE.NoColorSpace });
  const rtBlurB = new THREE.WebGLRenderTarget(4, 4, { depthBuffer: false, colorSpace: THREE.NoColorSpace });
  const blurMat = new THREE.ShaderMaterial({
    uniforms: { tSrc: { value: null }, uDir: { value: new THREE.Vector2() } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: /* glsl */`
      uniform sampler2D tSrc; uniform vec2 uDir; varying vec2 vUv;
      void main() {      // gaussian, sigma ${FISH_BLUR} px (premultiplied colour and coverage)
        vec4 s = vec4(0.0); float wt = 0.0;
        for (int i = -3; i <= 3; i++) { float w = exp(-0.5 * float(i * i) / (${FISH_BLUR} * ${FISH_BLUR})); s += texture2D(tSrc, vUv + uDir * float(i)) * w; wt += w; }
        gl_FragColor = s / wt;
      }`,
    depthTest: false, depthWrite: false,
  });
  const quad = new THREE.BufferGeometry();
  quad.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  const grainMat = new THREE.ShaderMaterial({
    uniforms: { tSrc: { value: rtScene.texture }, tFish: { value: rtBlurB.texture }, tAmp: { value: tex.grain }, uOff: { value: 0 },
      uAmp: { value: cam.grain.scale / cam.grain.beam }, uF: { value: 0 }, uK: { value: new THREE.Vector3(GRAIN.slow, GRAIN.fresh, GRAIN.chroma) } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: /* glsl */`
      uniform sampler2D tSrc, tFish, tAmp; uniform float uF, uOff, uAmp; uniform vec3 uK; varying vec2 vUv;
      float h(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z) - 0.5; }
      // white noise on a 2 px lattice, bilinear between lattice points: blobs of about 2 px
      float lat(vec2 q, float t) { vec2 i = floor(q), f = fract(q);
        return mix(mix(h(vec3(i, t)), h(vec3(i + vec2(1, 0), t)), f.x), mix(h(vec3(i + vec2(0, 1), t)), h(vec3(i + vec2(1, 1), t)), f.x), f.y); }
      void main() {
        vec4 fsh = texture2D(tFish, vUv);
        vec3 c = texture2D(tSrc, vUv).rgb * (1.0 - fsh.a) + fsh.rgb;
        vec2 q = gl_FragCoord.xy / 2.6;
        // slow part: keys every 10 frames, smoothly blended (the clip's grain decorrelates over about 10 frames)
        float k = uF / 10.0, k0 = floor(k), w = smoothstep(0.0, 1.0, k - k0);
        float slow = mix(lat(q, k0), lat(q + 17.3, k0 + 1.0), w) / sqrt(1.0 - 2.0 * w * (1.0 - w));
        float fresh = lat(q + 41.7, 1000.0 + uF);
        float n = slow * uK.x + fresh * uK.y;
        // the clip's own noise level at this place (assets/grain.png), relative to the beam's
        vec2 fp = vec2((gl_FragCoord.x + uOff) / 540.0, 1.0 - gl_FragCoord.y / 960.0);
        float s = pow(texture2D(tAmp, fp).r * uAmp, 0.85);   // exponent fitted by tools/compare.py's regions
        vec3 ch = vec3(lat(q + 5.1, k0 + 300.0), lat(q + 9.7, k0 + 600.0), lat(q + 3.3, k0 + 900.0));
        gl_FragColor = vec4(c + (n + ch * uK.z) * s, 1.0);
      }`,
    depthTest: false, depthWrite: false,
  });
  const presentMat = new THREE.ShaderMaterial({
    uniforms: { tSrc: { value: rtPic.texture } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: 'uniform sampler2D tSrc; varying vec2 vUv; void main(){ gl_FragColor = vec4(texture2D(tSrc, vUv).rgb, 1.0); }',
    depthTest: false, depthWrite: false,
  });
  const post = new THREE.Scene(), postCam = new THREE.Camera();
  const postMesh = new THREE.Mesh(quad, grainMat); postMesh.frustumCulled = false; post.add(postMesh);
  let rw = 540;

  // ---- the view: an off-axis frustum through a fixed window (the film frame at the front glass), from a leaning eye
  const E0 = new THREE.Vector3(...cam.eye), R = new THREE.Vector3(...cam.right), Up = new THREE.Vector3(...cam.up), F = new THREE.Vector3(...cam.forward);
  const Dw = cam.window.y - cam.eye[1];                 // forward distance from the eye to the window (glass front)
  const tanFx = cam.tan_half_x / cam.overscan, tanFy = cam.tan_half_y / cam.overscan;
  const basis = new THREE.Matrix4().makeBasis(R, Up, F.clone().negate());
  camera.quaternion.setFromRotationMatrix(basis);
  let cssW = 1, cssH = 1, dpr = 1;
  const lean = { x: 0, z: 0, tx: 0, tz: 0 };
  const near = 0.05, far = 2.0;
  function setView() {
    const hh = Dw * tanFy;
    const aspect = cssW / cssH;
    const hw = Math.min(hh * aspect, Dw * tanFx);
    const cx = -lean.x, cz = -lean.z, k = near / Dw;
    camera.position.copy(E0).addScaledVector(R, lean.x).addScaledVector(Up, lean.z);
    camera.updateMatrixWorld();
    camera.projectionMatrix.makePerspective((cx - hw) * k, (cx + hw) * k, (cz + hh) * k, (cz - hh) * k, near, far);
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    U.uEye.value.copy(camera.position);
    const pxPerTan = RT_H / (2 * tanFy);
    specks.material.uniforms.uPx.value = pxPerTan; specks.material.uniforms.uDpr.value = 1;
    food.material.uniforms.uPx.value = pxPerTan; food.material.uniforms.uDpr.value = 1;
  }
  function resize() {
    const vw = window.innerWidth, vh = window.innerHeight;
    cssH = vh; cssW = Math.min(vw, Math.round(vh * 9 / 16));
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    rw = Math.min(540, Math.round(RT_H * cssW / cssH));
    for (const t of [rtScene, rtPic, rtFish, rtBlurA, rtBlurB]) t.setSize(rw, RT_H);
    grainMat.uniforms.uOff.value = (540 - rw) / 2;
    if (CAP) {                      // 1:1 device pixels at the top left, for screenshot measurement
      cssW = rw / dpr; cssH = RT_H / dpr;
      Object.assign(canvas.style, { position: 'absolute', left: '0', top: '0' });
    }
    renderer.setPixelRatio(dpr);
    renderer.setSize(cssW, cssH, true);
    setView();
  }
  window.addEventListener('resize', resize);
  resize();

  // ---- input: lean with the pointer (mouse, pen) or the phone's tilt; tap for food or to startle
  let haveTilt = false;
  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch' && haveTilt) return;
    if (e.pointerType === 'touch' && !e.isPrimary) return;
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
    // drift the rest position slowly, so the tank re-centres when the phone is held a new way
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
      D.requestPermission().then((s) => { if (s === 'granted') window.addEventListener('deviceorientation', onTilt); }).catch(() => {});
    } else window.addEventListener('deviceorientation', onTilt);
  }
  if (window.DeviceOrientationEvent && typeof window.DeviceOrientationEvent.requestPermission !== 'function') askTilt();

  const ray = new THREE.Vector3(), tmp = new THREE.Vector3();
  function tap(clientX, clientY) {
    const r = canvas.getBoundingClientRect();
    const nx = ((clientX - r.left) / r.width) * 2 - 1, ny = 1 - ((clientY - r.top) / r.height) * 2;
    ray.set(nx, ny, 0.5).unproject(camera).sub(camera.position).normalize();
    // near a fish? (within about 3.5 % of the frame's width on screen, a fish length or so)
    let best = null, bd = 1e9;
    for (const f of shoal.fish) {
      tmp.set(...f.p).project(camera);
      const dx = (tmp.x - nx) * r.width / 2, dy = (tmp.y - ny) * r.height / 2;
      const d = Math.hypot(dx, dy);
      if (d < bd) { bd = d; best = f; }
    }
    if (best && bd < Math.max(18, r.width * 0.035)) {
      const fwdF = (best.p[0] - camera.position.x) * F.x + (best.p[1] - camera.position.y) * F.y + (best.p[2] - camera.position.z) * F.z;
      const t = fwdF / ray.dot(F);
      shoal.startle([camera.position.x + ray.x * t, camera.position.y + ray.y * t, camera.position.z + ray.z * t]);
      return;
    }
    // food: where the tap's ray reaches the clearing (y about 0.14), or just short of a surface in front of that
    let t = (0.14 - camera.position.y) / ray.y;
    const P = [camera.position.x + ray.x * t, camera.position.y + ray.y * t, camera.position.z + ray.z * t];
    const s = surfaceAt(P);
    if (s.surf < s.f) { t *= Math.max(0.5, (s.surf - 0.02) / s.f); }
    const [lo, hi] = cam.fish_bounds;
    const x = Math.max(lo[0] + 0.01, Math.min(hi[0] - 0.01, camera.position.x + ray.x * t));
    const y = Math.max(lo[1] + 0.005, Math.min(hi[1] - 0.01, camera.position.y + ray.y * t));
    shoal.dropFood(x, y);
  }
  let down = null;
  canvas.addEventListener('pointerdown', (e) => { askTilt(); down = { x: e.clientX, y: e.clientY, t: performance.now() }; });
  canvas.addEventListener('pointerup', (e) => {
    if (!down) return;
    if (Math.hypot(e.clientX - down.x, e.clientY - down.y) < 12 && performance.now() - down.t < 600) tap(e.clientX, e.clientY);
    down = null;
  });
  canvas.addEventListener('keydown', (e) => {          // keyboard: Enter or space drops food in the middle of the frame
    if (e.key === 'Enter' || e.key === ' ') { const [lo, hi] = cam.fish_bounds; shoal.dropFood((lo[0] + hi[0]) / 2 + 0.03, 0.13); e.preventDefault(); }
  });

  // ---- the loop, stopped while the tab is hidden
  let last = performance.now(), running = true, raf = 0, frames = 0, fpsT = last;
  const stats = window.__tank = { fps: 0, frameMs: 0, shoal, camera, lean, U };
  function advance(dt, now) {
    const ease = 1 - Math.exp(-dt / (reduced.matches ? 0.6 : 0.3));
    const lim = reduced.matches ? 0.5 : 1.0;
    lean.x += (lean.tx * lim - lean.x) * ease; lean.z += (lean.tz * lim - lean.z) * ease;
    setView();
    U.uTime.value += dt;
    f24t += dt; while (f24t >= 1 / 24) { f24t -= 1 / 24; f24++; }     // the grain steps at the clip's 24 a second
    shoal.step(dt);
    shoal.write(meshes);
    food.userData.update(shoal.flakes);
    draw();
  }
  let f24 = 0, f24t = 0;
  function draw() {
    specks.material.uniforms.uF24.value = f24 % 4800;
    meshes.meshBody.visible = meshes.meshFin.visible = false;
    renderer.setRenderTarget(rtScene); renderer.render(scene, camera);
    // the fish alone, behind whatever of the plate is in front of them
    meshes.meshBody.visible = meshes.meshFin.visible = true; specks.visible = food.visible = false;
    plate.children.forEach((m) => { m.material.colorWrite = false; });
    renderer.setClearColor(0x000000, 0);
    renderer.setRenderTarget(rtFish); renderer.render(scene, camera);
    renderer.setClearColor(0x000000, 1);
    plate.children.forEach((m) => { m.material.colorWrite = true; });
    specks.visible = food.visible = true;
    postMesh.material = blurMat;
    blurMat.uniforms.tSrc.value = rtFish.texture; blurMat.uniforms.uDir.value.set(1 / rw, 0);
    renderer.setRenderTarget(rtBlurA); renderer.render(post, postCam);
    blurMat.uniforms.tSrc.value = rtBlurA.texture; blurMat.uniforms.uDir.value.set(0, 1 / RT_H);
    renderer.setRenderTarget(rtBlurB); renderer.render(post, postCam);
    postMesh.material = grainMat; grainMat.uniforms.uF.value = f24 % 4800;
    renderer.setRenderTarget(rtPic); renderer.render(post, postCam);
    postMesh.material = presentMat;
    renderer.setRenderTarget(null); renderer.render(post, postCam);
  }
  function frame(now) {
    raf = requestAnimationFrame(frame);
    if (CAP) return;
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    advance(dt, now);
    frames++;
    if (now - fpsT > 1000) { stats.fps = frames * 1000 / (now - fpsT); frames = 0; fpsT = now; }
  }
  // for checking in a background tab (where frames are throttled): run n frames of 1/60 s, return a PNG of the last
  // (in small batches with a pause between, so the GPU is never handed a long stall)
  stats.tick = async (n = 1) => {
    const gl = renderer.getContext(); let t = performance.now();
    for (let i = 0; i < n; i++) {
      t += 1000 / 60; advance(1 / 60, t);
      if (i % 4 === 3) { gl.finish(); await new Promise((r) => setTimeout(r, 8)); }
    }
    return n;
  };
  stats.tap = (x, y) => tap(x, y);
  stats.parts = { renderer, rtPic, specks, grainMat, meshes, food, plate, draw };
  // test: put everything at frame k of the clip's 24 fps loop (idle fish, grain, ripple) and draw it
  stats.seek = (k) => {
    shoal.seek(k / 24); U.uTime.value = k / 24; f24 = k; f24t = 0;
    setView(); shoal.write(meshes); food.userData.update(shoal.flakes); draw(); return k;
  };
  stats.bench = (n = 30) => { const gl = renderer.getContext(); gl.finish(); const t0 = performance.now(); let t = t0; for (let i = 0; i < n; i++) { t += 16.7; advance(1 / 60, t); gl.finish(); } return (performance.now() - t0) / n; };
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); running = false; cancelAnimationFrame(raf); });
  canvas.addEventListener('webglcontextrestored', () => location.reload());
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { running = false; cancelAnimationFrame(raf); }
    else if (!running) { running = true; last = performance.now(); raf = requestAnimationFrame(frame); }
  });
  raf = requestAnimationFrame(frame);
  canvas.classList.add('on');
}

main().catch((e) => { console.error(e); });
