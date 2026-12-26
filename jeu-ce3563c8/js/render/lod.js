// Décors : géométries préparées une fois par modèle (détail de près, silhouette de loin, carcasse calcinée) et retouches de leur matière
// (transparence tramée entre la caméra et le point regardé, saturation du feuillage).
import * as THREE from '../../vendor/three.min.js';
import { rng } from '../sim/rng.js';
import { flatGeometry } from './models.js';

/** éclat du feuillage : les textures n'ont pas toutes la même clarté, ce facteur les ramène à une valeur comparable */
export const LEAFK = {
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
  bush_flower: 1.5,
  sunflower1: 1.2,
  wheat1: 1.4,
  pampas1: 1.25,
  reed1: 2.6
};
export const TREE = /^(oak|pine|birch|palm|jungle|acacia|maple|cherry|bamboo|coco|joshua|dead)/;
/** objets faits de barres fines : le regroupement de sommets les ferait disparaître, on n'en retire que la visserie */
const THIN =
  /^(fence|pylon|streetlight|watchtower|watertower|crane|hedgehog|antenna|wire|snag|pole|billboard|pumpjack|umbrella|torii|bailey|bridge|lantern|windmill|tent|boat)/;

/** morceaux indépendants d'une géométrie (tronc, branches, cartes de feuillage), du plus gros au plus petit */
function pieces(g) {
  const ix = g.index.array,
    P = g.attributes.position.array,
    n = P.length / 3,
    u = Array.from({ length: n }, (_, i) => i),
    f = i => {
      while (u[i] !== i) i = u[i] = u[u[i]];
      return i;
    },
    seen = new Map();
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
  return [...by.values()].sort((a, b) => b.length - a.length);
}
/** part de bord libre : une branche (tube) en a peu, une carte de feuillage beaucoup */
function rim(L) {
  const E = new Map();
  for (let i = 0; i < L.length; i += 3)
    for (const [a, b] of [
      [L[i], L[i + 1]],
      [L[i + 1], L[i + 2]],
      [L[i + 2], L[i]]
    ]) {
      const k = Math.min(a, b) * 65536 + Math.max(a, b);
      E.set(k, (E.get(k) || 0) + 1);
    }
  let n = 0;
  for (const v of E.values()) if (v === 1) n++;
  return n / (L.length / 3);
}
/** regards d'où l'on voit un arbre pendant la partie : d'en haut, de biais, tout autour ; le premier suffit pour son ombre */
const REGARDS = [[0, 1, 0], ...[0.4, 1.66, 2.91, 4.17, 5.43].map(a => [Math.cos(a) * 0.64, 0.77, Math.sin(a) * 0.64])];
/**
 * Part visible de chaque carte de feuillage (m²), cumulée sur les regards. On les projette sur un quadrillage : chacune laisse passer un peu plus
 * d'un tiers de la lumière, si bien que celles du coeur, cachées derrière trois ou quatre autres, ne comptent presque plus.
 */
function vues(g, L, dirs = REGARDS, N = 40) {
  const P = g.attributes.position,
    b = g.boundingBox,
    out = new Float32Array(L.length),
    R = Math.max(b.max.x, -b.min.x, b.max.z, -b.min.z, (b.max.y - b.min.y) / 2) * 1.25,
    my = (b.max.y + b.min.y) / 2,
    q = (N / 2 / R) * 1,
    c = L.map(l => [...l]);
  for (const [dx, dy, dz] of dirs) {
    const h = Math.hypot(dx, dz),
      ux = h > 0.01 ? -dz / h : 1,
      uz = h > 0.01 ? dx / h : 0,
      vx = dy * uz,
      vy = dz * ux - dx * uz,
      vz = -dy * ux,
      cells = Array.from({ length: N * N }, () => []);
    c.forEach((l, k) => {
      const seen = new Set();
      for (let i = 0; i < l.length; i += 3) {
        const T = [0, 1, 2].map(j => {
          const x = P.getX(l[i + j]),
            y = P.getY(l[i + j]) - my,
            z = P.getZ(l[i + j]);
          return [(x * ux + z * uz) * q + N / 2, (x * vx + y * vy + z * vz) * q + N / 2, x * dx + y * dy + z * dz];
        });
        const [A, B, C] = T,
          a = (B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0]);
        if (Math.abs(a) < 1e-3) continue;
        for (let y = Math.max(0, Math.floor(Math.min(A[1], B[1], C[1]))); y <= Math.min(N - 1, Math.max(A[1], B[1], C[1])); y++)
          for (let x = Math.max(0, Math.floor(Math.min(A[0], B[0], C[0]))); x <= Math.min(N - 1, Math.max(A[0], B[0], C[0])); x++) {
            const px = x + 0.5,
              py = y + 0.5,
              u = ((px - A[0]) * (C[1] - A[1]) - (py - A[1]) * (C[0] - A[0])) / a,
              v = ((B[0] - A[0]) * (py - A[1]) - (B[1] - A[1]) * (px - A[0])) / a,
              id = y * N + x;
            if (u < -0.05 || v < -0.05 || u + v > 1.05 || seen.has(id)) continue;
            seen.add(id);
            cells[id].push([A[2] + (B[2] - A[2]) * u + (C[2] - A[2]) * v, k]);
          }
      }
    });
    for (const l of cells) {
      l.sort((a, b) => b[0] - a[0]);
      let t = 1;
      for (const [, k] of l) {
        out[k] += (t * 0.62) / (q * q);
        t *= 0.38;
        if (t < 0.01) break;
      }
    }
  }
  return out;
}
/** accumule des sommets repris d'une géométrie, avec agrandissement autour du centre du morceau */
class Builder {
  constructor(g) {
    this.g = g;
    this.P = [];
    this.N = [];
    this.U = [];
    this.C = g.attributes.color ? [] : null;
    this.F = []; // direction de la face de chaque carte (nulle : objet en volume)
    this.I = [];
  }
  vert(i, x, y, z) {
    const A = this.g.attributes;
    this.P.push(x ?? A.position.getX(i), y ?? A.position.getY(i), z ?? A.position.getZ(i));
    this.N.push(A.normal.getX(i), A.normal.getY(i), A.normal.getZ(i));
    this.U.push(A.uv.getX(i), A.uv.getY(i));
    if (this.C) this.C.push(A.color.getX(i), A.color.getY(i), A.color.getZ(i));
    this.F.push(0, 0, 0);
    return this.P.length / 3 - 1;
  }
  /** note la direction commune des triangles ajoutés depuis la place i0 de l'index, si la carte est à peu près plane */
  flat(i0) {
    const { P, F, I } = this,
      L = [];
    for (let i = i0; i < I.length; i += 3) {
      const [a, b, c] = [I[i] * 3, I[i + 1] * 3, I[i + 2] * 3],
        ux = P[b] - P[a],
        uy = P[b + 1] - P[a + 1],
        uz = P[b + 2] - P[a + 2],
        vx = P[c] - P[a],
        vy = P[c + 1] - P[a + 1],
        vz = P[c + 2] - P[a + 2];
      L.push([uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]);
    }
    const n = L.reduce((a, v) => a.map((q, k) => q + v[k]), [0, 0, 0]),
      l = Math.hypot(...n) || 1;
    if (L.some(v => v[0] * n[0] + v[1] * n[1] + v[2] * n[2] < 0.93 * l * Math.hypot(...v))) return;
    for (let i = i0; i < I.length; i++) for (let k = 0; k < 3; k++) F[I[i] * 3 + k] = n[k] / l;
  }
  copy(L) {
    const m = new Map();
    for (const i of L) {
      if (!m.has(i)) m.set(i, this.vert(i));
      this.I.push(m.get(i));
    }
  }
  /**
   * Carte de feuillage réduite, agrandie de k autour de son centre : une bande de quelques quadrilatères (levels rangs, bords seulement) ;
   * un bouquet en pyramide (cinq sommets) devient un quadrilatère.
   */
  strip(L, levels, k) {
    const A = this.g.attributes,
      V = [...new Set(L)];
    let R = null;
    if (V.length === 5 && L.length === 12) {
      const top = V.find(i => L.filter(j => j === i).length === 4),
        next = new Map();
      for (let i = 0; i < 12; i += 3) {
        const o = L.indexOf(top, i) - i;
        next.set(L[i + ((o + 1) % 3)], L[i + ((o + 2) % 3)]);
      }
      const a = V.find(i => i !== top),
        b = next.get(a),
        c = next.get(b);
      if (next.get(c) !== undefined) R = [[a, next.get(c)], [b, c]]; // prettier-ignore
    } else {
      // les rangs se lisent sur la texture : la coordonnée que chaque rang partage entre ses sommets (l'autre varie avec le contour)
      const by = f => {
        const rows = new Map();
        for (const i of V) {
          const q = Math.round(A.uv[f](i) * 400);
          let r = [...rows.keys()].find(o => Math.abs(o - q) < 3);
          if (r === undefined) rows.set((r = q), []);
          rows.get(r).push(i);
        }
        return rows;
      };
      const x = by('getX'),
        y = by('getY'),
        full = m => m.size > 1 && [...m.values()].every(r => r.length > 1),
        fx = full(x),
        fy = full(y);
      if (fx || fy) {
        const v = fy && (!fx || y.size >= x.size),
          across = v ? 'getX' : 'getY';
        R = [...(v ? y : x).entries()].sort((a, b) => a[0] - b[0]).map(e => e[1].sort((a, b) => A.uv[across](a) - A.uv[across](b)));
      }
    }
    if (!R) return this.copy(L);
    const keep = R.length <= levels ? R : Array.from({ length: levels }, (_, i) => R[Math.round((i * (R.length - 1)) / (levels - 1))]);
    let cx = 0,
      cy = 0,
      cz = 0;
    for (const i of V) {
      cx += A.position.getX(i) / V.length;
      cy += A.position.getY(i) / V.length;
      cz += A.position.getZ(i) / V.length;
    }
    let p = null;
    const i0 = this.I.length;
    for (const r of keep) {
      const q = [r[0], r[r.length - 1]].map(i =>
        this.vert(i, cx + (A.position.getX(i) - cx) * k, cy + (A.position.getY(i) - cy) * k, cz + (A.position.getZ(i) - cz) * k)
      );
      if (p) this.I.push(p[0], q[0], p[1], p[1], q[0], q[1]);
      p = q;
    }
    this.flat(i0);
  }
  /** ombre d'un tronc ou d'une branche : deux bandes croisées, du pied à la pointe (quatre triangles au lieu de cinquante) */
  fut(L) {
    const P = this.g.attributes.position,
      V = [...new Set(L)],
      b = new THREE.Box3();
    for (const i of V) b.expandByPoint(new THREE.Vector3().fromBufferAttribute(P, i));
    // axe : la plus grande dimension du morceau
    const s = b.getSize(new THREE.Vector3()),
      k = s.y > Math.max(s.x, s.z) * 0.7 ? 'y' : s.x > s.z ? 'x' : 'z',
      bout = f => {
        const c = new THREE.Vector3(),
          Q = V.filter(i => f((P[{ x: 'getX', y: 'getY', z: 'getZ' }[k]](i) - b.min[k]) / (s[k] || 1))).map(i =>
            new THREE.Vector3().fromBufferAttribute(P, i)
          );
        Q.forEach(q => c.addScaledVector(q, 1 / Q.length));
        return [c, Q.reduce((a, q) => Math.max(a, q.distanceTo(c)), 0) * 0.8];
      },
      [c0, r0] = bout(t => t < 0.12),
      [c1, r1] = bout(t => t > 0.88),
      d = new THREE.Vector3().subVectors(c1, c0).normalize(),
      u = new THREE.Vector3(Math.abs(d.x) < 0.8 ? 1 : 0, 0, Math.abs(d.x) < 0.8 ? 0 : 1).cross(d).normalize(),
      v = new THREE.Vector3().crossVectors(d, u);
    for (const a of [u, v]) {
      const q = [
        [c0, -r0],
        [c0, r0],
        [c1, -r1],
        [c1, r1]
      ].map(([c, r]) => this.vert(V[0], c.x + a.x * r, c.y + a.y * r, c.z + a.z * r));
      this.I.push(q[0], q[2], q[1], q[1], q[2], q[3]);
    }
  }
  done() {
    const o = new THREE.BufferGeometry();
    o.setAttribute('position', new THREE.Float32BufferAttribute(this.P, 3));
    o.setAttribute('normal', new THREE.Float32BufferAttribute(this.N, 3));
    o.setAttribute('uv', new THREE.Float32BufferAttribute(this.U, 2));
    if (this.C) o.setAttribute('color', new THREE.Float32BufferAttribute(this.C, 3));
    if (this.F.some(v => v))
      o.setAttribute(
        'face',
        new THREE.Int8BufferAttribute(
          this.F.map(v => Math.round(v * 127)),
          3,
          true
        )
      );
    o.setIndex(this.I);
    o.computeBoundingSphere();
    o.computeBoundingBox();
    return o;
  }
}
/** version grossière : sommets regroupés sur une grille de pas d (mètres), normales et textures d'origine */
function cluster(g, d) {
  const A = g.attributes,
    n = A.position.count,
    cell = new Map(),
    of = [],
    B = new Builder(g),
    ix = g.index.array;
  for (let i = 0; i < n; i++) {
    const k = Math.round(A.position.getX(i) / d) * 4000037 + Math.round(A.position.getY(i) / d) * 2003 + Math.round(A.position.getZ(i) / d);
    if (!cell.has(k)) cell.set(k, [0, 0, 0, 0]);
    const c = cell.get(k);
    c[0] += A.position.getX(i);
    c[1] += A.position.getY(i);
    c[2] += A.position.getZ(i);
    c[3]++;
    of.push(c);
  }
  const at = new Map(),
    seen = new Set(),
    id = new Map(),
    [e, f, w, ...pts] = Array.from({ length: 6 }, () => new THREE.Vector3());
  for (const c of cell.values()) id.set(c, id.size);
  for (let i = 0; i < ix.length; i += 3) {
    const q = [ix[i], ix[i + 1], ix[i + 2]],
      c = q.map(j => of[j]);
    if (c[0] === c[1] || c[1] === c[2] || c[0] === c[2]) continue;
    // deux triangles confondus après regroupement : un seul suffit
    const key = c
      .map(o => id.get(o))
      .sort((a, b) => a - b)
      .join();
    if (seen.has(key)) continue;
    // face retournée par le regroupement : elle ferait une tache noire
    const n = q.reduce((a, j) => a.add(e.fromBufferAttribute(A.normal, j)), f.set(0, 0, 0)),
      v = c.map((o, k) => pts[k].set(o[0] / o[3], o[1] / o[3], o[2] / o[3]));
    if (e.subVectors(v[1], v[0]).cross(w.subVectors(v[2], v[0])).normalize().dot(n.normalize()) < 0.15) continue;
    seen.add(key);
    q.forEach((j, i) => {
      if (!at.has(j)) at.set(j, B.vert(j, c[i][0] / c[i][3], c[i][1] / c[i][3], c[i][2] / c[i][3]));
      B.I.push(at.get(j));
    });
  }
  return B.done();
}
/** touffe d'herbe : ses cartes, plantées en couronne, laissaient voir le sol au milieu ; elles se croisent maintenant sur l'axe */
function gather(g, L) {
  const P = g.attributes.position;
  for (const p of L) {
    const S = new Set(p);
    let x = 0,
      z = 0;
    for (const i of S) {
      x += P.getX(i) / S.size;
      z += P.getZ(i) / S.size;
    }
    for (const i of S) P.setXYZ(i, P.getX(i) - x, P.getY(i), P.getZ(i) - z);
  }
  P.needsUpdate = true;
}
/**
 * Portail de tunnel : la terre qui coiffe la dalle (le seul morceau aussi large que l'ouvrage) prend la couleur du sol de la carte, le béton garde la sienne.
 * soil : teinte voulue ; own : teinte déjà donnée à l'objet, à annuler sur la terre
 */
export function bank(m, soil, own) {
  const g = flatGeometry(m),
    n = g.attributes.position.count,
    P = g.attributes.position;
  m.bank ??= pieces(g).find(p => {
    let a = 1e9,
      b = -1e9;
    for (const i of p) {
      a = Math.min(a, P.getX(i));
      b = Math.max(b, P.getX(i));
    }
    return b - a > 11;
  });
  if (!m.bank) return;
  if (!g.attributes.color) g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).fill(1), 3));
  const C = g.attributes.color,
    base = [0.2, 0.165, 0.12]; // teinte moyenne de la terre dans la texture
  // la matière ternit les couleurs vives (dressMat) : on part d'une teinte plus franche pour retomber sur celle du sol
  let c = [...soil];
  for (let j = 0; j < 8; j++) {
    const hi = Math.max(...c),
      l = c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11,
      f = 0.74 - 0.24 * THREE.MathUtils.smoothstep((hi - Math.min(...c)) / hi, 0.45, 0.9);
    c = c.map((v, k) => Math.max(0.004, v + soil[k] - (l + (v - l) * f)));
  }
  for (const i of new Set(m.bank)) C.setXYZ(i, ...c.map((v, k) => v / base[k] / own[k]));
  C.needsUpdate = true;
  m.mat.vertexColors = true;
}
/** petit rocher grossier, pour les cailloux du couvert */
function pebble(g) {
  const b = g.boundingBox;
  return cluster(g, Math.max(b.max.x - b.min.x, b.max.z - b.min.z) / 4.6);
}
const tris = g => g.index.count / 3;
/**
 * { near, far, char, peb, cast } d'un modèle. near : la géométrie d'origine (tronc ramené à sa vraie teinte malgré l'éclat donné au feuillage) ;
 * far : silhouette pour la vue d'ensemble (cartes moins nombreuses, à deux triangles, un peu plus grandes) ; cast : [début, nombre] des places de son
 * index réservées à la passe d'ombre, ou null (tout l'objet) ;
 * char : ce qui reste d'un arbre brûlé (tronc, branches, quelques rameaux).
 */
export function shapes(m, t) {
  if (m.shapes) return m.shapes;
  const g = flatGeometry(m),
    b = g.boundingBox,
    size = Math.max(b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z),
    S = (m.shapes = { near: g, far: g, char: null, peb: null, cast: null });
  if (m.leaf && t !== 'cactus1' && tris(g) > 10) {
    const L = pieces(g);
    if (/^(grass|reed)/.test(t)) gather(g, L);
    const R = rng(7),
      trunk = L[0].length >= 120 && L.length > 20 ? L.shift() : [],
      tube = [],
      card = [];
    for (const p of L) (p.length >= 36 && rim(p) < 0.6 ? tube : card).push(p);
    for (let i = card.length - 1; i > 0; i--) {
      const j = R.int(i + 1);
      [card[i], card[j]] = [card[j], card[i]];
    }
    const k = (t === 'jungle1' ? 0.8 : 1.35) / (LEAFK[t] || 1.5),
      C = g.attributes.color,
      wood = new Set([...trunk, ...tube.flat()]);
    if (k < 1 && C) for (const i of wood) C.setXYZ(i, C.getX(i) * k, C.getY(i) * k, C.getZ(i) * k);
    // part des cartes gardées de loin, rangs par carte, agrandissement
    const palm = /^(palm|coco)/.test(t),
      pine = /^pine/.test(t),
      [part, rows, grow] = palm
        ? [1, 3, 1.02]
        : pine
          ? [1, 3, 1.04] // toutes les branches : moins, et le cœur sombre se voit entre les étages
          : /^(grass|reed)/.test(t)
            ? [1, 2, 1.06] // peu de cartes : toutes, ou la touffe se réduit à deux feuilles
            : /^(flower|rice|lavender|wheat|sunflower|lotus)/.test(t)
              ? [0.62, 2, 1.22]
              : t === 'dead1'
                ? [0.6, 2, 1.18]
                : /^(fern|agave|joshua|pampas)/.test(t)
                  ? [0.75, 2, 1.12]
                  : [0.86, 2, 1.16],
      far = new Builder(g),
      touffu = card.length > 24 && !/^(palm|coco|dead|joshua|cactus)/.test(t),
      P = g.attributes.position,
      haut = p => p.reduce((a, i) => a + P.getY(i), 0) / p.length;
    tube.sort((a, b) => b.length - a.length);
    /** ajoute des cartes, la plus haute d'abord : vue d'en haut, elle cache les suivantes, que la puce n'a plus à calculer */
    const pose = (L, r, k) =>
      L.map(p => [haut(p), p])
        .sort((a, b) => b[0] - a[0])
        .forEach(([, p]) => far.strip(p, r, k));
    let vus = null;
    if (touffu) {
      // un houppier est fait de dizaines de cartes superposées : on garde celles que l'on voit, un peu élargies, et la cime
      const v = vues(g, card),
        o = card.map((p, i) => i).sort((a, b) => v[b] - v[a]),
        T = v.reduce((a, b) => a + b, 0),
        top = card.map(p => p.reduce((a, i) => Math.max(a, P.getY(i)), -1e9)),
        cime = Math.max(...top) * (pine ? 0.72 : 0.999); // la flèche d'un sapin garde toutes ses aiguilles, sinon son tronc nu dépasse
      let c = 0;
      vus = o.filter(i => (c += v[i]) - v[i] < T * (/^maple/.test(t) ? 0.97 : t === 'acacia1' ? 0.88 : 0.93) || top[i] >= cime).map(i => card[i]);
    }
    pose(vus || card.slice(0, Math.ceil(card.length * part)), pine && vus ? 2 : rows, vus ? (pine ? 1.08 : 1.2) : grow);
    // branches maîtresses : un houppier étalé (acacia) a besoin de toutes les siennes, sinon il flotte au-dessus du tronc
    const bras = tube.slice(0, t === 'dead1' ? 9 : palm ? 0 : t === 'joshua1' ? 12 : t === 'acacia1' ? 10 : pine ? 1 : 3);
    bras.forEach(p => far.copy(p));
    far.copy(trunk);
    // passe d'ombre : ses propres triangles, rangés après les autres. Les cartes que voit le soleil, plus larges et bien moins nombreuses
    const n0 = far.I.length;
    if (touffu) {
      const v = vues(g, card, REGARDS.slice(0, 3)),
        T = v.reduce((a, b) => a + b, 0);
      let c = 0;
      card
        .map((p, i) => i)
        .sort((a, b) => v[b] - v[a])
        .filter(i => (c += v[i]) - v[i] < T * (pine ? 0.75 : 0.55))
        .forEach(i => far.strip(card[i], 2, pine ? 1.15 : 1.35));
      if (TREE.test(t)) bras.forEach(p => far.fut(p));
    } else pose(card.slice(0, Math.ceil(card.length * (palm || t === 'dead1' ? 1 : part * 0.6))), palm ? 3 : 2, palm ? grow : grow * 1.15);
    if (t === 'dead1' || t === 'joshua1') bras.forEach(p => far.fut(p));
    if (trunk.length) far.fut(trunk);
    S.far = far.done();
    S.main = n0;
    S.cast = [n0, far.I.length - n0];
    S.far.setDrawRange(0, n0);
    if (TREE.test(t)) {
      const c = new Builder(g);
      c.copy(trunk);
      tube.slice(0, 14).forEach(p => c.copy(p));
      card.slice(0, Math.ceil(card.length * (palm ? 0.3 : pine ? 0.42 : 0.1))).forEach(p => c.strip(p, 2, 0.8));
      S.char = c.done();
    }
  } else if (tris(g) > 240) {
    if (THIN.test(t)) {
      const L = pieces(g),
        B = new Builder(g),
        P = g.attributes.position,
        lim = 0.34 + size * 0.02;
      for (const p of L) {
        let x0 = 1e9,
          x1 = -1e9,
          y0 = 1e9,
          y1 = -1e9,
          z0 = 1e9,
          z1 = -1e9;
        for (const i of p) {
          x0 = Math.min(x0, P.getX(i));
          x1 = Math.max(x1, P.getX(i));
          y0 = Math.min(y0, P.getY(i));
          y1 = Math.max(y1, P.getY(i));
          z0 = Math.min(z0, P.getZ(i));
          z1 = Math.max(z1, P.getZ(i));
        }
        if (Math.hypot(x1 - x0, y1 - y0, z1 - z0) > lim) B.copy(p);
      }
      if (B.I.length > g.index.count * 0.25) S.far = B.done();
    } else if (!/^(sandbags|foxhole|rock_sea|tunnel)/.test(t))
      // regroupés, les sacs de sable deviendraient des dalles à pans, les blocs des rochers de mer et des talus se souderaient de travers
      S.far = cluster(
        g,
        /^(rock_big|lava)/.test(t)
          ? size * 0.085
          : /^(rock|ice|stump)/.test(t)
            ? size * 0.125
            : /^(rubble|cliff|log)/.test(t)
              ? size * 0.075
              : 0.1 + size * 0.0145
      );
  }
  if (/rock/.test(t)) S.peb = pebble(g);
  const free = m.onfree;
  m.onfree = () => {
    for (const k of ['far', 'char', 'peb']) if (S[k] && S[k] !== g) S[k].dispose();
    m.shapes = null;
    free && free();
  };
  return S;
}

// ------------------------------------------------------------------ matière
/**
 * Uniformes partagés par toutes les matières de décor.
 * uSee : point regardé (xyz) et force de l'effacement ; uSeeR : rayon dégagé (cases) ; uLeafSat : saturation du feuillage
 */
export const mood = {
  uSee: { value: new THREE.Vector4() },
  uSeeR: { value: 1.7 },
  uLeafSat: { value: 1 }
};
/** trame gardée par une construction effacée */
export const RESTE = 0.34;
/**
 * Une construction (centre c, sommet à la hauteur h, demi-largeur R) cache-t-elle le point regardé à l'oeil o ? Il faut qu'il soit derrière elle, et que
 * le rayon passe sous son toit : point posé devant, à côté, dessus ou plus loin, elle reste entière.
 */
export const CACHE = `float cache( vec2 c, float h, float R, vec3 o ) {
  vec2 u = o.xz - uSee.xz, d = c - uSee.xz; float l = max( length( u ), .01 ); u /= l; float a = dot( d, u ), b = abs( d.x * u.y - d.y * u.x );
  return step( 0., a ) * ( 1. - smoothstep( R, R + .4, b ) ) * smoothstep( .95, 1.2, length( d ) / R ) * ( 1. - smoothstep( -.45, -.05, ( a - R ) * ( o.y - uSee.y ) / l - h + uSee.y ) );
}`;
/**
 * Entre la caméra et le point regardé, les décors hauts s'effacent en trame : la route reste visible (matières dressées une seule fois).
 * Un feuillage s'éclaircit par endroits ; une construction (box : son encombrement) s'efface d'un bloc, jamais coupée en deux sur un intérieur noir,
 * et jamais tout à fait (RESTE) : son ombre ne reste pas seule au sol. Regardée elle-même, elle ne s'efface pas du tout.
 */
export function dressMat(mat, leaf, veil, box) {
  if (mat.userData.dressed) return;
  mat.userData.dressed = true;
  const old = mat.onBeforeCompile,
    key = mat.customProgramCacheKey();
  mat.onBeforeCompile = function (s, r) {
    old.call(this, s, r);
    Object.assign(s.uniforms, mood);
    if (veil) {
      const solid = !leaf && box;
      if (solid) s.uniforms.uObj = { value: new THREE.Vector2(Math.max(box.max.x, -box.min.x, box.max.z, -box.min.z), box.max.y * 0.5) };
      s.vertexShader = s.vertexShader
        .replace('#include <common>', `#include <common>\nvarying vec4 vSee; uniform vec4 uSee;${solid ? ` uniform vec2 uObj; ${CACHE}` : ''}`)
        .replace(
          '#include <project_vertex>',
          `vSee = vec4( ${solid ? '0., uObj.y, 0.' : 'transformed'}, 1. );
        float so = 1.;
        #ifdef USE_INSTANCING
          vSee = instanceMatrix * vSee; so = length( instanceMatrix[ 0 ].xyz );
        #endif
        { vec3 sw = ( modelMatrix * vSee ).xyz, sa = cameraPosition, sb = uSee.xyz - sa; float st = dot( sw - sa, sb ) / max( .01, dot( sb, sb ) ); vSee = vec4( length( sw - sa - sb * st ), st, sw.y, uSee.w );
        ${solid ? 'vSee = vec4( 0., .5, 9., uSee.w * cache( sw.xz, sw.y + uObj.y * so, uObj.x * so, sa ) );' : ''} }
        #include <project_vertex>`
        );
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec4 vSee; uniform float uSeeR;').replace(
        '#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>
        if ( vSee.w > 0. && vSee.y < .97 ) { float sf = vSee.w * ( 1. - smoothstep( .6, 1., vSee.x / ( uSeeR * mix( .4, 1., vSee.y ) ) ) ) * ( 1. - smoothstep( .88, .96, vSee.y ) ) * smoothstep( .30, .62, vSee.z );
          ${solid ? `sf = smoothstep( .3, .7, sf ) * ${(1 - RESTE).toFixed(2)};` : ''}
          ivec2 sq = ivec2( gl_FragCoord.xy ) & 3; int sb = ( ( sq.x ^ sq.y ) & 1 ) * 8 + ( sq.x & 1 ) * 4 + ( ( ( sq.x ^ sq.y ) >> 1 ) & 1 ) * 2 + ( sq.x >> 1 ); if ( sf * 1.01 > ( float( sb ) + .5 ) / 16. ) discard; }`
      );
    }
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uLeafSat;');
    // façades, volets, toits : plus une couleur est vive, plus elle passe (soleil, poussière) ; bougainvilliers moins criards
    if (!leaf)
      s.fragmentShader = s.fragmentShader.replace(
        '#include <color_fragment>',
        '#include <color_fragment>\n{ float dx = max( diffuseColor.r, max( diffuseColor.g, diffuseColor.b ) ), dn = min( diffuseColor.r, min( diffuseColor.g, diffuseColor.b ) ); vec3 dc = mix( vec3( dot( diffuseColor.rgb, vec3( .3, .59, .11 ) ) ), diffuseColor.rgb, .74 - .24 * smoothstep( .45, .9, ( dx - dn ) / max( dx, .01 ) ) ); float mg = max( 0., min( dc.r, dc.b ) - dc.g ); diffuseColor.rgb = max( dc - vec3( .45, 0., .55 ) * mg, 0. ); }'
      );
    else
      s.fragmentShader = s.fragmentShader.replace(
        '#include <color_fragment>',
        // couleurs pures ramenées vers une teinte de feuille réelle : rouge framboise vers la rouille, vert fluo vers le vert ; jaunes et ors ne bougent pas
        `#include <color_fragment>
        { vec3 lc = diffuseColor.rgb; float lx = max( lc.r, max( lc.g, lc.b ) ), ln = min( lc.r, min( lc.g, lc.b ) ), lp = smoothstep( .86, .99, ( lx - ln ) / max( lx, .01 ) ) * ( 1. - smoothstep( .3, .55, min( lc.r, lc.g ) / max( max( lc.r, lc.g ), .01 ) ) );
        float lr = lp * step( lc.g, lc.r ) * ( 1. - smoothstep( .08, .25, lc.b / max( lc.r, .01 ) ) );
        lc = mix( lc, lc.r * vec3( .66, .085, .03 ), .62 * lr );
        diffuseColor.rgb = mix( vec3( dot( lc, vec3( .3, .59, .11 ) ) ), lc, uLeafSat * ( 1. - .24 * ( lp - lr ) ) ); }`
      );
  };
  mat.customProgramCacheKey = () => key + (veil ? (!leaf && box ? '_bloc' : '_voile') : '_decor');
  mat.needsUpdate = true;
}
