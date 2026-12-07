// (Copied from the front-only page; changes: hidden by the tank's depth, added to colour only.)
// Specks drifting in the beam, and the food. Both are points lit by the lamp model and graded like the plate.
// Specks (as the film scene's build_particles, fewer): seeded in a 6 cm column round the lamp axis, each wobbling on
// slow sines and settling 1.6 mm/s down and a little toward +x, shrinking to nothing at the ends of its run so the
// wrap is never seen. They are additive and bright only where the beam lights them. Seen through the film camera's
// f/8 lens focused at 0.425 m, most are out of focus: soft blobs of 1-5 px in the 960 px picture, their light spread
// over the blur, and each twinkles slowly as it turns in the light (the clip's flecks change in place over about
// half a second).
export const SPK = { gain: 0.28, coc: 2.0, twinkle: 0.6, flicker: 2.0, min: 2.4 };
import * as THREE from 'three';
import { LIGHT_GLSL } from './light.js';

export function makeSpecks(cam, U, count) {
  const LP = cam.lamp.pos, d = cam.lamp.dir, dn = Math.hypot(...d), LD = d.map((x) => x / dn);
  let s = 12345;
  const r = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  const pos = new Float32Array(count * 3), att = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    const z = 0.04 + r() * (0.41 - 0.04);
    const t = (LP[2] - z) / -LD[2];
    const cx = LP[0] + LD[0] * t, cy = LP[1] + LD[1] * t;
    const rr = (i < count * 0.85 ? 0.045 : 0.10) * Math.sqrt(r()), aa = r() * 6.2832;
    pos[3 * i] = cx + rr * Math.cos(aa); pos[3 * i + 1] = cy + rr * Math.sin(aa); pos[3 * i + 2] = z;
    // size (0.04-0.14 mm radius x 1.5 in W, lognormal-ish), three phases
    const sz = Math.min(0.00021, Math.max(0.00006, 0.00009 * Math.exp(0.4 * (r() + r() + r() - 1.5) * 1.7)));
    att[4 * i] = sz; att[4 * i + 1] = r() * 6.2832; att[4 * i + 2] = r() * 6.2832; att[4 * i + 3] = 0.6 + r() * 0.8;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aAtt', new THREE.BufferAttribute(att, 4));
  const mat = new THREE.ShaderMaterial({
    uniforms: Object.assign({ uPx: { value: 1000 }, uDpr: { value: 1 }, uF24: { value: 0 } }, U),
    vertexShader: /* glsl */`
      ${LIGHT_GLSL}
      uniform float uPx, uDpr, uF24;
      attribute vec4 aAtt;
      varying vec3 vCol;
      void main() {
        float tt = uTime * uMotion; const float w = 6.2832 / 10.0;
        float A = aAtt.w;
        vec3 o = vec3(sin(tt * w + aAtt.y) * 0.0018 + sin(2.0 * tt * w + aAtt.z) * 0.0006,
                      sin(tt * w + aAtt.z) * 0.0013 + sin(3.0 * tt * w + aAtt.y) * 0.0004,
                      sin(tt * w + aAtt.y * 1.3) * 0.0019 + sin(2.0 * tt * w + aAtt.z * 0.7) * 0.0005) * A;
        float fr = fract(tt / 10.0 + aAtt.y / 6.2832);
        float dd = (fr - 0.5) * 0.016;
        o += vec3(0.30 * dd, 0.0, -0.95 * dd);
        float env = sqrt(max(sin(fr * 3.14159), 0.0));
        vec3 P = position + o;
        vec4 mv = viewMatrix * vec4(P, 1.0);
        gl_Position = projectionMatrix * mv;
        float dist = -mv.z;
        // the speck's diameter in pixels; drawn at least 1.6 px with its light spread over that area
        float dpx = 2.0 * aAtt.x * env * uPx / dist;
        // defocus: blur angle = aperture (35 mm at f/8) x |1/focus - 1/distance|
        float coc = ${SPK.coc.toFixed(3)} * 0.004375 * abs(1.0 / 0.425 - 1.0 / dist) * uPx;
        float sz = max(sqrt(dpx * dpx + coc * coc), ${SPK.min.toFixed(2)});   // the blob's full width at half height
        gl_PointSize = sz * 1.8;               // the sprite holds the gaussian's tail
        float cover = (dpx * dpx) / (sz * sz);
        float tw = 0.5 + 0.5 * sin(tt * 6.2832 / (0.45 + 0.4 * aAtt.w) + aAtt.z * 3.0);
        cover *= mix(1.0, tw * tw * 2.0, ${SPK.twinkle.toFixed(3)});
        // and a fresh flicker every 24 fps frame: a speck a few pixels across, rendered with 24 samples, is noisy
        float fl = fract(sin(dot(vec2(aAtt.y * 113.1 + aAtt.z, uF24), vec2(12.9898, 78.233))) * 43758.5453);
        cover *= 1.0 + ${SPK.flicker.toFixed(3)} * (fl - 0.5);
        vec3 Ld; vec3 E = lampIrr(P, Ld);
        vec3 V = normalize(uEye - P);
        // a small translucent grain scatters forward: brighter seen against the light
        float fw = 0.6 + 1.6 * pow(max(dot(-Ld, -V), 0.0), 2.0);
        vec3 lin = vec3(0.85, 0.88, 0.85) / PI * E * fw * cover * ${SPK.gain.toFixed(3)};
        vCol = gradeLin(lin, liftAt(P)) - gradeLin(vec3(0.0), liftAt(P));
        if (P.z > 0.418 || P.z < 0.0) vCol = vec3(0.0);
        // a speck too dim to move the picture by a quarter of a level is not drawn at all
        if (max(vCol.r, max(vCol.g, vCol.b)) < 0.25 / 255.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; }
      }`,
    fragmentShader: /* glsl */`
      uniform sampler2D uSceneDepth; uniform vec2 uRes;
      varying vec3 vCol;
      void main() {
        vec2 c = gl_PointCoord - 0.5; float r = dot(c, c) * 4.0;
        float a = exp(-r * 2.24);
        if (a * max(vCol.r, max(vCol.g, vCol.b)) < 0.25 / 255.0) discard;     // too dim to show: no depth read, no blend
        if (gl_FragCoord.z > texture2D(uSceneDepth, gl_FragCoord.xy / uRes).r + 1e-6) discard;
        gl_FragColor = vec4(vCol * a, 1.0);
      }`,
    transparent: true, depthWrite: false,
    // added onto the picture's colour, not its coverage (the layer is composited as premultiplied colour + alpha)
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
  });
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false; pts.renderOrder = 4;
  return pts;
}

export function makeFood(U, max) {
  const pos = new Float32Array(max * 3), att = new Float32Array(max * 2);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aAtt', new THREE.BufferAttribute(att, 2).setUsage(THREE.DynamicDrawUsage));
  geo.setDrawRange(0, 0);
  const mat = new THREE.ShaderMaterial({
    uniforms: Object.assign({ uPx: { value: 1000 }, uDpr: { value: 1 } }, U),
    vertexShader: /* glsl */`
      ${LIGHT_GLSL}
      uniform float uPx, uDpr;
      attribute vec2 aAtt;
      varying vec3 vCol; varying float vA;
      void main() {
        vec4 mv = viewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        float dpx = 0.0011 * aAtt.x * uPx / -mv.z;            // flakes about 1 mm across
        gl_PointSize = max(dpx, 1.5 * uDpr);
        vec3 Ld; vec3 E = lampIrr(position, Ld);
        vec3 lin = vec3(0.50, 0.30, 0.13) * (E * 0.7 + vec3(0.03)) / PI + hazeTo(position);
        vCol = gradeLin(lin, liftAt(position));
        vA = aAtt.y;
      }`,
    fragmentShader: /* glsl */`
      varying vec3 vCol; varying float vA;
      void main() {
        vec2 c = gl_PointCoord - 0.5; float r = dot(c, c) * 4.0;
        if (r > 1.0) discard;
        gl_FragColor = vec4(vCol, vA * (1.0 - r * r));
      }`,
    transparent: true, depthWrite: false,
  });
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false; pts.renderOrder = 2;
  pts.userData.update = (flakes) => {
    const n = Math.min(max, flakes.length);
    for (let i = 0; i < n; i++) {
      const k = flakes[i];
      pos.set(k.p, 3 * i);
      att[2 * i] = k.size;
      att[2 * i + 1] = k.rest ? Math.max(0, 1 - Math.max(0, k.rest - 18) / 7) : Math.min(1, k.age * 3);
    }
    geo.attributes.position.needsUpdate = true; geo.attributes.aAtt.needsUpdate = true;
    geo.setDrawRange(0, n);
  };
  return pts;
}
