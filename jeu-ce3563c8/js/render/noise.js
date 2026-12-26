import * as THREE from '../../vendor/three.min.js';
export function makeNoise(seed) {
  const h = (x, y) => {
    let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 974711);
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  };
  const v = (x, y) => {
    const xi = Math.floor(x),
      yi = Math.floor(y),
      fx = x - xi,
      fy = y - yi,
      u = fx * fx * (3 - 2 * fx),
      w = fy * fy * (3 - 2 * fy);
    const a = h(xi, yi),
      b = h(xi + 1, yi),
      c = h(xi, yi + 1),
      d = h(xi + 1, yi + 1);
    return a + (b - a) * u + (c - a) * w + (a - b - c + d) * u * w;
  };
  const fbm = (x, y, o = 4) => {
    let s = 0,
      a = 0.5,
      t = 0;
    for (let i = 0; i < o; i++) {
      s += v(x, y) * a;
      t += a;
      x = x * 2.03 + 17.1;
      y = y * 2.03 + 9.2;
      a *= 0.5;
    }
    return s / t;
  };
  return { v, fbm };
}
const N = 256,
  repeat = d => {
    const t = new THREE.DataTexture(d, N, N);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.needsUpdate = true;
    return t;
  };
let tex; // bruit répétable 256², 4 canaux indépendants (fbm périodique)
export function noiseTexture() {
  if (tex) return tex;
  const d = new Uint8Array(N * N * 4);
  for (let c = 0; c < 4; c++) {
    const f = new Float32Array(N * N);
    let amp = 1;
    for (let o = 0; o < 5; o++) {
      const P = 4 << o,
        g = new Float32Array(P * P);
      for (let i = 0; i < P * P; i++) g[i] = Math.abs(Math.sin((i + 1) * 127.1 + c * 311.7 + o * 74.7) * 43758.5453) % 1;
      for (let y = 0; y < N; y++)
        for (let x = 0; x < N; x++) {
          const u = (x / N) * P,
            v = (y / N) * P,
            xi = u | 0,
            yi = v | 0,
            a = u - xi,
            b = v - yi,
            sa = a * a * (3 - 2 * a),
            sb = b * b * (3 - 2 * b),
            G = (i, j) => g[(j % P) * P + (i % P)];
          f[y * N + x] += amp * ((G(xi, yi) * (1 - sa) + G(xi + 1, yi) * sa) * (1 - sb) + (G(xi, yi + 1) * (1 - sa) + G(xi + 1, yi + 1) * sa) * sb);
        }
      amp *= 0.5;
    }
    let lo = 1e9,
      hi = -1e9;
    for (const q of f) {
      if (q < lo) lo = q;
      if (q > hi) hi = q;
    }
    for (let i = 0; i < f.length; i++) d[i * 4 + c] = ((f[i] - lo) / (hi - lo)) * 255;
  }
  return (tex = repeat(d));
}
/** fréquences des trois trains de vagues, et pas de leur pente (cases) */
export const WAVES = [0.17, 0.46, 1.25];
const STEP = 0.06;
let waves;
/**
 * Vagues précalculées, une texture par train : RG = pente (écart de hauteur sur un pas, à multiplier par k après retrait de 128/255),
 * B = hauteur. Une seule lecture donne ce qui en demandait trois.
 */
export function waveTextures() {
  if (waves) return waves;
  const S = noiseTexture().image.data;
  return (waves = WAVES.map((f, c) => {
    const at = (x, y) => {
        const i = Math.floor(x),
          j = Math.floor(y),
          a = x - i,
          b = y - j,
          G = (u, v) => S[((v & 255) * N + (u & 255)) * 4 + c] / 255;
        return (G(i, j) * (1 - a) + G(i + 1, j) * a) * (1 - b) + (G(i, j + 1) * (1 - a) + G(i + 1, j + 1) * a) * b;
      },
      e = STEP * f * N,
      p = new Float32Array(N * N * 2);
    let k = 0;
    for (let y = 0, q = 0; y < N; y++)
      for (let x = 0; x < N; x++, q += 2) {
        const h = at(x, y);
        p[q] = at(x + e, y) - h;
        p[q + 1] = at(x, y + e) - h;
        k = Math.max(k, Math.abs(p[q]), Math.abs(p[q + 1]));
      }
    const d = new Uint8Array(N * N * 4);
    for (let i = 0; i < N * N; i++) {
      d[i * 4] = Math.round(128 + (p[i * 2] / k) * 127);
      d[i * 4 + 1] = Math.round(128 + (p[i * 2 + 1] / k) * 127);
      d[i * 4 + 2] = S[i * 4 + c];
    }
    return { t: repeat(d), k: (k * 255) / 127 };
  }));
}
