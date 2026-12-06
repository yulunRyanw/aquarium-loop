// The still tank: the Blender plate laid over its own depth. One vertex every 4 plate pixels, placed in tank space
// on the film camera's ray through that pixel at the depth of the nearest surface there, so from the film's eye the
// picture is exact and from a leaning eye it shifts as the tank would. Two plates with the surface ripple at two
// phases are cross-faded through a slow moving mask: the light on the sand and in the beam shimmers.
import * as THREE from 'three';

export function decodeDepth(img, cam) {
  const [gw, gh] = cam.depth.grid;
  const c = document.createElement('canvas'); c.width = gw; c.height = gh;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0);
  const px = g.getImageData(0, 0, gw, gh).data;
  const fwd = new Float32Array(gw * gh), hit = new Uint8Array(gw * gh);
  const { near, far } = cam.depth;
  for (let i = 0; i < gw * gh; i++) {
    fwd[i] = near + ((px[4 * i] << 8) | px[4 * i + 1]) / 65535 * (far - near);
    hit[i] = px[4 * i + 2] > 127 ? 1 : 0;
  }
  return { gw, gh, fwd, hit };
}

// forward distance (from the film eye) of the plate's surface where world point P projects; Infinity off the plate
export function makeSurfaceLookup(depth, cam) {
  const E = cam.eye, R = cam.right, U = cam.up, F = cam.forward, tx = cam.tan_half_x, ty = cam.tan_half_y;
  const { gw, gh, fwd } = depth;
  return function surfaceAt(P) {
    const vx = P[0] - E[0], vy = P[1] - E[1], vz = P[2] - E[2];
    const f = vx * F[0] + vy * F[1] + vz * F[2];
    if (f <= 1e-3) return { surf: Infinity, f };
    const u = 0.5 + 0.5 * (vx * R[0] + vy * R[1] + vz * R[2]) / (f * tx);
    const v = 0.5 - 0.5 * (vx * U[0] + vy * U[1] + vz * U[2]) / (f * ty);
    if (u < 0 || u > 1 || v < 0 || v > 1) return { surf: Infinity, f };
    const i = Math.round(u * (gw - 1)), j = Math.round(v * (gh - 1));
    return { surf: fwd[j * gw + i], f, u, v };
  };
}

// Two layers. The front layer is the nearest surface in each cell, with the triangles that span a depth step (an
// edge between a near leaf and the far wall) left out, so they never stretch into streaks. The back layer is the same
// picture over a depth pushed back by one cell at every step (a 3 x 3 maximum), drawn behind: where the front layer
// has a hole, the visitor sees the far side continue, as when leaning reveals what a leaf hid.
function layerGeometry(depth, cam, fwd) {
  const { gw, gh } = depth;
  const E = cam.eye, R = cam.right, Uv = cam.up, F = cam.forward, tx = cam.tan_half_x, ty = cam.tan_half_y;
  const pos = new Float32Array(gw * gh * 3), uv = new Float32Array(gw * gh * 2), dd = new Float32Array(gw * gh);
  for (let j = 0; j < gh; j++) {
    for (let i = 0; i < gw; i++) {
      const k = j * gw + i, u = i / (gw - 1), v = j / (gh - 1);
      const nx = u * 2 - 1, ny = 1 - v * 2, d = fwd[k];
      for (let a = 0; a < 3; a++) pos[3 * k + a] = E[a] + d * (F[a] + nx * tx * R[a] + ny * ty * Uv[a]);
      uv[2 * k] = u; uv[2 * k + 1] = v; dd[k] = d;
    }
  }
  const idx = new Uint32Array((gw - 1) * (gh - 1) * 6);
  let n = 0;
  for (let j = 0; j < gh - 1; j++) {
    for (let i = 0; i < gw - 1; i++) {
      const a = j * gw + i, b = a + 1, c = a + gw, d = c + 1;
      if (Math.abs(fwd[a] - fwd[d]) < Math.abs(fwd[b] - fwd[c])) { idx[n++] = a; idx[n++] = c; idx[n++] = d; idx[n++] = a; idx[n++] = d; idx[n++] = b; }
      else { idx[n++] = a; idx[n++] = c; idx[n++] = b; idx[n++] = b; idx[n++] = c; idx[n++] = d; }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setAttribute('aD', new THREE.BufferAttribute(dd, 1));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  return geo;
}

export function makePlate(depth, cam, tex, U, sway) {
  const { gw, gh, fwd } = depth;
  const back = new Float32Array(gw * gh);
  for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
    let m = 0;
    for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
      const jj = Math.min(gh - 1, Math.max(0, j + b)), ii = Math.min(gw - 1, Math.max(0, i + a));
      m = Math.max(m, fwd[jj * gw + ii]);
    }
    back[j * gw + i] = m;
  }
  const mk = (front) => new THREE.ShaderMaterial({
    uniforms: { uA: { value: tex.a }, uB: { value: tex.b }, uTime: U.uTime, uMotion: U.uMotion, uGrid: { value: new THREE.Vector2(gw - 1, gh - 1) },
      uSway: { value: tex.sway }, uPlatePx: { value: new THREE.Vector2(cam.plate.w, cam.plate.h) } },
    vertexShader: /* glsl */`
      attribute float aD;
      varying vec2 vUv; varying float vD;
      void main() { vUv = uv; vD = aD; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */`
      uniform sampler2D uA, uB, uSway; uniform float uTime, uMotion; uniform vec2 uGrid, uPlatePx;
      const vec2 SG = vec2(${sway.gx}.0, ${sway.gy}.0); const float SK = ${sway.keys}.0;
      // the fern's sway, measured from the clip (assets/sway.png): block shift in frame pixels at key k
      vec2 swayKey(vec2 b, float k) {
        b = clamp(b, vec2(0.5), SG - 0.5);
        vec2 t = vec2((k * SG.x + b.x) / (SK * SG.x), b.y / SG.y);
        return (texture2D(uSway, t).rg * 255.0 - 128.0) / ${sway.scale}.0;
      }
      vec2 swayAt(vec2 px, float key) {
        vec2 b = px / ${sway.block}.0 - 0.5, i = floor(b), f = fract(b);
        float k0 = mod(floor(key), SK), k1 = mod(k0 + 1.0, SK), w = fract(key);
        vec2 d = vec2(0.0);
        for (int n = 0; n < 2; n++) {
          float k = n == 0 ? k0 : k1;
          vec2 v = mix(mix(swayKey(i + 0.5, k), swayKey(i + vec2(1.5, 0.5), k), f.x),
                       mix(swayKey(i + vec2(0.5, 1.5), k), swayKey(i + 1.5, k), f.x), f.y);
          d += v * (n == 0 ? 1.0 - w : w);
        }
        return d;
      }
      varying vec2 vUv; varying float vD;
      float h2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float n2(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(h2(i), h2(i + vec2(1, 0)), f.x), mix(h2(i + vec2(0, 1)), h2(i + vec2(1, 1)), f.x), f.y); }
      void main() {
        ${front ? `// depth change per grid cell across this triangle (constant over it): a step, not a surface
        vec2 g = vUv * uGrid;
        float dz = length(vec2(dFdx(vD), dFdy(vD)));
        float dc = length(vec2(length(dFdx(g)), length(dFdy(g)))) + 1e-5;
        if (dz / dc > 0.025 * vD) discard;` : ''}
        float t = uTime * uMotion;
        // frame pixel (the clip's 540 x 960 is the plate's centre at one plate pixel each)
        vec2 fpx = vUv * uPlatePx - (uPlatePx - vec2(${sway.frame[0]}.0, ${sway.frame[1]}.0)) * 0.5;
        vec2 uv = vUv - swayAt(fpx, t * 24.0 / ${sway.step}.0) / uPlatePx;
        vec3 a = texture2D(uA, uv).rgb, b = texture2D(uB, uv).rgb;
        // GUESS: a slow mask (cells about 1.5 cm on the sand) drifting with the ripple's travel
        vec2 q = vUv * vec2(9.0, 16.0);
        float m = 0.6 * n2(q * 0.9 + vec2(0.35 * t, 0.12 * t)) + 0.4 * n2(q * 2.1 - vec2(0.21 * t, 0.5 * t));
        m = 0.5 + 0.5 * sin(6.2832 * m + 0.9 * t);
        gl_FragColor = vec4(mix(a, b, m), 1.0);
      }`,
    polygonOffset: !front, polygonOffsetFactor: front ? 0 : 2, polygonOffsetUnits: front ? 0 : 4,
  });
  const meshF = new THREE.Mesh(layerGeometry(depth, cam, fwd), mk(true));
  const meshB = new THREE.Mesh(layerGeometry(depth, cam, back), mk(false));
  const grp = new THREE.Group();
  for (const m of [meshB, meshF]) { m.frustumCulled = false; grp.add(m); }
  meshB.renderOrder = -1; meshF.renderOrder = 0;
  return grp;
}
