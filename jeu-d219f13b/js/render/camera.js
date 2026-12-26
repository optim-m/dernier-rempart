// Caméra : cadrage exact de la carte, zoom de plus en plus rasant, gestes qui tiennent le sol sous le doigt, visée au sol sur le relief.
// Rien ici ne touche au rendu : tout se vérifie sans navigateur (tests/interface.test.mjs, tools/e2e/cadrage.mjs).
//
// Une pose est { x, z, dist, az } : point regardé, distance, cap. L'inclinaison, la hauteur du point regardé et l'ouverture s'en déduisent
// (pitchFor, lookY, fovFor). Une pose libre (caméra du titre, caméra de combat) peut les imposer : { ..., pitch, y, fov }.
import * as THREE from '../../vendor/three.min.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v),
  sm = (a, b, x) => {
    x = clamp((x - a) / (b - a), 0, 1);
    return x * x * (3 - 2 * x);
  },
  /** partage d'un vide v entre deux bords qui réclament a et b : moitié-moitié, sauf si un seul en a besoin (quatre cinquièmes au plus) */
  share = (v, a, b) => (a > v / 2 && b <= v / 2 ? Math.min(a, v * 0.8) : b > v / 2 && a <= v / 2 ? Math.max(v - b, v * 0.2) : v / 2),
  turn = a => a - Math.round(a / 6.283185307) * 6.283185307; // angle ramené entre -π et π

/** gros plan : distance la plus courte (cases) et inclinaison au plus près */
export const NEAR = 4.5,
  LOW = 0.45;
/** cases de route à montrer avant l'entrée des ennemis si l'écran a de la place ; écran debout, champ au-dessus d'une entrée haute : le titre de vague en couvre deux */
const ROAD = 3,
  AIR = 4.5;
/** inclinaison de la vue d'ensemble : [au plus haut, au plus bas], choisie pour que la carte paraisse la plus grande possible */
const TILT = { port: [0.9, 0.84], land: [0.8, 0.76] },
  FOV = { port: 34, land: 26 };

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
    this.area = null; // points à montrer : { pts: [x, y, z, ...] } (voir main.js)
    this.insets = { t: 60, b: 120, l: 0, r: 0 };
    this.user = false; // le joueur a déplacé la vue
    this.held = false; // doigt posé : la vue suit sans retard
    this.soft = false; // la vue revient au cap normal après la caméra de combat : en douceur, même doigt posé
    this.ease = 11; // vitesse de rapprochement hors geste
    this.vx = this.vy = 0; // élan au lâcher (points par seconde)
    this.shake = 0;
    this._free = null;
    this.kick = { x: 0, z: 0, k: 1 }; // secousses reçues par une pose libre
    this.off = { y: 0, p: 0, f: 0 }; // écarts laissés par la caméra de combat, qui se résorbent
    this.P = { x: 0, y: 0, z: 0, p: 0.9, f: FOV.port, ty: 0 }; // pose résolue : position, inclinaison, ouverture, hauteur regardée
    this.Q = { ...this.P };
    this.hit = { x: 0, y: 0, z: 0 };
    this.hit2 = { x: 0, y: 0, z: 0 };
    this.v = new THREE.Vector3();
    this._height = null;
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

  // ---------------------------------------------------------- pose
  /** 0 en vue d'ensemble, 1 au plus près */
  near(d) {
    return clamp(Math.log(this.fitDist / d) / Math.log(Math.max(1.2, this.fitDist / NEAR)), 0, 1);
  }
  pitchFor(d) {
    return this.tilt + (LOW - this.tilt) * Math.pow(this.near(d), 1.15);
  }
  /** l'ouverture gagne quelques degrés de près : la profondeur du champ de bataille se sent */
  fovFor(d) {
    const n = this.near(d);
    return (this.land ? FOV.land : FOV.port) + (this.land ? 8 : 9) * n * n;
  }
  /** de près, on regarde des hommes debout sur le relief, pas le niveau zéro */
  lookY(x, z, d) {
    const k = sm(0.12, 0.7, this.near(d)),
      h = this.heightAt;
    if (k <= 0) return 0;
    let y = 0;
    if (h) y = (h(x, z) * 2 + h(x - 0.7, z) + h(x + 0.7, z) + h(x, z - 0.7) + h(x, z + 0.7)) / 6;
    return k * (Math.max(0, y) + 0.18);
  }
  /** inclinaison minimale pour que le regard passe au-dessus du relief */
  above(x, y, z, d, az, p) {
    const h = this.heightAt;
    if (!h || p > 1.2) return p;
    const s = Math.sin(az),
      c = Math.cos(az),
      l = Math.cos(p) * d;
    let t = Math.tan(p);
    for (let i = 1; i <= 7; i++) {
      const q = (l * i) / 7,
        o = h(x + s * q, z + c * q) + 0.12 + 0.4 * (i / 7);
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
      if (c === this.cur) {
        y += this.off.y;
        p = clamp(p + this.off.p, 0.08, 1.4);
        f += this.off.f;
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
    const s = this.shake > 0 ? this.shake * 0.1 * Math.min(1, f.dist / 12) : 0,
      r = () => (s ? (Math.random() - 0.5) * s : 0),
      C = this.cam;
    C.position.set(P.x + r(), P.y + r(), P.z + r());
    C.lookAt(f.x + K.x, P.ty, f.z + K.z);
    if (f.roll) C.rotateZ(f.roll);
    this.lens(P.f, f.dist);
  }
  /** ouverture et plan proche : la profondeur garde sa finesse en vue d'ensemble, rien n'est coupé au ras du sol */
  lens(f, d) {
    const C = this.cam,
      n = clamp(d * 0.045, 0.08, 1);
    if (Math.abs(C.fov - f) < 0.01 && Math.abs(C.near / n - 1) < 0.08) return;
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
  /**
   * Portes de la carte [x, z, dx, dz, ...] : là où chaque route y entre, et le sens de la marche. La zone (ui/zone.js) borde chaque route de deux
   * points tous les 0,3 case, de son entrée au QG : une route commence là où la précédente vient de l'atteindre.
   */
  gates() {
    const P = this.area?.pts;
    if (!P) return [];
    if (this.gate?.P === P) return this.gate.L;
    const Q = [],
      L = [];
    for (let k = 0; k < P.length - 5; k += 6) {
      const x = P[k] - P[k + 3],
        z = P[k + 2] - P[k + 5],
        l = Math.hypot(x, z);
      if (P[k + 1] || P[k + 4] || l < 1.1 || l > 1.4) break; // les cases et le QG viennent ensuite
      Q.push([(P[k] + P[k + 3]) / 2, (P[k + 2] + P[k + 5]) / 2, z / l, -x / l]);
    }
    const n = P.length,
      hx = P[n - 12] + 1, // les quatre derniers points sont les coins du QG
      hz = P[n - 10] - 0.9;
    Q.forEach((q, i) => {
      const p = Q[i - 1];
      if (!p || (Math.hypot(p[0] - hx, p[1] - hz) < 2 && Math.hypot(p[0] - q[0], p[1] - q[1]) > 0.6)) L.push(...q);
    });
    this.gate = { P, L };
    return L;
  }
  /**
   * Pose la plus proche qui montre tous les points dans la zone libre, pour un cap et une inclinaison donnés. Solution exacte : dans le repère de
   * la caméra, chaque bord de la zone est un plan ; le point le plus en dehors de chacun fixe le recul nécessaire.
   * Un seul sens de l'écran fixe ce recul. Dans l'autre il reste du vide : il va d'abord du côté des portes, pour que l'on voie l'ennemi arriver
   * sur trois cases de route au moins, sans descendre sous un cinquième de l'autre côté.
   */
  solve(p, az, i = this.insets) {
    const P = this.points(),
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
    for (let k = 0; k < P.length; k += 3) {
      const x = P[k],
        y = P[k + 1],
        z = P[k + 2],
        r = x * ca - z * sa,
        u = -x * sa * sp + y * cp - z * ca * sp,
        f = -x * sa * cp - y * sp - z * ca * cp;
      R = Math.max(R, r - a1 * f);
      L = Math.min(L, r - a0 * f);
      T = Math.max(T, u - b1 * f);
      B = Math.min(B, u - b0 * f);
    }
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
        c = this.solve(p, az, i);
      c.p = p;
      c.s = c.dist * (1 + 0.012 * k);
      if (!b || c.s < b.s) b = c;
    }
    return b;
  }
  /** cadre toute la carte dans la zone libre de l'écran ; en paysage la caméra regarde la carte de côté */
  fit() {
    this.land = this.w > this.h * 1.05;
    this.cam.aspect = this.w / this.h;
    const { p, s, ...c } = this.best();
    this.tilt = p;
    this.fitDist = c.dist;
    this.home = c;
    Object.assign(this.goal, c);
    if (!this.user) {
      Object.assign(this.cur, c);
      this.off.y = this.off.p = this.off.f = 0;
    }
    this.user = false;
    this.cam.near = 0; // force la mise à jour de la projection
    this.place();
  }
  reset() {
    if (!this.home) return;
    Object.assign(this.goal, this.home);
    this.goal.az = this.cur.az + turn(this.home.az - this.cur.az);
    this.user = false;
    this.vx = this.vy = 0;
    this.ease = 7;
  }
  /** la vue montre-t-elle toute la carte ? */
  get whole() {
    return !this._free && this.goal.dist > this.fitDist * 0.96;
  }
  /** la caméra de combat rend la main : la vue normale reprend au même endroit, puis revient en douceur à son cap et à son inclinaison */
  rejoin() {
    const f = this._free,
      c = this.cur,
      g = this.goal,
      P = this.pose(f, this.Q);
    Object.assign(c, { x: f.x, z: f.z, dist: f.dist, az: f.az });
    if (f.pitch === undefined) return;
    const { p, ty, f: v } = P;
    this.off.y = this.off.p = this.off.f = 0;
    const n = this.pose(c, this.Q);
    this.off.y = ty - n.ty;
    this.off.p = p - n.p;
    this.off.f = v - n.f;
    Object.assign(g, { x: f.x, z: f.z, dist: clamp(f.dist, NEAR, this.fitDist), az: c.az + turn((this.land ? Math.PI / 2 : 0) - c.az) });
    this.clamp();
    this.ease = 4;
    this.soft = true;
  }

  // ---------------------------------------------------------- gestes
  /**
   * Le point du sol qui était sous (ox, oy) vient sous (nx, ny), l'éloignement étant multiplié par k : glisser et pincer tiennent le terrain
   * sous les doigts, perspective et relief compris.
   */
  grab(ox, oy, nx, ny, k = 1) {
    const g = this.goal,
      a = this.pick(ox, oy, g, this.hit);
    g.dist = clamp(g.dist * k, NEAR, this.fitDist * 1.04);
    if (a) {
      const m = 0.6 + g.dist * 0.35;
      for (let i = 0; i < 3; i++) {
        const b = this.plane(nx, ny, g, a.y, this.hit2);
        if (!b) break;
        g.x += clamp(a.x - b.x, -m, m);
        g.z += clamp(a.z - b.z, -m, m);
      }
    }
    this.clamp();
    this.user = true;
  }
  zoomAt(k, sx, sy) {
    this.grab(sx, sy, sx, sy, k);
  }
  pan(dx, dy) {
    const x = this.w / 2,
      y = (this.insets.t + this.h - this.insets.b) / 2;
    this.grab(x, y, x + dx, y + dy);
  }
  /** double appui : le point touché vient au milieu de la zone libre, d'assez près pour voir les hommes */
  zoomTo(sx, sy, d = Math.min(9, this.fitDist * 0.42)) {
    const g = this.goal,
      a = this.pick(sx, sy, g, this.hit),
      i = this.insets;
    if (!a) return;
    const x = a.x,
      z = a.z;
    Object.assign(g, { x, z, dist: d });
    // le point touché n'est pas au centre de l'écran mais au centre de ce que l'interface laisse libre
    for (let n = 0; n < 3; n++) {
      const b = this.plane((i.l + this.w - i.r) / 2, (i.t + this.h - i.b) / 2, g, a.y, this.hit2);
      if (!b) break;
      g.x += x - b.x;
      g.z += z - b.z;
    }
    this.clamp();
    this.user = true;
    this.ease = 7;
    this.vx = this.vy = 0;
  }
  fling(vx, vy) {
    this.vx = vx;
    this.vy = vy;
  }
  /** la vue d'ensemble ne se déplace presque pas ; de près, toute la carte est accessible */
  clamp() {
    const g = this.goal,
      m = this.home || g,
      t = clamp(g.dist / this.fitDist, 0, 1),
      u = 1 - t * t,
      e = 0.9 * t;
    g.x = clamp(g.x, m.x * (1 - u) + 0.4 * u - e, m.x * (1 - u) + 9.6 * u + e);
    g.z = clamp(g.z, m.z * (1 - u) + 0.2 * u - e, m.z * (1 - u) + 18 * u + e);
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
      this.lx = this.lz = this.ld = NaN;
      K.x = K.z = 0;
      K.k = 1;
      if (this.held && !this.soft) this.ease = 11;
      else if (this.vx || this.vy) {
        this.pan(this.vx * dt, this.vy * dt);
        const e = Math.exp(-dt * 4.5);
        this.vx *= e;
        this.vy *= e;
        if (Math.hypot(this.vx, this.vy) < 12) this.vx = this.vy = 0;
      } else if (g.dist > this.fitDist) g.dist += (this.fitDist - g.dist) * (1 - Math.exp(-dt * 6));
      const k = 1 - Math.exp(-dt * (this.held && !this.soft ? 26 : this.ease)),
        o = this.off;
      c.x += (g.x - c.x) * k;
      c.z += (g.z - c.z) * k;
      c.dist += (g.dist - c.dist) * k;
      c.az += (g.az - c.az) * k;
      if (this.soft && Math.abs(g.az - c.az) < 0.06) this.soft = false;
      if (!this.soft && this.ease < 11 && Math.abs(g.dist - c.dist) < 0.004 * g.dist && Math.abs(g.x - c.x) + Math.abs(g.z - c.z) < 0.03)
        this.ease = 11;
      if (o.y || o.p || o.f) {
        const e = Math.exp(-dt * this.ease);
        o.y *= e;
        o.p *= e;
        o.f *= e;
        if (Math.abs(o.p) + Math.abs(o.y) + Math.abs(o.f) * 0.05 < 1e-3) o.y = o.p = o.f = 0;
      }
    }
    this.shake = Math.max(0, this.shake - dt * 2.6 * (1 + this.shake));
    this.place();
  }
}
