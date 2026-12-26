// Sol : relief, mélange de matières scannées piloté par champs de distance (route, eau, falaises), cultures, eau / lagon / glace / lave.
import * as THREE from '../../vendor/three.min.js';
import { loadTex } from './pbr.js';
import { makeNoise, noiseTexture, waveTextures, WAVES } from './noise.js';
import { waterDist, reliefAt } from '../sim/map.js';
import { skinOf } from '../data/themes.js';
import { sky } from './engine.js';
import { stamps, fieldLevel } from './scenery.js';

const sm = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
export const AREA = { x0: -24, x1: 34, z0: -24, z1: 42 }; // emprise du sol visible (cases)
const MASK = { x0: -13, x1: 23, z0: -13, z1: 31, k: 8 }; // emprise du masque

/** relief de jeu aux bords rendus irréguliers (éperons, ravines) ; intact près des routes et des bouches de tunnel */
function rugged(map) {
  if (!map.relief.length) return (x, z, top) => reliefAt(map, x, z, top);
  const N = makeNoise(map.level.seed + 31),
    ends = map.tunnels.flatMap(t => t.ends);
  return (x, z, top) => {
    const h = reliefAt(map, x, z, top);
    let k = 0.34 * sm(0.95, 1.9, map.roadDist(x, z));
    for (const e of ends) k *= sm(2, 3.4, Math.hypot(e.x - x, e.z - z));
    // une case constructible reste plane
    const c0 = Math.floor(x),
      r0 = Math.floor(z);
    for (let i = 0; i < 4 && k > 0.01; i++) {
      const c = c0 + (i & 1),
        r = r0 + (i >> 1);
      if (map.tile(c, r) === 0) k *= sm(0.3, 0.72, Math.hypot(c - x, r - z));
    }
    if (k < 0.01) return h;
    const u = N.fbm(x * 0.75 + 3, z * 0.75, 2) - 0.5,
      v = N.fbm(x * 0.75, z * 0.75 + 9, 2) - 0.5;
    return reliefAt(map, x + u * k * 2.4, z + v * k * 2.4, top);
  };
}
export function makeHeight(map, theme, relief = rugged(map)) {
  const N = makeNoise(map.level.seed),
    S = skinOf(map.level),
    { W, H } = map,
    hill = S.hill;
  const cache = new Map();
  const f = (x, z, top) => {
    const ox = Math.max(0, -1.6 - x, x - (W + 0.6)),
      oz = Math.max(0, -1.6 - z, z - (H + 0.6)),
      out = Math.hypot(ox, oz);
    let h = (N.fbm(x * 0.35, z * 0.35, 3) - 0.5) * 0.1;
    const pd = map.roadDist(x, z);
    if (out > 0) {
      const n = N.fbm(x * 0.11 + 5, z * 0.11 + 3, 4),
        a = sm(0, 9, out) * hill * (0.25 + n * 1.5) + sm(1, 5, out) * (N.fbm(x * 0.4, z * 0.4, 3) - 0.4) * hill * 0.35;
      h += a * sm(0.7, 4.2, pd);
    }
    if (map.water.length) {
      const d = waterDist(map, x, z);
      h *= sm(-0.1, 2.5, d) * 0.9 + 0.1;
      h -= sm(0.32, -0.35, d) * 0.42;
    }
    h -= sm(0.75, 0.45, pd) * 0.035;
    const hd = Math.hypot(x - map.hq.x, z - map.hq.z);
    h *= sm(0.6, 2.2, hd);
    if (map.relief.length || map.tunnels.length) h += relief(x, z, top);
    return h;
  };
  // sous le couronnement des façades de tunnel, la terre reste plus basse que le béton
  const ends = map.tunnels.flatMap(t => t.ends),
    g = (x, z) => {
      let h = f(x, z, true);
      for (const e of ends) {
        const dx = x - e.x,
          dz = z - e.z,
          a = dx * e.dx + dz * e.dz;
        if (a < 0.4 && a > -0.75 && Math.abs(dx * e.dz - dz * e.dx) < 1.75) h = Math.min(h, 1.02 + sm(-0.35, -0.75, a) * 0.3);
      }
      return h;
    };
  const H1 = (x, z) => {
    const kx = Math.round(x * 16),
      kz = Math.round(z * 16),
      k = kx * 8192 + kz;
    let v = cache.get(k);
    if (v === undefined) {
      v = g(kx / 16, kz / 16);
      if (cache.size > 60000) cache.clear();
      cache.set(k, v);
    }
    return v;
  };
  // sol sans les buttes qui recouvrent les tunnels
  const c2 = new Map(),
    bare = !map.tunnels.length
      ? H1
      : (x, z) => {
          const kx = Math.round(x * 16),
            kz = Math.round(z * 16),
            k = kx * 8192 + kz;
          let v = c2.get(k);
          if (v === undefined) {
            v = f(kx / 16, kz / 16, false);
            if (c2.size > 40000) c2.clear();
            c2.set(k, v);
          }
          return v;
        };
  /** sol réel des unités : sous les buttes des tunnels, sur le tablier des ponts et le plancher des barges */
  H1.low = (x, z) => {
    const g = bare(x, z),
      d = map.deck(x, z);
    return d !== null && d > g ? d : g;
  };
  return H1;
}

/** distance à l'eau sur l'emprise du masque : exacte près du rivage, lue sur une grille d'une demi-case au-delà (cinq fois moins de calcul en bord de mer) */
function shoreDist(map) {
  const { x0, x1, z0, z1 } = MASK,
    n = (x1 - x0) * 2 + 1,
    m = (z1 - z0) * 2 + 1,
    C = new Float32Array(n * m);
  for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) C[j * n + i] = waterDist(map, x0 + i / 2, z0 + j / 2);
  return (x, z) => {
    const u = (x - x0) * 2,
      v = (z - z0) * 2,
      i = Math.floor(u),
      j = Math.floor(v),
      a = u - i,
      b = v - j,
      q = j * n + i,
      d = (C[q] * (1 - a) + C[q + 1] * a) * (1 - b) + (C[q + n] * (1 - a) + C[q + n + 1] * a) * b;
    return Math.abs(d) > 1.75 ? d : waterDist(map, x, z);
  };
}

/**
 * Repère de route, par point du masque : R côté et distance à l'axe (cases), GB avancée le long de la route (angle, un tour tous les WAY cases),
 * A croisement (1 = au milieu). Sert aux ornières, aux traces de chenilles et au marquage au sol. Demi-flottants : l'interpolation reste nette.
 */
const WAY = 1.5;
function wayMap(map) {
  const { x0, x1, z0, z1, k } = MASK,
    w = (x1 - x0) * k,
    h = (z1 - z0) * k,
    B = new Float32Array(w * h).fill(1e9),
    F = new Float32Array(w * h * 4),
    R = 1.5;
  map.paths.forEach((p, pi) => {
    // croisements : une autre route, ou un autre passage de la même, à moins d'une case et pas confondu avec elle
    const J = new Float32Array(p.n);
    for (let i = 0; i < p.n; i += 2) {
      let hit = 0;
      map.paths.forEach((q, qi) => {
        for (let j = 0; j < q.n && !hit; j += 3) {
          if (qi === pi && Math.abs(j - i) * p.step < 2.4) continue;
          const d = Math.hypot(q.x[j] - p.x[i], q.z[j] - p.z[i]);
          if (d < 0.95 && !(d < 0.14 && qi !== pi && q.dx[j] * p.dx[i] + q.dz[j] * p.dz[i] > 0.985)) hit = 1;
        }
      });
      J[i] = J[Math.min(p.n - 1, i + 1)] = hit;
    }
    const put = (ax, az, bx, bz, s0, s1, j) => {
      const vx = bx - ax,
        vz = bz - az,
        L = vx * vx + vz * vz || 1e-9,
        l = Math.sqrt(L),
        i0 = Math.max(0, Math.floor((Math.min(ax, bx) - R - x0) * k)),
        i1 = Math.min(w - 1, Math.ceil((Math.max(ax, bx) + R - x0) * k)),
        j0 = Math.max(0, Math.floor((Math.min(az, bz) - R - z0) * k)),
        j1 = Math.min(h - 1, Math.ceil((Math.max(az, bz) + R - z0) * k));
      for (let jj = j0; jj <= j1; jj++)
        for (let ii = i0; ii <= i1; ii++) {
          const x = x0 + (ii + 0.5) / k - ax,
            z = z0 + (jj + 0.5) / k - az,
            t = Math.max(0, Math.min(1, (x * vx + z * vz) / L)),
            d = Math.hypot(x - vx * t, z - vz * t),
            q = jj * w + ii;
          if (d >= B[q] - 1e-4) continue;
          B[q] = d;
          const a = ((s0 + (s1 - s0) * t) / WAY) * 6.2831853;
          F[q * 4] = x * vz - z * vx > 0 ? d : -d;
          F[q * 4 + 1] = Math.cos(a);
          F[q * 4 + 2] = Math.sin(a);
          F[q * 4 + 3] = j;
        }
      return l;
    };
    for (let s = p.back; s > 0; s -= 0.5)
      put(p.x[0] - p.dx[0] * s, p.z[0] - p.dz[0] * s, p.x[0] - p.dx[0] * (s - 0.5), p.z[0] - p.dz[0] * (s - 0.5), -s, 0.5 - s, 0);
    for (let i = 0; i < p.n - 1; i += 2) {
      const e = Math.min(p.n - 1, i + 2),
        s = i * p.step;
      if (p.hid.some(q => s > q[0] && s < q[1])) continue;
      put(p.x[i], p.z[i], p.x[e], p.z[e], s, e * p.step, J[i]);
    }
  });
  const H = new Uint16Array(F.length),
    c = THREE.DataUtils.toHalfFloat;
  for (let i = 0; i < w * h; i++) {
    // loin de toute route : avancée (1, 0) et non (0, 0), dont l'angle, atan( 0, 0 ) dans le nuanceur, est indéfini (le sol entier en dépend)
    if (B[i] > 1e8) ((F[i * 4] = 9), (F[i * 4 + 1] = 1));
    for (let j = 0; j < 4; j++) H[i * 4 + j] = c(F[i * 4 + j]);
  }
  const t = new THREE.DataTexture(H, w, h, THREE.RGBAFormat, THREE.HalfFloatType);
  t.magFilter = t.minFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

/**
 * Traces de guerre : un petit relief de surface (ornières, nids-de-poule, trous d'obus, passages de chenilles, bords des tranchées)
 * calculé une fois pour toutes. RG pente, B terre retournée (1 = flaque), A suie. Rien ne dépasse du sol : la construction n'est pas gênée.
 */
const WAR = { x0: -4, x1: 15, z0: -6, z1: 23, k: 16 };
function warMap(map, S) {
  const { x0, x1, z0, z1, k } = WAR,
    w = (x1 - x0) * k,
    h = (z1 - z0) * k,
    H = new Float32Array(w * h),
    E = new Float32Array(w * h), // terre
    K = new Float32Array(w * h), // suie
    N = makeNoise(map.level.seed + 911),
    W = (map.deco && map.deco.war) || { craters: [], tracks: [], soot: [] },
    G = S.ground,
    hard = G.lines ? 0.35 : 1, // sol dur : pas d'ornières
    near = (x, z, r, f) => {
      const i0 = Math.max(0, Math.floor((x - r - x0) * k)),
        i1 = Math.min(w - 1, Math.ceil((x + r - x0) * k)),
        j0 = Math.max(0, Math.floor((z - r - z0) * k)),
        j1 = Math.min(h - 1, Math.ceil((z + r - z0) * k));
      for (let j = j0; j <= j1; j++)
        for (let i = i0; i <= i1; i++) {
          const dx = x0 + (i + 0.5) / k - x,
            dz = z0 + (j + 0.5) / k - z,
            d = Math.hypot(dx, dz);
          if (d < r) f(j * w + i, d, dx, dz);
        }
    };
  // ornières et bas-côté bombé ; un pavage de quatre points sur quatre écarte d'abord ce qui est loin de la route
  const cw = Math.ceil(w / 4),
    far = new Uint8Array(cw * Math.ceil(h / 4));
  for (let q = 0; q < far.length; q++)
    far[q] = map.roadDist(x0 + ((q % cw) * 4 + 2) / k, z0 + (Math.floor(q / cw) * 4 + 2) / k) > 0.85 + 2.9 / k ? 1 : 0;
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      if (far[(j >> 2) * cw + (i >> 2)]) continue;
      const x = x0 + (i + 0.5) / k,
        z = z0 + (j + 0.5) / k,
        pd = map.roadDist(x, z);
      if (pd > 0.85) continue;
      const u = N.v(x * 2.1, z * 2.1),
        a = pd - 0.235 - (u - 0.5) * 0.06,
        r = Math.exp(-a * a * 190) * (0.55 + 0.9 * N.v(x * 0.9 + 7, z * 0.9)),
        c = pd - 0.62 - (u - 0.5) * 0.12;
      H[j * w + i] += hard * (-0.034 * r + 0.016 * Math.exp(-pd * pd * 60) + 0.03 * Math.exp(-c * c * 90) + (N.v(x * 7, z * 7) - 0.5) * 0.012);
      if (hard === 1 && r > 0.3) E[j * w + i] = Math.min(0.5, (r - 0.3) * 0.5);
    }
  /** trou d'obus : cuvette, bourrelet, éjections en rayons ; old : comblé et adouci par le temps */
  for (const c of W.craters) {
    const D = c.r * (0.42 - 0.2 * c.old),
      ph = c.x * 7.3 + c.z * 3.1;
    near(c.x, c.z, c.r * 2.4, (q, d, dx, dz) => {
      const a = Math.atan2(dz, dx),
        m = 1 + 0.1 * Math.sin(a * 3 + ph) + 0.07 * Math.sin(a * 7 - ph * 2) + (N.v(dx * 9 + ph, dz * 9) - 0.5) * 0.22,
        t = d / (c.r * m),
        b = t < 1 ? -D * Math.pow(1 - t * t, 1.15) : 0,
        e = (t - 1.1) / 0.2;
      H[q] += b + D * 0.34 * Math.exp(-e * e);
      const ray = 0.5 + 0.5 * Math.sin(a * 9 + ph * 3 + Math.sin(a * 4 + ph) * 2),
        soil = Math.max(0, 1 - Math.max(0, t - 1) / (0.45 + 0.75 * ray));
      E[q] = Math.max(E[q], Math.min(0.9, soil * (0.92 - 0.45 * c.old)));
      K[q] = Math.max(K[q], (1 - c.old) * 0.75 * Math.max(0, 1 - t / 1.7) ** 1.3 + (t < 0.75 ? 0.16 : 0));
      if (c.pond && t < 0.8) E[q] = Math.max(E[q], 0.9 + 0.1 * sm(0.8, 0.5, t)); // au-delà de 0,9 : de l'eau, avec un bord fondu
    });
  }
  // tranchées : terre rejetée de part et d'autre
  for (const { pts } of W.trenches || [])
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, az] = pts[i],
        [bx, bz] = pts[i + 1],
        l = Math.hypot(bx - ax, bz - az) || 1;
      for (let s = 0; s < l; s += 0.09)
        near(ax + ((bx - ax) * s) / l, az + ((bz - az) * s) / l, 0.62, (q, d, dx, dz) => {
          const v = Math.max(0, 1 - Math.max(0, d - 0.26) / 0.34) * (0.55 + 0.7 * N.v(dx * 8 + ax * 5, dz * 8 + az));
          E[q] = Math.max(E[q], Math.min(0.88, v));
        });
    }
  // passages de chenilles hors de la route : deux bandes imprimées
  for (const T of W.tracks)
    for (let i = 0; i < T.length - 1; i++) {
      const [ax, az] = T[i],
        [bx, bz] = T[i + 1],
        l = Math.hypot(bx - ax, bz - az) || 1,
        nx = -(bz - az) / l,
        nz = (bx - ax) / l;
      for (let s = 0; s < l; s += 0.05)
        for (const sd of [-0.3, 0.3]) {
          const x = ax + ((bx - ax) * s) / l + nx * sd,
            z = az + ((bz - az) * s) / l + nz * sd,
            f = Math.min(1, i / 4, (T.length - 1 - i) / 6);
          near(x, z, 0.1, (q, d) => {
            const v = f * (1 - (d / 0.1) ** 2);
            H[q] = Math.min(H[q], -0.022 * v);
            E[q] = Math.max(E[q], 0.62 * v);
          });
        }
    }
  for (const s of W.soot)
    near(s.x, s.z, s.r * 1.3, (q, d, dx, dz) => {
      const t = d / s.r + (N.v(dx * 5 + s.x * 9, dz * 5) - 0.5) * 0.7;
      K[q] = Math.max(K[q], s.a * Math.max(0, 1 - t) ** 0.8);
    });
  const D = new Uint8Array(w * h * 4),
    b = v => (v < 0 ? 0 : v > 255 ? 255 : v);
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const q = j * w + i,
        e = Math.min(1, i / 8, j / 8, (w - 1 - i) / 8, (h - 1 - j) / 8), // fondu au bord de l'emprise
        gx = i && i < w - 1 ? ((H[q + 1] - H[q - 1]) * k) / 2 : 0,
        gz = j && j < h - 1 ? ((H[q + w] - H[q - w]) * k) / 2 : 0;
      D[q * 4] = b(128 + gx * 64 * e);
      D[q * 4 + 1] = b(128 + gz * 64 * e);
      D[q * 4 + 2] = b(E[q] * 255 * e);
      D[q * 4 + 3] = b(K[q] * 255 * e);
    }
  const t = new THREE.DataTexture(D, w, h);
  t.magFilter = t.minFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

const V3 = c => ({ value: new THREE.Vector3(...c) });
let last = 0; // numéro de la dernière construction demandée

export async function buildTerrain(map, theme, time) {
  const turn = ++last,
    S = skinOf(map.level),
    G = S.ground,
    relief = rugged(map),
    height = makeHeight(map, theme, relief),
    grp = new THREE.Group(),
    wet = map.water.length > 0,
    steep = map.relief.length > 0 || map.tunnels.length > 0;
  // --- masque : R route, G eau (bord), B occlusion des décors, A sol nu (QG, cours des maisons)
  //     relief : RG pente signée, B convexité (arête / pied de paroi), A distance dans l'eau
  const { x0, x1, z0, z1, k } = MASK,
    w = (x1 - x0) * k,
    h = (z1 - z0) * k,
    d = new Uint8Array(w * h * 4),
    d2 = new Uint8Array(w * h * 4),
    byte = v => (v < 0 ? 0 : v > 255 ? 255 : v);
  const rel = steep ? new Float32Array(w * h) : null,
    shore = wet ? shoreDist(map) : () => 9;
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const x = x0 + (i + 0.5) / k,
        z = z0 + (j + 0.5) / k,
        q = (j * w + i) * 4,
        pd = map.roadDist(x, z),
        wd = shore(x, z);
      d[q] = Math.min(255, pd * 127.5);
      d[q + 1] = byte((wd * 0.5 + 0.5) * 255);
      d[q + 2] = 255;
      d[q + 3] = byte((1.75 - Math.hypot(x - map.hq.x, z - map.hq.z)) * 200);
      d2[q] = d2[q + 1] = d2[q + 2] = 128;
      d2[q + 3] = byte(-wd * 42.5);
      if (rel) rel[j * w + i] = relief(x, z, true);
    }
  if (rel) {
    // le pas d'une bouche de tunnel (coupe franche) ne compte pas comme une pente : la façade la couvre
    const at = (i, j) => rel[Math.max(0, Math.min(h - 1, j)) * w + Math.max(0, Math.min(w - 1, i))];
    for (let j = 0; j < h; j++)
      for (let i = 0; i < w; i++) {
        const c = at(i, j),
          gx = ((at(i + 1, j) - at(i - 1, j)) * k) / 2,
          gz = ((at(i, j + 1) - at(i, j - 1)) * k) / 2,
          av =
            (at(i + 3, j) + at(i - 3, j) + at(i, j + 3) + at(i, j - 3) + at(i + 2, j + 2) + at(i - 2, j - 2) + at(i + 2, j - 2) + at(i - 2, j + 2)) /
            8,
          q = (j * w + i) * 4;
        d2[q] = byte(128 + gx * 32);
        d2[q + 1] = byte(128 + gz * 32);
        d2[q + 2] = byte(128 + (c - av) * 500);
      }
  }
  const tex = a => {
    const t = new THREE.DataTexture(a, w, h);
    t.magFilter = t.minFilter = THREE.LinearFilter;
    return t;
  };
  const mask = tex(d),
    mrel = tex(d2);
  mrel.needsUpdate = true;
  /** tache douce : canal 2 = ombre de contact (multiplie), canal 3 = sol nu (ajoute) */
  const stamp = (x, z, r, a, ch) => {
    const R = r * 1.5,
      i0 = Math.max(0, Math.floor((x - R - x0) * k)),
      i1 = Math.min(w - 1, Math.ceil((x + R - x0) * k)),
      j0 = Math.max(0, Math.floor((z - R - z0) * k)),
      j1 = Math.min(h - 1, Math.ceil((z + R - z0) * k));
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const e = Math.hypot(x0 + (i + 0.5) / k - x, z0 + (j + 0.5) / k - z) / R;
        if (e < 1) {
          const q = (j * w + i) * 4 + ch,
            f = (1 - e * e) ** 2;
          if (ch === 2) d[q] = d[q] * (1 - a * f);
          else d[q] = Math.max(d[q], byte(a * 255 * Math.min(1, f * 1.8)));
        }
      }
  };
  const addBlob = (x, z, r, a) => stamp(x, z, r, a, 2);
  // les décors du plan donnent leur emprise réelle
  const st = map.deco ? stamps(map.deco) : { ao: [], yard: [] };
  st.ao.forEach(b => addBlob(...b));
  st.yard.forEach(b => stamp(...b, 3));
  mask.needsUpdate = true;
  const way = wayMap(map),
    war = warMap(map, S);

  const flats = [G.a, G.b, G.road], // seules matières dont le relief est lu ; parois et cultures n'en ont pas besoin
    names = [...new Set([...flats, G.slope, ...(map.fields.length ? ['field'] : [])])],
    T = {};
  await Promise.all(
    names.map(async n => {
      const [c, m] = await Promise.all([
        loadTex(`assets/ground/${n}_col.webp`, true, true, 8),
        flats.includes(n) ? loadTex(`assets/ground/${n}_nrm.webp`, false, true, 4) : null
      ]);
      T[n] = { c, m };
    })
  );
  // --- maillage non uniforme : fin sur la zone de jeu (plus encore s'il y a des parois), large au loin
  const axis = (a, b, lo, hi, f, g) => {
    const o = [];
    for (let v = a; v < lo; v += g) o.push(v);
    for (let v = lo; v < hi; v += f) o.push(v);
    for (let v = hi; v <= b; v += g) o.push(v);
    return o;
  };
  const fine = steep ? 0.2 : 0.3,
    X = axis(AREA.x0, AREA.x1, -4, 14.01, fine, 1),
    Z = axis(AREA.z0, AREA.z1, -5, 22.01, fine, 1),
    nx = X.length,
    nz = Z.length,
    pos = new Float32Array(nx * nz * 3),
    idx = [];
  // ouvertures de tunnel : le maillage ne doit pas relier le haut de la butte à la route devant la bouche
  const holes = map.tunnels.flatMap(t => t.ends);
  const mouth = (a, b, c) => {
    if (!holes.length) return false;
    const ya = pos[a * 3 + 1],
      yb = pos[b * 3 + 1],
      yc = pos[c * 3 + 1];
    if (Math.max(ya, yb, yc) - Math.min(ya, yb, yc) < 0.4) return false;
    const x = (pos[a * 3] + pos[b * 3] + pos[c * 3]) / 3,
      z = (pos[a * 3 + 2] + pos[b * 3 + 2] + pos[c * 3 + 2]) / 3;
    return holes.some(e => {
      const dx = x - e.x,
        dz = z - e.z;
      return Math.abs(dx * e.dz - dz * e.dx) < 0.78 && Math.abs(dx * e.dx + dz * e.dz) < 0.45;
    });
  };
  for (let j = 0, q = 0; j < nz; j++)
    for (let i = 0; i < nx; i++) {
      pos[q++] = X[i];
      pos[q++] = height(X[i], Z[j]);
      pos[q++] = Z[j];
    }
  // les mailles du relief d'abord : elles seules portent une ombre
  const flat = [],
    up = new Uint8Array(nx * nz);
  if (steep) for (let i = 0; i < up.length; i++) up[i] = reliefAt(map, pos[i * 3], pos[i * 3 + 2]) > 0.02 ? 1 : 0;
  for (let j = 0; j < nz - 1; j++)
    for (let i = 0; i < nx - 1; i++) {
      const a = j * nx + i,
        I = up[a] || up[a + 1] || up[a + nx] || up[a + nx + 1] ? idx : flat;
      if (!mouth(a, a + nx, a + 1)) I.push(a, a + nx, a + 1);
      if (!mouth(a + 1, a + nx, a + nx + 1)) I.push(a + 1, a + nx, a + nx + 1);
    }
  const cast = idx.length;
  for (const i of flat) idx.push(i);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const lava = S.water.kind === 'lava' && wet,
    V = G.verge || [1, 1, 1, 0],
    M = G.macro || [
      [0.84, 0.86, 0.84],
      [1.16, 1.12, 1.0]
    ],
    U = {
      tA: { value: T[G.a].c },
      tB: { value: T[G.b].c },
      tR: { value: T[G.road].c },
      tS: { value: T[G.slope].c },
      nA: { value: T[G.a].m },
      nB: { value: T[G.b].m },
      nR: { value: T[G.road].m },
      tMask: { value: mask },
      tRel: { value: mrel },
      tNoise: { value: noiseTexture() },
      tWay: { value: way },
      tWar: { value: war },
      uWar: { value: new THREE.Vector4(WAR.x0, WAR.z0, 1 / (WAR.x1 - WAR.x0), 1 / (WAR.z1 - WAR.z0)) },
      uSat: { value: G.sat ?? 0.86 },
      uStrip: { value: G.strip || 0 },
      uMud: { value: G.mud || 0 },
      kE: V3(G.earth || S.dust.map(v => v * 0.62)),
      uMask: { value: new THREE.Vector4(x0, z0, 1 / (x1 - x0), 1 / (z1 - z0)) },
      uS: { value: new THREE.Vector4(G.ua, G.ub, G.ur, G.bAmt) },
      kA: V3(G.tintA),
      kB: V3(G.tintB),
      kR: V3(G.tintR),
      kS: V3(G.tintS || [1, 1, 1]),
      kC: V3(G.crest || [1.25, 1.2, 1.1]),
      kLo: V3(M[0]),
      kHi: V3(M[1]),
      kV: { value: new THREE.Vector4(...V) },
      kU: V3(G.under || [0.9, 0.84, 0.72]),
      kW: V3(G.bank || [0.46, 0.43, 0.4]),
      kP: { value: new THREE.Vector4(...(G.patch || [1, 1, 1, 0])) },
      kL: { value: new THREE.Vector4(...(G.lush || [1, 1, 1, 0])) },
      uCl: { value: new THREE.Vector2(...(G.us || [0.34, 0.42])) },
      uCs: { value: new THREE.Vector4(...(G.rock || [0.9, 0.22, G.slope === 'strata' ? 0 : 1, 0])) },
      uT: sky.time,
      uCloud: { value: time.night || time.wet || time.fx === 'mist' ? 0 : (time.cloud ?? 0.2) },
      uLines: { value: G.lines || 0 },
      uPave: { value: G.road === 'stonepath' ? 1 : 0 }, // chemin dallé : la terre retournée ne reprend pas le dessin des dalles
      uWet: { value: time.wet || 0 },
      uLava: { value: lava ? 1 : 0 },
      uCrack: { value: S.cracks || 0 },
      uDune: { value: S.dunes || 0 },
      uAur: { value: time.aurora || 0 },
      uSunD: { value: new THREE.Vector2(sky.dir.x, sky.dir.z).normalize().multiplyScalar(0.8) },
      uSpark: { value: S.snow && !(time.night > 0.8) ? 1 : 0 },
      uSnowRoad: { value: S.snow ? 1 : 0 }
    };
  const mat = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 });
  mat.onBeforeCompile = s => {
    Object.assign(s.uniforms, U);
    s.vertexShader = s.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying vec3 vW; varying vec3 vWN; varying vec4 vLo; uniform sampler2D tNoise; uniform float uT,uCloud,uDune,uAur; uniform vec2 uSunD;'
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
      vW = position; vWN = normal; vLo = vec4( 0. );
      // nappes très étalées (nuages, dunes, aurore) : lues aux sommets, elles ne coûtent rien par pixel
      { vec2 p = position.xz, q;
        if ( uCloud > 0. ) { q = p * .021 + vec2( uT * .0032, uT * .0014 ); vLo.x = texture2D( tNoise, q ).r * .75 + texture2D( tNoise, q * 3.1 + .2 ).g * .25; }
        if ( uDune > 0. ) { q = p * vec2( .034, .062 ) + texture2D( tNoise, p * .043 ).rg * .06; vLo.y = texture2D( tNoise, q ).b - texture2D( tNoise, q + uSunD * vec2( .034, .062 ) ).b; }
        if ( uAur > 0. ) { q = vec2( p.x * .030 + p.y * .012 + uT * .0035, p.y * .010 - uT * .002 ); vLo.zw = vec2( texture2D( tNoise, q ).r, texture2D( tNoise, q * vec2( .8, 1.3 ) + .43 ).g ); }
      }`
      );
    s.fragmentShader = s.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
      varying vec3 vW; varying vec3 vWN; varying vec4 vLo; uniform sampler2D tA,tB,tR,tS,nA,nB,nR,tMask,tRel,tNoise,tWay,tWar; uniform vec4 uMask,uWar,uS,kV,kP,kL; uniform vec3 kA,kB,kR,kS,kC,kLo,kHi,kU,kW,kE; uniform float uSat,uStrip,uMud; uniform vec2 uCl; uniform float uLines,uWet,uSnowRoad,uT,uCloud,uLava,uSpark,uCrack,uDune,uAur;
      vec3 gN; float gR; float gAO; float gW; float gP; vec3 gE; uniform vec4 uCs; uniform float uPave;`
      )
      .replace(
        '#include <map_fragment>',
        `
      vec2 p = vW.xz, mu = ( p - uMask.xy ) * uMask.zw; vec4 mk = texture2D( tMask, mu ), m2 = texture2D( tRel, mu );
      vec4 n1 = texture2D( tNoise, p * .043 ), n2 = texture2D( tNoise, p * .21 + .37 );
      vec2 ua = p * uS.x, ub = mat2( .8, .6, -.6, .8 ) * p * uS.y, ur = p * uS.z;
      vec3 cA = texture2D( tA, ua ).rgb; cA = mix( cA, texture2D( tA, mat2( .6, -.8, .8, .6 ) * ua * .43 + .3 ).rgb, .45 ) * kA; vec3 mA = texture2D( nA, ua ).xyz;
      vec3 cB = texture2D( tB, ub ).rgb * kB, mB = texture2D( nB, ub ).xyz, cR = texture2D( tR, ur ).rgb, mR = texture2D( nR, ur ).xyz; float gr = dot( cR, vec3( .3, .59, .11 ) );
      cR = mix( cR, texture2D( tR, mat2( .77, -.64, .64, .77 ) * ur * .21 + .4 ).rgb, .42 ) * kR; cR = mix( vec3( dot( cR, vec3( .3, .59, .11 ) ) ), cR, .70 );
      vec4 wy = texture2D( tWay, mu ), wa = texture2D( tWar, clamp( ( p - uWar.xy ) * uWar.zw, 0., 1. ) ); vec2 gw = ( wa.rg - .50196 ) * 4.; float soil = min( wa.b * 1.12, 1. ), pond = smoothstep( .925, .985, wa.b + ( n2.b - .5 ) * .045 );
      float wb = smoothstep( 1. - uS.w - .07, 1. - uS.w + .07, n1.r * .75 + n2.g * .25 + ( mB.z - mA.z ) * .16 );
      float ax = mk.r * 2., rd = ax + ( ( n2.r - .5 ) * .20 + ( n1.g - .5 ) * .10 ) * ( 1. - .85 * uLines );
      float wr = 1. - smoothstep( .47, .60, rd + ( mA.z - mR.z ) * .16 ), yard = smoothstep( .25, .75, mk.a + ( n2.b - .5 ) * .5 ); if ( uLines > 0. ) wr = 1. - smoothstep( .575, .59, ax ); wr = max( wr, yard ) * ( 1. - smoothstep( .22, .45, vW.y ) );   // jamais de chaussée sur le dos d'une butte
      vec3 c = mix( cA, cB, wb ), m = mix( mA, mB, wb );
      // grandes plages de teinte : ombre froide, soleil chaud, puis une teinte d'accent propre au thème
      c *= mix( kLo, kHi, smoothstep( .28, .72, n1.b * .8 + n2.a * .2 ) );
      // dunes, congères : grandes ondulations éclairées par le soleil
      c *= 1. + clamp( vLo.y * 4.6 * uDune, -.26, .24 );
      if ( kP.w > 0. ) { float pt = smoothstep( .54, .68, n1.a * .72 + n2.g * .28 ) * kP.w; c = mix( c, ( dot( c, vec3( .3, .59, .11 ) ) * 1.6 + .02 ) * kP.rgb, pt ); }
      c = mix( vec3( dot( c, vec3( .3, .59, .11 ) ) ), c, uSat );
      // bas-côté : terre foulée et gravillons chassés de la chaussée, en langues irrégulières
      float vg = smoothstep( .44, .58, rd ) * ( 1. - smoothstep( .66, 1.12, rd + ( n2.g - .5 ) * .9 + ( mA.z - .5 ) * .25 ) ) * ( 1. - uLines ); c = mix( c, mix( c, cR, .5 ) * kV.rgb, vg * kV.w );
      c = mix( c, c * kU, clamp( ( 1. - mk.b ) * 1.3, 0., 1. ) );
      // chaussée : roulement tassé et sombre dans les ornières, gravillons clairs entre elles, touffes au milieu, empreintes de chenilles
      float w1 = abs( ax - .235 - ( n2.a - .5 ) * .06 ), rut = ( 1. - smoothstep( .05, .12, w1 ) ) * ( 1. - uLines ) * ( .5 + .5 * smoothstep( .30, .62, n2.b ) ) * ( 1. - .6 * wy.a );
      float ph = atan( wy.b, wy.g ) * .15915494, fk = fwidth( ph * 21. ), tread = sin( ph * 131.947 + wy.r * 16. ) * ( 1. - smoothstep( .5, 1.4, fk ) );
      cR *= 1. - rut * ( .24 + .10 * tread ); cR *= .84 + .32 * n2.g; cR *= 1. + ( gr - .45 ) * .5 * ( 1. - rut ); cR = mix( cR, cR * .84, smoothstep( .40, .58, rd ) * .6 );
      if ( uStrip > 0. ) cR = mix( cR, c * .92, uStrip * ( 1. - smoothstep( .05, .15, ax + ( n2.r - .5 ) * .14 ) ) * smoothstep( .36, .58, n1.g * .4 + mA.z * .35 + n2.b * .3 ) * ( 1. - wy.a ) * ( 1. - yard ) );
      if ( uLines > 0. ) {
        // enrobé : pièces de goudron, fissures, axe discontinu et rives usés, puis bordure de trottoir
        float pa = smoothstep( .60, .63, n1.a * .6 + n2.r * .4 ); cR *= 1. - .22 * pa; cR *= 1. - .5 * ( 1. - smoothstep( .0, .012, abs( n2.g - .5 + ( mR.z - .5 ) * .2 ) ) ) * step( .45, n1.r );
        float us = smoothstep( .30, .52, n2.b * .6 + mR.z * .5 ) * ( 1. - wy.a ) * ( 1. - yard ), ln = ( 1. - smoothstep( .014, .022, ax ) ) * ( 1. - smoothstep( .11, .13, abs( ph ) ) ), ed = 1. - smoothstep( .010, .018, abs( ax - .50 ) );
        cR = mix( cR, vec3( .56, .54, .47 ), max( ln, ed * .45 ) * us * .75 );
        float kb = smoothstep( .588, .596, ax ) * ( 1. - smoothstep( .650, .658, ax ) ) * ( 1. - yard ), jt = smoothstep( .02, .06, abs( fract( ph * 4. ) - .5 ) ); c = mix( c, vec3( .40, .39, .37 ) * ( .7 + .5 * n2.g ) * ( .55 + .45 * jt ), kb ); c *= 1. - .35 * ( 1. - smoothstep( .0, .05, abs( ax - .585 ) ) ) * ( 1. - yard );
      }
      if ( uSnowRoad > 0. ) { float sn = smoothstep( .35, .75, n2.g * .6 + n1.r * .4 + smoothstep( .30, .55, rd ) * .45 - rut * .3 ); cR = mix( cR, cA * .93, sn * .8 ); }
      c = mix( c, cR, wr ); m = mix( m, mR, wr );
      c *= 1. - .16 * ( 1. - smoothstep( .0, .10, abs( rd - .57 ) ) ) * ( 1. - yard ) * ( 1. - uSnowRoad * .6 ) * ( 1. - uLines );
      // champ de bataille : terre retournée, suie, flaques au fond des trous
      float ge = uPave > 0. ? .10 + .42 * texture2D( tNoise, p * 1.7 ).g + .36 * texture2D( tNoise, p * 4.9 ).b : gr; vec3 ce = kE * ( .5 + 1.15 * ge ) * ( .8 + .4 * n2.r ); c = mix( c, ce, smoothstep( .06, .72, soil + ( mR.z - .5 ) * .22 ) * ( 1. - .6 * wr * step( wa.b, .5 ) ) ); m = mix( m, mix( mR, vec3( .5, .5, ge + .2 ), uPave ), soil * mix( .7, 1., uPave ) );
      c = mix( c, vec3( .020, .018, .017 ) + c * .16, wa.a * ( .72 + .5 * ( n2.g - .5 ) ) );
      c = mix( c, kE * .20 + vec3( .006, .009, .010 ), pond * .9 );
      // parois : matière plaquée selon l'orientation, arête claire, éboulis au pied
      vec2 g = ( m2.rg - .502 ) * 8.; float sg = length( g ), cv = ( m2.b - .502 ) * 2.; vec3 N0 = normalize( mix( vWN, vec3( -g.x, 1., -g.y ), smoothstep( .06, .4, sg ) ) );
      // ny : la maille de la paroi déborde un peu sur le plat, sans cela l'herbe du pied s'y étire
      float foot = smoothstep( .05, .42, -cv ), ny = min( N0.y, mix( 1., normalize( vWN ).y + .02, step( .02, sg + foot ) * ( 1. - wr ) ) ), sl = ( 1. - smoothstep( .66, .84, ny + ( mA.z - .5 ) * .16 + ( n2.r - .5 ) * .10 ) ); float rub = foot * step( .02, sg + foot * .1 ) * smoothstep( .42, .56, n2.r * .6 + mA.z * .5 ) * ( 1. - wr );
      if ( sl + rub > .01 ) {
        float an = smoothstep( .3, .7, abs( N0.x ) / ( abs( N0.x ) + abs( N0.z ) + 1e-3 ) ); float vy = vW.y * uCl.y + ( n2.b - .5 ) * .03;
        vy += ( n1.r - .5 ) * uCs.w + ( n2.g - .5 ) * uCs.w * .25;
        vec3 cs = mix( texture2D( tS, vec2( p.x * uCl.x, vy ) ).rgb, texture2D( tS, vec2( p.y * uCl.x + .37, vy ) ).rgb, an );
        // strates : les bancs clairs restent dans la teinte de la roche, et s'effacent par plages sous la poussière
        if ( uCs.w > 0. ) { float l = dot( cs, vec3( .3, .59, .11 ) ); cs *= mix( 1., .50, smoothstep( .26, .62, l ) ); cs = mix( cs, vec3( .30, .245, .20 ), .16 + .44 * smoothstep( .40, .66, n1.g * .6 + n2.a * .4 ) ); }
        // pied et dos des parois : la matière est vue de dessus, sinon elle s'étire en longs fils
        cs = mix( cs, texture2D( tS, mat2( .8, .6, -.6, .8 ) * p * uCl.x * 1.25 ).rgb, uCs.z * smoothstep( .50, .80, N0.y ) ) * kS;
        cs = mix( vec3( dot( cs, vec3( .3, .59, .11 ) ) ), cs, uSat * uCs.x ); cs = mix( cs, kS * .34, uCs.y );
        // ravines et coulures : la paroi n'est jamais unie
        cs *= mix( .70 + .60 * texture2D( tNoise, vec2( mix( p.x, p.y, an ) * .62, vW.y * .10 + .2 ) ).a, 1., smoothstep( .40, .70, N0.y ) ); c = mix( c, cs * ( .78 + .62 * n2.r ), max( sl, rub * .75 ) );
      }
      c = mix( c, c * kC + .008, smoothstep( .05, .38, cv ) * ( .35 + .5 * n2.g ) ); c *= 1. - .30 * foot * ( 1. - wr * .6 );
      if ( kL.a > 0. ) { float lw = ( mk.g - .5 ) * 2., lu = ( 1. - smoothstep( kL.a * .45, kL.a, lw + ( n2.g - .5 ) * .7 ) ) * ( 1. - smoothstep( .8, .98, lw ) ); c = mix( c, ( dot( c, vec3( .3, .59, .11 ) ) * .9 + .05 * mA.z ) * kL.rgb, lu * .82 * ( 1. - wr ) * ( 1. - sl ) ); }   // prairie au bord de l'eau
      // rives : boue sombre ou sable mouillé
      float wd = ( mk.g - .5 ) * 2. + ( n2.b - .5 ) * .16, bank = 1. - smoothstep( .02, .34, wd ); c = mix( c, c * kW, bank * .9 );
      // ornières boueuses : luisantes par plaques seulement ; pluie : sol assombri, flaques qui se forment dans les creux, jamais de miroir blanc
      float wetr = rut * uMud * smoothstep( .40, .62, n2.b * .7 + n1.a * .3 ); gR = mix( .95, .86, wr ) - bank * .35 - wetr * .34; c *= 1. - rut * uMud * .30;
      float pud = uWet * smoothstep( .57, .68, n1.g * .6 + n2.r * .4 + wr * .05 + rut * ( .10 * n2.b - .02 ) ); gR = mix( mix( max( gR - uWet * .22, .50 ), .30, pud ), .30, pond ); c *= 1. - uWet * .30 - pud * .26; gW = max( max( uWet, pond ), wetr ); gP = max( pond, pud * mix( .16, .6, max( wr, soil ) ) );
      gAO = mk.b * mk.b; c *= mix( .48, 1., gAO ) * ( .82 + .34 * m.z );
      c *= 1. - uCloud * smoothstep( .50, .72, vLo.x );
      gE = vec3( 0. ); if ( uLava > 0. ) { float hot = 1. - smoothstep( -.05, 1.15, wd + ( n2.g - .5 ) * .3 ); gE = vec3( 1.35, .22, .02 ) * hot * hot * ( .55 + .9 * m.z ) * ( .85 + .15 * sin( uT * 1.3 + n1.r * 20. ) ); }
      if ( uCrack > 0. ) {
        // croûte fendue : filets de lave par plages, jamais sur la route ni dans les cours
        vec2 q = p * .125 + ( n2.rg - .5 ) * .05; float e1 = abs( texture2D( tNoise, q ).b - .5 ), e2 = abs( texture2D( tNoise, q * 1.7 + .31 ).r - .5 ), zone = smoothstep( .52, .66, n1.g * .8 + n2.a * .2 ) * mix( .55, 1., smoothstep( 1.4, 2., rd ) ) * smoothstep( .85, 1.5, rd ) * ( 1. - sl ) * ( 1. - yard );
        float ck = min( e1, e2 * 1.5 ) + ( mA.z - .5 ) * .012, hot = ( 1. - smoothstep( .0, .012, ck ) ) * zone, halo = ( 1. - smoothstep( .0, .085, ck ) ) * zone; c *= 1. - .45 * halo;
        gE += uCrack * ( vec3( 2.6, .62, .06 ) * hot + vec3( .30, .045, .004 ) * halo * halo ) * ( .75 + .25 * sin( uT * .9 + n1.r * 25. ) );
      }
      if ( uAur > 0. ) {
        // reflets d'aurore boréale : draperies vertes et violettes qui dérivent
        float a1 = smoothstep( .42, .80, vLo.z ), a2 = smoothstep( .45, .82, vLo.w );
        gE += uAur * c * ( vec3( .05, .95, .55 ) * a1 + vec3( .62, .10, .95 ) * a2 );
      }
      if ( uSpark > 0. ) { float sp = texture2D( tNoise, p * 6.3 ).r * texture2D( tNoise, p * 4.1 + .5 ).g; gE += vec3( .55, .7, .9 ) * smoothstep( .60, .72, sp ) * ( 1. - wr ) * ( .5 + .5 * sin( uT * 2. + p.x * 40. ) ); }
      vec2 nn = vec2( m.x * 2. - 1., 1. - m.y * 2. ) * ( 1. - pud ) * ( 1. - sl * .5 ); nn *= 1. - pond; gN = normalize( N0 + vec3( nn.x - gw.x * ( 1. - pond ) * .9, 0., nn.y - gw.y * ( 1. - pond ) * .9 ) * .85 ); diffuseColor.rgb = max( c, 0. );`
      )
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp( gR, .05, 1. );')
      .replace('#include <normal_fragment_maps>', 'normal = normalize( ( viewMatrix * vec4( gN, 0. ) ).xyz );')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += gE;')
      .replace(
        '#include <aomap_fragment>',
        `reflectedLight.indirectDiffuse *= gAO; reflectedLight.indirectSpecular *= gAO;
        if ( gW > 0. ) {
          // reflet de l'eau : le gris du ciel du moment, borné ; les lumières n'y font que des éclats, jamais une nappe blanche
          vec3 q = reflectedLight.indirectSpecular; float l = dot( q, vec3( .3, .59, .11 ) ), cap = .08 + .85 * dot( fogColor, vec3( .3, .59, .11 ) ), k = 1. / ( 1. + l / cap );
          reflectedLight.indirectSpecular = mix( q, mix( q, fogColor * l / max( .02, dot( fogColor, vec3( .3, .59, .11 ) ) ), .75 ) * k, gW );
          q = reflectedLight.directSpecular; reflectedLight.directSpecular = mix( q, q / ( 1. + max( q.r, max( q.g, q.b ) ) / ( .06 + .16 * n2.g ) ), gW );
          // nappe d'eau : le ciel s'y couche en vue rasante, rompu par le reflet sombre des alentours
          reflectedLight.indirectSpecular += gP * fogColor * pow( 1. - saturate( dot( geometryNormal, geometryViewDir ) ), 2.4 ) * ( .25 + .95 * smoothstep( .30, .68, n2.r ) );
        }`
      );
  };
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.castShadow = steep; // les plateaux portent leur ombre dans la gorge
  mesh.onBeforeShadow = () => geo.setDrawRange(0, cast);
  mesh.onAfterShadow = () => geo.setDrawRange(0, Infinity);
  mesh.frustumCulled = false;
  grp.add(mesh);
  let water = null;
  const extra = [];
  if (wet) {
    water = makeWater(S.water, U, height);
    grp.add(water);
  }
  const tr = map.deco?.war?.trenches;
  if (tr?.length) extra.push(makeTrench(tr, height, U));
  if (map.fields.length) extra.push(...makeFields(map, S, height, T.field, U));
  extra.forEach(m => grp.add(m));
  // une carte abandonnée pendant son chargement ne prend pas la place de celle qui l'a remplacée
  if (turn === last) Object.assign(sky, { height, skin: S, map });
  return {
    group: grp,
    mesh,
    water,
    height,
    mask,
    uniforms: U,
    textures: T,
    addBlob: (...a) => {
      addBlob(...a);
      mask.needsUpdate = true;
    },
    dispose() {
      if (sky.height === height) sky.height = sky.map = null;
      geo.dispose();
      mat.dispose();
      mask.dispose();
      mrel.dispose();
      way.dispose();
      war.dispose();
      names.forEach(n => {
        T[n].c.dispose();
        T[n].m?.dispose();
      });
      for (const m of [water, ...extra])
        if (m) {
          m.geometry.dispose();
          m.material.dispose();
        }
    }
  };
}

/**
 * Tranchées : un ruban le long de chaque ligne brisée, parapet de terre, paroi, fond sombre garni de caillebotis. Le sol n'est pas creusé :
 * la profondeur vient du talus et de l'ombre, si bien que rien ne peut y disparaître.
 */
function makeTrench(L, height, U) {
  // profil en travers : [écart à l'axe, hauteur, clarté]
  const PR = [
      [-0.37, -0.012, 0.95],
      [-0.27, 0.06, 1.08],
      [-0.18, 0.1, 1.15],
      [-0.128, 0.085, 0.55],
      [-0.108, 0.012, 0.27],
      [0.108, 0.012, 0.27],
      [0.128, 0.085, 0.55],
      [0.18, 0.1, 1.15],
      [0.27, 0.06, 1.08],
      [0.37, -0.012, 0.95]
    ],
    n = PR.length,
    P = [],
    C = [],
    O = [],
    I = [];
  for (const { pts, side } of L) {
    const Q = [];
    let s = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, az] = pts[i],
        [bx, bz] = pts[i + 1],
        l = Math.hypot(bx - ax, bz - az),
        m = Math.max(1, Math.round(l / 0.19));
      for (let k = 0; k < m; k++) Q.push([ax + ((bx - ax) * k) / m, az + ((bz - az) * k) / m, s + (l * k) / m]);
      s += l;
    }
    Q.push([...pts[pts.length - 1], s]);
    const b0 = P.length / 3;
    Q.forEach(([x, z, s], i) => {
      const a = Q[Math.max(0, i - 1)],
        b = Q[Math.min(Q.length - 1, i + 1)],
        l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1,
        nx = -(b[1] - a[1]) / l,
        nz = (b[0] - a[0]) / l,
        // les bouts remontent en pente douce jusqu'au sol
        e = Math.min(1, i / 2, (Q.length - 1 - i) / 2);
      PR.forEach(([o, y, c], j) => {
        const w = Math.sin(s * 9 + j * 2.1 + x * 5) * 0.5 + Math.sin(s * 23 + j * 4.7) * 0.5,
          u = o * (0.75 + 0.25 * e) + (Math.abs(o) > 0.15 ? w * 0.028 : w * 0.006),
          up = y > 0.02 ? y * (0.35 + 0.65 * e) * (1 + w * 0.22) * (o * side < 0 ? 1.18 : 0.92) : y,
          X = x + nx * u,
          Z = z + nz * u;
        P.push(X, height(X, Z) + up, Z);
        C.push(c + (1 - c) * (1 - e) * (y > 0.02 ? 0 : 0.8));
        O.push(o, s);
        if (i && j) {
          const q = b0 + i * n + j;
          I.push(q - n - 1, q - n, q - 1, q - 1, q - n, q);
        }
      });
    });
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('sh', new THREE.Float32BufferAttribute(C, 1));
  g.setAttribute('os', new THREE.Float32BufferAttribute(O, 2));
  g.setIndex(I);
  g.computeVertexNormals();
  if (g.attributes.normal.getY(4) < 0) {
    for (let i = 0; i < I.length; i += 3) [I[i], I[i + 1]] = [I[i + 1], I[i]];
    g.setIndex(I);
    g.computeVertexNormals();
  }
  const mat = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 });
  mat.onBeforeCompile = s => {
    Object.assign(s.uniforms, { tR: U.uPave.value ? U.tA : U.tR, tNoise: U.tNoise, uS: U.uS, kE: U.kE });
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float sh; attribute vec2 os; varying vec4 vT; varying float vSh;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvT = vec4( position.xz, os ); vSh = sh;');
    s.fragmentShader = s.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying vec4 vT; varying float vSh; uniform sampler2D tR, tNoise; uniform vec4 uS; uniform vec3 kE;'
      )
      .replace(
        '#include <map_fragment>',
        `vec3 tt = texture2D( tR, vT.xy * uS.z * 1.3 ).rgb; vec4 tn = texture2D( tNoise, vT.xy * .4 ); float tg = dot( tt, vec3( .3, .59, .11 ) );
        float ta = abs( vT.z ), tf = 1. - smoothstep( .10, .125, ta ); vec3 tc = kE * ( .45 + 1.25 * tg ) * ( .7 + .6 * tn.r ) * vSh * mix( 1., .62 + .5 * tn.a, tf );
        // mottes et cailloux du parapet
        vec4 tm = texture2D( tNoise, vT.xy * 1.9 + .13 ), tk = texture2D( tNoise, vT.xy * 5.3 ); tc *= .66 + .40 * tm.g + .42 * tk.r; tc = mix( tc, ( kE * .7 + .03 ) * ( tg + .55 ), smoothstep( .70, .80, tk.b ) * .45 * ( 1. - tf ) );
        // caillebotis au fond : planches de travers, inégales, certaines manquent, la boue remonte par-dessus
        float s0 = vT.w * 15. + ( tn.g - .5 ) * 2.2 + vT.z * ( tn.a - .5 ) * 14., id = floor( s0 ), h1 = fract( sin( id * 12.99 ) * 437.58 ), h2 = fract( sin( id * 78.23 + 1.7 ) * 917.31 ), aa = min( .5, fwidth( s0 ) );
        float gap = mix( smoothstep( .10, .24 + aa, .5 - abs( fract( s0 ) - .5 ) ), .62, smoothstep( .25, .5, aa ) ), sd = 1. - smoothstep( .058 + .024 * h2, .070 + .024 * h2, abs( vT.z + ( h1 - .5 ) * .03 ) );
        float on = sd * step( .14, h1 ) * ( 1. - smoothstep( .40, .60, tn.b * .62 + tg * .5 ) );
        tc = mix( tc, mix( vec3( .150, .122, .092 ), kE * .8, .35 ) * ( .42 + 1.1 * tg ) * ( .62 + .55 * h2 ) * mix( .34, 1., gap ), on * .85 );
        // pied des parois dans l'ombre
        tc *= 1. - .45 * smoothstep( .085, .11, ta ) * ( 1. - smoothstep( .11, .135, ta ) );
        diffuseColor.rgb = tc;`
      );
  };
  mat.customProgramCacheKey = () => 'tranchee';
  const m = new THREE.Mesh(g, mat);
  m.receiveShadow = true;
  m.frustumCulled = false;
  m.name = 'tranchees';
  return m;
}

/** terre des cultures : nappes drapées sur le relief, sillons orientés ; une rizière est un casier inondé bordé de diguettes */
const SOIL = {
  ble: [1.1, 0.94, 0.62],
  tournesol: [0.95, 1.0, 0.7],
  lavande: [1.05, 0.95, 0.9],
  fleurs: [0.8, 1.0, 0.62],
  labour: [1.15, 1.0, 0.86],
  riziere: [0.62, 0.7, 0.5]
};
function makeFields(map, S, height, T, U) {
  const P = [],
    C = [],
    UV = [],
    I = [],
    WP = [],
    WI = [];
  for (const f of map.fields) {
    const a = ((f.rot || 0) * Math.PI) / 180,
      cs = Math.cos(a),
      sn = Math.sin(a),
      at = (u, v) => [f.x + u * cs - v * sn, f.z + u * sn + v * cs],
      rice = f.t === 'riziere',
      e = rice ? 0.2 : 0.16,
      cut = (L, m) => {
        const n = Math.max(2, Math.round(L / 0.3)),
          o = [-L / 2 - m, -L / 2 + 0.02];
        for (let i = 1; i < n; i++) o.push(-L / 2 + (L * i) / n);
        o.push(L / 2 - 0.02, L / 2 + m);
        return o;
      },
      A = cut(f.w, e),
      B = cut(f.h, e),
      n0 = P.length / 3,
      col = SOIL[f.t] || [1, 1, 1];
    // le casier est de niveau : hauteur moyenne de ses coins
    const lv = fieldLevel(f, height);
    B.forEach((v, j) =>
      A.forEach((u, i) => {
        const [x, z] = at(u, v),
          rim = i === 0 || j === 0 || i === A.length - 1 || j === B.length - 1,
          rim2 = !rim && (i === 1 || j === 1 || i === A.length - 2 || j === B.length - 2),
          road = Math.max(0, Math.min(1, (map.roadDist(x, z) - 0.62) / 0.2));
        P.push(x, rice ? (rim ? height(x, z) - 0.02 : rim2 ? lv + 0.11 : lv - 0.02) : height(x, z) + 0.022, z);
        const g = rice && rim2 ? [0.75, 1.15, 0.5] : col;
        C.push(...g, rim ? (rice ? 0.9 : 0) : road);
        UV.push(u * 0.33, v * 0.33);
        if (i < A.length - 1 && j < B.length - 1) {
          const q = n0 + j * A.length + i;
          I.push(q, q + A.length, q + 1, q + 1, q + A.length, q + A.length + 1);
        }
      })
    );
    if (rice) {
      const q = WP.length / 3;
      for (const [u, v] of [
        [-0.5, -0.5],
        [0.5, -0.5],
        [-0.5, 0.5],
        [0.5, 0.5]
      ]) {
        const [x, z] = at(u * f.w, v * f.h);
        WP.push(x, lv + 0.06, z);
      }
      WI.push(q, q + 2, q + 1, q + 1, q + 2, q + 3);
    }
  }
  const out = [],
    g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(C, 4));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(UV, 2));
  g.setIndex(I);
  g.computeVertexNormals();
  const m = new THREE.Mesh(
    g,
    new THREE.MeshStandardMaterial({
      map: T.c,
      vertexColors: true,
      transparent: true,
      roughness: 1,
      metalness: 0,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -2
    })
  );
  // la texture porte des herbes très vives : la terre reprend une teinte de labour
  m.material.onBeforeCompile = s => {
    s.fragmentShader = s.fragmentShader.replace(
      '#include <map_fragment>',
      '#include <map_fragment>\ndiffuseColor.rgb = mix( vec3( dot( diffuseColor.rgb, vec3( .3, .59, .11 ) ) ), diffuseColor.rgb, .48 );'
    );
  };
  m.material.customProgramCacheKey = () => 'culture';
  m.receiveShadow = true;
  m.frustumCulled = false;
  out.push(m);
  if (WP.length) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(WP, 3));
    g.setAttribute(
      'normal',
      new THREE.Float32BufferAttribute(
        WP.map((_, i) => (i % 3 === 1 ? 1 : 0)),
        3
      )
    );
    g.setIndex(WI);
    const wm = new THREE.MeshStandardMaterial({
      color: S.paddy || 0x46584a,
      transparent: true,
      opacity: 0.8,
      roughness: 0.06,
      metalness: 0,
      envMapIntensity: 2.4,
      depthWrite: false
    });
    wm.onBeforeCompile = s => {
      Object.assign(s.uniforms, { tNoise: U.tNoise, uT: U.uT });
      s.vertexShader = s.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vW;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvW = position;');
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vW; uniform sampler2D tNoise; uniform float uT;')
        .replace(
          '#include <normal_fragment_maps>',
          'vec4 rn = texture2D( tNoise, vW.xz * .5 + uT * .012 ), rm = texture2D( tNoise, vW.xz * .9 - uT * .015 ); normal = normalize( ( viewMatrix * vec4( ( rn.r + rm.g - 1. ) * .10, 1., ( rn.b + rm.a - 1. ) * .10, 0. ) ).xyz );'
        );
    };
    const w = new THREE.Mesh(g, wm);
    w.receiveShadow = true;
    w.frustumCulled = false;
    w.renderOrder = 1;
    out.push(w);
  }
  return out;
}

const KIND = { water: 0, ice: 1, lava: 2, swamp: 3, sea: 4 };
function makeWater(W, U) {
  const kind = KIND[W.kind],
    wv = waveTextures(),
    g = new THREE.PlaneGeometry(AREA.x1 - AREA.x0, AREA.z1 - AREA.z0, 1, 1)
      .rotateX(-Math.PI / 2)
      .translate((AREA.x0 + AREA.x1) / 2, kind === 1 ? -0.045 : -0.1, (AREA.z0 + AREA.z1) / 2);
  const m = new THREE.MeshStandardMaterial({
    transparent: true,
    roughness: kind === 1 ? 0.26 : kind === 2 ? 0.9 : kind === 4 ? 0.2 : 0.19,
    metalness: 0,
    envMapIntensity: kind === 2 ? 0.1 : kind === 4 ? 0.7 : 0.85,
    depthWrite: false
  });
  const u = (m.userData.u = {
    uTime: { value: 0 },
    uDeep: { value: new THREE.Color(W.deep) },
    uMid: { value: new THREE.Color(W.mid ?? W.deep) },
    uShal: { value: new THREE.Color(W.shallow) },
    uK: { value: kind },
    uFoam: { value: W.foam ?? 1 }
  });
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, u, { tMask: U.tMask, tRel: U.tRel, tNoise: U.tNoise, uMask: U.uMask, uCloud: U.uCloud, uT: U.uT });
    wv.forEach((w, i) => (s.uniforms['tV' + i] = { value: w.t }));
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vW;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvW = position;');
    s.fragmentShader = s.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
      #define KIND ${kind}
      varying vec3 vW; uniform sampler2D tMask,tRel,tNoise,tV0,tV1,tV2; uniform vec4 uMask; uniform float uTime,uK,uFoam,uCloud,uT; uniform vec3 uDeep,uMid,uShal; vec3 wN; float wR;
      // vagues : xy = pente, z = hauteur
      vec3 swell( vec2 p ) { vec3 a = texture2D( tV0, p * ${WAVES[0]} + vec2( uTime * .010, uTime * .006 ) ).xyz, b = texture2D( tV1, p * ${WAVES[1]} - vec2( uTime * .014, -uTime * .009 ) ).xyz, c = texture2D( tV2, p * ${WAVES[2]} + uTime * .02 ).xyz; return vec3( ( a.xy - .50196 ) * ${wv[0].k.toFixed(5)} + ( b.xy - .50196 ) * ${(0.6 * wv[1].k).toFixed(5)} + ( c.xy - .50196 ) * ${(0.3 * wv[2].k).toFixed(5)}, a.z + .6 * b.z + .3 * c.z ); }`
      )
      .replace(
        '#include <map_fragment>',
        `
      vec2 p = vW.xz, mu = clamp( ( p - uMask.xy ) * uMask.zw, .001, .999 ); float d = ( texture2D( tMask, mu ).g - .5 ) * 2.; vec4 n2 = texture2D( tNoise, p * .21 + .37 ); float e = d + ( n2.b - .5 ) * .14;
      float far = texture2D( tRel, mu ).a * 6.; vec3 lavaE = vec3( 0. ); wR = roughness; float al = ( 1. - smoothstep( .02, .14, e ) );
      vec3 sw = swell( p ); float h0 = sw.z, hx = sw.x, hz = sw.y, dep = ( 1. - smoothstep( -.75, .10, e ) ); vec3 c = mix( uShal, uDeep, dep );
      #if KIND == 0 || KIND == 3 || KIND == 4
        // eau trouble : le fond se devine au bord, la couleur vient de la profondeur et du limon ; écume rare, en dentelle, seulement là où l'eau bat la rive
        vec4 n3 = texture2D( tNoise, p * 1.37 + vec2( uTime * .010, -uTime * .016 ) ), n4 = texture2D( tNoise, p * .055 + .7 );
        float sea = KIND == 4 ? 1. : 0., dp = max( 0., far + ( n2.r - .5 ) * mix( .35, .9, sea ) + ( n4.a - .5 ) * mix( .3, 1.6, sea ) );
        c = mix( uShal, uMid, smoothstep( .02, mix( .34, 1.7, sea ), dp ) ); c = mix( c, uDeep, smoothstep( mix( .20, 1.3, sea ), mix( 1.1, 5.2, sea ), dp ) );
        c *= .80 + .26 * n4.g + .16 * n2.g; c *= .86 + .22 * h0;
        float lap = .030 * sin( uTime * .8 + p.x * .9 + n4.r * 9. ), lace = smoothstep( .48, .74, n3.g * .62 + n2.g * .42 );
        float foam = ( 1. - smoothstep( .0, .055, abs( e + .035 + lap ) ) ) * lace * smoothstep( .40, .58, n4.b * .5 + n2.a * .5 ) * mix( .20, .60, sea ) * uFoam;
        #if KIND == 0
          // filets de courant : fines rides claires étirées, rompues par le bruit
          // deux échelles sans commune mesure, et par plages : le motif ne se répète pas le long d'un canal
          float st = texture2D( tNoise, mat2( .93, -.36, .36, .93 ) * p * vec2( .47, .23 ) + vec2( n2.r * .16, -uTime * .024 ) ).b * .55 + texture2D( tNoise, mat2( .81, .58, -.58, .81 ) * p * vec2( .29, .19 ) + vec2( uTime * .009, n4.r * .3 ) ).r * .45;
          foam += ( 1. - smoothstep( .004, .030, abs( st - .50 + ( n3.g - .5 ) * .06 ) ) ) * lace * .13 * uFoam * dep * smoothstep( .36, .66, n4.a );
        #endif
        #if KIND == 4
          // rouleaux : deux ou trois lignes brisées qui montent vers la plage, puis s'éteignent
          float ph = far * 1.9 + uTime * .22 + ( n2.g - .5 ) * 1.5 + ( n4.b - .5 ) * 2., roll = smoothstep( .90, .985, 1. - abs( fract( ph ) * 2. - 1. ) ) * ( 1. - smoothstep( .25, 1.5, far ) ) * smoothstep( .10, .30, far ) * smoothstep( .42, .60, n2.a );
          foam += roll * ( .25 + .75 * lace ) * .62 * uFoam;
          float ca = 1. - smoothstep( .0, .09, abs( texture2D( tNoise, p * .62 + uTime * .012 ).r - texture2D( tNoise, p * .57 - uTime * .010 ).b ) ); c *= 1. + .28 * ca * ( 1. - smoothstep( .2, 1.6, dp ) );
        #endif
        foam = clamp( foam, 0., 1. ); c = mix( c, vec3( .62, .66, .64 ), foam ); wR = mix( wR, .85, foam );
        al = min( 1. - smoothstep( .03, .12, e + lap * sea ), mix( mix( .62, .42, sea ), .97, smoothstep( .0, mix( .36, 1.9, sea ), dp ) ) + foam );
        float am = mix( mix( 1.15, 1.0, sea ), mix( 1.5, 1.75, sea ), smoothstep( .3, 3., far ) ); wN = normalize( vec3( -hx * am + ( n3.r - .5 ) * .10, 1., -hz * am + ( n3.b - .5 ) * .10 ) );
        #if KIND == 3
          float al2 = smoothstep( .55, .7, texture2D( tNoise, p * .16 ).a * .6 + n2.r * .4 ); c = mix( c, vec3( .10, .14, .04 ), al2 * .85 ); wR = mix( wR, .75, al2 );
        #endif
      #endif
      #if KIND == 1
        vec4 a = texture2D( tNoise, p * .09 ), b = texture2D( tNoise, p * .33 ); float cr = 1. - smoothstep( .0, .035, abs( a.r - .5 + ( b.g - .5 ) * .12 ) ); cr = max( cr, ( 1. - smoothstep( 0., .03, abs( a.b - .47 + ( b.r - .5 ) * .10 ) ) ) * .7 ); float sn = smoothstep( .56, .70, a.g * .65 + b.b * .35 ); c *= .85 + .3 * b.a; c = mix( c, vec3( .58, .68, .72 ), cr * .5 ); c = mix( c, vec3( .70, .76, .82 ), max( sn * .85, smoothstep( -.25, .05, e ) * .8 * smoothstep( .3, .6, n2.g ) ) ); wR = mix( .14, .85, max( sn, cr * .4 ) ); wN = normalize( vec3( ( b.r - .5 ) * .12, 1., ( b.g - .5 ) * .12 ) );
      #endif
      #if KIND == 2
        vec2 q = p * .16 + vec2( uTime * .006, -uTime * .004 ) + ( n2.rg - .5 ) * .05; float a = texture2D( tNoise, q ).r, b = texture2D( tNoise, q * 2.7 + uTime * .008 ).g; float cr = smoothstep( .30, .56, a * .7 + b * .3 ); float hot = 1. - cr; hot *= .30 + .70 * smoothstep( .35, .62, texture2D( tNoise, q * .6 + .2 ).b ); hot = max( hot, smoothstep( -.02, .10, .09 - abs( e + .05 ) ) * .42 * smoothstep( .35, .6, n2.g ) ); hot *= .85 + .15 * sin( uTime * 1.3 + a * 9. );
        c = mix( vec3( .05, .030, .026 ), vec3( .3, .08, .02 ), hot ); lavaE = mix( vec3( .22, .022, 0. ), vec3( 2.9, .72, .06 ), hot * hot ) + vec3( 1.2, .75, .18 ) * pow( hot, 8. ); wN = normalize( vec3( -hx * 4., 1., -hz * 4. ) ); al = ( 1. - smoothstep( .06, .16, e ) );
      #endif
      #if KIND != 2
        if ( uCloud > 0. ) { vec2 q = p * .021 + vec2( uT * .0032, uT * .0014 ); c *= 1. - uCloud * .8 * smoothstep( .50, .72, texture2D( tNoise, q ).r * .75 + texture2D( tNoise, q * 3.1 + .2 ).g * .25 ); }
      #endif
      diffuseColor.rgb = c; diffuseColor.a = al;`
      )
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = wR;')
      .replace('#include <normal_fragment_maps>', 'normal = normalize( ( viewMatrix * vec4( wN, 0. ) ).xyz );')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += lavaE;')
      // éclats du soleil : fins et bornés, l'eau ne doit pas devenir une nappe blanche
      .replace(
        '#include <lights_fragment_end>',
        '#include <lights_fragment_end>\nreflectedLight.directSpecular = min( reflectedLight.directSpecular * .5, vec3( .85, .82, .74 ) ) * smoothstep( .42, .66, n2.g * .4 + texture2D( tNoise, p * .9 + uTime * .02 ).b * .6 );'
      )
      // vue rasante : le ciel reflété reste borné par la clarté du moment, sinon l'eau devient une plaque blanche la nuit et sous la pluie
      .replace(
        '#include <aomap_fragment>',
        `#include <aomap_fragment>
        #if KIND != 2
          { float l = dot( reflectedLight.indirectSpecular, vec3( .3, .59, .11 ) ); reflectedLight.indirectSpecular /= 1. + l / ( .10 + 1.1 * dot( fogColor, vec3( .3, .59, .11 ) ) ); }
        #endif`
      );
  };
  m.customProgramCacheKey = () => 'eau' + kind;
  const M = new THREE.Mesh(g, m);
  M.receiveShadow = true;
  M.renderOrder = 1;
  return M;
}
