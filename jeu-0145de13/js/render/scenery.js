// Décors : plan de placement déterministe (arbres, rochers, constructions, traces de guerre), couvert végétal et cultures, puis rendu instancié :
// deux niveaux de détail par modèle, tri selon ce que la caméra voit, et décor qui subit les explosions (voir shock).
import * as THREE from '../../vendor/three.min.js';
import { rng } from '../sim/rng.js';
import { waterDist, reliefAt } from '../sim/map.js';
import { skinOf } from '../data/themes.js';
import { tryModel, gust, flatGeometry, S } from './models.js';
import { makeNoise } from './noise.js';
import { before, sky, garde as charge } from './engine.js';
import { LEAFK, TREE, shapes, bank, dressMat, mood } from './lod.js';
import { TALL, maxTop, planWar } from './battle.js';
import { matieres, lumiere, plaquer } from './leger.js';
import { imprimer, FIN } from './sol.js';
import { cuireOmbres, porteuse } from './ombres.js';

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
  watchtower1: 0.65,
  // v3 : ce que la guerre laisse
  sandbags1: 0.35,
  wire1: 0.3,
  snag1: 0.2,
  snag2: 0.4,
  pole1: 0.4,
  wall1: 0.5,
  hesco1: 0.4,
  foxhole1: 0.42
};
/** correction d'échelle : tout est ramené à celle du fantassin (1,12 fois la taille réelle), à quelques pour cent près */
const SC = {
  lantern1: 0.8,
  umbrella1: 0.8,
  hedgehog1: 0.9,
  haybale1: 0.72,
  rubble1: 0.95,
  crates1: 0.92,
  stump1: 0.75,
  bush_flower: 0.85,
  landing1: 1
};
/** teintes ramenées à celles d'un film : modèles dont la texture est trop vive */
const TONE = {
  tunnel1: [0.54, 0.53, 0.46], // béton sali, pas une dalle neuve
  arch1: [0.72, 0.84, 0.95],
  mesa1: [0.8, 0.88, 0.96],
  mesa2: [0.8, 0.88, 0.96],
  rock_red1: [0.76, 0.86, 0.95],
  rock_red2: [0.76, 0.86, 0.95],
  fountain1: [0.86, 0.72, 0.64],
  haybale1: [0.8, 0.76, 0.72],
  agave1: [0.56, 0.52, 0.36],
  flowers1: [0.78, 0.74, 0.7],
  flowers2: [0.86, 0.84, 0.84],
  acacia1: [0.84, 0.86, 0.7],
  joshua1: [0.86, 0.86, 0.72],
  pampas1: [0.74, 0.66, 0.52],
  wheat1: [0.76, 0.72, 0.62],
  rice1: [0.74, 0.76, 0.6],
  sunflower1: [0.86, 0.86, 0.76],
  lavender1: [0.84, 0.82, 0.84],
  // rouille passée au soleil : de vieilles carcasses, pas l'ennemi qu'on vient de détruire
  tank_wreck: [3, 2.2, 1.65],
  car_wreck: [2.4, 1.9, 1.5]
};
/** sables clairs : les roches scannées, sombres, y feraient des trous noirs ; elles prennent la clarté du pays */
const ROCKY = { desert: [2.3, 2.05, 1.75], cote: [1.9, 1.85, 1.7] };
/** terre qui coiffe un portail de tunnel : couleur du sol voisin, telle qu'on la voit (mousse dans la jungle) */
const BANK = { cote: [0.6, 0.47, 0.24], canyon: [0.45, 0.185, 0.02], jungle: [0.155, 0.2, 0.018] };
const HOUSE =
    /^(ruin|block|shop|house|barn|adobe|temple|hangar|bunker|cabin|minka|village|church|pagoda|windmill|hut|beachhut|gasstation|lighthouse|oiltank|watertower)/,
  FLOAT = /^(boat|pier|landing)/, // posés au niveau de l'eau, pas sur le fond
  LEVEL = -0.1; // niveau de l'eau (cases)
const scaleOf = t => SC[t] || (HOUSE.test(t) ? 1.07 : /wreck|tractor|container/.test(t) ? 1.04 : 1);
const leafK = (t, T) => (LEAFK[t] || 1.5) * (T.leafK || 1);

/** part de la pente que l'objet suit : couché sur elle (1), à moitié enfoui dedans, ou toujours d'aplomb (0) */
const lean = t =>
  /^(log|sandbags|wire|barrels|crates|barrier|hedgehog|pipes|haybale|boat|car_wreck|bus_wreck|tank_wreck|tractor|container|rubble|foxhole|hesco|bush|agave|pampas|fern|lotus)/.test(
    t
  )
    ? 1
    : /^(rock_big|cliff)/.test(t)
      ? 0.45
      : /^(rock|lava_rock|ice|stump)/.test(t)
        ? 0.75
        : 0;
/** pente (écart de hauteur par case) au-delà de laquelle un objet semé au hasard ne tient plus */
const STEEP = t =>
  TREE.test(t) ? 1.25 : /^(cliff|rock_big)/.test(t) ? 1.1 : HOUSE.test(t) ? 0.35 : /^(log|haybale|barrels|crates|tent)/.test(t) ? 0.55 : 0.9;
const RIM = Array.from({ length: 12 }, (_, i) => [Math.cos((i * Math.PI) / 6), Math.sin((i * Math.PI) / 6)]);
/**
 * Assise : le sol est relevé sur le pourtour de l'emprise, b = [x0, x1, z0, z1] dans le repère de l'objet (cases), tourné de rot.
 * Renvoie la pente (gx, gz : dans ce repère), et y, la hauteur où poser l'objet incliné de k fois la pente pour qu'aucun bord ne flotte.
 * n : un point de mesure sur n (1 = douze points, 3 = quatre points pour les petites plantes)
 */
export function seat(height, x, z, rot, b, k, n = 1) {
  const c = Math.cos(rot),
    s = Math.sin(rot),
    mx = (b[0] + b[1]) / 2,
    mz = (b[2] + b[3]) / 2,
    ax = Math.max(0.02, (b[1] - b[0]) / 2),
    az = Math.max(0.02, (b[3] - b[2]) / 2),
    H = [];
  let gx = 0,
    gz = 0;
  for (let i = 0; i < 12; i += n) {
    const [u, v] = RIM[i],
      lx = mx + u * ax,
      lz = mz + v * az,
      h = height(x + lx * c + lz * s, z - lx * s + lz * c);
    H.push(h);
    gx += (h * u * n) / 6 / ax;
    gz += (h * v * n) / 6 / az;
  }
  let y = 1e9;
  for (let i = 0, j = 0; i < 12; i += n, j++) y = Math.min(y, H[j] - k * (gx * (mx + RIM[i][0] * ax) + gz * (mz + RIM[i][1] * az)));
  return { gx, gz, y };
}
/** ombres de contact et cours de terre battue des décors du plan, pour le masque du terrain : [x, z, rayon, force] */
export function stamps(plan) {
  const ao = [],
    yard = [];
  for (const p of plan) {
    if (!p.s || p.bridge || p.wet || /^(tunnel|torii|arch|mesa|wire)/.test(p.t)) continue;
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

const smooth = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
/** le décor s'éclaircit au-delà de LISIERE[0] cases du bord de la carte et s'arrête à LISIERE[1] : plus loin, le sol nu (voir sol.js) */
export const LISIERE = [2.5, 6.5];
/**
 * Lointain : les arbres, maisons et falaises écartés de la bordure restent en réserve jusqu'à HORIZON cases du bord. La vue du joueur ne les dessine
 * jamais ; la caméra de combat et l'écran titre, qui regardent l'horizon, retrouvent une forêt au lieu d'une colline nue.
 */
export const HORIZON = 11;
/** distance au bord de la carte (0 dedans) */
export const dehors = (map, x, z) => Math.hypot(Math.max(0, -0.5 - x, x - map.W + 0.5), Math.max(0, -0.5 - z, z - map.H + 0.5));
/** faut-il garder ce qui tombe à cette place ? tirage lié à la place elle-même : il ne décale rien de ce qui suit */
const garde = (map, x, z, a = LISIERE[0], b = LISIERE[1]) => {
  const d = dehors(map, x, z);
  if (d <= a) return true;
  const h = Math.abs(Math.sin(x * 127.1 + z * 311.7) * 43758.5453) % 1;
  return d < b && h > smooth(a, b, d);
};

/**
 * Petit décor sans rôle : une bonne moitié seulement est gardée (tirage lié à la place, rien d'autre ne bouge). Ce qui bloque une case, ce que la carte
 * a posé elle-même, les tranchées et les ponts restent tous.
 */
const utile = (map, p) => {
  if (!p.s || p.set || p.grid || p.bridge || p.low) return true;
  const d = dehors(map, p.x, p.z),
    petit = (TALL[p.t] || 0) < 0.75;
  return (
    Math.abs(Math.sin(p.x * 91.7 + p.z * 47.3) * 43758.5453) % 1 <
    (p.war ? 0.62 : petit ? (d > 1.5 ? 0.3 : 0.55) : HOUSE.test(p.t) ? 1 : d > 2 ? 0.6 : 0.85)
  );
};
export function planScenery(map, theme, density = 1) {
  const T = skinOf(map.level),
    R = rng(map.level.seed * 31 + 7),
    N2 = makeNoise(map.level.seed + 77),
    out = [],
    loin = (out.loin = []),
    occ = [];
  const put = (t, x, z, rot, s = 1, o = {}, voir = true) => {
    const a = (rot * Math.PI) / 180,
      r = (RAD[t] || 0.4) * s;
    if (voir) out.push({ t, x, z, rot: a, s, ...o });
    else if (TALL[t] > 0.85 && dehors(map, x, z) < HORIZON && Math.abs(Math.sin(x * 53.1 + z * 71.9) * 9821.7) % 1 < 0.6)
      loin.push({ t, x, z, rot: a, s, loin: 1, ...o });
    const o0 = occ.length;
    if (t === 'arch1') for (const k of [-1.8, 1.7]) occ.push([x + k * Math.cos(a), z - k * Math.sin(a), r]);
    else occ.push([x, z, r]);
    if (voir && !utile(map, out[out.length - 1])) {
      // il a tenu sa place pendant le tirage des suivants ; à la fin, elle est rendue
      out.pop();
      for (let i = o0; i < occ.length; i++) occ[i].libre = 1;
    }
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
  /** taille qu'un objet peut prendre ici sans cacher la route ; 0 s'il vaut mieux y mettre autre chose */
  const fit = (t, x, z, s, min) => {
    const h = TALL[t] || 0;
    if (h * s < 0.5) return s;
    const r = RAD[t] || 0.4,
      top = maxTop(map, x, z, Math.min(1.2, r * 0.8), HOUSE.test(t) || r > 2 ? r * 0.6 : 0.15);
    return h * s <= top ? s : top / h >= min * s ? top / h : 0;
  };
  const LOW = T.small.filter(([t]) => (TALL[t] || 0) < 0.72);
  for (const s of map.sets) {
    let { rot, x, z } = s;
    if (s.t === 'torii1') {
      // un torii se franchit : son passage suit la route la plus proche
      const q = {};
      let d = 0.7;
      for (const p of map.paths)
        for (let i = 0; i < p.n; i += 2) {
          const l = Math.hypot(p.x[i] - s.x, p.z[i] - s.z);
          if (l < d) {
            d = l;
            p.at(i * p.step, 0, q);
            x = q.x;
            z = q.z;
            rot = (Math.atan2(q.dx, q.dz) * 180) / Math.PI;
          }
        }
    }
    put(s.t, x, z, rot, TALL[s.t] ? Math.max(0.86, fit(s.t, x, z, 1, 0.1)) : 1, { set: 1, wet: s.wet });
  }
  const cityG = !!T.city;
  for (const b of map.bridges)
    out.push({ t: cityG ? 'bridge1' : 'bailey1', x: b.x, z: b.z, rot: (b.rot * Math.PI) / 180, s: 1, len: b.len, bridge: 1 });
  out.city = cityG;
  // obstacles de la grille : arbres et rochers loin de la route, restes de la guerre à ses abords
  const war = T.war || {},
    block = war.block || [],
    warK = block.length ? (war.blockK ?? 0.4) * (map.level.tuto ? 0.4 : 1) : 0;
  for (const o of map.obstacles) {
    const tall = o.k < (T.tall ?? 0.52),
      near = map.roadDist(o.x, o.z) < 1.75,
      top = maxTop(map, o.x, o.z, 0.45, 0.22);
    let t = tall && top > 1.2 ? wpick(T.trees, grove(o.x, o.z)) : wpick(LOW.length ? LOW : T.small),
      s = o.s * (tall ? 0.8 : 0.95),
      w = 0;
    if (R() < warK * (near ? 1.35 : 0.5)) {
      const L = block.filter(([n]) => (TALL[n] || 0.3) * 0.75 < Math.max(0.42, top)),
        c = L.length ? wpick(L) : null;
      if (c) {
        t = c;
        s = R.range(0.92, 1.04);
        w = 1;
      }
    }
    const h = TALL[t] || 0;
    if (h * s > top) s = Math.max(top / h, w ? 0.7 : 0.45);
    put(t, o.x, o.z, w && /wall|hesco|sandbags|fence/.test(t) ? Math.round(o.rot / 90) * 90 + R.range(-12, 12) : o.rot, s, { grid: 1, war: w });
  }
  const { W, H } = map,
    inGrid = (x, z, m) => x > -0.5 - m && x < W - 0.5 + m && z > -0.5 - m && z < H - 0.5 + m,
    wd = (x, z) => (map.water.length ? waterDist(map, x, z) : 9),
    hqD = (x, z) => Math.hypot(x - map.hq.x, z - map.hq.z);
  // traces de la guerre : tranchées, trous d'obus, barbelés, épaves (les creux sont dessinés par le terrain)
  out.war = planWar(map, T, map.level.seed, { put, clear, occ, crop }, density);
  for (const p of out)
    if (/_wreck/.test(p.t) && !out.war.soot.some(o => Math.hypot(o.x - p.x, o.z - p.z) < 0.1))
      out.war.soot.push({ x: p.x, z: p.z, r: (RAD[p.t] || 0.5) * p.s * 1.1, a: 0.2 });
  // portails de tunnel : éboulis et broussailles contre les murs en aile et sur la butte, hors des cases constructibles
  for (const t of map.tunnels)
    for (const e of t.ends)
      for (let i = 0, k = 0; i < 26 && k < 6; i++) {
        const a = R.range(-1.5, 0.45),
          b = (R() < 0.5 ? -1 : 1) * R.range(a > -0.3 ? 1.75 : 1.3, 2.4),
          x = e.x + e.dx * a - e.dz * b,
          z = e.z + e.dz * a + e.dx * b;
        if (inGrid(x, z, 0) && map.tile(Math.round(x), Math.round(z)) === 0) continue;
        if (map.roadDist(x, z) < 0.85 || wd(x, z) < 0.3 || hqD(x, z) < 1.6 || !clear(x, z, 0.12)) continue;
        put(k % 3 === 2 && LOW.length ? wpick(LOW) : R.pick(['rock1', 'rock2', 'rock2']), x, z, R() * 360, R.range(0.7, 1.25));
        k++;
      }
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
        const s = fit(t, x, z, R.range(0.92, 1.08), 0.86);
        if (s && clear(x, z, r * 0.8)) put(t, x, z, R.int(4) * 90 + R.range(-3, 3), s, {}, garde(map, x, z, 3.5, 7.4));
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
      const s = fit(t, x, z, R.range(0.8, 1.05), 0.7);
      if (s && map.pathDist(x, z) > r + 0.6 && wd(x, z) > r && clear(x, z, r) && !inGrid(x, z, r * 0.8)) put(t, x, z, R() * 360, s);
    }
  // falaises et gros rochers en couronne
  if (T.cliff)
    for (let i = 0; i < 26; i++) {
      const a = (i / 26) * 6.283 + R.range(-0.1, 0.1),
        x = 5 + Math.sin(a) * R.range(12, 15),
        z = 9 + Math.cos(a) * R.range(16, 19.5);
      if (map.pathDist(x, z) > 3 && wd(x, z) > 1.8 && R() < 0.5 && clear(x, z, 0.6))
        put(R() < 0.55 ? T.cliff : T.big[0], x, z, a * 57.3 + 180 + R.range(-25, 25), R.range(0.9, 1.5), {}, dehors(map, x, z) < LISIERE[1]);
    }
  // bord des routes hors de la zone de combat : clôtures, lampadaires, pylônes...
  if (T.road)
    for (const p of map.paths) {
      const q = {};
      for (let s = -1.2, i = 0; s > -p.back; s -= T.road.step || 1.4, i++)
        for (const side of T.road.both || i % 2 ? [-1, 1] : [1]) {
          p.at(s, side * (T.road.d || 1.05), q);
          if (
            dehors(map, q.x, q.z) > LISIERE[1] - 1 ||
            inGrid(q.x, q.z, 0.2) ||
            map.pathDist(q.x, q.z) < 0.8 ||
            wd(q.x, q.z) < 0.4 ||
            !clear(q.x, q.z, 0.3)
          )
            continue;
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
    let t = big ? R.pick(T.big) : tall ? wpick(T.trees, grove(x, z)) : wpick(T.small),
      s = R.range(0.78, 1.2);
    const r = (RAD[t] || 0.4) * s;
    if (cityG && big) continue;
    if (g < r + 0.15 || map.pathDist(x, z) < r + 0.75 || wd(x, z) < r * 0.5 + 0.12 || hqD(x, z) < 2 + r) continue;
    if (!clear(x, z, r * (tall ? 0.42 : 0.55)) || crop(x, z, r * 0.7)) continue;
    const s2 = fit(t, x, z, s, 0.62);
    if (!s2 && LOW.length) t = wpick(LOW);
    put(t, x, z, R() * 360, s2 || s * 0.9, {}, garde(map, x, z));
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
  // une maison touchée de plein fouet s'effondre en gravats
  if (out.some(p => p.s && HOUSE.test(p.t) && p.x > -3 && p.x < 13 && p.z > -3 && p.z < 21)) out.push({ t: 'rubble1', x: -99, z: -99, rot: 0, s: 0 });
  out.occ = occ.filter(o => !o.libre);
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

// ------------------------------------------------------------------ rendu
/** comment un décor réagit aux explosions */
const HARD = 0, // il noircit
  SOFT = 1, // plante basse : arrachée ou brûlée
  WOOD = 2, // arbre : tombe, brûle, reste calciné
  LOOSE = 3, // objet projeté
  POST = 4, // poteau, clôture, panneau : couché par le souffle
  WALLS = 5; // bâtiment : façade noircie, puis effondrement
const kindOf = (t, leaf) =>
  TREE.test(t)
    ? WOOD
    : leaf || /^(reed|lotus)/.test(t)
      ? t === 'cactus1'
        ? POST
        : SOFT
      : /^(barrels|crates|barrier|haybale|umbrella|log|stump|sandbags|wire|tent|pipes|tractor|hedgehog|boat|car_wreck)/.test(t)
        ? LOOSE
        : /^(fence|streetlight|pylon|lantern|billboard|snag|pole|watchtower|antenna)/.test(t)
          ? POST
          : HOUSE.test(t)
            ? WALLS
            : HARD;
/** masse : freine la projection (1 = une caisse) */
const HEAVY = {
  car_wreck: 3.2,
  tractor1: 2.6,
  hedgehog1: 1.7,
  pipes1: 2.2,
  log1: 1.5,
  sandbags1: 1.4,
  tent1: 0.9,
  umbrella1: 0.4,
  haybale1: 0.9,
  boat1: 2
};
const FONTE = 0.06, // part des places en train de rapetisser quand on allège
  TILE = 1, // la case porte une tour
  GONE = 2; // détruit

/** plantes rases et cailloux semés par centaines */
const COUVERT = /^(grass|flowers|rock1$|reed)/;
const F = new THREE.Frustum(),
  PM = new THREE.Matrix4(),
  M0 = new THREE.Matrix4(),
  M1 = new THREE.Matrix4(),
  AX = new THREE.Vector3(),
  P0 = new THREE.Vector3(),
  P1 = new THREE.Vector3(),
  Q0 = new THREE.Quaternion(),
  Q1 = new THREE.Quaternion(),
  UPV = new THREE.Vector3(0, 1, 0);
/** la caméra penche-t-elle assez pour voir l'horizon ? jamais dans la vue du joueur, qui regarde d'au moins 0,68 rad (sinus 0,63) */
const auRas = e => e.cam.matrixWorld.elements[9] < 0.6;
const cellOf = (x, z) => (Math.floor(x) + 64) * 256 + Math.floor(z) + 64;

export class Scenery {
  constructor() {
    this.group = new THREE.Group();
    this.meshes = [];
    this.packs = [];
    this.tiles = new Map();
    this.high = new Map(); // grands objets par case
    this.grid = new Map();
    this.busy = new Set();
    this.lists = new Map();
    this.plats = new Map(); // couvert à imprimer dans l'image du sol (voir imprimer)
    this.garde = 1; // part du petit décor dessinée ; suit doucement celle que demande l'allègement (voir engine.garde)
    this.anims = [];
    this.dirty = true;
    this.pres = 1; // 0 vue d'ensemble, 1 de près (voir view)
    this.last = { x: 1e9, z: 0, dist: 1, az: 0, a: 0 };
    this.porteurs = new THREE.Group(); // décors qui portent une ombre : hors de la scène, dessinés seulement quand on la cuit (voir ombres.js)
    this.lieu = null; // ombres à refaire : [x0, x1, z0, z1], et l'instant prévu
    this.cuit = false;
    this.hook = e => this.frame(e);
    this.feu = null; // (x, y, z, rayon, hauteur, dx, dz) : flammes brèves d'un arbre ou d'un bâtiment, posé par la scène
  }
  /** met de côté les places d'un modèle ; toutes celles d'un même modèle finissent dans le même lot (voir pack) */
  add(m, t, L, o = {}) {
    const k = t + (o.peb ? '|c' : '');
    if (!this.lists.has(k)) this.lists.set(k, { m, t, L: [], shadow: false, peb: !!o.peb });
    const q = this.lists.get(k);
    if (o.shadow) q.shadow = true;
    if (o.tiles) for (const i of L) i.tile = true;
    for (const i of L) q.L.push(i);
  }
  /**
   * Un modèle instancié. Toutes les places sont gardées à part (M matrices, C couleurs, V encombrement) et seules celles que l'on voit
   * sont recopiées pour le dessin (voir fill) : « far » silhouette allégée ; « near » modèle complet, de près ; « burnt » carcasse d'arbre calcinée.
   * shadow : il porte une ombre, cuite dans l'image du sol.
   */
  pack({ m, t, L, shadow, peb }) {
    const G = shapes(m, t),
      leg = matieres(m, m.leaf || (TALL[t] || (HOUSE.test(t) ? 1.5 : 0)) > 0.9, flatGeometry(m).boundingBox),
      far = peb && G.peb ? G.peb : G.far,
      near = peb && G.peb ? G.peb : G.near,
      spare = t === 'rubble1' ? 6 : 0,
      n = L.length + spare,
      nl = L.filter(q => q.loin).length,
      b = near.boundingSphere,
      P = {
        t,
        m,
        G,
        n: L.length,
        max: n,
        vu: nl ? L.length - nl : 1e9, // à partir de ce rang : décor de l'horizon (voir HORIZON)
        kind: kindOf(t, m.leaf),
        M: new Float32Array(n * 16),
        C: new Float32Array(n * 3),
        V: new Float32Array(n * 6), // centre, rayon, hauteur (longueur d'ombre), pied
        U: null, // rang de retrait de chaque place, de 0 (toujours là) à 1 (la première à partir) ; voir classer
        S: new Float32Array(n), // échelle
        D: new Float32Array(n), // dégâts reçus
        off: new Uint8Array(n),
        burnt: null, // 1 : à dessiner calciné
        mb: null,
        ord: new Uint16Array(n).map((_, i) => i), // du plus proche au plus loin (voir ranger)
        ordN: 0,
        ordA: 9,
        // couvert ras : il s'épaissit à mesure qu'on s'approche
        rare: COUVERT.test(t) || peb,
        // un sapin est fait de rames presque à plat : à hauteur d'homme sa silhouette allégée se vide, il lui faut toutes ses branches plus loin
        pin: /^pine/.test(t) ? 7 : 1,
        leg,
        lod: near !== far,
        porte: null, // ses places dans la cuisson des ombres
        r0: b.radius + Math.hypot(b.center.x, b.center.z),
        y0: b.center.y,
        h0: near.boundingBox.max.y,
        dirty: true
      };
    if (nl) L.sort((a, b) => !!a.loin - !!b.loin);
    L.forEach((q, i) => {
      this.place(P, i, q.M, q.c, Math.max(Math.abs(q.s || S), 0.001));
      if (q.loin) return;
      if (q.tile) this.onTile(P, i, q.M.elements[12], q.M.elements[14]);
      this.enlist(P, i);
    });
    this.classer(P, L);
    // arbres et poteaux proches de la zone de jeu : retaillés quand une tour se pose à côté (voir trim)
    if (P.kind === WOOD || P.kind === POST) {
      const b = near.boundingBox;
      P.w0 = Math.max(b.max.x, -b.min.x, b.max.z, -b.min.z) * 0.8;
      P.K = new Float32Array(n).fill(1);
      for (let i = 0; i < L.length; i++) {
        const x = Math.round(P.V[i * 6]),
          z = Math.round(P.V[i * 6 + 2]);
        if (i >= P.vu || P.V[i * 6 + 4] < 0.95 || x < -2 || x > 12 || z < -2 || z > 21) continue;
        const k = z * 32 + x;
        if (!this.high.has(k)) this.high.set(k, []);
        this.high.get(k).push([P, i]);
        if (this.busy.size) this.trim(P, i);
      }
    }
    P.im = this.mesh(P, far, n, leg.loin);
    P.near = P.lod ? this.mesh(P, near, Math.min(n, 400), leg.loin) : null;
    P.mb = G.char ? this.mesh(P, G.char, n, leg.loin) : null; // prête dès le chargement : le premier arbre qui brûle ne crée rien en pleine vague
    if (shadow) {
      // triangles réservés à l'ombre (voir shapes)
      const g = new THREE.BufferGeometry();
      g.setIndex(G.far.index);
      Object.assign(g.attributes, G.far.attributes);
      if (G.cast) g.setDrawRange(...G.cast);
      const o = (P.porte = new THREE.InstancedMesh(g, porteuse(m.leaf ? m.mat.map : null), n));
      o.frustumCulled = false;
      this.porteurs.add(o);
      for (let i = 0; i < n; i++) this.poser(P, i);
    }
    const c = leg.loin.uniforms?.uCime;
    if (c) {
      shadow ? c.value.set(b.center.y * 1.12, near.boundingBox.max.y - b.center.y * 1.12) : c.value.set(0, 0);
      leg.loin.uniforms.uGivre.value = t === 'pine_snow' ? 1 : 0;
    }
    this.packs.push(P);
    return P;
  }
  /** ordre de retrait du petit décor quand il faut alléger : d'abord le plus loin de la route et le plus petit */
  classer(P, L) {
    const I = [];
    for (let i = 0; i < L.length; i++)
      if (L[i].tile || L[i].petit) {
        const x = P.V[i * 6],
          z = P.V[i * 6 + 2],
          d = this.map ? Math.min(1, this.map.roadDist(x, z) / 4) : 0;
        I.push([d * 0.5 + (1 - Math.min(1, P.V[i * 6 + 4])) * 0.3 + (Math.abs(Math.sin(x * 12.9 + z * 78.2) * 437.5) % 1) * 0.25, i]);
      }
    if (!I.length) return;
    I.sort((a, b) => a[0] - b[0]);
    P.U = new Float32Array(P.max);
    I.forEach(([, i], k) => (P.U[i] = (k + 1) / I.length));
  }
  mesh(P, g, n, mat) {
    const im = new THREE.InstancedMesh(g, mat, n);
    im.setColorAt(0, new THREE.Color(1, 1, 1)); // crée l'attribut de couleur
    im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    im.instanceColor.setUsage(THREE.DynamicDrawUsage);
    im.receiveShadow = true;
    // troupes, tours et murs d'abord, feuillages ensuite, sol en dernier : chacun cache ce qui vient après, que la puce n'a pas à calculer
    im.renderOrder = P.m.leaf ? 1 : 0;
    im.frustumCulled = false;
    im.name = P.t;
    im.count = 0;
    im.visible = false;
    this.group.add(im);
    this.meshes.push(im);
    return im;
  }
  /** ombre d'un ouvrage fixe bâti ailleurs (le QG), cuite avec celle du décor : g quitte la carte d'ombre des troupes */
  porter(g) {
    g.updateMatrixWorld(true);
    g.traverse(o => {
      if (!o.isMesh || !o.castShadow) return;
      o.castShadow = false;
      const q = new THREE.Mesh(o.geometry, porteuse());
      q.matrixAutoUpdate = false;
      q.matrix.copy(o.matrixWorld);
      this.porteurs.add(q);
    });
  }
  /** copie la place i dans la cuisson des ombres ; ce qui a disparu, ou n'existe qu'à l'horizon, n'en porte pas */
  poser(P, i) {
    M0.fromArray(P.M, i * 16);
    if (P.off[i] || i >= P.vu || i >= P.n) M0.makeScale(0, 0, 0);
    P.porte.setMatrixAt(i, M0);
  }
  /** la place i a changé : son ombre sera refaite dans un instant, en une fois avec ses voisines */
  bouge(P, i) {
    if (!P.porte) return;
    this.poser(P, i);
    P.porte.instanceMatrix.needsUpdate = true;
    if (!this.cuit) return; // partie reprise : les tours sont posées avant la première cuisson
    const v = i * 6,
      r = P.r0 * P.S[i] + (P.h0 * P.S[i] * Math.hypot(sky.dir.x, sky.dir.z)) / Math.max(0.2, sky.dir.y) + 0.6,
      x = P.V[v],
      z = P.V[v + 2],
      L = this.lieu || (this.lieu = [1e9, -1e9, 1e9, -1e9, 0, this.clock + 2]);
    L[0] = Math.min(L[0], x - r);
    L[1] = Math.max(L[1], x + r);
    L[2] = Math.min(L[2], z - r);
    L[3] = Math.max(L[3], z + r);
    L[4] = Math.min(this.clock + 0.35, L[5]);
  }
  /** écrit la place i d'un lot */
  place(P, i, M, c, s) {
    const e = M.elements;
    M.toArray(P.M, i * 16);
    if (c) P.C.set(c, i * 3);
    P.S[i] = s;
    const v = i * 6;
    P.V[v] = e[12];
    P.V[v + 1] = e[13] + P.y0 * s;
    P.V[v + 2] = e[14];
    P.V[v + 3] = P.r0 * s;
    P.V[v + 4] = P.h0 * s;
    P.V[v + 5] = e[13];
  }
  /** une tour posée à moins de 0,85 case */
  crowded(x, z) {
    if (!this.busy.size) return false;
    const c = Math.round(x),
      r = Math.round(z);
    for (let j = r - 1; j <= r + 1; j++)
      for (let i = c - 1; i <= c + 1; i++) if (this.busy.has(j * 32 + i) && Math.hypot(x - i, z - j) < 0.85) return true;
    return false;
  }
  onTile(P, i, x, z) {
    const k = Math.round(z) * 32 + Math.round(x);
    if (!this.tiles.has(k)) this.tiles.set(k, []);
    this.tiles.get(k).push([P, i]);
    if (this.busy.has(k) || this.crowded(x, z)) P.off[i] |= TILE;
  }
  /** inscrit une place dans la grille des dégâts (abords de la zone de combat seulement) */
  enlist(P, i) {
    const x = P.V[i * 6],
      z = P.V[i * 6 + 2];
    if (x < -6 || x > 16 || z < -7 || z > 25) return;
    const k = cellOf(x, z);
    if (!this.grid.has(k)) this.grid.set(k, []);
    this.grid.get(k).push([P, i]);
  }
  /** ce qu'un décor peut gêner au point regardé : 1 si la route ou une tour s'y trouve, 0 en plein champ (rien à dégager) */
  gene(x, z) {
    if (!this.map || this.crowded(x, z)) return 1;
    return Math.min(1, Math.max(0, (2 - this.map.roadDist(x, z)) / 0.7));
  }
  /** avant chaque rendu : décor touché, effacement devant la route, tri de ce que la caméra voit */
  frame(e) {
    const t = sky.time.value,
      dt = Math.min(0.05, Math.max(0, t - (this.clock ?? t))),
      c = e.cur;
    this.clock = t;
    if (this.anims.length) this.animate(dt);
    if (!this.cuit) {
      // premier rendu, derrière l'écran de chargement
      this.cuit = true;
      for (const P of this.packs) if (!P.m.leaf) plaquer(e.r, P.m);
      this.imprimer(e.r, c.az);
      cuireOmbres(e.r, this.porteurs, sky.dir, e.sun.shadow.intensity);
    } else if (this.lieu && t > this.lieu[4]) {
      cuireOmbres(e.r, this.porteurs, sky.dir, e.sun.shadow.intensity, this.lieu);
      this.lieu = null;
    }
    // de près, ce qui s'interpose entre la caméra et le point regardé s'efface
    const f = Math.min(1, Math.max(0, (0.74 - c.dist / (e.fitDist || 30)) / 0.18)) * this.gene(c.x, c.z),
      y = sky.height ? Math.max(0, sky.height(c.x, c.z)) : 0;
    this.see = this.see === undefined ? f : this.see + (f - this.see) * Math.min(1, dt * 7); // en douceur : rien n'apparaît ni ne disparaît d'un coup
    mood.uSee.value.set(c.x, y, c.z, this.see);
    mood.uSeeR.value = Math.max(1.2, Math.min(2.6, c.dist * 0.2));
    mood.uLeafSat.value = this.sat;
    lumiere(e.scene);
    // allègement : les objets retirés rapetissent en une seconde, aucun ne disparaît d'un coup
    if (Math.abs(charge.decor - this.garde) > 0.002) {
      const d = charge.decor - this.garde;
      this.garde += Math.sign(d) * Math.min(Math.abs(d), dt * 0.5);
      for (const P of this.packs) if (P.U) P.dirty = true;
    }
    this.cull(e);
  }
  /** ne garde que ce que la caméra voit ; refait seulement quand la vue a bougé ou que le décor a changé */
  cull(e) {
    const c = e.cur,
      l = this.last;
    let go = this.dirty || Math.abs(c.x - l.x) + Math.abs(c.z - l.z) > 0.3 || Math.abs(c.dist - l.dist) > l.dist * 0.02;
    go = go || Math.abs(c.az - l.az) > 0.012 || l.a !== e.cam.aspect || Math.abs(e.cam.position.y - l.y) > 0.3 || l.h !== e.h;
    go = go || this.large !== auRas(e);
    if (!go) {
      for (const P of this.packs)
        if (P.dirty) {
          if (!go) this.view(e);
          go = true;
          this.fill(P);
        }
      return;
    }
    Object.assign(l, { x: c.x, z: c.z, dist: c.dist, az: c.az, a: e.cam.aspect, y: e.cam.position.y, h: e.h });
    this.dirty = false;
    this.view(e);
    for (const P of this.packs) this.fill(P);
  }
  view(e) {
    const c = e.cur;
    e.cam.updateMatrixWorld();
    F.setFromProjectionMatrix(PM.multiplyMatrices(e.cam.projectionMatrix, e.cam.matrixWorldInverse));
    this.mg = 0.55 + c.dist * 0.02;
    // modèle complet au-delà de 34 points d'écran par mètre
    const px = (e.h * e.d) / 2 / Math.tan((e.cam.fov * Math.PI) / 360),
      D = (px * S) / 34;
    this.d2 = D * D;
    this.cam = e.cam.position;
    this.rase = !!e._free && e.cam.matrixWorld.elements[9] < 0.45; // caméra de combat, regard à l'horizontale
    this.large = auRas(e);
    const o = e._free || c;
    this.vx = Math.sin(o.az);
    this.vz = Math.cos(o.az);
    this.az = o.az;
    this.pc = px / Math.max(0.5, o.dist); // points d'écran par case, au point regardé
    this.pres = smooth(110, 210, this.pc); // 0 vue d'ensemble, 1 de près
    this.part = 0.62 + 0.38 * this.pres;
  }
  /** range les places d'un lot de la plus proche à la plus lointaine : les premières dessinées cachent les autres */
  ranger(P) {
    if (P.ordN === P.n && Math.abs(P.ordA - this.az) < 0.25) return;
    P.ordN = P.n;
    P.ordA = this.az;
    const { V, ord } = P,
      { vx, vz } = this;
    for (let i = 0; i < P.n; i++) ord[i] = i;
    ord.subarray(0, P.n).sort((a, b) => (V[b * 6] - V[a * 6]) * vx + (V[b * 6 + 2] - V[a * 6 + 2]) * vz);
  }
  fill(P) {
    this.ranger(P);
    const { n, M, C, V, off, im, near, burnt, ord } = P,
      U = P.U,
      lim = this.garde * (P.rare ? this.part : 1) * (1 + FONTE),
      Q = F.planes,
      { mg, cam } = this,
      fin = this.large ? 1e9 : P.vu,
      d2 = this.d2 * (this.rase ? P.pin : 1),
      A = im.instanceMatrix.array,
      B = im.instanceColor.array,
      nm = near ? near.instanceMatrix.count : 0;
    let k = 0,
      kn = 0,
      kb = 0;
    const copy = (i, A, B, k, f) => {
      const a = i * 16,
        b = k * 16;
      for (let j = 0; j < 16; j++) A[b + j] = M[a + j];
      if (f < 1) for (let j = 0; j < 11; j++) A[b + j] *= f;
      B[k * 3] = C[i * 3];
      B[k * 3 + 1] = C[i * 3 + 1];
      B[k * 3 + 2] = C[i * 3 + 2];
    };
    P.dirty = false;
    for (let o = 0; o < n; o++) {
      const i = ord[o];
      if (off[i] || i >= fin) continue;
      // rang propre à chaque place, toujours le même : le couvert se densifie sans jamais changer de dessin
      const f = U && U[i] ? (lim - U[i]) / FONTE : 1;
      if (f <= 0) continue;
      const v = i * 6,
        x = V[v],
        y = V[v + 1],
        z = V[v + 2],
        r = V[v + 3] + mg;
      let ok = true;
      for (let p = 0; p < 4 && ok; p++) {
        const { normal: N, constant } = Q[p];
        ok = N.x * x + N.y * y + N.z * z + constant > -r;
      }
      if (!ok) continue;
      if (burnt && burnt[i]) copy(i, P.mb.instanceMatrix.array, P.mb.instanceColor.array, kb++, f);
      else if (nm && kn < nm && (x - cam.x) ** 2 + (y - cam.y) ** 2 + (z - cam.z) ** 2 < d2)
        copy(i, near.instanceMatrix.array, near.instanceColor.array, kn++, f);
      else copy(i, A, B, k++, f);
    }
    im.count = k;
    this.send(im, k);
    if (near) {
      near.count = kn;
      this.send(near, kn);
    }
    if (P.mb) {
      P.mb.count = kb;
      this.send(P.mb, kb);
    }
  }
  /** n'envoie à la carte graphique que la partie utile des tableaux */
  send(im, k) {
    im.visible = k > 0;
    if (!k) return;
    for (const [a, s] of [
      [im.instanceMatrix, 16],
      [im.instanceColor, 3]
    ]) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, k * s);
      a.needsUpdate = true;
    }
  }
  /**
   * Place d'un objet du plan sur le sol : box son encombrement (m), s son échelle. Renvoie { pos, rot }, ou null si l'objet, semé au hasard,
   * tomberait sur une paroi trop raide pour lui. Ce qui repose par terre suit la pente et descend jusqu'à ne plus avoir de bord en l'air.
   */
  settle(p, box, height, leaf, s, theme) {
    const t = p.t,
      pos = new THREE.Vector3(p.x, 0, p.z),
      rot = new THREE.Quaternion().setFromAxisAngle(UPV, p.rot);
    if (p.bridge) return { pos, rot };
    const h = height(p.x, p.z),
      sink = /rock|cliff/.test(t) ? 0.06 : p.set || (theme === 'ville' && RAD[t] > 0.8) ? 0.02 : 0.01;
    pos.y = h - sink + (p.y || 0);
    if (p.wet && FLOAT.test(t)) pos.y = Math.max(h, LEVEL);
    else if (/^mesa/.test(t)) {
      // un relief entier : son pied descend jusqu'au point le plus bas du terrain qu'il couvre
      const rx = Math.max(box.max.x, -box.min.x) * s,
        rz = Math.max(box.max.z, -box.min.z) * s;
      for (let i = 0; i < 24; i++) {
        const c = Math.sin(i * 0.2618) * rx,
          d = Math.cos(i * 0.2618) * rz,
          y = height(p.x + c * Math.cos(p.rot) + d * Math.sin(p.rot), p.z - c * Math.sin(p.rot) + d * Math.cos(p.rot));
        pos.y = Math.min(pos.y, y - 0.05);
      }
    } else if (!/^(tunnel|torii|arch|mesa|pylon|pole)/.test(t)) {
      const f = s * (leaf ? 0.6 : 0.9),
        k = lean(t),
        // d'un arbre, seul le tronc touche le sol
        a = seat(height, p.x, p.z, p.rot, TREE.test(t) ? [-0.1, 0.1, -0.1, 0.1] : [box.min.x * f, box.max.x * f, box.min.z * f, box.max.z * f], k),
        g = Math.hypot(a.gx, a.gz);
      if (!p.grid && !p.set && !p.war && g > STEEP(t)) return null;
      // un bâtiment descend un peu, sans noyer sa porte
      pos.y = Math.max(pos.y + a.y - h, HOUSE.test(t) ? pos.y - 0.22 : -9);
      if (k && g > 0.01) rot.multiply(Q0.setFromUnitVectors(UPV, P0.set(-a.gx * k, 1, -a.gz * k).normalize()));
    }
    return { pos, rot };
  }
  async build(map, theme, plan, height, q) {
    const T = skinOf(map.level),
      by = new Map();
    this.h = height;
    this.map = map;
    this.sat = T.leafSat ?? 0.86;
    this.R = rng(map.level.seed + 4242);
    // l'horizon en dernier : il ne décale ni les teintes ni les rangs du reste
    for (const p of [...plan, ...(plan.loin || [])]) {
      if (!p.s && p.t !== 'rubble1') continue;
      if (!by.has(p.t)) by.set(p.t, []);
      if (p.s) by.get(p.t).push(p);
    }
    const D = new THREE.Object3D(),
      white = new THREE.Color(1, 1, 1);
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
        k = scaleOf(t),
        lt = (T.leaf?.[t] || [1, 1, 1]).map((v, i) => v * (TONE[t]?.[i] ?? 1));
      this.dress(m, t, T);
      if (!leaf && rock) mat.color.set(T.rockTint && !own ? T.rockTint : 0xffffff).lerp(white, own ? 0 : 0.35);
      const box = flatGeometry(m).boundingBox,
        I = [];
      for (const p of L) {
        const s = S * p.s * k;
        D.scale.set(s, s * (rock && !own ? 0.85 : 1), p.bridge ? S * Math.max(1, p.len / 2) : s);
        if (p.bridge && t === 'bridge1') D.scale.x = S * 0.92;
        const o = this.settle(p, box, height, leaf, s, theme);
        if (!o) continue;
        D.position.copy(o.pos);
        D.quaternion.copy(o.rot);
        D.updateMatrix();
        const v = R.range(0.86, 1.12);
        let c = [v, v, v];
        if (leaf) c = [v * R.range(0.92, 1.14) * lk * lt[0], v * lk * lt[1], v * R.range(0.84, 1.02) * lk * lt[2]];
        else if (T.cliffTint && /^(cliff1|rock_big)$/.test(t)) c = c.map((k, i) => k * T.cliffTint[i]);
        else if (T.hue?.[t]) c = R.pick(T.hue[t]).map(k => k * R.range(0.9, 1.1));
        else if (house && T.paint && /^(block|shop|ruin)/.test(t)) c = R.pick(T.paint).map(k => k * R.range(0.94, 1.06));
        const tn = T.tone?.[t] || (!T.hue?.[t] && !(T.snow && /_wreck$/.test(t)) && TONE[t]), // sous la neige, une carcasse reste froide
          rk = rock && !own && ROCKY[theme];
        if (tn && !leaf) c = c.map((k, i) => k * tn[i]);
        if (rk) c = c.map((k, i) => k * rk[i]);
        // un portail de tunnel est couvert de la poussière du pays
        if (t === 'tunnel1' && T.dust) {
          const l = 1 / Math.max(0.1, T.dust[0] * 0.3 + T.dust[1] * 0.59 + T.dust[2] * 0.11);
          c = c.map((k, i) => k * (0.4 + 0.6 * T.dust[i] * l));
          bank(m, BANK[theme] || (T.ground.earth || T.dust).map(k => k * 1.25), c);
        }
        I.push({
          M: D.matrix.clone(),
          c,
          s: p.bridge ? S * Math.max(1.2, p.len / 2) : s,
          tile: p.war && !p.grid,
          petit: !p.grid && !p.set && !p.bridge && (TALL[t] || 0) < 0.75,
          loin: p.loin
        });
      }
      if (I.length || t === 'rubble1') this.add(m, t, I, { shadow: !/^(grass|stump|fern|agave|pampas|rock1|rock_red1)/.test(t) });
    });
    await Promise.all(jobs);
    if (q.grass > 0 && !this.dead) {
      await Promise.all((T.cover || []).map((c, i) => this.cover(map, T, c, i, plan, height, q.grass)));
      if (map.fields.length) await this.crops(map, T, plan, height, q.grass);
    }
    if (this.dead) return this;
    for (const l of this.lists.values()) this.pack(l);
    this.lists.clear();
    before.add(this.hook);
    return this;
  }
  /** réglages de matière propres au thème (les modèles sont partagés d'une carte à l'autre : tout est remis à chaque fois) */
  dress(m, t, T) {
    dressMat(m.mat, m.leaf, m.leaf || (TALL[t] || (HOUSE.test(t) ? 1.5 : 0)) > 0.9, flatGeometry(m).boundingBox);
    const u = m.mat.userData.u;
    if (!u) return;
    if (m.leaf) {
      u.uSnow.value = T.snow ? (T.snowLeaf?.[t] ?? (t === 'pine_snow' ? 0.15 : 0.75)) : 0;
      return;
    }
    u.uFillAmt.value = 0.6;
    u.uSnow.value = T.snow && t !== 'ice1' ? (/_wreck$/.test(t) ? 0.14 : T.snow) : 0;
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
      n = c.n,
      D = new THREE.Object3D(),
      col = new THREE.Color(),
      a = c.col && new THREE.Color(c.col[0]),
      b = c.col && new THREE.Color(c.col[1]),
      gray = new THREE.Color(),
      [s0, s1] = c.s || [0.7, 1.35],
      [k0, k1] = c.k || [2, 8],
      rr = c.r ?? 0.34,
      wet = map.water.length > 0,
      at = c.at || 'any',
      lt = (T.leaf?.[c.t] || (c.t === 'reed1' ? [0.74, 0.84, 0.6] : [1, 1, 1])).map((v, i) => v * (TONE[c.t]?.[i] ?? 1)),
      q = {},
      I = [],
      occ = plan.occ,
      war = plan.war || {},
      holes = (war.craters || []).filter(o => o.r > 0.16),
      float = plan.filter(p => p.s && FLOAT.test(p.t)),
      hulls = plan.filter(p => p.s && /_wreck|^(tractor|container|tent|foxhole|hesco|crates)/.test(p.t)), // rien ne pousse à travers une épave ou une caisse
      trees = at === 'tree' ? plan.filter(p => TREE.test(p.t) && p.s) : null,
      box = flatGeometry(m).boundingBox,
      rock = /rock|ice/.test(c.t);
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
          s = S * R.range(s0, s1) * (SC[c.t] || 1),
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
        if (hulls.some(o => Math.hypot(o.x - x, o.z - z) < (RAD[o.t] || 0.4) * o.s * 0.85)) continue;
        if (map.fields.some(f => inField(f, x, z, 0.05))) continue;
        if (c.block && (map.tile(Math.round(x), Math.round(z)) === 0 || map.pathDist(x, z) < 1)) continue;
        // terre retournée : rien ne pousse au fond des trous d'obus ni dans les tranchées
        if (holes.some(o => Math.hypot(o.x - x, o.z - z) < o.r * (1 - 0.35 * o.old) + 0.05)) continue;
        if (inTrench(war.trenches, x, z)) continue;
        const h = TALL[c.t] || 0;
        if (h * (s / S) > 0.55 && maxTop(map, x, z, 0.1) < h * (s / S)) continue;
        // les roseaux restent au ras de l'eau : pas de touffe plantée dans une falaise qui la borde
        if (at === 'shore' && [0, 1.57, 3.14, 4.71].some(a => height(x + Math.cos(a) * 0.2, z + Math.sin(a) * 0.2) > LEVEL + 0.26)) continue;
        D.rotation.set(0, R() * 6.28, 0);
        D.scale.set(s * 1.1, s * R.range(0.75, 1.1), s * 1.1);
        if (at === 'water') D.position.set(x, LEVEL + 0.01 + (c.y || 0), z);
        else {
          // couchées sur la pente, à demi pour les plantes ; rien sur une paroi
          const f = s * (rock ? 1 : 0.5),
            k = rock ? 0.9 : 0.6,
            o = seat(height, x, z, D.rotation.y, [box.min.x * f, box.max.x * f, box.min.z * f, box.max.z * f], k, 3),
            g = Math.hypot(o.gx, o.gz);
          if (g > (at === 'foot' ? 1.4 : 0.95)) continue;
          D.position.set(x, Math.min(o.y, height(x, z)) - (c.t === 'rock_sea1' ? s * 0.34 : rock ? 0.02 : 0.005) + (c.y || 0), z); // blocs de rivage à demi ensablés
          if (g > 0.03) D.quaternion.multiply(Q0.setFromUnitVectors(UPV, P0.set(-o.gx * k, 1, -o.gz * k).normalize()));
        }
        D.updateMatrix();
        if (a) {
          col.copy(a).lerp(b, tone * 0.7 + R() * 0.3);
          col.multiplyScalar(R.range(1, 1.5) / Math.max(col.r, col.g, col.b));
          col.lerp(gray.setScalar(col.r * 0.3 + col.g * 0.59 + col.b * 0.11), 0.22);
        } else {
          const v = R.range(0.9, 1.15) * (m.leaf ? leafK(c.t, T) : 1),
            rk = (/^rock\d/.test(c.t) && ROCKY[map.level.theme]) || [1, 1, 1];
          col.setRGB(v * lt[0] * rk[0], v * lt[1] * rk[1], v * lt[2] * rk[2]);
        }
        I.push({ M: D.matrix.clone(), c: [col.r, col.g, col.b], s });
      }
    }
    const L = I.filter(o => garde(map, o.M.elements[12], o.M.elements[14], 2, 6)),
      peb = /rock/.test(c.t) && s1 < 0.75;
    if (L.length)
      this.couvert(
        m,
        c.t,
        L,
        c.shadow ? 0.8 : /grass|flower/.test(c.t) ? 0.5 * k : 0.2 + 0.35 * k,
        { tiles: true, shadow: c.shadow, peb },
        at !== 'water'
      );
  }
  /**
   * Plantes et cailloux du couvert : tous sont imprimés dans l'image du sol (trace), où ils ne coûtent rien ; une part seulement se dresse en volume,
   * ce qui suffit à l'oeil. Une touffe retirée (allègement, tour posée, explosion) laisse son empreinte : le sol ne se vide pas.
   */
  couvert(m, t, L, part, o, trace = true) {
    const k = t + (o.peb ? '|c' : '');
    if (trace && (m.leaf || o.peb)) {
      if (!this.plats.has(k)) this.plats.set(k, { m, t, peb: !!o.peb, L: [] });
      // l'image fine s'arrête net : ce qui la dépasserait y serait tranché
      for (const q of L) {
        const x = q.M.elements[12],
          z = q.M.elements[14];
        if (Math.min(x - FIN.x0, FIN.x1 - x, z - FIN.z0, FIN.z1 - z) > 0.4) this.plats.get(k).L.push(q);
      }
    }
    const V = L.filter((q, i) => ((i * 157) & 255) < part * 256);
    if (V.length) this.add(m, t, V, o);
  }
  /** imprime le couvert vu d'en haut dans l'image du sol, une fois */
  imprimer(r, az) {
    const L = [];
    for (const { m, t, peb, L: I } of this.plats.values()) {
      if (!I.length) continue;
      const G = shapes(m, t),
        o = new THREE.InstancedMesh(peb && G.peb ? G.peb : G.far, null, I.length),
        c = new THREE.Color();
      I.forEach((q, i) => {
        o.setMatrixAt(i, q.M);
        o.setColorAt(i, c.setRGB(...q.c));
      });
      L.push([o, m]);
    }
    imprimer(r, L, az);
    this.plats.clear();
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
            add(
              t,
              x,
              lv ?? height(x, z),
              z,
              S * R.range(...C.s) * (thin > 1 ? 1.12 : 1),
              R() * 6.28,
              (TONE[t] || [1, 1, 0.97]).map(k => k * w)
            );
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
      // une rizière et une haie se lisent à leurs rangs : rien n'y manque
      this.couvert(m, t, I, t === T.hedge || t === 'rice1' ? 1 : 0.62, { tiles: true, shadow: /sunflower|bush/.test(t) });
    }
  }
  /** cache ou rétablit ce qui traîne sur une case (construction / vente) */
  setTile(c, r, on) {
    const k = r * 32 + c;
    on ? this.busy.delete(k) : this.busy.add(k);
    // les pièces débordent de leur case : ce qui pousse au bord des cases voisines s'efface aussi
    for (let z = r - 1; z <= r + 1; z++)
      for (let x = c - 1; x <= c + 1; x++)
        for (const [P, i] of this.tiles.get(z * 32 + x) || []) {
          const v = this.busy.has(z * 32 + x) || this.crowded(P.V[i * 6], P.V[i * 6 + 2]) ? P.off[i] | TILE : P.off[i] & ~TILE;
          if (v === P.off[i]) continue;
          P.off[i] = v;
          P.dirty = true;
          this.bouge(P, i);
        }
    for (let z = r - 1; z <= r + 2; z++) for (let x = c - 2; x <= c + 2; x++) for (const [P, i] of this.high.get(z * 32 + x) || []) this.trim(P, i);
  }
  /**
   * Champ de tir dégagé : un arbre dont la couronne recouvre une tour, ou qui se dresse devant elle, est rabattu à hauteur de buisson
   * (la case reste occupée) ; un poteau est retiré. Tout revient si la tour est vendue.
   */
  trim(P, i) {
    if (P.D[i] >= 100) return; // déjà à terre
    const v = i * 6,
      x = P.V[v],
      z = P.V[v + 2],
      k0 = P.K[i],
      h = P.V[v + 4] / k0,
      w = (P.w0 * P.S[i]) / k0,
      c = Math.round(x),
      r = Math.round(z);
    let k = 1,
      cut = 0;
    for (let j = r - 2; j <= r + 1; j++)
      for (let q = c - 2; q <= c + 2; q++) {
        if (!this.busy.has(j * 32 + q)) continue;
        const dx = Math.abs(x - q),
          dz = z - j; // positif : l'objet est du côté de la caméra
        if (P.kind === POST) {
          if ((dx < 0.62 && dz > -0.4 && dz < 1.3) || Math.hypot(dx, dz) < 0.85) cut = 1;
          continue;
        }
        if (dz > 0.2 && dz < 1.9 && dx < 0.42 + w * 0.75) k = Math.min(k, (0.5 + 0.3 * dz) / h);
        k = Math.min(k, Math.max(0, Math.hypot(dx, dz) - 0.42) / w);
      }
    k = Math.max(0.34, k);
    if (P.kind === POST) {
      const o = cut ? P.off[i] | TILE : P.off[i] & ~TILE;
      if (o === P.off[i]) return;
      P.off[i] = o;
      P.dirty = true;
      this.bouge(P, i);
    } else if (Math.abs(k - k0) > 0.01) {
      const f = k / k0;
      for (let j = 0; j < 11; j++) P.M[i * 16 + j] *= f;
      P.K[i] = k;
      P.S[i] *= f;
      P.V[v + 1] = P.V[v + 5] + (P.V[v + 1] - P.V[v + 5]) * f;
      this.bouge(P, i); // à la plus grande des deux tailles, puis à la nouvelle
      P.V[v + 3] *= f;
      P.V[v + 4] *= f;
      P.dirty = true;
      this.bouge(P, i);
    }
  }

  // ---------------------------------------------------------------- destruction
  /**
   * Explosion en (x, z), rayon r (cases), violence p (0 à 3) : plantes arrachées, arbres abattus ou incendiés, petits objets projetés,
   * façades noircies. Ce qui est détruit le reste jusqu'à la fin de la partie.
   */
  shock(x, z, r, p = 1) {
    if (!(p > 0) || !(r > 0) || this.dead) return;
    const R = Math.min(5, r * 1.15 + 0.2),
      m = R + 0.6;
    for (let cx = Math.floor(x - m); cx <= Math.floor(x + m); cx++)
      for (let cz = Math.floor(z - m); cz <= Math.floor(z + m); cz++) {
        const L = this.grid.get(cellOf(cx, cz));
        if (!L) continue;
        for (const q of L) {
          const [P, i] = q;
          if (P.off[i]) continue;
          const v = i * 6,
            dx = P.V[v] - x,
            dz = P.V[v + 2] - z,
            d = Math.max(0, Math.hypot(dx, dz) - Math.min(0.9, (RAD[P.t] || 0.2) * (P.S[i] / S) * 0.6));
          if (d >= R) continue;
          const k = p * (1 - d / R);
          P.D[i] += k;
          this.hit(P, i, k, dx, dz, d, r);
        }
      }
  }
  /** souffle d'un rotor en (x, z) : à appeler à chaque image, herbes et feuillages se couchent par bouffées (r : rayon en cases) */
  wash(x, z, r = 2.4) {
    const t = sky.time.value;
    if (t - (this.washT ?? -1) < 0.32 && t > this.washT) return;
    this.washT = t;
    gust(x, z, r, 0.45);
  }
  hit(P, i, k, dx, dz, d, r) {
    const R = this.R;
    switch (P.kind) {
      case SOFT:
        if (d < r * 0.72 || k > 0.8 || P.D[i] > 1.3) {
          // un obstacle de la grille garde une souche noircie : la case reste occupée
          if (P.S[i] > S * 0.72 && P.h0 * P.S[i] > 0.22) {
            if (P.D[i] < 90) this.squash(P, i, 0.42, 0.16);
            P.D[i] = 99;
          } else P.off[i] |= GONE;
          this.bouge(P, i);
        } else this.shade(P, i, 1 - 0.55 * Math.min(1, k * 1.4));
        P.dirty = true;
        break;
      case WOOD:
        if (P.D[i] >= 100) return;
        if (P.D[i] > 0.75) {
          P.D[i] = 100;
          this.fell(P, i, dx, dz, k, R() < 0.35 + k * 0.25);
        } else if (k > 0.2) {
          this.shade(P, i, 1 - 0.3 * k);
          P.dirty = true;
        }
        break;
      case LOOSE: {
        this.shade(P, i, 1 - 0.25 * Math.min(1, k));
        const w = HEAVY[P.t] || 1;
        if (k / w > 0.3 && !this.moving(P, i)) this.hurl(P, i, dx, dz, k / w);
        P.dirty = true;
        break;
      }
      case POST:
        if (P.D[i] >= 100) return;
        if (P.D[i] > 0.6) {
          P.D[i] = 100;
          this.topple(P, i, dx, dz, 1.42 + R.range(-0.06, 0.1), 0.5 + k);
        }
        this.shade(P, i, 1 - 0.35 * Math.min(1, k));
        P.dirty = true;
        break;
      case WALLS:
        this.shade(P, i, 1 - 0.3 * Math.min(1.4, k), 0.24);
        if (P.D[i] > 6.5 && P.D[i] < 900 && !this.map.level.tuto) {
          P.D[i] = 999;
          this.collapse(P, i);
        }
        P.dirty = true;
        break;
      default:
        this.shade(P, i, 1 - 0.22 * Math.min(1, k), 0.4);
        P.dirty = true;
    }
  }
  /** assombrit une place, sans descendre sous min fois une teinte moyenne */
  shade(P, i, k, min = 0.12) {
    const c = P.C,
      j = i * 3,
      l = Math.max(c[j], c[j + 1], c[j + 2]) * k;
    if (l < min) return;
    // la suie est neutre : la couleur s'éteint en même temps qu'elle s'assombrit
    const g = ((c[j] + c[j + 1] + c[j + 2]) / 3) * k,
      s = 0.35 + 0.65 * k;
    for (let a = 0; a < 3; a++) c[j + a] = g + (c[j + a] * k - g) * s;
  }
  squash(P, i, ky, kc) {
    M0.fromArray(P.M, i * 16).multiply(M1.makeScale(0.85, ky, 0.85));
    M0.toArray(P.M, i * 16);
    for (let a = 0; a < 3; a++) P.C[i * 3 + a] *= kc;
  }
  moving(P, i) {
    return this.anims.some(a => a.P === P && a.i === i);
  }
  /** choisit une direction de chute qui évite la route et les tours, la plus proche possible du souffle ; faux si tout est pris */
  aside(x, z, a, len) {
    for (const o of [0, 0.4, -0.4, 0.8, -0.8, 1.2, -1.2, 1.7, -1.7, 2.3, -2.3, 3.1]) {
      const c = Math.cos(a + o),
        s = Math.sin(a + o);
      let ok = true;
      for (let t = 0.35; t <= 1 && ok; t += 0.32) {
        const u = x + c * len * t,
          v = z + s * len * t;
        if (
          this.map.roadDist(u, v) < 0.62 ||
          this.busy.has(Math.round(v) * 32 + Math.round(u)) ||
          Math.hypot(u - this.map.hq.x, v - this.map.hq.z) < 1.1
        )
          ok = false;
      }
      if (ok) return a + o;
    }
    return null;
  }
  /** arbre abattu par le souffle, ou incendié sur pied ; il finit calciné */
  fell(P, i, dx, dz, k, fire) {
    const v = i * 6,
      x = P.V[v],
      z = P.V[v + 2],
      y = P.V[v + 5],
      h = P.V[v + 4],
      R = this.R,
      a = Math.hypot(dx, dz) > 0.05 ? Math.atan2(dz, dx) : R() * 6.28,
      dir = this.aside(x, z, a, h * 0.8),
      flat = dir === null || (fire && k <= 1.1) ? 0 : /^(pine|birch)/.test(P.t) ? 1.42 : /^(palm|coco|bamboo|dead|joshua)/.test(P.t) ? 1.48 : 1.2; // 0 : il reste debout
    if (flat) {
      this.topple(P, i, Math.cos(dir), Math.sin(dir), flat + R.range(-0.05, 0.05), 0.35 + k * 0.5, true);
      for (let t = 0.5; t <= 1; t += 0.5) this.onTile(P, i, x + Math.cos(dir) * h * 0.7 * t, z + Math.sin(dir) * h * 0.7 * t);
      if (!fire && R() < 0.45) return;
    }
    // il s'embrase d'un coup, noircit sous les flammes et s'éteint : rien ne brûle longtemps au bord de la route
    const u = Math.cos(dir) * Math.sin(flat) * h,
      w = Math.sin(dir) * Math.sin(flat) * h,
      e = Math.cos(flat) * h;
    this.feu?.(x + u * 0.3, y + 0.06 + e * 0.3, z + w * 0.3, 0.12 + h * 0.08, e * 0.6, u * 0.6, w * 0.6);
    this.anims.push({ P, i, type: 'burn', t: 0, dur: 1.2, step: 0, c: [P.C[i * 3], P.C[i * 3 + 1], P.C[i * 3 + 2]] });
  }
  /** bascule autour du pied, dans la direction (dx, dz), jusqu'à l'angle end ; w : vitesse de départ (rad/s) */
  topple(P, i, dx, dz, end, w, tree) {
    const l = Math.hypot(dx, dz) || 1;
    this.anims.push({
      P,
      i,
      type: 'fall',
      M: P.M.slice(i * 16, i * 16 + 16),
      ax: dz / l,
      az: -dx / l,
      a: 0,
      w,
      end,
      n: tree ? 2 : 1,
      g: 7 / (1 + P.V[i * 6 + 4])
    });
  }
  hurl(P, i, dx, dz, k) {
    const R = this.R,
      l = Math.hypot(dx, dz) || 1,
      v = Math.min(3.2, 0.7 + k * 1.3) * R.range(0.8, 1.2);
    let a = Math.atan2(dz / l, dx / l) + R.range(-0.35, 0.35);
    a = this.aside(P.V[i * 6], P.V[i * 6 + 2], a, v * 0.6) ?? a;
    this.anims.push({
      P,
      i,
      type: 'fly',
      M: P.M.slice(i * 16, i * 16 + 16),
      x: 0,
      y: 0,
      z: 0,
      vx: Math.cos(a) * v,
      vy: 1.1 + Math.min(2.4, k * 1.5),
      vz: Math.sin(a) * v,
      ax: Math.sin(a) + R.range(-0.4, 0.4),
      ay: R.range(-0.8, 0.8),
      az: -Math.cos(a) + R.range(-0.4, 0.4),
      a: 0,
      w: R.range(2, 5) * (HEAVY[P.t] > 1.6 ? 0.35 : 1),
      n: 2
    });
  }
  /** effondrement : le bâtiment s'écrase sur lui-même et laisse des gravats */
  collapse(P, i) {
    const v = i * 6,
      x = P.V[v],
      z = P.V[v + 2],
      r = (RAD[P.t] || 1) * (P.S[i] / S);
    this.anims.push({ P, i, type: 'crush', M: P.M.slice(i * 16, i * 16 + 16), t: 0, rx: this.R.range(-0.14, 0.14), rz: this.R.range(-0.14, 0.14) });
    const G = this.packs.find(o => o.t === 'rubble1');
    if (G && G.n < G.max) {
      const s = S * Math.min(1.9, Math.max(0.9, r * 1.15)),
        j = G.n++;
      M0.compose(P0.set(x, P.V[v + 5] - 0.02, z), Q0.setFromAxisAngle(UPV, this.R() * 6.28), P1.set(s, s * 1.15, s));
      this.place(G, j, M0, [0.62, 0.6, 0.58], s);
      this.enlist(G, j);
      this.bouge(G, j);
      G.dirty = true;
    }
    this.feu?.(x, P.V[v + 5] + 0.1, z, r * 0.5, 0.5);
  }
  /** fait avancer chutes, projections et incendies */
  animate(dt) {
    const L = this.anims;
    let n = 0;
    for (const a of L) {
      const { P, i } = a,
        o = i * 16;
      let end = false;
      if (a.type === 'burn') {
        a.t += dt;
        const f = Math.min(1, a.t / a.dur),
          s = Math.floor(f * 14);
        if (s !== a.step) {
          a.step = s;
          const g = (a.c[0] + a.c[1] + a.c[2]) / 3;
          for (let j = 0; j < 3; j++) P.C[i * 3 + j] = a.c[j] + (g * 0.11 * (1.25 - j * 0.1) - a.c[j]) * Math.min(1, f * 1.5);
          if (f > 0.62 && P.G.char) this.char(P, i);
          P.dirty = true;
        }
        end = f >= 1;
      } else if (a.type === 'fall') {
        a.w += Math.sin(Math.min(a.a, 1.5) + 0.06) * a.g * dt;
        a.a += a.w * dt;
        if (a.a >= a.end) {
          a.a = a.end;
          if (a.n-- > 0 && a.w > 0.5) a.w *= -0.22;
          else end = true;
        }
        this.bouge(P, i);
        M0.fromArray(a.M);
        P0.setFromMatrixPosition(M0);
        M1.makeRotationAxis(AX.set(a.ax, 0, a.az), a.a);
        M0.setPosition(0, 0, 0)
          .premultiply(M1)
          .setPosition(P0.x, P0.y - 0.03 * Math.min(1, a.a), P0.z)
          .toArray(P.M, o);
        P.dirty = true;
      } else if (a.type === 'fly') {
        a.vy -= 7.5 * dt;
        a.x += a.vx * dt;
        a.y += a.vy * dt;
        a.z += a.vz * dt;
        a.a += a.w * dt;
        const g = this.h(a.M[12] + a.x, a.M[14] + a.z) - this.h(a.M[12], a.M[14]);
        if (a.y <= g && a.vy < 0) {
          a.y = g;
          a.vy *= -0.3;
          a.vx *= 0.45;
          a.vz *= 0.45;
          a.w *= 0.4;
          if (a.n-- <= 0 || a.vy < 0.25) end = true;
        }
        M0.fromArray(a.M);
        P0.setFromMatrixPosition(M0);
        M1.makeRotationAxis(AX.set(a.ax, a.ay, a.az).normalize(), a.a);
        // au repos : couché sur le flanc, un peu enfoncé
        M0.setPosition(0, 0, 0)
          .premultiply(M1)
          .setPosition(P0.x + a.x, P0.y + a.y + 0.06 * Math.abs(Math.sin(a.a)), P0.z + a.z)
          .toArray(P.M, o);
        P.V[i * 6] = P0.x + a.x;
        P.V[i * 6 + 2] = P0.z + a.z;
        if (end) this.onTile(P, i, P0.x + a.x, P0.z + a.z);
        this.bouge(P, i);
        P.dirty = true;
      } else if (a.type === 'crush') {
        a.t += dt;
        const f = Math.min(1, a.t / 1.3),
          e = f * f;
        M0.fromArray(a.M);
        P0.setFromMatrixPosition(M0);
        M1.makeRotationFromQuaternion(Q1.setFromAxisAngle(AX.set(a.rx, 0, a.rz).normalize(), 0.16 * e));
        M0.setPosition(0, 0, 0)
          .premultiply(M1)
          .premultiply(PM.makeScale(1 + 0.05 * e, 1 - 0.78 * e, 1 + 0.05 * e))
          .setPosition(P0.x, P0.y, P0.z)
          .toArray(P.M, o);
        P.V[i * 6 + 4] = P.h0 * P.S[i] * (1 - 0.78 * e);
        P.dirty = true;
        this.bouge(P, i);
        end = f >= 1;
      }
      if (!end) L[n++] = a;
    }
    L.length = n;
  }
  /** passe une place en carcasse calcinée */
  char(P, i) {
    (P.burnt ||= new Uint8Array(P.max))[i] = 1;
  }
  dispose() {
    this.dead = true;
    before.delete(this.hook);
    this.meshes.forEach(m => m.dispose());
    for (const o of this.porteurs.children) {
      o.material.dispose();
      if (!o.isInstancedMesh) continue;
      // sommets et index appartiennent au modèle, qui sert encore : seul l'assemblage est rendu
      o.geometry.attributes = {};
      o.geometry.index = null;
      o.geometry.dispose();
      o.dispose();
    }
    this.porteurs.clear();
    this.group.clear();
    this.meshes = [];
    this.packs = [];
    this.anims = [];
    this.lists.clear();
    this.tiles.clear();
    this.high.clear();
    this.grid.clear();
    this.busy.clear();
  }
}
/** le point est-il dans une tranchée ? */
function inTrench(L, x, z) {
  for (const t of L || [])
    for (let i = 1; i < t.pts.length; i++) {
      const [ax, az] = t.pts[i - 1],
        bx = t.pts[i][0] - ax,
        bz = t.pts[i][1] - az,
        k = Math.max(0, Math.min(1, ((x - ax) * bx + (z - az) * bz) / (bx * bx + bz * bz)));
      if (Math.hypot(x - ax - bx * k, z - az - bz * k) < 0.24) return true;
    }
  return false;
}
