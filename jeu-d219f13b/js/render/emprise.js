// Emprise des tours : place exacte dans la case, cap des véhicules, garniture à cacher et bords du sol, d'après les voisines, la route et le relief.
// Affichage seul : la partie ne connaît que la case. Aucun objet three.js ici, pour pouvoir l'essayer sans navigateur.
import { TOWER } from '../data/scale.js';

const K = 0.25 * TOWER, // un mètre du modèle, en cases
  /** demi-largeur gardée libre autour de l'axe d'une route : les engins y passent */
  ROAD = 0.6,
  /** décalage le plus grand du modèle dans sa case */
  SHIFT = 0.2,
  clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

/**
 * Coque d'un modèle, en mètres : ce qui ne se cache jamais (véhicule, pièce, abri).
 * a : cap du véhicule dans le modèle ; w : demi-largeur ; b, f : arrière et avant ; t : débord toléré des petites pièces (rétroviseurs, béquilles)
 * g : garde en plus tout autour (tourelle qui déborde en tournant)
 * turn : l'engin se gare dans le sens qui convient ; road : de préférence le long de la route ; h : hauteur qu'un tube voisin doit franchir
 */
export const HULL = {
  mg: { w: 1.5, b: -1.5, f: 1.5, t: 0, h: 1.3 },
  minigun: { a: Math.PI / 4, w: 1.15, b: -2.35, f: 2.75, t: 0.25, h: 2.3, turn: 1, road: 1 },
  cannon: { w: 1.5, b: -1.98, f: 1.98, t: 0, h: 2.15, g: 0.18 },
  sniper: { w: 1.95, b: -1.95, f: 1.95, t: 0.6, h: 3.4 },
  flame: { a: Math.PI / 4, w: 1.35, b: -2.66, f: 2.5, t: 0.2, h: 2.1, turn: 1, road: 1 },
  gatling: { a: Math.PI / 4, w: 1.25, b: -2.6, f: 2.7, t: 0.35, h: 2.6, turn: 1, road: 1 },
  javelin: { w: 1.3, b: -1.5, f: 1.3, t: 0, h: 1.2 },
  mortar: { w: 1.35, b: -1.7, f: 1.5, t: 0, h: 1.5 },
  missile: { w: 1.1, b: -2.7, f: 2.9, t: 0.6, h: 2.6, turn: 1, road: 1 },
  mlrs: { w: 1.3, b: -3.16, f: 3.19, t: 0.22, h: 2.8, turn: 1, road: 1 },
  emp: { w: 1.15, b: -2.8, f: 2.95, t: 0.25, h: 2.9, turn: 1, road: 1 },
  switchblade: { w: 1.1, b: -1.4, f: 1.2, t: 0, h: 1.2 },
  laser: { w: 1.5, b: -1.55, f: 1.7, t: 0, h: 3 },
  radar: { w: 1.4, b: -2.25, f: 1.1, t: 0, h: 3 },
  rail: { w: 1.6, b: -2.2, f: 2.2, t: 0.15, h: 2, turn: 1 },
  // paliers dont le socle change : la pièce passe sur un camion, le poste sur un véhicule léger
  mortarA: { a: Math.PI / 4, w: 1.2, b: -2.65, f: 3, t: 0.2, h: 2.3, turn: 1, road: 1 },
  javelinA: { w: 1, b: -1.85, f: 2.35, t: 0.1, h: 1.9, turn: 1, road: 1 }
};
HULL.drone = HULL.switchblade;
const ANY = { w: 1.5, b: -1.5, f: 1.5, t: 0, h: 2 };
export const hullOf = (n, tier = '') => HULL[n + tier] || HULL[n] || ANY;
/** le point (x,z) du modèle est-il dans la coque ? m : marge (m) */
export function inHull(H, x, z, m = H.t) {
  const a = H.a || 0,
    c = Math.cos(a),
    s = Math.sin(a),
    u = x * c - z * s,
    v = x * s + z * c;
  return Math.abs(u) < H.w + m && v > H.b - m && v < H.f + m;
}

/** rectangle au sol d'une coque : centre, axe, demi-longueur, demi-largeur (cases) */
function rect(o, by = o.by, q = {}) {
  const H = o.H,
    a = by + (H.a || 0),
    m = ((H.b + H.f) / 2) * K;
  q.ax = Math.sin(a);
  q.az = Math.cos(a);
  q.x = o.x + o.ox + q.ax * m;
  q.z = o.z + o.oz + q.az * m;
  q.l = ((H.f - H.b) / 2 + (H.g || 0)) * K;
  q.w = (H.w + (H.g || 0)) * K;
  return q;
}
const hit = { d: 0, x: 0, z: 0 };
/** recouvrement de deux rectangles : profondeur (0 : séparés) et direction qui écarte A de B, dans `hit` */
function overlap(A, B) {
  const dx = A.x - B.x,
    dz = A.z - B.z;
  let d = 1e9;
  for (let i = 0; i < 4; i++) {
    const R = i < 2 ? A : B,
      ux = i & 1 ? -R.az : R.ax,
      uz = i & 1 ? R.ax : R.az,
      e =
        A.l * Math.abs(A.ax * ux + A.az * uz) +
        A.w * Math.abs(-A.az * ux + A.ax * uz) +
        B.l * Math.abs(B.ax * ux + B.az * uz) +
        B.w * Math.abs(-B.az * ux + B.ax * uz),
      p = dx * ux + dz * uz,
      q = e - Math.abs(p);
    if (q <= 0) return (hit.d = 0);
    if (q < d) {
      d = q;
      hit.x = p < 0 ? -ux : ux;
      hit.z = p < 0 ? -uz : uz;
    }
  }
  return (hit.d = d);
}

/** distance à la route la plus proche, relevée une fois par carte tous les huitièmes de case */
export class RoadMap {
  constructor(map) {
    const n = 8,
      W = (this.W = 13 * n + 1),
      H = (this.H = 21 * n + 1),
      A = (this.a = new Float32Array(W * H).fill(9));
    this.n = n;
    for (const p of (map && map.paths) || [])
      if (p.x)
        for (let i = 0; i < p.n; i += 3) {
          const cx = Math.round((p.x[i] + 1) * n),
            cz = Math.round((p.z[i] + 1) * n),
            r = 14; // au-delà de 1,75 case, la distance ne sert plus
          for (let z = Math.max(0, cz - r); z <= Math.min(H - 1, cz + r); z++)
            for (let x = Math.max(0, cx - r); x <= Math.min(W - 1, cx + r); x++) {
              const d = Math.hypot(x / n - 1 - p.x[i], z / n - 1 - p.z[i]);
              if (d < A[z * W + x]) A[z * W + x] = d;
            }
        }
  }
  at(x, z) {
    const n = this.n,
      i = Math.round((x + 1) * n),
      j = Math.round((z + 1) * n);
    return i < 0 || j < 0 || i >= this.W || j >= this.H ? 9 : this.a[j * this.W + i];
  }
}

const A = {},
  B = {};
/**
 * Range toutes les tours. L : [{ x, z, H, by, set, face }] (case, coque, cap du socle, déjà rangée, cap vers la route) ; complète chacune de ox, oz (décalage), by (cap
 * du socle) et near (voisines à moins de 2,4 cases). road : RoadMap ; low(x, z, y) : vrai si le sol s'y dérobe ou si un obstacle occupe la place.
 */
export function arrange(L, road, low = () => false) {
  for (const o of L) {
    o.near = L.filter(q => q !== o && Math.abs(q.x - o.x) < 2.4 && Math.abs(q.z - o.z) < 2.4);
    o.ox = o.oz = 0;
    if (!o.set) o.by = o.H.turn ? pref(o) : 0;
  }
  // 1. la route : chacun s'en écarte, dans la limite de sa case ; 2. le cap des véhicules ; 3. les voisines qui se touchent encore s'écartent
  for (let k = 0; k < 2; k++) {
    for (const o of L) shy(o, road, 1);
    for (let i = 0; i < 2; i++) for (const o of L) if (o.H.turn) park(o, road, low);
    for (let i = 0; i < 6; i++) {
      for (const o of L)
        for (const q of o.near)
          if (q.x > o.x || (q.x === o.x && q.z > o.z)) {
            overlap(rect(o, o.by, A), rect(q, q.by, B));
            if (!hit.d) continue;
            const p = Math.min(0.09, hit.d * 0.55);
            push(o, hit.x * p, hit.z * p);
            push(q, -hit.x * p, -hit.z * p);
          }
      for (const o of L) {
        shy(o, road, 0.5);
        inland(o, low);
        brink(o, low);
      }
    }
  }
  for (const o of L) o.set = true;
  return L;
}
/** place d'une seule tour (aperçu de construction) parmi celles de L, qui ne bougent pas */
export function preview(o, L, road, low = () => false) {
  o.near = L.filter(q => Math.abs(q.x - o.x) < 2.4 && Math.abs(q.z - o.z) < 2.4 && (q.x !== o.x || q.z !== o.z));
  o.ox = o.oz = 0;
  o.set = false;
  o.by = o.H.turn ? pref(o) : 0;
  for (let i = 0; i < 2; i++) {
    shy(o, road, 1);
    if (o.H.turn) park(o, road, low);
  }
  for (let i = 0; i < 6; i++) inland(o, low);
  brink(o, low);
  return o;
}
function push(o, x, z) {
  o.ox += x;
  o.oz += z;
  const d = Math.hypot(o.ox, o.oz);
  if (d > SHIFT) {
    o.ox *= SHIFT / d;
    o.oz *= SHIFT / d;
  }
}
/** recule du côté plein quand un bout ou un flanc dépasse au-dessus du vide */
function inland(o, low) {
  const R = rect(o, o.by, A);
  for (let k = 0; k < 2; k++) {
    // k = 0 : l'avant et l'arrière ; k = 1 : les flancs
    const ax = k ? -R.az : R.ax,
      az = k ? R.ax : R.az,
      l = k ? R.w : R.l,
      w = (k ? R.l : R.w) * 0.8;
    let n = 0;
    for (let u = -1; u <= 1; u += 2) for (let v = -1; v <= 1; v++) if (low(R.x + ax * l * u - az * w * v, R.z + az * l * u + ax * w * v, o)) n += u;
    if (Math.abs(n) > 1) push(o, -ax * Math.sign(n) * 0.06, -az * Math.sign(n) * 0.06);
  }
}
/** revient vers le centre de la case tant que le décalage met un bord de plus au-dessus du vide */
function brink(o, low) {
  if (!o.ox && !o.oz) return;
  const R = rect(o, o.by, A),
    out = (ox, oz) => {
      let n = 0;
      for (let u = -1; u <= 1; u++)
        for (let v = -1; v <= 1; v++)
          if ((u || v) && low(R.x + ox + R.ax * R.l * u - R.az * R.w * v, R.z + oz + R.az * R.l * u + R.ax * R.w * v, o)) n++;
      return n;
    };
  if (out(0, 0) <= out(-o.ox, -o.oz)) return;
  o.ox *= 0.4;
  o.oz *= 0.4;
}
/** cap préféré d'un véhicule : le long de la route, l'avant vers le bas de l'écran */
function pref(o) {
  if (!o.H.road || o.face === undefined) return -(o.H.a || 0);
  let a = Math.round((o.face + Math.PI / 2) / (Math.PI / 8)) * (Math.PI / 8);
  while (Math.cos(a) < -1e-6) a += Math.PI;
  return Math.atan2(Math.sin(a), Math.cos(a)) - (o.H.a || 0);
}
/** écarte le modèle de la route d'une fraction k de ce qui manque */
function shy(o, road, k) {
  const R = rect(o, o.by, A),
    X = o.x + o.ox,
    Z = o.z + o.oz,
    d = road.at(X, Z);
  if (d > 1.6) return;
  // sens qui éloigne de la route : pente de la distance
  const e = 0.25,
    gx = road.at(X + e, Z) - road.at(X - e, Z),
    gz = road.at(X, Z + e) - road.at(X, Z - e),
    l = Math.hypot(gx, gz);
  if (l < 0.05) return;
  const ux = gx / l,
    uz = gz / l,
    ex = R.l * Math.abs(R.ax * ux + R.az * uz) + R.w * Math.abs(-R.az * ux + R.ax * uz) - ((R.x - X) * ux + (R.z - Z) * uz),
    miss = ROAD + ex - d;
  if (miss > 0) push(o, ux * Math.min(SHIFT, miss) * k, uz * Math.min(SHIFT, miss) * k);
}
/** choisit le sens d'un véhicule parmi huit */
function park(o, road, low) {
  const want = pref(o),
    a0 = o.H.a || 0;
  let best = 1e9,
    by = o.by;
  for (let i = 0; i < 8; i++) {
    let h = ((i - 3) * Math.PI) / 8; // -67,5° à 90° : l'avant reste vers le bas de l'écran
    const q = h - a0,
      R = rect(o, q, A),
      same = Math.abs(Math.sin(q - o.by)) < 0.05;
    // au milieu d'autres pièces, un alignement franc se lit mieux qu'un biais
    let c = 0.1 * Math.abs(Math.sin(q - want)) + (o.set && !same ? 0.12 : 0) + (o.near.length ? 0.06 * Math.abs(Math.sin(2 * h)) : 0);
    for (const n of o.near) {
      const d = overlap(R, rect(n, n.by, B));
      c += 4 * d + (d > 0 ? 0.1 : 0) + (n.H === o.H ? 0.12 * Math.abs(Math.sin(q - n.by)) : 0); // deux engins pareils se garent de front
    }
    for (let u = -2; u <= 2; u++)
      for (let v = -1; v <= 1; v += 2) {
        const x = R.x + (R.ax * R.l * u) / 2 - R.az * R.w * v,
          z = R.z + (R.az * R.l * u) / 2 + R.ax * R.w * v,
          d = road.at(x, z);
        if (d < ROAD) c += (ROAD - d) * 1.6;
        if (low(x, z, o)) c += 0.28;
      }
    if (c < best - 1e-6) {
      best = c;
      by = q;
    }
  }
  o.by = by;
}

/**
 * Garniture à cacher et bords du sol d'une tour rangée. G : groupes [{ x, z, w, l }] (m, centre et demi-côtés, repère du modèle), 24 au plus.
 * Remplit o.mask (un bit par groupe caché) et o.lim [x0, z0, x1, z1] (cases, bords du sol).
 */
export function dress(o, G, road, low = () => false) {
  const X = o.x + o.ox,
    Z = o.z + o.oz,
    c = Math.cos(o.by),
    s = Math.sin(o.by);
  o.mask = 0;
  for (let i = 0; i < G.length; i++) {
    const x = X + (G[i].x * c + G[i].z * s) * K,
      z = Z + (G[i].z * c - G[i].x * s) * K;
    let off = taken(o, x, z, 0.02) || road.at(x, z) < ROAD - 0.04 || low(x, z, o);
    // un coin du groupe entre dans la coque d'une voisine
    for (let j = 0; j < 4 && !off && o.near.length; j++) {
      const u = (j & 1 ? 0.85 : -0.85) * (G[i].w || 0),
        v = (j & 2 ? 0.85 : -0.85) * (G[i].l || 0);
      off = within(o, x + (u * c + v * s) * K, z + (v * c - u * s) * K, 0);
    }
    if (off) o.mask |= 1 << i;
  }
  // le sol s'arrête avant celui de la voisine et ne déborde pas sur la chaussée
  const R = rect(o),
    L = o.lim || (o.lim = [0, 0, 0, 0]);
  for (let k = 0; k < 4; k++) {
    const ux = k & 1 ? 0 : k ? 1 : -1,
      uz = k & 1 ? (k > 1 ? 1 : -1) : 0,
      reach = R.l * Math.abs(R.ax * ux + R.az * uz) + R.w * Math.abs(-R.az * ux + R.ax * uz) + (R.x - X) * ux + (R.z - Z) * uz;
    let e = Math.max(0.6, reach + 0.05);
    for (const n of o.near) {
      const dx = n.x + n.ox - X,
        dz = n.z + n.oz - Z,
        al = dx * ux + dz * uz,
        la = Math.abs(dx * uz - dz * ux);
      if (al > 0.5 && la < 0.6) e = Math.min(e, al / 2 - 0.025);
    }
    while (e > 0.44 && (road.at(X + ux * e, Z + uz * e) < ROAD - 0.08 || low(X + ux * e, Z + uz * e, o))) e -= 0.04;
    L[k] = (k & 1 ? Z : X) + (k > 1 ? e : -e);
  }
  return o;
}
const T = {};
/** voisine dont la coque, élargie de m (cases), contient le point ; null s'il n'y en a pas */
function within(o, x, z, m) {
  for (const n of o.near) {
    const R = rect(n, n.by, T),
      dx = x - R.x,
      dz = z - R.z;
    if (Math.abs(dx * R.ax + dz * R.az) < R.l + m && Math.abs(dz * R.ax - dx * R.az) < R.w + m) return n;
  }
  return null;
}
/** place prise : du côté d'une voisine, ou contre sa coque ; m : marge (cases) */
export function taken(o, x, z, m = 0) {
  const d0 = (x - o.x - o.ox) ** 2 + (z - o.z - o.oz) ** 2;
  for (const n of o.near) if ((x - n.x - n.ox) ** 2 + (z - n.z - n.oz) ** 2 < d0 - m) return n;
  return within(o, x, z, 0.05);
}
/** place libre d'un servant la plus proche de (x,z) (cases), hors de la coque, des voisines et de la route ; null s'il n'y en a pas */
export function stand(o, x, z, road, men, low = () => false, out = [0, 0]) {
  const X = o.x + o.ox,
    Z = o.z + o.oz,
    R = rect(o, o.by, A),
    free = (px, pz) => {
      const dx = px - R.x,
        dz = pz - R.z;
      if (Math.abs(dx * R.ax + dz * R.az) < R.l + 0.06 && Math.abs(dz * R.ax - dx * R.az) < R.w + 0.06) return false;
      if (taken(o, px, pz, 0.06) || road.at(px, pz) < ROAD + 0.04 || low(px, pz, o)) return false;
      for (const m of men) if ((m[0] - px) ** 2 + (m[1] - pz) ** 2 < 0.045) return false;
      return true;
    };
  let b = null,
    e = 1e9;
  for (let r = 0.3; r < 0.96; r += 0.08)
    for (let i = 0; i < 20; i++) {
      const a = (i * Math.PI) / 10,
        px = X + Math.sin(a) * r,
        pz = Z + Math.cos(a) * r,
        d = (px - x) ** 2 + (pz - z) ** 2 + Math.max(0, r - 0.62) * 0.4;
      if (d < e && free(px, pz)) {
        e = d;
        b = out;
        out[0] = px;
        out[1] = pz;
      }
    }
  return b;
}
/** site (rad) qu'un tube de pivot (h : hauteur, z : avance, en m) doit prendre au cap yaw pour passer au-dessus des voisines ; 0 si la voie est libre */
export function clearance(o, yaw, h, z, max = 0.36) {
  let el = 0;
  for (const n of o.near) {
    const dx = n.x + n.ox - o.x - o.ox,
      dz = n.z + n.oz - o.z - o.oz,
      D = Math.hypot(dx, dz);
    if (D > 1.75) continue;
    const a = Math.abs(((Math.atan2(dx, dz) - yaw + 9.42478) % 6.283185) - Math.PI);
    if (a > Math.PI / 2 || Math.sin(a) * D > 0.42) continue;
    const rise = n.H.h + ((n.y || 0) - (o.y || 0)) / K - h + 0.12;
    if (rise <= 0) continue;
    el = Math.max(el, Math.atan2(rise, Math.max(0.5, (Math.cos(a) * D) / K - 1.6 - z)));
  }
  return clamp(el, 0, max);
}

/** cap de repos d'un long tube (L : portée au sol, en cases) : le plus proche de yaw qui ne pointe pas au travers d'une voisine */
export function aside(o, yaw, L = 1.7) {
  for (let i = 0; i < 19; i++) {
    const a = yaw + (i & 1 ? 1 : -1) * Math.ceil(i / 2) * 0.17;
    let ok = true;
    for (const n of o.near) {
      const dx = n.x + n.ox - o.x - o.ox,
        dz = n.z + n.oz - o.z - o.oz,
        D = Math.hypot(dx, dz),
        al = dx * Math.sin(a) + dz * Math.cos(a);
      if (D < L + 0.3 && al > 0 && Math.abs(dx * Math.cos(a) - dz * Math.sin(a)) < 0.56) {
        ok = false;
        break;
      }
    }
    if (ok) return a;
  }
  return yaw;
}
