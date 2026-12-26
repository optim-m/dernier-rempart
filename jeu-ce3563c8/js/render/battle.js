// Champ de bataille : ce que la guerre a laissé avant le premier coup de feu (trous d'obus, tranchées, barbelés, arbres calcinés, poteaux
// abattus), placé une fois pour toutes par la graine du niveau. Rien de haut sur une case constructible : seulement des traces au sol
// et de petits objets bas, retirés quand une tour s'y pose.
import { rng } from '../sim/rng.js';
import { waterDist, reliefAt } from '../sim/map.js';

/** hauteur des décors (cases, à l'échelle 1) : sert à ne jamais cacher la route derrière un objet haut */
export const TALL = {
  oak1: 2.2,
  pine1: 2.4,
  pine2: 3,
  pine_snow: 2.6,
  birch1: 2.5,
  birch_gold: 2.6,
  palm1: 2.1,
  coco1: 2.4,
  jungle1: 2.9,
  dead1: 1.9,
  acacia1: 1.6,
  maple_red: 2.7,
  maple_gold: 2.7,
  cherry1: 1.75,
  cherry2: 1.9,
  bamboo1: 2,
  joshua1: 1.4,
  cactus1: 1.05,
  bush1: 0.42,
  bush_flower: 0.5,
  pampas1: 0.66,
  rock_big: 0.9,
  cliff1: 1.7,
  rock2: 0.66,
  rock_red2: 1.02,
  ice1: 0.62,
  lava_rock1: 0.52,
  pylon1: 2.1,
  streetlight: 1.85,
  lantern1: 0.75,
  fence1: 0.62,
  block1: 4.8,
  shop1: 1.1,
  village1: 2.3,
  village2: 1.95,
  ruin1: 2.45,
  ruin2: 1.1,
  mesa1: 4,
  mesa2: 5,
  pagoda1: 3.8,
  lighthouse1: 3.9,
  crane1: 3.45,
  church1: 4.1,
  windmill1: 3.2,
  watertower1: 2.3,
  watchtower1: 2.4,
  temple1: 1.9,
  minka1: 1.85,
  oiltank1: 1.4,
  hangar1: 1.65,
  barn1: 1.75,
  house1: 1.85,
  adobe1: 1.35,
  adobe2: 1.6,
  hut1: 1.55,
  cabin1: 1.6
};
/**
 * Hauteur maximale d'un objet posé en (x, z) pour que la route reste visible derrière lui,
 * en portrait (la caméra regarde du bas de la carte) comme en paysage (elle regarde depuis les x positifs).
 * r : demi-largeur ; off : épaisseur de l'objet du côté de la route (un bâtiment cache plus qu'un arbre pointu).
 */
export function maxTop(map, x, z, r = 0.3, off = 0) {
  let m = 9;
  const hq = map.hq;
  if (map.roadDist(x, z) > 4.1 + r + off && Math.hypot(x - hq.x, z - hq.z) > 4.4 + r + off) return m;
  for (let t = 0.2; t < 3.4 + off; t += 0.25)
    for (const u of [-r, 0, r]) {
      const e = Math.max(0, t - off);
      if (e / 0.79 + 0.12 < m) {
        const a = x + u,
          b = z - t;
        if (map.roadDist(a, b) < 0.6 || Math.hypot(a - hq.x, b - hq.z) < 0.8) m = e / 0.79 + 0.12;
      }
      if (e / 0.97 + 0.12 < m && map.roadDist(x - t, z + u) < 0.6) m = e / 0.97 + 0.12;
    }
  return m;
}

/** pente du relief de jeu autour d'un point (les traces de guerre veulent un sol plat) */
const flat = (map, x, z, r) => {
  if (!map.relief.length && !map.tunnels.length) return true;
  const h = reliefAt(map, x, z);
  for (let i = 0; i < 8; i++) if (Math.abs(reliefAt(map, x + r * Math.cos(i * 0.785), z + r * Math.sin(i * 0.785)) - h) > 0.05) return false;
  return true;
};

/**
 * plan : { put(t, x, z, rot, s, o), clear(x, z, r), occ, crop(x, z, m) }
 * Renvoie { craters, tracks, soot, trenches } pour le sol, et pose les objets.
 */
export function planWar(map, T, seed, P, density = 1) {
  const W = { craters: [], tracks: [], soot: [], trenches: [] },
    C = T.war;
  if (!C) return W;
  const R = rng(seed * 57 + 13),
    lv = map.level,
    rank = lv.id ? (lv.id - 1) % 5 : 2,
    k = (C.k ?? 1) * (lv.tuto ? 0.45 : 0.72 + 0.12 * rank),
    q = {},
    wd = (x, z) => (map.water.length ? waterDist(map, x, z) : 9),
    hq = (x, z) => Math.hypot(x - map.hq.x, z - map.hq.z),
    free = (x, z) => map.tile(Math.round(x), Math.round(z)) === 0,
    ok = (x, z, r) => wd(x, z) > r + 0.12 && hq(x, z) > 1.5 + r && !P.crop(x, z, r) && flat(map, x, z, r + 0.15);
  /** point au hasard près d'une route, à la distance latérale lat */
  const beside = lat => {
    const p = R.pick(map.paths);
    p.at(R.range(Math.min(0.5, p.length), p.length - 1.4), lat, q);
    return [q.x, q.z, q.dx, q.dz];
  };

  // --- tranchées en ligne brisée, à portée de grenade de la route
  const lines = Math.round((C.trench || 0) * k + R.range(-0.3, 0.3));
  for (let n = 0, tries = 0; n < lines && tries < 90; tries++) {
    const p = R.pick(map.paths),
      sd = R() < 0.5 ? -1 : 1,
      lat = sd * R.range(1.25, 2.1),
      L = R.range(2.2, 4),
      s0 = R.range(0.6, Math.max(0.7, p.length - L - 2)),
      pts = [];
    let good = true;
    for (let s = 0, i = 0; s <= L && good; s += 0.55, i++) {
      p.at(s0 + s, lat + (i % 2 ? 0.17 : -0.17), q);
      if (q.x < -0.9 || q.x > 10.9 || q.z < -0.9 || q.z > 18.4) good = false;
      if (map.roadDist(q.x, q.z) < 0.98 || !ok(q.x, q.z, 0.3) || !P.clear(q.x, q.z, 0.26)) good = false;
      pts.push([q.x, q.z]);
    }
    // angles vifs mais pas de repli : la route tourne trop court du mauvais côté
    for (let i = 1; i < pts.length && good; i++) if (Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]) < 0.36) good = false;
    if (!good || pts.length < 4) continue;
    n++;
    W.trenches.push({ pts, side: sd });
    for (const [x, z] of pts) P.occ.push([x, z, 0.2]);
    // sacs de sable au parapet, barbelés devant, caisses à l'abri
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, az] = pts[i],
        [bx, bz] = pts[i + 1],
        l = Math.hypot(bx - ax, bz - az),
        nx = -((bz - az) / l) * sd,
        nz = ((bx - ax) / l) * sd,
        rot = (Math.atan2(nx, nz) * 180) / Math.PI,
        mx = (ax + bx) / 2,
        mz = (az + bz) / 2;
      // un muret par pan, adossé au parapet du côté de l'ennemi, jamais plus long que le pan ; pas dans un angle rentrant, il barrerait le pan voisin
      const wall = R() < 0.62,
        open = [-0.3, 0, 0.3].every(k =>
          pts.every((p, j) => {
            if (j === i || j === pts.length - 1) return true;
            const [ux, uz] = p,
              [vx, vz] = pts[j + 1],
              x = mx - nx * 0.29 + ((bx - ax) / l) * k,
              z = mz - nz * 0.29 + ((bz - az) / l) * k,
              t = Math.max(0, Math.min(1, ((x - ux) * (vx - ux) + (z - uz) * (vz - uz)) / ((vx - ux) ** 2 + (vz - uz) ** 2)));
            return Math.hypot(x - ux - t * (vx - ux), z - uz - t * (vz - uz)) > 0.17;
          })
        );
      if (wall && open)
        P.put('sandbags1', mx - nx * 0.29, mz - nz * 0.29, rot + 180 + R.range(-3, 3), Math.min(R.range(0.68, 0.8), l / 0.68), {
          low: 1,
          war: 1,
          y: 0.03
        });
      if (i % 2 === 0 && R() < 0.75) {
        const x = mx - nx * 0.52,
          z = mz - nz * 0.52;
        if (map.roadDist(x, z) > 0.74 && wd(x, z) > 0.15) P.put('wire1', x, z, rot + R.range(-9, 9), R.range(0.8, 0.95), { low: 1, war: 1 });
      }
    }
    const e = pts[pts.length - 1];
    if (R() < 0.6 && P.clear(e[0], e[1], 0)) P.put('crates1', e[0], e[1], R() * 360, 0.5, { low: 1, war: 1 });
  }

  // --- trous d'obus : par salves, plus serrés autour de la route
  const N = Math.round((C.craters ?? 14) * k * (0.6 + 0.4 * density)),
    hole = (x, z, r, old) => {
      if (!ok(x, z, r) || !P.clear(x, z, r * 0.5)) return false;
      if (W.craters.some(c => Math.hypot(c.x - x, c.z - z) < (c.r + r) * 1.05)) return false;
      W.craters.push({ x, z, r, old, pond: r > 0.3 && old > 0.35 && R() < (C.wet || 0) });
      return true;
    };
  for (let i = 0, t = 0; i < N && t < N * 12; t++) {
    const [x, z] = beside((R() < 0.5 ? -1 : 1) * R.range(0.95, 2.9)),
      r = 0.2 + 0.42 * R() ** 1.7;
    if (map.roadDist(x, z) < 0.62 + r * 0.8) continue;
    if (!hole(x, z, r, R.range(0.25, 1))) continue;
    i++;
    if (R() < 0.45) hole(x + R.range(-1, 1), z + R.range(-1, 1), r * R.range(0.4, 0.8), R.range(0.3, 0.9)) && i++;
  }
  // nids-de-poule et petits impacts sur la chaussée elle-même
  for (let i = 0, t = 0; i < Math.round((C.holes ?? 9) * k) && t < 80; t++) {
    const [x, z] = beside(R.range(-0.46, 0.46));
    if (wd(x, z) < 0.4 || hq(x, z) < 1.6 || !flat(map, x, z, 0.3)) continue;
    W.craters.push({ x, z, r: R.range(0.07, 0.17), old: R.range(0.55, 1), pond: R() < (C.wet || 0) * 0.8 });
    i++;
  }
  // --- chars passés à travers champs
  for (let n = 0, t = 0; n < Math.round((C.tracks ?? 3) * k) && t < 40; t++) {
    const [x, z, dx, dz] = beside(0),
      sd = R() < 0.5 ? -1 : 1,
      pts = [];
    let a = Math.atan2(dz, dx) + sd * 0.25,
      px = x,
      pz = z,
      v = sd * R.range(0.02, 0.075);
    for (let i = 0; i < 26; i++) {
      pts.push([px, pz]);
      px += Math.cos(a) * 0.32;
      pz += Math.sin(a) * 0.32;
      a += v;
      if (i % 6 === 5) v = R.range(-0.07, 0.07);
      if (!ok(px, pz, 0.35) || !P.clear(px, pz, 0.2)) break;
    }
    if (pts.length < 10) continue;
    W.tracks.push(pts);
    n++;
  }

  // --- objets, seulement hors des cases constructibles (bande au bord de la route, cases déjà prises, abords de la grille)
  const SPAN = { sandbags1: 0.42, wire1: 0.52 }, // demi-longueur : un muret ou un rouleau ne traverse pas une tranchée
    spot = (r, lat, f) => {
      for (let t = 0; t < 26; t++) {
        const [x, z, dx, dz] = beside((R() < 0.5 ? -1 : 1) * R.range(...lat));
        if (x < -1.6 || x > 11.6 || z < -1.4 || z > 19) continue;
        if (free(x, z) || map.tile(Math.round(x), Math.round(z)) === 1 || map.roadDist(x, z) < 0.66 + r * 0.55) continue;
        if (!ok(x, z, r * 0.6) || !P.clear(x, z, r)) continue;
        return f(x, z, (Math.atan2(dx, dz) * 180) / Math.PI);
      }
    };
  for (const [t, n, r, lat, s = [0.92, 1.05]] of C.props || [])
    for (let i = Math.round(n * k * (0.7 + 0.3 * density) + R.range(-0.4, 0.4)); i > 0; i--)
      spot(Math.max(r, SPAN[t] || 0), lat, (x, z, a) => {
        const h = TALL[t] || 0.3,
          top = maxTop(map, x, z, 0.12),
          sc = Math.min(R.range(...s), top / h, t === 'sandbags1' ? 1.1 : 9);
        if (sc < s[0] * 0.55) return;
        const along = /sandbags|wire|hesco|barrier|fence|wall/.test(t);
        P.put(t, x, z, along ? a + 90 + R.range(-14, 14) : R() * 360, sc, { war: 1 });
        if (/snag|wreck/.test(t)) W.soot.push({ x, z, r: 0.45, a: 0.55 });
      });
  // autour des gros trous récents : souches et troncs calcinés, hors des cases libres
  for (const c of W.craters) {
    if (c.r < 0.3 || c.old > 0.75 || !C.snag) continue;
    const a = R() * 6.28,
      x = c.x + Math.cos(a) * (c.r + 0.35),
      z = c.z + Math.sin(a) * (c.r + 0.35);
    if (R() < C.snag && !free(x, z) && map.roadDist(x, z) > 0.8 && ok(x, z, 0.15) && P.clear(x, z, 0.15) && maxTop(map, x, z, 0.1) > 0.5)
      P.put(R() < 0.6 ? 'snag1' : 'snag2', x, z, R() * 360, Math.min(R.range(0.7, 1), maxTop(map, x, z, 0.1) / 1.1), { war: 1 });
  }
  return W;
}
