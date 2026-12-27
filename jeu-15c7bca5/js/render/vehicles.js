// Véhicules et aéronefs ennemis, à taille réelle (data/scale.js) : roues et chenilles animées dans le shader, suspension, essieux posés sur la route,
// tourelles qui visent et tirent, équipages visibles, dégâts progressifs, traces et ornières durables. Détruit, l'engin éclate en morceaux selon l'arme
// (projetés, soufflés, soulevés, moitiés de camion, tourelle, vrille) et deux secondes plus tard il n'en reste rien : la route est aux suivants.
import * as THREE from '../../vendor/three.min.js';
import { vehScale } from '../data/scale.js';
import { mergeGeometries } from '../../vendor/three-addons.min.js';
import { assembly, S } from './models.js';
import { fill } from './pbr.js';
import { Batch } from './fx.js';
import { waterDist } from '../sim/map.js';
import { ENEMIES } from '../data/enemies.js';
import { WING } from '../sim/traffic.js';
import { TIMES } from '../data/themes.js';
import { LOD } from './vehlod.js';

const M4 = THREE.Matrix4,
  V3 = THREE.Vector3,
  Q = new M4(),
  M = new M4(),
  ZERO = new M4().makeScale(0, 0, 0),
  v3 = new V3(),
  a3 = new V3(),
  b3 = new V3(),
  c3 = new V3(),
  q4 = new THREE.Quaternion(),
  r4 = new THREE.Quaternion(),
  e3 = new THREE.Euler(),
  sc = new V3(),
  C = new THREE.Color();
const R = (a, b) => a + Math.random() * (b - a),
  clamp = (x, a, b) => (x < a ? a : x > b ? b : x),
  wrap = a => ((((a + Math.PI) % 6.2831853) + 6.2831853) % 6.2831853) - Math.PI,
  /** nombre entier de tirages pour une cadence donnée (x = cadence x dt) */
  many = x => Math.floor(x) + (Math.random() < x % 1 ? 1 : 0),
  BALL = new THREE.Sphere(),
  VIEW = new THREE.Frustum(),
  OA = {},
  OB = {},
  NOHOLE = [0, 0, 0, 0],
  LOB = [0, 0],
  SURF = -0.1, // surface de l'eau
  /** demi-longueur et demi-envergure des aéronefs, en cases */
  SPAN = { drone: [0.2, 0.2], uav: [0.57, 0.91], heli: [1.2, 1.05] },
  G = 6.4, // pesanteur (cases/s²), plus que l'échelle réelle : les chutes restent nerveuses, et tout est retombé avant DUREE
  DUREE = 2.05; // deux secondes après sa déflagration, un engin n'est plus sur la route (docs/V33.md)

/**
 * Manières d'éclater, selon ce qui a frappé : f souffle à plat et l vers le haut (m/s), d poussée dans le sens du coup, kind boule de feu
 */
const MORT = {
  obus: { f: 4.5, l: 13, d: 6, kind: 'he' },
  souffle: { f: 8, l: 11.5, d: 2.5 }, // bombe, missile, artillerie : à plat, tout autour
  mine: { f: 4, l: 14, d: 0, kind: 'he' },
  balles: { f: 5, l: 14, d: 1, kind: 'fuel' }, // le réservoir ou la soute
  feu: { f: 4, l: 15.5, d: 0, kind: 'fuel' },
  arc: { f: 6.5, l: 12.5, d: 0, kind: 'he' },
  chute: { f: 5.5, l: 12, d: 6, kind: 'fuel' }
};

/** comportement : souplesse de caisse (pitch, roulis), rugosité ressentie, poussière */
const RIDE = {
  jeep: { soft: 1.25, roll: 0.13, bump: 1, dust: 1.1, w: 10, z: 0.22 },
  truck: { soft: 1.05, roll: 0.13, bump: 0.75, dust: 1.35, w: 7.5, z: 0.2 },
  apc: { soft: 0.95, roll: 0.09, bump: 0.6, dust: 1.2, w: 9, z: 0.26 },
  jammer: { soft: 0.95, roll: 0.09, bump: 0.6, dust: 1.1, w: 9, z: 0.26 },
  tank: { soft: 1.15, roll: 0.07, bump: 0.42, dust: 1.45, w: 8.5, z: 0.24 },
  heavy: { soft: 1.2, roll: 0.06, bump: 0.36, dust: 1.6, w: 7.5, z: 0.24 },
  repair: { soft: 1.05, roll: 0.07, bump: 0.45, dust: 1.35, w: 8.5, z: 0.24 },
  boss: { soft: 0.7, roll: 0.05, bump: 0.22, dust: 2.4, w: 5.5, z: 0.3 }
};
/**
 * Armes de bord (tir purement visuel). k : calibre ; mz : bouches ; rng : portée (cases) ; turn : vitesse de pointage (rad/s) ;
 * n : coups par rafale ; gap : intervalle ; wait : pause ; ty : tourelle qui porte l'arme ; fix : arme de fuselage ; kick : recul de caisse
 */
const HIT = /cannon|rail|missile|javelin|mortar|mlrs|mine|strike|cruise|a10|ac130|drone/, // projectile lourd ou explosif
  HUGE = /strike|cruise|ac130|mlrs/, // charges qui pulvérisent
  PIERCE = /cannon|rail|javelin|a10/; // flèches et charges creuses : percent le blindage
const GUNS = {
  jeep: [{ k: 'mg', mz: ['muzzle0'], rng: 3.8, turn: 5, n: [5, 10], gap: 0.085, wait: [1.1, 2.6], ty: 0, kick: 0.05, rec: 0.05 }],
  truck: [
    { k: 'mg', mz: ['muzzle0'], rng: 3.8, turn: 4, n: [5, 10], gap: 0.09, wait: [1.4, 3], ty: 0, kick: 0.02, rec: 0.03 },
    // les passagers tirent par-dessus les ridelles
    { k: 'rifle', mz: [2, 7, 4, 9, 3, 8, 5, 10].map(i => 'eject' + i), rng: 3.4, fix: 4, n: [3, 7], gap: 0.13, wait: [0.6, 2] }
  ],
  apc: [{ k: 'mg', mz: ['muzzle0'], rng: 4.2, turn: 2.6, n: [4, 8], gap: 0.12, wait: [1.6, 3.4], ty: 0, kick: 0.09, rec: 0.14 }],
  tank: [{ k: 'cannon', mz: ['muzzle0'], rng: 5, turn: 1.25, n: [1, 1], gap: 1, wait: [5, 8], ty: 0, kick: 1, rec: 0.62 }],
  heavy: [{ k: 'cannon', mz: ['muzzle0'], rng: 5.4, turn: 1, n: [1, 1], gap: 1, wait: [5, 8], ty: 0, kick: 0.95, rec: 0.75 }],
  heli: [{ k: 'mg', mz: ['muzzle2'], rng: 4.4, fix: 0.75, n: [6, 12], gap: 0.075, wait: [1.6, 3.2] }],
  boss_tank: [
    { k: 'cannon', mz: ['muzzle0', 'muzzle1'], rng: 6, turn: 0.8, n: [2, 2], gap: 0.42, wait: [3.6, 5.5], ty: 0, kick: 0.6, rec: 0.9 },
    { k: 'mg', mz: ['muzzle2', 'muzzle3'], rng: 4.5, ty: 0, n: [6, 12], gap: 0.09, wait: [1.5, 3] }
  ],
  boss_train: [
    { k: 'cannon', mz: ['muzzle0', 'muzzle1'], rng: 6, turn: 0.8, n: [2, 2], gap: 0.35, wait: [4, 6], ty: 0, kick: 0.5, rec: 0.8 },
    { k: 'mg', mz: ['muzzle2'], rng: 5, turn: 2.4, n: [8, 16], gap: 0.07, wait: [1.4, 2.8], ty: 1 },
    { k: 'mg', mz: ['muzzle3', 'muzzle4'], rng: 5, turn: 1.4, n: [4, 6], gap: 0.2, wait: [4, 7], ty: 2 }
  ],
  boss_heli: [{ k: 'mg', mz: ['muzzle0', 'muzzle1'], rng: 5.5, turn: 2.4, n: [8, 18], gap: 0.06, wait: [1.2, 2.6], ty: 0 }]
};

/** phares : demi-écart et hauteur (m) */
const LAMP = {
  jeep: [0.72, 0.95],
  truck: [0.92, 1.05],
  apc: [1.05, 1.4],
  jammer: [1.05, 1.4],
  tank: [1.25, 1.2],
  heavy: [1.35, 1.25],
  repair: [1.15, 1.2],
  boss: [1.7, 1.5]
};
/** compartiment moteur à l'avant */
const ENGINE = { jeep: [0, 1.15, 1.6], truck: [0, 1.75, 2.6] };

// ================================================================== analyse des modèles
/** listes d'index de vehlod.js : écarts successifs, en octets de 7 bits, le tout en base64 */
function words(s) {
  const b = atob(s),
    o = [];
  let l = 0;
  for (let i = 0; i < b.length;) {
    let d = 0,
      k = 0,
      c;
    do {
      c = b.charCodeAt(i++);
      d |= (c & 127) << k;
      k += 7;
    } while (c > 127);
    o.push((l += d & 1 ? -((d + 1) >> 1) : d >> 1));
  }
  return o;
}
/** composantes connexes d'une géométrie (sommets soudés par position) : boîtes et listes de sommets */
function islands(geo) {
  const p = geo.attributes.position,
    n = p.count,
    par = new Int32Array(n),
    ix = geo.index.array,
    at = new Map();
  for (let i = 0; i < n; i++) par[i] = i;
  const f = i => {
    while (par[i] !== i) i = par[i] = par[par[i]];
    return i;
  };
  for (let i = 0; i < n; i++) {
    const k = ((Math.round(p.getX(i) * 1e3) + 2e4) * 4e4 + Math.round(p.getY(i) * 1e3) + 2e4) * 4e4 + Math.round(p.getZ(i) * 1e3) + 2e4,
      o = at.get(k);
    if (o === undefined) at.set(k, i);
    else par[f(i)] = f(o);
  }
  for (let i = 0; i < ix.length; i += 3) {
    par[f(ix[i])] = f(ix[i + 1]);
    par[f(ix[i + 1])] = f(ix[i + 2]);
  }
  const L = new Map();
  for (let i = 0; i < n; i++) {
    const r = f(i);
    let c = L.get(r);
    if (!c) L.set(r, (c = { v: [], x0: 1e9, y0: 1e9, z0: 1e9, x1: -1e9, y1: -1e9, z1: -1e9 }));
    const x = p.getX(i),
      y = p.getY(i),
      z = p.getZ(i);
    c.v.push(i);
    c.x0 = Math.min(c.x0, x);
    c.x1 = Math.max(c.x1, x);
    c.y0 = Math.min(c.y0, y);
    c.y1 = Math.max(c.y1, y);
    c.z0 = Math.min(c.z0, z);
    c.z1 = Math.max(c.z1, z);
  }
  for (const c of L.values()) {
    c.x = (c.x0 + c.x1) / 2;
    c.y = (c.y0 + c.y1) / 2;
    c.z = (c.z0 + c.z1) / 2;
    c.sx = c.x1 - c.x0;
    c.sy = c.y1 - c.y0;
    c.sz = c.z1 - c.z0;
  }
  return [...L.values()];
}
/** boîte de la masse principale (sans antennes ni canons fins) */
function bulk(L) {
  const b = { x0: 1e9, y0: 1e9, z0: 1e9, x1: -1e9, y1: -1e9, z1: -1e9 };
  for (const c of L) {
    const d = [c.sx, c.sy, c.sz].sort((a, q) => a - q);
    if (d[0] < 0.08 || d[1] < 0.3) continue;
    for (const k of ['x0', 'y0', 'z0']) b[k] = Math.min(b[k], c[k]);
    for (const k of ['x1', 'y1', 'z1']) b[k] = Math.max(b[k], c[k]);
  }
  return b.x0 > 1e8 ? null : b;
}
/**
 * Pose sur chaque sommet l'attribut aW lu par le shader :
 *   w > 0 : roue, (x,y,z) = centre, rayon = w mod 10, w div 10 = part de braquage (0 à 9) ;
 *   w = 0 : caisse suspendue, (x,y,z) = centre et forme du morceau (voir morceler) ; -50 < w < 0 : maillon de chenille, (x,y) = déplacement (y,z) jusqu'au maillon suivant, -w = pas ;
 *   -95, -96 : homme d'équipage (pièce rigide, caisse), x = numéro ; il disparaît quand il a sauté ;
 *   -97 : bande de chenille (non suspendue), morceau de même ; -98 : tube de canon qui recule ou s'abaisse (xyz : tourillon) ; -99 : pièce rigide ; -100 : rotor.
 * crew : positions des hommes (points « eject » du modèle) dans le repère de la pièce.
 */
function rig(geo, body, ground, muzzle, rotor, crew, lod) {
  if (geo.userData.rig) return geo.userData.rig;
  const p = geo.attributes.position,
    A = new Float32Array(p.count * 4),
    L = islands(geo),
    out = { aW: new THREE.BufferAttribute(A, 4), wheels: [], belts: [], box: bulk(L) },
    put = (c, x, y, z, w) => {
      for (const i of c.v) A.set([x, y, z, w], i * 4);
      c.used = true;
    };
  if (!body) for (let i = 0; i < p.count; i++) A[i * 4 + 3] = rotor ? -100 : -99;
  if (crew.length) {
    const reach = crew.length > 4 ? 0.54 : 0.42;
    for (const c of L) {
      const d = [c.sx, c.sy, c.sz].sort((a, q) => a - q);
      if (d[2] > 0.95 || (d[0] < 0.09 && d[1] > 0.4)) continue; // banc, trappe
      let b = null,
        m = reach;
      for (const o of crew) {
        const l = Math.hypot(c.x - o.x, c.z - o.z);
        if (l < m && Math.abs(c.y - o.y) < 1.2) {
          m = l;
          b = o;
        }
      }
      if (b) put(c, b.i + 1, 0, 0, body ? -96 : -95);
    }
  }
  if (body && ground) {
    // --- roues, barbotins, galets : ronds dans le plan YZ, près du sol, symétriques
    const round = c => {
      const d = Math.max(c.sy, c.sz);
      if (d < 0.28 || d > 1.7 || Math.abs(c.sy - c.sz) > 0.13 * d || c.sx > d * 1.15 || Math.abs(c.x) < 0.35 || c.y0 > 0.62 || c.v.length < 30)
        return null;
      let best = null;
      for (const cy of [c.y, c.y1 - c.sz / 2, c.y0 + c.sz / 2]) {
        // une roue écrasée au sol ou cachée en partie : on garde le centre qui l'arrondit le mieux
        let m = 0;
        for (const i of c.v) m = Math.max(m, Math.hypot(p.getY(i) - cy, p.getZ(i) - c.z));
        if (!best || m < best.r - 0.004) best = { y: cy, r: m };
      }
      return best.r < 0.57 * d ? { x: c.x, y: best.y, z: c.z, r: d / 2, sx: c.sx, c } : null;
    };
    const W = L.map(round).filter(Boolean);
    out.wheels = W.filter(a => W.some(b => Math.abs(a.x + b.x) < 0.06 && Math.abs(a.z - b.z) < 0.06));
    // --- bandes de chenille et maillons
    out.belts = L.filter(c => c.sz > 3 && c.sx > 0.3 && c.sx < 1.3 && Math.abs(c.x) > 0.7 && c.y0 < 0.12 && c.sy > 0.7 && c.sy < 1.6);
    for (const b of out.belts) {
      put(b, 0, 0, 0, -97);
      const K = new Map();
      for (const c of L) {
        if (c.used || c.v.length > 44 || c.sx < b.sx * 0.38 || Math.min(c.sy, c.sz) > 0.24 || Math.max(c.sy, c.sz) > 0.36) continue;
        if (c.x0 < b.x0 - 0.12 || c.x1 > b.x1 + 0.12 || c.y0 < b.y0 - 0.12 || c.y1 > b.y1 + 0.14 || c.z0 < b.z0 - 0.14 || c.z1 > b.z1 + 0.14)
          continue;
        const k = Math.round(c.x * 8);
        if (!K.has(k)) K.set(k, []);
        K.get(k).push(c);
      }
      for (const l of K.values()) {
        if (l.length < 6) continue;
        l.sort((c, d) => Math.atan2(d.y - b.y, d.z - b.z) - Math.atan2(c.y - b.y, c.z - b.z)); // sens de défilement en marche avant
        // orientation de chaque patin : axe principal dans le plan YZ
        for (const c of l) {
          let yy = 0,
            zz = 0,
            yz = 0;
          for (const i of c.v) {
            const y = p.getY(i) - c.y,
              z = p.getZ(i) - c.z;
            yy += y * y;
            zz += z * z;
            yz += y * z;
          }
          c.a = 0.5 * Math.atan2(2 * yz, zz - yy);
        }
        const gaps = l.map((c, i) => Math.hypot(l[(i + 1) % l.length].y - c.y, l[(i + 1) % l.length].z - c.z)),
          pitch = [...gaps].sort((a, d) => a - d)[gaps.length >> 1];
        let last = null;
        l.forEach((c, i) => {
          const d = l[(i + 1) % l.length];
          let m = { y: d.y - c.y, z: d.z - c.z, a: ((d.a - c.a + 4.712389) % Math.PI) - Math.PI / 2 };
          if (gaps[i] > pitch * 1.7) m = last || { y: 0, z: 0, a: 0 }; // le maillon suivant est caché sous la caisse
          last = m;
          const co = Math.cos(m.a),
            si = Math.sin(m.a);
          for (const v of c.v) {
            const y = p.getY(v) - c.y,
              z = p.getZ(v) - c.z;
            A.set([si * z + co * y - y + m.y, co * z - si * y - z + m.z, 0, -pitch], v * 4);
          }
          c.used = true;
        });
      }
    }
    // --- pose des roues ; braquage des essieux avant des engins à roues
    const Z = [...new Set(out.wheels.map(w => Math.round(w.z * 4) / 4))].sort((a, b) => b - a);
    const n = Z.length,
      steer = z => {
        if (out.belts.length || body === 2) return 0; // seuls les essieux de la cabine braquent
        const i = Z.indexOf(Math.round(z * 4) / 4);
        return i === 0 ? 9 : n >= 4 && i === 1 ? 6 : n >= 7 && i === 2 ? 3 : 0;
      };
    for (const w of out.wheels) {
      const k = w.r + 10 * steer(w.z);
      put(w.c, w.x, w.y, w.z, k);
      // moyeux et boulons : petites pièces contenues dans le cylindre de la roue
      for (const c of L) {
        if (c.used || c.x0 < w.x - w.sx / 2 - 0.14 || c.x1 > w.x + w.sx / 2 + 0.14) continue;
        const a = Math.max(Math.abs(c.y0 - w.y), Math.abs(c.y1 - w.y)),
          b = Math.max(Math.abs(c.z0 - w.z), Math.abs(c.z1 - w.z));
        if (Math.hypot(a, b) < w.r * 1.02) put(c, w.x, w.y, w.z, k);
      }
    }
  }
  if (muzzle) {
    // --- tube du canon : pièces coaxiales à la bouche ; seul le tube recule
    const near = c => Math.abs(c.x - muzzle.x) < 0.2 && Math.abs(c.y - muzzle.y) < 0.2 && c.sx < 0.55 && c.sy < 0.55 && c.z1 < muzzle.z + 0.3,
      m = L.filter(near).reduce((a, c) => (!a || c.sz > a.sz ? c : a), null);
    if (m && m.sz > 1.2) for (const c of L) if (near(c) && c.z0 > m.z0 - 0.03) put(c, 0, m.y, m.z0, -98);
  }
  // --- niveau de détail : grandes pièces d'abord dans l'index ; vues de loin, les petites (moins de 2 pixels) ne sont plus dessinées,
  // et les moyennes ne portent plus d'ombre
  const ix = [...geo.index.array],
    small = new Uint8Array(p.count),
    area = L.map(c => {
      const d = [c.sx, c.sy, c.sz].sort((a, q) => q - a);
      return d[0] * d[1];
    }),
    mid = Math.min(0.5, 0.2 * Math.max(...area));
  L.forEach((c, k) => {
    const s = area[k] < 0.07 ? 2 : area[k] < mid ? 1 : 0;
    if (s) for (const i of c.v) small[i] = s;
  });
  // maillage lointain calculé d'avance (vehlod.js), rangé à la suite dans le même index ; il ne vaut que pour ce modèle précis
  const N = [0, 1, 2].map(s => ix.filter((_, i) => small[ix[i - (i % 3)]] === s));
  if (lod && lod.n === p.count) N.push(words(lod.far), words(lod.sh));
  if (body) morceler(geo, A, L, N, out);
  const o = new (out.aW.count > 65535 ? Uint32Array : Uint16Array)(N.reduce((a, l) => a + l.length, 0)),
    at = N.map(() => 0);
  N.forEach((l, i) => {
    at[i + 1] = at[i] + l.length;
    o.set(l, at[i]);
  });
  out.n = at[3];
  out.sh = [at[4] || 0, N[4] ? N[4].length : at[1]];
  out.far = [N[3] ? at[3] : 0, N[3] ? N[3].length : at[2]];
  out.index = new THREE.BufferAttribute(o, 1);
  return (geo.userData.rig = out);
}
/** les trois axes de coupe, en biais pour que les cassures ne soient pas d'équerre */
const BIAIS = [
  [1, 0.12, 0.2],
  [-0.1, 1, 0.16],
  [0.3, -0.24, 1]
];
/**
 * Prépare l'éclatement : la caisse est répartie en morceaux d'un mètre et demi environ, chacun avec tout ce qu'il porte, et les grandes tôles sont coupées
 * à leurs frontières. Rien ne se voit tant que l'engin est entier. Le centre du morceau va dans aW.xyz : x + 20 x épaisseur (pas de 8 cm) et
 * y + 20 x axe mince (0 : couché, 1 : de flanc, 2 : de face, 3 : massif). N : listes de triangles, refaites sur place ; out.gros : les plus gros morceaux.
 */
function morceler(geo, A, L, N, out) {
  const P = ['position', 'normal', 'uv'].map(k => geo.attributes[k]),
    n0 = P[0].count,
    V = [],
    W = [],
    B = [1e9, -1e9, 1e9, -1e9, 1e9, -1e9],
    ile = new Int32Array(n0).fill(-1),
    M = new Map(),
    U = new Map(),
    le = (v, k) => BIAIS[k][0] * v[0] + BIAIS[k][1] * v[1] + BIAIS[k][2] * v[2];
  for (let i = 0; i < n0; i++)
    V.push([P[0].getX(i), P[0].getY(i), P[0].getZ(i), P[1].getX(i), P[1].getY(i), P[1].getZ(i), P[2].getX(i), P[2].getY(i)]);
  L.forEach((c, k) => {
    const w = A[c.v[0] * 4 + 3];
    if (w && w !== -97) return; // roues, maillons et hommes ont leur propre sort
    for (const i of c.v) {
      ile[i] = k;
      for (let a = 0; a < 3; a++) {
        const q = le(V[i], a);
        B[a * 2] = Math.min(B[a * 2], q);
        B[a * 2 + 1] = Math.max(B[a * 2 + 1], q);
      }
    }
  });
  const cote = 0.55 * Math.sqrt(Math.max(1, B[5] - B[4])),
    n = [0, 1, 2].map(a => Math.max(1, Math.round((B[a * 2 + 1] - B[a * 2]) / cote))),
    pas = n.map((m, a) => (B[a * 2 + 1] - B[a * 2]) / m || 1),
    rang = (v, a) => clamp(Math.floor((le(v, a) - B[a * 2]) / pas[a]), 0, n[a] - 1),
    casier = v => rang(v, 0) + n[0] * (rang(v, 1) + n[1] * rang(v, 2));
  L.forEach((c, k) => {
    const [, l, d] = [c.sx, c.sy, c.sz].sort((a, b) => a - b),
      h = Math.abs(Math.sin(c.x * 91.7 + c.y * 47.3 + c.z * 23.9));
    // seules les grandes tôles sont coupées, et seulement dans leur longueur : chaque coupe ajoute des triangles à l'engin vivant
    c.coupe = l > 0.4 && d > Math.max(3, cote * 1.8) && [c.sx, c.sy, c.sz].map(q => q > cote * 1.6);
    // une porte, une caisse, une roue de secours sur trois part de son côté
    c.id = d > 0.4 && h < 0.35 ? 1e4 + k : casier([c.x, c.y, c.z]);
  });
  /** sommet v dans le morceau m ; les sommets d'origine gardent leur rang au premier usage */
  const pris = new Int32Array(n0).fill(-1),
    range = (v, m, w) => {
      let i = v;
      if (typeof v === 'number') {
        if (pris[v] < 0 || pris[v] === m) pris[v] = m;
        else {
          const k = v * 65536 + m;
          i = U.get(k);
          if (i === undefined) U.set(k, (i = V.push(V[v]) - 1));
        }
      } else i = V.push(v) - 1;
      W[i] = [m, w];
      return i;
    };
  N.forEach((l, no) => {
    const o = [],
      pose = (T, m, w) => {
        for (const v of T) o.push(range(v, m, w));
        // encombrement et surface du morceau
        let c = M.get(m);
        if (!c) M.set(m, (c = { a: [1e9, 1e9, 1e9], b: [-1e9, -1e9, -1e9], s: 0 }));
        const Q = T.map(v => (typeof v === 'number' ? V[v] : v));
        for (const v of Q)
          for (let k = 0; k < 3; k++) {
            c.a[k] = Math.min(c.a[k], v[k]);
            c.b[k] = Math.max(c.b[k], v[k]);
          }
        const [e, f, g] = Q;
        if (no < 3)
          c.s += a3
            .set(f[0] - e[0], f[1] - e[1], f[2] - e[2])
            .cross(b3.set(g[0] - e[0], g[1] - e[1], g[2] - e[2]))
            .length();
      };
    for (let i = 0; i < l.length; i += 3) {
      const T = [l[i], l[i + 1], l[i + 2]],
        c = L[ile[T[0]]];
      if (!c) {
        o.push(...T);
        continue;
      }
      const w = A[T[0] * 4 + 3];
      if (!c.coupe) {
        pose(T, c.id, w);
        continue;
      }
      const milieu = f => casier([0, 1, 2].map(k => f.reduce((a, v) => a + v[k], 0) / f.length));
      if (no > 3) {
        pose(T, milieu(T.map(v => V[v])), w); // l'ombre se passe de coupes
        continue;
      }
      // coupe du triangle aux frontières des casiers, axe par axe
      let F = [T.map(v => V[v])];
      const src = new Map(T.map(v => [V[v], v]));
      for (let a = 0; a < 3; a++)
        for (let k = 1; c.coupe[a] && k < n[a]; k++) {
          const q = B[a * 2] + k * pas[a],
            G = [];
          for (const f of F) {
            const D = f.map(v => le(v, a) - q);
            if (Math.min(...D) > -0.02 || Math.max(...D) < 0.02) {
              G.push(f);
              continue;
            }
            const S = [[], []];
            f.forEach((v, j) => {
              const u = f[(j + 1) % f.length],
                d = D[j],
                e = D[(j + 1) % f.length];
              if (d <= 0) S[0].push(v);
              if (d >= 0) S[1].push(v);
              if (d * e < 0) {
                const x = v.map((c, k) => c + ((u[k] - c) * d) / (d - e));
                S[0].push(x);
                S[1].push(x);
              }
            });
            G.push(...S.filter(q => q.length > 2));
          }
          F = G;
        }
      for (const f of F) {
        const m = milieu(f),
          R = f.map(v => src.get(v) ?? v);
        for (let j = 2; j < R.length; j++) pose([R[0], R[j - 1], R[j]], m, w);
      }
    }
    N[no] = o;
  });
  // forme et centre de chaque morceau, rangés sur ses sommets
  for (const c of M.values()) {
    const d = c.a.map((v, k) => c.b[k] - v),
      t = [...d].sort((a, b) => a - b);
    c.c = c.a.map((v, k) => (v + c.b[k]) / 2);
    c.e = clamp(Math.round((t[0] / 2 - 0.06) / 0.08), 0, 7);
    c.axe = t[0] < 0.55 * t[1] ? [1, 0, 2][d.indexOf(t[0])] : d[1] > 1.8 * t[1] ? 1 : 3; // une perche dressée se couche elle aussi
  }
  const at = [3, 3, 2].map(k => new Float32Array(V.length * k)),
    w = new Float32Array(V.length * 4);
  w.set(A);
  V.forEach((v, i) => {
    at[0].set(v.slice(0, 3), i * 3);
    at[1].set(v.slice(3, 6), i * 3);
    at[2].set(v.slice(6), i * 2);
    const c = W[i] && M.get(W[i][0]);
    if (c) w.set([c.c[0] + 20 * c.e, c.c[1] + 20 * c.axe, c.c[2], W[i][1]], i * 4);
  });
  out.attrs = {};
  ['position', 'normal', 'uv'].forEach((k, i) => (out.attrs[k] = new THREE.BufferAttribute(at[i], i === 2 ? 2 : 3)));
  out.aW = new THREE.BufferAttribute(w, 4);
  out.gros = [...M.values()]
    .sort((a, b) => b.s - a.s)
    .slice(0, 9)
    .map(c => ({ x: c.c[0], y: c.c[1], z: c.c[2], e: 0.06 + 0.08 * c.e }));
}

// ================================================================== matériau
/**
 * Attributs par véhicule : iI (distance, braquage, tangage, roulis), iJ (pilonnement, suie, braises, graine), iK (coupe, tôle froissée, recul ou, négatif, tube abaissé en rad),
 * iL (équipage parti, de combien l'ombre d'un aéronef est abaissée, métal en fusion au bord du trou), iH (trou : centre, rayon en m).
 * Engin qui éclate (iK.y > 1), en mètres et dans son repère : iI (temps, souffle à plat, poussée x et z), iJ.x (vers le haut), iK.x (coupé en deux en ce z), iK.z (hauteur du sol),
 * iL.yz (pente du sol à droite et à gauche), iH (verticale, bande à dégager + 10 x côté imposé, 30 + place entre deux parois). Tout est calculé ici : ni objet ni calcul de plus par morceau.
 */
const VERT = `attribute vec4 aW, iI, iJ, iH; attribute vec3 iK, iL;
  // un morceau monte, tourne, retombe sur le bas-côté, rebondit, se couche puis s'enfonce ; vol() fait le même calcul pour les flammes qui le suivent
  void vhE( inout vec3 p, inout vec3 n ) {
    float w = aW.w, t = iI.x, th = .16, ax = 1.; vec3 c = aW.xyz, u = iH.xyz;
    if ( w < 0. && w > -96.5 ) { p = vec3( 0. ); return; }
    if ( w <= 0. ) { vec2 k = floor( ( c.xy + 10. ) * .05 ); c.xy -= 20. * k; th = .06 + .08 * k.x; ax = k.y; }
    #define VHR fract( c * vec3( 7.13, 11.7, 5.31 ) + c.yzx * vec3( 3.7, 6.1, 9.7 ) + iJ.w * vec3( 31., 17., 43. ) )
    vec3 r = VHR; float fond = ( ax > 2.5 ? 3.2 : 2. ) * th + .3, te = .34; // assez profond pour que rien ne dépasse quand il cesse d'être dessiné
    if ( iK.x != 0. && r.y < .62 ) { c = vec3( 0., 1.1, iK.x + ( c.z > iK.x ? 1.7 : -1.8 ) ); r = VHR; th = .6; ax = 3.; fond = 4.; te = .44; }
    float h = dot( c, u ) - iK.z, vy = iJ.x * ( .55 + .45 * r.z ) * ( .72 + .28 * clamp( h * .5, 0., 1. ) ), t1 = ( vy + sqrt( vy * vy + 50. * max( 0., h - th ) ) ) * .04;
    vec3 o = c - u * dot( c, u ), v = o / ( length( o ) + .7 ) * iI.y * ( .5 + .9 * r.x ) + vec3( iI.z, 0., iI.w ) * ( .3 + r.y );
    v -= u * dot( v, u );
    float X = c.x + v.x * t1, cote = floor( iH.w * .1 ), S = iH.w - 10. * cote, sol = 0.;
    if ( S > 0. ) {
      if ( cote > 2. ) X = clamp( X, - S, S );
      else if ( S += 1.6 * th, cote > 0. ) X = ( cote > 1. ? -1. : 1. ) * max( abs( X ), S * ( 1. + .6 * r.y ) );
      else if ( abs( X ) < S && r.x + th > .25 ) X = ( X < 0. ? -S : S ) * ( 1. + .5 * r.y );
      sol = X > 0. ? X * iL.y : -X * iL.z;
      t1 = ( vy + sqrt( vy * vy + 50. * max( 0., h - th - sol ) ) ) * .04;
      v.x = ( X - c.x ) / t1;
    }
    float b = t - t1, vb = .3 * ( 25. * t1 - vy ), t2 = vb * .08, T = max( t1 + .5 * t2 + .36, 1.45 + .4 * r.y );
    if ( t > T ) { p = vec3( 0. ); return; }
    float H = b < 0. ? h + vy * t - 12.5 * t * t : th + sol + ( b < t2 ? vb * b - 12.5 * b * b : 0. ),
      q = min( 1., t / ( t1 + t2 ) ), a = ( ax > .5 && ax < 2.5 ? 1.5708 : 0. ) + 3.14159 * floor( 1. + 2.6 * r.z ), y = ( r.x - .5 ) * 7. * q;
    a *= q * ( r.y > .5 ? 1. : -1. );
    vec3 d = p - c; vec2 A = vec2( cos( a ), sin( a ) ), Y = vec2( cos( y ), sin( y ) );
    if ( ax == 1. || ax != 2. && r.x > .5 ) { d.xy = vec2( A.x * d.x - A.y * d.y, A.y * d.x + A.x * d.y ); n.xy = vec2( A.x * n.x - A.y * n.y, A.y * n.x + A.x * n.y ); }
    else { d.yz = vec2( A.x * d.y - A.y * d.z, A.y * d.y + A.x * d.z ); n.yz = vec2( A.x * n.y - A.y * n.z, A.y * n.y + A.x * n.z ); }
    d.xz = vec2( Y.x * d.x + Y.y * d.z, Y.x * d.z - Y.y * d.x ); n.xz = vec2( Y.x * n.x + Y.y * n.z, Y.x * n.z - Y.y * n.x );
    // il se couche sur le sol, et non dans le repère d'une caisse qui a sauté penchée
    vec3 s = normalize( mix( vec3( 0., 1., 0. ), u.y < 0. ? - u : u, q ) ), k = vec3( s.z, 0., - s.x );
    d = d * s.y + cross( k, d ) + k * dot( k, d ) / ( 1. + s.y ); n = n * s.y + cross( k, n ) + k * dot( k, n ) / ( 1. + s.y );
    p = c + d + v * ( b < 0. ? t : t1 + .4 * min( b, t2 ) ) + u * ( H - h - smoothstep( T - te, T, t ) * fond );
  }
  void vh( inout vec3 p, inout vec3 n ) {
    float w = aW.w;
    if ( iK.y > 1. && w > -97.5 ) { p += sin( p.yzx * 2.1 + iJ.w * 23. ) * .07; vhE( p, n ); return; }
    if ( w < -94.5 && w > -96.5 ) { if ( iL.x > 0. && fract( aW.x * .618 + iJ.w * 7. ) < iL.x ) { p = vec3( 0. ); return; } if ( w < -95.5 ) w = 0.; }
    if ( w > 0. ) {
      float k = floor( w * .1 ), r = w - 10. * k, a = iI.x / r, c = cos( a ), s = sin( a ); vec3 q = p - aW.xyz;
      q = vec3( q.x, c * q.y - s * q.z, s * q.y + c * q.z ); n = vec3( n.x, c * n.y - s * n.z, s * n.y + c * n.z );
      if ( k > 0. ) { a = iI.y * k / 9.; c = cos( a ); s = sin( a ); q = vec3( c * q.x + s * q.z, q.y, c * q.z - s * q.x ); n = vec3( c * n.x + s * n.z, n.y, c * n.z - s * n.x ); }
      // boss à l'agonie : pneus à plat
      if ( iK.y > 0. && r > .3 ) { float m = min( 1., 1.1 - .42 * fract( sin( dot( aW.xz, vec2( 12.9898, 78.233 ) ) + iJ.w * 40. ) * 43758.5453 ) ); q.y = max( q.y, - r * m ) - r * ( 1. - m ); q.x *= 1. + .35 * ( 1. - m ); }
      p = aW.xyz + q;
    } else if ( w == 0. ) {
      vec3 o = vec3( iI.z, 0., iI.w ); p += cross( o, p - vec3( 0., .6, 0. ) ); p.y += iJ.x; n += cross( o, n );
    } else if ( w > -50. ) p.yz += aW.xy * fract( iI.x / -w );
    else if ( w > -98.5 && w < -97.5 && iK.y < 1. ) {
      if ( iK.z < 0. ) { float c = cos( iK.z ), s = - sin( iK.z ); vec2 q = p.yz - aW.yz; p.yz = aW.yz + vec2( c * q.x - s * q.y, s * q.x + c * q.y ); n.yz = vec2( c * n.y - s * n.z, s * n.y + c * n.z ); }
      else p.z -= iK.z;
    }
    if ( iK.y > 0. && iK.y < 1. && w > -98.5 && w < .001 && w != -98. ) p += sin( p.yzx * 2.1 + iJ.w * 23. + 1.7 * sin( p.zxy * 3.7 + iJ.w * 11. ) ) * iK.y;
  }`;
/** ajoute roues, suspension, trous, suie et braises au matériau PBR du modèle (à la suite de patchPBR) */
function patch(mat) {
  if (mat.userData.vh) return;
  const f = mat.onBeforeCompile,
    key = mat.customProgramCacheKey;
  // une caisse trouée laisse voir l'intérieur des tôles d'en face
  mat.side = THREE.DoubleSide;
  mat.shadowSide = THREE.BackSide;
  mat.onBeforeCompile = function (sh, r) {
    f && f.call(this, sh, r);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec4 vJ, vO, vH; varying float vL;\n' + VERT)
      .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nvec3 vhP = position; vh( vhP, objectNormal );')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        transformed = vhP; vO = vec4( position, aW.w < -99.5 && iK.y < 1. ? iK.z : aW.w < -94.5 && aW.w > -96.5 ? -1. : 0. ); vJ = vec4( iJ.yzw, iK.y ); vL = iL.z; vH = vec4( position - iH.xyz, iK.y < 1. && aW.w > -97.5 && aW.w != -95. ? iH.w : 0. );`
      );
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec4 vJ, vO, vH; varying float vL; float vhS = 0., vhN = .5, vhR = 0.;
        float vhA( vec3 p ) { p = fract( p * .3183099 + .1 ); p *= 17.; return fract( p.x * p.y * p.z * ( p.x + p.y + p.z ) ); }
        float vhV( vec3 x ) { vec3 i = floor( x ), f = fract( x ); f = f * f * ( 3. - 2. * f );
          return mix( mix( mix( vhA( i ), vhA( i + vec3( 1., 0., 0. ) ), f.x ), mix( vhA( i + vec3( 0., 1., 0. ) ), vhA( i + vec3( 1., 1., 0. ) ), f.x ), f.y ),
            mix( mix( vhA( i + vec3( 0., 0., 1. ) ), vhA( i + vec3( 1., 0., 1. ) ), f.x ), mix( vhA( i + vec3( 0., 1., 1. ) ), vhA( i + vec3( 1. ) ), f.x ), f.y ), f.z ); }`
      )
      .replace(
        '#include <alphamap_fragment>',
        `#include <alphamap_fragment>
        // pales en rotation : trame à demi transparente, le disque flou fait le reste
        if ( vO.w > .5 && dot( vO.xyz, vO.xyz ) > .12 && ( vO.w > .75 || mod( floor( gl_FragCoord.x ) + floor( gl_FragCoord.y ), 2. ) > .5 ) ) discard;
        // équipage et passagers : même drap et même clarté que l'infanterie à pied
        if ( vO.w < -.5 ) diffuseColor.rgb = diffuseColor.rgb * 1.5 + uTint * .13;
        // caisse éventrée ou percée : bords déchiquetés
        if ( vH.w > .01 ) { float d = length( vH.xyz ) / vH.w + ( vhV( vO.xyz * 2.3 + vJ.z * 17. ) * .62 + vhV( vO.xyz * 7.1 ) * .38 - .5 ) * 1.05; if ( d < .72 ) discard; vhR = 1. - smoothstep( .74, 1.45, d ); }
        if ( vJ.x > .004 ) {
          vec3 q = vO.xyz + vJ.z * 31.; vhN = vhV( q * 1.5 ) * .62 + vhV( q * 5.1 ) * .38;
          vhS = smoothstep( .8 - vJ.x * .92, 1.02 - vJ.x * .8, vhN );
          // impacts : trou noir cerclé de métal à nu
          vec3 g = q * 2.6, ic = floor( g ); float h = vhA( ic );
          if ( h < vJ.x * .55 ) { float d = length( g - ic - .3 - .4 * vec3( fract( h * 71. ), fract( h * 173. ), fract( h * 311. ) ) ); d += ( vhV( q * 11. ) - .5 ) * .14; diffuseColor.rgb = mix( diffuseColor.rgb, vec3( .3, .29, .27 ), ( 1. - smoothstep( .24, .29, d ) ) * .55 * step( vJ.w, .001 ) ); vhS = max( vhS, ( 1. - smoothstep( .15, .24, d ) ) ); }
          vhS = max( vhS, vhR ); float a = vhV( q * 5.7 ) * .7 + vhN * .4;
          vec3 burnt = mix( vec3( .014, .013, .012 ), vec3( .062, .04, .029 ), smoothstep( .4, .85, a ) * step( .001, vJ.w ) );
          diffuseColor.rgb = mix( diffuseColor.rgb, burnt, vhS * .94 );
        }
        if ( ! gl_FrontFacing ) { vhS = 1.; diffuseColor.rgb = vec3( .011, .010, .009 ); }`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        roughnessFactor = mix( roughnessFactor, .92, vhS ); metalnessFactor *= 1. - vhS * .85;
        // dessous de caisse d'un morceau retourné : l'occlusion cuite dans la texture le laisserait tout noir en plein jour
        if ( vJ.w > 0. ) totalEmissiveRadiance += diffuseColor.rgb * vhS * .4 * ( 1. - smoothstep( .5, 1.2, vO.y ) );
        if ( vJ.y > .01 ) {
          // engin qui éclate : le métal rougit par larges plages, du rouge sombre à l'orangé ; sinon des braises éparses
          float q = vhV( vO.xyz * ( vJ.w > 1. ? 1.4 : 7. ) + vJ.z * 11. ), h = vJ.y * smoothstep( .52, 1.05, q + vhN * .5 - .25 );
          totalEmissiveRadiance += vJ.w > 1. ? h * h * vec3( 1.7, .3 * h, .03 ) : vec3( 2.6, .42, .04 ) * vJ.y * vJ.y * smoothstep( .69, .92, vhN + vJ.y * .09 ) * smoothstep( .3, .8, q );
          // le feu éclaire l'intérieur par le trou ; envers des tôles d'un engin qui éclate : rouge sombre
          if ( ! gl_FrontFacing ) { if ( vH.w > .01 ) totalEmissiveRadiance += vec3( 1.5, .4, .06 ) * vJ.y * q; else if ( vJ.w > 1. ) totalEmissiveRadiance += vec3( 1., .15, .012 ) * vJ.y * vJ.y * smoothstep( .45, .95, q ); } }
        if ( vhR > 0. && vL > .01 ) totalEmissiveRadiance += mix( vec3( 3.4, .5, .04 ), vec3( 8., 4.4, 1.6 ), vL * vhR ) * vL * smoothstep( .35, .95, vhR );`
      );
  };
  mat.customProgramCacheKey = () => (key ? key.call(mat) : '') + '|vh4';
  mat.userData.vh = true;
  mat.needsUpdate = true;
}
/**
 * Part de l'altitude d'un aéronef dont son ombre est abaissée : sous un soleil bas elle tomberait à deux cases de lui, loin de la route qu'il survole ;
 * ainsi elle reste à ses pieds et dit au joueur où il passe. OEIL : objectif, et ce qu'il faut défaire du décalage de l'affichage (voir RASE) pour qu'elle
 * tombe sous sa vraie place.
 */
const SOUS = 0.72,
  OEIL = { value: new THREE.Vector4(0, 9, 0, 0) };
let depth = null; // ombres : mêmes déplacements de sommets
function depthMat() {
  if (depth) return depth;
  depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  depth.onBeforeCompile = sh => {
    sh.uniforms.oeil = OEIL;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform vec4 oeil;\n' + VERT)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvec3 vhn = vec3( 0., 1., 0. ); vh( transformed, vhn );')
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        if ( iK.y < 1. && iL.y > 0. ) {
          vec3 vers = oeil.xyz - instanceMatrix[ 3 ].xyz;
          vers = vec3( vers.x * oeil.w, 1., vers.z * oeil.w );
          gl_Position -= projectionMatrix * vec4( mat3( viewMatrix ) * vers * iL.y, 0. );
        }`
      );
  };
  depth.customProgramCacheKey = () => 'vhdepth';
  return depth;
}

// ================================================================== lot d'un type de véhicule
const T_SPIN = 1,
  T_TAIL = 2,
  T_PROP = 3,
  T_TUR = 4,
  T_DISH = 5,
  T_REC = 6;
const kindOf = n =>
  n === 'rotor2y'
    ? T_PROP
    : n === 'rotor2'
      ? T_TAIL
      : n.startsWith('rotor')
        ? T_SPIN
        : n.startsWith('turret')
          ? T_TUR
          : n.startsWith('dish')
            ? T_DISH
            : n.startsWith('recoil')
              ? T_REC
              : 0;

/** matière des voyants, copiée pour les véhicules : commune avec des objets sans instances, elle changerait de programme deux fois par image */
const FEUX = new WeakMap(), // une matière rendue avec son modèle emporte sa copie et ses images
  feu = m => FEUX.get(m) || FEUX.set(m, m.clone()).get(m);

/** nombres par véhicule dans le tampon commun de VehicleSet */
const PAS = 21;
class VehicleSet {
  constructor(type, model, max, discs) {
    this.type = type;
    this.asm = assembly(model, 1);
    this.max = max;
    this.discs = discs;
    this.group = new THREE.Group();
    this.ims = [];
    this.geos = [];
    this.scale = S * vehScale(type);
    this.mat = model.mat;
    const E = ENEMIES[type] || { r: 0.45 },
      P = this.asm.parts,
      // attributs par véhicule, communs à toutes ses pièces (voir VERT), entrelacés dans un seul tampon : un seul envoi par image
      lot = (this.lot = new THREE.InstancedInterleavedBuffer(new Float32Array(max * PAS), PAS, 1)),
      at = (o, s) => new THREE.InterleavedBufferAttribute(lot, s, o);
    lot.setUsage(THREE.DynamicDrawUsage);
    this.iI = at(0, 4);
    this.iJ = at(4, 4);
    this.iK = at(8, 3);
    this.iL = at(11, 3);
    this.iH = at(14, 4);
    this.iT = at(18, 3); // teinte
    const mz = this.asm.pts.muzzle0,
      // hommes visibles : un point « ejectN » par homme, sur la poitrine
      men = Object.keys(this.asm.pts)
        .filter(k => /^eject/.test(k))
        .map(k => ({ i: +k.slice(5), part: this.asm.pts[k].part, x: this.asm.pts[k].pos.x, y: this.asm.pts[k].pos.y, z: this.asm.pts[k].pos.z }));
    this.men = men;
    this.rear = P.findIndex(p => p.name === 'pitch'); // moitié arrière d'un camion, détachable
    this.rigs = [];
    P.forEach((p, i) => {
      p.kind = kindOf(p.name);
      p.hull = i === 0 ? 1 : i === this.rear ? 2 : 0;
      p.num = +(p.name.match(/\d+/)?.[0] || 1);
      for (const m of p.meshes) {
        const std = m.mat.isMeshStandardMaterial === true;
        let geo = m.geo;
        if (std) {
          patch(m.mat);
          const r = rig(
            m.geo,
            p.hull,
            !E.fly,
            p.kind === T_TUR && mz && mz.part === i && type !== 'truck' ? mz.pos : null,
            p.kind && p.kind <= T_PROP,
            men.filter(o => o.part === i),
            LOD[type] && LOD[type][i]
          );
          this.rigs[i] = r;
          geo = new THREE.BufferGeometry();
          geo.setIndex(r.index);
          geo.userData.near = [0, r.n];
          geo.userData.far = r.far;
          geo.userData.sh = r.sh || r.far;
          geo.setDrawRange(0, r.n);
          for (const k in m.geo.attributes) geo.setAttribute(k, (r.attrs && r.attrs[k]) || m.geo.attributes[k]);
          geo.setAttribute('aW', r.aW);
          geo.setAttribute('iI', this.iI);
          geo.setAttribute('iJ', this.iJ);
          geo.setAttribute('iK', this.iK);
          geo.setAttribute('iL', this.iL);
          geo.setAttribute('iH', this.iH);
          this.geos.push(geo);
        }
        const im = new THREE.InstancedMesh(geo, std ? m.mat : feu(m.mat), max);
        im.count = 0;
        im.frustumCulled = false;
        im.castShadow = im.receiveShadow = std;
        im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        if (std) {
          im.customDepthMaterial = depthMat();
          const u = geo.userData;
          im.onBeforeShadow = () => geo.setDrawRange(...(this.far ? u.sh : u.far));
          im.onAfterShadow = () => geo.setDrawRange(...(this.far ? u.far : u.near));
          im.onBeforeRender = (r, sc, cam) => (this.cam = cam); // sert à écarter ce qui sort du champ
          im.instanceColor = this.iT;
        }
        this.ims.push({ im, p: i, std });
        this.group.add(im);
      }
      // disque flou des rotors
      if (p.kind && p.kind <= T_PROP && p.meshes[0]) {
        const g = p.meshes[0].geo;
        g.computeBoundingBox();
        const b = g.boundingBox;
        p.disc =
          p.kind === T_SPIN
            ? { r: Math.max(b.max.x, -b.min.x, b.max.z, -b.min.z), y: (b.max.y + b.min.y) / 2 }
            : p.kind === T_TAIL
              ? { r: Math.max(b.max.y, b.max.z), y: 0 }
              : { r: Math.max(b.max.x, b.max.y), y: 0 };
      }
    });
    this.wm = P.map(() => new M4());
    this.up = new M4(); // caisse suspendue
    this.n = 0;
    const r = this.rigs[0];
    if (this.rear > 0) {
      // le camion est d'un seul tenant tant qu'il roule : boîte et roues réunies
      const q = this.rigs[this.rear];
      this.front = r.box0 || (r.box0 = r.box);
      this.tail = q.box;
      r.wheels.push(...q.wheels.filter(o => !r.wheels.includes(o)));
      r.box = {};
      for (const k of ['x0', 'y0', 'z0']) r.box[k] = Math.min(this.front[k], q.box[k]);
      for (const k of ['x1', 'y1', 'z1']) r.box[k] = Math.max(this.front[k], q.box[k]);
    }
    const hb = r.box || { x0: -0.5, x1: 0.5, y0: -0.3, y1: 0.3, z0: -0.5, z1: 0.5 };
    this.hull = hb;
    this.wheels = r.wheels;
    this.gros = this.rear > 0 ? [...r.gros, ...this.rigs[this.rear].gros] : r.gros; // morceaux qui brûlent en volant
    this.belts = r.belts;
    // voies : écartement et largeur des traces, essieux extrêmes
    const w = r.wheels,
      B = r.belts[0];
    this.tread = B
      ? { x: Math.abs(B.x), w: B.sx, z0: B.z0 * 0.72, z1: B.z1 * 0.72, k: 0 }
      : w.length
        ? {
            x: Math.max(...w.map(o => Math.abs(o.x))),
            w: Math.max(...w.map(o => o.sx)),
            z0: Math.min(...w.map(o => o.z)),
            z1: Math.max(...w.map(o => o.z)),
            k: 1
          }
        : null;
    this.len = (hb.z1 - hb.z0) * this.scale;
    this.hl = this.len / 2; // demi-longueur et demi-largeur de caisse, en cases
    this.hw = Math.min(hb.x1, 2.1) * this.scale;
    // points d'appui sur la route : essieux extrêmes, ou bouts du train de chenilles
    this.fwd = this.tread ? this.tread.z1 * this.scale : this.hl * 0.7;
    this.aft = this.tread ? -this.tread.z0 * this.scale : this.hl * 0.7;
    if (this.belts.length) {
      this.fwd = Math.max(0.2, Math.max(...this.belts.map(b => b.z1)) * 0.72 * this.scale);
      this.aft = Math.max(0.2, -Math.min(...this.belts.map(b => b.z0)) * 0.72 * this.scale);
    }
    this.tur = P.findIndex(p => p.kind === T_TUR || p.kind === T_DISH);
    // foyers d'incendie : compartiment moteur, trappe ou couronne de tourelle, habitacle
    const tp = this.tur >= 0 ? new V3().setFromMatrixPosition(P[this.tur].world) : null,
      ex = this.asm.pts.exhaust0;
    this.eng = ENGINE[type]
      ? new V3(...ENGINE[type])
      : ex && ex.part === 0
        ? new V3(ex.pos.x * 0.55, Math.min(hb.y1, Math.max(ex.pos.y, hb.y1 * 0.75)), ex.pos.z * 0.8)
        : new V3(0, hb.y1 * 0.85, hb.z0 * 0.6);
    this.fires = [this.eng, tp || new V3(0, hb.y1 * 0.9, hb.z1 * 0.2), new V3(0, hb.y1 * 0.7, hb.z1 * 0.55)];
    this.hatch = tp || new V3(0, hb.y1 * 0.9, 0);
  }
  begin() {
    this.n = 0;
  }
  /** calcule la matrice de chaque pièce ; d : pose (voir draw) */
  pose(root, d) {
    const A = this.asm.parts;
    if (d.pitch || d.roll || d.heave) {
      const p = d.pitch,
        r = d.roll;
      this.up.multiplyMatrices(root, Q.set(1, -r, 0, 0.6 * r, r, 1, -p, d.heave, 0, p, 1, -0.6 * p, 0, 0, 0, 1));
    } else this.up.copy(root);
    for (let k = 0; k < A.length; k++) {
      const p = A[k],
        w = this.wm[k],
        o = d.over && d.over[k];
      if (o) {
        w.copy(o);
        continue;
      }
      // la caisse reçoit la suspension dans le shader (les roues restent au sol), les autres pièces ici
      if (p.hull) w.multiplyMatrices(root, p.rest);
      else if (p.parent === 0) w.multiplyMatrices(this.up, A[0].rest).multiply(p.rest);
      else w.multiplyMatrices(this.wm[p.parent], p.rest);
      switch (p.kind) {
        case T_SPIN:
          w.multiply(Q.makeRotationY((k % 2 ? 1 : -1) * d.spin));
          break;
        case T_TAIL:
          w.multiply(Q.makeRotationX(d.spin * 1.27));
          break;
        case T_PROP:
          w.multiply(Q.makeRotationZ(d.spin * 1.33));
          break;
        case T_TUR:
          if (d.lift) w.multiply(Q.makeRotationX(-d.lift));
          else w.multiply(Q.makeRotationY(p.num === 1 ? d.ty0 : p.num === 2 ? d.ty1 : d.ty2));
          break;
        case T_DISH:
          w.multiply(Q.makeRotationY(d.dish));
          break;
        case T_REC:
          if (d.droop > 0.002) w.multiply(Q.makeRotationX(d.droop));
          else w.multiply(Q.makeTranslation(0, 0, -(p.num === 2 ? d.rec2 : d.rec)));
          break;
      }
    }
  }
  /**
   * Dessine un véhicule. d : { ty0..2 tourelles, spin angle des rotors, rpm 0 à 1, dish, rec, rec2 (reculs, m), lift, dist (m parcourus), steer, pitch, roll,
   * heave, soot, heat, seed, crumple, crew (part de l'équipage partie), melt, hole [x,y,z,r],
   * r, g, b, dead (détruit) ou off (panne) : voyants éteints, droop : tube abaissé (rad), over { pièce : matrice }, hide (bits) } ; crumple > 1 : il éclate, et lost, side, sol servent aussi (voir VERT et fill)
   */
  draw(root, d) {
    if (this.n >= this.max) return;
    const i = this.n++;
    this.pose(root, d);
    const j = i * PAS,
      A = this.lot.array,
      h = d.hole;
    A[j] = d.dist;
    A[j + 1] = d.steer;
    A[j + 2] = d.pitch;
    A[j + 3] = d.roll;
    A[j + 4] = d.heave;
    A[j + 5] = d.soot;
    A[j + 6] = d.heat;
    A[j + 7] = d.seed;
    A[j + 8] = d.lost;
    A[j + 9] = d.crumple;
    A[j + 10] = d.crumple > 1 ? d.sol : d.rpm || (d.droop > 0.002 ? -d.droop : d.rec); // recul ou abaissement du tube, ou régime du rotor
    A[j + 11] = d.crew;
    A[j + 12] = d.side;
    A[j + 13] = d.melt;
    A[j + 14] = h[0];
    A[j + 15] = h[1];
    A[j + 16] = h[2];
    A[j + 17] = h[3];
    A[j + 18] = d.r;
    A[j + 19] = d.g;
    A[j + 20] = d.b;
    for (const o of this.ims) o.im.setMatrixAt(i, ((d.dead || d.off) && !o.std) || (d.hide >> o.p) & 1 ? ZERO : this.wm[o.p]);
    if (d.rpm > 0.25 && d.r >= 0)
      this.asm.parts.forEach((p, k) => {
        if (p.disc && !((d.hide >> k) & 1) && !(d.over && d.over[k])) this.discs.add(this.wm[k], p.disc, p.kind, d.rpm, this.type);
      });
  }
  end(far) {
    const n = this.n;
    if (far !== this.far) {
      this.far = far;
      for (const g of this.geos) g.setDrawRange(...(far ? g.userData.far : g.userData.near));
    }
    for (const o of this.ims) {
      o.im.count = n;
      o.im.visible = n > 0;
      if (n) {
        o.im.instanceMatrix.clearUpdateRanges();
        o.im.instanceMatrix.addUpdateRange(0, n * 16);
        o.im.instanceMatrix.needsUpdate = true;
      }
    }
    if (n) {
      this.lot.clearUpdateRanges();
      this.lot.addUpdateRange(0, n * PAS);
      this.lot.needsUpdate = true;
    }
  }
  /** position dans le monde d'un point nommé, d'après la dernière pose calculée */
  point(name, out) {
    const p = this.asm.pts[name];
    return p ? out.copy(p.pos).applyMatrix4(this.wm[p.part]) : null;
  }
  dispose() {
    this.ims.forEach(o => o.im.dispose());
    this.geos.forEach(g => g.dispose());
  }
}

// ================================================================== disques de rotor, traces au sol, débris
const attr = (g, n, k, s) => {
  const a = new THREE.InstancedBufferAttribute(new Float32Array(k * s), s);
  a.setUsage(THREE.DynamicDrawUsage);
  g.setAttribute(n, a);
  return a;
};
/** flou de rotation des pales : disques translucides, un seul appel de rendu */
class Discs {
  constructor(max) {
    const g = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
    this.iD = attr(g, 'iD', max, 2);
    this.im = new THREE.InstancedMesh(
      g,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        uniforms: { t: { value: 0 }, jour: { value: new THREE.Vector2() } }, // jour : part de la lumière du joueur, clarté du moment
        vertexShader: `attribute vec2 iD; varying vec2 u, d; void main(){ u = position.xz; d = iD; gl_Position = projectionMatrix * viewMatrix * instanceMatrix * vec4( position, 1. ); }`,
        fragmentShader: `varying vec2 u, d; uniform float t; uniform vec2 jour; void main(){ float r = length( u ); if ( r > 1. ) discard; float a = atan( u.y, u.x );
          // chaque pale : bord d'attaque net puis filé qui s'éteint, largeur constante du moyeu au bout
          float x = fract( ( a * d.y + t * 23. * ( 1. + 2. / d.y ) ) / 6.28318 ) * 6.28318 / d.y * r, b = smoothstep( 0., .02, x ) * ( 1. - smoothstep( .07, .1, x ) ), f = exp( -x * 3.2 );
          float k = pow( max( 0., .5 + .5 * cos( a - t * 5. ) ), 10. ), e = ( 1. - smoothstep( .97, 1., r ) ) * smoothstep( .04, .12, r );
          vec3 c = mix( vec3( .03, .033, .037 ), vec3( .6, .63, .66 ), k * .16 * ( 1. - b ) ); c = mix( c, vec3( .32, .035, .02 ), b * smoothstep( .9, .93, r ) * step( 4., d.y ) );
          // petit drone vu par le joueur : le bord de ses hélices prend le jour, sinon il se perd sur le bitume ; le milieu laisse voir qui passe dessous
          float p = jour.x * step( d.y, 2.5 ); c = mix( c, vec3( .6, .63, .66 ) * jour.y, p * ( .85 - .5 * b ) );
          gl_FragColor = vec4( c, min( 1., d.x * e * ( ( .13 + .24 * f ) * ( 1. - .5 * p ) + .5 * b + .34 * p * smoothstep( .6, .92, r ) * ( 1. - b ) ) ) ); }`
      }),
      max
    );
    this.im.frustumCulled = false;
    this.im.renderOrder = 4;
    this.im.count = 0;
    this.max = max;
    this.n = 0;
  }
  add(m, disc, kind, rpm, type) {
    if (this.n >= this.max) return;
    const i = this.n++;
    M.copy(m);
    if (kind === T_TAIL) M.multiply(Q.makeRotationZ(Math.PI / 2));
    else if (kind === T_PROP) M.multiply(Q.makeRotationX(Math.PI / 2));
    M.multiply(Q.makeScale(disc.r, 1, disc.r).setPosition(0, disc.y, 0));
    this.im.setMatrixAt(i, M);
    this.iD.array[i * 2] = (type === 'drone' ? 1.25 : 1) * clamp((rpm - 0.25) * 1.4, 0, 1);
    this.iD.array[i * 2 + 1] = kind === T_SPIN ? (type === 'drone' ? 2 : 5) : 3;
  }
  end(t) {
    this.im.count = this.n;
    this.im.visible = this.n > 0;
    this.im.material.uniforms.t.value = t;
    if (this.n) this.im.instanceMatrix.needsUpdate = this.iD.needsUpdate = true;
    this.n = 0;
  }
  dispose() {
    this.im.geometry.dispose();
    this.im.material.dispose();
    this.im.dispose();
  }
}

/**
 * Traces fraîches de chenilles et de pneus : ruban de segments en anneau, un seul appel, effacement dans le shader. Elles s'estompent peu à peu dans
 * les ornières durables (Ruts). r0, r1 : sang étalé par la voie de gauche et celle de droite.
 */
class Trails {
  constructor(max, h) {
    this.max = max;
    this.h = h;
    this.i = 0;
    const g = (this.g = new THREE.InstancedBufferGeometry());
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.a = attr(g, 'iA', max, 4); // début x y z, demi-largeur
    this.b = attr(g, 'iB', max, 4); // fin x y z, part intérieure vide + genre
    this.c = attr(g, 'iC', max, 4); // directions
    this.d = attr(g, 'iD', max, 4); // naissance, force, abscisses
    this.e = attr(g, 'iE', max, 2); // sang
    this.all = [this.a, this.b, this.c, this.d, this.e];
    g.instanceCount = 0;
    this.born = new Float32Array(max).fill(-1e3);
    this.m = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
      uniforms: {
        t: { value: 0 },
        life: { value: 60 },
        col: { value: new V3(0.05, 0.04, 0.03) },
        red: { value: new V3(0.13, 0.008, 0.005) },
        blood: { value: 1 }
      },
      vertexShader: `attribute vec4 iA, iB, iC, iD; attribute vec2 iE; uniform float t, life, blood; varying vec4 v; varying vec3 a;
        void main(){ float f = position.y; vec3 p = mix( iA.xyz, iB.xyz, f ); vec2 d = normalize( mix( iC.xy, iC.zw, f ) ); p.xz += vec2( -d.y, d.x ) * position.x * iA.w; p.y += .022;
          v = vec4( position.x, mix( iD.z, iD.w, f ), fract( iB.w ), floor( iB.w ) ); float g = ( t - iD.x ) / life; a = vec3( iD.y * clamp( ( 1. - g ) * 1.7, 0., 1. ) * step( 0., g ), iE * blood * ( 1. - smoothstep( 2., 9., t - iD.x ) ) );
          gl_Position = a.x > .003 ? projectionMatrix * viewMatrix * vec4( p, 1. ) : vec4( 2., 2., 2., 1. ); }`,
      fragmentShader: `varying vec4 v; varying vec3 a; uniform vec3 col, red; void main(){ float x = abs( v.x ), i = v.z, w = 1. - i, u = ( x - i ) / w; if ( u < 0. ) discard;
          float e = smoothstep( 0., .3, u ) * ( 1. - smoothstep( .7, 1., u ) ), s = v.y, k, b = v.x < 0. ? a.y : a.z;
          if ( v.w < .5 ) { float q = fract( s ); k = .7 + .3 * smoothstep( .1, .25, q ) * ( 1. - smoothstep( .55, .7, q ) ); k *= .84 + .16 * step( .12, abs( u - .5 ) ); }
          else { float q = fract( s * 1.6 + abs( u - .5 ) * 1.4 ); k = .55 + .45 * smoothstep( .1, .25, q ) * ( 1. - smoothstep( .6, .75, q ) ); }
          gl_FragColor = vec4( mix( col, red, min( 1., b * 1.4 ) ), max( a.x, b * .95 * step( .003, a.x ) ) * e * mix( k, .35 + .65 * k, b ) ); }`
    });
    this.mesh = new THREE.Mesh(g, this.m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
  }
  /** ajoute un segment entre la dernière estampille de l'objet o et la position donnée */
  add(o, x, z, dx, dz, hw, inner, kind, pitch, alpha, t, r0 = 0, r1 = 0) {
    const l = Math.hypot(x - o.tx, z - o.tz);
    if (o.tx !== undefined && l < 1.2) {
      const i = this.i++ % this.max,
        j = i * 4,
        A = this.a.array,
        B = this.b.array,
        K = this.c.array,
        N = this.d.array,
        s0 = o.ts || 0,
        s1 = s0 + l / pitch;
      A[j] = o.tx;
      A[j + 1] = this.h(o.tx, o.tz);
      A[j + 2] = o.tz;
      A[j + 3] = hw;
      B[j] = x;
      B[j + 1] = this.h(x, z);
      B[j + 2] = z;
      B[j + 3] = inner + kind;
      K[j] = o.tdx;
      K[j + 1] = o.tdz;
      K[j + 2] = dx;
      K[j + 3] = dz;
      N[j] = t;
      N[j + 1] = alpha;
      N[j + 2] = s0;
      N[j + 3] = s1;
      this.e.array[i * 2] = r0;
      this.e.array[i * 2 + 1] = r1;
      o.ts = s1 % 64;
      this.born[i] = t;
      this.g.instanceCount = Math.min(this.i, this.max);
      for (const a of this.all) {
        a.addUpdateRange(i * a.itemSize, a.itemSize);
        a.needsUpdate = true;
      }
    }
    o.tx = x;
    o.tz = z;
    o.tdx = dx;
    o.tdz = dz;
  }
  update(t, dt) {
    const u = this.m.uniforms;
    u.t.value = t;
    // l'anneau est plein : les plus vieux segments s'effacent avant d'être remplacés
    const age = this.i > this.max ? t - this.born[this.i % this.max] : 1e3;
    u.life.value += (clamp(age, 8, 60) - u.life.value) * Math.min(1, dt * 1.5);
    this.mesh.visible = this.i > 0;
  }
  clear() {
    this.i = 0;
    this.g.instanceCount = 0;
    this.born.fill(-1e3);
  }
  dispose() {
    this.g.dispose();
    this.m.dispose();
  }
}

/**
 * Ornières : ruban posé sur chaque route, qui garde toute la partie la trace de ce qui est passé (chenilles, pneus) ; le sang, lui, sèche avec les
 * traces fraîches. Chaque section de 0,16 case ne retient que deux nombres ; un seul appel de rendu pour toute la carte.
 */
const RUT = 0.16;
/** à l'entrée de la carte les traces naissent en fondu, sur autant de cases : la route vient de plus loin */
const FONDU = 2.4;
class Ruts {
  constructor(map, h) {
    const P = map.paths,
      N = P.map(p => Math.ceil(p.length / RUT) + 1),
      n = N.reduce((a, b) => a + b, 0),
      pos = new Float32Array(n * 6),
      uv = new Float32Array(n * 4),
      ix = [],
      o = {};
    this.off = [];
    this.n = n;
    // usure : chenilles, pneus (deux sommets par section)
    this.w = new Float32Array(n * 2);
    this.a = new Float32Array(n * 4);
    this.no = new Uint8Array(n); // pont, barge, eau : rien ne s'imprime
    this.dirty = false;
    this.t = 0;
    let k = 0;
    P.forEach((p, q) => {
      this.off.push(k);
      for (let i = 0; i < N[q]; i++, k++) {
        const s = Math.min(p.length, i * RUT);
        p.at(s, 0, o);
        this.no[k] = map.deck(o.x, o.z) !== null || (map.water.length && waterDist(map, o.x, o.z) < 0) ? 1 : 0;
        for (const d of [0, 1]) {
          const l = d ? 0.62 : -0.62,
            x = o.x - o.dz * l,
            z = o.z + o.dx * l;
          pos.set([x, h(x, z) + 0.017, z], k * 6 + d * 3);
          uv.set([l, s - p.seen], k * 4 + d * 2);
        }
        if (i) ix.push(k * 2 - 2, k * 2, k * 2 - 1, k * 2 - 1, k * 2, k * 2 + 1);
      }
    });
    const g = (this.g = new THREE.BufferGeometry());
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    this.at = new THREE.BufferAttribute(this.a, 2);
    this.at.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aU', this.at);
    g.setIndex(ix);
    this.m = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      uniforms: { col: { value: new V3(0.05, 0.04, 0.03) } },
      vertexShader: `attribute vec2 aU; varying vec2 u; varying vec2 q; void main(){ u = aU; q = uv; gl_Position = projectionMatrix * viewMatrix * vec4( position, 1. ); }`,
      fragmentShader: `varying vec2 u; varying vec2 q; uniform vec3 col;
        float h( vec2 p ){ p = fract( p * vec2( 123.34, 456.21 ) ); p += dot( p, p + 45.32 ); return fract( p.x * p.y ); }
        float n( vec2 x ){ vec2 i = floor( x ), f = fract( x ); f = f * f * ( 3. - 2. * f ); return mix( mix( h( i ), h( i + vec2( 1., 0. ) ), f.x ), mix( h( i + vec2( 0., 1. ) ), h( i + vec2( 1., 1. ) ), f.x ), f.y ); }
        float band( float x, float c, float w ){ x = abs( x - c ) / w; return 1. - smoothstep( .55, 1., x ); }
        void main(){ float a = n( vec2( q.y * 1.7, 3. ) ) * .05 - .025 + q.x, x = abs( a ), g = n( q * vec2( 9., 5. ) ) * .6 + n( q * vec2( 31., 23. ) ) * .4;
          // plus il en passe, plus la voie s'élargit et se brouille
          float t = band( x, .375, .075 + .06 * u.x ) * u.x * ( .62 + .38 * mix( step( .42, fract( q.y * 17. ) ), .8, u.x ) ),
            w = max( band( x, .215, .035 + .02 * u.y ), band( x, .29, .05 + .025 * u.y ) ) * u.y,
            k = max( t, w * .8 ) * ( .35 + .85 * g ) * .55 * smoothstep( 0., ${FONDU.toFixed(1)}, q.y );
          if ( k < .01 ) discard; gl_FragColor = vec4( col, k ); }`
    });
    this.mesh = new THREE.Mesh(g, this.m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
    this.mesh.visible = false;
  }
  /** un engin est passé de l'abscisse s0 à s1 ; kind 0 : chenilles, 1 : pneus ; k : poids */
  add(path, s0, s1, kind, k) {
    const o = this.off[path],
      e = (this.off[path + 1] ?? this.n) - 1;
    for (let i = Math.max(o, o + Math.ceil(s0 / RUT)); i <= Math.min(e, o + Math.floor(s1 / RUT)); i++) {
      if (this.no[i]) continue;
      const j = i * 2 + kind,
        w = (this.w[j] += (1 - this.w[j]) * k);
      this.a[i * 4 + kind] = this.a[i * 4 + 2 + kind] = w;
      this.dirty = true;
    }
  }
  /** les envois à la carte graphique sont groupés */
  update(dt) {
    this.t += dt;
    if (!this.dirty || this.t < 0.3) return;
    this.t = 0;
    this.dirty = false;
    this.at.needsUpdate = true;
    this.mesh.visible = true;
  }
  dispose() {
    this.g.dispose();
    this.m.dispose();
  }
}

/** phares, la nuit : faisceaux couchés sur la route et halos des optiques, un seul appel additif */
class Lamps {
  constructor(max) {
    this.max = max;
    this.n = 0;
    const g = (this.g = new THREE.InstancedBufferGeometry());
    // trois plans : le faisceau au sol, puis les deux optiques
    const p = [],
      k = [],
      ix = [];
    for (let i = 0; i < 3; i++) {
      p.push(-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0);
      k.push(i, i, i, i);
      ix.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3);
    }
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(p), 3));
    g.setAttribute('aK', new THREE.BufferAttribute(new Float32Array(k), 1));
    g.setIndex(ix);
    this.a = attr(g, 'iA', max, 4); // nez au sol x y z, cap
    this.b = attr(g, 'iB', max, 4); // écart et hauteur des phares, intensité, tangage de la route
    g.instanceCount = 0;
    this.m = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
      vertexShader: `attribute float aK; attribute vec4 iA, iB; varying vec3 v; varying float w; void main(){ vec2 d = vec2( sin( iA.w ), cos( iA.w ) ), r = vec2( d.y, -d.x ); v = vec3( position.xy, aK ); w = iB.z;
        if ( aK < .5 ) { vec3 p = iA.xyz; float l = position.y * 2.9 - .12; p.xz += d * l + r * position.x * ( .34 + l * .36 ); p.y += .035 - iB.w * l; gl_Position = projectionMatrix * viewMatrix * vec4( p, 1. ); }
        else { vec3 p = iA.xyz; p.xz += r * iB.x * ( aK < 1.5 ? -1. : 1. ) + d * .02; p.y += iB.y; vec4 m = viewMatrix * vec4( p, 1. ); m.xy += ( position.xy * vec2( 1., 2. ) - vec2( 0., 1. ) ) * .13; m.z += .06; gl_Position = projectionMatrix * m; } }`,
      fragmentShader: `varying vec3 v; varying float w; void main(){ float a; if ( v.z < .5 ) { float y = v.y, x = v.x * ( .3 + y * 1.044 ); float p = ( x - .16 - y * .1 ) / ( .07 + y * .26 ), q = ( x + .16 + y * .1 ) / ( .07 + y * .26 ), c = max( exp( -p * p ), exp( -q * q ) );
          a = c * smoothstep( 0., .06, y ) * pow( max( 0., 1. - y ), 1.6 ) * .62; } else { float r = length( vec2( v.x, v.y * 2. - 1. ) ); a = exp( -r * r * 9. ) * 1.7 + exp( -r * 3.4 ) * .35; a *= 1. - smoothstep( .7, 1., r ); }
          if ( a < .004 ) discard; gl_FragColor = vec4( vec3( 1., .8, .5 ) * a * w, 1. ); }`
    });
    this.mesh = new THREE.Mesh(g, this.m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
  }
  add(x, y, z, yaw, dx, h, k, slope) {
    if (this.n >= this.max) return;
    const j = this.n++ * 4,
      A = this.a.array,
      B = this.b.array;
    A[j] = x;
    A[j + 1] = y;
    A[j + 2] = z;
    A[j + 3] = yaw;
    B[j] = dx;
    B[j + 1] = h;
    B[j + 2] = k;
    B[j + 3] = slope;
  }
  end() {
    this.g.instanceCount = this.n;
    this.mesh.visible = this.n > 0;
    if (this.n) this.a.needsUpdate = this.b.needsUpdate = true;
    this.n = 0;
  }
  dispose() {
    this.g.dispose();
    this.m.dispose();
  }
}
/** pièces projetées : plusieurs formes dans une seule géométrie, le shader ne garde que celle demandée */
const D_PLATE = 1,
  D_PANEL = 2,
  D_BEAM = 3,
  D_CHUNK = 4,
  D_LINKS = 5,
  D_BLADE = 6;
class Shards {
  constructor(max, h) {
    this.max = max;
    this.h = h;
    this.L = [];
    const paint = (g, f, id) => {
      const p = g.attributes.position,
        c = new Float32Array(p.count * 3);
      for (let i = 0; i < p.count; i++) c.set(f(p.getX(i), p.getY(i), p.getZ(i)), i * 3);
      g.setAttribute('color', new THREE.BufferAttribute(c, 3));
      g.setAttribute('aV', new THREE.BufferAttribute(new Float32Array(p.count).fill(id), 1));
      g.deleteAttribute('uv');
      g.computeVertexNormals();
      return g;
    };
    const warp = (g, f) => {
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i++) p.setXYZ(i, ...f(p.getX(i), p.getY(i), p.getZ(i)));
      return g.index ? g.toNonIndexed() : g;
    };
    /** tôle déchirée : contour irrégulier, pliée, deux faces et une tranche ; f : (x, z) -> hauteur */
    const sheet = (P, th, f, col, id) => {
      const n = P.length,
        v = [],
        c = [],
        up = P.map(p => [p[0], f(p[0], p[1]) + th, p[1]]),
        dn = P.map(p => [p[0], f(p[0], p[1]), p[1]]),
        put = (a, b, d, k) => {
          for (const q of [a, b, d]) {
            v.push(...q);
            c.push(...col(q[0], q[2], k));
          }
        },
        mid = [0.1, f(0.1, 0) + th, 0],
        low = [0.1, f(0.1, 0), 0];
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        put(mid, up[j], up[i], 0);
        put(low, dn[i], dn[j], 1);
        put(up[i], up[j], dn[j], 2);
        put(up[i], dn[j], dn[i], 2);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(v), 3));
      g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(c), 3));
      g.setAttribute('aV', new THREE.BufferAttribute(new Float32Array(v.length / 3).fill(id), 1));
      g.computeVertexNormals();
      return g;
    };
    /** peinture au milieu, bord brûlé et cassure de métal, revers noir */
    const burnt = e => (x, z, k) => {
      const q = Math.hypot(x / e[0], z / e[1]);
      return k === 2 ? [0.34, 0.32, 0.3] : k ? [0.09, 0.085, 0.08] : q > 0.72 ? [0.1, 0.085, 0.075] : [0.95, 0.95, 0.95];
    };
    const G = [
      sheet(
        [
          [-1, -0.42],
          [-0.3, -0.62],
          [0.55, -0.72],
          [0.98, -0.2],
          [0.66, 0.16],
          [0.86, 0.6],
          [-0.35, 0.74],
          [-0.72, 0.3]
        ],
        0.05,
        (x, z) => 0.26 * x * x + 0.16 * Math.sin(z * 3 + x * 2),
        burnt([1, 0.75]),
        D_PLATE
      ),
      // porte, trappe, capot : presque entier, gauchi
      sheet(
        [
          [-0.72, -0.86],
          [0.5, -0.95],
          [0.74, -0.7],
          [0.7, 0.55],
          [0.44, 0.93],
          [-0.3, 0.82],
          [-0.74, 0.9]
        ],
        0.07,
        (x, z) => 0.12 * z * z + 0.1 * x * z,
        burnt([0.85, 1.05]),
        D_PANEL
      ),
      paint(
        warp(new THREE.CylinderGeometry(0.08, 0.08, 2, 4, 3, true).rotateZ(Math.PI / 2), (x, y, z) => [
          x,
          y + 0.22 * x * x,
          z + 0.12 * Math.sin(x * 3)
        ]),
        () => [0.16, 0.15, 0.14],
        D_BEAM
      ),
      paint(
        mergeGeometries(
          [
            new THREE.BoxGeometry(0.85, 0.42, 0.52),
            new THREE.CylinderGeometry(0.2, 0.24, 0.95, 5, 1, true).rotateZ(1.2).translate(0.15, 0.2, 0.12)
          ].map(o => o.toNonIndexed())
        ),
        (x, y) => (y > 0.16 ? [0.2, 0.185, 0.17] : [0.075, 0.07, 0.066]),
        D_CHUNK
      ),
      paint(
        warp(new THREE.BoxGeometry(2.2, 0.16, 0.95, 3, 1, 1), (x, y, z) => [x, y + 0.12 * Math.sin(x * 1.7), z]),
        (x, y, z) => (Math.abs(z) > 0.3 || y < 0 ? [0.13, 0.12, 0.11] : [0.3, 0.28, 0.26]),
        D_LINKS
      ),
      paint(
        // pale cassée : vrillée, pliée, le pied arraché en biais et le bout effilé, noircie par le feu
        warp(new THREE.BoxGeometry(2, 0.03, 0.12, 6, 1, 1), (x, y, z) => {
          const e = x > 0.9 ? 0.45 : 1,
            a = 0.35 * x;
          return [
            x < -0.9 ? x + z * 2.6 : x > 0.9 ? x - z * 0.9 : x,
            y + 0.13 * x * x * x + (x > 0.3 ? (x - 0.3) * 0.22 : 0) + z * e * Math.sin(a),
            z * e * Math.cos(a) + 0.05 * Math.sin(x * 2.3)
          ];
        }),
        x => (x < -0.8 ? [0.2, 0.185, 0.165] : x > 0.75 ? [0.1, 0.088, 0.062] : [0.04, 0.041, 0.043]),
        D_BLADE
      )
    ];
    const g = (this.g = mergeGeometries(G));
    G.forEach(o => o.dispose());
    this.iV = attr(g, 'iV', max, 1);
    const pick = sh => {
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aV, iV;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nif ( abs( aV - iV ) > .5 ) transformed = vec3( 0. );');
    };
    const m = (this.m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0.12, side: THREE.DoubleSide }));
    m.onBeforeCompile = sh => {
      sh.uniforms.uFill = fill;
      pick(sh);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform vec3 uFill;')
        .replace('#include <aomap_fragment>', '#include <aomap_fragment>\nreflectedLight.indirectDiffuse += diffuseColor.rgb * uFill * 1.6;');
    };
    m.customProgramCacheKey = () => 'vhshard';
    this.dm = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide });
    this.dm.onBeforeCompile = pick;
    this.dm.customProgramCacheKey = () => 'vhshardd';
    const im = (this.im = new THREE.InstancedMesh(g, m, max));
    im.customDepthMaterial = this.dm;
    im.castShadow = im.receiveShadow = true;
    im.frustumCulled = false;
    im.count = 0;
    im.setColorAt(0, C.set(1, 1, 1));
    im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    im.instanceColor.setUsage(THREE.DynamicDrawUsage);
  }
  /** v : vitesse {x,y,z} ; s : échelle (cases, demi-longueur) ; c : couleur [r,g,b] ; fire : durée de sa traînée de feu */
  add(kind, x, y, z, vx, vy, vz, s, c, fire = 0) {
    if (this.L.length >= this.max) this.L.shift();
    const o = {
      kind,
      p: new V3(x, y, z),
      vx,
      vy,
      vz,
      s,
      c,
      fire,
      t: 0,
      life: R(1.6, 1.95),
      q: new THREE.Quaternion().setFromEuler(e3.set(R(0, 6), R(0, 6), R(0, 6))),
      ax: new V3(R(-1, 1), R(-0.4, 0.4), R(-1, 1)).normalize(),
      w: R(6, 16)
    };
    this.L.push(o);
    return o;
  }
  step(dt, V) {
    const L = this.L,
      im = this.im;
    let n = 0;
    for (const o of L) {
      o.t += dt;
      // elle ne s'enfonce que posée
      if (!o.bas && !o.sunk && o.t > o.life - 0.34) o.life = o.t + 0.34;
      if (o.t > o.life) continue;
      let g = this.h(o.p.x, o.p.z, o.p.y);
      if (o.gy !== undefined && g - o.gy > 0.2 && g - o.p.y > 0.12) {
        // paroi d'un plateau : la pièce rebondit au lieu de remonter dessus
        o.p.x = o.bx;
        o.p.z = o.bz;
        o.vx *= -0.35;
        o.vz *= -0.35;
        g = o.gy;
      }
      o.gy = g;
      o.bx = o.p.x;
      o.bz = o.p.z;
      const th = o.kind === D_CHUNK ? o.s * 0.45 : o.s * 0.12;
      // dans l'eau elle s'enfonce, qu'elle y tombe droit ou après un rebond sur un pont
      if (!o.sunk && o.p.y < SURF + 0.02 && V.soaks(o.p.x, o.p.z)) {
        o.sunk = true;
        o.fire = 0;
        o.life = Math.min(o.life, o.t + 1.6);
        V.splash(o.p.x, o.p.z, o.s);
      }
      if (o.sunk) {
        const f = Math.exp(-dt * 5);
        o.vx *= f;
        o.vz *= f;
        o.vy = -0.4;
        o.p.x += o.vx * dt;
        o.p.y += o.vy * dt;
        o.p.z += o.vz * dt;
        q4.setFromAxisAngle(o.ax, dt * 0.9);
        o.q.premultiply(q4);
      } else if (!o.rest) {
        o.vy -= G * dt;
        o.p.x += o.vx * dt;
        o.p.y += o.vy * dt;
        o.p.z += o.vz * dt;
        q4.setFromAxisAngle(o.ax, o.w * dt);
        o.q.premultiply(q4);
        if (o.p.y < g + th && o.vy < 0 && !(g < SURF && V.soaks(o.p.x, o.p.z))) {
          o.p.y = g + th;
          if (o.vy < -1.3) V.fx.k > 0.6 && V.puffs(o.p.x, g + 0.03, o.p.z, o.s, 1);
          o.bas = true;
          o.vy *= -0.34;
          o.vx *= 0.62;
          o.vz *= 0.62;
          o.w *= 0.55;
          if (Math.abs(o.vy) < 0.45 && Math.hypot(o.vx, o.vz) < 0.35) o.rest = o.t;
        }
      } else if (o.t - o.rest < 0.35) {
        // se couche à plat
        a3.set(0, 1, 0).applyQuaternion(o.q);
        b3.set(0, a3.y < 0 ? -1 : 1, 0);
        q4.setFromUnitVectors(a3, b3);
        r4.identity().slerp(q4, Math.min(1, dt * 14));
        o.q.premultiply(r4);
      }
      if (o.fire > 0) {
        o.fire -= dt;
        if (Math.random() < dt * 26 * V.fx.k) V.flame(o.p.x, o.p.y, o.p.z, 0.1 + o.s * 0.5, 0.35, 0, 0.35, 0);
        if (Math.random() < dt * 16 * V.fx.k) V.smoke(o.p.x, o.p.y, o.p.z, 0, 0.18, 0, 0.05, 0.22, 0.8, 0.1, 0.5);
      }
      const sink = clamp((o.t - o.life + 0.34) / 0.34, 0, 1) * o.s * 0.9;
      M.compose(v3.copy(o.p).setY(o.p.y - sink), o.q, sc.setScalar(o.s));
      im.setMatrixAt(n, M);
      im.instanceColor.array.set(o.c, n * 3);
      this.iV.array[n] = o.kind;
      L[n++] = o;
    }
    L.length = n;
    im.count = n;
    im.visible = n > 0;
    if (n) im.instanceMatrix.needsUpdate = im.instanceColor.needsUpdate = this.iV.needsUpdate = true;
  }
  dispose() {
    this.g.dispose();
    this.m.dispose();
    this.dm.dispose();
    this.im.dispose();
  }
}

/** corps rigide simplifié (inertie isotrope) : contacts par points contre le sol, rebonds, frottement, mise au repos */
class Rigid {
  /** m : matrice monde de la pièce (échelle uniforme k) ; com : centre de masse local (m) ; pts : points de contact locaux */
  constructor(m, k, com, pts) {
    this.k = k;
    this.com = com;
    m.decompose((this.p = new V3()), (this.q = new THREE.Quaternion()), v3);
    this.p.copy(com).applyMatrix4(m);
    this.v = new V3();
    this.w = new V3();
    this.pts = pts.map(p => p.clone().sub(com).multiplyScalar(k));
    let i = 0;
    for (const p of this.pts) i = Math.max(i, p.lengthSq());
    this.I = i * 0.36;
    this.m = new M4();
    this.still = 0;
    this.hits = 0;
    this.write();
  }
  write() {
    this.m.compose(this.p, this.q, sc.setScalar(this.k));
    this.m.multiply(Q.makeTranslation(-this.com.x, -this.com.y, -this.com.z));
  }
  step(dt, h) {
    if (this.rest) return;
    let gy = h(this.p.x, this.p.z, this.p.y);
    if (this.gy !== undefined && gy - this.gy > 0.2 && gy - this.p.y > 0.1) {
      // paroi d'un plateau : rebond
      this.p.x = this.bx;
      this.p.z = this.bz;
      if (Math.hypot(this.v.x, this.v.z) > 1) this.hits = Math.max(this.hits, 1.3);
      this.v.x *= -0.35;
      this.v.z *= -0.35;
      gy = this.gy;
    }
    this.gy = gy;
    this.bx = this.p.x;
    this.bz = this.p.z;
    const n = Math.max(1, Math.ceil(dt / 0.011)),
      d = dt / n,
      { p, v, w, I } = this;
    for (let s = 0; s < n; s++) {
      v.y -= G * d;
      p.addScaledVector(v, d);
      const a = w.length();
      if (a > 1e-4) this.q.premultiply(q4.setFromAxisAngle(a3.copy(w).divideScalar(a), a * d)).normalize();
      let low = 0,
        m = 0;
      if (p.y - gy < 1.6)
        for (const o of this.pts) {
          const r = b3.copy(o).applyQuaternion(this.q),
            y = p.y + r.y - gy;
          if (y >= 0) continue;
          m++;
          low = Math.min(low, y);
          c3.crossVectors(w, r).add(v);
          if (c3.y < 0) {
            const e = c3.y < -0.9 ? 0.3 : 0,
              j = (-(1 + e) * c3.y) / (1 + (r.x * r.x + r.z * r.z) / I);
            if (c3.y < -1.1) this.hits = Math.max(this.hits, -c3.y);
            v.y += j;
            w.x -= (r.z * j) / I;
            w.z += (r.x * j) / I;
            const t = Math.hypot(c3.x, c3.z);
            if (t > 1e-4) {
              const f = -Math.min(0.62 * j, t / (1 + r.lengthSq() / I)) / t;
              a3.set(c3.x * f, 0, c3.z * f);
              v.add(a3);
              w.add(b3.cross(a3).divideScalar(I));
            }
          }
        }
      p.y -= low;
      if (m) {
        w.multiplyScalar(Math.exp(-3.2 * d));
        v.multiplyScalar(Math.exp(-1.2 * d));
        this.still = v.lengthSq() + w.lengthSq() * I < 0.03 ? this.still + d : 0;
      }
    }
    if (this.still > 0.3) this.rest = true;
    this.write();
  }
}
const MIST = [0.8, 0.88, 0.9],
  FOAM = [1.5, 1.62, 1.66];
const corners = b => {
  const o = [];
  for (const x of [b.x0, b.x1]) for (const y of [b.y0, b.y1]) for (const z of [b.z0, b.z1]) o.push(new V3(x * 0.94, y, z * 0.96));
  return o;
};

// ================================================================== ensemble
/**
 * Tous les véhicules et aéronefs. Utilisé par Units :
 *   add(type, model) crée le lot ; begin() / end() encadrent une image ;
 *   sync(e, o) dessine un ennemi vivant, o = {x,y,z,gy, vis, fr, hpf, r,g,b, world, dt} ;
 *   kill(e, ev) le détruit ; step(dt) anime ce qui tombe et éclate (wrecks : chacun disparaît DUREE secondes après sa déflagration).
 * Crochets pour la scène :
 *   onCrash(w) : écrasement d'un aéronef ou explosion finale d'un boss (w.x, w.z, w.e), pour le son et la secousse ;
 *   onShot(x, z, nom, volume) : son à jouer (enemy_mg, enemy_cannon, explosion1, explosion2, impact_metal...) ;
 *   solo = true : l'explosion de la mort est dessinée ici, dosée selon l'arme ; la scène ne garde alors que le son, la secousse et l'éclair.
 *   onBail(x, z, {n, dx, dz, fire}) : n hommes sautent de l'engin ; onCrush(x, z, r, dx, dz) : une chenille, une roue ou une tourelle passe ici,
 *   vrai si elle a écrasé un corps (la voie reste alors rouge sur une à deux cases) ;
 *   onSaute(w) : déflagration venue après le coup fatal (engin désemparé ou soulevé), pour le son, le souffle et la secousse ;
 *   onRam(x, z, r, dx, dz) : un char bouscule ce qui dépasse sur la route. Tous facultatifs.
 *   units (posé par Units) : réglage du sang.
 */
export class Vehicles {
  constructor(fx, height) {
    this.fx = fx;
    this.low = height;
    this.h = (x, z, y) => this.ground(x, z, y);
    this.group = new THREE.Group();
    this.sets = {};
    this.wrecks = [];
    this.sky = []; // aéronefs affichés, pour les écarter
    this.sols = 0; // véhicules terrestres affichés
    this.q = []; // impacts à venir des tirs ennemis
    this.bits = []; // leurres
    this.t = 0;
    this.shots = 20;
    this.solo = false;
    this.calm = 1; // moins de fumée par engin quand il y en a beaucoup
    this.night = 0;
    this.pale = 0; // sable ou canyon clair : la poussière des engins ne doit pas effacer l'escorte
    const k = fx.k;
    this.discs = new Discs(240); // une vague compte jusqu’à 30 drones par groupe, à quatre rotors chacun
    this.trails = new Trails(Math.round(1500 * k), this.h);
    this.shards = new Shards(Math.round(140 * k), this.h);
    this.lamps = new Lamps(40);
    // fumées et poussières des véhicules : lot séparé, pour ne pas chasser celles des tirs
    this.sm = fx.T && fx.T.smoke ? new Batch(fx.T.smoke, 8, 8, Math.ceil(760 * k), { order: 5, mix: 1, lit: 1 }) : null;
    this.group.add(this.discs.im, this.trails.mesh, this.shards.im, this.lamps.mesh);
    if (this.sm) this.group.add(this.sm.mesh);
    this.D = {
      ty0: 0,
      ty1: 0,
      ty2: 0,
      spin: 0,
      rpm: 0,
      dish: 0,
      rec: 0,
      rec2: 0,
      lift: 0,
      dist: 0,
      steer: 0,
      pitch: 0,
      roll: 0,
      heave: 0,
      soot: 0,
      heat: 0,
      seed: 0,
      lost: 0,
      crumple: 0,
      crew: 0,
      side: 0,
      melt: 0,
      hole: NOHOLE,
      sol: 0,
      r: 1,
      g: 1,
      b: 1,
      dead: false,
      off: false,
      droop: 0,
      over: null,
      hide: 0
    };
  }
  add(t, model) {
    const E = ENEMIES[t] || {},
      s = new VehicleSet(t, model, E.boss ? 10 : t === 'drone' || /jeep|tank/.test(t) ? 110 : 80, this.discs);
    this.sets[t] = s;
    this.group.add(s.group);
  }
  /**
   * Sol sous un véhicule : le tablier sur les ponts, la route au fond des tunnels.
   * Avec y, pour ce qui tombe du ciel : la butte d'un tunnel arrête ce qui se trouve au-dessus d'elle.
   */
  ground(x, z, y) {
    const g = this.low(x, z);
    if (y === undefined) return g;
    const t = this.fx.h(x, z);
    return t > g && y > t - 0.15 ? t : g;
  }
  /** hauteur du plancher s'il y en a un sous le point (tablier de pont, barge de débarquement et sa rampe), sinon null */
  deck(x, z) {
    const m = this.world && this.world.map;
    if (!m) return null;
    return m.deck(x, z);
  }
  /** objectif, et part du décalage reprise aux aéronefs (voir OEIL) */
  vue(e, k) {
    OEIL.value.set(e[0], e[1], e[2], k / SOUS / Math.max(1, e[1] - 1.4));
  }
  /** de combien abaisser l'ombre d'un aéronef (voir SOUS) */
  sous(x, y, z) {
    return Math.max(0, y - Math.max(-0.05, this.h(x, z, y))) * SOUS;
  }
  begin() {
    for (const k in this.sets) {
      const s = this.sets[k];
      if (s.cam) this.cam = s.cam;
      s.begin();
    }
    if (this.cam) VIEW.setFromProjectionMatrix(Q.multiplyMatrices(this.cam.projectionMatrix, this.cam.matrixWorldInverse));
    this.sols = 0;
    this.spread();
    this.sky.length = 0;
  }
  /** la simulation étage déjà les aéronefs ; ici, ceux qui se frôleraient quand même s'écartent, ailes et rotors compris */
  spread() {
    const A = this.sky,
      n = A.length;
    for (const e of A) e.vh.oxT = e.vh.oyT = 0;
    for (let i = 1; i < n; i++) {
      const e = A[i],
        V = e.vh,
        p = SPAN[e.type];
      for (let j = 0; j < i; j++) {
        const f = A[j],
          U = f.vh,
          q = SPAN[f.type],
          x = V.bx - U.bx,
          z = V.bz - U.bz,
          y = V.by - U.by,
          la = z * e.dx - x * e.dz,
          al = x * e.dx + z * e.dz,
          need = (p[1] + q[1]) * 1.06 - Math.abs(la);
        if (need <= 0 || Math.abs(al) > (p[0] + q[0]) * 1.1) continue;
        const a = WING[e.type],
          b = WING[f.type];
        if (y > a[2] + b[3] - 0.1 || -y > b[2] + a[3] - 0.1) continue; // l'un passe sous l'autre
        const d = la >= 0 ? 1 : -1,
          same = f.dx * e.dx + f.dz * e.dz >= 0 ? 1 : -1,
          h = y >= 0 ? 0.13 : -0.13;
        V.oxT += d * need * 0.52;
        U.oxT -= d * same * need * 0.52;
        V.oyT += h;
        U.oyT -= h;
      }
    }
  }
  end() {
    const c = this.fx.cam,
      far = !c || c.dist > (this.far ? 14 : 16);
    this.far = far;
    this.shards.im.castShadow = !far; // à cette distance l'ombre d'une tôle fait un ou deux pixels
    for (const k in this.sets) this.sets[k].end(far);
    this.discs.end(this.t);
    this.lamps.end();
    const n = this.sols;
    this.calm = n > 8 ? Math.max(0.4, 8 / n) : 1;
  }

  // ------------------------------------------------ petites recettes
  /** fumée ou poussière ; c : gris (nombre) ou couleur [r,g,b] ; k = 1 : nappe couchée au sol ; up : remontée à l'écran, pour que le sol ne la coupe pas net */
  smoke(x, y, z, vx, vy, vz, s0, s1, life, c, a, drag = 0.9, up = 0, k = 0) {
    const B = this.sm || this.fx.smoke;
    // le lot se remplit : les émissions s'espacent au lieu de couper les anciennes
    if (B.L.length > B.max * 0.55 && Math.random() < (B.L.length / B.max - 0.55) * 2.4) return;
    const n = typeof c === 'number';
    B.add({
      x,
      y,
      z,
      vx,
      vy,
      vz,
      drag,
      life: life * R(0.8, 1.2),
      s0,
      s1,
      rot: R(0, 6.28),
      vr: R(-0.6, 0.6),
      r: n ? c : c[0],
      g: n ? c * 0.96 : c[1],
      b: n ? c * 0.92 : c[2],
      a,
      up,
      k,
      f0: k ? 22 : 4,
      f1: 62,
      fl: Math.random() < 0.5,
      fin: 0.12,
      fout: 0.65
    });
  }
  /** poussière du thème, un peu réchauffée : la fumée de la planche tire sur le gris */
  dustCol() {
    const c = this.fx.soil || this.fx.dustC || [0.42, 0.36, 0.28],
      o = this.dc || (this.dc = [0, 0, 0]);
    o[0] = c[0] * 1.3;
    o[1] = c[1] * 1.14;
    o[2] = c[2] * 0.95;
    return o;
  }
  puffs(x, y, z, s, n) {
    const c = this.dustCol();
    for (let i = 0; i < n; i++) {
      const a = R(0, 6.28),
        v = R(0.2, 0.9) * (0.4 + s);
      this.smoke(x, y, z, Math.cos(a) * v, R(0.1, 0.35), Math.sin(a) * v, 0.06 + s * 0.2, 0.2 + s * 0.9, 1, c, 0.4, 2.2, 0.35);
    }
  }
  flame(x, y, z, s, life = 0.6, vx = 0, vy = 0.5, vz = 0) {
    const f0 = R(0, 38),
      B = this.fx.fire,
      full = B.L.length / B.max;
    // le lot de flammes est partagé avec les tirs : on lui laisse de la place
    if (full > 0.7 && Math.random() < (full - 0.7) * 3) return;
    B.add({
      x,
      y: y + s * 0.35,
      z,
      vx,
      vy,
      vz,
      drag: 1.2,
      life: life * R(0.8, 1.25),
      s0: s * 0.62,
      s1: s * 1.25,
      rot: R(-0.25, 0.25),
      fl: Math.random() < 0.5,
      f0,
      f1: f0 + 25,
      r: 2.5,
      g: 1.7,
      b: 1.1,
      a: 0.8,
      fin: 0.12,
      fout: 0.5
    });
  }
  sparks(x, y, z, n, v, s = 0.05, c = [6, 2.8, 0.8]) {
    const gy = this.h(x, z) + 0.01;
    for (let i = many(n * this.fx.k); i > 0; i--) {
      const a = R(0, 6.28),
        u = R(0.3, 1) * v;
      this.fx.spark.add({
        x,
        y,
        z,
        vx: Math.cos(a) * u,
        vy: R(0.4, 1.3) * v,
        vz: Math.sin(a) * u,
        grav: 7,
        drag: 0.5,
        life: R(0.35, 0.9),
        s0: s * 0.8,
        s1: 0.012,
        gy,
        r: c[0],
        g: c[1],
        b: c[2],
        fout: 0.5
      });
    }
  }
  wet(x, z) {
    const m = this.world && this.world.map;
    return !!m && m.water.length > 0 && waterDist(m, x, z) < -0.05 && !/neige|volcan/.test(m.level.theme) && this.deck(x, z) === null;
  }
  /** eau assez profonde pour avaler une tôle */
  soaks(x, z) {
    return this.wet(x, z) && this.h(x, z) < SURF - 0.02;
  }
  /** petite gerbe et ride là où une pièce tombe à l'eau ; s : demi-taille */
  splash(x, z, s) {
    const n = many((3 + s * 9) * this.fx.k);
    for (let i = 0; i < n; i++)
      this.smoke(
        x + R(-s, s) * 0.5,
        SURF + 0.05,
        z + R(-s, s) * 0.5,
        R(-0.3, 0.3),
        R(0.8, 1.7) * (0.6 + s),
        R(-0.3, 0.3),
        0.04,
        0.12 + s * 0.3,
        0.55,
        FOAM,
        0.4,
        1.8
      );
    if (this.fx.shock) this.fx.shock(x, 0, z, 0.35 + s * 1.5, 1, 0.35, [0.6, 0.7, 0.74]);
  }
  /**
   * Départ d'une pièce lourde : la vitesse (vx, vz) est ajustée pour qu'elle ne retombe ni sur une tour ni sur le QG.
   * On essaie d'autres directions, de préférence le long de la route, et on garde celle qui laisse le plus de place. Résultat dans LOB.
   */
  lob(w, x, y, z, vx, vy, vz, rad) {
    const g = this.h(x, z),
      T = (vy + Math.sqrt(vy * vy + 2 * G * Math.max(0, y - g))) / G,
      v = Math.max(0.3, Math.hypot(vx, vz)),
      u = Math.atan2(w.e.dx, w.e.dz);
    let best = -9;
    for (let i = 0; i < 12; i++) {
      const a = i ? u + (i & 1 ? 0 : Math.PI) + (i - 6) * 0.14 : 0,
        k = i ? v * (i > 6 ? 0.45 : 1) : 1,
        X = i ? Math.sin(a) * k : vx,
        Z = i ? Math.cos(a) * k : vz,
        // point de chute, puis là où elle finit de rouler
        c = Math.min(this.room(x + X * T, z + Z * T), this.room(x + X * T * 1.35, z + Z * T * 1.35)) - rad;
      if (c > best) {
        best = c;
        LOB[0] = X;
        LOB[1] = Z;
      }
      if (best > 0) return LOB;
    }
    return LOB;
  }
  /** distance au bord de la tour la plus proche ou du QG */
  room(x, z) {
    const W = this.world;
    let d = 9;
    if (!W) return d;
    for (const t of W.towers) d = Math.min(d, Math.hypot(t.x - x, t.z - z) - 0.55);
    const q = W.map.hq;
    return q ? Math.min(d, Math.hypot(q.x - x, q.z - z) - 1.1) : d;
  }
  /** une pièce lourde qui touche quand même une tour est repoussée vers la route au lieu d'y rester plantée ; rad : son demi-encombrement (cases) */
  shun(o, rad, dt) {
    const W = this.world;
    if (!W || dt <= 0) return;
    for (const t of W.towers) {
      const a = o.p.x - t.x,
        b = o.p.z - t.z,
        m = 0.5 + rad,
        d = Math.hypot(a, b);
      if (d >= m || o.p.y > this.h(t.x, t.z) + 0.75) continue;
      const ux = d > 0.05 ? a / d : 1,
        uz = d > 0.05 ? b / d : 0,
        k = (m - d) * Math.min(1, dt * 9),
        n = o.v.x * ux + o.v.z * uz,
        y = this.h(o.p.x, o.p.z);
      if (n < 0) {
        if (n < -0.8) o.hits = Math.max(o.hits, 1.3);
        o.v.x -= 1.4 * n * ux;
        o.v.z -= 1.4 * n * uz;
      }
      o.p.x += ux * k;
      o.p.z += uz * k;
      if (o.rest) o.p.y += this.h(o.p.x, o.p.z) - y;
      o.write();
    }
  }
  /** pièce lourde tombée à l'eau : elle s'enfonce */
  drown(o, dt) {
    if (!o.sunk) {
      if (o.p.y > SURF + 0.12 || !this.soaks(o.p.x, o.p.z)) return false;
      o.sunk = 0.001;
      this.splash(o.p.x, o.p.z, 0.6);
      this.splash(o.p.x, o.p.z, 0.35);
    }
    o.sunk += dt;
    o.v.multiplyScalar(Math.exp(-dt * 4));
    o.p.x += o.v.x * dt;
    o.p.z += o.v.z * dt;
    o.p.y -= dt * 0.3 * Math.min(1, o.sunk * 2);
    o.write();
    return true;
  }
  sound(x, z, n, v = 0.6) {
    this.onShot && this.onShot(x, z, n, v);
  }
  rootFor(type, x, y, z, yaw, pitch, roll, out) {
    q4.setFromEuler(e3.set(pitch, yaw, roll, 'YXZ'));
    return out.compose(v3.set(x, y, z), q4, sc.setScalar(this.sets[type] ? this.sets[type].scale : S));
  }
  /** état d'animation d'un ennemi (rendu seulement) */
  state(e, s, x, z) {
    const A = GUNS[e.type] || [];
    return {
      x,
      z,
      yaw: e.ryaw ?? 0,
      seen: this.t,
      cut: true,
      dist: e.seed * 9,
      v: 0,
      yr: 0,
      steer: 0,
      p: 0,
      pv: 0,
      r: 0,
      rv: 0,
      h: 0,
      hv: 0,
      bump: 0,
      sp: 0,
      sr: 0,
      sx: 1e9,
      sz: 0,
      ty: [0, 0, 0],
      tw: [0, 0, 0],
      cd: A.map(g => R(0.3, g.wait[1] * 0.7)),
      left: A.map(g => Math.round(R(g.n[0], g.n[1]))),
      mz: 0,
      rec: 0,
      rec2: 0,
      scan: 0,
      tg: null,
      spin: e.seed * 40,
      fl: 1,
      jx: 0,
      jz: 0,
      jy: 0,
      jvx: 0,
      jvz: 0,
      jtx: 0,
      jtz: 0,
      jt: 0,
      reload: 0,
      crew: 0, // part de l'équipage tombée
      fell: 0,
      fr: false, // paralysé par une impulsion, et depuis quand
      frT: -9,
      droop: 0,
      ox: 0, // écart entre deux aéronefs qui se croisent : latéral, vertical
      oy: 0,
      oxT: 0,
      oyT: 0,
      bx: 0, // place avant cet écart
      by: 0,
      bz: 0,
      lean: 0, // pneu éclaté, galet cassé
      cr: 0,
      r0: 0, // sang sous la voie de droite, puis de gauche
      r1: 0,
      root: new M4()
    };
  }

  // ------------------------------------------------ véhicule vivant
  /** nouvelle carte : ornières vierges, phares s'il fait nuit */
  setup(world) {
    this.world = world;
    if (world.map === this.map) return;
    this.map = world.map;
    if (this.ruts) {
      this.group.remove(this.ruts.mesh);
      this.ruts.dispose();
    }
    this.ruts = new Ruts(world.map, this.h);
    this.group.add(this.ruts.mesh);
    const T = TIMES[world.map.level.time];
    this.night = T ? T.night || 0 : 0;
  }
  /** vrai si une sphère est dans le champ de la dernière image rendue (avec une marge pour l'ombre portée) */
  seen(x, y, z, r) {
    if (!this.cam) return true;
    BALL.center.set(x, y, z);
    BALL.radius = r + 0.7;
    return VIEW.intersectsSphere(BALL);
  }
  sync(e, o) {
    const { vis, fr, hpf, r, g, b, world, dt } = o,
      F = this.fx,
      E = e.E,
      t = this.t,
      s = this.sets[e.type];
    if (!s) return;
    let { x, y, z, gy } = o;
    if (world !== this.world || world.map !== this.map) this.setup(world);
    const V = e.vh || (e.vh = this.state(e, s, x - o.dx, z - o.dz)),
      D = this.D;
    let sd = e.s;
    e.recoil = Math.max(0, (e.recoil || 0) - dt * 2.4);
    if (!E.fly) {
      // les deux essieux suivent la route : la caisse est sur la corde, elle ne dérape pas et ne sort pas des virages
      const q = Math.hypot(e.x - x, e.z - z),
        P = world.map.paths[e.path];
      if (q < 1) sd -= q;
      // dans une barge, il monte de la cale au pied du capot des moteurs, puis avance : rien ne dépasse derrière la poupe
      const cale = Math.max(0, P.cale + Math.max(0.1, -s.hull.z0 * s.scale - 0.55) - sd) || 0;
      sd += cale;
      P.at(sd + s.fwd, e.lat, OA);
      P.at(sd - s.aft, e.lat, OB);
      const ux = OA.x - OB.x,
        uz = OA.z - OB.z,
        l = Math.hypot(ux, uz);
      if (l > 0.12) {
        const k = s.aft / (s.fwd + s.aft),
          ya = this.ground(OA.x, OA.z),
          yb = this.ground(OB.x, OB.z);
        x = OB.x + ux * k;
        z = OB.z + uz * k;
        e.ryaw = Math.atan2(ux, uz);
        // sur une bosse, le milieu de la caisse ne s'enfonce pas
        y = gy = Math.max(yb + (ya - yb) * k, this.ground(x, z) - 0.04);
        V.spT = Math.atan2(yb - ya, l);
      } else y = gy = Math.max(y, this.ground(x, z));
      if (cale > 0) y = gy -= cale * 1.1;
      e.rx = x;
      e.ry = y;
      e.rz = z;
    }
    // vitesse et virage réellement affichés ; un aéronef ne penche pas parce que la caméra bouge (o.dx, o.dz : voir RASE)
    let d = Math.hypot(x - o.dx - V.x, z - o.dz - V.z);
    if (this.t - V.seen > dt * 1.5 + 0.1 || d > 1.2) {
      // sortie de tunnel : on repart de la pose du moment, sans à-coup
      d = V.yr = V.pv = V.rv = V.hv = 0;
      V.yaw = e.ryaw;
      V.cut = true;
      V.tx = undefined;
      V.rs = undefined;
    }
    V.seen = this.t;
    V.x = x - o.dx;
    V.z = z - o.dz;
    V.hp = hpf;
    V.dist += d / s.scale;
    if (dt > 1e-5) {
      const v = V.v;
      V.v += (Math.min(3, d / dt) - V.v) * Math.min(1, dt * 13);
      const dv = V.v - v,
        dy = wrap(e.ryaw - V.yaw);
      V.yaw = e.ryaw;
      V.yr += (dy / dt - V.yr) * Math.min(1, dt * 8);
      if (E.fly) this.fly(e, V, dv, dt);
      else this.ride(e, V, s, dv, dy, dt, x, z);
    }
    if (E.fly) {
      x += V.jx;
      z += V.jz;
      y += V.jy;
      if (SPAN[e.type]) {
        V.bx = x;
        V.by = y;
        V.bz = z;
        this.sky.push(e);
        const k = Math.min(1, dt * 1.6);
        V.ox += (clamp(V.oxT, -0.4, 0.4) - V.ox) * k; // sans quitter la route
        V.oy += (clamp(V.oyT, -0.25, 0.3) - V.oy) * k;
        x -= e.dz * V.ox;
        z += e.dx * V.ox;
        y += V.oy;
      }
      e.rx = x;
      e.ry = y;
      e.rz = z;
      this.rootFor(e.type, x, y, z, e.ryaw, V.p, V.r, V.root);
      D.pitch = D.roll = D.heave = D.steer = 0;
    } else {
      this.rootFor(e.type, x, y, z, e.ryaw, V.sp, V.sr, V.root);
      D.pitch = V.p;
      D.roll = V.r;
      D.heave = V.h;
      D.steer = V.steer;
      this.sols++;
    }
    e.root = V.root;
    if (GUNS[e.type]) this.point(e, V, x, z, dt, fr);
    else V.ty[0] = e.type === 'repair' ? Math.sin(t * 0.5 + e.seed * 20) * 0.12 : 0;
    e.tyaw = V.ty[0];
    D.ty0 = V.ty[0];
    D.ty1 = V.ty[1];
    D.ty2 = V.ty[2];
    D.rec = Math.max(V.rec, e.recoil * 0.8);
    D.rec2 = Math.max(V.rec2, e.recoil * 0.8);
    V.rec *= Math.exp(-dt * 5);
    V.rec2 *= Math.exp(-dt * 5);
    D.spin = V.spin;
    D.rpm = E.fly ? 1 : 0;
    D.dish = fr ? V.dish || 0 : (V.dish = t * 1.6 + e.seed * 9);
    D.lift = 0;
    D.hide = 0;
    if (e.type === 'boss_launcher') {
      // le berceau se dresse avant chaque missile, puis reste vide le temps de recharger
      const k = clamp(1.15 - (e.act || 9) / 2.2, 0, 1);
      if (e.recoil > (V.rc || 0) + 0.3) V.reload = 3.2;
      V.rc = e.recoil;
      V.reload = Math.max(0, V.reload - dt);
      V.lift = (V.lift || 0) + ((V.reload > 1.6 ? 1 : k) - (V.lift || 0)) * Math.min(1, dt * 2.2);
      D.lift = Math.max(1e-4, V.lift * 0.85);
      if (V.reload > 0.4) D.hide = 1 << s.asm.find('missile');
    }
    D.dist = V.dist;
    D.soot = hpf < 0.98 ? 0.1 + Math.pow(1 - hpf, 1.15) * 0.52 : 0;
    D.heat = hpf < 0.22 ? 0.25 : 0;
    D.seed = e.seed;
    D.lost = D.crumple = D.melt = 0;
    D.side = E.fly ? this.sous(x, y, z) : 0;
    D.hole = NOHOLE;
    D.crew = V.crew;
    D.dead = false;
    // impulsion : les optiques vacillent puis s'éteignent, l'hydraulique lâche et le tube s'abaisse ; tout revient à la remise en route
    if (!!fr !== V.fr) {
      V.fr = !!fr;
      V.frT = t;
    }
    const cut = t - V.frT;
    D.off = cut < 0.45 ? Math.sin(cut * 57 + e.seed * 40) + (fr ? cut : 0.45 - cut) * 3 > 0.35 : V.fr;
    V.droop += ((fr ? 0.13 : 0) - V.droop) * Math.min(1, dt * (fr ? 2.6 : 1.8));
    D.droop = V.droop;
    D.over = null;
    D.r = r;
    D.g = g;
    D.b = b;
    const inside = this.seen(x, y, z, s.hl + (E.fly ? 0.5 : 0.3));
    if (inside) {
      s.draw(V.root, D);
      if (this.night > 0.3 && !E.fly && !e.hid) {
        const m = LAMP[e.type] || LAMP.boss,
          n = s.hull.z1 * s.scale;
        this.lamps.add(
          x + Math.sin(e.ryaw) * n,
          y - Math.sin(V.sp) * n,
          z + Math.cos(e.ryaw) * n,
          e.ryaw,
          m[0] * s.scale,
          m[1] * s.scale,
          fr ? 0.15 : 1,
          Math.tan(V.sp)
        );
      }
    } else if (GUNS[e.type]) s.pose(V.root, D); // les bouches restent justes hors champ
    if (dt <= 0 || e.hid) return; // sous terre : ni tir, ni poussière, ni fumée
    if (vis && GUNS[e.type] && !fr) this.guns(e, V, s, x, z, dt);
    if (!E.fly) this.track(e, V, s, x, z, sd, d);
    if (!vis || !inside) return;
    if (!E.fly) this.wake(e, V, s, gy, x, z, dt);
    else if (e.type === 'heli' || e.type === 'boss_heli') this.wash(e.x, e.z, y, E.r, dt);
    // --- dégâts visibles : fumée claire, fumée noire, puis flammes ; un camion perd ses passagers, un pneu éclate
    if (hpf < 0.75) {
      a3.copy(s.eng).applyMatrix4(V.root);
      const k = 0.55 + E.r;
      if (hpf < 0.5) {
        for (let i = many(dt * (hpf < 0.25 ? 15 : 9) * F.k * this.calm); i > 0; i--)
          this.smoke(a3.x, a3.y + 0.04, a3.z, R(-0.1, 0.1), R(0.45, 0.8), R(-0.1, 0.1), 0.09 * k, 0.5 * k, 1.5, hpf < 0.25 ? 0.07 : 0.16, 0.62);
        if (hpf < 0.28)
          for (let i = many(dt * 13 * F.k); i > 0; i--)
            this.flame(a3.x + R(-0.12, 0.12) * k, a3.y - 0.05, a3.z + R(-0.12, 0.12) * k, 0.15 + E.r * 0.28, 0.55, 0, 0.55, 0);
      } else if (Math.random() < dt * 5 * F.k) this.smoke(a3.x, a3.y, a3.z, 0, 0.5, 0, 0.06 * k, 0.32 * k, 1.1, 0.42, 0.4);
      if (e.type === 'truck' && this.onBail && hpf < 0.55 - V.fell * 0.13 && V.fell < 3) {
        // touché : un homme bascule par-dessus la ridelle
        V.fell++;
        V.crew = V.fell / 11;
        const q = Math.random() < 0.5 ? 1 : -1,
          c = Math.cos(e.ryaw),
          n = Math.sin(e.ryaw);
        this.onBail(x - n * 0.4 + c * q * 0.42, z - c * 0.4 - n * q * 0.42, { n: 1, dx: c * q, dz: -n * q, fire: e.burnT > 0 });
      }
      if (s.tread && s.tread.k && hpf < 0.38 && !V.lean) V.lean = (e.seed < 0.5 ? -1 : 1) * (e.type === 'jeep' ? 0.075 : 0.045);
      if (V.lean && V.v > 0.2 && Math.random() < dt * 14 * F.k) {
        const q = Math.sign(V.lean) * s.tread.x * s.scale,
          l = s.tread.z0 * s.scale;
        this.sparks(x + Math.sin(e.ryaw) * l - Math.cos(e.ryaw) * q, gy + 0.03, z + Math.cos(e.ryaw) * l + Math.sin(e.ryaw) * q, 2, 1, 0.03);
      }
    }
    if (e.burnT > 0 && Math.random() < dt * 12 * F.k) this.flame(x + R(-0.5, 0.5) * E.r, y + 0.16, z + R(-0.5, 0.5) * E.r, 0.2, 0.5, 0, 0.6, 0);
    if (fr && t - V.frT < 2.5 && Math.random() < dt * 9 * F.k) {
      a3.copy(s.eng).applyMatrix4(V.root);
      this.smoke(a3.x, a3.y, a3.z, R(-0.05, 0.05), R(0.3, 0.5), R(-0.05, 0.05), 0.06, 0.34 + E.r * 0.3, 1.4, 0.2, 0.5);
    }
    if (fr && Math.random() < dt * 7) this.sparks(x + R(-0.5, 0.5) * E.r, y + 0.28, z + R(-0.5, 0.5) * E.r, 2, 0.9, 0.045, [1.5, 3, 6]);
    // leurres des aéronefs touchés
    if (V.fl > 0) V.fl -= dt;
    else if (/heli|uav|wing/.test(e.type) && world.t - (e.hit ?? -9) < 0.12) {
      V.fl = R(3, 4.6);
      this.flares(x, y, z, e, E.boss ? 9 : e.type === 'uav' ? 4 : 6);
    }
  }
  /** suspension d'un véhicule terrestre */
  ride(e, V, s, dv, dyaw, dt, x, z) {
    const K = RIDE[e.type] || RIDE.boss,
      t = this.t;
    // dévers de la route
    if (V.cut || Math.hypot(x - V.sx, z - V.sz) > 0.12) {
      const W = 0.3,
        c = Math.cos(e.ryaw),
        n = Math.sin(e.ryaw);
      V.sx = x;
      V.sz = z;
      V.srT = this.deck(x, z) !== null ? 0 : Math.atan2(this.h(x + c * W, z - n * W) - this.h(x - c * W, z + n * W), 2 * W);
    }
    const f = V.cut ? 1 : Math.min(1, dt * 7);
    V.cut = false;
    V.sp += (clamp(V.spT || 0, -0.42, 0.42) - V.sp) * f;
    V.sr += (clamp(V.srT || 0, -0.25, 0.25) + V.lean - V.sr) * f;
    // ressorts : l'accélération fait cabrer, le freinage fait plonger, le virage fait rouler
    // (le passage de la course d'entrée à l'allure normale, borné, ne fait pas piquer la caisse du nez)
    V.pv -= clamp(dv, -6 * dt, 6 * dt) * K.soft * 2.1;
    const b = V.bump;
    V.bump = V.dist * 0.16 + e.seed * 31;
    if (Math.floor(b) !== Math.floor(V.bump)) {
      // ornière
      V.pv += R(-0.55, 0.55) * K.bump;
      V.rv += R(-0.6, 0.6) * K.bump;
      V.hv -= R(0.2, 0.7) * K.bump;
    }
    const w = K.w,
      c = 2 * K.z * w,
      rT = clamp(V.v * V.yr * K.roll, -0.12, 0.12),
      buzz = Math.min(1, V.v * 1.5) * K.bump,
      dph = V.dist * 2.1 + e.seed * 50;
    const n = Math.max(1, Math.ceil(dt / 0.02)),
      q = dt / n;
    for (let i = 0; i < n; i++) {
      V.pv += (-w * w * (V.p - Math.sin(dph * 0.83) * 0.011 * buzz) - c * V.pv) * q;
      V.rv += (-w * w * (V.r - rT - Math.sin(dph * 1.13 + 1) * 0.013 * buzz) - c * V.rv) * q;
      V.hv += (-w * w * 2.2 * (V.h - Math.sin(dph) * 0.016 * buzz) - c * 1.5 * V.hv) * q;
      V.p = clamp(V.p + V.pv * q, -0.16, 0.16);
      V.r = clamp(V.r + V.rv * q, -0.16, 0.16);
      V.h = clamp(V.h + V.hv * q, -0.14, 0.14);
    }
    if (V.v < 0.05) V.h += Math.sin(t * 71 + e.seed * 9) * 0.0022; // moteur au ralenti
    // braquage d'après la courbure de la trajectoire
    const wb = s.tread ? (s.tread.z1 - s.tread.z0) * s.scale : 0.5;
    V.steer += (clamp(Math.atan2(wb * V.yr, Math.max(0.15, V.v)) * 1.25, -0.62, 0.62) - V.steer) * Math.min(1, dt * 7);
    if (GUNS[e.type] && V.tg) V.ty[0] -= dyaw; // tourelle stabilisée
  }
  /** vol : inclinaison, micro-corrections des drones */
  fly(e, V, dv, dt) {
    const t = this.t,
      sd = e.seed,
      type = e.type;
    if (type === 'drone') {
      V.jt -= dt;
      if (V.jt <= 0) {
        V.jt = R(0.12, 0.6);
        V.jtx = R(-0.12, 0.12);
        V.jtz = R(-0.12, 0.12);
        V.jty = R(-0.07, 0.07);
      }
      let ax = 0,
        az = 0;
      const m = Math.ceil(dt / 0.02),
        q = dt / m;
      for (let i = 0; i < m; i++) {
        ax = (V.jtx - V.jx) * 130 - V.jvx * 13;
        az = (V.jtz - V.jz) * 130 - V.jvz * 13;
        V.jvx += ax * q;
        V.jvz += az * q;
        V.jx += V.jvx * q;
        V.jz += V.jvz * q;
      }
      V.jy += ((V.jty || 0) - V.jy) * Math.min(1, dt * 7);
      const c = Math.cos(e.ryaw),
        n = Math.sin(e.ryaw),
        k = Math.min(1, dt * 16);
      V.p += (clamp(0.16 + V.v * 0.16 + Math.abs(V.yr) * 0.09 + (ax * n + az * c) * 0.034, -0.6, 0.8) - V.p) * k;
      V.r += (clamp(-(ax * c - az * n) * 0.036 - V.yr * 0.4, -0.75, 0.75) - V.r) * k;
      V.spin += dt * 38;
      return;
    }
    const heli = type === 'heli' || type === 'boss_heli',
      big = e.E.boss ? 0.6 : 1,
      pT = heli ? 0.02 + V.v * 0.24 * big : V.v * 0.03,
      w = 3.4 * big;
    V.pv += dv * (heli ? 0.9 : 0.35);
    V.pv += (w * w * (pT + Math.sin(t * 0.7 + sd * 11) * 0.018 - V.p) - 2 * 0.42 * w * V.pv) * dt;
    const rm = type === 'uav' ? 0.75 : 0.5; // une voilure fixe se couche franchement dans ses virages
    V.rv += (w * w * (clamp(-V.yr * (heli ? 0.9 : 1.6), -rm, rm) + Math.sin(t * 0.9 + sd * 7) * 0.05 - V.r) - 2 * 0.5 * w * V.rv) * dt;
    V.p += V.pv * dt;
    V.r += V.rv * dt;
    V.jy = heli ? Math.sin(t * 1.3 + sd * 5) * 0.03 : 0;
    V.spin += dt * (type === 'boss_heli' ? 17 : heli ? 23 : 34);
  }
  /** pointage des tourelles vers la tour la plus proche, avec inertie */
  point(e, V, x, z, dt, fr) {
    const A = GUNS[e.type];
    if (e.aimX !== undefined && (V.ax !== e.aimX || V.az !== e.aimZ)) {
      V.ax = e.aimX;
      V.az = e.aimZ;
      V.aim = 1.4; // tir de neutralisation du boss : la tourelle garde sa cible
    }
    if (V.aim > 0) V.aim -= dt;
    V.scan -= dt;
    if (V.scan <= 0) {
      V.scan = R(0.3, 0.5);
      V.tg = null;
      let b = A[0].rng;
      for (const w of this.world.towers) {
        const d = Math.hypot(w.x - x, w.z - z) - (w === V.last ? 0.5 : 0); // ne change pas de cible pour un rien
        if (d < b && d > 0.3) {
          b = d;
          V.tg = w;
        }
      }
      V.last = V.tg;
    }
    const tx = V.aim > 0 ? V.ax : V.tg ? V.tg.x : null,
      tz = V.aim > 0 ? V.az : V.tg ? V.tg.z : null;
    V.err = tx === null ? 9 : Math.abs(wrap(Math.atan2(tx - x, tz - z) - e.ryaw));
    if (fr) return;
    for (const g of A) {
      if (g.turn === undefined) continue;
      const i = g.ty,
        // dans un tunnel, le canon reste dans l'axe
        to = e.hid ? 0 : tx === null ? Math.sin(this.t * 0.45 + e.seed * 20 + i) * 0.5 : Math.atan2(tx - x, tz - z) - e.ryaw,
        er = wrap(to - V.ty[i]),
        k = tx === null && !e.hid ? 0.35 : 1,
        m = g.turn * 3.2 * dt;
      V.tw[i] += clamp(clamp(er * 5, -g.turn * k, g.turn * k) - V.tw[i], -m, m);
      V.ty[i] = wrap(V.ty[i] + V.tw[i] * dt);
      if (i === 0) V.er0 = Math.abs(er);
      else V['er' + i] = Math.abs(er);
    }
  }
  /** tirs visuels vers la tour visée */
  guns(e, V, s, x, z, dt) {
    const A = GUNS[e.type],
      F = this.fx;
    for (let i = 0; i < A.length; i++) {
      const g = A[i];
      V.cd[i] -= dt;
      const w = V.tg;
      if (V.cd[i] > 0 || !w || e.s < 0.4) continue;
      const err = g.fix ? V.err : ((g.ty ? V['er' + g.ty] : V.er0) ?? 9);
      if (err > (g.fix || 0.07)) continue;
      const n = g.mz[V.mz++ % g.mz.length],
        p = s.point(n, v3);
      if (!p) continue;
      const first = !V.go || !V.go[i];
      (V.go = V.go || [])[i] = true;
      if (--V.left[i] <= 0) {
        V.left[i] = Math.round(R(g.n[0], g.n[1]));
        V.cd[i] = R(g.wait[0], g.wait[1]);
        V.go[i] = false;
      } else V.cd[i] = g.gap;
      if (this.shots < 1) continue;
      this.shots--;
      const c = g.k === 'cannon',
        sp = c ? 0.12 : 0.3,
        px = p.x,
        py = p.y,
        pz = p.z,
        tx = w.x + R(-sp, sp),
        tz = w.z + R(-sp, sp),
        ty = this.h(w.x, w.z) + R(0.15, 0.6),
        L = Math.hypot(tx - px, tz - pz);
      F.enemyShot(px, py, pz, tx, ty, tz, g.k);
      if (first || c) this.sound(px, pz, c ? 'enemy_cannon' : 'enemy_mg', c ? 0.8 : 0.45);
      this.q.push({ t: L / 26, x: tx, y: ty, z: tz, c });
      if (c) {
        const a = Math.atan2(tx - px, tz - pz),
          dx = Math.sin(a),
          dz = Math.cos(a);
        for (let j = many(5 * F.k); j > 0; j--)
          this.smoke(px + dx * 0.1, py, pz + dz * 0.1, dx * R(0.4, 1.8), R(0, 0.25), dz * R(0.4, 1.8), 0.07, 0.34, 0.9, 0.62, 0.5, 2.6);
        this.puffs(px, this.h(px, pz) + 0.04, pz, 0.3, many(4 * F.k));
        F.light && F.light(px, py + 0.2, pz, 9, [1, 0.6, 0.25], 3.2, 0.16);
        if (n === 'muzzle1') V.rec2 = g.rec;
        else V.rec = g.rec;
      } else if (g.rec) V.rec = g.rec;
      if (g.kick) {
        // recul de caisse selon l'axe du tube
        const a = V.ty[g.ty || 0],
          k = (RIDE[e.type] || RIDE.boss).soft * g.kick;
        V.pv -= Math.cos(a) * k * 0.85;
        V.rv += Math.sin(a) * k * 0.95;
        V.hv -= k * 0.12;
      }
    }
  }
  /** empreintes : ruban frais, ornières durables, corps passés sous les chenilles ; sert aussi hors champ */
  track(e, V, s, x, z, sd, d) {
    const T = s.tread;
    if (!T) return;
    const k = s.scale,
      dx = Math.sin(e.ryaw),
      dz = Math.cos(e.ryaw),
      ox = T.x * k;
    V.cr += d;
    if (V.cr > 0.15 && V.v > 0.04) {
      const l = V.cr;
      V.cr = 0;
      V.r0 = Math.max(0, V.r0 - l);
      V.r1 = Math.max(0, V.r1 - l);
      if (this.onCrush && !e.hid)
        for (const q of [1, -1])
          if (this.onCrush(x + dx * s.fwd * 0.7 + dz * ox * q, z + dz * s.fwd * 0.7 - dx * ox * q, T.w * k * 0.5 + 0.05, dx, dz)) {
            if (q > 0) V.r0 = R(1.2, 2.1);
            else V.r1 = R(1.2, 2.1);
            if (T.k) V.hv += 0.5; // la roue saute
          }
      V.ram = (V.ram || 0) + l;
      if (this.onRam && !T.k && V.ram > 0.35) {
        // un char renverse ce qui dépasse sur la route : barrières, poteaux, petits arbres
        V.ram = 0;
        for (const q of [1, -1]) this.onRam(x + dx * s.hl + dz * s.hw * q, z + dz * s.hl - dx * s.hw * q, 0.2, dx, dz);
      }
    }
    if (this.units && this.units.gore === false) V.r0 = V.r1 = 0; // réglage coupé : les chenilles ne portent plus de sang
    const m = V.tx === undefined ? 1 : Math.hypot(x - V.tx, z - V.tz),
      r0 = Math.min(1, V.r0 * 0.8),
      r1 = Math.min(1, V.r1 * 0.8);
    if (m > 0.55 || (m > 0.17 && (r0 || r1 || Math.abs(dx * V.tdz - dz * V.tdx) > 0.07))) {
      const hw = (T.x + T.w / 2) * k,
        inner = clamp((T.x - T.w / 2) / (T.x + T.w / 2), 0, 0.95);
      V.wet = this.wet(x, z);
      V.deck = this.deck(x, z) !== null;
      if (V.wet || V.deck) {
        // pas d'empreinte dans l'eau (débarquement : gerbes et sillage) ni sur un plancher
        V.tx = x;
        V.tz = z;
        V.tdx = dx;
        V.tdz = dz;
        V.wet && this.fx.shock && this.fx.shock(x, 0, z, T.x * k * R(4, 6), 1, 0.35, [0.6, 0.7, 0.74]);
      } else {
        const a = (T.k ? 0.36 : 0.5) * clamp((sd - this.map.paths[e.path].seen) / FONDU, 0, 1);
        this.trails.add(V, x, z, dx, dz, hw, inner, T.k, (T.k ? 0.22 : 0.17) * k, a, this.t, r0, r1);
        const s1 = sd - s.aft;
        if (V.rs !== undefined && !e.hid) this.ruts.add(e.path, V.rs, s1, T.k, T.k ? 0.13 : e.E.boss ? 0.5 : 0.24);
        V.rs = s1;
      }
    }
  }
  /** poussière : deux filets derrière les roues */
  wake(e, V, s, gy, x, z, dt) {
    const T = s.tread,
      K = RIDE[e.type] || RIDE.boss,
      F = this.fx;
    if (!T || V.v <= 0.06) return;
    const k = s.scale,
      dx = Math.sin(e.ryaw),
      dz = Math.cos(e.ryaw),
      ox = T.x * k,
      wet = V.wet,
      c = wet ? FOAM : this.dustCol(),
      f = Math.min(1.35, V.v * 1.9) * K.dust * (V.deck ? 0.3 : 1);
    for (let i = many(dt * 15 * F.k * Math.min(1.4, f) * this.calm); i > 0; i--) {
      const d = Math.random() < 0.5 ? -1 : 1,
        bz = (Math.random() < 0.84 ? T.z0 : T.z1 * R(-0.4, 1)) * k - 0.08,
        px = x + dx * bz + dz * ox * d,
        pz = z + dz * bz - dx * ox * d,
        u = R(0.8, 1.25);
      this.smoke(
        px,
        wet ? 0.05 : gy + 0.05,
        pz,
        -dx * 0.2 * V.v + dz * d * R(0, 0.16),
        wet ? 0.03 : R(0.1, 0.3) * (0.6 + f * 0.4),
        -dz * 0.2 * V.v - dx * d * R(0, 0.16),
        0.07 * u,
        (0.2 + 0.24 * f) * u,
        1 + 0.5 * f,
        c,
        wet ? 0.42 : 0.17 + 0.07 * f - (0.06 + 0.02 * f) * this.pale,
        1.1,
        wet ? 0 : 0.35,
        wet ? 1 : 0
      );
    }
    // gaz d'échappement à l'accélération
    if (V.pv < -0.25 && Math.random() < dt * 9 * F.k) {
      a3.copy(s.eng).applyMatrix4(V.root);
      this.smoke(a3.x, a3.y, a3.z, -dx * 0.2, R(0.25, 0.5), -dz * 0.2, 0.05, 0.3, 0.9, 0.13, 0.4);
    }
  }
  /** souffle du rotor au sol : poussière ou embruns qui s'écartent */
  wash(x, z, y, r, dt) {
    const F = this.fx;
    // sur l'eau : rides qui s'élargissent sous l'appareil
    if (F.shock && Math.random() < dt * 5 && this.wet(x, z))
      F.shock(x, Math.max(this.h(x, z), -0.05) + 0.03, z, r * R(2.2, 3.4), 0.8, 0.3, [0.55, 0.66, 0.7]);
    for (let i = many(dt * 36 * F.k); i > 0; i--) {
      const a = R(0, 6.28),
        d = r * R(0.6, 1.5),
        px = x + Math.cos(a) * d,
        pz = z + Math.sin(a) * d,
        w = this.wet(px, pz),
        v = R(0.9, 1.7) * (w ? 1.3 : 0.7 + r * 0.5);
      this.smoke(
        px,
        w ? Math.max(this.h(px, pz), -0.05) + 0.03 : this.h(px, pz, y) + 0.09,
        pz,
        Math.cos(a + 0.5) * v,
        w ? R(0.02, 0.12) : R(0.05, 0.25),
        Math.sin(a + 0.5) * v,
        w ? 0.14 : 0.1,
        0.4 + r * 0.42,
        1,
        w ? MIST : this.dustCol(),
        w ? 0.24 : 0.36,
        1.5,
        0,
        1
      );
    }
  }
  flares(x, y, z, e, n) {
    const F = this.fx;
    for (let i = 0; i < n; i++) {
      const d = i % 2 ? 1 : -1,
        s = R(0.9, 1.9),
        q = F.glow.add({
          x,
          y: y - 0.05,
          z,
          vx: e.dz * d * s - e.dx * 0.5 + R(-0.3, 0.3),
          vy: R(0.1, 1.1),
          vz: -e.dx * d * s - e.dz * 0.5 + R(-0.3, 0.3),
          grav: 1.7,
          drag: 0.7,
          life: R(1, 1.5),
          s0: 0.11,
          s1: 0.07,
          r: 5.4,
          g: 3.4,
          b: 1.8,
          fout: 0.25
        });
      if (q) this.bits.push(q);
    }
    if (this.bits.length > 60) this.bits.splice(0, this.bits.length - 60);
  }

  // ------------------------------------------------ destruction
  /** tôles projetées autour d'un point ; dir : sens du coup ; n : nombre ; f : force */
  burst(w, x, y, z, n, f, dx = 0, dz = 0, kinds) {
    const c = w.tint,
      K = kinds || (w.s.belts.length ? [D_PLATE, D_LINKS, D_LINKS, D_CHUNK, D_BEAM, D_PANEL] : [D_PLATE, D_PANEL, D_CHUNK, D_BEAM]);
    for (let i = many(n * (0.35 + 0.65 * this.fx.k)); i > 0; i--) {
      const a = R(0, 6.28),
        v = R(0.5, 2.3) * f,
        h = R(0.16, 0.8);
      this.shards.add(
        K[(Math.random() * K.length) | 0],
        x + R(-0.15, 0.15),
        y + R(0, 0.15),
        z + R(-0.15, 0.15),
        Math.cos(a) * v + dx * 1.5 * f,
        Math.min(4.2, R(1.6, 4) * Math.sqrt(f)),
        Math.sin(a) * v + dz * 1.5 * f,
        R(0.3, 0.8) * R(0.55, 1) * w.s.scale * (w.big ? 1.5 : w.E.r < 0.3 ? 0.5 : 1.15),
        [c[0] * h, c[1] * h, c[2] * h],
        w.E.r > 0.3 && Math.random() < 0.45 ? R(0.4, 0.9) : 0 // un éclat de drone est trop petit pour porter une flamme
      );
    }
  }
  /** détache une pièce du modèle (tourelle, antenne, rotor de queue) avec tout ce qu'elle porte : elle devient un corps libre */
  tear(w, k, vx, vy, vz, spin) {
    if (k < 0 || w.over[k] || (w.hide >> k) & 1) return null;
    this.fill(w);
    w.s.pose(w.root, this.D);
    const r = w.s.rigs[k],
      b = (r && r.box) || { x0: -0.4, x1: 0.4, y0: -0.2, y1: 0.4, z0: -0.4, z1: 0.6 },
      p = corners(b),
      mz = w.s.asm.pts.muzzle0;
    if (mz && mz.part === k && mz.pos.z > b.z1) p.push(mz.pos.clone());
    const o = new Rigid(w.s.wm[k], w.s.scale, new V3((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, (b.z0 + b.z1) / 2), p);
    o.rad = clamp(Math.max(b.x1 - b.x0, b.z1 - b.z0) * 0.5 * w.s.scale, 0.12, 0.7);
    o.part = k;
    o.t = 0;
    const q = this.lob(w, o.p.x, o.p.y, o.p.z, vx, vy, vz, o.rad),
      a = R(0, 6.28);
    o.v.set(q[0], vy, q[1]);
    o.w.set(Math.cos(a) * spin, R(-2, 2), Math.sin(a) * spin);
    w.over[k] = o.m;
    w.free.push(o);
    if (w.s.asm.parts[k].kind === T_TUR) w.crew = 1; // le chef de char ou le tireur était dedans
    return o;
  }
  kill(e, ev) {
    const s = this.sets[e.type];
    if (!s) return;
    if (e.hid) return this.muffled(e);
    const E = e.E,
      x = e.rx ?? e.x,
      z = e.rz ?? e.z,
      y = e.ry ?? this.h(x, z),
      V = e.vh || this.state(e, s, x, z),
      u = s.mat.userData.u,
      amt = u ? u.uTintAmt.value * 0.6 : 0,
      tc = u ? u.uTint.value : C.set(0.3, 0.3, 0.3),
      W = ev.w || '',
      dt = ev.dt || 'he',
      big = HIT.test(W) || dt === 'he',
      huge = HUGE.test(W),
      mine = /mine/.test(W),
      pierce = !huge && (PIERCE.test(W) || dt === 'ap'),
      force = big ? clamp(0.6 + 0.35 * (ev.near ?? 0.5) + 0.2 * Math.min(3, ev.pow ?? 0.5), 0.6, 1.5) * (huge ? 1.3 : 1) : 0.6,
      dx = ev.dx ?? 0,
      dz = ev.dz ?? 0,
      w = {
        e,
        s,
        V,
        E,
        big: E.boss,
        x,
        y,
        z,
        yaw: e.ryaw ?? 0,
        t: 0,
        te: 0, // temps depuis la déflagration
        root: new M4(),
        mode: E.fly ? 'air' : 'sol',
        v: e.v || V.v || 0,
        yv: 0,
        vx: 0,
        vz: 0,
        vy: 0,
        pitch: V.p,
        roll: V.r,
        p: V.p,
        pv: V.pv,
        r: V.r,
        rv: V.rv,
        h: V.h,
        hv: V.hv,
        soot: Math.max(0.35, this.D.soot),
        heat: 0.6,
        crumple: 0,
        crew: E.drops ? 1 : V.crew, // les passagers d'un transport sont de vrais ennemis, que la règle du jeu fait descendre
        melt: 0,
        hole: null,
        jet: 0,
        hide: 0,
        over: {},
        free: [],
        q: [],
        feu: [],
        dx,
        dz,
        force,
        rpm: E.fly ? 1 : 0,
        spin: V.spin,
        mort: MORT[
          huge ? 'souffle' : mine ? 'mine' : big ? (pierce ? 'obus' : 'souffle') : dt === 'energy' ? 'arc' : dt === 'fire' ? 'feu' : 'balles'
        ],
        tint: [0.085 + tc.r * 0.3 * amt, 0.088 + tc.g * 0.3 * amt, 0.092 + tc.b * 0.3 * amt]
      };
    this.rootFor(e.type, x, y, z, w.yaw, E.fly ? w.pitch : V.sp, E.fly ? w.roll : V.sr, w.root);
    this.wrecks.push(w);
    if (E.fly) return this.killAir(w, big);
    const cy = y + s.hull.y1 * s.scale * 0.6,
      // sens du coup dans le repère de la caisse
      lx = Math.cos(w.yaw) * dx - Math.sin(w.yaw) * dz,
      lz = Math.sin(w.yaw) * dx + Math.cos(w.yaw) * dz;
    w.pv += lz * force * 1.3;
    w.rv -= lx * force * 1.5;
    if (E.boss) return this.killBoss(w);
    if (pierce) this.pierce(w, lx, lz);
    if (dt === 'energy') this.sparks(x, cy, z, 14, 2, 0.05, [1.6, 3.2, 7]);
    if (this.voute(w)) this.eclate(w);
    else if (mine || (e.type === 'jeep' && big && !huge)) {
      // soulevé d'un bloc, il éclate en l'air
      this.tumble(w, dx * 1.15 * force, R(2.5, 3.3), dz * 1.15 * force, R(2.6, 4.6), dz, -dx);
      w.q.push([R(0.12, 0.22), 'eclate']);
      this.puffs(x, y + 0.05, z, 0.7, many(6 * this.fx.k));
      for (let i = many(7 * this.fx.k); i > 0; i--)
        this.flame(x + R(-0.25, 0.25), y + 0.05, z + R(-0.25, 0.25), R(0.3, 0.5), 0.35, R(-0.9, 0.9), R(0.8, 2.2), R(-0.9, 0.9));
    } else if (big && Math.random() < (E.cls === 'heavy' ? 0.7 : 0.85)) this.eclate(w);
    else {
      // désemparé une demi-seconde au plus : embardée, feu qui gicle par les trappes, équipage qui saute, puis tout part
      const d = R(0.3, 0.5);
      w.jet = d;
      w.yv = R(0.6, 1.8) * (Math.random() < 0.5 ? -1 : 1);
      this.sparks(x, cy, z, dt === 'fire' ? 4 : 18, 2.2, 0.05);
      this.burst(w, x, cy, z, 2, 0.6, dx, dz);
      w.q.push([R(0.02, 0.15), 'bail'], [d, 'eclate']);
    }
  }
  /** flèche ou charge creuse : trou rougi à l'entrée, métal en fusion soufflé de l'autre côté */
  pierce(w, lx, lz) {
    const b = w.s.hull,
      F = this.fx,
      l = Math.hypot(lx, lz) || 1,
      ux = lx / l,
      uz = lz / l,
      cz = (b.z0 + b.z1) / 2,
      // sortie du cadre dans la direction donnée
      k = Math.min(Math.abs(ux) > 1e-3 ? (b.x1 * 0.94) / Math.abs(ux) : 99, Math.abs(uz) > 1e-3 ? ((b.z1 - b.z0) * 0.47) / Math.abs(uz) : 99),
      y = b.y0 + (b.y1 - b.y0) * R(0.55, 0.78);
    w.hole = [-ux * k, y, cz - uz * k + R(-0.3, 0.3), 0.45];
    w.melt = 1;
    const { dx, dz } = w;
    a3.set(w.hole[0], y, w.hole[2]).applyMatrix4(w.root);
    const ix = a3.x,
      iy = a3.y,
      iz = a3.z;
    a3.set(ux * k, y - 0.1, cz + uz * k).applyMatrix4(w.root);
    const ox = a3.x,
      oy = a3.y,
      oz = a3.z,
      gy = this.h(ox, oz) + 0.012;
    // entrée : gerbe courte qui revient vers le tireur ; sortie : long jet incandescent
    for (const [px, py, pz, d, n, v0, v1, sp] of [
      [ix, iy, iz, -1, 16, 1.5, 4.5, 0.75],
      [ox, oy, oz, 1, 60, 3, 11, 0.24]
    ])
      for (let i = many(n * (0.4 + 0.6 * F.k)); i > 0; i--) {
        const v = R(v0, v1),
          hot = R(0.6, 1);
        F.spark.add({
          x: px,
          y: py,
          z: pz,
          vx: (dx * d + R(-sp, sp)) * v,
          vy: R(-0.12, 0.5) * v * (d > 0 ? 0.7 : 1) + 0.4,
          vz: (dz * d + R(-sp, sp)) * v,
          grav: 6.5,
          drag: 1.3,
          life: R(0.4, 1.15),
          s0: R(0.024, 0.055),
          s1: 0.01,
          gy,
          r: 11 * hot,
          g: 7 * hot * hot,
          b: 3 * hot * hot * hot,
          fout: 0.5
        });
      }
    F.glow.add({ x: ix, y: iy, z: iz, s0: 0.75, s1: 0.3, life: 0.16, r: 7, g: 5, b: 3, fout: 0.8 });
    F.glow.add({ x: ox + dx * 0.15, y: oy, z: oz + dz * 0.15, s0: 1, s1: 0.4, life: 0.2, r: 6, g: 3.4, b: 1.4, fout: 0.8 });
    for (let i = many(6 * F.k); i > 0; i--)
      this.smoke(ox, oy, oz, dx * R(0.5, 2.6), R(0, 0.4), dz * R(0.5, 2.6), 0.07, R(0.3, 0.5), 1.1, 0.4, 0.5, 2.4);
  }
  /** bouche de tunnel la plus proche, à moins de d cases */
  bouche(x, z, d = 1e9) {
    let b = null;
    for (const t of (this.world && this.world.map.tunnels) || [])
      for (const o of t.ends) {
        const l = Math.hypot(o.x - x, o.z - z);
        if (l < d) {
          d = l;
          b = o;
        }
      }
    return b;
  }
  /** engin au sol dont le milieu est sous la voûte d'un tunnel, tout près d'une bouche : la bouche, sinon null */
  voute(w) {
    const b = w.E.fly ? null : this.bouche(w.x, w.z, 1.8);
    return b && (w.x - b.x) * b.dx + (w.z - b.z) * b.dz < (w.big ? 0.4 * w.s.hl : 0.12) ? b : null;
  }
  /** un feu ou une détonation qui viendrait sous la butte d'un tunnel est ramené devant sa bouche ; renvoie cette bouche, sinon null */
  jour(p) {
    const h = this.fx.h(p.x, p.z);
    if (h - this.low(p.x, p.z) < 0.3 || p.y > h) return null;
    const b = this.bouche(p.x, p.z);
    if (b) p.set(b.x + b.dx * 0.25, Math.min(p.y, this.low(b.x, b.z) + 0.6), b.z + b.dz * 0.25);
    return b;
  }
  /** véhicule détruit dans un tunnel : rien à voir, sinon le souffle qui ressort par la bouche la plus proche */
  muffled(e) {
    const b = this.bouche(e.x, e.z);
    if (!b) return;
    const y = this.h(b.x, b.z);
    for (let i = many(16 * this.fx.k); i > 0; i--) {
      const v = R(0.5, 2.4),
        s = R(-0.35, 0.35);
      this.smoke(b.x - b.dz * s, y + R(0.15, 0.7), b.z + b.dx * s, b.dx * v, R(0.1, 0.5), b.dz * v, 0.2, R(0.6, 1), 2.2, R(0.1, 0.24), 0.6, 1.4);
    }
    for (let i = many(5 * this.fx.k); i > 0; i--)
      this.flame(b.x + R(-0.2, 0.2), y + R(0.1, 0.5), b.z + R(-0.2, 0.2), R(0.25, 0.45), 0.45, b.dx * R(0.8, 2), 0.3, b.dz * R(0.8, 2));
  }
  /** aéronef : il éclate en l'air sous un gros coup, sinon il tombe et tout saute en touchant le sol */
  killAir(w, big) {
    const { x, y, z, E, s, e, dx, dz, force } = w,
      F = this.fx,
      queue = s.asm.parts.findIndex(p => p.kind === T_TAIL),
      heli = s.asm.parts.some(p => p.kind === T_SPIN);
    w.vx = e.dx * w.v;
    w.vz = e.dz * w.v;
    w.soot = 0.5;
    if (E.boss) {
      w.sink = 0.5; // vitesse de chute, augmentée étape par étape
      w.q.push(
        [0, 'blast'],
        [0.15, 'det'],
        [0.45, 'det'],
        [0.75, 'fail'],
        [0.8, 'blast'],
        [1.15, 'det'],
        [1.5, 'blast'],
        [1.85, 'det'],
        [2.2, 'det']
      );
      w.spinT = heli ? 2.1 : 0.7;
      w.down = heli ? 0.55 : 0.8;
      return;
    }
    if (big && (E.r < 0.3 || force > 1.35 || Math.random() < 0.5)) return this.eclate(w);
    this.sparks(x, y, z, 10, 2.2, 0.05);
    for (let i = many(5 * F.k); i > 0; i--) this.flame(x + R(-0.1, 0.1), y, z + R(-0.1, 0.1), R(0.2, 0.36), 0.45, R(-0.4, 0.4), 0.3, R(-0.4, 0.4));
    if (heli && E.r > 0.3) {
      // rotor de queue perdu : vrille jusqu'au sol
      this.boom(x, y, z, 0.35 + E.r * 0.5, true);
      this.burst(w, x, y, z, 4, 0.8 * force + 0.3, dx, dz);
      this.tear(w, queue, -e.dx * 1.2 + R(-0.8, 0.8), R(1, 2.2), -e.dz * 1.2 + R(-0.8, 0.8), R(12, 20));
      w.spinT = R(6, 8) * (Math.random() < 0.5 ? -1 : 1);
      w.down = R(1.5, 2.1);
    } else {
      this.burst(w, x, y, z, 3, 0.75, dx * 0.7, dz * 0.7, [D_BEAM, D_BEAM, D_CHUNK, D_PLATE]);
      this.tumble(w, dx * force * 1.2 + w.vx, R(0.2, 1), dz * force * 1.2 + w.vz, R(5, 11));
    }
  }
  /** boss au sol : détonations par étapes, de plus en plus fortes, puis tout saute */
  killBoss(w) {
    const P = w.s.asm.parts;
    let t = 0.3;
    w.q.push([0, 'blast']);
    for (let i = 0; i < 8; i++) {
      w.q.push([t, i % 3 === 2 ? 'blast' : 'det']);
      t += R(0.2, 0.36);
    }
    w.jet = 2.75;
    if (w.e.type === 'boss_train')
      w.q.push([1.1, 'part', P.findIndex(p => p.name === 'turret3')], [1.7, 'part', P.findIndex(p => p.name === 'turret2')]);
    if (w.e.type === 'boss_launcher') w.q.push([1.5, 'part', P.findIndex(p => p.name === 'missile')]);
    w.q.push([0.5, 'bail'], [2.75, 'eclate']);
    w.q.sort((a, b) => a[0] - b[0]);
    w.v *= 0.6;
  }
  /** passe la caisse entière en corps rigide */
  tumble(w, vx, vy, vz, spin, ax, az) {
    const b = w.s.hull,
      o = new Rigid(w.root, w.s.scale, new V3(0, (b.y0 + b.y1) / 2, (b.z0 + b.z1) / 2), corners(b)),
      a = R(0, 6.28);
    o.v.set(vx, vy, vz);
    if (ax === undefined) o.w.set(Math.cos(a) * spin, R(-0.4, 0.4) * spin, Math.sin(a) * spin);
    else o.w.set(ax * spin, R(-1.4, 1.4), az * spin);
    w.body = o;
    w.mode = 'rigid';
  }
  /** pales : elles cassent et partent en tournoyant */
  blades(w) {
    w.s.asm.parts.forEach((p, k) => {
      if (!p.kind || p.kind > T_PROP || (w.hide >> k) & 1 || w.over[k]) return;
      w.hide |= 1 << k;
      if (p.kind !== T_SPIN || w.E.r < 0.3) return;
      const r = p.disc.r * w.s.scale;
      a3.setFromMatrixPosition(p.world).applyMatrix4(w.root);
      const { x, y, z } = a3,
        n = 2 + ((Math.random() * 2) | 0);
      for (let i = 0; i < n; i++) {
        const a = (i / n) * 6.28 + R(0, 1.2),
          c = Math.cos(a),
          d = Math.sin(a),
          v = R(2, 4.2),
          q = this.shards.add(
            D_BLADE,
            x + c * r * 0.5,
            y,
            z + d * r * 0.5,
            c * 0.8 - d * v,
            R(0.8, 2.6),
            c * v + d * 0.8,
            r * R(0.17, 0.34),
            [1, 1, 1]
          );
        q.q.setFromAxisAngle(b3.set(0, 1, 0), -a);
        q.ax.set(R(-0.3, 0.3), 1, R(-0.3, 0.3)).normalize();
        q.w = R(12, 22);
      }
    });
  }
  /** kind : 'he' (brisant) ou 'fuel' (boule de feu grasse) ; la boule part de la caisse et non du sol, qui la couperait net */
  boom(x, y, z, s, air = false, kind = Math.random() < 0.55 ? 'fuel' : 'he') {
    this.fx.explosion(x, kind === 'fuel' ? y + 0.26 * s : y, z, s, { air: air || this.deck(x, z) !== null, kind, nodec: true, col: 0 });
  }
  /** une étape avant la déflagration */
  stage(w, k, a) {
    const { s, E } = w,
      b = s.hull,
      m = w.body ? w.body.m : w.root;
    if (k === 'eclate') return this.eclate(w);
    if (k === 'fail') return void (w.sink = 1.6); // boss volant : perte de portance
    if (k === 'bail') {
      // l'équipage saute
      const d = Math.random() < 0.5 ? 1 : -1,
        c = Math.cos(w.yaw) * d,
        n = -Math.sin(w.yaw) * d;
      if (w.crew < 1 && this.onBail && !this.wet(w.x, w.z))
        this.onBail(w.x + c * s.hw * 0.8, w.z + n * s.hw * 0.8, {
          n: E.cls === 'heavy' || E.boss ? 3 : 2,
          dx: w.dx * 0.6 + c * 0.6,
          dz: w.dz * 0.6 + n * 0.6,
          fire: w.mode === 'eclat' || w.mort === MORT.feu
        });
      w.crew = 1;
      return;
    }
    if (k === 'part' && a >= 0) {
      a3.setFromMatrixPosition(s.asm.parts[a].world).applyMatrix4(m);
      const o = this.jour(a3);
      this.boom(a3.x, a3.y, a3.z, 0.9);
      if (o) this.tear(w, a, o.dx * R(1.8, 3), R(0.7, 1.1), o.dz * R(1.8, 3), R(2, 4));
      else this.tear(w, a, R(-1.2, 1.2), R(2.4, 3.4), R(-1.2, 1.2), R(2.5, 5));
      return;
    }
    // munitions d'un boss qui cuisent
    a3.set(R(b.x0, b.x1) * 0.7, b.y0 + (b.y1 - b.y0) * R(0.5, 1), b.z0 + (b.z1 - b.z0) * R(0.1, 0.9)).applyMatrix4(m);
    this.jour(a3);
    const { x, y, z } = a3,
      fort = k !== 'det';
    this.boom(x, y, z, (fort ? 0.75 : 0.42) + E.r * 0.75, w.mode === 'air' || y - this.h(x, z) > 0.8, fort ? undefined : 'he');
    this.sparks(x, y, z, fort ? 22 : 12, 3.2, 0.055);
    this.burst(w, x, y, z, 6, 1.15);
    if (fort) w.crumple = 0.045;
    w.hv += R(0.4, 1.2);
    w.pv += R(-0.5, 0.5);
    w.rv += R(-0.6, 0.6);
    w.soot = Math.max(w.soot, 0.6);
    this.sound(x, z, 'explosion2', fort ? 0.8 : 0.5);
  }
  /**
   * Déflagration, une seule : la caisse part en morceaux (calculés par la puce, voir VERT), tourelle, antenne et pales de leur côté.
   * Sens, hauteur et souffle viennent de l'arme (MORT) et du hasard ; ce qui tomberait sur la route est poussé vers les bas-côtés.
   */
  eclate(w) {
    if (w.body) w.root.copy(w.body.m);
    const { s, E, e, mort } = w,
      F = this.fx,
      k = s.scale,
      m = w.root.elements,
      b = s.hull,
      lourd = E.cls === 'heavy' || e.type === 'repair',
      pont = this.deck(w.x, w.z) !== null,
      eau = this.wet(w.x, w.z),
      gy = this.h(w.x, w.z, w.y),
      haut = E.fly && w.y - gy > 0.5,
      droit = !w.body && !E.fly,
      V = droit && this.voute(w), // sous la voûte, rien ne monte : tout est soufflé au ras de la route par la bouche
      f = mort.f * R(0.8, 1.25) * (E.boss ? 1.6 : lourd ? 0.85 : e.type === 'jeep' ? 1.15 : 1),
      l = V ? R(4.5, 6) : Math.min(16.5, mort.l * R(0.88, 1.12) * (lourd ? 0.94 : 1)) * (haut ? 0.55 : 1),
      d = mort.d * R(0.7, 1.2) * w.force,
      c = Math.cos(w.yaw),
      n = Math.sin(w.yaw),
      // comment le sol monte ou descend de chaque côté (d'un pont, tout passe par-dessus bord), et où la place manque : tour ou paroi
      pente = [1, -1].map(i => Math.max(-0.8, (this.h(w.x + c * i * 1.1, w.z - n * i * 1.1) - w.y) / 1.1 - (i * m[1]) / k)),
      place = [1, -1].map((i, j) =>
        pente[j] > 0.4 ? -9 : Math.min(...[-0.9, 0, 0.9].map(l => this.room(w.x + c * i * 1.15 + n * l, w.z - n * i * 1.15 + c * l)))
      ),
      cote = place.map((p, j) => p > 0 || (p > -0.35 && p > place[1 - j])),
      libre = !V && (cote[0] || cote[1]);
    let px = V ? V.dx * R(16, 24) : w.dx * d,
      pz = V ? V.dz * R(16, 24) : w.dz * d;
    if (!droit) {
      const i = (cote[0] === cote[1] ? Math.random() < 0.5 : cote[0]) ? 1 : -1;
      px += c * i * 2.5;
      pz -= n * i * 2.5;
    }
    w.jeu = {
      f,
      l,
      dx: (m[0] * px + m[2] * pz) / k,
      dz: (m[8] * px + m[10] * pz) / k,
      u: droit ? [0, 1, 0] : [m[1] / k, m[5] / k, m[9] / k],
      sol: (droit ? 0 : (gy - m[13]) / k) - (eau ? 1.2 : 0),
      large: !droit ? 0 : libre ? Math.max(0.72, s.hw + 0.25) / k + (cote[0] === cote[1] ? 0 : cote[0] ? 10 : 20) : 30 + 0.7 / k,
      pente: droit && libre ? pente : [0, 0],
      // un camion ou un blindé sur deux se casse en deux grands morceaux
      coupe:
        (s.rear > 0 || /apc|jammer/.test(e.type)) && Math.random() < 0.55 ? (s.rear > 0 ? (s.front.z0 + s.tail.z1) / 2 : R(-0.6, 0.6)) || 0.01 : 0
    };
    w.kt = Math.sqrt(G / k / 25); // la puce compte avec une pesanteur de 25 m/s²
    if (droit && !V && this.room(w.x, w.z) < 2.2) this.range(w, place);
    // tourelles et antennes d'abord : elles partent de la pose de l'engin entier
    s.asm.parts.forEach((p, i) => {
      if (!i || p.hull || (p.kind && p.kind <= T_PROP) || p.parent !== 0) return;
      if (V) return void this.tear(w, i, V.dx * R(1.8, 3), R(0.7, 1.1), V.dz * R(1.8, 3), R(2, 5));
      const v = l * k * w.kt * R(0.82, 1);
      // elle aussi retombe à côté de la route
      const o = (cote[0] === cote[1] ? Math.random() < 0.5 : cote[0]) ? 1 : -1,
        r = libre ? o * R(0.75, 1.15) : 0,
        a = R(-0.6, 0.6);
      this.tear(w, i, px * 0.06 + c * r + n * a, Math.min(E.boss ? 3.4 : 4.3, v), pz * 0.06 - n * r + c * a, lourd || E.boss ? R(3, 6.5) : R(5, 11));
    });
    this.blades(w);
    w.mode = 'eclat';
    w.q.length = 0;
    w.te = 0;
    w.soot = 0.82;
    w.heat = 1.25;
    a3.set(0, (b.y0 + b.y1) / 2, (b.z0 + b.z1) / 2).applyMatrix4(w.root);
    if (V) {
      w.x = a3.x = V.x + V.dx * 0.35;
      w.z = a3.z = V.z + V.dz * 0.35;
      this.muffled(w);
    }
    const { x, y, z } = a3,
      t = (0.4 + 1.55 * E.r) * R(0.92, 1.1) * (V ? 0.7 : 1);
    w.t0 = [x, z, s.hl * 0.8, haut || eau];
    // --- le feu qui couvre l'instant où la caisse s'ouvre : boule au milieu, langues vers le nez et la queue
    if (E.boss && !E.fly && F.giant) F.giant(x, z, 7, { col: 0, nodec: true });
    else if (this.solo || w.t > 0.1) this.boom(x, y - 0.05, z, E.boss ? 2.2 : t, haut, mort.kind);
    if (!eau) {
      const u = m[8] / k,
        v = m[10] / k,
        // sous la voûte, tout le feu est du côté du jour
        dehors = r => (V ? Math.abs(r) * Math.sign(u * V.dx + v * V.dz || 1) : r),
        // salve : d'autres engins viennent de sauter, leur feu remplit déjà l'image ; chacun en ajoute moins (jusqu'à la moitié)
        salve = E.boss ? 1 : Math.max(0.5, 1 - 0.2 * this.wrecks.filter(o => o !== w && o.mode === 'eclat' && o.te < 0.6).length),
        N = E.r < 0.3 ? 1 : E.boss ? 5 : Math.max(2, Math.round((3 + Math.random()) * salve));
      // foyers le long de la caisse : ils la couvrent d'un bout à l'autre, montent avec les morceaux et noircissent
      for (let i = 0; F.expl && i < N; i++) {
        const r = dehors(((2 * i + 1) / N - 1) * s.hl * R(0.75, 1.05)),
          f0 = R(5, 11);
        F.expl.add({
          wait: Math.random() * 0.05,
          x: x + u * r + R(-0.1, 0.1),
          y: y + R(0, 0.25) * t,
          z: z + v * r + R(-0.1, 0.1),
          vx: u * r * 1.3 + px * 0.12,
          vy: R(0.7, 1.7) * t,
          vz: v * r * 1.3 + pz * 0.12,
          drag: 1.7,
          up: 0.12,
          s0: t * R(0.4, 0.55),
          s1: t * R(0.78, 1.05),
          life: R(0.5, 0.8),
          f0,
          f1: f0 + 42,
          fe: 0.85,
          rot: R(0, 6),
          vr: R(-0.8, 0.8),
          fl: Math.random() < 0.5,
          r: 1.15,
          g: 0.86,
          b: 0.58,
          r1: 0.9,
          g1: 0.82,
          b1: 0.76,
          ce: 1.8,
          fout: 0.35
        });
      }
      // l'essence s'embrase au-dessus : langues qui montent dans la fumée, éteintes en moins d'une seconde
      for (let i = many((E.r < 0.3 ? 2 : E.boss ? 12 : 8) * (0.4 + 0.6 * F.k) * salve); i > 0; i--) {
        const r = dehors(R(-0.8, 0.8) * s.hl),
          f0 = R(0, 30);
        F.fire.add({
          wait: R(0.08, 0.3),
          x: x + u * r + R(-0.15, 0.15),
          y: y + R(0.15, 0.4) * t,
          z: z + v * r + R(-0.15, 0.15),
          vx: u * r * 0.7 + R(-0.4, 0.4),
          vy: R(1.3, 2.8) * t,
          vz: v * r * 0.7 + R(-0.4, 0.4),
          drag: 1.5,
          life: R(0.35, 0.6),
          s0: t * R(0.24, 0.36),
          s1: t * R(0.45, 0.7),
          rot: R(-0.4, 0.4),
          fl: Math.random() < 0.5,
          f0,
          f1: f0 + 26,
          r: 2.5,
          g: 1.7,
          b: 1.1,
          a: 0.85,
          fin: 0.12,
          fout: 0.5
        });
      }
      if (F.dec && !pont && !haut) F.dec.add(x, z, t * R(0.85, 1.05), 0.7);
    }
    this.burst(w, x, y, z, E.r < 0.3 ? 3 : E.boss ? 18 : lourd ? 9 : 7, E.boss ? 1.5 : 1.15, px * 0.05, pz * 0.05);
    this.sparks(x, y, z, E.boss ? 40 : 26, 3.6, 0.065);
    F.light && F.light(x, y + 0.7, z, E.boss ? 60 : 32 * t, [1, 0.55, 0.2], E.boss ? 14 : 7.5 * t, 0.5);
    // quelques gros morceaux brûlent en l'air
    const L = [...s.gros];
    for (let i = many((E.r < 0.3 ? 1 : E.boss ? 6 : 4) * (0.4 + 0.6 * F.k)); i > 0 && L.length; i--)
      w.feu.push(this.trajet(w, L.splice((Math.random() * L.length) | 0, 1)[0]));
    // une déflagration immédiate, elle, est l'affaire de Stage.kill
    if (E.boss || (E.fly && w.t > 0.1)) this.onCrash && this.onCrash(w);
    else if (w.t > 0.1) this.onSaute && this.onSaute(w);
    if (w.crew < 1 && !E.fly) this.stage(w, 'bail'); // un drone n'a pas d'équipage, et personne ne descend d'un appareil en vol
  }
  /** des tours tout près : des deux côtés, d'un seul ou le long de la route, la répartition qui met le moins de gros morceaux dans une tour */
  range(w, place) {
    const J = w.jeu,
      k = w.s.scale,
      S = Math.max(0.72, w.s.hw + 0.25) / k,
      l = J.large,
      L = [l, 30 + 0.55 / k];
    if (place[0] > -5) L.push(10 + S);
    if (place[1] > -5) L.push(20 + S);
    if (L.length > 3) L.push(S);
    let best = 1e9,
      bon = l;
    for (const c of L) {
      J.large = c;
      let n = c > 30 ? 0.6 : 0; // sur la route, seulement s'il le faut
      for (const o of w.s.gros) {
        const q = this.trajet(w, o);
        this.vol(w, q, q.fin, a3);
        n += clamp(0.2 - this.room(a3.x, a3.z), 0, 0.4) * 5;
      }
      if (n < best) {
        best = n;
        bon = c;
      }
    }
    J.large = bon;
  }
  /** constantes du vol d'un morceau : le calcul de vhE (VERT), à l'identique */
  trajet(w, o) {
    const J = w.jeu,
      f = x => x - Math.floor(x),
      g = w.e.seed,
      rnd = (x, y, z) => [f(x * 7.13 + y * 3.7 + g * 31), f(y * 11.7 + z * 6.1 + g * 17), f(z * 5.31 + x * 9.7 + g * 43)];
    let { x, y, z, e: th } = o,
      r = rnd(x, y, z);
    if (J.coupe && r[1] < 0.62) {
      x = 0;
      y = 1.1;
      z = J.coupe + (z > J.coupe ? 1.7 : -1.8);
      r = rnd(x, y, z);
      th = 0.6;
    }
    const u = J.u,
      hu = x * u[0] + y * u[1] + z * u[2],
      h = hu - J.sol,
      vy = J.l * (0.55 + 0.45 * r[2]) * (0.72 + 0.28 * clamp(h * 0.5, 0, 1)),
      o3 = [x - u[0] * hu, y - u[1] * hu, z - u[2] * hu],
      a = (J.f * (0.5 + 0.9 * r[0])) / (Math.hypot(...o3) + 0.7),
      v = [o3[0] * a + J.dx * (0.3 + r[1]), o3[1] * a, o3[2] * a + J.dz * (0.3 + r[1])],
      vu = v[0] * u[0] + v[1] * u[1] + v[2] * u[2],
      chute = q => (vy + Math.sqrt(vy * vy + 50 * Math.max(0, q))) * 0.04,
      cote = Math.floor(J.large * 0.1),
      S = J.large - 10 * cote + (cote > 2 ? 0 : 1.6 * th);
    v.forEach((_, i) => (v[i] -= u[i] * vu));
    let t1 = chute(h - th),
      X = x + v[0] * t1,
      sol = 0;
    if (J.large > 0) {
      if (cote > 2) X = clamp(X, -S, S);
      else if (cote) X = (cote > 1 ? -1 : 1) * Math.max(Math.abs(X), S * (1 + 0.6 * r[1]));
      else if (Math.abs(X) < S && r[0] + th > 0.25) X = (X < 0 ? -S : S) * (1 + 0.5 * r[1]);
      sol = X > 0 ? X * J.pente[0] : -X * J.pente[1];
      t1 = chute(h - th - sol);
      v[0] = (X - x) / t1;
    }
    const vb = 0.3 * (25 * t1 - vy),
      t2 = vb * 0.08;
    return { c: [x, y, z], v, vy, h, bas: th + sol, t1, t2, vb, fin: Math.max(t1 + 0.5 * t2 + 0.36, 1.45 + 0.4 * r[1]), u, th };
  }
  /** où en est ce morceau au temps t (de la puce) ; résultat dans le monde */
  vol(w, q, t, out) {
    const b = t - q.t1,
      H = b < 0 ? q.h + q.vy * t - 12.5 * t * t : q.bas + (b < q.t2 ? q.vb * b - 12.5 * b * b : 0),
      k = b < 0 ? t : q.t1 + 0.4 * Math.min(b, q.t2),
      d = H - q.h;
    return out.set(q.c[0] + q.v[0] * k + q.u[0] * d, q.c[1] + q.v[1] * k + q.u[1] * d, q.c[2] + q.v[2] * k + q.u[2] * d).applyMatrix4(w.root);
  }
  /** remplit la pose commune d'après l'état de l'engin détruit */
  fill(w) {
    const D = this.D,
      V = w.V,
      J = w.mode === 'eclat' && w.jeu,
      g = w.mode === 'sol';
    D.ty0 = V.ty[0];
    D.ty1 = V.ty[1];
    D.ty2 = V.ty[2];
    D.spin = w.spin;
    D.rpm = J ? 0 : w.rpm;
    D.dish = V.dish || 0;
    D.rec = D.rec2 = 0;
    D.lift = w.e.type === 'boss_launcher' ? Math.max(1e-4, (V.lift || 0) * 0.85) : 0;
    D.dist = J ? w.te * w.kt : V.dist;
    D.steer = J ? J.f : V.steer;
    D.pitch = J ? J.dx : g ? w.p : 0;
    D.roll = J ? J.dz : g ? w.r : 0;
    D.heave = J ? J.l : g ? w.h : 0;
    D.soot = w.soot;
    D.heat = w.heat;
    D.seed = w.e.seed;
    D.lost = J ? J.coupe : 0;
    D.crumple = J ? 2 : w.crumple;
    D.crew = J ? 1 : w.crew;
    D.side = J ? J.pente[0] : w.E.fly ? this.sous(w.x, w.y, w.z) : 0;
    D.melt = J ? J.pente[1] : w.melt;
    D.hole = J ? [...J.u, J.large] : w.hole || NOHOLE;
    D.sol = J ? J.sol : 0;
    // sa peinture perd en une seconde la lumière des vivants : un appareil qui tombe ne s'éteint pas d'un coup
    D.r = D.g = D.b = J ? 1 : 1 + ((this.units?.vifs?.clair ?? 1) - 1) * Math.max(0, 1 - w.t);
    D.dead = true;
    D.off = false;
    D.droop = J ? 0 : V.droop || 0;
    D.over = w.over;
    D.hide = w.hide;
  }
  /** aéronef qui touche le sol : tout éclate, l'appareil laboure le terrain dans le sens de sa chute */
  crash(w) {
    const { E, x, z, s } = w,
      g = this.h(x, z, w.y),
      F = this.fx;
    if (E.r < 0.3) {
      this.boom(x, g, z, 0.36);
      this.burst(w, x, g + 0.05, z, 3, 0.6, 0, 0, [D_BEAM, D_CHUNK]);
      this.sound(x, z, 'explosion1', 0.4);
      w.end = true;
      return;
    }
    const v = Math.hypot(w.vx, w.vz) || 1,
      r = s.hl * 0.9 + (w.big ? 0.9 : 0.45);
    w.dx = w.vx / v;
    w.dz = w.vz / v;
    w.force = 1;
    w.mort = MORT.chute;
    if (this.wet(x, z))
      for (let i = 0; i < 12; i++) this.smoke(x, g + 0.4, z, R(-0.8, 0.8), R(1.4, 2.8), R(-0.8, 0.8), 0.15, 0.7, 1.1, [0.78, 0.85, 0.88], 0.6, 1.4);
    else {
      for (let i = many(12 * F.k); i > 0; i--) {
        const d = R(0.2, 1.7) * (0.6 + E.r);
        this.flame(x + w.dx * d + R(-0.25, 0.25), g + 0.02, z + w.dz * d + R(-0.25, 0.25), R(0.25, 0.5), R(0.6, 0.95), w.vx * 0.5, 0.35, w.vz * 0.5);
      }
      this.puffs(x, g + 0.05, z, 0.9 + E.r, many(12 * F.k));
    }
    // fauche ce qui se trouve dessous
    this.onCrush && this.onCrush(x, z, r * 0.7, w.vx, w.vz);
    this.eclate(w);
  }

  // ------------------------------------------------ boucle des engins détruits
  step(dt) {
    this.t += dt;
    const F = this.fx,
      t = this.t;
    this.shots = Math.min(20, this.shots + dt * 60 * F.k);
    if (dt > 0) {
      // impacts des tirs ennemis sur les tours
      let n = 0;
      for (const i of this.q) {
        i.t -= dt;
        if (i.t > 0) this.q[n++] = i;
        else {
          F.hit(i.x, i.y, i.z, true);
          if (i.c) {
            this.sparks(i.x, i.y, i.z, 9, 2.2, 0.05);
            for (let j = many(4 * F.k); j > 0; j--) this.smoke(i.x, i.y, i.z, R(-0.5, 0.5), R(0.2, 0.7), R(-0.5, 0.5), 0.1, 0.42, 0.9, 0.3, 0.55);
            F.glow.add({ x: i.x, y: i.y, z: i.z, s0: 0.55, s1: 0.3, life: 0.1, r: 3.4, g: 1.9, b: 0.8, fout: 0.8 });
          }
        }
      }
      this.q.length = n;
      n = 0;
      for (const p of this.bits) {
        if (!(p.t < p.life)) continue;
        this.bits[n++] = p;
        if (Math.random() < dt * 24 * F.k) this.smoke(p.x, p.y, p.z, 0, 0.05, 0, 0.04, 0.17, 1, 0.85, 0.5);
      }
      this.bits.length = n;
    }
    for (const w of this.wrecks) this.wreck(w, dt);
    if (this.wrecks.some(w => w.end)) this.wrecks = this.wrecks.filter(w => !w.end);
    this.shards.step(dt, this);
    const c = F.dustC,
      q = F.soil;
    this.pale = q && q[0] * 0.3 + q[1] * 0.59 + q[2] * 0.11 > 0.42 ? clamp((q[0] - q[2]) * 2.2, 0, 1) : 0;
    if (c) {
      // de la terre tassée, jamais du noir : deux rails sombres tireraient l'œil plus que ceux qui marchent dessus
      this.trails.m.uniforms.col.value.set(c[0] * 0.17, c[1] * 0.15, c[2] * 0.135);
      if (this.ruts) this.ruts.m.uniforms.col.value.set(c[0] * 0.2, c[1] * 0.176, c[2] * 0.16);
    }
    this.trails.m.uniforms.blood.value = this.units && this.units.gore === false ? 0 : 1;
    this.trails.update(t, dt);
    if (this.ruts) this.ruts.update(dt);
    if (this.sm) this.sm.update(dt);
  }
  /** un engin détruit : désemparé ou en chute, puis en morceaux ; DUREE secondes après sa déflagration il n'existe plus */
  wreck(w, dt) {
    const { s } = w;
    w.t += dt;
    while (w.q.length && w.q[0][0] <= w.t && !w.end) this.stage(w, ...w.q.shift().slice(1));
    if (w.end) return;
    if (w.mode === 'air') this.chute(w, dt);
    else if (w.mode === 'rigid') this.culbute(w, dt);
    else if (w.mode === 'sol') this.glisse(w, dt);
    if (w.mode === 'eclat') this.retombe(w, dt);
    for (const o of w.free) this.piece(w, o, dt);
    if (w.end || !this.seen(w.x, w.y, w.z, s.hl + (w.mode === 'eclat' ? 2.4 : 0.4))) return;
    if (dt > 0 && w.mode !== 'eclat') this.jets(w, dt);
    this.fill(w);
    s.draw(w.root, this.D);
  }
  /** vrille d'hélicoptère, piqué, ou agonie d'un boss volant */
  chute(w, dt) {
    const { E, s, e } = w,
      k = s.scale,
      F = this.fx,
      d = E.boss ? w.sink : 1,
      f = Math.exp(-dt * 0.35);
    let gy = this.h(w.x, w.z, w.y);
    if (w.gy !== undefined && gy - w.gy > 0.2 && gy - w.y > 0.1) {
      // l'appareil heurte la falaise et tombe à son pied
      w.x = w.bx;
      w.z = w.bz;
      w.vx *= -0.3;
      w.vz *= -0.3;
      gy = w.gy;
    }
    w.gy = gy;
    w.bx = w.x;
    w.bz = w.z;
    w.yv += (w.spinT - w.yv) * Math.min(1, dt * (E.boss ? 0.7 : 1.7));
    w.yaw += w.yv * dt;
    w.vy = Math.max(w.vy - w.down * d * dt * 1.5, -3.2);
    w.y += w.vy * dt;
    w.vx *= f;
    w.vz *= f;
    w.x += w.vx * dt;
    w.z += w.vz * dt;
    w.pitch += ((E.boss ? 0.16 : 0.28) + Math.sin(w.t * 5) * 0.12 - w.pitch) * Math.min(1, dt * 2);
    w.roll += (Math.sin(w.t * 3.7) * 0.3 + Math.sign(w.spinT) * (E.boss ? 0.24 : 0.2) - w.roll) * Math.min(1, dt * 2.4);
    w.rpm = Math.max(0.35, w.rpm - dt * 0.35);
    w.spin += dt * 21 * w.rpm;
    w.soot = Math.min(0.72, w.soot + dt * 0.3);
    this.rootFor(e.type, w.x, w.y, w.z, w.yaw, w.pitch, w.roll, w.root);
    a3.set(0, s.hull.y1 * 0.7, s.hull.z0 * 0.72).applyMatrix4(w.root);
    const r = 0.4 + E.r;
    for (let i = many(dt * (E.boss ? 60 : 44) * F.k); i > 0; i--)
      this.smoke(a3.x, a3.y, a3.z, R(-0.12, 0.12), R(0.1, 0.4), R(-0.12, 0.12), 0.12 * r, 0.62 * r, 1.4, 0.09, 0.6);
    for (let i = many(dt * 30 * F.k); i > 0; i--) this.flame(a3.x, a3.y - 0.05, a3.z, 0.16 + E.r * 0.3, 0.4, 0, 0.3, 0);
    if (w.y + s.hull.y0 * k > gy + 0.05) return;
    w.y = gy + 0.05 - s.hull.y0 * k;
    this.crash(w);
  }
  /** caisse entière en l'air : engin soulevé par une mine ou un obus, avion sans pilote et drone qui tombent */
  culbute(w, dt) {
    const { E, body: o } = w,
      F = this.fx;
    o.hits = 0;
    if (E.fly && E.r > 0.3 && dt > 0 && this.soaks(o.p.x, o.p.z) && o.p.y < SURF + 0.12) o.hits = 9; // l'eau compte comme le sol
    o.step(dt, this.h);
    w.x = o.p.x;
    w.z = o.p.z;
    w.y = o.p.y;
    w.root.copy(o.m);
    w.soot = Math.min(0.9, w.soot + dt * 2);
    if (!E.fly || dt <= 0) return;
    if (o.hits > 1.1 || w.t > 3) {
      w.vx = o.v.x;
      w.vz = o.v.z;
      return this.crash(w);
    }
    const r = 0.35 + E.r;
    if (Math.random() < dt * 40 * F.k) this.smoke(w.x, w.y, w.z, 0, 0.3, 0, 0.12 * r, 0.6 * r, 1.4, 0.09, 0.62);
    // la flamme accompagne la pièce, la fumée reste derrière
    if (Math.random() < dt * 24 * F.k) this.flame(w.x, w.y - 0.04, w.z, 0.12 + E.r * 0.26, 0.3, o.v.x * 0.8, 0.2 + o.v.y * 0.8, o.v.z * 0.8);
  }
  /** engin désemparé : il court sur son erre et fait une embardée */
  glisse(w, dt) {
    const { V, s, e } = w,
      k = s.scale;
    if (dt > 0) {
      w.v *= Math.exp(-dt * 2.4);
      w.yaw += w.yv * Math.min(1, w.v * 2) * dt;
      w.x += Math.sin(w.yaw) * w.v * dt;
      w.z += Math.cos(w.yaw) * w.v * dt;
      V.dist += (w.v * dt) / k;
      const m = Math.ceil(dt / 0.025),
        d = dt / m;
      for (let i = 0; i < m; i++) {
        w.pv += (-56 * w.p - 4.5 * w.pv) * d;
        w.rv += (-56 * w.r - 4.5 * w.rv) * d;
        w.hv += (-90 * w.h - 6.3 * w.hv) * d;
        w.p = clamp(w.p + w.pv * d, -0.24, 0.24);
        w.r = clamp(w.r + w.rv * d, -0.24, 0.24);
        w.h = clamp(w.h + w.hv * d, -0.2, 0.4);
      }
      w.soot = Math.min(0.9, w.soot + dt * (w.big ? 0.25 : 1.2));
      w.melt = Math.max(0, w.melt - dt * 0.17);
      if (w.v > 0.15 && Math.random() < dt * 20 * this.fx.k) this.puffs(w.x, w.y + 0.05, w.z, 0.3, 1);
    }
    w.y = this.h(w.x, w.z);
    this.rootFor(e.type, w.x, w.y, w.z, w.yaw, V.sp, V.sr, w.root);
  }
  /** morceaux en l'air, puis posés, puis enfoncés : les gros laissent flammes et fumée, et soulèvent la poussière */
  retombe(w, dt) {
    const F = this.fx,
      r = 0.13 + w.E.r * 0.16;
    w.te += dt;
    w.heat = Math.max(0, 1.25 - w.te); // tôles rougies, froides une fois posées
    if (w.te > DUREE) {
      w.end = true;
      return;
    }
    if (dt <= 0) return;
    const t = w.te * w.kt;
    for (const q of w.feu) {
      if (t > q.fin) continue;
      this.vol(w, q, t, a3);
      const { x, y, z } = a3;
      // touche le sol, puis s'y enfonce
      if ((!q.pas && t > q.t1) || (q.pas === 1 && t > q.fin - 0.34)) {
        q.pas = (q.pas || 0) + 1;
        q.eau = this.soaks(x, z);
        if (!q.eau) this.puffs(x, y + 0.03, z, 0.35, many(3 * F.k));
        else if (q.pas < 2) this.splash(x, z, 0.35);
      }
      if (w.te > 1 || q.eau) continue;
      if (Math.random() < dt * 28 * F.k) this.flame(x, y, z, r, 0.28, 0, 0.3, 0);
      if (Math.random() < dt * 20 * F.k) this.smoke(x, y, z, 0, 0.2, 0, 0.06, 0.34, 0.8, 0.1, 0.5);
    }
    // l'essence répandue brûle encore un instant
    const [x, z, l, sec] = w.t0;
    if (!sec && w.te < 0.8 && Math.random() < dt * 16 * F.k) {
      const a = R(0, 6.28),
        d = l * Math.sqrt(Math.random()),
        X = x + Math.cos(a) * d,
        Z = z + Math.sin(a) * d;
      this.flame(X, this.h(X, Z) + 0.02, Z, R(0.16, 0.3), 0.4, 0, 0.4, 0);
    }
  }
  /** tourelle, antenne ou rotor arraché : il retombe, rebondit, puis s'enfonce */
  piece(w, o, dt) {
    if (o.gone) return;
    const { E } = w,
      F = this.fx;
    o.t += dt;
    if (o.fin === undefined && (o.t > 1.7 || (o.t > 1.5 && o.pose))) {
      o.fin = 0;
      // de quoi l'enfoncer jusqu'à son point le plus haut : une tourelle peut se planter debout sur son tube
      o.haut = 0.05 - this.h(o.p.x, o.p.z, o.p.y) + o.p.y + Math.max(...o.pts.map(p => v3.copy(p).applyQuaternion(o.q).y));
      this.puffs(o.p.x, this.h(o.p.x, o.p.z, o.p.y) + 0.04, o.p.z, 0.4, many(5 * F.k));
    }
    if (o.fin !== undefined) {
      o.fin += dt;
      o.write();
      o.m.elements[13] -= (o.fin / 0.34) * o.haut;
      if (o.fin > 0.34) {
        o.gone = true;
        w.hide |= 1 << o.part;
        w.s.asm.parts.forEach((p, i) => p.parent === o.part && (w.hide |= 1 << i));
      }
      return;
    }
    if (dt > 0 && this.drown(o, dt)) return;
    o.hits = 0;
    o.step(dt, this.h);
    this.shun(o, o.rad, dt);
    if (o.hits > 0) o.pose = true;
    if (o.hits > 1.2 && !this.soaks(o.p.x, o.p.z)) {
      const g = this.h(o.p.x, o.p.z, o.p.y);
      this.puffs(o.p.x, g + 0.05, o.p.z, 0.5, many(6 * F.k));
      this.sparks(o.p.x, g + 0.05, o.p.z, 8, 1.8, 0.04);
      this.sound(o.p.x, o.p.z, 'impact_metal', 0.5);
      this.onCrush && this.onCrush(o.p.x, o.p.z, 0.32, o.v.x, o.v.z);
    }
    // elle brûle en l'air : l'arc se voit de loin
    if (dt <= 0 || o.t > 1.1) return;
    if (Math.random() < dt * 24 * F.k) this.flame(o.p.x, o.p.y - 0.04, o.p.z, 0.13 + E.r * 0.13, 0.28, o.v.x * 0.8, 0.2 + o.v.y * 0.8, o.v.z * 0.8);
    if (Math.random() < dt * 30 * F.k) this.smoke(o.p.x, o.p.y, o.p.z, 0, 0.2, 0, 0.08, 0.38, 0.9, 0.09, 0.55);
  }
  /** avant la déflagration : feu qui gicle par la trappe ou le moteur ; un boss brûle de partout */
  jets(w, dt) {
    const { E, s, root: m } = w,
      F = this.fx,
      r = 0.42 + E.r;
    if (w.big && w.mode === 'sol')
      for (let i = many(dt * 26 * F.k); i > 0; i--) {
        a3.copy(s.fires[(Math.random() * 3) | 0]).applyMatrix4(m);
        if (this.jour(a3)) continue;
        this.flame(a3.x + R(-0.1, 0.1), a3.y - 0.06, a3.z + R(-0.1, 0.1), (0.2 + E.r * 0.38) * R(0.7, 1.3), 0.6, 0, R(0.3, 0.6), 0);
        if (i & 1) this.smoke(a3.x, a3.y + 0.12, a3.z, 0.2, R(0.65, 1.05), 0, 0.15 * r, R(0.8, 1.2) * r, 1.8, 0.06, 0.6, 0.26);
      }
    if (w.jet <= 0) return;
    w.jet -= dt;
    if (this.voute(w)) return; // la flamme percerait la butte
    a3.copy(s.belts.length || E.boss ? s.hatch : s.eng).applyMatrix4(m);
    b3.set(m.elements[4], m.elements[5], m.elements[6]).normalize();
    const u = Math.max(0.2, b3.y),
      p = 0.75 + 0.25 * Math.sin(w.t * 31) + 0.2 * Math.sin(w.t * 5.3);
    for (let i = many(dt * 66 * F.k); i > 0; i--) {
      const v = R(2.4, 4.4) * p * (0.7 + r * 0.4),
        f0 = Math.floor(R(0, 30));
      F.fire.add({
        x: a3.x + R(-0.05, 0.05),
        y: a3.y,
        z: a3.z + R(-0.05, 0.05),
        vx: b3.x * v + R(-0.25, 0.25),
        vy: u * v,
        vz: b3.z * v + R(-0.25, 0.25),
        drag: 2.4,
        life: R(0.3, 0.55),
        s0: 0.1 * r,
        s1: 0.42 * r,
        rot: R(-0.4, 0.4),
        f0,
        f1: f0 + 22,
        r: 3.4,
        g: 2.2,
        b: 1.3,
        a: 0.9,
        fin: 0.05,
        fout: 0.55
      });
    }
    this.sparks(a3.x, a3.y, a3.z, dt * 44, 3, 0.045);
    if (Math.random() < dt * 30) F.glow.add({ x: a3.x, y: a3.y + 0.2, z: a3.z, s0: 0.55 * r, life: 0.07, r: 1.1, g: 0.52, b: 0.2, fout: 0.8 });
  }
  clear() {
    this.wrecks.length = 0;
    this.q.length = 0;
    this.bits.length = 0;
    this.sky.length = 0;
    this.shards.L.length = 0;
    this.shards.step(0, this);
    this.trails.clear();
    this.map = null; // ornières refaites à la partie suivante
    if (this.sm) {
      this.sm.L.length = 0;
      this.sm.update(0);
    }
  }
  dispose() {
    this.clear();
    for (const k in this.sets) this.sets[k].dispose();
    this.discs.dispose();
    this.trails.dispose();
    if (this.ruts) this.ruts.dispose();
    this.lamps.dispose();
    this.shards.dispose();
    if (this.sm) {
      this.sm.g.dispose();
      this.sm.mesh.material.dispose();
    }
  }
}
