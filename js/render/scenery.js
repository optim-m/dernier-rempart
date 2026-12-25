// Décors : plan de placement déterministe (arbres, rochers, constructions), couvert végétal et cultures, puis rendu instancié
// (un appel par modèle) limité à ce que la caméra voit.
import * as THREE from '../../vendor/three.min.js';
import { rng } from '../sim/rng.js';
import { waterDist, reliefAt } from '../sim/map.js';
import { skinOf } from '../data/themes.js';
import { tryModel, flatGeometry, S } from './models.js';
import { makeNoise } from './noise.js';
import { before, sky } from './engine.js';

/** encombrement au sol, en cases */
const RAD = {
  oak1: 0.55,
  pine1: 0.5,
  pine2: 0.5,
  pine_snow: 0.55,
  birch1: 0.4,
  palm1: 0.4,
  jungle1: 0.7,
  dead1: 0.35,
  acacia1: 0.6,
  bush1: 0.4,
  bush_dry: 0.35,
  fern1: 0.4,
  cactus1: 0.25,
  rock1: 0.3,
  rock2: 0.35,
  rock3: 0.45,
  rock_big: 0.9,
  cliff1: 1.6,
  lava_rock1: 0.5,
  ice1: 0.5,
  log1: 0.4,
  stump1: 0.25,
  reed1: 0.3,
  ruin1: 1.5,
  ruin2: 1,
  block1: 1.7,
  shop1: 1.2,
  house1: 1.3,
  barn1: 1.4,
  rubble1: 0.6,
  car_wreck: 0.6,
  streetlight: 0.15,
  barrier1: 0.4,
  barrels1: 0.4,
  crates1: 0.45,
  container1: 0.85,
  tank_wreck: 1,
  tent1: 0.9,
  bunker_old: 1.2,
  adobe1: 1,
  adobe2: 1,
  watertower1: 0.7,
  pumpjack1: 1,
  oiltank1: 1.1,
  cabin1: 1,
  antenna1: 0.8,
  hut1: 0.8,
  temple1: 1.2,
  hangar1: 1.6,
  pipes1: 0.9,
  pylon1: 0.15,
  fence1: 0.2,
  // v2 : végétation et minéral
  maple_red: 0.55,
  maple_gold: 0.55,
  birch_gold: 0.4,
  cherry1: 0.55,
  cherry2: 0.55,
  bamboo1: 0.45,
  coco1: 0.4,
  joshua1: 0.4,
  bush_flower: 0.4,
  pampas1: 0.3,
  agave1: 0.25,
  lotus1: 0.5,
  rock_red1: 0.4,
  rock_red2: 0.4,
  rock_sea1: 0.5,
  mesa1: 4,
  mesa2: 4,
  arch1: 0.7,
  // v2 : constructions
  tunnel1: 1.7,
  pagoda1: 1.1,
  torii1: 0.5,
  minka1: 1.2,
  lantern1: 0.25,
  village1: 1.2,
  village2: 1.2,
  church1: 1.4,
  windmill1: 1,
  haybale1: 0.5,
  tractor1: 0.45,
  lighthouse1: 1.1,
  beachhut1: 0.85,
  boat1: 0.5,
  landing1: 0.8,
  hedgehog1: 0.45,
  pier1: 0.6,
  umbrella1: 0.4,
  gasstation1: 1.5,
  billboard1: 0.65,
  crane1: 1,
  bus_wreck: 1,
  container2: 0.9,
  fountain1: 0.95,
  watchtower1: 0.65
};
/** éclat du feuillage : les textures n'ont pas toutes la même clarté, ce facteur les ramène à une valeur comparable */
const LEAFK = {
  oak1: 2.9,
  pine1: 3.1,
  pine2: 3.1,
  bush1: 3,
  jungle1: 2.7,
  palm1: 1.9,
  acacia1: 2.2,
  fern1: 1.9,
  dead1: 1.7,
  coco1: 0.95,
  bamboo1: 1.1,
  maple_red: 1.25,
  maple_gold: 1.15,
  birch_gold: 1,
  cherry1: 1.5,
  cherry2: 1.45,
  bush_flower: 1.6,
  wheat1: 1.4,
  pampas1: 1.25,
  reed1: 2.6
};
const leafK = (t, T) => (LEAFK[t] || 1.5) * (T.leafK || 1);
/**
 * Prépare une fois pour toutes la géométrie partagée d'un modèle :
 * les cartes de feuillage sont rangées tronc d'abord puis au hasard, pour n'en dessiner qu'une partie dans la passe d'ombre
 * (g.userData.cast) ou partout (g.userData.main) ; le tronc est ramené à sa vraie teinte malgré l'éclat donné au feuillage.
 */
function tune(m, t) {
  const g = flatGeometry(m),
    U = g.userData;
  if (U.cast) return g;
  U.main = U.cast = g.index.count;
  if (!m.leaf || g.index.count < 600) return g;
  const ix = Array.from(g.index.array),
    P = g.attributes.position.array,
    n = P.length / 3,
    u = Array.from({ length: n }, (_, i) => i),
    f = i => {
      while (u[i] !== i) i = u[i] = u[u[i]];
      return i;
    },
    seen = new Map(),
    R = rng(7);
  for (let i = 0; i < n; i++) {
    const k = Math.round(P[i * 3] * 500) + '_' + Math.round(P[i * 3 + 1] * 500) + '_' + Math.round(P[i * 3 + 2] * 500);
    if (seen.has(k)) u[f(i)] = f(seen.get(k));
    else seen.set(k, i);
  }
  for (let i = 0; i < ix.length; i += 3) {
    u[f(ix[i])] = f(ix[i + 1]);
    u[f(ix[i + 1])] = f(ix[i + 2]);
  }
  const by = new Map();
  for (let i = 0; i < ix.length; i += 3) {
    const k = f(ix[i]);
    if (!by.has(k)) by.set(k, []);
    by.get(k).push(ix[i], ix[i + 1], ix[i + 2]);
  }
  const L = [...by.values()].sort((a, b) => b.length - a.length),
    trunk = L[0].length >= 120 && L.length > 20 ? L.shift() : [];
  for (let i = L.length - 1; i > 0; i--) {
    const j = R.int(i + 1);
    [L[i], L[j]] = [L[j], L[i]];
  }
  g.setIndex(trunk.concat(...L));
  U.cast = 3 * Math.round((trunk.length + (ix.length - trunk.length) * (TREE.test(t) ? 0.42 : 0.55)) / 3);
  if (/^(maple|cherry)/.test(t)) U.main = 3 * Math.round((ix.length / 3) * 0.82); // houppiers très fournis : l'écart ne se voit pas
  if (t === 'fern1') U.cast = U.main = 3 * Math.round((ix.length / 3) * 0.45);
  g.setDrawRange(0, U.main);
  const k = (t === 'jungle1' ? 0.8 : 1.35) / (LEAFK[t] || 1.5),
    C = g.attributes.color;
  if (k < 1 && C) for (const i of new Set(trunk)) C.setXYZ(i, C.getX(i) * k, C.getY(i) * k, C.getZ(i) * k);
  return g;
}
/** version grossière d'un petit rocher (sommets regroupés sur une grille), pour les cailloux du couvert */
function pebble(m) {
  if (m.peb) return m.peb;
  const g = flatGeometry(m),
    A = g.attributes,
    n = A.position.count,
    b = g.boundingBox,
    d = Math.max(b.max.x - b.min.x, b.max.z - b.min.z) / 4.6,
    cell = new Map(),
    of = [];
  for (let i = 0; i < n; i++) {
    const k = Math.round(A.position.getX(i) / d) * 961 + Math.round(A.position.getY(i) / d) * 31 + Math.round(A.position.getZ(i) / d);
    if (!cell.has(k)) cell.set(k, [0, 0, 0, 0]);
    const c = cell.get(k);
    c[0] += A.position.getX(i);
    c[1] += A.position.getY(i);
    c[2] += A.position.getZ(i);
    c[3]++;
    of.push(c);
  }
  const P = [],
    N = [],
    V = [],
    I = [],
    ix = g.index.array;
  for (let i = 0; i < ix.length; i += 3) {
    const q = [ix[i], ix[i + 1], ix[i + 2]];
    if (of[q[0]] === of[q[1]] || of[q[1]] === of[q[2]] || of[q[0]] === of[q[2]]) continue;
    for (const j of q) {
      const c = of[j];
      I.push(P.length / 3);
      P.push(c[0] / c[3], c[1] / c[3], c[2] / c[3]);
      N.push(A.normal.getX(j), A.normal.getY(j), A.normal.getZ(j));
      V.push(A.uv.getX(j), A.uv.getY(j));
    }
  }
  const o = (m.peb = new THREE.BufferGeometry());
  o.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  o.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  o.setAttribute('uv', new THREE.Float32BufferAttribute(V, 2));
  o.setIndex(I);
  o.computeBoundingSphere();
  o.computeBoundingBox();
  const free = m.onfree;
  m.onfree = () => {
    o.dispose();
    m.peb = null;
    free && free();
  };
  return o;
}
const HOUSE =
    /^(ruin|block|shop|house|barn|adobe|temple|hangar|bunker|cabin|minka|village|church|pagoda|windmill|hut|beachhut|gasstation|lighthouse|oiltank|watertower)/,
  TREE = /^(oak|pine|birch|palm|jungle|acacia|maple|cherry|bamboo|coco|joshua|dead)/,
  FLOAT = /^(boat|pier|landing)/, // posés au niveau de l'eau, pas sur le fond
  LEVEL = -0.1; // niveau de l'eau (cases)

/** ombres de contact et cours de terre battue des décors du plan, pour le masque du terrain : [x, z, rayon, force] */
export function stamps(plan) {
  const ao = [],
    yard = [];
  for (const p of plan) {
    if (!p.s || p.bridge || p.wet || /^(tunnel|torii|arch|mesa)/.test(p.t)) continue;
    const r = RAD[p.t] || 0.4,
      house = HOUSE.test(p.t);
    ao.push([p.x, p.z, (house ? r * 0.92 : TREE.test(p.t) ? 0.58 : Math.min(0.5, r * 0.8)) * p.s, house ? 0.55 : TREE.test(p.t) ? 0.5 : 0.42]);
    if (house && !plan.city) yard.push([p.x, p.z, r * 0.8, 0.62]);
  }
  return { ao, yard };
}
/** le point est-il dans une culture (marge m) ? */
const inField = (f, x, z, m) => {
  const a = ((f.rot || 0) * Math.PI) / 180,
    dx = x - f.x,
    dz = z - f.z;
  return Math.abs(dx * Math.cos(a) + dz * Math.sin(a)) < f.w / 2 + m && Math.abs(-dx * Math.sin(a) + dz * Math.cos(a)) < f.h / 2 + m;
};
/** niveau moyen d'une culture (les rizières sont planes) */
export function fieldLevel(f, height) {
  const a = ((f.rot || 0) * Math.PI) / 180;
  let s = 0;
  for (const [u, v] of [
    [-0.4, -0.4],
    [0.4, -0.4],
    [-0.4, 0.4],
    [0.4, 0.4],
    [0, 0]
  ])
    s += height(f.x + u * f.w * Math.cos(a) - v * f.h * Math.sin(a), f.z + u * f.w * Math.sin(a) + v * f.h * Math.cos(a)) / 5;
  return s;
}

export function planScenery(map, theme, density = 1) {
  const T = skinOf(map.level),
    R = rng(map.level.seed * 31 + 7),
    N2 = makeNoise(map.level.seed + 77),
    out = [],
    occ = [];
  const put = (t, x, z, rot, s = 1, o = {}) => {
    const a = (rot * Math.PI) / 180,
      r = (RAD[t] || 0.4) * s;
    out.push({ t, x, z, rot: a, s, ...o });
    if (t === 'arch1') for (const k of [-1.8, 1.7]) occ.push([x + k * Math.cos(a), z - k * Math.sin(a), r]);
    else occ.push([x, z, r]);
  };
  const clear = (x, z, r) => !occ.some(o => Math.hypot(o[0] - x, o[1] - z) < o[2] + r),
    crop = (x, z, m) => map.fields.some(f => inField(f, x, z, m));
  /** tirage pondéré ; v (0 à 1) fourni par un bruit lent : les mêmes essences se regroupent en bosquets */
  const wpick = (L, v = R()) => {
    let s = 0;
    for (const [, w] of L) s += w;
    let r = Math.max(0, Math.min(0.9999, v)) * s;
    for (const [n, w] of L) if ((r -= w) <= 0) return n;
    return L[0][0];
  };
  const grove = (x, z) => (N2.fbm(x * 0.22 + 40, z * 0.22 + 7, 2) - 0.5) * 1.9 + 0.5 + R.range(-0.22, 0.22);
  for (const s of map.sets) put(s.t, s.x, s.z, s.rot, 1, { set: 1, wet: s.wet });
  for (const b of map.bridges) out.push({ t: 'bridge1', x: b.x, z: b.z, rot: (b.rot * Math.PI) / 180, s: 1, len: b.len, bridge: 1 });
  const cityG = !!T.city;
  out.city = cityG;
  for (const o of map.obstacles) {
    const tall = o.k < (T.tall ?? 0.52),
      t = wpick(tall ? T.trees : T.small, tall ? grove(o.x, o.z) : undefined);
    put(t, o.x, o.z, o.rot, o.s * (tall ? 0.8 : 0.95), { grid: 1 });
  }
  const { W, H } = map,
    inGrid = (x, z, m) => x > -0.5 - m && x < W - 0.5 + m && z > -0.5 - m && z < H - 0.5 + m,
    wd = (x, z) => (map.water.length ? waterDist(map, x, z) : 9),
    hqD = (x, z) => Math.hypot(x - map.hq.x, z - map.hq.z);
  if (cityG) {
    // pâtés de maisons autour de la zone de combat
    for (let gz = -11; gz <= 31; gz += 3.5)
      for (let gx = -13; gx <= 24; gx += 3.5) {
        const x = gx + R.range(-0.3, 0.3),
          z = gz + R.range(-0.3, 0.3),
          t = wpick(T.blocks),
          r = RAD[t];
        if (inGrid(x, z, r + 0.35) || map.pathDist(x, z) < r + 0.9 || wd(x, z) < r * 0.8 || hqD(x, z) < 2.8 || R() < 0.06) continue;
        if (z > map.hq.z && z < map.hq.z + 4.2 && Math.abs(x - map.hq.x) < 2.2) continue; // la caméra regarde du bas : un immeuble ici cacherait le QG
        if (clear(x, z, r * 0.8)) put(t, x, z, R.int(4) * 90 + R.range(-3, 3), R.range(0.92, 1.08));
      }
  }
  // grands reliefs lointains (mesas...) aux coins de la carte
  if (T.far)
    for (const [x, z] of [
      [-6.5, -5],
      [16.5, -6],
      [18, 6],
      [-7.5, 8],
      [17.5, 18],
      [-6.5, 21],
      [5, -12],
      [6, 27]
    ]) {
      const t = R.pick(T.far),
        r = RAD[t] * 0.9;
      if (map.pathDist(x, z) > r + 0.6 && wd(x, z) > r && clear(x, z, r) && !inGrid(x, z, r * 0.8)) put(t, x, z, R() * 360, R.range(0.8, 1.05));
    }
  // falaises et gros rochers en couronne
  if (T.cliff)
    for (let i = 0; i < 26; i++) {
      const a = (i / 26) * 6.283 + R.range(-0.1, 0.1),
        x = 5 + Math.sin(a) * R.range(12, 15),
        z = 9 + Math.cos(a) * R.range(16, 19.5);
      if (map.pathDist(x, z) > 3 && wd(x, z) > 1.8 && R() < 0.5 && clear(x, z, 0.6))
        put(R() < 0.55 ? T.cliff : T.big[0], x, z, a * 57.3 + 180 + R.range(-25, 25), R.range(0.9, 1.5));
    }
  // bord des routes hors de la zone de combat : clôtures, lampadaires, pylônes...
  if (T.road)
    for (const p of map.paths) {
      const q = {};
      for (let s = -1.2, i = 0; s > -p.back; s -= T.road.step || 1.4, i++)
        for (const side of T.road.both || i % 2 ? [-1, 1] : [1]) {
          p.at(s, side * (T.road.d || 1.05), q);
          if (inGrid(q.x, q.z, 0.2) || map.pathDist(q.x, q.z) < 0.8 || wd(q.x, q.z) < 0.4 || !clear(q.x, q.z, 0.3)) continue;
          put(T.road.t, q.x, q.z, (Math.atan2(q.dx, q.dz) * 180) / Math.PI + (T.road.rot || 0) + (side > 0 ? 0 : 180), R.range(0.92, 1.05));
        }
    }
  const N = Math.round(1500 * T.density * density),
    open = T.open ?? 0.36; // part des clairières
  for (let i = 0; i < N; i++) {
    const x = R.range(-15, 25),
      z = R.range(-14, 32),
      g = Math.max(-0.5 - x, x - (W - 0.5), -0.5 - z, z - (H - 0.5));
    if (g < 0.25) continue;
    const wood = N2.fbm(x * 0.3 + 11, z * 0.3 + 5, 3) > open - Math.min(0.12, g * 0.02), // plus dense en s'éloignant
      big = R() < 0.03 && g > 1.5,
      tall = wood && R() < (cityG ? 0.2 : 0.84);
    if (!wood && R() < 0.55) continue;
    const t = big ? R.pick(T.big) : tall ? wpick(T.trees, grove(x, z)) : wpick(T.small),
      s = R.range(0.78, 1.2),
      r = (RAD[t] || 0.4) * s;
    if (cityG && big) continue;
    if (g < r + 0.15 || map.pathDist(x, z) < r + 0.75 || wd(x, z) < r * 0.5 + 0.12 || hqD(x, z) < 2 + r) continue;
    if (!clear(x, z, r * (tall ? 0.42 : 0.55)) || crop(x, z, r * 0.7)) continue;
    put(t, x, z, R() * 360, s);
  }
  // abords du QG et petits accessoires hors cases constructibles
  for (let i = 0, k = 0; i < 40 && k < 4; i++) {
    const a = R() * 6.28,
      d = R.range(1.45, 1.9),
      x = map.hq.x + Math.cos(a) * d,
      z = map.hq.z + Math.sin(a) * d;
    if (map.pathDist(x, z) < 0.95 || map.tile(Math.round(x), Math.round(z)) === 0 || wd(x, z) < 0.35 || !clear(x, z, 0.25)) continue;
    put(R.pick(T.litter.filter(t => t !== 'container1')), x, z, R() * 360, 0.8);
    k++;
  }
  // le couvert se décide à la construction : ces repères invisibles le signalent au préchargement des modèles
  for (const t of coverNames(map, T)) out.push({ t, x: -99, z: -99, rot: 0, s: 0 });
  out.occ = occ;
  map.deco = out;
  return out;
}
const CROP = {
  ble: { t: ['wheat1'], a: 0.24, b: 0.25, s: [0.95, 1.2] },
  lavande: { t: ['lavender1'], a: 0.25, b: 0.44, s: [0.95, 1.15] },
  tournesol: { t: ['sunflower1'], a: 0.29, b: 0.38, s: [0.8, 1.0] },
  riziere: { t: ['rice1'], a: 0.2, b: 0.27, s: [0.72, 0.95] },
  fleurs: { t: ['flowers1', 'flowers2', 'lavender1'], a: 0.24, b: 0.36, s: [0.9, 1.15] }
};
const coverNames = (map, T) => [
  ...new Set([...(T.cover || []).map(c => c.t), ...map.fields.flatMap(f => CROP[f.t]?.t || []), ...(T.hedge && map.fields.length ? [T.hedge] : [])])
];

const F = new THREE.Frustum(),
  PM = new THREE.Matrix4();
export class Scenery {
  constructor() {
    this.group = new THREE.Group();
    this.meshes = [];
    this.packs = [];
    this.tiles = new Map();
    this.dirty = true;
    this.last = { x: 1e9, z: 0, dist: 1, az: 0, a: 0 };
    this.hook = e => this.cull(e);
  }
  /** un modèle instancié : toutes les places sont gardées à part, seules les visibles sont recopiées pour le dessin (voir cull) */
  pack(m, t, L, o = {}) {
    const g = o.geo || tune(m, t),
      n = L.length,
      im = new THREE.InstancedMesh(g, m.mat, n),
      b = g.boundingSphere,
      P = {
        im,
        n,
        M: new Float32Array(n * 16),
        C: new Float32Array(n * 3),
        V: new Float32Array(n * 6), // centre, rayon, hauteur (longueur d'ombre), pied
        off: new Uint8Array(n),
        far: new Uint16Array(n),
        shown: -1,
        all: 0
      };
    L.forEach((q, i) => {
      q.M.toArray(P.M, i * 16);
      P.C.set(q.c, i * 3);
      const e = q.M.elements,
        s = Math.max(Math.abs(q.s || S), 0.01);
      P.V.set([e[12], e[13] + b.center.y * s, e[14], (b.radius + Math.hypot(b.center.x, b.center.z)) * s, g.boundingBox.max.y * s, e[13]], i * 6);
      if (o.tiles) {
        const k = Math.round(e[14]) * 32 + Math.round(e[12]);
        if (!this.tiles.has(k)) this.tiles.set(k, []);
        this.tiles.get(k).push([P, i]);
      }
    });
    im.setColorAt(0, new THREE.Color(1, 1, 1)); // crée l'attribut de couleur
    if (m.mat.userData.depth) im.customDepthMaterial = m.mat.userData.depth;
    im.castShadow = !!o.shadow;
    // passe d'ombre : feuillage allégé, et en plus les objets hors champ dont l'ombre entre dans l'image
    im.onBeforeShadow = () => {
      im.count = P.all;
      if (g.userData.cast) g.drawRange.count = g.userData.cast;
    };
    im.onAfterShadow = () => {
      im.count = P.shown;
      if (g.userData.cast) g.drawRange.count = g.userData.main;
    };
    im.receiveShadow = true;
    im.frustumCulled = false;
    im.name = t;
    im.count = 0;
    this.group.add(im);
    this.meshes.push(im);
    this.packs.push(P);
    this.dirty = true;
    return P;
  }
  /** ne garde que ce que la caméra voit, ombres portées comprises ; refait seulement quand la vue a bougé */
  cull(e) {
    const c = e.cur,
      l = this.last;
    let go = this.dirty || Math.abs(c.x - l.x) + Math.abs(c.z - l.z) > 0.3 || Math.abs(c.dist - l.dist) > l.dist * 0.02;
    go = go || Math.abs(c.az - l.az) > 0.012 || l.a !== e.cam.aspect || Math.abs(e.cam.position.y - l.y) > 0.3;
    for (let i = 0; !go && i < this.packs.length; i++) go = this.packs[i].im.count !== this.packs[i].shown;
    if (!go) return;
    Object.assign(l, { x: c.x, z: c.z, dist: c.dist, az: c.az, a: e.cam.aspect, y: e.cam.position.y });
    this.dirty = false;
    e.cam.updateMatrixWorld();
    F.setFromProjectionMatrix(PM.multiplyMatrices(e.cam.projectionMatrix, e.cam.matrixWorldInverse));
    const m = 0.55 + c.dist * 0.02,
      d = sky.dir,
      sx = -d.x / Math.max(0.25, d.y),
      sz = -d.z / Math.max(0.25, d.y),
      Q = F.planes;
    for (const P of this.packs) {
      const { im, n, M, C, V, off, far } = P,
        A = im.instanceMatrix.array,
        B = im.instanceColor.array,
        cast = im.castShadow;
      let k = 0,
        nf = 0;
      const put = i => {
        const a = i * 16,
          b = k * 16;
        for (let j = 0; j < 16; j++) A[b + j] = M[a + j];
        B[k * 3] = C[i * 3];
        B[k * 3 + 1] = C[i * 3 + 1];
        B[k * 3 + 2] = C[i * 3 + 2];
        k++;
      };
      for (let i = 0; i < n; i++) {
        if (off[i]) continue;
        const v = i * 6,
          x = V[v],
          y = V[v + 1],
          z = V[v + 2],
          r = V[v + 3] + m,
          h = cast ? V[v + 4] : 0;
        let ok = 1; // 1 visible, 2 seule son ombre l'est
        for (let p = 0; p < 4; p++) {
          const { normal: N, constant } = Q[p],
            a = N.x * x + N.z * z + constant;
          if (a + N.y * y > -r) continue;
          // l'ombre s'allonge jusqu'au niveau de la carte, même quand l'objet est perché sur une colline du bord
          const g = Math.min(0, V[v + 5]),
            u = V[v + 5] - g,
            k = N.x * sx + N.z * sz;
          ok = h && a + N.y * g + k * (k > 0 ? u + h : u) > -r ? 2 : 0;
          if (!ok) break;
        }
        if (ok === 1) put(i);
        else if (ok) far[nf++] = i;
      }
      im.count = P.shown = k;
      for (let i = 0; i < nf; i++) put(far[i]);
      P.all = k;
      im.visible = k > 0;
      im.instanceMatrix.needsUpdate = im.instanceColor.needsUpdate = true;
    }
  }
  async build(map, theme, plan, height, q) {
    const T = skinOf(map.level),
      by = new Map();
    for (const p of plan) {
      if (!p.s) continue;
      if (!by.has(p.t)) by.set(p.t, []);
      by.get(p.t).push(p);
    }
    const D = new THREE.Object3D(),
      white = new THREE.Color(1, 1, 1);
    let tris = 0;
    const jobs = [...by].map(async ([t, L], ti) => {
      const m = await tryModel(t);
      if (!m || this.dead) return;
      const R = rng(99 + ti * 17),
        leaf = m.leaf,
        mat = m.mat,
        rock = /rock|cliff/.test(t),
        own = /rock_red|rock_sea|lava_rock/.test(t), // roches déjà teintées par leur texture
        house = HOUSE.test(t),
        lk = leafK(t, T),
        lt = T.leaf?.[t] || [1, 1, 1];
      this.dress(m, t, T);
      if (!leaf && rock) mat.color.set(T.rockTint && !own ? T.rockTint : 0xffffff).lerp(white, own ? 0 : 0.35);
      const I = L.map(p => {
        const h = height(p.x, p.z),
          wet = p.wet && FLOAT.test(t),
          y = p.bridge ? 0.0 : wet ? Math.max(h, LEVEL) : h - (rock ? 0.06 : p.set || (theme === 'ville' && RAD[t] > 0.8) ? 0.02 : 0.01),
          s = S * p.s;
        D.position.set(p.x, y, p.z);
        D.rotation.set(0, p.rot, 0);
        D.scale.set(s, s * (rock && !own ? 0.85 : 1), p.bridge ? S * Math.max(1, p.len / 2) : s);
        if (p.bridge) D.scale.x = S * 0.92;
        D.updateMatrix();
        const v = R.range(0.86, 1.12);
        let c = [v, v, v];
        if (leaf) c = [v * R.range(0.92, 1.14) * lk * lt[0], v * lk * lt[1], v * R.range(0.84, 1.02) * lk * lt[2]];
        else if (T.cliffTint && /^(cliff1|rock_big)$/.test(t)) c = c.map((k, i) => k * T.cliffTint[i]);
        else if (T.hue?.[t]) c = R.pick(T.hue[t]).map(k => k * R.range(0.9, 1.1));
        else if (house && T.paint && !p.keep) c = R.pick(T.paint).map(k => k * R.range(0.94, 1.06));
        return { M: D.matrix.clone(), c, s: p.bridge ? S * Math.max(1.2, p.len / 2) : s };
      });
      this.pack(m, t, I, { shadow: !/^(grass|stump|fern|agave|pampas|rock1|rock_red1)/.test(t) });
      tris += (flatGeometry(m).index.count / 3) * L.length;
    });
    await Promise.all(jobs);
    this.tris = tris;
    if (q.grass > 0 && !this.dead) {
      await Promise.all((T.cover || []).map((c, i) => this.cover(map, T, c, i, plan, height, q.grass)));
      if (map.fields.length) await this.crops(map, T, plan, height, q.grass);
    }
    if (!this.dead) before.add(this.hook);
    return this;
  }
  /** réglages de matière propres au thème (les modèles sont partagés d'une carte à l'autre : tout est remis à chaque fois) */
  dress(m, t, T) {
    const u = m.mat.userData.u;
    if (!u) return;
    if (m.leaf) {
      u.uSnow.value = T.snow ? (T.snowLeaf?.[t] ?? (t === 'pine_snow' ? 0.15 : 0.75)) : 0;
      return;
    }
    u.uFillAmt.value = 0.6;
    u.uSnow.value = T.snow && t !== 'ice1' ? T.snow : 0;
    u.uTint.value.set(0xffffff);
    u.uTintAmt.value = 0;
    if (t === 'container1') {
      u.uTint.value.set(0x7a3b2a);
      u.uTintAmt.value = 0.5;
    }
  }
  /**
   * Couvert au sol, sans effet sur le jeu : touffes, fleurs, cailloux ; il disparaît case par case sous les tours (setTile).
   * c = { t, n, col:[a,b] | absent, s:[min,max], k:[min,max] taille des bouquets, r: rayon du bouquet, at }
   * block : seulement là où l'on ne construit pas (arbres : ils ne doivent pas passer pour des obstacles)
   * at : 'any' partout ; 'wild' par plages ; 'road' au bord des routes ; 'shore' au bord de l'eau ; 'water' sur l'eau ; 'foot' au pied des parois ; 'tree' sous les arbres
   */
  async cover(map, T, c, ci, plan, height, k) {
    const m = await tryModel(c.t);
    if (!m || this.dead) return;
    this.dress(m, c.t, T);
    const R = rng(map.level.seed + 5 + ci * 131),
      N2 = makeNoise(map.level.seed + 300 + (c.zone ?? ci)),
      n = Math.round(c.n * (/grass|flower/.test(c.t) ? k : 0.4 + 0.6 * k)),
      D = new THREE.Object3D(),
      col = new THREE.Color(),
      a = c.col && new THREE.Color(c.col[0]),
      b = c.col && new THREE.Color(c.col[1]),
      white = new THREE.Color(1, 1, 1),
      [s0, s1] = c.s || [0.7, 1.35],
      [k0, k1] = c.k || [2, 8],
      rr = c.r ?? 0.34,
      wet = map.water.length > 0,
      at = c.at || 'any',
      lt = T.leaf?.[c.t] || (c.t === 'reed1' ? [0.86, 1.08, 0.7] : [1, 1, 1]),
      q = {},
      I = [],
      occ = plan.occ,
      float = plan.filter(p => p.s && FLOAT.test(p.t)),
      trees = at === 'tree' ? plan.filter(p => TREE.test(p.t) && p.s) : null;
    if (at === 'tree' && !trees.length) return;
    if ((at === 'shore' || at === 'water') && !wet) return;
    if (at === 'water' && /rock/.test(c.t) && map.water.every(w => w.sharp)) return; // pas d'écueils dans un bassin de port
    if (at === 'foot' && !map.relief.length && !map.tunnels.length) return;
    for (let i = 0; i < n * 14 && I.length < n; i++) {
      let cx, cz;
      if (at === 'road') {
        const p = R.pick(map.paths);
        p.at(R.range(-5, p.length), (R() < 0.5 ? -1 : 1) * R.range(0.7, 1.12), q);
        cx = q.x;
        cz = q.z;
      } else if (trees) {
        const p = R.pick(trees),
          w = R() * 6.28,
          d = R.range(0.35, 1.05);
        cx = p.x + Math.cos(w) * d;
        cz = p.z + Math.sin(w) * d;
      } else {
        cx = R.range(-8, 18);
        cz = R.range(-9, 27);
      }
      if (at === 'wild' && N2.fbm(cx * 0.32, cz * 0.32, 2) < (c.min ?? 0.56)) continue;
      const K = k0 + R.int(Math.max(1, k1 - k0)),
        tone = R();
      for (let j = 0; j < K && I.length < n; j++) {
        const w = R() * 6.28,
          d = Math.sqrt(R()) * rr,
          x = cx + Math.cos(w) * d,
          z = cz + Math.sin(w) * d,
          s = S * R.range(s0, s1),
          pd = map.roadDist(x, z);
        if (pd < (c.d ?? 0.7) || Math.hypot(x - map.hq.x, z - map.hq.z) < 1.35) continue;
        const wd = wet ? waterDist(map, x, z) : 9;
        if (at === 'water' ? wd > -(c.wd ?? 0.4) || map.pathDist(x, z) < 0.95 : at === 'shore' ? wd < 0.02 || wd > 0.45 : wd < 0.22) continue;
        if (at === 'foot') {
          // au pied d'une paroi : sol bas, relief tout proche
          if (reliefAt(map, x, z) > 0.14) continue;
          const w2 = R() * 6.28;
          if (reliefAt(map, x + Math.cos(w2) * 0.5, z + Math.sin(w2) * 0.5) < 0.4) continue;
        }
        if (at === 'water') {
          if (float.some(o => Math.hypot(o.x - x, o.z - z) < (o.t === 'landing1' ? 1.9 : 1.05))) continue;
        } else if (at !== 'tree' && occ.some(o => o[2] > 0.6 && o[2] < 3 && Math.hypot(o[0] - x, o[1] - z) < o[2] * 0.85)) continue;
        if (map.fields.some(f => inField(f, x, z, 0.05))) continue;
        if (c.block && (map.tile(Math.round(x), Math.round(z)) === 0 || map.pathDist(x, z) < 1)) continue;
        D.position.set(x, at === 'water' ? LEVEL + 0.01 + (c.y || 0) : height(x, z) - 0.005 + (c.y || 0), z);
        D.rotation.set(0, R() * 6.28, 0);
        D.scale.set(s * 1.1, s * R.range(0.75, 1.1), s * 1.1);
        D.updateMatrix();
        if (a) {
          col.copy(a).lerp(b, tone * 0.7 + R() * 0.3);
          col.multiplyScalar(R.range(1.5, 2.2) / Math.max(col.r, col.g, col.b)).lerp(white, 0.12);
        } else {
          const v = R.range(0.9, 1.15) * (m.leaf ? leafK(c.t, T) : 1);
          col.setRGB(v * lt[0], v * lt[1], v * lt[2]);
        }
        I.push({ M: D.matrix.clone(), c: [col.r, col.g, col.b], s });
      }
    }
    if (I.length) this.pack(m, c.t, I, { tiles: true, shadow: c.shadow, geo: /rock/.test(c.t) && s1 < 0.75 ? pebble(m) : null });
  }
  /** cultures : rangs plantés dans le repère de chaque champ, et haie basse sur ses bords */
  async crops(map, T, plan, height, k) {
    const R = rng(map.level.seed + 900),
      D = new THREE.Object3D(),
      by = new Map(),
      add = (t, x, y, z, s, rot, c) => {
        D.position.set(x, y, z);
        D.rotation.set(0, rot, 0);
        D.scale.set(s, s * R.range(0.88, 1.08), s);
        D.updateMatrix();
        if (!by.has(t)) by.set(t, []);
        by.get(t).push({ M: D.matrix.clone(), c, s });
      };
    const free = (x, z, m) =>
      map.roadDist(x, z) > m &&
      Math.hypot(x - map.hq.x, z - map.hq.z) > 1.4 &&
      (!map.water.length || waterDist(map, x, z) > 0.2) &&
      !plan.occ.some(o => Math.hypot(o[0] - x, o[1] - z) < Math.max(0.4, o[2] * 0.8)); // un obstacle reste visible au milieu des blés
    const thin = k < 0.5 ? 1.5 : k < 0.9 ? 1.2 : 1;
    for (const f of map.fields) {
      const C = CROP[f.t],
        a = ((f.rot || 0) * Math.PI) / 180,
        cs = Math.cos(a),
        sn = Math.sin(a),
        pos = (u, v) => [f.x + u * cs - v * sn, f.z + u * sn + v * cs],
        lv = f.t === 'riziere' ? fieldLevel(f, height) + 0.03 : null;
      if (C)
        for (let u = -f.w / 2 + C.b * 0.6, row = 0; u < f.w / 2 - C.b * 0.3; u += C.b * thin, row++)
          for (let v = -f.h / 2 + C.a * 0.6; v < f.h / 2 - C.a * 0.3; v += C.a * thin) {
            const j = f.t === 'riziere' ? 0.02 : 0.05,
              [x, z] = pos(u + R.range(-j, j), v + R.range(-j, j));
            if (!free(x, z, 0.74)) continue;
            const t = C.t[row % C.t.length],
              w = R.range(0.9, 1.12) * leafK(t, T);
            add(t, x, lv ?? height(x, z), z, S * R.range(...C.s) * (thin > 1 ? 1.12 : 1), R() * 6.28, [w, w, w * 0.97]);
          }
      if (T.hedge && f.t !== 'riziere')
        for (const [L, u0, v0, du, dv] of [
          [f.w, -f.w / 2, -f.h / 2 - 0.16, 1, 0],
          [f.h, f.w / 2 + 0.16, -f.h / 2, 0, 1]
        ])
          for (let s = 0; s < L; s += 0.3) {
            if (R() < 0.16) continue;
            const [x, z] = pos(u0 + du * s, v0 + dv * s);
            if (!free(x, z, 0.95)) continue;
            const v = R.range(0.85, 1.15) * leafK(T.hedge, T),
              l = T.leaf?.[T.hedge] || [1, 1, 1];
            add(T.hedge, x, height(x, z) - 0.01, z, S * R.range(0.42, 0.62), R() * 6.28, [v * l[0], v * l[1], v * l[2]]);
          }
    }
    for (const [t, I] of by) {
      const m = await tryModel(t);
      if (!m || this.dead) continue;
      this.dress(m, t, T);
      this.pack(m, t, I, { tiles: true, shadow: /sunflower|bush/.test(t) });
    }
  }
  /** cache ou rétablit le couvert d'une case (construction / vente) */
  setTile(c, r, on) {
    const L = this.tiles.get(r * 32 + c);
    if (!L) return;
    for (const [P, i] of L) P.off[i] = on ? 0 : 1;
    this.dirty = true;
  }
  dispose() {
    this.dead = true;
    before.delete(this.hook);
    this.meshes.forEach(m => m.dispose());
    this.group.clear();
    this.meshes = [];
    this.packs = [];
    this.tiles.clear();
  }
}
