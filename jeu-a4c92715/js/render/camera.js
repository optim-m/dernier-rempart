// Caméra : cadrage exact de la carte, gestes qui tiennent le sol sous le doigt, visée au sol sur le relief.
// Rien ici ne touche au rendu : tout se vérifie sans navigateur (tests/gestes.test.mjs, tools/e2e/cadrage.mjs).
//
// La carte est une feuille de papier : `prise` retient le point du sol touché, `suit` le remet exactement sous le doigt, `lache` laisse au plus un
// court élan. Une borne arrête la vue net, et le point tenu est repris : le doigt qui revient la fait repartir aussitôt. Rien d'autre ne la déplace,
// sauf un `vole` demandé (Recentrer, arrivée sur la carte, panneau sur la tour choisie, sortie de la caméra de combat) : un seul mouvement, d'une
// durée connue, qui s'arrête dès qu'un doigt se pose.
//
// Une pose est { x, z, dist, az } : point regardé au niveau zéro, distance, cap. L'inclinaison ne dépend que de la distance, l'ouverture est fixe :
// déplacer la vue est une pure translation, quel que soit le relief. Une pose libre (titre, caméra de combat) impose le reste : { ..., pitch, y, fov }.
import * as THREE from '../../vendor/three.min.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v),
  /** partage d'un vide v entre deux bords qui réclament a et b : moitié-moitié, sauf si un seul en a besoin (quatre cinquièmes au plus) */
  share = (v, a, b) => (a > v / 2 && b <= v / 2 ? Math.min(a, v * 0.8) : b > v / 2 && a <= v / 2 ? Math.max(v - b, v * 0.2) : v / 2),
  turn = a => a - Math.round(a / 6.283185307) * 6.283185307, // angle ramené entre -π et π
  /** part du chemin qui reste à l'instant u (0 à 1) d'un vol : départ et arrivée sans à-coup */
  reste = u => (u >= 1 ? 0 : 1 - u * u * u * (10 - u * (15 - 6 * u)));

/** gros plan : distance la plus courte (cases) et inclinaison au plus près. Sur les cinquante cartes, aucun relief ne vient devant l'objectif (cadrage.mjs) */
export const NEAR = 5.4,
  LOW = 0.76;
/** cases de route à montrer avant l'entrée des ennemis si l'écran a de la place ; écran debout, champ au-dessus d'une entrée haute : le titre de vague en couvre deux */
const ROAD = 3,
  AIR = 4.5;
/** inclinaison de la vue d'ensemble : [au plus haut, au plus bas], choisie pour que la carte paraisse la plus grande possible ; de côté, presque un plan */
const TILT = { port: [0.9, 0.84], land: [1.08, 0.86] },
  FOV = { port: 34, land: 24 };
/** course du centre de l'écran : cases autour de la vue d'ensemble (petit et grand côté de la carte), puis au-delà des bords une fois zoomé d'un tiers */
const LARGE = [4.2, 6],
  HORS = 1.5,
  PRES = 10; // écart (points) à garder entre une case et un bouton posé sur la carte : le doigt ne prend pas l'un pour l'autre
const FROT = 6; // frottement de l'élan (par seconde) : 1 000 points par seconde au lâcher font glisser la vue de 165 points

export class View {
  constructor() {
    this.cam = new THREE.PerspectiveCamera(FOV.port, 1, 0.5, 140);
    this.w = 390;
    this.h = 844;
    this.land = false;
    this.tilt = 0.9;
    this.fitDist = 30;
    this.goal = { x: 5, z: 9, dist: 30, az: 0 }; // pose voulue
    this.cur = { x: 5, z: 9, dist: 30, az: 0 }; // pose affichée : la même, sauf pendant un vol
    this.home = null;
    this.foyer = { x: 5, z: 9 }; // point du sol au centre de la zone libre, en vue d'ensemble
    this.area = null; // points à montrer : { pts: [x, y, z, ...], avant, portes } (ui/zone.js)
    this.insets = { t: 60, b: 120, l: 0, r: 0 };
    this.user = false; // le joueur a déplacé la vue
    this.held = false; // un doigt tient la carte
    this.A = { x: 0, y: 0, z: 0, ok: false }; // point du sol tenu
    this.M = { x: 0, y: 0, k: 1, d: 30, ex: 0, ez: 0 }; // doigt : place, éloignement demandé, distance à la prise, vue déjà hors bornes de tant
    this.elan = false;
    this.course = { x: 0, z: 0, kx: FROT, kz: FROT }; // cet élan : vitesses (cases par seconde) et frottements
    this.vol = { t: 0, T: 0 }; // vol : temps écoulé et durée ; T = 0 : aucun
    this.off = { y: 0, p: 0, f: 0, on: false }; // écarts laissés par la caméra de combat, qui se résorbent pendant le vol
    this._free = null;
    this.shake = 0; // secousses : la caméra de combat seule les reçoit
    this.kick = { x: 0, z: 0, k: 1 };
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
  /** ouverture (degrés), la même à toutes les distances */
  get fov() {
    return this.land ? FOV.land : FOV.port;
  }
  /** 0 en vue d'ensemble, 1 au plus près */
  near(d) {
    return clamp(Math.log(this.fitDist / d) / Math.log(Math.max(1.2, this.fitDist / NEAR)), 0, 1);
  }
  /** l'inclinaison baisse d'un pas égal à chaque doublement de la taille : aucun basculement en pinçant */
  pitchFor(d) {
    return this.tilt + (LOW - this.tilt) * this.near(d);
  }
  /** relief adouci (maille d'une demi-case, sans marche), pour la caméra de combat */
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
  /** caméra de combat : inclinaison minimale pour que le regard passe au-dessus du relief */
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
    const e = this.off;
    let p = c.pitch,
      y = c.y || 0,
      f = c.fov || this.fov;
    if (p === undefined) {
      p = this.pitchFor(c.dist);
      if (e.on && c === this.cur) {
        y += e.y;
        p = clamp(p + e.p, 0.08, 1.4);
        f += e.f;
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
    const f = this._free || c,
      P = this.pose(f),
      K = this.kick,
      C = this.cam;
    if (this._free) {
      // caméra de combat : coups reçus et tremblement
      const s = this.shake > 0 ? this.shake * 0.1 * Math.min(1, f.dist / 12) : 0,
        r = () => (s ? (Math.random() - 0.5) * s : 0);
      C.position.set(f.x + K.x + (P.x - f.x) * K.k + r(), P.ty + (P.y - P.ty) * K.k + r(), f.z + K.z + (P.z - f.z) * K.k + r());
      C.lookAt(f.x + K.x, P.ty, f.z + K.z);
      if (f.roll) C.rotateZ(f.roll);
    } else {
      C.position.set(P.x, P.y, P.z);
      C.lookAt(f.x, P.ty, f.z);
    }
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
      ty = Math.tan((this.fov * Math.PI) / 360),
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
      this.user = false;
      Object.assign(this.goal, c);
      if (neuf || !this.vol.T || this.off.on) this.fige();
    }
    this.cam.near = 0; // force la mise à jour de la projection
    this.place();
  }
  /** la vue s'arrête net sur la pose voulue */
  fige() {
    this.vol.T = 0;
    this.elan = this.held = this.off.on = false;
    Object.assign(this.cur, this.goal);
  }
  /** la vue affichée rejoint la pose voulue en `s` secondes, d'un seul mouvement ; un doigt posé l'arrête */
  vole(s) {
    this.vol.T = s;
    this.vol.t = 0;
    this.elan = this.held = false;
  }
  /** retour à la vue d'ensemble */
  reset() {
    if (!this.home) return;
    Object.assign(this.goal, this.home);
    this.user = false;
    this.vole(0.45);
  }
  /** la vue montre-t-elle toute la carte ? */
  get whole() {
    return !this._free && this.goal.dist > this.fitDist * 0.96;
  }
  /** la vue n'est plus la vue d'ensemble (bouton Recentrer) */
  get moved() {
    const h = this.home,
      g = this.goal;
    return !!h && (g.dist < h.dist * 0.985 || Math.abs(g.x - h.x) + Math.abs(g.z - h.z) > 0.45);
  }
  /** la vue bouge, ou un doigt la tient : à redessiner, même en pause */
  get moving() {
    return !this._free && (this.held || this.elan || this.vol.T > 0);
  }
  /** ce que regarde le joueur, à retrouver après un changement d'écran ; null en vue d'ensemble. À lire avant de changer la taille */
  regard() {
    if (!this.moved) return null;
    const F = this.centre(this.goal);
    return { x: F.x, z: F.z, px: this.taille(this.goal.dist) };
  }
  /** points par case au centre, à cette distance */
  taille(d) {
    return this.h / (2 * Math.tan((this.fov * Math.PI) / 360) * d);
  }
  /** retrouve un regard : même endroit au centre de la zone libre, même grandeur si le nouveau cadrage le permet */
  revoir(q) {
    Object.assign(this.goal, this.home, { dist: clamp(this.taille(1) / q.px, NEAR, this.fitDist) });
    this.vise(q.x, q.z);
    this.clamp();
    this.user = true;
    this.fige();
    this.place();
  }
  /** amène un point du sol au centre de la zone libre */
  vise(x, z, y = 0) {
    const g = this.goal,
      i = this.insets,
      b = this.plane((i.l + this.w - i.r) / 2, (i.t + this.h - i.b) / 2, g, y, this.hit2);
    if (!b) return;
    g.x += x - b.x;
    g.z += z - b.z;
  }
  /** la caméra de combat rend la main : la vue normale reprend au même endroit, puis se redresse d'un seul mouvement */
  rejoin() {
    const f = this._free,
      c = this.cur,
      g = this.goal,
      o = this.off,
      az = this.home ? this.home.az : 0,
      { p, ty, f: v } = this.pose(f, this.Q);
    this.shake = this.kick.x = this.kick.z = 0;
    this.kick.k = 1;
    o.on = false;
    Object.assign(c, { x: f.x, z: f.z, dist: f.dist, az: az + turn(f.az - az) });
    Object.assign(g, { x: f.x, z: f.z, dist: f.dist, az });
    this.clamp();
    this.user = true;
    if (f.pitch === undefined) return this.fige();
    const n = this.pose(c, this.Q);
    o.y = ty - n.ty;
    o.p = p - n.p;
    o.f = v - n.f;
    o.on = true;
    this.vole(0.55);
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
    this.M.ex = this.M.ez = 0;
    this.borne(g);
  }
  /** note de combien la pose c est déjà hors de ses bornes */
  hors(c) {
    const M = this.M,
      F = this.centre(c),
      L = this.bornes(c.dist);
    M.ex = F.x - clamp(F.x, L.x0, L.x1);
    M.ez = F.z - clamp(F.z, L.z0, L.z1);
  }
  /**
   * Bornes fermes : la vue s'arrête, axe par axe ; vrai si elle a été arrêtée. Une vue que le jeu a posée hors de ses bornes (tour montrée à côté de
   * son panneau) n'est pas ramenée d'un coup : elle peut seulement ne pas s'éloigner davantage (ex, ez : ce dépassement, qui ne fait que diminuer).
   */
  borne(g) {
    const M = this.M,
      F = this.centre(g),
      L = this.bornes(g.dist),
      x = clamp(F.x, L.x0 + Math.min(0, M.ex), L.x1 + Math.max(0, M.ex)),
      z = clamp(F.z, L.z0 + Math.min(0, M.ez), L.z1 + Math.max(0, M.ez)),
      dx = x - F.x,
      dz = z - F.z;
    M.ex = x - clamp(x, L.x0, L.x1);
    M.ez = z - clamp(z, L.z0, L.z1);
    if (!dx && !dz) return false;
    g.x += dx;
    g.z += dz;
    return true;
  }
  /** déplace la pose c pour que le point tenu soit sous le doigt */
  tenir(c) {
    const A = this.A,
      b = A.ok && this.plane(this.M.x, this.M.y, c, A.y, this.hit2);
    if (!b) return;
    c.x += A.x - b.x;
    c.z += A.z - b.z;
  }
  /** un doigt se pose, ou le nombre de doigts change : la vue s'arrête où elle est et le point du sol sous (x, y) est retenu */
  prise(x, y) {
    const M = this.M,
      A = this.A,
      c = this.cur,
      droite = !this.off.on;
    this.held = true;
    this.elan = false;
    if (droite) this.vol.T = 0;
    M.x = x;
    M.y = y;
    M.k = 1;
    A.ok = !!this.pick(x, y, c, A);
    if (droite) this.hors(c);
    else {
      // vue qui se redresse après la caméra de combat : elle continue, le point touché sous le doigt, sauf s'il l'entraînait loin de ce qu'on regardait
      const g = this.goal,
        { x, z } = g;
      this.tenir(g);
      M.ex = M.ez = 0;
      if (this.borne(g) || Math.hypot(g.x - x, g.z - z) > g.dist * 0.2) {
        A.ok = false;
        g.x = x;
        g.z = z;
      }
    }
    M.d = (droite ? c : this.goal).dist;
  }
  /** le doigt, ou le milieu des deux doigts, est en (x, y) ; k : éloignement multiplié par k depuis la prise */
  suit(x, y, k = 1) {
    const M = this.M,
      g = this.goal,
      A = this.A;
    if (!this.held || (x === M.x && y === M.y && k === M.k)) return;
    M.x = x;
    M.y = y;
    M.k = k;
    this.user = true;
    if (!this.off.on) Object.assign(g, this.cur);
    // borne de zoom : la référence recule avec les doigts, qui repartent sans zone morte
    const d = clamp(M.d * k, NEAR, this.fitDist);
    if (d !== M.d * k) M.d = d / k;
    this.cur.dist *= d / g.dist;
    g.dist = d;
    this.tenir(g);
    if (this.borne(g) && A.ok) this.plane(x, y, g, A.y, A); // arrêtée : le point qui est maintenant sous le doigt devient le point tenu
    if (!this.off.on) Object.assign(this.cur, g);
  }
  /** le doigt quitte l'écran à (vx, vy) points par seconde : court élan, chaque axe freinant juste assez pour s'éteindre au plus tard à sa borne */
  lache(vx = 0, vy = 0) {
    const M = this.M,
      g = this.goal,
      c = this.cur,
      E = this.course,
      t = 0.01;
    if (!this.held) return;
    this.held = false;
    if (this.off.on) return;
    if (c.x !== g.x || c.z !== g.z || c.dist !== g.dist) return this.vole(0.4); // simple toucher pendant un vol : il reprend
    if ((!vx && !vy) || !this.A.ok) return;
    const a = this.plane(M.x, M.y, g, this.A.y, this.hit),
      b = this.plane(M.x + vx * t, M.y + vy * t, g, this.A.y, this.hit2);
    if (!a || !b) return;
    const k = Math.min(1, (g.dist * 3.2 * t) / (Math.hypot(a.x - b.x, a.z - b.z) || 1)) / t; // trois écrans par seconde au plus
    E.x = (a.x - b.x) * k;
    E.z = (a.z - b.z) * k;
    const F = this.centre(g),
      L = this.bornes(g.dist),
      frein = (v, r) => (v * r > 0 ? Math.max(FROT, v / r) : 0);
    E.kx = frein(E.x, (E.x > 0 ? L.x1 : L.x0) - F.x);
    E.kz = frein(E.z, (E.z > 0 ? L.z1 : L.z0) - F.z);
    if (!E.kx) E.x = 0;
    if (!E.kz) E.z = 0;
    this.elan = !!(E.x || E.z);
  }
  /** avance l'élan de dt secondes : course exacte, la même à 20 et à 60 images par seconde */
  glisse(dt) {
    const E = this.course,
      g = this.goal;
    if (!this.elan || !(dt > 0)) return;
    const f = Math.exp(-E.kx * dt),
      h = Math.exp(-E.kz * dt);
    if (E.x) g.x += (E.x * (1 - f)) / E.kx;
    if (E.z) g.z += (E.z * (1 - h)) / E.kz;
    E.x *= f;
    E.z *= h;
    Object.assign(this.cur, g);
    if (Math.hypot(E.x, E.z) * this.taille(g.dist) < 6) this.elan = false; // un dixième de point par image : l'œil n'y voit plus rien
  }
  /** un seul mouvement, sans élan : le point du sol sous (ox, oy) vient sous (nx, ny), l'éloignement étant multiplié par k */
  grab(ox, oy, nx, ny, k = 1) {
    const h = this.held;
    this.prise(ox, oy);
    this.suit(nx, ny, k);
    this.held = h;
  }
  zoomAt(k, sx, sy) {
    this.grab(sx, sy, sx, sy, k);
  }
  /** décale la vue de (dx, dy) points autour de (x, y), sans zoomer, d'un seul mouvement doux */
  decale(dx, dy, x = this.w / 2, y = this.h / 2) {
    const g = this.goal,
      a = this.plane(x, y, g, 0, this.hit),
      b = this.plane(x + dx, y + dy, g, 0, this.hit2);
    if (!a || !b) return;
    g.x += a.x - b.x;
    g.z += a.z - b.z;
    this.user = true;
    this.vole(0.35);
  }
  /** fait défiler la vue de (dx, dy) points, tout de suite : un doigt porte une tour ou une frappe près d'un bord */
  pousse(dx, dy) {
    const c = this.cur,
      x = this.w / 2,
      y = this.h / 2;
    if (this.off.on || this.held) return;
    this.vol.T = 0;
    this.elan = false;
    this.hors(c);
    const a = this.plane(x, y, c, 0, this.hit),
      b = this.plane(x + dx, y + dy, c, 0, this.hit2);
    if (!a || !b) return;
    c.x += a.x - b.x;
    c.z += a.z - b.z;
    this.borne(c);
    Object.assign(this.goal, c);
    this.user = this.dirty = true;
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
      c.x = f.x;
      c.z = f.z;
      c.dist = f.dist;
      c.az = f.az;
    }
    this.place();
    this.cam.updateMatrixWorld();
  }
  /** coup reçu par la caméra de combat : poussée de (x, z) cases, avancée d'une part k de sa distance ; amorti en un dixième de seconde */
  heurte(x, z, k) {
    const K = this.kick;
    if (!this._free || this._free.pitch === undefined) return;
    K.x = clamp(K.x + x, -0.25, 0.25);
    K.z = clamp(K.z + z, -0.25, 0.25);
    K.k = clamp(K.k * (1 - k), 0.94, 1.03);
  }
  /** avance le vol en cours : l'écart entre vue affichée et vue voulue fond jusqu'à zéro */
  avance(dt) {
    const c = this.cur,
      g = this.goal,
      o = this.off,
      V = this.vol,
      a = reste(V.t / V.T);
    V.t += dt;
    const k = reste(V.t / V.T) / (a || 1);
    if (!k) {
      V.T = 0;
      o.on = false;
      Object.assign(c, g);
      if (this.held && !this.A.ok) this.A.ok = !!this.pick(this.M.x, this.M.y, c, this.A);
      return;
    }
    // la place suit le zoom : un point de l'écran reste fixe, la vue ne balaie pas la carte en chemin
    const d = g.dist * Math.pow(c.dist / g.dist, k),
      m = Math.abs(c.dist / g.dist - 1) > 1e-3 ? (d - g.dist) / (c.dist - g.dist) : k;
    c.dist = d;
    c.az = g.az + (c.az - g.az) * k;
    c.x = g.x + (c.x - g.x) * m;
    c.z = g.z + (c.z - g.z) * m;
    o.y *= k;
    o.p *= k;
    o.f *= k;
    if (this.held) this.tenir(c);
  }
  /** à chaque image : vol en cours, ou caméra imposée et ses secousses. Les doigts et l'élan sont appliqués avant, par ui/input.js */
  move(dt) {
    const K = this.kick;
    if (this._free) {
      const c = this.cur,
        f = this._free,
        e = Math.exp(-dt * 9);
      c.x = f.x;
      c.z = f.z;
      c.dist = f.dist;
      c.az = f.az;
      K.x *= e;
      K.z *= e;
      K.k = 1 + (K.k - 1) * e;
      this.shake = Math.max(0, this.shake - dt * 2.6 * (1 + this.shake));
    } else if (this.vol.T) this.avance(dt);
    this.place();
  }
}
