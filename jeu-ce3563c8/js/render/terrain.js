// Sol : relief, mélange de matières scannées piloté par champs de distance (route, eau, falaises), cultures, eau / lagon / glace / lave.
import * as THREE from '../../vendor/three.min.js';
import { loadTex } from './pbr.js';
import { makeNoise, noiseTexture, waveTextures, WAVES } from './noise.js';
import { waterDist, reliefAt } from '../sim/map.js';
import { skinOf } from '../data/themes.js';
import { before, sky } from './engine.js';
import { stamps, fieldLevel } from './scenery.js';
import { VS, FS, uniformes } from './leger.js';
import { cuire, matiereSol, pres, FIN, LARGE } from './sol.js';

const sm = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
export const LOIN = 95; // le sol nu continue bien au-delà de tout ce que la caméra peut montrer (cases)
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
    hill = S.hill,
    sea = S.water?.kind === 'sea';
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
      // les collines entourent la carte, puis retombent : au-delà, une plaine unie
      h += a * sm(0.7, 4.2, pd) * sm(10, 4.5, out);
    }
    if (map.water.length) {
      const d = waterDist(map, x, z);
      h *= sm(-0.1, 2.5, d) * 0.9 + 0.1;
      // seule la mer s'étend sans fin ; rivières et lacs s'effacent dans la plaine
      h -= sm(0.32, -0.35, d) * 0.42 * (sea ? 1 : sm(9.5, 6, out));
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
      // place d'une tour : le talus commence au bord de la case, il n'y entre pas
      if (pads.size)
        for (let i = 0, c0 = Math.floor(x), r0 = Math.floor(z); i < 4; i++) {
          const c = c0 + (i & 1),
            r = r0 + (i >> 1),
            y = pads.get(r * W + c);
          if (y !== undefined && c >= 0 && c < W) h = Math.min(h, y + 0.06 + Math.max(0, Math.hypot(x - c, z - r) - 0.5) * 3);
        }
      return h;
    },
    // cases constructibles au pied d'un relief qui déborde sur elles : hauteur de leur centre
    pads = new Map();
  if (map.relief.length || map.tunnels.length) {
    for (let r = 0; r < H; r++)
      for (let c = 0; c < W; c++) {
        if (map.tile(c, r) !== 0) continue;
        const y = f(c, r, true);
        for (let i = 0; i < 16; i++) {
          const a = (i * Math.PI) / 8,
            q = i & 1 ? 0.34 : 0.5;
          if (f(c + Math.cos(a) * q, r + Math.sin(a) * q, true) < y + 0.06) continue;
          pads.set(r * W + c, y);
          break;
        }
      }
  }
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

/**
 * Terrain d'une carte. r : moteur de rendu, pour cuire le sol (voir sol.js) ; sans lui (essais) le sol reste sans matière. qualite : palier.
 * Renvoie { group, mesh, water, height, mask, uniforms, textures, dispose }.
 */
export async function buildTerrain(map, theme, time, r = null, qualite = 'haute') {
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
  // distance au bord de l'eau et vers le large, réunies : l'eau n'a qu'une lecture à faire
  let rive = null;
  if (wet) {
    const D = new Uint8Array(w * h * 4);
    for (let q = 0; q < D.length; q += 4) ((D[q] = d[q + 1]), (D[q + 1] = d2[q + 3]));
    rive = tex(D);
    rive.needsUpdate = true;
  }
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
  // --- maillage : fin sur la zone de jeu (plus encore s'il y a des parois), large sur ses abords, puis une seule rangée de grands carreaux
  const pas = (a, b, d) => {
      const n = Math.round((b - a) / d);
      return Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n);
    },
    axis = (l, f, d) => [l[0] - LOIN, ...pas(l[0], f[0], 1).slice(0, -1), ...pas(f[0], f[1], d), ...pas(f[1], l[1], 1).slice(1), l[1] + LOIN],
    fine = steep ? 0.2 : 0.3,
    X = axis([LARGE.x0, LARGE.x1], [FIN.x0, FIN.x1], fine),
    Z = axis([LARGE.z0, LARGE.z1], [FIN.z0, FIN.z1], fine),
    nx = X.length,
    nz = Z.length,
    pos = new Float32Array(nx * nz * 3),
    borne = (v, a, b) => Math.max(a, Math.min(b, v));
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
      pos[q++] = height(borne(X[i], LARGE.x0, LARGE.x1), borne(Z[j], LARGE.z0, LARGE.z1));
      pos[q++] = Z[j];
    }
  // quatre lots de mailles : zone de jeu, abords, et les faces raides de chacun (elles seules lisent la roche, voir sol.js)
  const lots = { fin: [], large: [], paroi: [], paroiL: [] },
    plein = [], // toutes les mailles, bouches de tunnel comprises : pour la cuisson
    dessus = [], // le relief porte une ombre, ses faces plates aussi
    up = new Uint8Array(nx * nz);
  if (steep) for (let i = 0; i < up.length; i++) up[i] = reliefAt(map, pos[i * 3], pos[i * 3 + 2]) > 0.02 ? 1 : 0;
  for (let j = 0; j < nz - 1; j++)
    for (let i = 0; i < nx - 1; i++) {
      const a = j * nx + i;
      plein.push(a, a + nx, a + 1, a + 1, a + nx, a + nx + 1);
    }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setIndex(plein);
  geo.computeVertexNormals();
  const ny = geo.attributes.normal.array,
    /** pente du relief de jeu, relevée sur le masque (plus fin que les mailles) */
    pente = (x, z) => {
      const i = Math.floor((x - x0) * k),
        j = Math.floor((z - z0) * k);
      if (!rel || i < 0 || j < 0 || i >= w || j >= h) return 0;
      const q = (j * w + i) * 4;
      return Math.hypot(d2[q] - 128, d2[q + 1] - 128) / 32;
    };
  for (let t = 0; t < plein.length; t += 3) {
    const [a, b, c] = [plein[t], plein[t + 1], plein[t + 2]];
    if (mouth(a, b, c)) continue;
    const x = (pos[a * 3] + pos[b * 3] + pos[c * 3]) / 3,
      z = (pos[a * 3 + 2] + pos[b * 3 + 2] + pos[c * 3 + 2]) / 3,
      ici = x > FIN.x0 && x < FIN.x1 && z > FIN.z0 && z < FIN.z1;
    let raide = Math.min(ny[a * 3 + 1], ny[b * 3 + 1], ny[c * 3 + 1]) < (ici ? 0.93 : 0.88);
    if (!raide && ici && rel)
      for (const [u, v] of [
        [0, 0],
        [0.09, 0],
        [-0.09, 0],
        [0, 0.09],
        [0, -0.09]
      ])
        raide = raide || pente(x + u, z + v) > 0.36;
    lots[raide ? (ici ? 'paroi' : 'paroiL') : ici ? 'fin' : 'large'].push(a, b, c);
    if (!raide && (up[a] || up[b] || up[c])) dessus.push(a, b, c);
  }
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
      uSoleil3: sky.dir.clone(),
      uSpark: { value: S.snow && !(time.night > 0.8) ? 1 : 0 },
      uSnowRoad: { value: S.snow ? 1 : 0 }
    };
  // une carte abandonnée pendant son chargement ne prend pas la place de celle qui l'a remplacée, et ne coûte pas une cuisson
  const vive = turn === last,
    feu = lava || U.uCrack.value > 0,
    cult = map.fields.length ? makeFields(map, S, height, T.field, U) : { nappe: null, reste: [] };
  const C = r && vive ? cuire(r, geo, U, U.uSoleil3, feu, cult.nappe ? [cult.nappe] : [], qualite) : { Q: { fin: 96, large: 20 }, dispose() {} };
  if (cult.nappe) {
    cult.nappe.geometry.dispose();
    cult.nappe.material.dispose();
  }
  const o = { W: map.W, H: map.H, feu },
    parts = [];
  for (const [nom, genre] of [
    ['fin', 'fin'],
    ['large', 'large'],
    ['paroi', 'paroi'],
    ['paroiL', 'paroiL']
  ]) {
    const L = lots[nom],
      porte = nom === 'paroi' && steep;
    if (!L.length && !(porte && dessus.length)) continue;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', geo.attributes.position);
    g.setAttribute('normal', geo.attributes.normal);
    g.setIndex(porte ? L.concat(dessus) : L);
    const m = new THREE.Mesh(g, matiereSol(genre, C, U, o));
    m.receiveShadow = true;
    m.frustumCulled = false;
    m.renderOrder = 2; // après tout ce qui est posé dessus : ce qui est caché n'est pas calculé
    m.name = 'sol_' + nom;
    if (porte) {
      // les plateaux portent leur ombre dans la gorge : parois et dessus
      m.castShadow = true;
      g.setDrawRange(0, L.length);
      m.onBeforeShadow = () => g.setDrawRange(0, Infinity);
      m.onAfterShadow = () => g.setDrawRange(0, L.length);
    }
    grp.add(m);
    parts.push(m);
  }
  const mesh = parts[0];
  /** détails de près : à partir d'un peu plus que la vue d'ensemble */
  const regle = e => {
    const c = e._free || e.cur,
      px = (e.h * e.d) / 2 / Math.tan((e.cam.fov * Math.PI) / 360) / Math.max(0.5, c.dist);
    pres.value = sm(105, 175, px);
  };
  if (r && vive) before.add(regle);
  let water = null;
  const extra = [];
  if (wet) {
    water = makeWater(S.water, U, rive);
    grp.add(water);
  }
  const tr = map.deco?.war?.trenches;
  const fosse = tr?.length ? makeTrench(tr, height, U) : null;
  if (fosse) extra.push(fosse);
  extra.push(...cult.reste);
  extra.forEach(m => grp.add(m));
  if (vive) Object.assign(sky, { height, skin: S, map });
  // les matières d'origine ont fini de servir : elles quittent la mémoire graphique (celles des tranchées et des parois y reviennent d'elles-mêmes)
  if (r)
    for (const n of names) {
      T[n].c.dispose();
      T[n].m?.dispose();
    }
  way.dispose();
  war.dispose();
  return {
    group: grp,
    mesh,
    water,
    height,
    mask,
    uniforms: U,
    textures: T,
    /** tours en place : les tranchées qu'elles recouvrent sont comblées */
    combler: L => fosse?.combler(L),
    dispose() {
      if (sky.height === height) sky.height = sky.map = null;
      before.delete(regle);
      geo.dispose();
      for (const m of parts) {
        m.geometry.dispose();
        m.material.dispose();
      }
      C.dispose();
      mask.dispose();
      mrel.dispose();
      rive?.dispose();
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
export function makeTrench(L, height, U) {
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
    pts0 = L.flatMap(t => t.pts),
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
  const mat = new THREE.ShaderMaterial({
    name: 'tranchee',
    lights: true,
    fog: true,
    uniforms: uniformes({ tR: U.uPave.value ? U.tA : U.tR, tNoise: U.tNoise, uS: U.uS, kE: U.kE }),
    vertexShader: `${VS}
attribute float sh; attribute vec2 os; varying vec4 vT; varying vec3 vA, vS, vO; varying vec2 vB;
void main() {
  vec4 mv = viewMatrix * vec4( position, 1. ); gl_Position = projectionMatrix * mv; vT = vec4( position.xz, os ); vec3 nv = mat3( viewMatrix ) * normal;
  vA = ambiante( normal ) + .31831 * eclats( mv.xyz, nv ); vS = .31831 * teinteSoleil() * versSoleil( nv ); vO = versOmbre( position, normal ); vB = vec2( sh, brume( position, - mv.z ) );
}`,
    fragmentShader: `${FS}
varying vec4 vT; varying vec3 vA, vS, vO; varying vec2 vB; uniform sampler2D tR, tNoise; uniform vec4 uS; uniform vec3 kE;
#define vSh vB.x
void main() {
        vec3 tt = texture2D( tR, vT.xy * uS.z * 1.3 ).rgb; vec4 tn = texture2D( tNoise, vT.xy * .4 ); float tg = dot( tt, vec3( .3, .59, .11 ) );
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
        gl_FragColor = vec4( mix( ( tc + .015 ) * ( vA + vS * ombre( vO ) ), fogColor, vB.y ), 1. );
}`
  });
  const m = new THREE.Mesh(g, mat);
  m.receiveShadow = true;
  m.frustumCulled = false;
  m.name = 'tranchees';
  /** une tour posée sur la ligne la comble : le ruban s'arrête sous le bord de son socle, et revient si elle est vendue */
  const tout = Uint32Array.from(g.index.array);
  let vus = 0;
  m.combler = L => {
    const T = L.filter(t => pts0.some(([x, z]) => Math.hypot(x - t.x, z - t.z) < 1.2));
    if (!T.length && !vus) return;
    vus = T.length;
    const A = g.index.array;
    let k = 0;
    for (let i = 0; i < tout.length; i += 3) {
      const a = tout[i] * 3,
        b = tout[i + 1] * 3,
        c = tout[i + 2] * 3,
        x = (P[a] + P[b] + P[c]) / 3,
        z = (P[a + 2] + P[b + 2] + P[c + 2]) / 3;
      if (T.some(t => Math.hypot(x - t.x, z - t.z) < 0.45)) continue;
      for (let j = 0; j < 3; j++) A[k++] = tout[i + j];
    }
    g.index.needsUpdate = true;
    g.setDrawRange(0, k);
  };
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
/** { nappe, reste } : nappe, les cultures ordinaires, à fondre dans l'image du sol ; reste, les rizières (diguettes et eau) */
function makeFields(map, S, height, T, U) {
  const lot = () => ({ P: [], C: [], UV: [], I: [] }),
    sec = lot(),
    riz = lot(),
    WP = [],
    WI = [];
  for (const f of map.fields) {
    const { P, C, UV, I } = f.t === 'riziere' ? riz : sec,
      a = ((f.rot || 0) * Math.PI) / 180,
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
    forme = ({ P, C, UV, I }) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(C, 4));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(UV, 2));
      g.setIndex(I);
      return g;
    };
  let nappe = null;
  if (sec.I.length) {
    nappe = new THREE.Mesh(
      forme(sec),
      new THREE.ShaderMaterial({
        name: 'culture_cuite',
        uniforms: { t: { value: T.c }, uCadre: { value: new THREE.Vector4() } },
        vertexShader:
          'attribute vec4 color; uniform vec4 uCadre; varying vec2 v; varying vec4 c; void main() { v = uv; c = color; gl_Position = vec4( ( position.xz - uCadre.xy ) * uCadre.zw * 2. - 1., 0., 1. ); }',
        // la texture porte des herbes très vives : la terre reprend une teinte de labour
        fragmentShader:
          'uniform sampler2D t; varying vec2 v; varying vec4 c; void main() { vec3 a = texture2D( t, v ).rgb; gl_FragColor = vec4( mix( vec3( dot( a, vec3( .3, .59, .11 ) ) ), a, .48 ) * c.rgb, c.a ); }',
        transparent: true,
        depthTest: false,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.CustomBlending,
        blendSrc: THREE.SrcAlphaFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor,
        blendSrcAlpha: THREE.ZeroFactor,
        blendDstAlpha: THREE.OneFactor
      })
    );
    nappe.frustumCulled = false;
  }
  if (riz.I.length) {
    const g = forme(riz);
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
  }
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
  return { nappe, reste: out };
}

const KIND = { water: 0, ice: 1, lava: 2, swamp: 3, sea: 4 };
/**
 * Eau, glace, lave. La lumière suit les mêmes formules qu'une surface lisse, sans la chaîne complète : un reflet du ciel, l'éclat du soleil borné,
 * l'ombre. Nuages et brume se calculent aux sommets ; la mer s'étend jusqu'à l'horizon, les autres eaux s'effacent aux abords de la carte.
 */
function makeWater(W, U, rive) {
  const kind = KIND[W.kind],
    sea = kind === 4,
    wv = waveTextures(),
    [x0, x1, z0, z1] = sea ? [FIN.x0 - LOIN, FIN.x1 + LOIN, FIN.z0 - LOIN, FIN.z1 + LOIN] : [LARGE.x0, LARGE.x1, LARGE.z0, LARGE.z1],
    axe = (a, b, u, v) => [a, ...Array.from({ length: 25 }, (_, i) => u + ((v - u) * i) / 24), b],
    X = axe(x0, x1, -12, 22),
    Z = axe(z0, z1, -12, 30),
    P = [],
    I = [];
  for (const z of Z) for (const x of X) P.push(x, kind === 1 ? -0.045 : -0.1, z);
  for (let j = 0; j < Z.length - 1; j++)
    for (let i = 0; i < X.length - 1; i++) {
      const q = j * X.length + i;
      I.push(q, q + X.length, q + 1, q + 1, q + X.length, q + X.length + 1);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setIndex(I);
  const u = {
    uTime: { value: 0 },
    uDeep: { value: new THREE.Color(W.deep) },
    uMid: { value: new THREE.Color(W.mid ?? W.deep) },
    uShal: { value: new THREE.Color(W.shallow) },
    uFoam: { value: W.foam ?? 1 }
  };
  const m = new THREE.ShaderMaterial({
    name: 'eau' + kind,
    lights: true,
    fog: true,
    transparent: true,
    depthWrite: false,
    uniforms: uniformes({
      ...u,
      tRive: { value: rive },
      tNoise: U.tNoise,
      uMask: U.uMask,
      uCloud: U.uCloud,
      uT: U.uT,
      uPres: pres,
      tV0: { value: wv[0].t },
      tV1: { value: wv[1].t },
      tV2: { value: wv[2].t }
    }),
    vertexShader: `${VS}
uniform sampler2D tNoise; uniform float uCloud, uT; varying vec3 vW, vA, vO; varying vec4 vX;
void main() {
  vec3 p = position; vec4 mv = viewMatrix * vec4( p, 1. ); gl_Position = projectionMatrix * mv; vW = p; vA = ambiante( vec3( 0., 1., 0. ) ) + .31831 * eclats( mv.xyz, mat3( viewMatrix ) * vec3( 0., 1., 0. ) ); vO = versOmbre( p, vec3( 0., 1., 0. ) );
  vec2 q = p.xz * .021 + vec2( uT * .0032, uT * .0014 ), b = max( vec2( -.5 ) - p.xz, p.xz - vec2( 9.5, 17.5 ) ); vec3 v = cameraPosition - p; float d = length( v );
  vX = vec4( uCloud > 0. ? textureLod( tNoise, q, 0. ).r * .75 + textureLod( tNoise, q * 3.1 + .2, 0. ).g * .25 : 0., brume( p, - mv.z ), length( max( b, 0. ) ), 0. );
  // au ras de l'eau, l'horizon rejoint le ciel sans trait
  vX.y = max( vX.y, max( smoothstep( 70., 100., d ), smoothstep( 14., 60., d ) * smoothstep( 1.8, 5., length( v.xz ) / max( v.y, .01 ) ) ) );
}`,
    fragmentShader: `${FS}
#define KIND ${kind}
struct DirectionalLight { vec3 direction; vec3 color; };
#if NUM_DIR_LIGHTS > 0
  uniform DirectionalLight directionalLights[ NUM_DIR_LIGHTS ];
#endif
uniform samplerCube uEnv; uniform float uEnvK, uEnvL; varying vec3 vW, vA, vO; varying vec4 vX;
uniform sampler2D tRive,tNoise,tV0,tV1,tV2; uniform vec4 uMask; uniform float uTime,uFoam,uCloud,uPres; uniform vec3 uDeep,uMid,uShal;
void main() {
      vec2 p = vW.xz; vec2 rv = texture2D( tRive, clamp( ( p - uMask.xy ) * uMask.zw, .001, .999 ) ).rg; float d = ( rv.x - .5 ) * 2., far = rv.y * 6.;
      vec4 n2 = texture2D( tNoise, p * .21 + .37 ); float e = d + ( n2.b - .5 ) * .14, wR = ${[0.19, 0.26, 0.9, 0.19, 0.2][kind].toFixed(2)}, al = 1. - smoothstep( .02, .14, e ); vec3 lavaE = vec3( 0. ), wN = vec3( 0., 1., 0. );
      if ( al < .004 && d > .4 ) { gl_FragColor = vec4( 0. ); return; }
      // vagues : xy = pente, z = hauteur ; le plus petit train ne se voit que de près
      vec3 a0 = texture2D( tV0, p * ${WAVES[0]} + vec2( uTime * .010, uTime * .006 ) ).xyz, b0 = texture2D( tV1, p * ${WAVES[1]} - vec2( uTime * .014, -uTime * .009 ) ).xyz;
      vec3 sw = vec3( ( a0.xy - .50196 ) * ${wv[0].k.toFixed(5)} + ( b0.xy - .50196 ) * ${(0.6 * wv[1].k).toFixed(5)}, a0.z + .6 * b0.z + .15 );
      #if KIND == 4
        float k2 = 1.;
      #else
        float k2 = uPres;
      #endif
      if ( k2 > 0. ) { vec3 c0 = texture2D( tV2, p * ${WAVES[2]} + uTime * .02 ).xyz; sw += vec3( ( c0.xy - .50196 ) * ${(0.3 * wv[2].k).toFixed(5)}, .3 * c0.z - .15 ) * k2; }
      float h0 = sw.z, hx = sw.x, hz = sw.y, dep = ( 1. - smoothstep( -.75, .10, e ) ); vec3 c = mix( uShal, uDeep, dep );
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
          if ( far < 1.6 ) { float ca = 1. - smoothstep( .0, .09, abs( texture2D( tNoise, p * .62 + uTime * .012 ).r - n3.b ) ); c *= 1. + .28 * ca * ( 1. - smoothstep( .2, 1.6, dp ) ); }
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
      #if KIND != 4
        al *= 1. - smoothstep( 6.5, 10.5, vX.z );
      #endif
      vec3 l = c * vA, sp = vec3( 0. );
      #if KIND != 2
        c *= 1. - uCloud * .8 * smoothstep( .50, .72, vX.x );
        vec3 v = normalize( cameraPosition - vW ); float nv = clamp( dot( wN, v ), 0., 1. ), kf = dot( fogColor, vec3( .3, .59, .11 ) );
        // vue rasante : le ciel reflété reste borné par la clarté du moment, sinon l'eau devient une plaque blanche la nuit et sous la pluie
        vec3 r = textureLod( uEnv, reflect( - v, wN ), uEnvL * wR * ( 2. - wR ) ).rgb * uEnvK * ( .04 + .96 * ( 1. - wR ) * pow( 1. - nv, 5. ) ); r /= 1. + dot( r, vec3( .3, .59, .11 ) ) / ( .10 + 1.1 * kf );
        l = c * vA + r;
        #if NUM_DIR_LIGHTS > 0
          vec3 so = directionalLights[ 0 ].color, L = normalize( ( vec4( directionalLights[ 0 ].direction, 0. ) * viewMatrix ).xyz ), H = normalize( L + v ); float nl = max( 0., dot( wN, L ) ), nh = max( 0., dot( wN, H ) ), a2 = max( .0004, wR * wR * wR * wR ), dd = nh * nh * ( a2 - 1. ) + 1.;
          so *= nl * ombre( vO ); l += c * .31831 * so;
          // éclats du soleil : fins et bornés, l'eau ne doit pas devenir une nappe blanche
          #if KIND == 1
            float gl = smoothstep( .42, .66, n2.g * .4 + b.b * .6 );
          #else
            float gl = smoothstep( .50, .74, n2.g * .3 + n3.b * .7 );
          #endif
          vec3 ec = so * a2 / ( 3.14159 * dd * dd ) * .01 * .5 / max( .1, nl * nv ); l += ec / ( 1. + ec / vec3( .46, .44, .40 ) ) * gl;
        #endif
      #endif
      gl_FragColor = vec4( mix( l + lavaE, fogColor, vX.y ), al );
}`
  });
  m.userData.u = { uTime: m.uniforms.uTime };
  const M = new THREE.Mesh(g, m);
  M.receiveShadow = true;
  M.frustumCulled = false;
  M.renderOrder = 1;
  return M;
}
