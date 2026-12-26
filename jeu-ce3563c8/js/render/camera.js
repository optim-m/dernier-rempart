// Caméra : cadrage exact de la carte, zoom de plus en plus rasant, gestes qui tiennent le sol sous le doigt, visée au sol sur le relief.
// Rien ici ne touche au rendu : tout se vérifie sans navigateur (tests/gestes.test.mjs, tools/e2e/cadrage.mjs).
//
// Une pose est { x, z, dist, az } : point regardé, distance, cap. L'inclinaison, la hauteur du point regardé et l'ouverture s'en déduisent
// (pitchFor, lookY, fovFor). Une pose libre (caméra du titre, caméra de combat) peut les imposer : { ..., pitch, y, fov }.
//
// Geste : `prise` retient le point du sol touché, `suit` le ramène à chaque instant sous le doigt (la pose est recalculée depuis ce point, rien ne
// s'accumule), `lache` rend la vue à son élan. Au-delà des bornes la vue résiste puis revient ; partout ailleurs elle reste où le joueur l'a mise.
import * as THREE from '../../vendor/three.min.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v),
  sm = (a, b, x) => {
    x = clamp((x - a) / (b - a), 0, 1);
    return x * x * (3 - 2 * x);
  },
  /** partage d'un vide v entre deux bords qui réclament a et b : moitié-moitié, sauf si un seul en a besoin (quatre cinquièmes au plus) */
  share = (v, a, b) => (a > v / 2 && b <= v / 2 ? Math.min(a, v * 0.8) : b > v / 2 && a <= v / 2 ? Math.max(v - b, v * 0.2) : v / 2),
  turn = a => a - Math.round(a / 6.283185307) * 6.283185307, // angle ramené entre -π et π
  /** résistance au-delà d'une borne : o dépassement voulu, m dépassement montré au plus */
  bande = (o, m) => (o ? Math.sign(o) * m * (1 - 1 / ((Math.abs(o) * 0.6) / m + 1)) : 0),
  /** dépassement voulu qui montre b */
  tendu = (b, m) => (b ? Math.sign(b) * (m / 0.6) * (1 / (1 - Math.min(0.95, Math.abs(b) / m)) - 1) : 0);

/** ressort sans rebond, exact quel que soit dt : écart e, vitesse v ; renvoie le nouvel écart, la nouvelle vitesse est dans V */
let V = 0;
const amorti = (e, v, w, dt) => {
  const b = v + w * e,
    k = Math.exp(-w * dt);
  V = (v - w * b * dt) * k;
  return (e + b * dt) * k;
};

/** gros plan : distance la plus courte (cases) et inclinaison au plus près : les hommes de trois quarts, le ras du sol reste à la caméra de combat */
export const NEAR = 4.5,
  LOW = 0.68;
/** cases de route à montrer avant l'entrée des ennemis si l'écran a de la place ; écran debout, champ au-dessus d'une entrée haute : le titre de vague en couvre deux */
const ROAD = 3,
  AIR = 4.5;
/** inclinaison de la vue d'ensemble : [au plus haut, au plus bas], choisie pour que la carte paraisse la plus grande possible ; de côté, presque un plan */
const TILT = { port: [0.9, 0.84], land: [1.08, 0.86] },
  FOV = { port: 34, land: 24 };
/** course du centre de l'écran : cases autour de la vue d'ensemble (petit et grand côté de la carte), puis au-delà des bords une fois zoomé d'un tiers */
const LARGE = [4.2, 6],
  HORS = 2.5,
  PRES = 10; // écart (points) à garder entre une case et un bouton posé sur la carte : le doigt ne prend pas l'un pour l'autre
const FROT = 4.6, // frottement de l'élan (par seconde) : 1 000 points par seconde au lâcher font glisser la vue de 220 points
  FROTZ = 8; // élan du zoom

export class View {
  constructor() {
    this.cam = new THREE.PerspectiveCamera(FOV.port, 1, 0.5, 140);
    this.w = 390;
    this.h = 844;
    this.land = false;
    this.tilt = 0.9;
    this.fitDist = 30;
    this.goal = { x: 5, z: 9, dist: 30, az: 0 }; // pose voulue
    this.cur = { x: 5, z: 9, dist: 34, az: 0 }; // pose affichée, qui rejoint la précédente
    this.home = null;
    this.foyer = { x: 5, z: 9 }; // point du sol au centre de la zone libre, en vue d'ensemble
    this.area = null; // points à montrer : { pts: [x, y, z, ...], avant, portes } (ui/zone.js)
    this.insets = { t: 60, b: 120, l: 0, r: 0 };
    this.user = false; // le joueur a déplacé la vue
    this.held = false; // doigt posé : la vue suit sans retard
    this.soft = false; // la vue revient au cap normal après la caméra de combat : en douceur, même doigt posé
    this.ease = 11; // vitesse de rapprochement hors geste
    this.S = { x: 0, z: 0, d: 0, a: 0 }; // vitesses de ce rapprochement
    this.vx = this.vz = this.vd = 0; // élan au lâcher : cases par seconde, et logarithme de la distance
    this.elan = false; // élan ou retour de borne en cours
    this.vole = false; // la vue affichée est encore en route vers la vue voulue
    this.A = { x: 0, y: 0, z: 0, ok: false }; // point du sol tenu
    this.M = { x: 0, y: 0, k: 1, rx: 0, ry: 0, d: 30, ex: 0, ez: 0, ed: 0 }; // doigt : place, écartement, retard à résorber, distance et dépassements à la prise
    this.avant = { x: 5, z: 9, dist: 30, az: 0, user: false, ecart: null }; // ce que voulait la vue avant que le doigt se pose
    this.ecart = null; // vue du joueur, quand la vue affichée s'est décalée pour montrer une tour à côté de son panneau
    this.shake = 0;
    this._free = null;
    this.kick = { x: 0, z: 0, k: 1 }; // secousses reçues par une pose libre
    this.off = { y: 0, p: 0, f: 0, k: 0, v: 0 }; // écarts laissés par la caméra de combat, qui se résorbent (k de 1 à 0)
    this.P = { x: 0, y: 0, z: 0, p: 0.9, f: FOV.port, ty: 0 }; // pose résolue : position, inclinaison, ouverture, hauteur regardée
    this.Q = { ...this.P };
    this.hit = { x: 0, y: 0, z: 0 };
    this.hit2 = { x: 0, y: 0, z: 0 };
    this.lim = { x0: 0, x1: 10, z0: 0, z1: 18 };
    this.v = new THREE.Vector3();
    this._height = null;
    this._dirty = true;
  }
  /** relief du niveau (x, z) => hauteur ; null = sol plat */
  get heightAt() {
    return this._height;
  }
  set heightAt(f) {
    this._height = f;
  }
  get free() {
    return this._free;
  }
  /** pose imposée ; null rend la main : la vue normale repart d'où elle était */
  set free(f) {
    if (!f && this._free) this.rejoin();
    this._free = f;
  }
  /** quelque chose a changé à l'écran : même en pause, il faut redessiner */
  get dirty() {
    return this._dirty || this.moving;
  }
  set dirty(v) {
    this._dirty = v;
  }

  // ---------------------------------------------------------- pose
  /** 0 en vue d'ensemble, 1 au plus près */
  near(d) {
    return clamp(Math.log(this.fitDist / d) / Math.log(Math.max(1.2, this.fitDist / NEAR)), 0, 1);
  }
  /** l'inclinaison baisse d'un pas égal à chaque doublement de la taille : aucun basculement en pinçant */
  pitchFor(d) {
    return this.tilt + (LOW - this.tilt) * this.near(d);
  }
  /** l'ouverture gagne quelques degrés de près : la profondeur du champ de bataille se sent */
  fovFor(d) {
    const n = this.near(d);
    return (this.land ? FOV.land : FOV.port) + (this.land ? 8 : 6) * n * n;
  }
  /** relief adouci (maille d'une demi-case, sans marche) : ce que suit la caméra, qui ne doit pas tressauter en glissant */
  doux(x, z) {
    const h = this.heightAt,
      a = Math.floor(x * 2),
      b = Math.floor(z * 2),
      u = x * 2 - a,
      v = z * 2 - b,
      p = h(a / 2, b / 2) || 0,
      q = h(a / 2 + 0.5, b / 2) || 0,
      r = h(a / 2, b / 2 + 0.5) || 0,
      s = h(a / 2 + 0.5, b / 2 + 0.5) || 0;
    return (p + (q - p) * u) * (1 - v) + (r + (s - r) * u) * v;
  }
  /** de près, on regarde des hommes debout sur le relief, pas le niveau zéro */
  lookY(x, z, d) {
    const k = sm(0.12, 0.7, this.near(d));
    if (k <= 0) return 0;
    let y = 0;
    if (this.heightAt) y = (this.doux(x, z) * 2 + this.doux(x - 0.7, z) + this.doux(x + 0.7, z) + this.doux(x, z - 0.7) + this.doux(x, z + 0.7)) / 6;
    return k * (Math.max(0, y) + 0.18);
  }
  /** inclinaison minimale pour que le regard passe au-dessus du relief */
  above(x, y, z, d, az, p) {
    if (!this.heightAt || p > 1.2) return p;
    const s = Math.sin(az),
      c = Math.cos(az),
      l = Math.cos(p) * d;
    let t = Math.tan(p);
    for (let i = 1; i <= 7; i++) {
      const q = (l * i) / 7,
        o = this.doux(x + s * q, z + c * q) + 0.12 + 0.4 * (i / 7);
      if (o - y > t * q) t = (o - y) / q;
    }
    return Math.min(1.25, Math.atan(t));
  }
  /** résout une pose dans o */
  pose(c, o = this.P) {
    let p, y, f;
    if (c.pitch !== undefined) {
      p = c.pitch;
      y = c.y || 0;
      f = c.fov || (this.land ? FOV.land : FOV.port);
    } else if (c === this._free) {
      // pose libre sans inclinaison (bancs d'essai) : regard au niveau zéro
      p = this.pitchFor(c.dist);
      y = 0;
      f = this.land ? FOV.land : FOV.port;
    } else {
      y = this.lookY(c.x, c.z, c.dist);
      p = this.pitchFor(c.dist);
      f = this.fovFor(c.dist);
      if (this.near(c.dist) > 0.02) p = this.above(c.x, y, c.z, c.dist, c.az, p);
      const e = this.off;
      if (c === this.cur && e.k) {
        y += e.y * e.k;
        p = clamp(p + e.p * e.k, 0.08, 1.4);
        f += e.f * e.k;
      }
    }
    const l = Math.cos(p) * c.dist;
    o.x = c.x + Math.sin(c.az) * l;
    o.y = y + Math.sin(p) * c.dist;
    o.z = c.z + Math.cos(c.az) * l;
    o.p = p;
    o.f = f;
    o.ty = y;
    return o;
  }
  /** pose la caméra de rendu */
  place(c = this.cur) {
    const f = this._free || c;
    const P = this.pose(f),
      K = this.kick;
    if (this._free && (K.x || K.z || K.k !== 1)) {
      P.x = f.x + K.x + (P.x - f.x) * K.k;
      P.y = P.ty + (P.y - P.ty) * K.k;
      P.z = f.z + K.z + (P.z - f.z) * K.k;
    }
    // doigt posé : aucune secousse ne fait trembler la carte que l'on tient
    const s = this.shake > 0 && !(this.held && !this._free) ? this.shake * 0.1 * Math.min(1, f.dist / 12) : 0,
      r = () => (s ? (Math.random() - 0.5) * s : 0),
      C = this.cam;
    C.position.set(P.x + r(), P.y + r(), P.z + r());
    C.lookAt(f.x + (this._free ? K.x : 0), P.ty, f.z + (this._free ? K.z : 0));
    if (f.roll) C.rotateZ(f.roll);
    this.lens(P.f, f.dist);
  }
  /** ouverture et plan proche : la profondeur garde sa finesse en vue d'ensemble, rien n'est coupé au ras du sol */
  lens(f, d) {
    const C = this.cam,
      n = clamp(d * 0.045, 0.08, 1);
    if (Math.abs(C.fov - f) < 0.002 && Math.abs(C.near / n - 1) < 0.08) return;
    C.fov = f;
    C.near = n;
    C.updateProjectionMatrix();
  }

  // ---------------------------------------------------------- cadrage
  /** points de repli quand la scène n'en donne pas : le rectangle de la carte */
  points() {
    if (this.area?.pts) return this.area.pts;
    const A = this.area || { x0: 0, x1: 10, z0: 0, z1: 18 };
    return [
      [A.x0 - 0.45, A.z0 - 0.9],
      [A.x1 + 0.45, A.z0 - 0.9],
      [A.x0 - 0.45, A.z1 + 0.7],
      [A.x1 + 0.45, A.z1 + 0.7]
    ].flatMap(([x, z]) => [x, 0, z]);
  }
  /** portes de la carte [x, z, dx, dz, ...] : là où chaque route y entre, et le sens de la marche */
  gates() {
    return this.area?.portes || [];
  }
  /**
   * Pose la plus proche qui montre tous les points dans la zone libre, et `n` rangs de la route avant les portes (un rang par demi-case), pour un cap
   * et une inclinaison donnés. Solution exacte : dans le repère de la caméra, chaque bord de la zone est un plan ; le point le plus en dehors de
   * chacun fixe le recul nécessaire.
   * Un seul sens de l'écran fixe ce recul. Dans l'autre il reste du vide : il va d'abord du côté des portes, pour que l'on voie l'ennemi arriver
   * sur trois cases de route au moins, sans descendre sous un cinquième de l'autre côté.
   */
  solve(p, az, i = this.insets, n = 0) {
    const P = this.points(),
      Av = this.area?.avant || [],
      sa = Math.sin(az),
      ca = Math.cos(az),
      sp = Math.sin(p),
      cp = Math.cos(p),
      ty = Math.tan(((this.land ? FOV.land : FOV.port) * Math.PI) / 360),
      tx = (ty * this.w) / this.h,
      a0 = (-1 + (2 * i.l) / this.w) * tx,
      a1 = (1 - (2 * i.r) / this.w) * tx,
      b0 = (-1 + (2 * i.b) / this.h) * ty,
      b1 = (1 - (2 * i.t) / this.h) * ty;
    let R = -1e9,
      L = 1e9,
      T = -1e9,
      B = 1e9;
    const point = (x, y, z) => {
      const r = x * ca - z * sa,
        u = -x * sa * sp + y * cp - z * ca * sp,
        f = -x * sa * cp - y * sp - z * ca * cp;
      R = Math.max(R, r - a1 * f);
      L = Math.min(L, r - a0 * f);
      T = Math.max(T, u - b1 * f);
      B = Math.min(B, u - b0 * f);
    };
    for (let k = 0; k < P.length; k += 3) point(P[k], P[k + 1], P[k + 2]);
    for (const A of Av) for (let k = 0; k < Math.min(A.length, n * 6); k += 3) point(A[k], A[k + 1], A[k + 2]);
    const f = Math.min((L - R) / (a1 - a0), (B - T) / (b1 - b0)),
      G = this.gates(),
      h = [0, 0, 0, 0]; // place voulue au-delà des portes : à droite, à gauche, en haut, en bas
    for (let k = 0; k < G.length; k += 4) {
      // la route avant la porte ; écran debout, un peu de champ au-dessus ou au-dessous d'une porte de côté
      for (const [d, e] of [
        [-ROAD, 0],
        [0, AIR],
        [0, -ROAD]
      ]) {
        if (e && this.land) continue;
        const x = G[k] + G[k + 2] * d - sa * e,
          z = G[k + 1] + G[k + 3] * d - ca * e,
          q = x * ca - z * sa,
          v = -(x * sa + z * ca) * sp,
          w = f + (x * sa + z * ca) * cp;
        if (!e) {
          h[0] = Math.max(h[0], q + a1 * w - (R + a1 * f));
          h[1] = Math.max(h[1], L + a0 * f - q - a0 * w);
        }
        if (e >= 0) h[2] = Math.max(h[2], v + b1 * w - (T + b1 * f));
        if (e <= 0) h[3] = Math.max(h[3], B + b0 * f - v - b0 * w);
      }
    }
    const r = R + a1 * f + share(L + a0 * f - R - a1 * f, h[0], h[1]),
      u = T + b1 * f + share(B + b0 * f - T - b1 * f, h[2], h[3]),
      cx = r * ca - u * sa * sp - f * sa * cp,
      cy = u * cp - f * sp,
      cz = -r * sa - u * ca * sp - f * ca * cp,
      dist = cy / sp;
    return { x: cx - sa * cp * dist, z: cz - ca * cp * dist, dist, az };
  }
  /** meilleure inclinaison : on ne se couche que si la hauteur de l'écran l'exige */
  best(i = this.insets) {
    const [hi, lo] = TILT[this.land ? 'land' : 'port'],
      az = this.land ? Math.PI / 2 : 0;
    let b = null;
    for (let k = 0; k <= 5; k++) {
      const p = hi + ((lo - hi) * k) / 5,
        c = this.solve(p, az, i, this.land ? ROAD * 2 : 0);
      c.p = p;
      c.n = this.land ? ROAD * 2 : 0;
      c.s = c.dist * (1 + 0.012 * k);
      if (!b || c.s < b.s) b = c;
    }
    // écran debout : autant de route avant les portes que possible, tant que la carte ne rapetisse guère (douze pour cent au plus, pour la première demi-case)
    if (!this.land)
      for (let n = ROAD * 2; n > 0; n--) {
        const c = this.solve(b.p, az, i, n);
        if (c.dist > b.dist * (n < 2 ? 1.12 : n < 3 ? 1.08 : 1.05)) continue;
        Object.assign(b, c, { n });
        break;
      }
    return b;
  }
  /** combien de points à montrer passent sous les cadres B de l'interface, ou à moins de dix points d'eux, pour un cadrage c trouvé par best */
  sous(c, B) {
    const o = {},
      A = this.area || {},
      q = { ...c, pitch: c.p, y: 0 };
    let n = 0;
    for (const P of [A.pts || [], ...(A.avant || [])])
      for (let k = 0; k < P.length; k += 3) {
        this.vers(P[k], P[k + 1], P[k + 2], q, o);
        for (const b of B) if (o.x > b.left - PRES && o.x < b.right + PRES && o.y > b.top - PRES && o.y < b.bottom) n++;
      }
    return n;
  }
  /**
   * Cadre toute la carte dans la zone libre de l'écran ; en paysage la caméra regarde la carte de côté. garde : la vue du moment ne bouge pas (seule
   * la vue d'ensemble, où ramène le bouton Recentrer, est recalculée).
   */
  fit(garde = false) {
    this.land = this.w > this.h * 1.05;
    this.cam.aspect = this.w / this.h;
    const { p, s, n, ...c } = this.best(),
      neuf = !this.home || this.fw !== this.w || this.fh !== this.h;
    this.fw = this.w;
    this.fh = this.h;
    this.tilt = p;
    this.fitDist = c.dist;
    this.home = c;
    const F = this.centre(c);
    this.foyer.x = F.x;
    this.foyer.z = F.z;
    if (!garde) {
      this.ecart = null;
      this.user = false;
      Object.assign(this.goal, c);
      this.fige(neuf);
    }
    this.cam.near = 0; // force la mise à jour de la projection
    this.place();
  }
  /** arrête élan et ressorts ; saut : la vue affichée prend tout de suite la pose voulue */
  fige(saut) {
    const S = this.S,
      c = this.cur;
    this.vx = this.vz = this.vd = 0;
    this.elan = false;
    if (!saut) return;
    S.x = S.z = S.d = S.a = 0;
    Object.assign(c, this.goal);
    this.off.k = this.off.v = 0;
    this.soft = false;
  }
  /** retour à la vue d'ensemble */
  reset() {
    if (!this.home) return;
    Object.assign(this.goal, this.home);
    this.goal.az = this.cur.az + turn(this.home.az - this.cur.az);
    this.user = false;
    this.ecart = null;
    this.fige();
    this.ease = 5.5;
  }
  /** la vue montre-t-elle toute la carte ? */
  get whole() {
    return !this._free && this.goal.dist > this.fitDist * 0.96;
  }
  /** la vue du joueur n'est plus la vue d'ensemble (bouton Recentrer) */
  get moved() {
    const h = this.home,
      g = this.ecart || this.goal;
    return !!h && (g.dist < h.dist * 0.985 || Math.abs(g.x - h.x) + Math.abs(g.z - h.z) > 0.45);
  }
  /** la vue bouge encore : à redessiner, même en pause */
  get moving() {
    return !this._free && (this.held || this.elan || this.vole || this.off.k > 0);
  }
  /** ce que regarde le joueur, à retrouver après un changement d'écran ; null en vue d'ensemble. À lire avant de changer la taille */
  regard() {
    const g = this.ecart || this.goal;
    if (!this.moved) return null;
    const F = this.centre(g);
    return { x: F.x, z: F.z, px: this.taille(g.dist) };
  }
  /** points par case au centre, à cette distance */
  taille(d) {
    return this.h / (2 * Math.tan((this.fovFor(d) * Math.PI) / 360) * d);
  }
  /** retrouve un regard : même endroit au centre de la zone libre, même grandeur si le nouveau cadrage le permet */
  revoir(q) {
    const g = this.goal;
    let d = this.fitDist;
    for (let i = 0; i < 6; i++) d = clamp((d * this.taille(d)) / q.px, NEAR, this.fitDist);
    Object.assign(g, this.home, { dist: d });
    this.vise(q.x, q.z);
    this.clamp();
    this.user = true;
    this.fige(true);
    this.place();
  }
  /** amène un point du sol au centre de la zone libre */
  vise(x, z, y = 0) {
    const g = this.goal,
      i = this.insets;
    for (let n = 0; n < 5; n++) {
      const b = this.plane((i.l + this.w - i.r) / 2, (i.t + this.h - i.b) / 2, g, y, this.hit2);
      if (!b) break;
      g.x += x - b.x;
      g.z += z - b.z;
      if (Math.abs(x - b.x) + Math.abs(z - b.z) < 1e-3) break;
    }
  }
  /** la caméra de combat rend la main : la vue normale reprend au même endroit, puis revient en douceur à son cap et à son inclinaison */
  rejoin() {
    const f = this._free,
      c = this.cur,
      g = this.goal,
      o = this.off,
      P = this.pose(f, this.Q);
    Object.assign(c, { x: f.x, z: f.z, dist: f.dist, az: f.az });
    this.fige();
    Object.assign(this.S, { x: 0, z: 0, d: 0, a: 0 });
    this.ecart = null;
    if (f.pitch === undefined) return;
    const { p, ty, f: v } = P;
    o.k = o.v = 0;
    const n = this.pose(c, this.Q);
    o.y = ty - n.ty;
    o.p = p - n.p;
    o.f = v - n.f;
    o.k = 1;
    Object.assign(g, { x: f.x, z: f.z, dist: clamp(f.dist, NEAR, this.fitDist), az: c.az + turn((this.land ? Math.PI / 2 : 0) - c.az) });
    this.clamp();
    this.ease = 3.6;
    this.soft = this.user = true;
  }

  // ---------------------------------------------------------- gestes
  /** point du sol (niveau zéro) au centre de la zone libre, pour la pose c */
  centre(c) {
    const i = this.insets;
    return this.plane((i.l + this.w - i.r) / 2, (i.t + this.h - i.b) / 2, c, 0, this.hit) || Object.assign(this.hit, { x: c.x, z: c.z });
  }
  /** où ce centre peut aller, à la distance d : largement autour de la vue d'ensemble, partout et un peu au-delà des bords dès qu'on a zoomé */
  bornes(d) {
    const u = clamp((1 - d / this.fitDist) / 0.33, 0, 1),
      F = this.foyer,
      L = this.lim,
      [a, b] = LARGE,
      m = HORS;
    L.x0 = Math.min(F.x - a, 0) * (1 - u) - m * u;
    L.x1 = Math.max(F.x + a, 10) * (1 - u) + (10 + m) * u;
    L.z0 = (F.z - b) * (1 - u) - m * u;
    L.z1 = (F.z + b) * (1 - u) + (18 + m) * u;
    return L;
  }
  /** ramène d'un coup la pose voulue dans ses bornes */
  clamp() {
    const g = this.goal;
    g.dist = clamp(g.dist, NEAR, this.fitDist);
    const F = this.centre(g),
      L = this.bornes(g.dist);
    g.x += clamp(F.x, L.x0, L.x1) - F.x;
    g.z += clamp(F.z, L.z0, L.z1) - F.z;
  }
  /** déplace la pose c pour que le point tenu soit sous (x, y) à l'écran */
  tenir(c, x, y) {
    const A = this.A,
      m = 1 + c.dist * 0.5;
    if (!A.ok) return;
    for (let i = 0; i < 6; i++) {
      const b = this.plane(x, y, c, A.y, this.hit2);
      if (!b) break;
      const dx = clamp(A.x - b.x, -m, m),
        dz = clamp(A.z - b.z, -m, m);
      c.x += dx;
      c.z += dz;
      if (Math.abs(dx) + Math.abs(dz) < 4e-4) break;
    }
  }
  /** un doigt se pose, ou le nombre de doigts change : tout s'arrête et le point du sol sous (x, y) est retenu */
  prise(x, y) {
    const c = this.cur,
      g = this.goal,
      M = this.M,
      a = this.avant;
    if (!this.held) Object.assign(a, { x: g.x, z: g.z, dist: g.dist, az: g.az, user: this.user, ecart: this.ecart, ease: this.ease });
    this.held = true;
    this.fige();
    Object.assign(this.S, { x: 0, z: 0, d: 0, a: 0 });
    this.A.ok = !!this.pick(x, y, c, this.A);
    if (!this.soft && !this.off.k) {
      // un coup de canon pousse la vue de quelques pour cent : le doigt ne garde pas cet écart
      const d = Math.abs(Math.log(c.dist / g.dist)) < 0.035 ? g.dist : c.dist;
      Object.assign(g, c, { dist: d });
      this.tenir(g, x, y);
    }
    M.x = x;
    M.y = y;
    M.k = 1;
    M.rx = M.ry = 0;
    // vue saisie au-delà d'une borne, pendant son retour : la résistance reprend au même point
    const F = this.centre(g),
      L = this.bornes(g.dist),
      d = Math.log(clamp(g.dist, NEAR, this.fitDist));
    M.ex = F.x - clamp(F.x, L.x0, L.x1);
    M.ex = tendu(M.ex, 3) - M.ex;
    M.ez = F.z - clamp(F.z, L.z0, L.z1);
    M.ez = tendu(M.ez, 3) - M.ez;
    M.d = d + tendu(Math.log(g.dist) - d, 0.16);
  }
  /**
   * Le doigt, ou le milieu des deux doigts, est en (x, y) ; k : éloignement multiplié par k depuis la prise. (rx, ry) : retard laissé par le seuil
   * de tremblement, que la vue rattrape en un dixième de seconde.
   */
  suit(x, y, k = 1, rx = 0, ry = 0) {
    const M = this.M;
    M.x = x;
    M.y = y;
    M.k = k;
    if (rx || ry) {
      M.rx = rx;
      M.ry = ry;
    }
    this.user = true;
    this.ecart = null;
    this.tire();
    if (this.soft || this.off.k) return;
    this.place(); // tout de suite : la scène trie hommes et décor d'après la caméra avant l'image
    this.cam.updateMatrixWorld();
  }
  /** pose tenue par le doigt, bornes comprises */
  tire() {
    const g = this.goal,
      M = this.M,
      l = M.d + Math.log(M.k),
      b = clamp(l, Math.log(NEAR), Math.log(this.fitDist)),
      x = M.x + M.rx,
      y = M.y + M.ry;
    g.dist = Math.exp(b + bande(l - b, 0.16));
    this.tenir(g, x, y);
    const F = this.centre(g),
      L = this.bornes(g.dist),
      ox = F.x + M.ex - clamp(F.x + M.ex, L.x0, L.x1),
      oz = F.z + M.ez - clamp(F.z + M.ez, L.z0, L.z1);
    if (ox || M.ex) g.x += M.ex + bande(ox, 3) - ox;
    if (oz || M.ez) g.z += M.ez + bande(oz, 3) - oz;
    if (!this.soft && !this.off.k) Object.assign(this.cur, g);
  }
  /** le doigt quitte l'écran à (vx, vy) points par seconde ; vd : vitesse du zoom (logarithme de l'éloignement par seconde) */
  lache(vx = 0, vy = 0, vd = 0) {
    const M = this.M,
      g = this.goal;
    if (!this.held) return;
    this.held = false;
    M.rx = M.ry = 0;
    this.vd = clamp(vd, -4, 4);
    if ((vx || vy) && this.A.ok) {
      const t = 0.016,
        a = this.plane(M.x, M.y, g, this.A.y, this.hit),
        b = this.plane(M.x + vx * t, M.y + vy * t, g, this.A.y, this.hit2),
        m = g.dist * 3.2;
      if (a && b) {
        const k = Math.min(1, m / (Math.hypot(a.x - b.x, a.z - b.z) / t || 1)) / t;
        this.vx = (a.x - b.x) * k;
        this.vz = (a.z - b.z) * k;
      }
    }
    this.elan = true;
  }
  /** simple toucher : la vue reprend ce qu'elle faisait avant que le doigt se pose */
  annule() {
    const { user, ecart, ease, ...p } = this.avant;
    if (!this.held) return;
    this.lache();
    if (this.soft || this.off.k) return;
    Object.assign(this.goal, p);
    this.user = user;
    this.ecart = ecart;
    this.ease = ease || 11;
  }
  /** un seul mouvement, sans élan : le point du sol sous (ox, oy) vient sous (nx, ny), l'éloignement étant multiplié par k */
  grab(ox, oy, nx, ny, k = 1) {
    const h = this.held;
    this.prise(ox, oy);
    this.suit(nx, ny, k);
    this.held = h;
    this.elan = !h;
  }
  zoomAt(k, sx, sy) {
    this.grab(sx, sy, sx, sy, k);
  }
  /** double appui : le point touché vient au milieu de la zone libre, d'assez près pour voir les hommes */
  zoomTo(sx, sy, a = this.pick(sx, sy), d = Math.max(NEAR * 1.6, this.fitDist * 0.36)) {
    const g = this.goal;
    if (!a) return;
    const { x, y, z } = a;
    this.fige();
    Object.assign(g, { x, z, dist: d });
    this.vise(x, z, y);
    this.clamp();
    this.user = true;
    this.ecart = null;
    this.ease = 5.5;
  }
  /** décale la vue de (dx, dy) points autour de (x, y), sans zoomer, le temps d'un panneau ; `rends` la remet où le joueur l'avait laissée */
  decale(dx, dy, x = this.w / 2, y = this.h / 2) {
    const g = this.goal,
      b = this.ecart || { ...g },
      A = this.A;
    Object.assign(g, b);
    this.fige();
    A.ok = !!this.plane(x, y, g, 0, A);
    this.tenir(g, x + dx, y + dy);
    this.ecart = b;
    this.ease = 6;
  }
  /** fait défiler la vue de (dx, dy) points, tout de suite : un doigt porte une tour ou une frappe près d'un bord */
  pousse(dx, dy) {
    const g = this.goal,
      A = this.A,
      x = this.w / 2,
      y = this.h / 2;
    if (this.soft || this.off.k) return;
    this.fige();
    A.ok = !!this.plane(x, y, g, 0, A);
    this.tenir(g, x + dx, y + dy);
    Object.assign(this.cur, g);
    this.dirty = true;
  }
  rends() {
    if (!this.ecart) return;
    Object.assign(this.goal, this.ecart);
    this.ecart = null;
    this.ease = 6;
  }

  // ---------------------------------------------------------- visée
  /** rayon de l'écran vers le monde pour la pose c : direction dans this.v, origine dans Q */
  aim(sx, sy, c) {
    const o = this.pose(c, this.Q),
      ty = Math.tan((o.f * Math.PI) / 360),
      a = ((sx / this.w) * 2 - 1) * ty * (this.w / this.h),
      b = (1 - (sy / this.h) * 2) * ty,
      sa = Math.sin(c.az),
      ca = Math.cos(c.az),
      sp = Math.sin(o.p),
      cp = Math.cos(o.p);
    this.v.set(a * ca - b * sa * sp - sa * cp, b * cp - sp, -a * sa - b * ca * sp - ca * cp);
    return o;
  }
  /** intersection avec le plan horizontal de hauteur y ; null au-dessus de l'horizon */
  plane(sx, sy, c, y, out) {
    const o = this.aim(sx, sy, c),
      v = this.v;
    if (v.y > -0.03) return null;
    const t = (y - o.y) / v.y;
    out.x = o.x + v.x * t;
    out.y = y;
    out.z = o.z + v.z * t;
    return out;
  }
  /** point du sol sous l'écran ; from : pose autre que celle affichée ; relief compris */
  pick(sx, sy, from, out = { x: 0, y: 0, z: 0 }) {
    const c = from || this._free || this.cur,
      a = this.plane(sx, sy, c, 0, out),
      h = this.heightAt;
    if (!a || !h) return a;
    const o = this.Q,
      v = this.v,
      flat = Math.hypot(v.x, v.z),
      step = Math.min(0.12 / Math.max(0.02, flat), 0.12 / -v.y);
    let t0 = Math.max(0, (Math.min(4, o.y) - o.y) / v.y),
      t = t0;
    const end = (-0.5 - o.y) / v.y,
      sous = q => o.y + v.y * q <= Math.max(-0.1, h(o.x + v.x * q, o.z + v.z * q) || 0);
    while (t < end && !sous(t)) {
      t0 = t;
      t += step;
    }
    for (let i = 0; i < 7; i++) {
      const m = (t0 + t) / 2;
      sous(m) ? (t = m) : (t0 = m);
    }
    out.x = o.x + v.x * t;
    out.y = o.y + v.y * t;
    out.z = o.z + v.z * t;
    return out;
  }
  toScreen(x, y, z, o = {}) {
    this.v.set(x, y, z).project(this.cam);
    o.x = (this.v.x * 0.5 + 0.5) * this.w;
    o.y = (-this.v.y * 0.5 + 0.5) * this.h;
    o.on = this.v.z < 1 && Math.abs(this.v.x) < 1.1 && Math.abs(this.v.y) < 1.1;
    return o;
  }
  /** place à l'écran d'un point pour une autre pose que celle affichée (vue en route vers sa cible) */
  vers(x, y, z, c = this.goal, o = {}) {
    const q = this.pose(c, this.Q),
      ty = Math.tan((q.f * Math.PI) / 360),
      sa = Math.sin(c.az),
      ca = Math.cos(c.az),
      sp = Math.sin(q.p),
      cp = Math.cos(q.p),
      dx = x - q.x,
      dy = y - q.y,
      dz = z - q.z,
      f = Math.max(0.05, -dx * sa * cp - dy * sp - dz * ca * cp),
      r = dx * ca - dz * sa,
      u = -dx * sa * sp + dy * cp - dz * ca * sp;
    o.x = (r / (f * ty * (this.w / this.h)) + 1) * 0.5 * this.w;
    o.y = (1 - u / (f * ty)) * 0.5 * this.h;
    o.f = f; // profondeur : 0,05 pour un point derrière l'objectif
    return o;
  }
  /** taille d'une case à l'écran, en points, autour d'un point */
  scaleAt(x, y, z) {
    const c = this.cam.position;
    return this.h / (2 * Math.tan((this.cam.fov * Math.PI) / 360) * Math.max(0.5, Math.hypot(x - c.x, y - c.y, z - c.z)));
  }

  // ---------------------------------------------------------- mouvement
  /** met tout de suite la vue à la place imposée : la scène trie hommes, servants et détails d'après elle avant l'image, même à un changement de plan */
  settle() {
    const f = this._free,
      c = this.cur;
    if (f) {
      c.x = this.lx = f.x;
      c.z = this.lz = f.z;
      c.dist = this.ld = f.dist;
      c.az = f.az;
    }
    this.place();
    this.cam.updateMatrixWorld();
  }
  /** élan au lâcher et retour dans les bornes : la vue affichée avance avec la vue voulue, sans retard ni à-coup */
  glisse(dt) {
    const g = this.goal,
      c = this.cur,
      { x, z, dist } = g,
      l = Math.log(dist),
      b = clamp(l, Math.log(NEAR), Math.log(this.fitDist));
    let vif = false;
    if (l !== b || this.vd) {
      let n;
      if (l !== b) {
        n = amorti(l - b, this.vd, 13, dt);
        this.vd = V;
        if (Math.abs(n) < 5e-4 && Math.abs(V) < 0.01) n = this.vd = 0;
        n += b;
      } else {
        const f = Math.exp(-dt * FROTZ);
        n = l + (this.vd * (1 - f)) / FROTZ; // course exacte, la même à 20 et à 60 images par seconde
        this.vd *= f;
        if (Math.abs(this.vd) < 0.03) this.vd = 0;
      }
      g.dist = n === b ? Math.exp(b) : Math.exp(n);
      this.tenir(g, this.M.x, this.M.y);
      c.dist *= g.dist / dist;
      vif = n !== b || !!this.vd;
    }
    const F = this.centre(g),
      L = this.bornes(g.dist),
      // un reste d'arrondi n'est pas un dépassement : il laisserait la vue « en mouvement » pour toujours, et l'écran redessiné sans fin en pause
      hors = (v, a, b) => (Math.abs((v -= clamp(v, a, b))) < 1e-6 ? 0 : v),
      ox = hors(F.x, L.x0, L.x1),
      oz = hors(F.z, L.z0, L.z1),
      k = Math.exp(-dt * FROT);
    if (ox) {
      const n = amorti(ox, this.vx, 11, dt);
      this.vx = V;
      g.x += (Math.abs(n) < 2e-3 && Math.abs(V) < 0.02 ? ((this.vx = 0), 0) : n) - ox;
    } else {
      g.x += (this.vx * (1 - k)) / FROT;
      this.vx *= k;
    }
    if (oz) {
      const n = amorti(oz, this.vz, 11, dt);
      this.vz = V;
      g.z += (Math.abs(n) < 2e-3 && Math.abs(V) < 0.02 ? ((this.vz = 0), 0) : n) - oz;
    } else {
      g.z += (this.vz * (1 - k)) / FROT;
      this.vz *= k;
    }
    if (!ox && !oz && Math.hypot(this.vx, this.vz) < g.dist * 0.02) this.vx = this.vz = 0; // moins d'un demi-point par image
    c.x += g.x - x;
    c.z += g.z - z;
    this.elan = vif || !!(this.vx || this.vz || ox || oz);
  }
  move(dt) {
    const c = this.cur,
      g = this.goal,
      f = this._free,
      K = this.kick;
    if (f) {
      // la scène a poussé la pose courante (secousses) : la caméra de combat en reçoit une part, vite amortie
      const e = f.pitch === undefined ? 0 : Math.exp(-dt * 9),
        keep = (v, a, b, m) => (Number.isFinite(v) && Math.abs(v - m) > 1e-4 ? clamp(v, a, b) : m);
      K.x = keep((K.x + c.x - this.lx) * e, -0.25, 0.25, 0);
      K.z = keep((K.z + c.z - this.lz) * e, -0.25, 0.25, 0);
      K.k = keep(1 + (K.k * (c.dist / this.ld) - 1) * e, 0.94, 1.03, 1);
      c.x = this.lx = f.x;
      c.z = this.lz = f.z;
      c.dist = this.ld = f.dist;
      c.az = f.az;
    } else {
      const S = this.S,
        o = this.off,
        M = this.M,
        w = this.ease * 2,
        fin = !this.soft && !o.k;
      this.lx = this.lz = this.ld = NaN;
      K.x = K.z = 0;
      K.k = 1;
      if (this.held) {
        if (M.rx || M.ry) {
          const e = Math.exp(-dt * 22);
          M.rx = Math.abs(M.rx) < 0.05 ? 0 : M.rx * e;
          M.ry = Math.abs(M.ry) < 0.05 ? 0 : M.ry * e;
          this.tire();
        }
      } else if (this.elan && !this.ecart) this.glisse(dt);
      if (this.held && fin) {
        Object.assign(c, g); // secousses comprises : la carte est tenue
        this.ease = 11;
        this.vole = false;
      } else {
        let e = c.x - g.x;
        c.x = g.x + amorti(e, S.x, w, dt);
        S.x = V;
        e = c.z - g.z;
        c.z = g.z + amorti(e, S.z, w, dt);
        S.z = V;
        e = Math.log(c.dist / g.dist);
        const n = amorti(e, S.d, w, dt);
        c.dist = g.dist * Math.exp(n);
        S.d = V;
        e = amorti(c.az - g.az, S.a, w, dt);
        c.az = g.az + e;
        S.a = V;
        if (this.soft && Math.abs(e) < 0.02) this.soft = false;
        if (o.k) {
          o.k = amorti(o.k, o.v, w, dt);
          o.v = V;
          if (o.k < 0.004) o.k = o.v = 0;
        }
        if (this.held) this.tenir(c, M.x + M.rx, M.y + M.ry); // vue saisie pendant son retour : le point touché reste sous le doigt
        this.vole = Math.abs(n) > 1e-3 || (Math.abs(c.x - g.x) + Math.abs(c.z - g.z)) / g.dist > 4e-4 || Math.abs(e) > 1e-3;
        if (!this.vole && !this.soft && !o.k) this.ease = 11;
      }
    }
    this.shake = Math.max(0, this.shake - dt * 2.6 * (1 + this.shake));
    this.place();
  }
}
