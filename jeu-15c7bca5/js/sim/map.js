// Géométrie d'un niveau : chemins lissés, cases constructibles, eau, obstacles. Partagé par la simulation et le rendu.
import { GRID } from '../data/levels.js';
import { rng } from './rng.js';
export const ROAD = 0.6; // demi-largeur de la route (cases)
const STEP = 0.08;
const CAPOT = -0.85; // barge de débarquement : où finit le capot des moteurs, compté depuis son milieu

export class Path {
  /**
   * pts : points de passage ; curvy : route sinueuse (courbe lisse passant par tous les points) au lieu de segments à coins arrondis
   * radius : rayon des coins ; inner : la route naît sur la carte (plage, bouche de tunnel), rien ne la prolonge en arrière
   */
  constructor(pts, curvy = false, radius = 0.85, inner = false) {
    this.back = inner ? 0 : 16;
    // coins arrondis en arcs de Bézier quadratiques, puis ré-échantillonnage régulier
    const raw = curvy ? sinuous(pts).slice(0, -1) : [[pts[0][0], pts[0][1]]];
    for (let i = 1; !curvy && i < pts.length - 1; i++) {
      const [ax, az] = pts[i - 1],
        [bx, bz] = pts[i],
        [cx, cz] = pts[i + 1];
      const l1 = Math.hypot(bx - ax, bz - az),
        l2 = Math.hypot(cx - bx, cz - bz),
        r = Math.min(radius, l1 / 2, l2 / 2);
      const p = [bx - ((bx - ax) / l1) * r, bz - ((bz - az) / l1) * r],
        q = [bx + ((cx - bx) / l2) * r, bz + ((cz - bz) / l2) * r];
      for (let k = 0; k <= 10; k++) {
        const t = k / 10,
          u = 1 - t;
        raw.push([u * u * p[0] + 2 * u * t * bx + t * t * q[0], u * u * p[1] + 2 * u * t * bz + t * t * q[1]]);
      }
    }
    raw.push([...pts[pts.length - 1]]);
    this.trace(raw);
  }
  /** relève une ligne brisée à pas régulier : points, sens de marche, longueur, entrée sur la carte */
  trace(raw) {
    let L = 0;
    const cum = [0];
    for (let i = 1; i < raw.length; i++) {
      L += Math.hypot(raw[i][0] - raw[i - 1][0], raw[i][1] - raw[i - 1][1]);
      cum.push(L);
    }
    this.length = L;
    /** abscisse où la route entre sur la carte (0 pour une route née dessus) : avant, l'ennemi est hors du cadre */
    this.seen = 0;
    const n = Math.ceil(L / STEP) + 1;
    this.n = n;
    this.step = L / (n - 1);
    this.x = new Float32Array(n);
    this.z = new Float32Array(n);
    this.dx = new Float32Array(n);
    this.dz = new Float32Array(n);
    for (let i = 0, j = 0; i < n; i++) {
      const s = Math.min(L, i * this.step);
      while (j < raw.length - 2 && cum[j + 1] < s) j++;
      const f = (s - cum[j]) / Math.max(1e-6, cum[j + 1] - cum[j]);
      this.x[i] = raw[j][0] + (raw[j + 1][0] - raw[j][0]) * f;
      this.z[i] = raw[j][1] + (raw[j + 1][1] - raw[j][1]) * f;
    }
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - 3),
        b = Math.min(n - 1, i + 3),
        l = Math.hypot(this.x[b] - this.x[a], this.z[b] - this.z[a]) || 1;
      this.dx[i] = (this.x[b] - this.x[a]) / l;
      this.dz[i] = (this.z[b] - this.z[a]) / l;
    }
    for (let i = 0; i < n; i++)
      if (this.x[i] > -0.5 && this.x[i] < 10.5 && this.z[i] > -0.5 && this.z[i] < 18.5) {
        this.seen = i * this.step;
        break;
      }
  }
  /** position à l'abscisse s, décalée latéralement de lat (à droite du sens de marche) ; out = {x,z,dx,dz} */
  at(s, lat, out) {
    const f = Math.max(0, Math.min(this.length, s)) / this.step,
      i = Math.min(this.n - 2, f | 0),
      k = f - i;
    const dx = this.dx[i] + (this.dx[i + 1] - this.dx[i]) * k,
      dz = this.dz[i] + (this.dz[i + 1] - this.dz[i]) * k;
    out.x = this.x[i] + (this.x[i + 1] - this.x[i]) * k - dz * lat;
    out.z = this.z[i] + (this.z[i + 1] - this.z[i]) * k + dx * lat;
    if (s < 0) {
      out.x += dx * s;
      out.z += dz * s;
    }
    out.dx = dx;
    out.dz = dz;
    return out;
  }
  /** ligne de vol : hauteur du sol à l'abscisse s */
  sol(s) {
    if (!this.y) return 0;
    const f = Math.max(0, Math.min(this.length, s)) / this.step,
      i = Math.min(this.n - 2, f | 0);
    return this.y[i] + (this.y[i + 1] - this.y[i]) * (f - i);
  }
  /** distance à la route, prolongée en arrière du point d'arrivée des ennemis (rendu) */
  dist(x, z) {
    const vx = -this.dx[0],
      vz = -this.dz[0],
      t = Math.max(0, Math.min(this.back, (x - this.x[0]) * vx + (z - this.z[0]) * vz));
    return Math.min(this.nearest(x, z).d, Math.hypot(x - this.x[0] - vx * t, z - this.z[0] - vz * t));
  }
  nearest(x, z) {
    let b = 1e9,
      bi = 0;
    for (let i = 0; i < this.n; i += 2) {
      const d = (this.x[i] - x) ** 2 + (this.z[i] - z) ** 2;
      if (d < b) {
        b = d;
        bi = i;
      }
    }
    return { d: Math.sqrt(b), s: bi * this.step };
  }
}

/** écart permis entre la ligne de vol et l'axe de la route (cases) : de quoi élargir les virages en restant au-dessus de la chaussée */
const CORDE = 0.45;
/** elle se calcule comme une baguette souple, tenue dans ce couloir : longueur des maillons (cases), nombre de passes */
const MAILLE = 0.4,
  PASSES = 400;
/** ce qui enjambe la route : de combien monter pour que même un drone, le plus bas de tous, passe par-dessus */
const PORTES = { torii1: 0.95, arch1: 1.45 };
/** là où deux lignes de vol se croisent, de combien l'une passe au-dessus de l'autre : l'épaisseur d'un hélicoptère, son rotor compris */
const SAUT = 1.2;
/** un aéronef vient toujours de l'extérieur : sa ligne commence à cette distance de la carte, comme les routes qui en viennent */
const DEHORS = 6.5;

/**
 * Un aéronef qui suit la route reste plus longtemps sous le feu que s'il allait droit au QG. DETOUR : l'allongement que sa vitesse de croisière compense ;
 * sur une route plus directe il vole d'autant moins vite, sur une plus longue il résiste mieux. Réglé au joueur automatique : la menace reste la même.
 */
const DETOUR = 1.7;

/**
 * Ligne de vol au-dessus d'une route : son axe, prolongé hors de la carte quand elle naît dessus (barge), virages aussi larges que CORDE le permet.
 * C'est une route comme une autre (at, length, seen), sans tunnel, avec en plus sol(s), ce qu'elle survole (voir hauteurs), puis allure et tient, ce qui
 * multiplie la vitesse et la résistance de ceux qui la suivent.
 */
function survol(map, p) {
  const A = [],
    k = Math.round(MAILLE / p.step),
    h = p.step * k;
  if (!p.back)
    for (let i = 1, x, z; i < 99; i++) {
      x = p.x[0] - p.dx[0] * h * i;
      z = p.z[0] - p.dz[0] * h * i;
      A.unshift([x, z]);
      if (x < -DEHORS || x > map.W - 1 + DEHORS || z < -DEHORS || z > map.H - 1 + DEHORS) break;
    }
  for (let i = 0; i < p.n - 1 - k / 2; i += k) A.push([p.x[i], p.z[i]]);
  A.push([p.x[p.n - 1], p.z[p.n - 1]]);
  // tableaux plats : ce calcul pèse le plus lourd de l'ouverture d'une carte (400 passes par route)
  const n = A.length,
    ax = Float64Array.from(A, a => a[0]),
    az = Float64Array.from(A, a => a[1]),
    lx = Float64Array.from({ length: n - 1 }, (_, i) => ax[i + 1] - ax[i]), // maillons de l'axe : vecteur, carré de la longueur
    lz = Float64Array.from({ length: n - 1 }, (_, i) => az[i + 1] - az[i]),
    ll = Float64Array.from(lx, (x, i) => x * x + lz[i] * lz[i]),
    qx = ax.slice(),
    qz = az.slice(),
    D = [new Float64Array(n), new Float64Array(n)];
  for (let t = 0; t < PASSES; t++) {
    // elle se redresse partout un peu...
    for (let c = 0; c < 2; c++) {
      const q = c ? qz : qx,
        d = D[c];
      for (let i = 2; i < n - 1; i++) {
        const r = q[i] - q[i - 1],
          v = q[i + 1] - q[i];
        d[i] = (i < n - 2 ? q[i + 2] - q[i + 1] - 2 * v + r : r - v) - (v - 2 * r + q[i - 1] - q[i - 2]);
      }
    }
    for (let i = 2; i < n - 1; i++) {
      const x = qx[i] - D[0][i] / 18,
        z = qz[i] - D[1][i] / 18;
      // ... puis revient dans le couloir : au plus près du point voisin de l'axe
      let b = 1e9,
        bx = 0,
        bz = 0;
      for (let j = Math.max(0, i - 4); j < Math.min(n - 1, i + 4); j++) {
        const f = Math.max(0, Math.min(1, ((x - ax[j]) * lx[j] + (z - az[j]) * lz[j]) / ll[j])),
          ex = x - ax[j] - lx[j] * f,
          ez = z - az[j] - lz[j] * f,
          d = ex * ex + ez * ez;
        if (d < b) {
          b = d;
          bx = ex;
          bz = ez;
        }
      }
      const g = Math.max(0, 1 - CORDE / Math.sqrt(b || 1e-9));
      qx[i] = x - bx * g;
      qz[i] = z - bz * g;
    }
  }
  const v = Object.create(Path.prototype);
  v.back = 16;
  v.hid = [];
  v.trace(smooth(A.map((_, i) => [qx[i], qz[i]])));
  const e = v.at(v.seen, 0, {}),
    long = (v.length - v.seen) / Math.max(10, Math.hypot(e.x - map.hq.x, e.z - map.hq.z)) / DETOUR;
  v.allure = Math.max(0.6, Math.min(1, long));
  v.tient = (map.level.a ?? 1) * Math.max(1, Math.min(3, long ** 0.8));
  return v;
}
/** où la ligne p en coupe une autre, q, ou se recoupe : [abscisse sur p, abscisse sur q] ; se rejoindre ou se séparer n'est pas se couper */
function coupe(p, q) {
  const O = [],
    pas = Math.round(2.5 / p.step), // en deçà, sur une même ligne, ce n'est que le virage
    loin = k => Math.hypot(p.at(k[0], 0, {}).x - q.at(k[1], 0, {}).x, p.at(k[0], 0, {}).z - q.at(k[1], 0, {}).z);
  for (let i = 0; i < p.n; i += 2)
    for (let j = p === q ? i + pas : 0; j < q.n; j += 2) {
      const s = [i * p.step, j * q.step];
      if ((p.x[i] - q.x[j]) ** 2 + (p.z[i] - q.z[j]) ** 2 > 0.02 || O.some(o => Math.abs(o[0] - s[0]) < 1)) continue;
      if (Math.abs(p.dx[i] * q.dx[j] + p.dz[i] * q.dz[j]) < 0.85 && [-1.5, 1.5].every(d => loin([s[0] + d, s[1] + d]) > 0.6)) O.push(s);
    }
  return O;
}
/**
 * Hauteur survolée le long de chaque ligne de vol, montée et descente en pente douce : au-dessus d'une butte ou d'une porte dès avant son pied (un tiers de
 * plus que la butte, dont le toit porte des tours) ; là où deux lignes se croisent, l'une passe au-dessus de l'autre : celle qui descend d'une butte, sinon
 * la plus loin du QG.
 */
function hauteurs(map) {
  const portes = map.sets.filter(q => PORTES[q.t]),
    air = map.air,
    filtre = (T, r, f) => T.map((_, i) => f(T.slice(Math.max(0, i - r), i + r + 1))),
    sol = air.map(v =>
      Array.from(v.x, (x, i) =>
        portes.reduce(
          (m, q) => (Math.hypot(q.x - x, q.z - v.z[i]) < 0.9 ? Math.max(m, PORTES[q.t]) : m),
          map.tunnels.length ? 1.33 * reliefAt(map, x, v.z[i]) : 0
        )
      )
    );
  air.forEach((p, a) =>
    air.forEach((q, b) => {
      if (b < a) return;
      for (const [s, t] of coupe(p, q)) {
        const autour = (k, s, d) => [Math.max(0, Math.round((s - d) / air[k].step)), Math.round((s + d) / air[k].step)],
          haut = (k, s) => Math.max(...sol[k].slice(...autour(k, s, 2.6))),
          A = haut(a, s),
          B = haut(b, t),
          dessus = A > B || (A === B && p.length - s > q.length - t),
          [k, u, y] = dessus ? [a, s, B + SAUT] : [b, t, A + SAUT],
          [i0, i1] = autour(k, u, 1.2);
        for (let i = i0; i < Math.min(sol[k].length, i1); i++) sol[k][i] = Math.max(sol[k][i], y);
      }
    })
  );
  air.forEach((v, k) => {
    if (!sol[k].some(h => h)) return;
    const haut = filtre(sol[k], Math.round(1 / v.step), L => Math.max(...L));
    v.y = Float32Array.from(filtre(haut, Math.round(1.6 / v.step), L => L.reduce((a, b) => a + b) / L.length));
  });
}

/** carré de la distance à un segment : la racine d'une rivière ne se prend qu'une fois (relu par chaque corps, à chaque image) */
const segCarre = (x, z, a, b) => {
  const vx = b[0] - a[0],
    vz = b[1] - a[1],
    t = Math.max(0, Math.min(1, ((x - a[0]) * vx + (z - a[1]) * vz) / (vx * vx + vz * vz || 1))),
    dx = x - a[0] - vx * t,
    dz = z - a[1] - vz * t;
  return dx * dx + dz * dz;
};
/** courbe lisse passant par les points (Catmull-Rom) */
export function smooth(pts, k = 8) {
  const o = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)],
      p1 = pts[i],
      p2 = pts[i + 1],
      p3 = pts[Math.min(pts.length - 1, i + 2)];
    for (let j = 0; j < k; j++) {
      const t = j / k,
        t2 = t * t,
        t3 = t2 * t;
      o.push(
        [0, 1].map(
          d =>
            0.5 * (2 * p1[d] + (p2[d] - p0[d]) * t + (2 * p0[d] - 5 * p1[d] + 4 * p2[d] - p3[d]) * t2 + (3 * p1[d] - p0[d] - 3 * p2[d] + p3[d]) * t3)
        )
      );
    }
  }
  o.push(pts[pts.length - 1]);
  return o;
}
/** route sinueuse : Catmull-Rom centripète, sans boucle parasite quand les points sont inégalement espacés */
export function sinuous(pts, k = 14) {
  const n = pts.length,
    P = [[2 * pts[0][0] - pts[1][0], 2 * pts[0][1] - pts[1][1]], ...pts, [2 * pts[n - 1][0] - pts[n - 2][0], 2 * pts[n - 1][1] - pts[n - 2][1]]],
    o = [],
    mix = (a, b, ta, tb, t) => [0, 1].map(d => (a[d] * (tb - t) + b[d] * (t - ta)) / (tb - ta));
  for (let i = 1; i < n; i++) {
    const q = P.slice(i - 1, i + 3),
      T = [0];
    for (let j = 1; j < 4; j++) T.push(T[j - 1] + Math.sqrt(Math.hypot(q[j][0] - q[j - 1][0], q[j][1] - q[j - 1][1])) + 1e-6);
    for (let j = 0; j < k; j++) {
      const t = T[1] + ((T[2] - T[1]) * j) / k,
        a = mix(q[0], q[1], T[0], T[1], t),
        b = mix(q[1], q[2], T[1], T[2], t),
        c = mix(q[2], q[3], T[2], T[3], t);
      o.push(mix(mix(a, b, T[0], T[2], t), mix(b, c, T[1], T[3], t), T[1], T[2], t));
    }
  }
  o.push(pts[n - 1]);
  return o;
}
/** contour fermé lisse passant par les points */
function closed(pts, k = 6) {
  const n = pts.length,
    q = smooth([pts[n - 1], ...pts, pts[0], pts[1]], k);
  return q.slice(k, k * (n + 1) + 1);
}
/** prépare une étendue d'eau ou une île : contours échantillonnés une fois pour toutes */
const shape = w => ({
  ...w,
  ...(w.pts ? { s: w.sharp ? [...w.pts, w.pts[0]] : closed(w.pts) } : null),
  ...(w.isles ? { isles: w.isles.map(shape) } : null)
});
/** distance signée à un contour fermé (négatif = dedans) */
function polyDist(x, z, s) {
  let d = 1e18,
    odd = false;
  for (let i = 0; i < s.length - 1; i++) {
    const a = s[i],
      b = s[i + 1];
    d = Math.min(d, segCarre(x, z, a, b));
    if (a[1] > z !== b[1] > z && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]) odd = !odd;
  }
  d = Math.sqrt(d);
  return odd ? -d : d;
}
/**
 * Distance signée à l'eau (négatif = dedans). Formes :
 * river {pts,w} ; lake {c,r} ; poly {pts} (mer, lagon, marais ; sharp:true = bords droits : bassin, quai) ;
 * sea {isles:[{c,r}|{pts}]} : de l'eau partout sauf les îles ; toute forme accepte isles (terre ferme au milieu)
 */
export function waterDist(map, x, z) {
  let d = 1e9;
  for (const w of map.water) d = Math.min(d, bodyDist(w, x, z));
  return d;
}
const ellDist = (x, z, c, r) => (Math.hypot((x - c[0]) / r[0], (z - c[1]) / r[1]) - 1) * Math.min(r[0], r[1]);
function bodyDist(w, x, z) {
  let d = -9;
  if (w.t === 'poly') d = polyDist(x, z, w.s);
  else if (w.t === 'river') {
    d = 1e18;
    for (let i = 0; i < w.s.length - 1; i++) d = Math.min(d, segCarre(x, z, w.s[i], w.s[i + 1]));
    d = Math.sqrt(d) - w.w / 2;
  } else if (w.t === 'lake') d = ellDist(x, z, w.c, w.r);
  if (w.isles) for (const i of w.isles) d = Math.max(d, -(i.s ? polyDist(x, z, i.s) : ellDist(x, z, i.c, i.r)));
  return d;
}
const sm = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
/**
 * Relief de jeu (hauteur en cases), hors ondulations décoratives.
 * level.relief : [{ c:[x,z], r:[rx,rz], h:0.5, rot:0, e:0.45, sq:2.6, hole:[rx,rz] }] plateaux à bords raides ; les routes y creusent des gorges.
 * sq : 2 = ellipse, 8 = rectangle ; hole : cuvette au centre (cratère, cirque).
 * top=true ajoute les buttes qui recouvrent les tunnels (les ennemis passent dessous).
 */
export function reliefAt(map, x, z, top = true) {
  let h = 0;
  for (const p of map.relief) {
    const dx = x - p.c[0],
      dz = z - p.c[1],
      u = Math.abs(dx * p.cs + dz * p.sn) / p.r[0],
      v = Math.abs(-dx * p.sn + dz * p.cs) / p.r[1],
      k = Math.pow(Math.pow(u, p.sq) + Math.pow(v, p.sq), 1 / p.sq);
    if (k > 3) continue;
    let g = p.h * (1 - sm(-p.e, 0, (k - 1) * Math.min(p.r[0], p.r[1])));
    if (p.hole) {
      const q = Math.hypot((dx * p.cs + dz * p.sn) / p.hole[0], (-dx * p.sn + dz * p.cs) / p.hole[1]);
      g *= sm(0, p.e, (q - 1) * Math.min(p.hole[0], p.hole[1]));
    }
    h = Math.max(h, g);
  }
  if (h > 0) {
    h *= sm(0.72, 1.18, map.roadDist(x, z));
    if (map.water.length) h *= sm(0.05, 0.6, waterDist(map, x, z));
    h *= sm(1.4, 2.1, Math.hypot(x - map.hq.x, z - map.hq.z));
  }
  if (top)
    for (const t of map.tunnels) {
      if (x < t.box[0] || x > t.box[1] || z < t.box[2] || z > t.box[3]) continue;
      let d = 1e9,
        q = 0;
      for (let i = 0; i < t.line.length; i++) {
        const e = Math.hypot(t.line[i][0] - x, t.line[i][1] - z);
        if (e < d) {
          d = e;
          q = i;
        }
      }
      // au-delà d'une bouche, plus de butte : la façade du tunnel (modèle) ferme la coupe
      const a = t.line[q],
        end = q === 0 ? -1 : q === t.line.length - 1 ? 1 : 0;
      if (end && ((x - a[0]) * a[2] + (z - a[1]) * a[3]) * end > 0.02) continue;
      h = Math.max(h, t.h * (1 - sm(0.95, 1.75, d)));
    }
  return h;
}
export const T_FREE = 0,
  T_ROAD = 1,
  T_OBST = 2,
  T_WATER = 3,
  T_HQ = 4,
  T_SET = 5;
/** encombrement (cases) du décor imposé par les cartes : les cases plus proches ne sont pas constructibles */
export const SETR = {
  house1: 1.15,
  barn1: 1.2,
  bunker_old: 1.05,
  adobe1: 0.95,
  adobe2: 0.95,
  watertower1: 0.6,
  pumpjack1: 0.95,
  oiltank1: 0.95,
  cabin1: 1.0,
  antenna1: 0.85,
  ruin1: 1.2,
  ruin2: 0.8,
  block1: 1.4,
  shop1: 1.05,
  hut1: 0.8,
  temple1: 1.05,
  hangar1: 1.3,
  tent1: 0.8,
  tank_wreck: 0.85,
  car_wreck: 0.55,
  pipes1: 0.9,
  container1: 0.75,
  log1: 0.6,
  rubble1: 0.7,
  pylon1: 0.3,
  streetlight: 0.15,
  // v2 (mesuré sur les modèles)
  tunnel1: 0,
  pagoda1: 1.1,
  torii1: 0.8, // enjambe la route
  minka1: 1.1,
  lantern1: 0.25,
  village1: 1.1,
  village2: 1.1,
  church1: 1.35,
  windmill1: 0.9,
  haybale1: 0.45,
  tractor1: 0.4,
  lighthouse1: 1,
  beachhut1: 0.75,
  boat1: 0.4,
  landing1: 0,
  hedgehog1: 0.4,
  pier1: 0.5,
  umbrella1: 0.35,
  gasstation1: 1.4,
  billboard1: 0.65,
  crane1: 0.95,
  bus_wreck: 0.95,
  container2: 0.8,
  fountain1: 0.85,
  watchtower1: 0.6,
  mesa1: 4,
  mesa2: 3.8,
  arch1: 0.7,
  rock_red1: 0.35,
  rock_red2: 0.4,
  rock_sea1: 0.5,
  joshua1: 0.3
};

export function buildMap(level) {
  const { W, H } = GRID,
    inner = level.inner || [],
    paths = level.paths.map((p, i) => new Path(p, level.curvy, level.radius, inner.includes(i)));
  const m = {
    W,
    H,
    level,
    paths,
    water: (level.water || []).map(w => (w.t === 'river' ? { ...w, s: smooth(w.pts) } : shape(w))),
    relief: (level.relief || []).map(p => {
      const a = ((p.rot || 0) * Math.PI) / 180;
      return { h: 0.5, e: 0.45, sq: 2.6, ...p, cs: Math.cos(a), sn: Math.sin(a) };
    }),
    tunnels: [],
    fields: level.fields || [],
    hi: new Uint8Array(W * H),
    tiles: new Uint8Array(W * H),
    obstacles: [],
    sets: [],
    bridges: []
  };
  const [hc, hr] = level.hq;
  m.hq = { x: hc, z: hr, rot: level.hqrot ?? 180 };
  // demandée à chaque pas des soldats (hauteur du sol sous eux) : sans liste
  const pathD = (x, z) => {
    let d = Infinity;
    for (const p of paths) d = Math.min(d, p.dist(x, z));
    return d;
  };
  m.pathDist = pathD;
  // tunnels : { from:[x,z], to:[x,z], h } ; tout chemin qui passe par les deux points est couvert entre eux
  for (const p of paths) p.hid = [];
  for (const t of level.tunnels || []) {
    let o = null;
    paths.forEach((p, i) => {
      const a = p.nearest(t.from[0], t.from[1]),
        b = p.nearest(t.to[0], t.to[1]);
      if (a.d > 0.6 || b.d > 0.6) return;
      const s0 = Math.min(a.s, b.s),
        s1 = Math.max(a.s, b.s);
      p.hid.push([s0 < 0.2 ? -9 : s0, s1]); // route qui naît dans le tunnel : cachée dès le départ
      if (o) return;
      o = { h: t.h || 0.95, path: i, s0, s1, line: [], ends: [] };
      const q = {};
      for (let s = s0; s <= s1 + 1e-6; s += Math.min(0.12, Math.max(0.02, s1 - s))) {
        p.at(s, 0, q);
        o.line.push([q.x, q.z, q.dx, q.dz]);
        if (s1 - s < 1e-6) break;
      }
      const X = o.line.map(l => l[0]),
        Z = o.line.map(l => l[1]);
      o.box = [Math.min(...X) - 1.8, Math.max(...X) + 1.8, Math.min(...Z) - 1.8, Math.max(...Z) + 1.8];
      // bouches : position et direction qui sort du tunnel
      const u = o.line[0],
        v = o.line[o.line.length - 1];
      o.ends = [
        { x: u[0], z: u[1], dx: -u[2], dz: -u[3] },
        { x: v[0], z: v[1], dx: v[2], dz: v[3] }
      ];
    });
    if (o) m.tunnels.push(o);
  }
  // façade de tunnel à chaque bouche visible, posée ici avec le reste du décor imposé (un rien devant la butte : au niveau de la route)
  for (const t of m.tunnels)
    for (const e of t.ends)
      if (e.x > -3 && e.x < W + 2 && e.z > -3.5 && e.z < H + 2)
        m.sets.push({ t: 'tunnel1', x: e.x + e.dx * 0.12, z: e.z + e.dz * 0.12, rot: (Math.atan2(e.dx, e.dz) * 180) / Math.PI, r: 0, wet: false });
  // distance à la route visible : les portions en tunnel ne comptent pas
  const open = []; // points visibles de toutes les routes, à plat pour aller vite
  if (paths.some(p => p.hid.length))
    for (const p of paths)
      for (let i = 0; i < p.n; i += 2) {
        const q = i * p.step;
        if (!p.hid.some(h => q > h[0] && q < h[1])) open.push(p.x[i], p.z[i]);
      }
  m.roadDist = !open.length
    ? pathD
    : (x, z) => {
        let b = 1e9;
        for (const p of paths) {
          if (!p.back || p.hid.some(h => h[0] < 0)) continue;
          const vx = -p.dx[0],
            vz = -p.dz[0],
            t = Math.max(0, Math.min(p.back, (x - p.x[0]) * vx + (z - p.z[0]) * vz));
          b = Math.min(b, (x - p.x[0] - vx * t) ** 2 + (z - p.z[0] - vz * t) ** 2);
        }
        for (let i = 0; i < open.length; i += 2) {
          const dx = open[i] - x,
            dz = open[i + 1] - z,
            d = dx * dx + dz * dz;
          if (d < b) b = d;
        }
        return Math.sqrt(b);
      };
  /** 1 si la case domine le terrain (portée accrue) */
  m.high = (c, r) => (c < 0 || r < 0 || c >= W || r >= H ? 0 : m.hi[r * W + c]);
  const R = rng(level.seed * 7919);
  // [modèle, x, z, angle, X, Z] : X, Z = place affichée quand elle diffère de l'emprise x, z, qui garde aux cases constructibles leur place d'origine
  for (const [t, fx, fz, rot, x = fx, z = fz] of level.set || [])
    m.sets.push({ t, x, z, rot, r: SETR[t] ?? 0.8, wet: waterDist(m, x, z) < 0, fx, fz });
  // emprises au sol ; une arche ne repose que sur ses deux pieds : la route peut passer dessous ; une barge est longue et étroite
  const foot = m.sets.flatMap(s => {
      const a = (s.rot * Math.PI) / 180;
      const { fx: x = s.x, fz: z = s.z, r } = s;
      if (s.t === 'landing1') return [-1.1, 0, 1.1].map(k => ({ x: x + k * Math.sin(a), z: z + k * Math.cos(a), r: 0.6 }));
      return s.t === 'arch1' ? [-1.8, 1.7].map(k => ({ x: x + k * Math.cos(a), z: z - k * Math.sin(a), r })) : [{ x, z, r, X: s.x, Z: s.z }];
    }),
    under = []; // cases fermées par un objet affiché un peu plus loin : rendues au joueur si plus rien ne les occupe
  for (let r = 0; r < H; r++)
    for (let c = 0; c < W; c++) {
      const i = r * W + c,
        d = m.roadDist(c, r);
      let v = T_FREE;
      if (d < 0.5) v = T_ROAD;
      else if (d < 0.92) v = T_SET; // trop près de la route pour une embase
      if (Math.hypot(c - hc, r - hr) < 1.45) v = v === T_ROAD ? T_ROAD : T_HQ;
      if (waterDist(m, c, r) < 0.42) v = v === T_ROAD ? T_ROAD : T_WATER;
      if (v === T_FREE && (m.relief.length || m.tunnels.length)) {
        // une embase demande un sol plat : en haut d'un plateau ou en bas, jamais dans la pente
        const h = [
            [0, 0],
            [0.36, 0.36],
            [-0.36, 0.36],
            [0.36, -0.36],
            [-0.36, -0.36]
          ].map(o => reliefAt(m, c + o[0], r + o[1])),
          a = Math.min(...h),
          b = Math.max(...h);
        if (b - a > 0.14) v = T_SET;
        else if (a > 0.22) m.hi[i] = 1;
      }
      if (v === T_FREE)
        for (const f of m.fields)
          if (f.solid) {
            const a = ((f.rot || 0) * Math.PI) / 180,
              dx = c - f.x,
              dz = r - f.z;
            if (Math.abs(dx * Math.cos(a) + dz * Math.sin(a)) < f.w / 2 + 0.3 && Math.abs(-dx * Math.sin(a) + dz * Math.cos(a)) < f.h / 2 + 0.3)
              v = T_SET;
          }
      if (v === T_FREE)
        for (const s of foot)
          if (Math.hypot(c - s.x, r - s.z) < s.r + 0.3) {
            v = T_SET;
            under.push([c, r]);
            break;
          }
      m.tiles[i] = v;
    }
  // obstacles naturels sur la grille : plutôt loin de la route
  for (let r = 0; r < H; r++)
    for (let c = 0; c < W; c++) {
      const i = r * W + c;
      if (m.tiles[i] !== T_FREE || m.hi[i]) continue;
      const d = pathD(c, r);
      const p = level.blk * (d > 2.4 ? 3.4 : d > 1.6 ? 1.3 : 0.35);
      if (R() < p) {
        m.tiles[i] = T_OBST;
        m.obstacles.push({ x: c + R.range(-0.18, 0.18), z: r + R.range(-0.18, 0.18), rot: R() * 360, k: R(), s: R.range(0.85, 1.15) });
      }
    }
  // après le tirage des obstacles, qui dépend du nombre de cases libres
  const freed = (c, r) =>
    foot.every(s => {
      const dx = Math.abs(c - (s.X ?? s.x)),
        dz = (s.Z ?? s.z) - r; // positif : l'objet est devant la case et peut la cacher
      return Math.hypot(dx, dz) >= s.r + 0.75 && !(dz > 0 && dx < s.r && dz < s.r + 1.4);
    });
  for (const [c, r] of under) if (freed(c, r)) m.tiles[r * W + c] = T_FREE;
  // ponts là où une route franchit l'eau : une travée tous les deux cases environ, pour suivre les courbes
  const span = (p, a, b) => {
    const L = b - a + 0.7,
      n = Math.max(1, Math.round(L / 2.1)),
      l = L / n;
    for (let k = 0; k < n; k++) {
      const u = p.at(a - 0.35 + k * l, 0, {}),
        v = p.at(a - 0.35 + (k + 1) * l, 0, {}),
        x = (u.x + v.x) / 2,
        z = (u.z + v.z) / 2;
      if (m.bridges.some(o => Math.hypot(o.x - x, o.z - z) < 0.8)) continue;
      m.bridges.push({ x, z, rot: (Math.atan2(v.x - u.x, v.z - u.z) * 180) / Math.PI, len: Math.hypot(v.x - u.x, v.z - u.z) + (n > 1 ? 0.1 : 0) });
    }
  };
  paths.forEach((p, i) => {
    let a = -1;
    for (let k = 0; k < p.n; k++) {
      const s = k * p.step,
        w = waterDist(m, p.x[k], p.z[k]) < 0.1 && !p.hid.some(h => s > h[0] && s < h[1]);
      if (w && a < 0) a = s;
      if (!w && a >= 0) {
        // une route qui débarque sort de l'eau par la plage, sans pont
        if (a > 0 || !inner.includes(i)) span(p, a, s);
        a = -1;
      }
    }
  });
  const crafts = m.sets
    .filter(s => s.t === 'landing1')
    .map(s => ({ x: s.x, z: s.z, c: Math.cos((s.rot * Math.PI) / 180), n: Math.sin((s.rot * Math.PI) / 180) }));
  // route née sur une barge : abscisse où l'on sort de la cale, sous le capot des moteurs ; avant, on n'est pas encore sur le pont
  for (const p of paths) {
    const b = p.back ? null : crafts.find(b => Math.hypot(b.x - p.x[0], b.z - p.z[0]) < 0.75);
    if (b) p.cale = CAPOT - (p.x[0] - b.x) * b.n - (p.z[0] - b.z) * b.c;
  }
  /** hauteur du tablier si le point est sur un pont ou sur une barge de débarquement et sa rampe, sinon null ; en poupe, le plancher plonge vers la cale */
  m.deck = (x, z) => {
    for (const b of crafts) {
      const dx = x - b.x,
        dz = z - b.z,
        l = dx * b.n + dz * b.c;
      if (l > -1.5 && l < 2 && Math.abs(dx * b.c - dz * b.n) < 0.75) return 0.005 - (l < CAPOT ? (CAPOT - l) * 0.65 : l < 1 ? 0 : (l - 1) * 0.11);
    }
    for (const b of m.bridges) {
      const a = (b.rot * Math.PI) / 180,
        dx = x - b.x,
        dz = z - b.z;
      if (Math.abs(dx * Math.sin(a) + dz * Math.cos(a)) < Math.max(2, b.len) / 2 && Math.abs(dx * Math.cos(a) - dz * Math.sin(a)) < 0.72) return 0.02;
    }
    return null;
  };
  m.air = paths.map(p => survol(m, p));
  hauteurs(m);
  m.tile = (c, r) => (c < 0 || r < 0 || c >= W || r >= H ? -1 : m.tiles[r * W + c]);
  return m;
}
