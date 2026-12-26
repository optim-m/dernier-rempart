// Caméra de combat : au ras du champ de bataille, elle filme d'elle-même l'endroit où il va y avoir le plus de morts dans les secondes qui viennent.
// Chaque plan dure de 4 à 9 secondes. Avant de couper, des dizaines de places sont essayées sur une bataille prolongée de quelques secondes : la
// meilleure montre le plus d'ennemis sous le feu, sans décor, engin ni colonne de fumée devant l'objectif (voir cost).
// Elle ne pilote que engine.free ; un toucher la coupe et la vue normale reprend au même endroit (voir camera.js, rejoin).

const R = (a, b) => a + Math.random() * (b - a),
  clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

/** chaleur d'une explosion */
const HEAT = {
  gun25: 0.25,
  gau8: 0.5,
  gun40: 0.9,
  shell: 0.9,
  missile: 1.6,
  arty: 2.4,
  rocket: 2.2,
  gun105: 4,
  bomb: 5,
  tactical: 9,
  cruise: 9
};
/** coups lourds que l'on va cadrer avant qu'ils tombent : distance de la caméra */
const HEAVY = { arty: 7.4, rocket: 8.4, bomb: 9.6, tactical: 10.5, cruise: 11 };
/** préférence entre les sortes de plan : sans elle, la vue de dos, qui montre le plus de monde, reviendrait sans cesse */
const GOUT = { dos: 0.5, sol: -0.9, travelling: -0.6, face: -0.3, masse: -0.5, epaule: 0.3 };
/** grille des obstacles du décor : maille, origine et étendue (cases) */
const M = 0.25,
  X0 = -7,
  Z0 = -9,
  NX = 96,
  NZ = 144;
const NEAR = 2.1, // rayon d'un groupe filmé (cases)
  FAR = 9, // au-delà de cette distance au sujet, un ennemi ne compte pas dans le choix du plan
  N = 48, // ennemis suivis par l'essai des plans
  SPAN = 6; // durée prévue par cet essai (s)
/** rayons lancés à travers l'image pour mesurer ce qui la bouche */
const COLS = [-0.8, -0.4, 0, 0.4, 0.8],
  ROWS = [-0.88, -0.5, -0.12, 0.26, 0.62];

export class Combat {
  constructor(g) {
    this.g = g;
    this.on = false;
    this.top = new Float32Array(NX * NZ); // hauteur du décor
    this.sol = new Float32Array(NX * NZ).fill(NaN); // hauteur du sol, relevée à la demande
    this.pose = { x: 5, z: 9, dist: 6, az: 0, pitch: 0.35, y: 0.3, fov: 46, roll: 0, clear: true };
    this.try = { ...this.pose };
    this.end = { ...this.pose };
    this.blobs = Array.from({ length: 40 }, () => ({ x: 0, z: 0, w: 0, t: -99 }));
    this.nb = 0;
    this.dead = Array.from({ length: 64 }, () => ({ x: 0, z: 0, w: 0, t: -99 })); // derniers morts : on meurt souvent au même endroit
    this.nd = 0;
    this.pyres = Array.from({ length: 20 }, () => ({ x: 0, z: 0, r: 0, t: -999 })); // engins détruits : ils brûlent et fument longtemps
    this.np = 0;
    this.hits = Array.from({ length: 32 }, () => ({ x: 0, z: 0, w: 0, r: 0, t: 0, k: '' })); // coups en vol
    this.nh = 0;
    this.veils = Array.from({ length: 48 }, () => ({ x: 0, z: 0, y: 0, h: 0, r: 0, a: 0 })); // colonnes de fumée
    this.nv = 0;
    this.bands = new Float32Array(12);
    this.heat = new Float32Array(1024); // valeur de chaque ennemi pour la caméra
    // ennemis autour du sujet, aujourd'hui, à mi-plan et en fin de plan
    this.C = {
      n: 0,
      x: new Float32Array(N * 3),
      z: new Float32Array(N * 3),
      y: new Float32Array(N),
      w: new Float32Array(N),
      r: new Float32Array(N),
      ref: 1,
      ds: new Float32Array(6)
    };
    // sujet : position brute, puis deux lissages en série (la caméra n'a jamais d'à-coup), cap moyen, hauteur (aéronefs)
    this.S = { x: 5, z: 9, ax: 5, az: 9, bx: 5, bz: 9, h: 0, dx: 0, dz: 1, n: 0, key: null };
    this.best = { x: 5, z: 9, score: 0, e: null };
    this.F = { x: 0, y: 0, z: 0, fx: 0, fy: 0, fz: 0, rx: 1, rz: 0, ux: 0, uy: 1, uz: 0, tx: 1, ty: 1, u: 0, v: 0, p: 0, w0: 0, w1: 1 }; // optique de la pose étudiée
    this.grave = null;
    this.q = { x: 0, z: 0, dx: 0, dz: 0 };
    this.shot = null;
    this.t = 0;
  }
  get land() {
    return this.g.engine.land;
  }

  // ---------------------------------------------------- mise en route
  start(focus) {
    const g = this.g;
    if (this.on || !g.active) return;
    this.on = true;
    this.t = this.dry = this.jam = this.mask = this.hold = 0;
    this.look = 0.3;
    this.job = null;
    this.calm = 0; // temps écoulé depuis le dernier plan d'impact
    this.last = this.last2 = '';
    this.az2 = 99;
    this.want = this.shot = null;
    this.bump = false;
    this.fresh();
    this.scan();
    this.feel();
    const S = this.S,
      q = focus || this.seek();
    S.key = focus ? null : q.e;
    S.x = S.ax = S.bx = q.x;
    S.z = S.az = S.bz = q.z;
    S.h = 0;
    this.next(focus);
    this.think(4);
    this.take();
    this.step(0, 0);
  }
  /** nouvelle carte : on oublie le relief et les morts de la précédente */
  fresh() {
    const m = this.g.W.map;
    if (this.map === m) return;
    this.map = m;
    this.sol.fill(NaN);
    this.dug = 0;
    this.grave = null;
    for (const p of this.pyres) p.t = -999;
    for (const L of [this.blobs, this.dead]) for (const b of L) b.t = -999; // l'heure de la partie précédente n'a plus de sens
  }
  /** relève d'avance n mailles du sol, un peu à chaque pas de la partie : tout est prêt quand la caméra s'ouvre */
  dig(n) {
    const h = this.g.engine.heightAt;
    for (; h && n > 0 && this.dug < NX * NZ; n--, this.dug++)
      this.land0(X0 + ((this.dug % NX) + 0.5) * M, Z0 + (Math.floor(this.dug / NX) + 0.5) * M);
  }
  stop() {
    if (!this.on) return;
    this.on = false;
    this.shot = this.job = null;
    this.g.engine.free = null;
  }

  // ---------------------------------------------------- action
  /** évènement de la partie : tout ce qui explose ou tombe chauffe l'endroit ; une frappe ou un boss appelle un plan */
  see(ev) {
    if (this.dugT !== this.g.W.t) {
      this.dugT = this.g.W.t;
      this.fresh();
      this.dig(24);
    }
    let x = ev.x,
      z = ev.z,
      w = 0,
      call = null;
    switch (ev.t) {
      case 'kill': {
        const e = ev.e;
        x = e.rx ?? e.x;
        z = e.rz ?? e.z;
        w = e.E.boss ? 14 : e.E.soldier ? 0.8 : 3;
        if (e.E.boss) call = { x, z, dist: 8.5, pri: 3 };
        if (!e.E.soldier && !(e.E.fly && e.E.r < 0.3)) {
          const p = this.pyres[this.np++ % this.pyres.length];
          p.x = x;
          p.z = z;
          p.r = e.E.r;
          p.t = this.g.W.t;
        }
        const D = this.dead[this.nd++ % this.dead.length];
        D.x = x;
        D.z = z;
        D.w = e.E.soldier ? 1 : 2.5;
        D.t = this.g.W.t;
        // là où l'on meurt le plus : entre deux vagues, la caméra y revient
        const G = this.grave || (this.grave = { x, z });
        G.x += (x - G.x) * 0.06;
        G.z += (z - G.z) * 0.06;
        break;
      }
      case 'boom':
        w = HEAT[ev.k] || 1;
        break;
      case 'salvo':
        w = 4;
        break;
      case 'mine':
        w = 1.5;
        break;
      case 'strike':
      case 'a10':
        w = 9;
        call = { x, z, dist: ev.t === 'a10' ? 9 : 10, dx: ev.dx, dz: ev.dz, pri: 4, dur: 6 };
        break;
      case 'cruise':
        w = 9;
        call = { x, z, dist: 11, pri: 4, dur: 6 };
        break;
      case 'ac130':
        x = ev.g.x;
        z = ev.g.z;
        w = 6;
        call = { x, z, dist: 9, pri: 3, dur: 7, g: ev.g };
        break;
      case 'bossfire':
        x = ev.e.rx ?? ev.e.x;
        z = ev.e.rz ?? ev.e.z;
        w = 5;
        break;
      case 'towerOff':
        x = ev.tower.x;
        z = ev.tower.z;
        w = 3;
        break;
      case 'leak': {
        const h = this.g.W.map.hq;
        x = h.x;
        z = h.z;
        w = ev.e.E.soldier ? 1 : 3;
        break;
      }
      case 'lost': {
        const h = this.g.W.map.hq;
        call = { x: h.x, z: h.z, dist: 7.5, pri: 9, dur: 9 };
        break;
      }
    }
    if (w && Number.isFinite(x)) {
      const b = this.blobs[this.nb++ % this.blobs.length];
      b.x = x;
      b.z = z;
      b.w = w;
      b.t = this.g.W.t; // heure de la partie : elle avance aussi quand la caméra de combat est coupée
    }
    if (call && this.on && (!this.shot || this.shot.pri < call.pri || this.shot.age > 3.5)) this.want = call;
  }
  /** âge d'un évènement en secondes de jeu ; ceux d'une partie précédente ne comptent plus */
  age(b) {
    const a = this.g.W.t - b.t;
    return a < 0 ? 999 : a;
  }
  /** un ralenti commence : si le coup énorme qui le vaut tombe hors du plan, la caméra va le cadrer */
  punch() {
    let b = null;
    for (const q of this.blobs) if (this.age(q) < 0.6 && q.w >= 2 && (!b || q.w > b.w)) b = q;
    if (b && !this.want && this.shot.age > 1 && !this.frames(this.pose, b.x, b.z)) this.want = { x: b.x, z: b.z, dist: 8.5, pri: 2, dur: 5 };
  }
  /** un ennemi que les règles montrent au joueur */
  plain(e) {
    return !e.dead && !e.gone && !e.hid && (e.vis || e.reveal > 0);
  }
  /**
   * État de la bataille : coups en vol, fumées, et valeur de chaque ennemi. Un ennemi vaut son poids fois le danger qui pèse sur lui : tours qui
   * l'ont à portée, obus qui arrivent, balles déjà reçues. Avant d'être engagé (voir World.framed), il ne vaut que s'il va l'être bientôt.
   */
  feel() {
    const W = this.g.W,
      E = W.enemies,
      T = W.t,
      H = this.hits,
      add = (x, z, w, r, t, k) => {
        if (this.nh >= H.length) return;
        const h = H[this.nh++];
        h.x = x;
        h.z = z;
        h.w = w;
        h.r = r;
        h.t = t;
        h.k = k;
      };
    this.nh = 0;
    for (const s of W.strikes) if (s.kind !== 'disable') add(s.x, s.z, HEAT[s.kind] || 1, s.r || 1, s.t, s.kind);
    for (const p of W.proj) if (p.tf) add(p.tx, p.tz, HEAT[p.k] || 1, p.splash || 0.8, p.tf - p.t, p.k);
    if (this.heat.length < E.length) this.heat = new Float32Array(E.length * 2);
    for (let i = 0; i < E.length; i++) {
      const e = E[i],
        D = e.E;
      if (!this.plain(e)) {
        this.heat[i] = 0;
        continue;
      }
      let d = 0.12,
        k = 1;
      if (W.framed && !W.framed(e)) {
        const l = D.fly ? 0 : W.map.paths[e.path].seen + W.front - e.s; // course qu'il lui reste jusqu'au feu
        k = l > 6 ? 0.15 : l > 3 ? 0.45 : 0.8;
      }
      for (const t of W.towers) {
        const s = t.s;
        if (t.off > 0 || s.kind === 'support' || (D.fly ? !s.air : !s.ground)) continue;
        const x = e.x - t.x,
          z = e.z - t.z,
          l = x * x + z * z,
          r = s.range + 0.6;
        if (l < r * r) d += (0.05 + t.invested / 9000) * (t.target === e ? 4 : 1);
      }
      d *= k;
      if (T - e.hit < 1.3) d += 0.9;
      for (let j = 0; j < this.nh; j++) {
        const h = H[j],
          l = (e.x - h.x) ** 2 + (e.z - h.z) ** 2,
          r = h.r + 0.5;
        if (l < r * r) d += h.w * 0.3 * (1 - l / (r * r));
      }
      this.heat[i] = (D.boss ? 12 : D.soldier ? 0.8 : 1.2 + D.r * 4) * Math.min(3.5, d);
    }
    this.smoke();
  }
  /** engins détruits encore sur le terrain : place, rayon, âge */
  wrecks(f) {
    const L = this.g.stage.units?.veh?.wrecks;
    if (L) {
      for (const w of L) if (w.mode !== 'air' && !(w.E.fly && w.E.r < 0.3)) f(w.x, w.z, w.E.r, w.t);
    } else for (const p of this.pyres) if (this.age(p) < 80) f(p.x, p.z, p.r, this.age(p));
  }
  /** colonnes de fumée noire et poussières fraîches : jamais entre l'objectif et le sujet */
  smoke() {
    const V = this.veils,
      add = (x, z, r, h, a) => {
        if (this.nv >= V.length) return;
        const v = V[this.nv++];
        v.x = x;
        v.z = z;
        v.r = r;
        v.y = this.land0(x, z);
        v.h = h;
        v.a = a;
      };
    this.nv = 0;
    this.wrecks((x, z, r, a) => a < 80 && add(x + 0.25, z, 0.3 + r * 0.6, 3.2, a < 30 ? 0.9 : 0.9 - (a - 30) / 65));
    // foyers du décor : épaves et arbres en feu
    const B = this.g.stage.wx?.blaze,
      G = B?.meshes?.[0]?.geometry,
      m = G?.userData.m,
      b = G?.attributes.b,
      l = G?.attributes.l;
    if (m && b && l) {
      const T = B.meshes[0].material.uniforms.T.value;
      for (let i = 0; i < B.top; i++) {
        const x = b.getX(i * m),
          z = b.getZ(i * m),
          s = b.getW(i * m);
        if (l.getY(i * m) > T && x > X0 && x < 17 && z > Z0 && z < 27) add(x + 0.25, z, 0.35 + 0.45 * s, 2.6, 0.7);
      }
    }
    for (const q of this.blobs) {
      const a = this.age(q);
      if (a < 5 && q.w > 0.8)
        add(q.x, q.z, 0.45 + Math.min(5, q.w) * 0.22, 1 + Math.min(5, q.w) * 0.35, (1 - a / 5) * Math.min(1, 0.35 + q.w * 0.12));
    }
  }
  /** endroit le plus chaud : là où il va y avoir le plus de morts ; le sujet en cours garde l'avantage */
  seek() {
    const E = this.g.W.enemies,
      H = this.heat,
      n = E.length,
      st = Math.max(1, Math.ceil(n / 32)),
      B = this.best,
      S = this.S;
    B.score = 0;
    B.e = null;
    for (let i = 0; i < n; i += st) {
      const e = E[i];
      if (H[i] <= 0) continue;
      let s = 0,
        x = 0,
        z = 0,
        m = 0;
      for (let j = 0; j < n; j++) {
        if (H[j] <= 0) continue;
        const q = E[j],
          d = (q.x - e.x) ** 2 + (q.z - e.z) ** 2;
        if (d > NEAR * NEAR) continue;
        const w = H[j] * (1 - d / 5.5);
        s += w;
        m += w;
        x += q.x * w;
        z += q.z * w;
      }
      for (const b of this.blobs) {
        const a = this.age(b),
          d = (b.x - e.x) ** 2 + (b.z - e.z) ** 2;
        if (a < 2.5 && d < 5) s += Math.min(b.w, 5) * (1 - a / 2.5) * (1 - d / 5.5) * 0.5;
      }
      for (const b of this.dead) {
        const a = this.age(b),
          d = (b.x - e.x) ** 2 + (b.z - e.z) ** 2;
        if (a < 6 && d < 5) s += b.w * (1 - a / 6) * (1 - d / 5.5) * 0.8;
      }
      if (e === S.key) s *= 1.25;
      if (s > B.score) {
        B.score = s;
        B.x = x / m;
        B.z = z / m;
        B.e = e;
      }
    }
    if (!B.e) this.idle();
    // encore loin dehors : on les attend à l'entrée
    B.x = clamp(B.x, -2.6, 12.6);
    B.z = clamp(B.z, -3, 21);
    return B;
  }
  /** personne en vue : l'entrée si une vague arrive, sinon le terrain où l'on est mort le plus */
  idle() {
    const W = this.g.W,
      B = this.best,
      G = this.grave,
      come = W.enemies.find(e => !e.dead && !e.hid) || (W.spawn && W.spawn.length && W.spawn[0]);
    B.score = 0.01;
    B.e = null;
    if (come || !G) {
      const p = W.map.paths[(come && come.path) || 0] || W.map.paths[0],
        q = p.at(p.seen + 1.6, 0, this.q);
      B.x = q.x;
      B.z = q.z;
      B.dx = q.dx;
      B.dz = q.dz;
    } else {
      B.x = G.x;
      B.z = G.z;
      B.dx = undefined;
    }
  }
  /** position, cap et nombre des ennemis autour du sujet : il avance avec eux */
  follow(dt) {
    const S = this.S,
      B = this.best,
      E = this.g.W.enemies,
      T = this.g.W.t;
    let n = 0,
      m = 0,
      x = 0,
      z = 0,
      dx = 0,
      dz = 0,
      h = 0;
    for (let i = 0; i < E.length; i++) {
      const e = E[i],
        d = (e.x - S.x) ** 2 + (e.z - S.z) ** 2;
      if (d > NEAR * NEAR || !this.plain(e)) continue;
      const w = (e.E.soldier ? 1 : 2 + e.E.r * 6) * (T - e.hit < 1.3 ? 2.2 : 1) * (1 - d / 5);
      n++;
      m += w;
      x += (e.rx ?? e.x) * w;
      z += (e.rz ?? e.z) * w;
      dx += e.dx * w;
      dz += e.dz * w;
      if (e.E.fly) h += (e.alt || 1.5) * w;
    }
    S.n = n;
    // on tombe là où ça tire : le cadre reste sur les derniers morts autant que sur les vivants
    if (n)
      for (const b of this.dead) {
        const a = this.age(b),
          d = (b.x - S.x) ** 2 + (b.z - S.z) ** 2;
        if (a > 3 || d > NEAR * NEAR) continue;
        const w = b.w * 2 * (1 - a / 3) * (1 - d / 5);
        m += w;
        x += b.x * w;
        z += b.z * w;
      }
    if (m > 0 && !this.shot?.fix) {
      // le premier rang tombe et le suivant prend sa place : le cadre avance avec eux, il ne recule guère
      const k = Math.min(1, dt * 2);
      let mx = (x / m - S.x) * k,
        mz = (z / m - S.z) * k;
      const a = Math.min(0, mx * S.dx + mz * S.dz) * 0.4;
      mx -= a * S.dx;
      mz -= a * S.dz;
      const v = Math.max(1, Math.hypot(mx, mz) / (dt * 1.1 * Math.min(2, this.g.speed || 1) + 1e-6));
      S.x += mx / v;
      S.z += mz / v;
      const l = Math.hypot(dx, dz);
      if (l > 0.12 * m) {
        const k = Math.min(1, dt * 1.2);
        S.dx += (dx / l - S.dx) * k;
        S.dz += (dz / l - S.dz) * k;
      }
    } else if (!m && B.e && !this.shot?.fix) {
      // le groupe est tombé : on glisse vers le suivant s'il est tout près
      const l = Math.hypot(B.x - S.x, B.z - S.z);
      if (l < 3.6) {
        const k = Math.min(1, (dt * 1.3) / Math.max(0.3, l));
        S.x += (B.x - S.x) * k;
        S.z += (B.z - S.z) * k;
      }
    }
    const k = 1 - Math.exp(-dt * 2.6);
    S.h += ((m > 0 ? h / m : 0) * 0.75 - S.h) * k;
    S.ax += (S.x - S.ax) * k;
    S.az += (S.z - S.az) * k;
    S.bx += (S.ax - S.bx) * k;
    S.bz += (S.az - S.bz) * k;
  }

  // ---------------------------------------------------- plans
  /** canonnière : elle tire dans tout un cercle ; on filme l'endroit du cercle où il y a le plus de monde */
  ring(call) {
    const E = this.g.W.enemies,
      H = this.heat,
      g = call.g;
    let s = 0;
    for (let i = 0; i < E.length; i++) {
      const e = E[i];
      if (!(H[i] > 0) || e.E.fly || Math.hypot(e.x - g.x, e.z - g.z) > g.R) continue;
      let m = 0;
      for (let j = 0; j < E.length; j++) if (H[j] > 0 && (E[j].x - e.x) ** 2 + (E[j].z - e.z) ** 2 < 4) m += H[j];
      if (m > s) {
        s = m;
        call.x = e.x;
        call.z = e.z;
      }
    }
  }
  /** prépare le plan suivant : son sujet (celui du plan en cours ne bouge pas), puis la liste des places à essayer */
  next(call = null, soft = false) {
    if (call?.g) this.ring(call);
    const B = this.best,
      S = { ...this.S },
      far = call || Math.hypot(B.x - S.bx, B.z - S.bz) > 1.2,
      d = B.e || (B.dx !== undefined ? B : null),
      keep = this.S;
    S.key = call ? null : B.e;
    if (far) {
      S.x = S.ax = S.bx = (call || B).x;
      S.z = S.az = S.bz = (call || B).z;
      S.h = 0;
    }
    if (d && !call) {
      S.dx = d.dx;
      S.dz = d.dz;
    }
    this.S = S;
    if (!call) this.follow(0);
    this.crowd();
    const gun = call ? null : this.gun(),
      busy = this.g.W.enemies.length > 26 && this.last && this.wide > 2,
      L = call ? ['impact'] : S.n ? ['travelling', 'face', 'sol', 'dos', 'orbite', 'toit', 'epaule', 'masse'] : ['orbite', 'toit', 'face'],
      T = [];
    for (const kind of L) {
      if (!call && (kind === this.last || (kind === 'epaule' && !gun) || (kind === 'masse' && !busy) || (kind === 'dos' && S.h > 0.6))) continue;
      const bias = Math.random() * 0.9 + (kind === this.last2 ? 0.7 : 0) + (GOUT[kind] || 0);
      for (let i = 0; i < (call ? 18 : 11); i++) T.push({ kind, i, bias: bias + (call && i > 11 ? 3 : 0), r: i + Math.random() });
    }
    this.S = keep;
    const min = soft ? this.rest() : 1e9;
    T.sort((a, b) => a.r - b.r); // toutes les sortes de plan passent à tour de rôle : on peut s'arrêter avant la fin
    this.job = { S, T, call, gun, k: 0, best: null, s: 1e9, min, phi: Math.atan2(S.dx, S.dz) };
  }
  /**
   * Essaie les places une à une pendant ms millisecondes ; vrai quand la liste est finie. La vue la plus pleine et la plus dégagée du début à la fin
   * l'emporte, avec une part de hasard pour la variété. Le calcul s'étale sur quelques images pendant que le plan en cours s'achève.
   */
  think(ms) {
    const J = this.job,
      keep = this.S,
      old = this.pose,
      t0 = performance.now();
    this.S = J.S;
    while (J.k < J.T.length && (J.k < 4 || performance.now() - t0 < ms)) {
      const c = J.T[J.k++],
        q = this.draw(c.kind, c.i % 2 ? 1 : -1, J.phi, J.call, J.gun, c.i);
      let v = c.bias;
      // deux plans qui se suivent doivent être franchement différents, sinon la coupe ressemble à un saut
      if (this.shot) {
        const a = Math.cos(q.a0 - old.az);
        if (a > 0.75 && Math.abs(Math.log(q.d0 / old.dist)) < 0.45) v += 7;
        if (Math.cos(q.a0 - this.az2) > 0.85) v += 2;
      }
      v += this.cost(q, J.s - v);
      if (v < J.s) {
        J.s = v;
        J.best = q;
      }
    }
    this.S = keep;
    return J.k >= J.T.length;
  }
  /** défauts du plan en cours s'il continuait : on ne coupe que pour mieux */
  rest() {
    const q = this.shot,
      o = this.pose,
      u = Math.max(q.dur, q.age + 2);
    return this.cost({ ...q, a0: o.az, p0: o.pitch, d0: o.dist, dur: u - q.age }, 1e9, 0) - 1.5;
  }
  /** coupe : le plan préparé passe à l'image */
  take() {
    const J = this.job,
      q = J.best;
    this.job = null;
    if (!J.call) {
      // le groupe a continué d'avancer pendant l'essai
      this.shot = null;
      this.S = J.S;
      this.follow(0);
    } else {
      this.S = J.S;
      this.want = null;
      this.calm = 0;
    }
    q.age = 0;
    q.pri = J.call ? J.call.pri : 0;
    q.fix = !!J.call && !J.call.g; // la canonnière tire longtemps : le cadre suit ceux qu'elle fauche
    this.shot = q;
    this.last2 = this.last;
    this.last = q.kind;
    this.az2 = this.pose.az;
    this.wide = q.kind === 'masse' ? 0 : (this.wide || 0) + 1;
    this.jam = this.mask = this.dry = this.hold = this.away = 0;
    this.bump = false;
  }
  /** tour en train de tirer près du sujet : la caméra peut se poster derrière elle */
  gun() {
    const S = this.S;
    let b = null,
      s = 0;
    for (const t of this.g.W.towers) {
      const d = Math.hypot(t.x - S.x, t.z - S.z);
      if (d < 1.3 || d > 5.5 || !(t.active || t.target) || t.s.kind === 'support' || t.s.kind === 'aura') continue; // il lui faut une bouche à feu
      const q = (t.level || 1) + (t.active ? 2 : 0) - Math.abs(d - 2.6) * 0.8;
      if (!b || q > s) {
        b = t;
        s = q;
      }
    }
    return b;
  }
  /** un plan : cap, inclinaison, distance, ouverture et leur évolution sur sa durée */
  draw(kind, side, phi, call, gun, i) {
    const w = this.land ? 0.84 : 1, // l'écran large montre plus : on approche
      f = this.land ? 37 : 51,
      q = { kind, dur: R(5.5, 8.5), y: 0.26, a0: 0, a1: 0, p0: 0, p1: 0, d0: 0, d1: 0, ox: 0, oz: 0, roll: 0, f0: f, f1: f, gun: null, age: 0 };
    if (kind === 'travelling') {
      // sur le flanc, un peu en avant, au rythme de la colonne
      q.a0 = phi + side * (this.land ? R(0.8, 1.45) : R(0.55, 1.2));
      q.a1 = q.a0 - side * R(0.18, 0.36);
      q.p0 = R(0.2, 0.32);
      q.p1 = q.p0 + R(-0.03, 0.05);
      q.d0 = R(5.6, 6.8) * w;
      q.d1 = q.d0 - R(0.6, 1.2);
    } else if (kind === 'face') {
      // devant eux, ils viennent vers nous ; l'horizon ferme l'image
      q.a0 = phi + side * R(0.08, 0.5);
      q.a1 = q.a0 - side * R(0.05, 0.25);
      q.p0 = R(0.15, 0.26);
      q.p1 = q.p0 + 0.03;
      q.d0 = R(6, 7.4) * w;
      q.d1 = q.d0 - R(0.9, 1.6);
    } else if (kind === 'sol') {
      // au bord de la route, à hauteur d'homme
      q.a0 = phi + side * R(0.3, 0.95);
      q.a1 = q.a0 + side * R(0.04, 0.16);
      q.p0 = R(0.04, 0.1);
      q.p1 = q.p0;
      q.d0 = R(4.6, 5.8) * w;
      q.d1 = q.d0 - R(0.2, 0.6);
      q.y = 0.16;
      q.dur = R(4.5, 6.5);
    } else if (kind === 'dos') {
      // derrière l'assaut : ils montent vers les tours qui les fauchent
      q.a0 = phi + Math.PI + side * R(0.2, 0.7);
      q.a1 = q.a0 - side * R(0.08, 0.26);
      q.p0 = R(0.24, 0.38);
      q.p1 = q.p0 - R(0, 0.05);
      q.d0 = R(5.8, 7) * w;
      q.d1 = q.d0 - R(0.4, 1);
    } else if (kind === 'orbite') {
      q.a0 = R(-3.1, 3.1);
      q.a1 = q.a0 + side * R(0.5, 0.85);
      q.p0 = R(0.3, 0.44);
      q.p1 = q.p0 + R(-0.08, 0.04);
      q.d0 = R(6.2, 7.6) * w;
      q.d1 = q.d0 - R(0, 0.8);
    } else if (kind === 'toit') {
      // du haut d'un toit, la caméra descend vers la mêlée
      q.a0 = phi + side * R(0.15, 1.5);
      q.a1 = q.a0 - side * R(0.1, 0.3);
      q.p0 = R(0.44, 0.52);
      q.p1 = q.p0 - R(0.14, 0.2);
      q.d0 = R(8, 9) * w;
      q.d1 = q.d0 - R(1.2, 1.9);
      q.y = 0.4;
    } else if (kind === 'epaule') {
      // derrière une tour qui tire : elle au premier plan, ses cibles au fond
      const S = this.S,
        x = S.x - gun.x,
        z = S.z - gun.z,
        l = Math.max(0.1, Math.hypot(x, z)),
        k = Math.min(1.9, l * 0.6);
      q.ox = gun.x + (x / l) * k - S.x;
      q.oz = gun.z + (z / l) * k - S.z;
      q.a0 = Math.atan2(-x, -z) + side * R(0.24, 0.55);
      q.a1 = q.a0 - side * R(0.06, 0.18);
      q.p0 = R(0.3, 0.42);
      q.p1 = q.p0 - 0.03;
      q.d0 = (k + R(3.1, 4)) * (this.land ? 1.1 : 1);
      q.d1 = q.d0 - 0.4;
      q.y = 0.4;
      q.gun = gun;
    } else if (kind === 'masse') {
      // toute la bataille d'un coup, une fois de temps en temps : c'est là que l'on voit combien ils sont
      q.a0 = phi + side * R(0, 0.8);
      q.a1 = q.a0 + side * R(0.15, 0.35);
      q.p0 = R(0.46, 0.56);
      q.p1 = q.p0 - 0.1;
      q.d0 = R(10.5, 12.5) * w;
      q.d1 = q.d0 - R(1, 2.2);
    } else {
      // coup lourd : assez large pour le voir arriver, puis la caméra avance dans la fumée
      const a = call.dx === undefined ? R(-3.1, 3.1) : Math.atan2(call.dx, call.dz) + side * R(0.7, 1.25);
      q.a0 = a;
      q.a1 = a + side * 0.2;
      q.p0 = R(0.26, 0.4) + (i > 11 ? 0.3 : i > 7 ? 0.12 : 0);
      q.p1 = q.p0 + 0.04;
      q.d0 = call.dist * w;
      q.d1 = q.d0 * 0.84;
      q.dur = call.dur || 6;
      q.y = 0.5;
    }
    return q;
  }
  /** pose du plan q à l'avancement u (0 à 1) ; (x, z) : déplacement prévu du sujet */
  at(q, u, o, x = 0, z = 0) {
    const S = this.S,
      e = u * u * (3 - 2 * u) * 0.35 + u * 0.65, // départ et arrivée adoucis
      h = this.g.engine.heightAt;
    o.x = S.bx + q.ox + x;
    o.z = S.bz + q.oz + z;
    o.az = q.a0 + (q.a1 - q.a0) * e;
    o.pitch = q.p0 + (q.p1 - q.p0) * e;
    o.dist = q.d0 + (q.d1 - q.d0) * e;
    o.fov = q.f0 + (q.f1 - q.f0) * e;
    o.roll = q.roll;
    // écran debout : le sujet se place sous le milieu, l'horizon respire et le premier plan vide passe sous les boutons
    o.y = q.y + S.h + (this.land ? 0.03 : 0.085) * o.dist + (h ? Math.max(0, h.low ? h.low(o.x, o.z) : h(o.x, o.z)) : 0);
    return o;
  }

  // ---------------------------------------------------- obstacles
  /** hauteur du décor sur une grille, relevée à l'ouverture de la caméra puis de temps en temps (arbres abattus et tours neuves compris) */
  scan() {
    const T = this.top,
      sc = this.g.stage.sce,
      W = this.g.W;
    this.scanT = 4;
    T.fill(-9);
    const mark = (x, z, r, y) => {
      const i0 = Math.max(0, Math.floor((x - r - X0) / M)),
        i1 = Math.min(NX - 1, Math.floor((x + r - X0) / M)),
        j0 = Math.max(0, Math.floor((z - r - Z0) / M)),
        j1 = Math.min(NZ - 1, Math.floor((z + r - Z0) / M));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (T[j * NX + i] < y) T[j * NX + i] = y;
    };
    for (const P of (sc && sc.packs) || []) {
      const V = P.V;
      if (!V || !P.off) continue;
      for (let i = 0; i < P.n; i++) {
        const v = i * 6,
          h = V[v + 4];
        if (P.off[i] || !(h > 0.45)) continue; // herbes, cailloux, petits objets : la caméra passe au-dessus
        mark(V[v], V[v + 2], Math.min(V[v + 3] * 0.7, 0.16 + h * 0.34), V[v + 5] + h);
      }
    }
    for (const t of W.towers) mark(t.x, t.z, 0.48, this.land0(t.x, t.z) + 1);
    const q = W.map.hq;
    mark(q.x, q.z, 1, this.land0(q.x, q.z) + 1.1);
    this.wrecks((x, z, r) => mark(x, z, r * 0.6, this.land0(x, z) + 0.5)); // une carcasse bouche la vue comme un mur
  }
  block(x, z) {
    const i = Math.floor((x - X0) / M),
      j = Math.floor((z - Z0) / M);
    return i < 0 || j < 0 || i >= NX || j >= NZ ? -9 : this.top[j * NX + i];
  }
  /** hauteur du sol, une fois par maille : le relief exact coûte trop cher pour des milliers de relevés */
  land0(x, z) {
    const h = this.g.engine.heightAt;
    if (!h) return 0;
    const i = Math.floor((x - X0) / M),
      j = Math.floor((z - Z0) / M);
    if (i < 0 || j < 0 || i >= NX || j >= NZ) return h(x, z);
    const k = j * NX + i,
      v = this.sol[k];
    return v === v ? v : (this.sol[k] = h(X0 + (i + 0.5) * M, Z0 + (j + 0.5) * M));
  }
  /** ennemis autour du sujet et leur place dans SPAN secondes, le long de leur route ; l'essai des plans se fait sur cette foule */
  crowd() {
    const W = this.g.W,
      E = W.enemies,
      S = this.S,
      C = this.C,
      H = this.heat,
      q = this.q;
    let m = 0;
    const near = e => (e.x - S.x) ** 2 + (e.z - S.z) ** 2 < FAR * FAR;
    for (let i = 0; i < E.length; i++) if (H[i] > 0 && near(E[i])) m++;
    const st = Math.max(1, m / N),
      k0 = Math.min(3, this.g.speed || 1);
    let n = 0,
      c = 0,
      g = 0,
      ref = 0;
    C.ds.fill(0);
    for (let i = 0; i < E.length && n < N; i++) {
      const e = E[i];
      if (!(H[i] > 0) || !near(e) || c++ < Math.floor(n * st)) continue;
      const v = (e.v ?? e.speed) * k0,
        p = W.map.paths[e.path];
      C.x[n] = e.x;
      C.z[n] = e.z;
      if (!e.E.fly && p) p.at(e.s, 0, q);
      const ax = e.E.fly ? 0 : e.x - q.x,
        az = e.E.fly ? 0 : e.z - q.z;
      for (let j = 1; j < 3; j++) {
        const t = (SPAN / 2) * j;
        if (e.E.fly || !p) {
          C.x[n + j * N] = e.x + e.dx * v * t;
          C.z[n + j * N] = e.z + e.dz * v * t;
        } else {
          p.at(e.s + v * t, 0, q);
          C.x[n + j * N] = q.x + ax;
          C.z[n + j * N] = q.z + az;
        }
      }
      C.y[n] = e.E.fly ? e.alt || 1.5 : 0.22;
      C.w[n] = H[i];
      C.r[n] = e.E.soldier ? 0 : e.E.r * (e.E.fly ? 1.8 : 1.4);
      const l = (e.x - S.x) ** 2 + (e.z - S.z) ** 2;
      if (l < NEAR * NEAR) {
        g += H[i];
        for (let j = 1; j < 3; j++) {
          C.ds[j * 2] += (C.x[n + j * N] - e.x) * H[i];
          C.ds[j * 2 + 1] += (C.z[n + j * N] - e.z) * H[i];
        }
      }
      if (l < 12) ref += H[i] * (1 - l / 16);
      n++;
    }
    // le front avance moins vite que les hommes : les premiers tombent
    for (let j = 2; j < 6; j++) C.ds[j] *= g > 0 ? 0.55 / g : 0;
    C.n = n;
    C.ref = Math.max(0.5, ref);
  }
  /** optique de la pose o : place de l'œil, axes de l'image, demi-ouvertures */
  eye(o) {
    const F = this.F,
      e = this.g.engine,
      sa = Math.sin(o.az),
      ca = Math.cos(o.az),
      sp = Math.sin(o.pitch),
      cp = Math.cos(o.pitch);
    F.x = o.x + sa * cp * o.dist;
    F.y = o.y + sp * o.dist;
    F.z = o.z + ca * cp * o.dist;
    F.fx = -sa * cp;
    F.fy = -sp;
    F.fz = -ca * cp;
    F.rx = ca;
    F.rz = -sa;
    F.ux = -sa * sp;
    F.uy = cp;
    F.uz = -ca * sp;
    F.ty = Math.tan((o.fov * Math.PI) / 360);
    F.tx = (F.ty * e.w) / e.h;
    return F;
  }
  /** place d'un point dans l'image : u, v de -1 à 1, p la profondeur */
  spot(x, y, z) {
    const F = this.F;
    x -= F.x;
    y -= F.y;
    z -= F.z;
    const p = (F.p = x * F.fx + y * F.fy + z * F.fz);
    if (p < 0.2) return false;
    F.u = (x * F.rx + z * F.rz) / (p * F.tx);
    F.v = (x * F.ux + y * F.uy + z * F.uz) / (p * F.ty);
    return F.u > -0.94 && F.u < 0.94 && F.v > -0.8 && F.v < 0.86;
  }
  /** le point du sol (x, z) est-il dans l'image ? */
  frames(o, x, z) {
    this.eye(o);
    return this.spot(x, this.land0(x, z) + 0.2, z) && Math.abs(this.F.u) < 0.85 && this.F.p < 15;
  }
  /** rien entre le point visé et l'objectif, décor et relief compris */
  clear(x, y, z, gun) {
    const F = this.F;
    for (let i = 1; i < 7; i++) {
      const k = i / 7,
        a = x + (F.x - x) * k,
        b = y + (F.y - y) * k,
        c = z + (F.z - z) * k;
      if (this.land0(a, c) > b + 0.05) return false;
      if (this.block(a, c) > b && !(gun && Math.hypot(a - gun.x, c - gun.z) < 0.8) && Math.hypot(a - x, c - z) > 0.45) return false;
    }
    return true;
  }
  /** part de la bataille que montre l'image : 0 = personne, 1 = tout le groupe filmé, bien visible ; j : instant de l'essai */
  shows(j, gun) {
    const C = this.C,
      F = this.F;
    let s = 0;
    for (let i = 0; i < C.n; i++) {
      const x = C.x[i + j * N],
        z = C.z[i + j * N],
        y = this.land0(x, z) + C.y[i];
      if (!this.spot(x, y, z)) continue;
      const p = F.p;
      // trop loin, il ne se voit guère ; collé à l'objectif, il bouche la vue
      const k = p < 1.3 ? 0 : p < 7 ? 1 : p < 16 ? 1 - (p - 7) / 11 : 0.18;
      if (k > 0 && this.clear(x, y, z)) s += C.w[i] * k * (Math.abs(F.u) < 0.75 && F.v < 0.6 ? 1 : 0.6);
    }
    return s / C.ref;
  }
  /** part de l'image bouchée par le décor, les tours et les talus tout proches */
  walls(o, gun) {
    const F = this.F,
      g = this.land0(o.x, o.z) + 0.4,
      m = o.dist * 0.62;
    let n = 0;
    for (const v of ROWS)
      for (const u of COLS) {
        const a = u * F.tx,
          b = v * F.ty,
          dx = F.fx + F.rx * a + F.ux * b,
          dy = F.fy + F.uy * b,
          dz = F.fz + F.rz * a + F.uz * b;
        for (let t = 0.35; t < m; t += 0.3) {
          const x = F.x + dx * t,
            y = F.y + dy * t,
            z = F.z + dz * t,
            s = this.land0(x, z);
          if (s > y && s > g) {
            n++;
            break;
          }
          if (this.block(x, z) > y) {
            n += gun && Math.hypot(x - gun.x, z - gun.z) < 0.8 ? 0.6 : 1;
            break;
          }
        }
      }
    return n / 25;
  }
  /** part de l'image que couvre une colonne debout au point (x, z), de rayon r, entre les hauteurs y et y + h ; m : au-delà, elle est derrière le sujet */
  cover(x, y, z, r, h, m) {
    const F = this.F,
      l = (x - F.x) ** 2 + (z - F.z) ** 2;
    F.w0 = 0;
    F.w1 = 1;
    if (l < (r + 0.15) ** 2 && F.y < y + h) return 1; // l'objectif est dedans
    if (l > m * m) return 0;
    this.spot(x, clamp(F.y, y, y + h), z);
    const p = F.p;
    if (p < 0.2) return 0;
    const w = r / (p * F.tx);
    F.w0 = Math.max(0, (F.u - w + 1) / 2); // bords gauche et droit, de 0 à 1
    F.w1 = Math.min(1, (F.u + w + 1) / 2);
    const u = F.w1 - F.w0;
    if (u <= 0) return 0;
    this.spot(x, y, z); // son pied, puis son sommet
    const v0 = F.p < 0.2 ? -1 : Math.max(-1, F.v);
    this.spot(x, y + h, z);
    const v = (F.p < 0.2 ? 1 : Math.min(1, F.v)) - v0;
    return v > 0 ? (u * v) / 2 : 0;
  }
  /** part de l'image noyée dans la fumée, entre l'objectif et le sujet : l'image est découpée en bandes debout, deux colonnes l'une derrière l'autre ne comptent pas double */
  haze(o) {
    const F = this.F,
      b = this.bands.fill(1),
      n = b.length;
    let s = 0;
    for (let i = 0; i < this.nv; i++) {
      const v = this.veils[i],
        c = this.cover(v.x, v.y, v.z, v.r, v.h, o.dist * 0.92);
      if (!c) continue;
      const w = F.w1 - F.w0,
        h = (c / w) * v.a; // part de hauteur, atténuée par la transparence
      for (let k = 0; k < n; k++) {
        const u = Math.min(1, F.w1 * n - k) - Math.max(0, F.w0 * n - k);
        if (u > 0) b[k] *= 1 - h * u;
      }
    }
    for (let k = 0; k < n; k++) s += 1 - b[k];
    return s / n;
  }
  /** part de l'image que remplit l'engin le plus gênant ; j : instant de l'essai */
  fill(o, j = 0) {
    const C = this.C;
    let s = 0;
    for (let i = 0; i < C.n; i++) {
      const r = C.r[i];
      if (r < 0.3) continue;
      const x = C.x[i + j * N],
        z = C.z[i + j * N];
      const a = C.y[i] > 1; // un aéronef qui passe devant l'objectif gêne plus qu'un char que l'on suit
      s = Math.max(s, this.cover(x, this.land0(x, z) + (a ? C.y[i] - 0.3 : 0), z, r, 0.75, o.dist * 0.8) * (a ? 1.6 : 1));
    }
    return s;
  }
  /** défauts d'un plan : le plus petit l'emporte ; max : inutile d'aller plus loin que ce total ; go = 0 : le sujet reste où il est */
  cost(q, max = 1e9, go = 1) {
    const o = this.try,
      F = this.F,
      C = this.C,
      gun = q.gun,
      k = Math.min(1, SPAN / q.dur);
    let s = 0;
    // la place et le trajet de l'objectif d'abord : c'est ce qui élimine le plus vite
    for (let j = 0; j < 5; j++) {
      const u = (j / 4) * k;
      this.eye(this.at(q, u, o, (C.ds[4] * j * go) / 4, (C.ds[5] * j * go) / 4));
      const b = Math.max(this.block(F.x, F.z), this.land0(F.x, F.z) + 0.15);
      if (b > F.y - 0.12) s += b - F.y > 0.5 ? 4 : 1.5;
      // hors de la carte, le décor n'est plus fait pour être vu de près
      s += 0.8 * (Math.max(0, -3 - F.x) + Math.max(0, F.x - 13) + Math.max(0, -5 - F.z) + Math.max(0, F.z - 22));
    }
    for (let j = 0; j < 3 && s - 5 * (3 - j) < max; j++) {
      this.eye(this.at(q, (j / 2) * k, o, C.ds[j * 2] * go, C.ds[j * 2 + 1] * go));
      const w = this.walls(o, gun),
        h = this.haze(o),
        f = this.fill(o, j),
        c = C.n ? this.shows(j, gun) : 0.5;
      s += Math.max(0, w - 0.06) * 13 + (w > 0.22 ? 3 : 0) + Math.max(0, h - 0.06) * 12 + (h > 0.28 ? 3 : 0) + Math.max(0, f - 0.3) * 14;
      s += c < 0.15 ? 4 : 0;
      s -= 5.5 * Math.min(1.2, c);
      // le feu dans l'image : pièces qui tirent et coups qui arrivent
      let b = 0;
      for (const t of this.g.W.towers) if (t.active && t.s.kind !== 'support' && this.spot(t.x, this.land0(t.x, t.z) + 0.4, t.z) && F.p > 2) b += 0.3;
      for (let i = 0; i < this.nh; i++) {
        const e = this.hits[i];
        if (e.w > 1.5 && this.spot(e.x, this.land0(e.x, e.z) + 0.4, e.z) && F.p > 2) b += 0.25;
      }
      s -= Math.min(1, b);
    }
    return s;
  }

  /** inclinaison à ajouter pour que la caméra passe au-dessus du relief et de ce qui se trouve à sa place */
  lift(o, q) {
    let p = this.g.engine.above(o.x, o.y, o.z, o.dist, o.az, o.pitch) - o.pitch;
    const l = Math.cos(o.pitch) * o.dist;
    for (let k = 0.8; k < 1.05; k += 0.1) {
      const x = o.x + Math.sin(o.az) * l * k,
        z = o.z + Math.cos(o.az) * l * k,
        t = this.block(x, z) + 0.2 - o.y;
      if (t < Math.sin(o.pitch + p) * o.dist * k || (q.gun && Math.hypot(x - q.gun.x, z - q.gun.z) < 0.8)) continue;
      const n = Math.asin(Math.min(0.93, t / (o.dist * k))) - o.pitch;
      if (n < 0.75) p = Math.max(p, n); // un arbre de six mètres se contourne au plan suivant, il ne se survole pas
    }
    return p;
  }

  /** la caméra, relevée de p, serait-elle dans un obstacle ? */
  inside(o, q, p) {
    const l = Math.cos(o.pitch + p) * o.dist,
      x = o.x + Math.sin(o.az) * l,
      z = o.z + Math.cos(o.az) * l;
    return this.block(x, z) > o.y + Math.sin(o.pitch + p) * o.dist - 0.08 && !(q.gun && Math.hypot(x - q.gun.x, z - q.gun.z) < 0.8);
  }

  // ---------------------------------------------------- à chaque image
  /** regard sur la bataille, trois fois par seconde : que montre le plan, et que se passe-t-il ailleurs ? */
  watch(dt) {
    const q = this.shot,
      W = this.g.W,
      o = this.pose;
    this.feel();
    const B = this.seek();
    this.crowd();
    this.eye(o);
    const c = this.C.n ? this.shows(0, q.gun) : 0,
      veil = this.haze(o) + this.fill(o) * 0.6 + this.walls(o, q.gun);
    this.dry = c > 0.12 ? 0 : this.dry + dt;
    this.mask = veil > 0.48 ? this.mask + dt : 0;
    // le combat a changé de place : on y va, sans hacher les plans
    this.away = B.e && Math.hypot(B.x - this.S.x, B.z - this.S.z) > 4 && c * this.C.ref < B.score * 0.3 ? (this.away || 0) + dt : 0;
    // coup lourd en vol : s'il va tomber dans le plan, on attend de le voir ; s'il va faucher du monde ailleurs, on va le cadrer
    let b = null,
      s = 0;
    for (let i = 0; i < this.nh; i++) {
      const h = this.hits[i];
      if (!HEAVY[h.k] || h.t < 0.35 || h.t > 3) continue;
      let v = h.w * 0.25;
      for (const e of W.enemies) if ((e.x - h.x) ** 2 + (e.z - h.z) ** 2 < (h.r + 0.5) ** 2 && this.plain(e)) v += e.E.soldier ? 1 : 2.5;
      if (v > s) {
        s = v;
        b = h;
      }
    }
    if (!b) return;
    if (this.frames(o, b.x, b.z)) this.hold = Math.max(this.hold, b.t + 0.9);
    else if (b.t > 0.7 && !q.pri && !this.want && (s > 14 ? this.calm > 3 && q.age > 1.6 : s > 6 && this.calm > 7 && q.age > 2.4))
      this.want = { x: b.x, z: b.z, dist: HEAVY[b.k], pri: 1, dur: Math.min(7, b.t + 3.4) };
  }
  /** dt : temps de la caméra (ralenti avec l'action), rt : temps réel */
  step(dt, rt) {
    if (!this.on) return;
    const g = this.g,
      S = this.S;
    if (!g.W) return this.stop();
    this.t += rt;
    this.calm += rt;
    let q = this.shot;
    q.age += dt;
    this.hold -= dt;
    this.follow(dt);
    let J = this.job;
    this.dig(16);
    if (!J && (this.look -= rt) <= 0) {
      this.look = 0.3;
      this.watch(0.3);
    } else if (!J && (this.scanT -= rt) < 0) this.scan(); // jamais dans la même image que le choix d'un plan
    const w = this.want,
      B = this.best;
    if (w && w !== J?.call && (q.age > (q.pri ? 1.5 : 0.8) || (q.fix && q.age < 0.25))) {
      // la frappe qu'on vient de viser : l'évènement donne le sens de la passe, le plan est refait avant d'avoir été vu
      this.feel();
      this.next(w);
    } else if (!J) {
      const end = q.age > (q.end || q.dur) - 0.2 && (this.hold <= 0 || q.age > 9),
        hurt = (this.jam > 1.2 && q.age > 1.5) || (this.bump && q.age > 0.5); // un arbre ou une maison sur la trajectoire, trop haut pour passer au-dessus
      if (
        end ||
        hurt ||
        (this.dry > 0.55 && q.age > 1.6 && B.e) || // plus personne ici, et l'on se bat ailleurs
        (this.away > 0.8 && q.age > 3.5 && this.hold <= 0) ||
        (q.gun && q.age > (q.rest || 3.5) && !q.gun.active && !q.gun.target && B.e) ||
        (this.mask > 0.55 && q.age > 3) // un engin ou un nuage de fumée passe devant l'objectif
      ) {
        this.feel();
        this.seek();
        this.next(null, !end && !hurt);
      }
    }
    // l'essai commence à l'image suivante : le relevé de la bataille a déjà pris son temps
    if (J && J === this.job && (this.think(1.6) || (J.wait = (J.wait || 0) + rt) > 0.3)) {
      if (J.s < J.min) this.take();
      else {
        // rien de mieux ailleurs : le plan continue
        this.job = null;
        this.mask = this.dry = this.away = -1.2;
        q.end = Math.min(9, Math.max(q.end || q.dur, q.age + 1.5));
        q.rest = q.age + 2;
      }
    }
    q = this.shot;
    const o = this.at(q, Math.min(1, q.age / q.dur), this.pose),
      e = g.engine;
    // la scène a pu bouger depuis le choix du plan : on s'élève doucement, avec un temps d'avance, plutôt que de traverser un obstacle
    const p = Math.max(this.lift(o, q), this.lift(this.at(q, Math.min(1, (q.age + 0.8) / q.dur), this.end), q));
    this.bump = this.inside(this.at(q, Math.min(1, (q.age + 0.4) / q.dur), this.end), q, p);
    this.jam = p > 0.5 ? this.jam + dt : 0;
    // deux lissages en série, comme pour le sujet : ni l'inclinaison ni la hauteur du sol ne donnent d'à-coup
    if (q.age === 0) {
      this.up = this.up0 = p;
      this.gy = this.gy0 = o.y;
    } else {
      const k = 1 - Math.exp(-dt * 4);
      this.up0 += (p - this.up0) * k;
      this.up += (this.up0 - this.up) * k;
      this.gy0 += (o.y - this.gy0) * k;
      this.gy += (this.gy0 - this.gy) * k;
    }
    o.pitch = Math.min(1.2, o.pitch + this.up);
    o.y = this.gy;
    this.bump ||= this.inside(o, q, 0);
    // main vivante : un souffle, jamais un tremblement
    const t = this.t;
    o.az += 0.006 * Math.sin(t * 0.83) + 0.003 * Math.sin(t * 1.9 + 1);
    o.pitch += 0.004 * Math.sin(t * 1.13 + 2) + 0.002 * Math.sin(t * 2.3);
    o.roll = 0.004 * Math.sin(t * 0.61 + 0.5);
    e.free = o;
  }
}
