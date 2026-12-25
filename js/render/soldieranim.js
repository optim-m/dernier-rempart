// Infanterie animée en instancié : squelette rigide (1 nœud = 1 os). Marches, tirs et postures sont calculés par code (cinématique
// inverse) ; les morts viennent d'une simulation physique de pantin faite une fois pour toutes (tools/fx/deaths.mjs -> deathdata.js).
// Toutes les poses sont stockées dans une texture lue par le vertex shader : un seul appel de rendu (+ 1 pour l'ombre) par type.
//
//   const gl = await loader.loadAsync('assets/models/soldat.glb'), mat = await loadPBR('assets/models/soldat');
//   const S = makeSoldierMesh(gl, mat, 150); scene.add(S.mesh);
//   chaque image : S.setInstance(i, matrix4, 'walk', t, couleur, { clip, time, k }) ; ou, sans allocation, S.put(i, matrix4, état) avec
//                  état = { a,b,k : lignes et mélange de la pose principale ; c,d,k2,w : seconde pose et son poids ; mask : os coupés (1 bit par os) ;
//                           bx,bz : buste plié vers (x,z) du soldat, en radians ; blood, char : uniforme ensanglanté, carbonisé (0..1) ;
//                           sd : tirage des plaies, entier de 0 à 60 ; r,g,b : teinte }
//                  S.count = n; S.update();
//
// Repère : mètres, Y haut, avant = +Z, gauche du soldat = +X. CLIPS[x].stride = mètres parcourus par foulée, CLIPS[x].cyc = foulées
// par boucle ; toutes les allures commencent au poser du talon gauche : on passe de l'une à l'autre à phase égale.
import * as THREE from '../../vendor/three.min.js';
import { DEATHS, DEATH_FPS, DEATH_BYTES } from './deathdata.js';

const V3 = THREE.Vector3,
  Q4 = THREE.Quaternion,
  M4 = THREE.Matrix4;

export const BONES = [
  'pelvis',
  'torso',
  'head',
  'armL',
  'foreL',
  'armR',
  'foreR',
  'thighL',
  'shinL',
  'footL',
  'thighR',
  'shinR',
  'footR',
  'weapon',
  'shield'
];
/** bits du masque d'os coupés */
export const BIT = Object.fromEntries(BONES.map((b, i) => [b, 1 << i]));
export const ALL = (1 << BONES.length) - 1;

/** directions de tir disponibles en marchant : tous les 15° de -105 à +105 (positif = vers la gauche du soldat) */
export const FIRE_STEP = 15,
  FIRE_MAX = 105;
export const fireClip = deg => 'fire' + Math.max(-FIRE_MAX, Math.min(FIRE_MAX, Math.round(deg / FIRE_STEP) * FIRE_STEP));

export const CLIPS = (() => {
  const c = {
    walk: { count: 72, fps: 24, loop: true, stride: 1.3, cyc: 3 }, // marche tactique, arme basse en travers du corps, tête qui balaie
    patrol: { count: 72, fps: 24, loop: true, stride: 1.2, cyc: 3 }, // arme épaulée canon baissé, buste de trois quarts
    run: { count: 40, fps: 24, loop: true, stride: 2.2, cyc: 2 }, // course penchée
    crouch: { count: 40, fps: 24, loop: true, stride: 1.45, cyc: 2 }, // course accroupie, arme pointée
    wade: { count: 48, fps: 24, loop: true, stride: 0.8, cyc: 2 }, // pas alourdis : barbelés, ralenti
    shield: { count: 48, fps: 24, loop: true, stride: 0.9, cyc: 2 },
    stun: { count: 48, fps: 20, loop: true, stride: 0, cyc: 1 }, // à genoux, mains sur la tête
    burn: { count: 48, fps: 24, loop: true, stride: 1.9, cyc: 3 }, // court en battant des bras
    aim: { count: 24, fps: 24, loop: true, stride: 0, cyc: 1 } // tir debout
  };
  for (let a = -FIRE_MAX; a <= FIRE_MAX; a += FIRE_STEP) c['fire' + a] = { count: 16, fps: 24, loop: true, stride: 1.1, cyc: 1, yaw: a };
  for (const n in DEATHS) c[n] = { count: DEATHS[n].n, fps: DEATH_FPS, loop: false, stride: 0, cyc: 1, death: DEATHS[n] };
  let s = 0;
  for (const k in c) {
    c[k].start = s;
    s += c[k].count;
  }
  return c;
})();
export const ANIM_ROWS = Object.values(CLIPS).reduce((a, c) => a + c.count, 0);

// ------------------------------------------------------------------ petites mathématiques
const TAU = Math.PI * 2,
  D = Math.PI / 180,
  clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)),
  lerp = (a, b, k) => a + (b - a) * k;
const smooth = (x, a, b) => {
  x = clamp((x - a) / (b - a));
  return x * x * (3 - 2 * x);
};
const v3 = (x, y, z) => new V3(x, y, z);
/** rotation : pitch > 0 = penche vers l'avant, yaw > 0 = tourne vers sa gauche, roll > 0 = côté gauche vers le haut, twist = vrille autour de l'axe du corps (degrés) */
const rot = (pitch = 0, yaw = 0, roll = 0, twist = 0) => {
  const q = new Q4().setFromEuler(new THREE.Euler(pitch * D, yaw * D, roll * D, 'YXZ'));
  return twist ? q.multiply(new Q4().setFromAxisAngle(new V3(0, 1, 0), twist * D)) : q;
};
/** courbe à clés [t, v] ou [t, [v...]] : Hermite monotone (jamais de dépassement) */
function curve(keys) {
  const n = keys.length,
    dim = Array.isArray(keys[0][1]) ? keys[0][1].length : 0,
    T = keys.map(k => k[0]),
    tr = [];
  for (let c = 0; c < (dim || 1); c++) {
    const y = keys.map(k => (dim ? k[1][c] : k[1])),
      d = [],
      m = [];
    for (let i = 0; i < n - 1; i++) d.push((y[i + 1] - y[i]) / (T[i + 1] - T[i]));
    for (let i = 0; i < n; i++) m.push(i === 0 ? d[0] : i === n - 1 ? 0 : d[i - 1] * d[i] <= 0 ? 0 : (2 * d[i - 1] * d[i]) / (d[i - 1] + d[i]));
    tr.push({ y, m });
  }
  return t => {
    let i = 0;
    while (i < n - 2 && t > T[i + 1]) i++;
    const h = T[i + 1] - T[i],
      u = clamp((t - T[i]) / h),
      u2 = u * u,
      u3 = u2 * u;
    const r = tr.map(
      ({ y, m }) => (2 * u3 - 3 * u2 + 1) * y[i] + (u3 - 2 * u2 + u) * h * m[i] + (3 * u2 - 2 * u3) * y[i + 1] + (u3 - u2) * h * m[i + 1]
    );
    return dim ? r : r[0];
  };
}
const basisQ = (a, b, c) => new Q4().setFromRotationMatrix(new M4().makeBasis(a, b, c));
/** rotation qui amène le repère (direction d0, normale n0) sur (d1, n1) */
function frameQ(d, n) {
  const x = d.clone().normalize(),
    z = n.clone().addScaledVector(x, -n.dot(x)).normalize(),
    y = z.clone().cross(x);
  return basisQ(x, y, z);
}

// ------------------------------------------------------------------ squelette : contrôles -> matrices
export class Rig {
  constructor(rest) {
    this.r = rest;
    const p = (this.p = {});
    for (const b of BONES) p[b] = rest[b] ? rest[b].clone() : null;
    this.hasShield = !!rest.shield;
    this.sup = rest.support || {};
    this.M = {};
    for (const b of BONES) this.M[b] = { q: new Q4(), t: v3(0, 0, 0) };
    this.leg = {};
    this.arm = {};
    const X = v3(1, 0, 0);
    for (const s of ['L', 'R']) {
      const h = p['thigh' + s],
        k = p['shin' + s],
        a = p['foot' + s];
      this.leg[s] = { l1: h.distanceTo(k), l2: k.distanceTo(a), q1: frameQ(k.clone().sub(h), X).invert(), q2: frameQ(a.clone().sub(k), X).invert() };
      const S = p['arm' + s],
        E = p['fore' + s],
        P = rest['hand' + s],
        x = P.clone().sub(S).normalize(),
        pole = E.clone().sub(S);
      pole.addScaledVector(x, -pole.dot(x)).normalize();
      const n = pole.clone().cross(x).normalize();
      this.arm[s] = {
        l1: S.distanceTo(E),
        l2: E.distanceTo(P),
        pole,
        q1: frameQ(E.clone().sub(S), n).invert(),
        q2: frameQ(P.clone().sub(E), n).invert()
      };
    }
    // repère de l'arme au repos : axe du canon et "haut"
    const d = rest.muzzle0.clone().sub(rest.butt).normalize(),
      g = rest.handR,
      a = rest.butt.clone().addScaledVector(d, g.clone().sub(rest.butt).dot(d)),
      u = a.sub(g).normalize();
    this.gunD = d;
    this.gunQ = frameQ(d, u).invert();
    this.maxMiss = 0;
  }
  /** position animée d'un point du repère de repos porté par l'os b */
  at(b, rest) {
    const m = this.M[b];
    return rest.clone().applyQuaternion(m.q).add(m.t);
  }
  set(b, q, pivotPos) {
    const m = this.M[b];
    m.q.copy(q);
    m.t.copy(pivotPos).sub(this.p[b].clone().applyQuaternion(q));
  }
  gunRot(d, u) {
    return frameQ(d, u).multiply(this.gunQ);
  }
  low(bones) {
    let y = 1e9;
    for (const b of bones) {
      const S = this.sup[b];
      if (!S) continue;
      for (const s of S) y = Math.min(y, this.at(b, s).y);
    }
    return y > 1e8 ? 0.004 : y;
  }
  ik(A, B, l1, l2, pole) {
    // -> milieu, extrémité atteinte, normale du plan
    const x = B.clone().sub(A),
      L0 = x.length(),
      L = clamp(L0, Math.abs(l1 - l2) + 0.02, (l1 + l2) * 0.9985);
    x.normalize();
    const k = (l1 * l1 - l2 * l2 + L * L) / (2 * L),
      h = Math.sqrt(Math.max(l1 * l1 - k * k, 0)),
      p = pole.clone().addScaledVector(x, -pole.dot(x)).normalize();
    return { K: A.clone().addScaledVector(x, k).addScaledVector(p, h), E: A.clone().addScaledVector(x, L), n: p.cross(x).normalize(), miss: L0 - L };
  }
  body(c) {
    const p = this.p;
    this.set('pelvis', c.pelvisQ, c.pelvis);
    this.set('torso', c.torsoQ, this.at('pelvis', p.torso));
    this.set('head', c.headQ, this.at('torso', p.head));
  }
  legs(c) {
    for (const s of ['L', 'R']) {
      const g = this.leg[s],
        f = c['foot' + s],
        H = this.at('pelvis', this.p['thigh' + s]),
        r = this.ik(H, f.p, g.l1, g.l2, f.knee || v3(0, 0, 1));
      this.set('thigh' + s, frameQ(r.K.clone().sub(H), r.n).multiply(g.q1), H);
      this.set('shin' + s, frameQ(r.E.clone().sub(r.K), r.n).multiply(g.q2), r.K);
      this.set('foot' + s, f.q, r.E);
      this.legMiss = Math.max(this.legMiss || 0, r.miss);
    }
  }
  arms(c) {
    for (const s of ['L', 'R']) {
      const g = this.arm[s],
        S = this.at('torso', this.p['arm' + s]);
      let T = c['hand' + s];
      if (!T) {
        // main sur l'arme (ou sur la poignée du bouclier) ; la main gauche glisse vers l'arrière du garde-main si le bras est trop court
        const b = s === 'L' && this.hasShield ? 'shield' : 'weapon';
        T = this.at(b, this.r['hand' + s]);
        if (s === 'L' && !this.hasShield) {
          const near = this.at(b, this.r.handR.clone().addScaledVector(this.gunD, 0.13)),
            R = (g.l1 + g.l2) * 0.985;
          for (let k = 0; k < 20 && T.distanceTo(S) > R; k++) T.lerp(near, 0.08);
        }
        this.maxMiss = Math.max(this.maxMiss, T.distanceTo(S) - g.l1 - g.l2);
      }
      const pole = c['pole' + s] || g.pole.clone().applyQuaternion(this.M.torso.q),
        r = this.ik(S, T, g.l1, g.l2, pole);
      this.set('arm' + s, frameQ(r.K.clone().sub(S), r.n).multiply(g.q1), S);
      this.set('fore' + s, frameQ(r.E.clone().sub(r.K), r.n).multiply(g.q2), r.K);
    }
  }
  /** arme (et bouclier) solidaires du torse + balancement local (rotation q autour de la poignée, décalage o) */
  carry(b, q, o) {
    const t = this.M.torso;
    this.set(b, t.q.clone().multiply(q), this.at('torso', this.p[b].clone().add(o)));
  }
}

// ------------------------------------------------------------------ pieds : contact talon / pointe, phase d'appui linéaire, phase d'envol à clés
const HEEL = -0.088,
  BALL = 0.135;
function footCycle(rest, o) {
  const ay = rest.footL.y;
  // Rx(phi) : (y,z) -> (y c - z s, y s + z c) appliqué à (ay, -pz)
  const sol = (zA, phi) => {
    const pz = phi > 0 ? BALL : HEEL,
      c = Math.cos(phi * D),
      s = Math.sin(phi * D);
    return [zA + pz + ay * s - pz * c, ay * c + pz * s];
  }; // cheville pour un pied "à plat" en zA basculé de phi degrés (> 0 = talon levé)
  const phiS = curve(o.phi),
    st = t => {
      const f = phiS(t),
        [z, y] = sol(lerp(o.zf, o.zf - o.stride * o.st, t / o.st), f);
      return [z, y, f];
    };
  const a = st(o.st),
    a0 = st(o.st - 0.02),
    b = st(0),
    b1 = st(0.02),
    K = [[o.st, a], ...o.swing.map(k => [k[0], [k[1], k[2], k[3]]]), [1, b]],
    n = K.length;
  const va = a.map((x, i) => (x - a0[i]) / 0.02),
    vb = b.map((x, i) => (b1[i] - x) / 0.02);
  return t => {
    t = ((t % 1) + 1) % 1;
    if (t <= o.st) return st(t);
    let i = 0;
    while (i < n - 2 && t > K[i + 1][0]) i++;
    const T0 = K[i][0],
      h = K[i + 1][0] - T0,
      u = (t - T0) / h,
      u2 = u * u,
      u3 = u2 * u;
    const tan = (j, c) =>
      j === 0 ? va[c] * 0.6 : j === n - 1 ? vb[c] * (c === 0 ? 0.6 : 0.3) : (K[j + 1][1][c] - K[j - 1][1][c]) / (K[j + 1][0] - K[j - 1][0]);
    return [0, 1, 2].map(
      c => (2 * u3 - 3 * u2 + 1) * K[i][1][c] + (u3 - 2 * u2 + u) * h * tan(i, c) + (3 * u2 - 2 * u3) * K[i + 1][1][c] + (u3 - u2) * h * tan(i + 1, c)
    );
  };
}

/** course du porteur de bouclier : genoux plus bas (sinon ils traversent le bouclier) */
const HEAVY_RUN = {
  swing: [
    [0.47, -0.52, 0.29, 78],
    [0.61, -0.29, 0.33, 66],
    [0.76, 0.05, 0.22, 26],
    [0.89, 0.27, 0.165, 0]
  ],
  tPitch: 13,
  bob: 0.026,
  sway: 4,
  ahead: 0.035
};
const WALK = {
  stride: 1.3,
  st: 0.61,
  zf: 0.36,
  phi: [
    [0, -22],
    [0.09, 0],
    [0.34, 0],
    [0.5, 22],
    [0.61, 50]
  ],
  swing: [
    [0.7, -0.37, 0.25, 56],
    [0.82, 0.03, 0.19, 18],
    [0.93, 0.345, 0.162, -15]
  ],
  y: -0.034,
  bob: 0.022,
  bobT: 0.02,
  px: 0.03,
  pYaw: 8,
  pRoll: 5,
  pPitch: 3,
  tPitch: 9,
  tYaw: 9,
  tRoll: 3.5,
  tNod: 2.2,
  hPitch: 5,
  sway: 4.5,
  foot: 7,
  scan: 30,
  lean: 0.03,
  arms: 'carry'
};
const RUN = {
  stride: 2.2,
  st: 0.35,
  zf: 0.26,
  phi: [
    [0, -6],
    [0.06, 0],
    [0.16, 0],
    [0.27, 24],
    [0.35, 52]
  ],
  swing: [
    [0.47, -0.56, 0.36, 88],
    [0.61, -0.3, 0.47, 82],
    [0.76, 0.13, 0.4, 34],
    [0.89, 0.36, 0.25, 2]
  ],
  y: -0.07,
  bob: 0.04,
  bobT: 0.15,
  px: 0.014,
  pYaw: 12,
  pRoll: 5,
  pPitch: 11,
  tPitch: 25,
  tYaw: 15,
  tRoll: 4,
  tNod: 3.5,
  hPitch: 9,
  sway: 9,
  foot: 3,
  narrow: 0.72,
  scan: 12,
  lean: 0.05,
  arms: 'carry'
};
/** allures : zf = avancée du pied au poser, st = part d'appui, swing = envol [phase, z, y cheville, bascule], y/bob/px = hanches */
const GAITS = {
  walk: WALK,
  patrol: {
    ...WALK,
    stride: 1.2,
    zf: 0.33,
    st: 0.62,
    y: -0.06,
    tPitch: 13,
    pPitch: 5,
    tNod: 1.4,
    tYaw: 4,
    tRoll: 2,
    scan: 24,
    face: -24,
    arms: 'gun',
    gun: [19, 3],
    wide: 1.1
  },
  run: RUN,
  crouch: {
    stride: 1.45,
    st: 0.48,
    zf: 0.33,
    phi: [
      [0, -10],
      [0.08, 0],
      [0.26, 0],
      [0.38, 22],
      [0.48, 48]
    ],
    swing: [
      [0.58, -0.44, 0.29, 72],
      [0.71, -0.14, 0.34, 52],
      [0.84, 0.25, 0.25, 12],
      [0.94, 0.4, 0.165, -8]
    ],
    y: -0.235,
    bob: 0.022,
    bobT: 0.06,
    px: 0.028,
    pYaw: 8,
    pRoll: 3,
    pPitch: 17,
    tPitch: 38,
    tYaw: 5,
    tRoll: 2.5,
    tNod: 2.2,
    hPitch: 8,
    sway: 4,
    foot: 8,
    scan: 18,
    lean: -0.06,
    wide: 1.18,
    face: -20,
    arms: 'gun',
    gun: [11, 2]
  },
  wade: {
    stride: 0.8,
    st: 0.6,
    zf: 0.25,
    phi: [
      [0, 6],
      [0.1, 0],
      [0.36, 0],
      [0.5, 16],
      [0.6, 40]
    ],
    swing: [
      [0.68, -0.24, 0.32, 50],
      [0.79, 0.0, 0.46, 34],
      [0.89, 0.25, 0.36, 8]
    ],
    y: -0.095,
    bob: 0.035,
    bobT: 0.05,
    px: 0.055,
    pYaw: 7,
    pRoll: 8,
    pPitch: 8,
    tPitch: 24,
    tYaw: 9,
    tRoll: 7,
    tNod: 5,
    hPitch: 20,
    sway: 8,
    foot: 12,
    scan: 7,
    lean: -0.02,
    wide: 1.35,
    arms: 'carry'
  },
  shield: {
    stride: 0.9,
    st: 0.66,
    zf: 0.285,
    phi: [
      [0, -10],
      [0.08, 0],
      [0.42, 0],
      [0.56, 16],
      [0.66, 36]
    ],
    swing: [
      [0.75, -0.235, 0.21, 40],
      [0.85, 0.05, 0.175, 12],
      [0.94, 0.27, 0.14, -6]
    ],
    y: -0.105,
    bob: 0.018,
    bobT: 0.02,
    px: 0.034,
    pYaw: 5,
    pRoll: 3.5,
    pPitch: 7,
    tPitch: 15,
    tYaw: 4,
    tRoll: 2.5,
    tNod: 1.6,
    hPitch: 4,
    sway: 1.8,
    foot: 12,
    scan: 14,
    wide: 1.12,
    arms: 'carry'
  },
  burn: {
    ...RUN,
    stride: 1.9,
    tPitch: 6,
    pPitch: 2,
    tYaw: 26,
    tRoll: 13,
    tNod: 8,
    px: 0.05,
    hPitch: -16,
    scan: 26,
    wide: 1.3,
    narrow: 1,
    lean: 0.02,
    arms: 'flail'
  }
};
const FIRE = {
  ...WALK,
  stride: 1.1,
  zf: 0.3,
  st: 0.62,
  y: -0.075,
  bob: 0.013,
  px: 0.022,
  pYaw: 3,
  pRoll: 2,
  tNod: 0.6,
  tPitch: 11,
  pPitch: 5,
  arms: 'fire',
  wide: 1.12
};

/** balayage du regard : s'attarde de chaque côté */
const sweep = T => {
  const s = Math.sin(TAU * T);
  return s * (1.4 - 0.4 * s * s);
};
/** u : phase en foulées ; T : avancement de la boucle entière (0..1) ; yaw : direction de tir (clips fireN) */
function poseGait(R, g, foot, u, T, yaw = 0) {
  const r = R.r,
    c = {},
    t = ((u % 1) + 1) % 1,
    C = Math.cos(TAU * t),
    S = Math.sin(TAU * t),
    C2 = Math.cos(2 * TAU * (t - g.bobT)),
    sh = R.hasShield,
    fire = g.arms === 'fire',
    gun = !sh && (g.arms === 'gun' || fire),
    look = fire ? 0 : g.scan * sweep(T),
    face = gun && !fire ? g.face + look * 0.35 : 0;
  // tir : le bassin tourne d'un tiers, le buste du reste, épaule droite en retrait (moins quand la cible est à droite)
  const hip = fire ? clamp(yaw * 0.42, -44, 44) : face * 0.4 + look * 0.1,
    tor = fire ? yaw - 25 * clamp(1 + yaw / 125, 0.15, 1.1) : face + look * 0.28;
  c.pelvis = r.pelvis.clone().add(v3(g.px * S, g.y - g.bob * C2, (g.lean || 0) * 0.5));
  c.pelvisQ = rot(g.pPitch, -g.pYaw * C + hip, g.pRoll * S);
  c.torsoQ = rot(g.tPitch + g.tNod * C2, g.tYaw * C + tor, -g.tRoll * S);
  c.headQ = rot(
    g.hPitch + g.tNod * 0.35 * C2 + Math.abs(look) * 0.12,
    fire ? yaw : face * 0.15 + look + g.tYaw * 0.1 * C,
    gun ? -7 : -g.tRoll * 0.2 * S
  );
  if (g.arms === 'flail') c.headQ = rot(g.hPitch + 14 * Math.sin(TAU * T * 5), look, 12 * Math.sin(TAU * T * 4));
  for (const s of ['L', 'R']) {
    const [z, y, phi] = foot(t + (s === 'L' ? 0 : 0.5)),
      sx = s === 'L' ? 1 : -1,
      out = g.foot * sx + hip * 0.45,
      x = r['foot' + s].x * (g.wide || g.narrow || 0.92);
    c['foot' + s] = { p: v3(x, y, z + r['foot' + s].z * 0.5), q: rot(phi, out), knee: v3(Math.sin((g.foot * 1.3 * sx + hip * 0.5) * D), 0, 1) };
  }
  R.body(c);
  R.legs(c);
  const lag = Math.cos(TAU * (t - 0.1)),
    b2 = Math.cos(2 * TAU * (t - g.bobT - 0.1));
  if (g.arms === 'flail') {
    const T8 = TAU * T;
    c.handL = R.at('torso', v3(0.34 + 0.16 * Math.sin(T8 * 5), 1.62 + 0.3 * Math.cos(T8 * 5), 0.26 * Math.sin(T8 * 5 + 1)));
    c.handR = R.at('torso', v3(-0.36 - 0.16 * Math.sin(T8 * 6 + 2), 1.58 + 0.32 * Math.cos(T8 * 6 + 2), 0.28 * Math.sin(T8 * 6)));
    c.poleL = v3(1, -0.4, -0.2).applyQuaternion(R.M.torso.q);
    c.poleR = v3(-1, -0.4, -0.2).applyQuaternion(R.M.torso.q);
    R.carry('weapon', new Q4(), v3(0, 0, 0));
    if (sh) R.carry('shield', new Q4(), v3(0, 0, 0));
  } else if (gun) shoulderGun(R, fire ? rot(-3 + 0.5 * C2, yaw, 0) : rot(g.gun[0] + 1.2 * C2, g.gun[1] + look * 0.4 + 2 * C, 0), 0);
  else if (sh) {
    R.carry(
      'shield',
      rot(-g.tPitch * 0.75 + g.sway * 0.3 * b2, -g.tYaw * 0.8 * C - (fire ? 0 : look * 0.2), 0.5 * g.sway * S),
      v3(0, 0.01 * b2 * (g.sway > 3 ? 1.5 : 1), 0.02 + (g.ahead || 0))
    );
    R.carry('weapon', rot(-g.tPitch * 0.7 + g.sway * 0.5 * b2, -g.tYaw * 0.6 * C, 0), v3(0, 0.008 * b2, 0));
  } else
    R.carry(
      'weapon',
      rot(g.sway * 0.5 * b2, g.sway * lag, g.sway * 0.7 * S),
      v3(0.006 * g.sway * 0.4 * S, 0.004 * g.sway * b2, 0.012 + 0.003 * g.sway * Math.abs(S))
    );
  R.arms(c);
}
/** arme épaulée, canon dans la direction du regard q ; kick = recul 0..1 */
function shoulderGun(R, q, kick) {
  const r = R.r,
    up = v3(0, 1, 0).applyQuaternion(q),
    d = v3(0, 0, 1).applyQuaternion(q),
    G = R.gunRot(d, up);
  const butt = R.at('torso', r.armR.clone().add(v3(0.07, 0.045, 0.085)));
  butt.addScaledVector(d, -0.03 * kick);
  R.set('weapon', G, butt.add(r.handR.clone().sub(r.butt).applyQuaternion(G)));
}
function poseAim(R, f) {
  const r = R.r,
    c = {};
  let kick = 0;
  for (const s of [1, 4, 7]) if (f >= s) kick = Math.max(kick, Math.exp(-(f - s) * 1.05));
  const br = Math.sin((TAU * f) / 24),
    rise = smooth(f, 0, 7) * (1 - smooth(f, 8, 15)) * 1.1;
  const sh = R.hasShield,
    yaw = sh ? -8 : -27;
  c.pelvis = r.pelvis.clone().add(v3(0, -0.06 + 0.002 * br, -0.01 - 0.008 * kick));
  c.pelvisQ = rot(4, yaw * 0.8, 0);
  c.torsoQ = rot(9 - 1.6 * kick - 0.4 * br, yaw, 0);
  c.headQ = rot(6 - 0.8 * kick, 0, sh ? 0 : -9);
  c.footL = { p: v3(r.footL.x + 0.015, r.footL.y, 0.185), q: rot(0, 4), knee: v3(0.05, 0, 1) };
  c.footR = { p: v3(r.footR.x - 0.035, r.footR.y + 0.012, -0.235), q: rot(7, -38), knee: v3(-0.5, 0, 1) };
  R.body(c);
  R.legs(c);
  if (sh) {
    R.carry('shield', rot(-8, 6, 0), v3(0, 0, 0.03));
    R.carry('weapon', rot(-8 - 1.6 * kick - rise, 6, 0), v3(0, 0.1, 0.03 - 0.035 * kick));
  } else shoulderGun(R, rot(-1.3 * kick - rise + 0.3 * br, 0, 0), kick);
  R.arms(c);
}
/** étourdi : à genoux, mains plaquées sur la tête, buste qui tangue ; arme posée devant lui */
function poseStun(R, T) {
  const r = R.r,
    c = {},
    a = Math.sin(TAU * T),
    b = Math.sin(TAU * T * 2 + 1),
    j = Math.sin(TAU * T * 7) * 0.6;
  c.pelvis = v3(0.03 * a, 0.47 + 0.008 * b, -0.12 + 0.012 * b);
  c.pelvisQ = rot(14, 4 * a, 3 * a);
  c.torsoQ = rot(33 + 6 * b, 8 * a, 7 * a);
  c.headQ = rot(48 + 9 * b + j, 10 * a, 13 * a + j);
  c.footL = { p: v3(r.footL.x * 1.25, 0.1, -0.44), q: rot(72, -10), knee: v3(0.35, -0.6, 1) };
  c.footR = { p: v3(r.footR.x * 1.25, 0.1, -0.4), q: rot(70, 12), knee: v3(-0.35, -0.6, 1) };
  R.body(c);
  R.legs(c);
  c.handL = R.at('head', v3(0.145, r.head.y + 0.13, 0.03));
  c.handR = R.at('head', v3(-0.145, r.head.y + 0.15, 0.0));
  c.poleL = v3(0.9, -0.5, 0.45).applyQuaternion(R.M.torso.q);
  c.poleR = v3(-0.9, -0.5, 0.45).applyQuaternion(R.M.torso.q);
  R.set('weapon', R.gunRot(v3(0.93, 0, 0.36), v3(-0.3, 0.32, 0.88)), v3(-0.12, 0.06, 0.62));
  R.M.weapon.t.y -= R.low(['weapon']) - 0.004;
  if (R.hasShield) {
    R.set('shield', rot(88, 25, 0), v3(0.62, 0.05, 0.45));
    R.M.shield.t.y -= R.low(['shield']) - 0.004;
  }
  R.arms(c);
}

// ------------------------------------------------------------------ morts simulées : décodage
/** repères de repos des segments dont la direction varie d'un modèle à l'autre (bras, jambes, arme) : la simulation est transposable */
const FRAME = {
  armL: R => R.arm.L.q1,
  foreL: R => R.arm.L.q2,
  armR: R => R.arm.R.q1,
  foreR: R => R.arm.R.q2,
  thighL: R => R.leg.L.q1,
  shinL: R => R.leg.L.q2,
  thighR: R => R.leg.R.q1,
  shinR: R => R.leg.R.q2,
  weapon: R => R.gunQ
};
export const frameInv = (R, b) => (FRAME[b] ? FRAME[b](R) : null);
let deathData = null;
const COLS = BONES.length * 4 + 9;
/** lit deathdata.js : par colonne, écarts à la prolongation des deux images précédentes, en demi-octets (3 bits + suite) */
function readDeaths() {
  const s = atob(DEATH_BYTES),
    D = Object.values(DEATHS),
    N = D.reduce((n, d) => n + d.n, 0),
    A = new Int16Array(N * COLS);
  let i = 0;
  const next = () => {
    let z = 0,
      k = 0,
      n;
    do {
      const c = s.charCodeAt(i >> 1);
      n = i++ & 1 ? c & 15 : c >> 4;
      z |= (n & 7) << k;
      k += 3;
    } while (n & 8);
    return z & 1 ? -(z + 1) / 2 : z / 2;
  };
  for (let c = 0; c < COLS; c++)
    for (const d of D)
      for (let f = 0; f < d.n; f++) {
        const o = (d.at + f) * COLS + c;
        A[o] = next() + (f === 0 ? 0 : f === 1 ? A[o - COLS] : 2 * A[o - COLS] - A[o - 2 * COLS]);
      }
  return A;
}
const qd = new Q4();
/** pose d'une mort : orientations monde de chaque os + positions du bassin, de l'arme et du bouclier */
function poseDeath(R, d, f) {
  const A = deathData || (deathData = readDeaths()),
    n = BONES.length,
    o = (d.at + f) * COLS,
    p = R.p,
    P = k => v3(A[o + n * 4 + k * 3] / 500, A[o + n * 4 + k * 3 + 1] / 500, A[o + n * 4 + k * 3 + 2] / 500);
  BONES.forEach((b, i) => {
    qd.set(A[o + i * 4], A[o + i * 4 + 1], A[o + i * 4 + 2], A[o + i * 4 + 3]).normalize();
    if (FRAME[b]) qd.multiply(FRAME[b](R));
    R.M[b].q.copy(qd);
  });
  const M = R.M,
    put = (b, at) => R.set(b, M[b].q.clone(), at);
  put('pelvis', P(0));
  put('torso', R.at('pelvis', p.torso));
  put('head', R.at('torso', p.head));
  for (const s of ['L', 'R']) {
    put('arm' + s, R.at('torso', p['arm' + s]));
    put('fore' + s, R.at('arm' + s, p['fore' + s]));
    put('thigh' + s, R.at('pelvis', p['thigh' + s]));
    put('shin' + s, R.at('thigh' + s, p['shin' + s]));
    put('foot' + s, R.at('shin' + s, p['foot' + s]));
  }
  // corps jamais sous le sol, quelle que soit la carrure du modèle
  const y = R.low(BODY) - 0.004;
  if (y < 0) for (const b of BODY) M[b].t.y -= y;
  if (f < d.rel) {
    // arme encore tenue : elle suit la main droite de CE modèle
    const hand = R.at('foreR', R.r.handR);
    put('weapon', hand);
  } else put('weapon', P(1));
  if (p.shield) put('shield', f < d.rel ? R.at('foreL', R.r.handL) : P(2));
  for (const b of ['weapon', 'shield']) {
    if (!p[b]) continue;
    const l = R.low([b]) - 0.003;
    if (l < 0 || (f >= d.n - 1 && l < 0.08)) M[b].t.y -= l;
  }
}
const BODY = BONES.slice(0, 13);

/** clips inutiles pour un type : lignes laissées à la pose de repos, on économise leur calcul */
const SKIP = {
  shield: /^(patrol|crouch|run|fire.+)$/,
  gun: /^shield$/
};
/** texture d'animation RGBA32F : largeur BONES.length*3 (3 lignes 3x4 par os), hauteur ANIM_ROWS. restPivots vient de buildSoldierGeometry() */
export function buildAnimTexture(restPivots) {
  const R = new Rig(restPivots),
    W = BONES.length * 3,
    data = new Float32Array(W * ANIM_ROWS * 4),
    m = new M4(),
    one = v3(1, 1, 1),
    miss = {},
    skip = SKIP[restPivots.shield ? 'shield' : 'gun'],
    fireFoot = footCycle(restPivots, FIRE);
  for (const [name, c] of Object.entries(CLIPS)) {
    if (skip.test(name)) continue;
    R.maxMiss = R.legMiss = 0;
    const g = c.yaw !== undefined ? FIRE : GAITS[name] && (name === 'run' && restPivots.shield ? { ...GAITS.run, ...HEAVY_RUN } : GAITS[name]),
      foot = c.yaw !== undefined ? fireFoot : g && footCycle(restPivots, g);
    for (let f = 0; f < c.count; f++) {
      if (g) poseGait(R, g, foot, (f / c.count) * c.cyc, f / c.count, c.yaw);
      else if (c.death) poseDeath(R, c.death, f);
      else if (name === 'stun') poseStun(R, f / c.count);
      else poseAim(R, f);
      for (let i = 0; i < BONES.length; i++) {
        if (R.p[BONES[i]]) m.compose(R.M[BONES[i]].t, R.M[BONES[i]].q, one);
        else m.identity();
        const e = m.elements,
          o = ((c.start + f) * W + i * 3) * 4;
        for (let row = 0; row < 3; row++) for (let col = 0; col < 4; col++) data[o + row * 4 + col] = e[col * 4 + row];
      }
    }
    miss[name] = [+R.maxMiss.toFixed(3), +R.legMiss.toFixed(3)];
  }
  const t = new THREE.DataTexture(data, W, ANIM_ROWS, THREE.RGBAFormat, THREE.FloatType);
  t.magFilter = t.minFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  t.userData = { miss };
  return t; // miss : [main, jambe] hors de portée par clip, en mètres (contrôle)
}

// ------------------------------------------------------------------ allègement
/** version allégée d'une liste de triangles, pour la vue d'ensemble et les ombres : effondrement d'arêtes au plus faible écart
 *  (quadriques de Garland et Heckbert). On ne crée aucun sommet : le résultat est un second index sur le même tampon. */
function lighten(idx, pos, nor, uv, bone, goal) {
  const key = new Map(),
    of = new Map(), // sommet du tampon -> point soudé
    P = [], // points : x, y, z
    W = []; // sommets du tampon présents en ce point
  for (const i of idx) {
    if (of.has(i)) continue;
    const k = bone[i * 3] + ':' + [0, 1, 2].map(c => Math.round(pos[i * 3 + c] * 5000)).join();
    let w = key.get(k);
    if (w === undefined) {
      key.set(k, (w = P.length));
      P.push([pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]]);
      W.push([]);
    }
    of.set(i, w);
    W[w].push(i);
  }
  const Q = P.map(() => new Float64Array(10)),
    plane = (q, a, b, c, d, w) => {
      const v = [a, b, c, d];
      for (let i = 0, k = 0; i < 4; i++) for (let j = i; j < 4; j++) q[k++] += w * v[i] * v[j];
    },
    err = (q, [x, y, z]) =>
      q[0] * x * x + q[4] * y * y + q[7] * z * z + 2 * (q[1] * x * y + q[2] * x * z + q[5] * y * z + q[3] * x + q[6] * y + q[8] * z) + q[9],
    cross = (a, b, c) => {
      const ux = b[0] - a[0],
        uy = b[1] - a[1],
        uz = b[2] - a[2],
        vx = c[0] - a[0],
        vy = c[1] - a[1],
        vz = c[2] - a[2];
      return [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    };
  let T = [];
  for (let i = 0; i < idx.length; i += 3) {
    const t = [idx[i], idx[i + 1], idx[i + 2]],
      [a, b, c] = t.map(x => of.get(x));
    if (a !== b && b !== c && a !== c) T.push(t);
  }
  const edges = () => {
    const E = new Map();
    for (const t of T)
      for (let i = 0; i < 3; i++) {
        const a = of.get(t[i]),
          b = of.get(t[(i + 1) % 3]),
          k = a < b ? a * 65536 + b : b * 65536 + a;
        const e = E.get(k);
        if (e) e.n++;
        else E.set(k, { a, b, t, n: 1 });
      }
    return E;
  };
  for (const t of T) {
    const [a, b, c] = t.map(x => of.get(x)),
      n = cross(P[a], P[b], P[c]),
      l = Math.hypot(...n);
    if (l < 1e-12) continue;
    for (const i of [a, b, c]) plane(Q[i], n[0] / l, n[1] / l, n[2] / l, -(n[0] * P[a][0] + n[1] * P[a][1] + n[2] * P[a][2]) / l, l);
  }
  // bord libre : un plan perpendiculaire l'empêche de fondre
  for (const { a, b, t, n } of edges().values()) {
    if (n > 1) continue;
    const f = cross(...t.map(x => P[of.get(x)])),
      u = P[a],
      w = P[b],
      m = cross([0, 0, 0], f, [w[0] - u[0], w[1] - u[1], w[2] - u[2]]),
      l = Math.hypot(...m);
    if (l < 1e-14) continue;
    const e2 = (w[0] - u[0]) ** 2 + (w[1] - u[1]) ** 2;
    for (const i of [a, b]) plane(Q[i], m[0] / l, m[1] / l, m[2] / l, -(m[0] * u[0] + m[1] * u[1] + m[2] * u[2]) / l, 4 * e2 + 1e-5);
  }
  for (let pass = 0; pass < 24 && T.length > goal; pass++) {
    const near = P.map(() => []);
    for (const t of T) for (const i of t) near[of.get(i)].push(t);
    const C = [];
    for (const { a, b } of edges().values()) {
      const l = (P[a][0] - P[b][0]) ** 2 + (P[a][1] - P[b][1]) ** 2 + (P[a][2] - P[b][2]) ** 2,
        ab = err(Q[a], P[b]) + err(Q[b], P[b]),
        ba = err(Q[a], P[a]) + err(Q[b], P[a]);
      C.push(ab < ba ? { a, b, e: ab + l * 1e-7 } : { a: b, b: a, e: ba + l * 1e-7 });
    }
    C.sort((x, y) => x.e - y.e);
    const lock = new Uint8Array(P.length),
      from = T.length;
    let left = T.length;
    const stop = Math.max(goal, from * 0.72);
    for (const { a, b } of C) {
      if (left <= stop) break;
      if (lock[a] || lock[b]) continue;
      // sommet de remplacement : celui que touche le même triangle, sinon le plus proche dans la texture
      const to = new Map();
      for (const t of near[a]) {
        const j = t.findIndex(x => of.get(x) === b);
        if (j >= 0)
          to.set(
            t.find(x => of.get(x) === a),
            t[j]
          );
      }
      let ok = true;
      for (const i of W[a]) {
        if (to.has(i)) continue;
        let best = -1,
          bd = 0.05;
        for (const j of W[b]) {
          const n = nor[i * 3] * nor[j * 3] + nor[i * 3 + 1] * nor[j * 3 + 1] + nor[i * 3 + 2] * nor[j * 3 + 2],
            d = Math.hypot(uv[i * 2] - uv[j * 2], uv[i * 2 + 1] - uv[j * 2 + 1]) + (1 - n) * 0.03;
          if (d < bd) {
            bd = d;
            best = j;
          }
        }
        if (best < 0 && near[a].some(t => t.includes(i))) ok = false;
        else to.set(i, best);
      }
      // aucun triangle ne doit se retourner
      for (const t of near[a]) {
        if (!ok) break;
        const v = t.map(x => of.get(x));
        if (v.includes(b)) continue;
        const n = cross(...v.map(x => P[x])),
          m = cross(...v.map(x => P[x === a ? b : x])),
          d = n[0] * m[0] + n[1] * m[1] + n[2] * m[2];
        if (d < 0.25 * Math.hypot(...n) * Math.hypot(...m)) ok = false;
      }
      if (!ok) continue;
      for (const t of near[a]) {
        if (t.some(x => of.get(x) === b)) {
          left--;
          t.dead = 1;
        } else for (let i = 0; i < 3; i++) if (of.get(t[i]) === a) t[i] = to.get(t[i]);
        for (const x of t) lock[of.get(x)] = 1;
      }
      lock[a] = lock[b] = 1;
      for (let i = 0; i < 10; i++) Q[b][i] += Q[a][i];
    }
    T = T.filter(t => !t.dead);
    if (T.length > from * 0.985) break;
  }
  return T.flat();
}

// ------------------------------------------------------------------ géométrie fusionnée
/** articulations que l'on peut trancher : [os extérieur, os porteur, rayon de la plaie, aplatissement en z] */
const JOINTS = [
  ['head', 'torso', 0.066, 1],
  ['torso', 'pelvis', 0.15, 0.72],
  ['armL', 'torso', 0.082, 1],
  ['armR', 'torso', 0.082, 1],
  ['foreL', 'armL', 0.056, 1],
  ['foreR', 'armR', 0.056, 1],
  ['thighL', 'pelvis', 0.1, 1],
  ['thighR', 'pelvis', 0.1, 1],
  ['shinL', 'thighL', 0.074, 1],
  ['shinR', 'thighR', 0.074, 1]
];
/** triangles visés par la version allégée (le modèle en compte 2000) */
const LIGHT = 620;
export function buildSoldierGeometry(gltfScene) {
  const root = gltfScene.scene || gltfScene;
  root.updateMatrixWorld(true);
  const inv = root.matrixWorld.clone().invert(),
    parts = [],
    rest = {},
    m = new M4(),
    nm = new THREE.Matrix3(),
    v = v3(0, 0, 0);
  root.traverse(o => {
    const at = () => new V3().setFromMatrixPosition(m.multiplyMatrices(inv, o.matrixWorld));
    if (BONES.includes(o.name) && !rest[o.name]) rest[o.name] = at();
    else if (/^(muzzle0|butt|handL|handR)$/.test(o.name)) rest[o.name] = at();
    if (!o.isMesh) return;
    let b = o;
    while (b && !BONES.includes(b.name)) b = b.parent;
    if (!b) return;
    parts.push({ g: o.geometry, mat: m.multiplyMatrices(inv, o.matrixWorld).clone(), bone: BONES.indexOf(b.name) });
  });
  const pos = [],
    nor = [],
    uv = [],
    bone = [],
    idx = [],
    cloud = {};
  for (const { g, mat, bone: bi } of parts) {
    const P = g.attributes.position,
      N = g.attributes.normal,
      U = g.attributes.uv,
      a = pos.length / 3;
    nm.getNormalMatrix(mat);
    const C = cloud[BONES[bi]] || (cloud[BONES[bi]] = []);
    for (let i = 0; i < P.count; i++) {
      v.fromBufferAttribute(P, i).applyMatrix4(mat);
      pos.push(v.x, v.y, v.z);
      C.push(v.clone());
      v.fromBufferAttribute(N, i).applyMatrix3(nm).normalize();
      nor.push(v.x, v.y, v.z);
      uv.push(U ? U.getX(i) : 0, U ? U.getY(i) : 0);
      bone.push(bi, -1, 0);
    }
    const n = g.index ? g.index.count : P.count;
    for (let i = 0; i < n; i++) idx.push(a + (g.index ? g.index.getX(i) : i));
  }
  const solid = idx.length, // au-delà : les plaies, inutiles tant que personne n'est mutilé
    caps = [];
  // plaies : un petit dôme déchiqueté de chaque côté de l'articulation, dessiné seulement quand l'os voisin est coupé
  const mid = b => cloud[b].reduce((s, p) => s.add(p), v3(0, 0, 0)).divideScalar(cloud[b].length);
  JOINTS.forEach(([out, own, r, flat], j) => {
    const p = rest[out];
    if (!p || !cloud[out] || !cloud[own]) return;
    for (const side of [0, 1]) {
      const b = side ? out : own,
        other = side ? own : out,
        d = out === 'head' || out === 'torso' ? v3(0, side ? -1 : 1, 0) : side ? p.clone().sub(mid(b)).normalize() : mid(other).sub(p).normalize();
      if (!side && /^arm/.test(out)) d.set(out === 'armL' ? 1 : -1, -0.15, 0).normalize();
      // la chair doit dépasser du vêtement : on part de la dernière matière de cet os autour de l'axe
      let off = 0;
      for (const q of cloud[b]) {
        const h = v.copy(q).sub(p).dot(d);
        if (h > off && h < 0.12 && v.addScaledVector(d, -h).length() < r * 0.8) off = h;
      }
      const o = p.clone().addScaledVector(d, off * 0.7),
        x = Math.abs(d.y) > 0.8 ? v3(1, 0, 0) : v3(0, 1, 0),
        y = x.clone().cross(d).normalize(),
        a = pos.length / 3,
        n = 7;
      x.copy(d).cross(y).normalize().negate();
      const put = (rad, h, ang, flesh) => {
        const c = Math.cos(ang) * rad,
          s = Math.sin(ang) * rad;
        v.copy(o).addScaledVector(x, c).addScaledVector(y, s).addScaledVector(d, h);
        v.z = o.z + (v.z - o.z) * flat;
        pos.push(v.x, v.y, v.z);
        v.copy(d)
          .multiplyScalar(0.6 + (h / r) * 0.5)
          .addScaledVector(x, (c / r) * 0.9)
          .addScaledVector(y, (s / r) * 0.9)
          .normalize();
        nor.push(v.x, v.y, v.z);
        uv.push(0.5, 0.5);
        bone.push(BONES.indexOf(b), BONES.indexOf(other), flesh);
      };
      const rag = k => 0.5 + 0.5 * Math.sin(k * 12.9898 + j * 4.1 + side * 2.3);
      for (let i = 0; i < n; i++) put(r * 0.72, r * -1.1, (i / n) * TAU, 1);
      for (let i = 0; i < n; i++) put(r * (0.8 + 0.26 * rag(i + 9)), r * (0.02 + 0.42 * rag(i + 21)), ((i + 0.5) / n) * TAU, 1.25);
      put(0, r * 0.5, 0, 2);
      // sens des triangles : vers l'extérieur du dôme
      const V = i => new V3().fromArray(pos, (a + i) * 3),
        w = V(0).sub(o).cross(V(1).sub(o)).dot(d) > 0,
        tri = (i, k, l, L = idx) => (w ? L.push(a + i, a + k, a + l) : L.push(a + i, a + l, a + k));
      for (let i = 0; i < n; i++) {
        const k = (i + 1) % n;
        tri(i, k, n + i);
        tri(k, n + k, n + i);
        tri(n + i, n + k, 2 * n, caps);
      }
    }
  });
  // articulations pour le shader : position au repos, os extérieur + 16 x os porteur
  rest.joints = JOINTS.map(([out, own]) => {
    const p = rest[out];
    return p && cloud[out] && cloud[own]
      ? new THREE.Vector4(p.x, p.y, p.z, BONES.indexOf(out) + 16 * BONES.indexOf(own))
      : new THREE.Vector4(0, -99, 0, 0);
  });
  // points extrêmes de chaque os dans 26 directions : contact au sol des chutes
  rest.support = {};
  for (const b in cloud) {
    const S = new Set();
    for (let x = -1; x <= 1; x++)
      for (let y = -1; y <= 1; y++)
        for (let z = -1; z <= 1; z++) {
          if (!x && !y && !z) continue;
          const d = v3(x, y, z);
          let best = null,
            bd = -1e9;
          for (const p of cloud[b]) {
            const q = p.dot(d);
            if (q > bd) {
              bd = q;
              best = p;
            }
          }
          S.add(best);
        }
    rest.support[b] = [...S];
  }
  // centre de chaque os au repos : pivot des morceaux projetés
  rest.mid = {};
  for (const b in cloud) rest.mid[b] = mid(b);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(nor), 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uv), 2));
  geometry.setAttribute('bone', new THREE.BufferAttribute(new Float32Array(bone), 3));
  // index : [ détaillé | flanc des plaies | dessus des plaies | allégé ] ; on dessine toujours une plage d'un seul tenant
  const cut = idx.length,
    low = lighten(idx.slice(0, solid), pos, nor, uv, bone, LIGHT);
  idx.push(...caps, ...low);
  geometry.setIndex(new THREE.BufferAttribute(pos.length > 196605 ? new Uint32Array(idx) : new Uint16Array(idx), 1));
  geometry.boundingSphere = new THREE.Sphere(v3(0, 0.9, 0), 2.2);
  geometry.userData.part = { solid, cut, caps: caps.length, low: low.length };
  return { geometry, restPivots: rest };
}

// ------------------------------------------------------------------ shaders
/** aAnim = (ligne A, ligne B, mélange, masque d'os coupés) ; aAnim2 = (ligne C, ligne D, mélange, poids de cette seconde pose) ;
 *  aGore = (buste plié vers x, vers z, tirage des plaies + sang, brûlure) ; bone = (os, os voisin d'une plaie ou -1, chair 1 à 2) */
export const SOLDIER_VERT = {
  pars: /* glsl */ `
    attribute vec3 bone; attribute vec4 aAnim, aAnim2, aGore; uniform highp sampler2D uAnimTex;
    vec4 sB0, sB1, sB2; bool sHid; int sB;
    vec4 sRow( int x, int a, int b, float k ) { return mix( texelFetch( uAnimTex, ivec2( x, a ), 0 ), texelFetch( uAnimTex, ivec2( x, b ), 0 ), k ); }
    void soldierBone() {
      sB = int( bone.x + .5 );
      int m = int( aAnim.w + .5 ), n = int( bone.y + .5 ), x = sB * 3, a = int( aAnim.x + .5 ), b = int( aAnim.y + .5 );
      sHid = ( ( m >> sB ) & 1 ) == 1 || ( bone.y > -.5 && ( ( m >> n ) & 1 ) == 0 );
      if ( sHid ) { sB0 = sB1 = sB2 = vec4( 0. ); return; }
      sB0 = sRow( x, a, b, aAnim.z ); sB1 = sRow( x + 1, a, b, aAnim.z ); sB2 = sRow( x + 2, a, b, aAnim.z );
      if ( aAnim2.w > .001 ) {
        int c = int( aAnim2.x + .5 ), d = int( aAnim2.y + .5 );
        sB0 = mix( sB0, sRow( x, c, d, aAnim2.z ), aAnim2.w ); sB1 = mix( sB1, sRow( x + 1, c, d, aAnim2.z ), aAnim2.w ); sB2 = mix( sB2, sRow( x + 2, c, d, aAnim2.z ), aAnim2.w );
      }
    }
    vec3 sTurn( vec3 p, vec3 ax, float a ) { float c = cos( a ); return p * c + cross( ax, p ) * sin( a ) + ax * dot( ax, p ) * ( 1. - c ); }
    // soubresaut : le haut du corps plie dans le sens du coup, la tête davantage
    vec3 soldierBend( vec3 p, float k ) {
      float a = length( aGore.xy );
      if ( a < .004 || sB == 0 || ( sB > 6 && sB < 13 ) ) return p;
      vec3 ax = vec3( aGore.y, 0., -aGore.x ) / a;
      if ( sB == 2 ) p = sTurn( p - vec3( 0., 1.52, 0. ) * k, ax, a * .9 ) + vec3( 0., 1.52, 0. ) * k;
      return sTurn( p - vec3( 0., .96, 0. ) * k, ax, a ) + vec3( 0., .96, 0. ) * k;
    }`,
  normal: /* glsl */ `
    soldierBone(); vec3 objectNormal = soldierBend( normalize( vec3( dot( sB0.xyz, normal ), dot( sB1.xyz, normal ), dot( sB2.xyz, normal ) ) + vec3( 0., 1e-5, 0. ) ), 0. );`,
  transform: /* glsl */ `
    vec3 transformed; { vec4 sp = vec4( position, 1. ); transformed = sHid ? vec3( 0. ) : soldierBend( vec3( dot( sB0, sp ), dot( sB1, sp ), dot( sB2, sp ) ), 1. ); }`,
  vary: /* glsl */ `
    varying vec3 vSP, vSG; varying vec2 vSC; uniform vec4 uJoint[ 10 ];
    // distance (au repos) à l'articulation tranchée la plus proche : l'étoffe est trempée tout autour
    float sCut( vec3 p ) {
      int m = int( aAnim.w + .5 ); float c = 9.;
      if ( m != 0 ) for ( int i = 0; i < 10; i ++ ) {
        int e = int( uJoint[ i ].w + .5 ), o = e / 16; e -= o * 16;
        if ( ( ( m >> e ) & 1 ) != ( ( m >> o ) & 1 ) ) c = min( c, distance( p, uJoint[ i ].xyz ) );
      }
      return c;
    }\n`,
  // l'arme ne se tache pas ; aGore.z = tirage des plaies (partie entière) + quantité de sang
  varyOut: '\nvSP = position; vSG = vec3( bone.z, sB == 13 ? 0. : fract( aGore.z ), aGore.w ); vSC = vec2( sCut( position ), floor( aGore.z ) );\n'
};
/** chair des plaies, taches de sang autour des impacts et des moignons, uniforme carbonisé (bruit fixé au corps) */
const SOLDIER_FRAG = {
  pars: /* glsl */ `
    varying vec3 vSP, vSG; varying vec2 vSC; float sWet = 0.;
    float sH( vec3 p ) { p = fract( p * .3183 + .1 ); p *= 17.; return fract( p.x * p.y * p.z * ( p.x + p.y + p.z ) ); }
    float sR( float n ) { return fract( sin( n * 12.9898 ) * 4758.5453 ); }
    float sN( vec3 x ) { vec3 i = floor( x ), f = fract( x ); f = f * f * ( 3. - 2. * f );
      return mix( mix( mix( sH( i ), sH( i + vec3( 1., 0., 0. ) ), f.x ), mix( sH( i + vec3( 0., 1., 0. ) ), sH( i + vec3( 1., 1., 0. ) ), f.x ), f.y ), mix( mix( sH( i + vec3( 0., 0., 1. ) ), sH( i + vec3( 1., 0., 1. ) ), f.x ), mix( sH( i + vec3( 0., 1., 1. ) ), sH( i + vec3( 1. ) ), f.x ), f.y ), f.z ); }
    // jusqu'à quatre plaies (trois au tronc, une à la jambe) qui traversent le corps et coulent vers le bas : > 1 au centre, < 0 hors de la tache
    float sWounds( float amount, float seed ) {
      float w = 1.3 - vSC.x / .16;
      for ( int i = 0; i < 4; i ++ ) {
        float on = clamp( amount * 4.2 - float( i ), 0., 1. );
        if ( on <= 0. ) break;
        float h = seed * 1.71 + float( i ) * 5.3, a = sR( h ), b = sR( h + 1.3 ), c = sR( h + 2.7 );
        vec2 q = vSP.xy - ( i == 2 ? vec2( a < .5 ? -.11 : .11, .42 + b * .42 ) : vec2( ( a - .5 ) * .36, 1.02 + b * .42 ) );
        q.y *= q.y < 0. ? .60 : 1.2;
        w = max( w, 1.25 - length( q ) / ( ( .058 + .072 * c ) * sqrt( on ) ) );
      }
      return w;
    }`,
  color: /* glsl */ `
    if ( vSG.x > .5 ) { float n = sN( vSP * 90. ); diffuseColor.rgb = mix( mix( vec3( .060, .002, .002 ), vec3( .19, .007, .006 ), n ), vec3( .34, .27, .19 ), smoothstep( 1.66, 1.74, vSG.x + n * .08 ) ); sWet = 1.; }
    else {
      if ( vSG.y > .01 ) {
        float n = sN( vSP * 13. + 3.7 ) * .6 + sN( vSP * 41. ) * .4, w = sWounds( vSG.y, floor( vSC.y + .5 ) ) + ( n - .5 ) * .95;
        // étoffe imbibée (le treillis reste lisible), sang frais au coeur, fines projections ailleurs
        float s = max( smoothstep( .10, .38, w ), .8 * smoothstep( .80 - .12 * vSG.y, .84 - .12 * vSG.y, sN( vSP * 52. + 9. ) ) * smoothstep( .1, .5, vSG.y ) ), k = smoothstep( .50, .95, w );
        diffuseColor.rgb = mix( mix( diffuseColor.rgb, diffuseColor.rgb * vec3( .60, .12, .10 ) + vec3( .036, .0012, .001 ), s ), mix( vec3( .125, .0045, .0035 ), vec3( .050, .002, .002 ), n ), k * .94 );
        sWet = max( s * .55, k );
      }
      if ( vSG.z > .01 ) { float n = sN( vSP * 14. ); diffuseColor.rgb = mix( diffuseColor.rgb, mix( vec3( .010, .009, .008 ), vec3( .045, .036, .030 ), n * n ), clamp( vSG.z * 1.5 - n * .5, 0., .97 ) ); }
    }`,
  rough: /* glsl */ `
    roughnessFactor = mix( roughnessFactor, .58, sWet ); metalnessFactor *= 1. - max( sWet, vSG.z );`
};
/** chaîne l'animation derrière l'onBeforeCompile existant (patchPBR), sans l'écraser */
export function patchSoldier(mat, animTex, joints) {
  if (mat.userData.soldierAnim) {
    mat.userData.soldierAnim.value = animTex;
    mat.userData.soldierJoint.value = joints;
    return mat;
  }
  const uTex = { value: animTex },
    uJoint = (mat.userData.soldierJoint = { value: joints }),
    prev = mat.onBeforeCompile,
    key = mat.customProgramCacheKey.call(mat),
    lit = mat.isMeshStandardMaterial === true;
  mat.userData.soldierAnim = uTex;
  mat.onBeforeCompile = function (sh, r) {
    if (prev) prev.call(this, sh, r);
    sh.uniforms.uAnimTex = uTex;
    if (lit) sh.uniforms.uJoint = uJoint;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\n' + SOLDIER_VERT.pars + (lit ? SOLDIER_VERT.vary : ''))
      .replace('#include <beginnormal_vertex>', SOLDIER_VERT.normal)
      // la passe de profondeur (ombre) n'exécute pas le bloc des normales : les os y sont lus ici
      .replace('#include <begin_vertex>', (lit ? SOLDIER_VERT.varyOut : 'soldierBone();\n') + SOLDIER_VERT.transform);
    if (lit)
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\n' + SOLDIER_FRAG.pars)
        .replace('#include <alphamap_fragment>', SOLDIER_FRAG.color)
        .replace('#include <emissivemap_fragment>', SOLDIER_FRAG.rough);
  };
  mat.customProgramCacheKey = () => key + '|soldier4';
  mat.needsUpdate = true;
  return mat;
}

export function makeSoldierMesh(gltf, material, maxCount = 150) {
  const { geometry, restPivots } = buildSoldierGeometry(gltf.scene || gltf),
    tex = buildAnimTexture(restPivots),
    data = tex.image.data,
    W = BONES.length * 12;
  const attr = (name, n) => {
    const a = new THREE.InstancedBufferAttribute(new Float32Array(maxCount * n), n);
    a.setUsage(THREE.DynamicDrawUsage);
    if (name) geometry.setAttribute(name, a);
    return a;
  };
  const aAnim = attr('aAnim', 4),
    aAnim2 = attr('aAnim2', 4),
    aGore = attr('aGore', 4);
  patchSoldier(material, tex, restPivots.joints);
  const mesh = new THREE.InstancedMesh(geometry, material, maxCount);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.customDepthMaterial = patchSoldier(new THREE.MeshDepthMaterial(), tex);
  mesh.customDistanceMaterial = patchSoldier(new THREE.MeshDistanceMaterial(), tex);
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  // ombres : seules les `cast` premières instances en portent, avec le maillage allégé et sans les plaies
  const { solid, cut, caps, low } = geometry.userData.part;
  /** plage d'index à dessiner : détaillé ou allégé, avec ou sans plaies */
  const range = (far, wounds) => {
    const d = geometry.drawRange;
    if (far) {
      d.start = wounds ? cut : cut + caps;
      d.count = wounds ? caps + low : low;
    } else {
      d.start = 0;
      d.count = wounds ? cut + caps : solid;
    }
  };
  let all0 = 0;
  mesh.onBeforeShadow = () => {
    all0 = mesh.count;
    if (S.cast !== null) mesh.count = Math.min(all0, S.cast);
    range(true, false);
  };
  mesh.onAfterShadow = () => {
    mesh.count = all0;
    range(S.far, S.cut);
  };
  mesh.count = 0;
  // couleurs d'instance allouées d'emblée : pas de recompilation du shader en cours de partie
  mesh.instanceColor = attr(null, 3);
  mesh.instanceColor.array.fill(1);
  const A = aAnim.array,
    B = aAnim2.array,
    G = aGore.array,
    C = mesh.instanceColor.array,
    X = mesh.instanceMatrix.array,
    all = [aAnim, aAnim2, aGore, mesh.instanceColor, mesh.instanceMatrix],
    st = { a: 0, b: 0, k: 0, c: 0, d: 0, k2: 0, w: 0, mask: 0, bx: 0, bz: 0, blood: 0, sd: 0, char: 0, r: 1, g: 1, b2: 1 };
  /** lignes et mélange d'un clip à l'instant t (secondes) : dans (a,b,k), ou dans (c,d,k2) si `second` */
  const rows = (o, clip, t, second) => {
    const c = CLIPS[clip];
    let f = Math.max(0, t) * c.fps,
      a,
      b;
    if (c.loop) {
      f %= c.count;
      a = Math.floor(f);
      b = (a + 1) % c.count;
    } else {
      f = Math.min(f, c.count - 1);
      a = Math.floor(f);
      b = Math.min(a + 1, c.count - 1);
    }
    if (second) {
      o.c = c.start + a;
      o.d = c.start + b;
      o.k2 = f - a;
    } else {
      o.a = c.start + a;
      o.b = c.start + b;
      o.k = f - a;
    }
    return o;
  };
  const put = (i, m, o) => {
    if (i < 0 || i >= maxCount) return;
    X.set(m.elements, i * 16);
    const j = i * 4;
    A[j] = o.a;
    A[j + 1] = o.b;
    A[j + 2] = o.k;
    A[j + 3] = o.mask;
    if (o.mask) S.cut = true;
    B[j] = o.c;
    B[j + 1] = o.d;
    B[j + 2] = o.k2;
    B[j + 3] = o.w;
    G[j] = o.bx;
    G[j + 1] = o.bz;
    G[j + 2] = o.blood > 0 ? Math.min(0.99, o.blood) + (o.sd | 0) : 0;
    G[j + 3] = o.char;
    C[i * 3] = o.r;
    C[i * 3 + 1] = o.g;
    C[i * 3 + 2] = o.b2;
  };
  const S = {
    mesh,
    restPivots,
    animTexture: tex,
    maxCount,
    used: 0,
    cast: null, // instances qui portent une ombre (null : toutes)
    cut: false, // au moins une instance mutilée dans l'image
    far: false, // vu de loin : maillage allégé (réglé par units.js selon la caméra)
    /** nouvelle image */
    begin() {
      S.used = 0;
      S.cast = null;
      S.cut = false;
    },
    rows,
    put,
    /** position (repère du soldat, mètres) d'un point `p` porté par l'os `bone` dans la pose de la ligne `row` */
    point(row, bone, p, out) {
      const o = row * W + BONES.indexOf(bone) * 12,
        { x, y, z } = p;
      return out.set(
        data[o] * x + data[o + 1] * y + data[o + 2] * z + data[o + 3],
        data[o + 4] * x + data[o + 5] * y + data[o + 6] * z + data[o + 7],
        data[o + 8] * x + data[o + 9] * y + data[o + 10] * z + data[o + 11]
      );
    },
    /** écriture simple d'une instance (banc d'essai) ; from = { clip, time, k } : fondu depuis une autre pose, k = 0 (ancienne) → 1 (nouvelle) */
    setInstance(i, matrix4, clipName, timeSec, tint, from) {
      rows(st, clipName, timeSec);
      st.w = 0;
      if (from && from.k < 1) {
        rows(st, from.clip, from.time, true);
        st.w = 1 - from.k;
      }
      st.r = tint ? tint.r : 1;
      st.g = tint ? tint.g : 1;
      st.b2 = tint ? tint.b : 1;
      put(i, matrix4, st);
    },
    get count() {
      return mesh.count;
    },
    set count(n) {
      mesh.count = Math.min(n, maxCount);
    },
    /** envoie seulement les instances utilisées */
    update() {
      const n = mesh.count;
      if (!n) return;
      range(S.far, S.cut);
      for (const a of all) {
        a.clearUpdateRanges();
        a.addUpdateRange(0, n * a.itemSize);
        a.needsUpdate = true;
      }
    },
    dispose() {
      geometry.dispose();
      tex.dispose();
      mesh.customDepthMaterial.dispose();
      mesh.customDistanceMaterial.dispose();
      mesh.dispose();
    }
  };
  return S;
}
