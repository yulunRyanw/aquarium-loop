// The aquarium, live. The still tank is a Blender plate over its own depth (plate.js); the fish, specks and food are
// three.js lit by a model of the one lamp (light.js). The visitor leans by moving the pointer or tilting the phone,
// taps the water to drop food, taps near a fish to make the shoal dart.
import * as THREE from 'three';
import { lightUniforms } from './light.js';
import { decodeDepth, makeSurfaceLookup, makePlate } from './plate.js';
import { makeFishMeshes, Shoal } from './fish.js';
import { makeSpecks, makeFood } from './specks.js';

const canvas = document.getElementById('view');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const A = './assets/';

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
  const [imA, imB, imD, imL, fishJson] = await Promise.all([
    loadImage(A + cam.plate.a), loadImage(A + cam.plate.b).catch(() => null), loadImage(A + cam.depth.file), loadImage(A + cam.lift.file),
    fetch(A + 'ember.json').then((r) => r.json())]);
  const tex = { a: texFrom(imA, true), b: imB ? texFrom(imB, true) : null, lift: texFrom(imL, false) };
  if (!tex.b) tex.b = tex.a;

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', alpha: false });
  renderer.setClearColor(0x000000, 1);
  renderer.autoClear = true;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera();
  camera.matrixAutoUpdate = true;

  const U = lightUniforms(cam, tex);
  const depth = decodeDepth(imD, cam);
  const surfaceAt = makeSurfaceLookup(depth, cam);
  const plate = makePlate(depth, cam, tex, U);
  scene.add(plate);
  const meshes = makeFishMeshes(fishJson, U);
  scene.add(meshes.meshBody, meshes.meshFin);
  const motion = { value: reduced.matches ? 0.55 : 1.0 };
  U.uMotion.value = motion.value;
  reduced.addEventListener('change', () => { motion.value = reduced.matches ? 0.55 : 1.0; U.uMotion.value = motion.value; });
  const shoal = new Shoal(cam, surfaceAt, motion);
  const specks = makeSpecks(cam, U, 1400);
  scene.add(specks);
  const food = makeFood(U, 64);
  scene.add(food);

  // the finish: fresh grain each frame and a light vignette, over the whole frame (the film grade (tools/finish.py) camera(), live)
  const finishMat = new THREE.ShaderMaterial({
    uniforms: { uSeed: { value: 0 }, uFrame: { value: new THREE.Vector4(0, 0, 1, 1) } },
    vertexShader: 'void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: /* glsl */`
      uniform float uSeed; uniform vec4 uFrame;
      float h(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
      void main() {
        vec2 p = gl_FragCoord.xy;
        // gaussian-ish grain from three uniforms, a little soft
        float n = (h(p + uSeed) + h(p + uSeed * 1.7 + 17.0) + h(p + vec2(1.0, 0.0) + uSeed) - 1.5) * 1.6;
        // the vignette on the full 9:16 frame (uFrame: its origin and size in device pixels)
        vec2 q = (p - uFrame.xy) / uFrame.zw * 2.0 - 1.0;
        float r2 = q.x * q.x * 0.75 + q.y * q.y * 0.45;
        float vig = pow(1.0 - 0.12 * pow(clamp(r2, 0.0, 1.4), 1.1), 1.0 / 2.2);
        // out = dst * k + c: the grain's share that scales with the picture, and a small lift-free share for the dark
        float k = vig * (1.0 - 0.012 + 0.012 * n);
        float c = max(0.0, 0.0028 * (n + 0.8));
        gl_FragColor = vec4(vec3(c), clamp(k, 0.0, 1.0));
      }`,
    depthTest: false, depthWrite: false, transparent: true,
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.SrcAlphaFactor,
  });
  const tri = new THREE.BufferGeometry();
  tri.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  const finishMesh = new THREE.Mesh(tri, finishMat);
  finishMesh.frustumCulled = false; finishMesh.renderOrder = 10;
  scene.add(finishMesh);

  // ---- the view: an off-axis frustum through a fixed window (the film frame at the front glass), from a leaning eye
  const E0 = new THREE.Vector3(...cam.eye), R = new THREE.Vector3(...cam.right), Up = new THREE.Vector3(...cam.up), F = new THREE.Vector3(...cam.forward);
  const Dw = cam.window.y - cam.eye[1];                 // forward distance from the eye to the window (glass front)
  const tanFx = cam.tan_half_x / cam.overscan, tanFy = cam.tan_half_y / cam.overscan;
  const basis = new THREE.Matrix4().makeBasis(R, Up, F.clone().negate());
  camera.quaternion.setFromRotationMatrix(basis);
  let cssW = 1, cssH = 1, dpr = 1, frameCss = { x: 0, y: 0, w: 1, h: 1 };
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
    const pxPerTan = cssH * dpr / (2 * tanFy);
    specks.material.uniforms.uPx.value = pxPerTan; specks.material.uniforms.uDpr.value = dpr;
    food.material.uniforms.uPx.value = pxPerTan; food.material.uniforms.uDpr.value = dpr;
  }
  function resize() {
    const vw = window.innerWidth, vh = window.innerHeight;
    cssH = vh; cssW = Math.min(vw, Math.round(vh * 9 / 16));
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    renderer.setPixelRatio(dpr);
    renderer.setSize(cssW, cssH, true);
    // the 9:16 frame in device pixels, for the vignette (wider than the canvas on narrow phones)
    const fw = vh * 9 / 16;
    frameCss = { x: (cssW - fw) / 2, y: 0, w: fw, h: vh };
    finishMat.uniforms.uFrame.value.set(frameCss.x * dpr, 0, fw * dpr, vh * dpr);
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
    shoal.step(dt);
    shoal.write(meshes);
    food.userData.update(shoal.flakes);
    finishMat.uniforms.uSeed.value = (now * 0.0731) % 1000;
    renderer.render(scene, camera);
  }
  function frame(now) {
    raf = requestAnimationFrame(frame);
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
