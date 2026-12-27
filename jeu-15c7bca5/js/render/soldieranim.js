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
//   Fondu depuis une pose figée dans un autre repère : w < 0 ; c = sa ligne, k2 = angle, (bx,bz) = décalage en mètres, d = décalage vertical.
//   Équipement en option et teinte de tenue : ajouter OPT.rpg, OPT.roll, OPT.bag, TONE * (0 à 3) au masque.
//   S.twin(n) : second maillage (autre niveau de détail) qui partage géométrie, matière et poses ; S.look : liseré et brassard.
//
// Repère : mètres, Y haut, avant = +Z, gauche du soldat = +X. CLIPS[x].stride = mètres parcourus par foulée, CLIPS[x].cyc = foulées
// par boucle ; toutes les allures commencent au poser du talon gauche : on passe de l'une à l'autre à phase égale.
import * as THREE from '../../vendor/three.min.js';
import { DEATHS, DEATH_FPS, DEATH_BYTES } from './deathdata.js';
import { vif } from './vivants.js';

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
const LIMBS = ALL & ~(BIT.weapon | BIT.shield);

/** équipement en option, dessiné seulement si son bit est dans le masque (accessoires de buildSoldierGeometry) */
export const OPT = { rpg: 1 << 15, roll: 1 << 16, bag: 1 << 17 };
/** teinte de la tenue, 0 à 3, à ajouter au masque : TONE * n */
export const TONE = 1 << 18;
/** à ajouter au masque d'un ennemi debout : en vue d'ensemble, il se détache du sol (vivants.js) */
export const VIF = 1 << 20;

/** directions de tir disponibles en marchant : tous les 15° de -105 à +105 (positif = vers la gauche du soldat) */
export const FIRE_STEP = 15,
  FIRE_MAX = 105;
export const fireClip = deg => 'fire' + Math.max(-FIRE_MAX, Math.min(FIRE_MAX, Math.round(deg / FIRE_STEP) * FIRE_STEP));

export const CLIPS = (() => {
  const c = {
    walk: { count: 72, fps: 24, loop: true, stride: 1.3, cyc: 3 }, // marche tactique, arme basse en travers du corps, tête qui balaie
    patrol: { count: 72, fps: 24, loop: true, stride: 1.2, cyc: 3 }, // arme épaulée canon baissé, buste de trois quarts
    run: { count: 40, fps: 24, loop: true, stride: 2.2, cyc: 2 }, // course penchée
    crouch: { count: 40, fps: 24, loop: true, stride: 1.7, cyc: 2 }, // course accroupie, arme pointée
    jog: { count: 60, fps: 24, loop: true, stride: 1.8, cyc: 3 }, // petite foulée, arme en travers du corps
    stalk: { count: 48, fps: 24, loop: true, stride: 1.7, cyc: 2 }, // pas de course fléchi, arme épaulée
    duck: { count: 40, fps: 24, loop: true, stride: 1.75, cyc: 2 }, // sous les obus : plié en deux, une main sur le casque
    limp: { count: 48, fps: 24, loop: true, stride: 1.25, cyc: 2 }, // blessé : jambe raide, main sur le flanc
    crawl: { count: 40, fps: 16, loop: true, stride: 0.62, cyc: 1 }, // rampe sur les coudes, jambes mortes ; origine sous le bassin, tête vers +Z
    crawldie: { count: 2, fps: 1, loop: false, stride: 0, cyc: 1 }, // le même, inerte
    writhe: { count: 48, fps: 16, loop: true, stride: 0, cyc: 1 }, // sur le dos, se tord en se tenant le ventre
    writhedie: { count: 2, fps: 1, loop: false, stride: 0, cyc: 1 },
    curl: { count: 2, fps: 1, loop: false, stride: 0, cyc: 1 }, // carbonisé : recroquevillé sur le côté, poings au menton ; même origine que crawl
    wade: { count: 48, fps: 24, loop: true, stride: 0.8, cyc: 2 }, // pas alourdis : barbelés, ralenti
    shield: { count: 48, fps: 24, loop: true, stride: 1.05, cyc: 2 },
    dash: { count: 40, fps: 24, loop: true, stride: 3, cyc: 2 }, // course à découvert : longues foulées, arme en travers du corps
    rush: { count: 40, fps: 24, loop: true, stride: 2, cyc: 2 }, // la même pour le porteur de bouclier
    stun: { count: 48, fps: 20, loop: true, stride: 0, cyc: 1 }, // à genoux, mains sur la tête
    burn: { count: 48, fps: 24, loop: true, stride: 1.9, cyc: 3 }, // court en battant des bras
    aim: { count: 24, fps: 24, loop: true, stride: 0, cyc: 1 }, // tir debout
    // servants alliés (render/crew.js) : pieds à l'origine, face à +Z ; arme rangée dans le dos, à cacher avec BIT.weapon ; both : aussi pour l'ennemi à l'arrêt
    gunner: { count: 48, fps: 16, loop: true, stride: 0, cyc: 1, crew: 1 }, // deux mains sur des poignées : y 1,15 m, z 0,35 m, x ±0,13 m
    gunnerfire: { count: 16, fps: 24, loop: true, stride: 0, cyc: 1, crew: 1 }, // la même, secouée par le tir
    kneel: { count: 48, fps: 16, loop: true, stride: 0, cyc: 1, crew: 1, both: 1 }, // genou droit à terre, arme épaulée
    kneelfire: { count: 24, fps: 24, loop: true, stride: 0, cyc: 1, crew: 1 }, // trois coups par boucle (images 1, 9, 17)
    prone: { count: 48, fps: 16, loop: true, stride: 0, cyc: 1, crew: 1 }, // couché en joue ; origine sous le bassin, tête 0,8 m devant, pieds 0,9 m derrière
    load: { count: 48, fps: 20, loop: true, stride: 0, cyc: 1, crew: 1 }, // 2,4 s : prend un obus à sa droite et l'engage devant lui (voir LOAD)
    spot: { count: 96, fps: 16, loop: true, stride: 0, cyc: 1, crew: 1 }, // jumelles aux yeux, balaie lentement l'horizon
    cover: { count: 48, fps: 16, loop: true, stride: 0, cyc: 1, crew: 1 }, // accroupi, tête rentrée, main sur le casque
    idle: { count: 96, fps: 16, loop: true, stride: 0, cyc: 1, crew: 1, both: 1 } // debout, arme basse, respire et regarde autour de lui
  };
  for (let a = -FIRE_MAX; a <= FIRE_MAX; a += FIRE_STEP) c['fire' + a] = { count: 16, fps: 24, loop: true, stride: 1.45, cyc: 1, yaw: a };
  for (const n in DEATHS) c[n] = { count: DEATHS[n].n, fps: DEATH_FPS, loop: false, stride: 0, cyc: 1, death: DEATHS[n] };
  let s = 0;
  for (const k in c) {
    c[k].start = s;
    s += c[k].count;
  }
  return c;
})();
/** clip `load`, en secondes : l'obus est dans ses mains de `take` à `leave` ; il est alors au milieu des deux mains (S.point(ligne, 'foreL', restPivots.handL)
 *  et 'foreR', handR), pointe dans le sens de la main droite vers la main gauche au début, puis vers +Z quand il l'engage à 1,2 m de haut */
export const LOAD = { take: 0.6, push: 1.45, leave: 1.8, y: 1.2, z: 0.62 };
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
const DASH = {
  ...RUN,
  stride: 3,
  st: 0.26,
  zf: 0.29,
  phi: [
    [0, -2],
    [0.05, 0],
    [0.11, 0],
    [0.19, 26],
    [0.26, 56]
  ],
  swing: [
    [0.38, -0.6, 0.4, 92],
    [0.53, -0.36, 0.53, 92],
    [0.7, 0.14, 0.47, 42],
    [0.87, 0.42, 0.3, 4]
  ],
  bob: 0.055,
  bobT: 0.13,
  pYaw: 14,
  pPitch: 13,
  tPitch: 27,
  tYaw: 19,
  tNod: 4,
  sway: 12,
  scan: 6,
  lean: 0.06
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
  dash: DASH,
  rush: { ...RUN, ...HEAVY_RUN, stride: 2, tPitch: 16 },
  jog: {
    stride: 1.8,
    st: 0.42,
    zf: 0.3,
    phi: [
      [0, -12],
      [0.07, 0],
      [0.21, 0],
      [0.33, 24],
      [0.42, 52]
    ],
    swing: [
      [0.53, -0.48, 0.31, 80],
      [0.67, -0.2, 0.38, 64],
      [0.8, 0.17, 0.3, 20],
      [0.92, 0.34, 0.2, -5]
    ],
    y: -0.07,
    bob: 0.034,
    bobT: 0.12,
    px: 0.02,
    pYaw: 10,
    pRoll: 4.5,
    pPitch: 8,
    tPitch: 18,
    tYaw: 12,
    tRoll: 4,
    tNod: 3,
    hPitch: 7,
    sway: 7,
    foot: 4,
    narrow: 0.82,
    scan: 22,
    lean: 0.04,
    arms: 'carry'
  },
  stalk: {
    stride: 1.7,
    st: 0.46,
    zf: 0.35,
    phi: [
      [0, -12],
      [0.08, 0],
      [0.25, 0],
      [0.37, 22],
      [0.46, 50]
    ],
    swing: [
      [0.56, -0.49, 0.29, 74],
      [0.7, -0.17, 0.34, 54],
      [0.83, 0.24, 0.26, 14],
      [0.94, 0.42, 0.17, -8]
    ],
    y: -0.13,
    bob: 0.024,
    bobT: 0.08,
    px: 0.026,
    pYaw: 9,
    pRoll: 3.5,
    pPitch: 10,
    tPitch: 23,
    tYaw: 5,
    tRoll: 2.5,
    tNod: 2.2,
    hPitch: 7,
    sway: 4,
    foot: 6,
    scan: 20,
    lean: 0,
    wide: 1.08,
    face: -22,
    arms: 'gun',
    gun: [15, 2]
  },
  duck: {
    stride: 1.75,
    st: 0.44,
    zf: 0.32,
    phi: [
      [0, -8],
      [0.08, 0],
      [0.24, 0],
      [0.35, 24],
      [0.44, 50]
    ],
    swing: [
      [0.55, -0.47, 0.3, 76],
      [0.69, -0.15, 0.36, 58],
      [0.82, 0.24, 0.27, 14],
      [0.93, 0.4, 0.17, -6]
    ],
    y: -0.25,
    bob: 0.03,
    bobT: 0.08,
    px: 0.03,
    pYaw: 8,
    pRoll: 4,
    pPitch: 24,
    tPitch: 52,
    tYaw: 7,
    tRoll: 4,
    tNod: 3.5,
    hPitch: 44,
    sway: 6,
    foot: 8,
    scan: 7,
    lean: -0.1,
    wide: 1.15,
    arms: 'duck'
  },
  limp: {
    stride: 1.25,
    st: 0.58,
    zf: 0.3,
    phi: [
      [0, -4],
      [0.1, 0],
      [0.36, 0],
      [0.48, 18],
      [0.58, 40]
    ],
    swing: [
      [0.68, -0.33, 0.24, 50],
      [0.81, 0.02, 0.21, 22],
      [0.93, 0.29, 0.15, -4]
    ],
    y: -0.12,
    bob: 0.024,
    bobT: 0.04,
    px: 0.035,
    pYaw: 11,
    pRoll: 6,
    pPitch: 14,
    tPitch: 34,
    tYaw: 9,
    tRoll: 5,
    tNod: 5,
    hPitch: 26,
    sway: 5,
    foot: 10,
    scan: 12,
    lean: -0.03,
    wide: 1.12,
    limp: 1,
    arms: 'limp'
  },
  crouch: {
    stride: 1.7,
    st: 0.45,
    zf: 0.36,
    phi: [
      [0, -10],
      [0.08, 0],
      [0.24, 0],
      [0.36, 22],
      [0.45, 48]
    ],
    swing: [
      [0.56, -0.47, 0.29, 72],
      [0.7, -0.14, 0.34, 52],
      [0.83, 0.27, 0.25, 12],
      [0.94, 0.43, 0.165, -8]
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
    stride: 1.05,
    st: 0.62,
    zf: 0.31,
    phi: [
      [0, -10],
      [0.08, 0],
      [0.4, 0],
      [0.53, 16],
      [0.62, 38]
    ],
    swing: [
      [0.72, -0.26, 0.21, 42],
      [0.83, 0.05, 0.18, 12],
      [0.94, 0.29, 0.14, -6]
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
  stride: 1.45,
  zf: 0.36,
  st: 0.56,
  phi: [
    [0, -16],
    [0.08, 0],
    [0.31, 0],
    [0.46, 22],
    [0.56, 48]
  ],
  swing: [
    [0.66, -0.4, 0.26, 58],
    [0.79, 0.03, 0.22, 20],
    [0.92, 0.36, 0.17, -12]
  ],
  y: -0.115,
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
  if (g.limp) {
    // jambe gauche raide : le corps plonge à chaque appui de ce côté
    const w = smooth(Math.cos(TAU * (t - 0.2)), -0.2, 0.9);
    c.pelvis.y -= 0.045 * w;
    c.pelvis.x += 0.03 * w;
    c.torsoQ = rot(g.tPitch + g.tNod * C2 + 7 * w, g.tYaw * C - 10, -g.tRoll * S - 9 * w);
    c.headQ = rot(g.hPitch + 9 * w, look - 6, -7 * w);
  }
  if (g.arms === 'flail') c.headQ = rot(g.hPitch + 14 * Math.sin(TAU * T * 5), look, 12 * Math.sin(TAU * T * 4));
  for (const s of ['L', 'R']) {
    let [z, y, phi] = foot(t + (s === 'L' ? 0 : 0.5));
    if (g.limp && s === 'L') {
      // le pied traîne : il se lève à peine et se pose à plat
      y = r.footL.y + (y - r.footL.y) * 0.4;
      phi *= 0.45;
    }
    const sx = s === 'L' ? 1 : -1,
      out = (g.foot + (g.limp && s === 'L' ? 16 : 0)) * sx + hip * 0.45,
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
  } else if (g.arms === 'duck' || g.arms === 'limp') {
    const q = R.M.torso.q,
      down = v3(0.2, -0.75, 0.62).applyQuaternion(q);
    // l'arme pend au bout du bras droit
    c.handR = R.at('torso', v3(-0.3 + 0.02 * S, 1.02 + 0.012 * b2, (g.arms === 'duck' ? 0.16 : 0.1) + 0.06 * lag));
    const G = R.gunRot(g.arms === 'duck' ? v3(0.18, -0.12, 1).applyQuaternion(rot(18, 0, 0)) : down.setY(-1).normalize(), v3(-0.3, 0.6, 0.4));
    R.set('weapon', G, c.handR.clone());
    if (sh) R.carry('shield', rot(-g.tPitch * 0.75, 0, 0), v3(0, 0, 0.03));
    const h = r.head.y;
    c.handL = g.arms === 'duck' ? R.at('head', v3(0.09, h + 0.27, -0.02)) : R.at('torso', v3(0.12, 1.1 + 0.01 * b2, 0.165));
    c.poleL = (g.arms === 'duck' ? v3(1, 0.1, 0.45) : v3(1, -0.35, -0.35)).applyQuaternion(q);
    c.poleR = v3(-0.8, -0.3, -0.7).applyQuaternion(q);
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

// ------------------------------------------------------------------ mourants
/** rampe sur les avant-bras, jambes à la traîne ; dead : la même posture, affalée */
function poseCrawl(R, T, dead) {
  const w = dead ? 0 : Math.sin(TAU * T),
    w2 = dead ? 0 : Math.sin(TAU * T * 2 + 0.6),
    r = R.r,
    st = CLIPS.crawl.stride,
    c = {
      pelvis: v3(0.02 * w, dead ? 0.125 : 0.14 + 0.012 * w2, 0),
      pelvisQ: rot(90, 5 * w, 7 * w),
      torsoQ: dead ? rot(87, 4, 3) : rot(74 + 4 * w2, 9 * w, 6 * w),
      headQ: dead ? rot(84, 62, 0) : rot(34 + 12 * w2, 10 * w, 4 * w)
    };
  c.footL = { p: v3(0.17, 0.1, -0.88 + 0.03 * w), q: rot(84, 40), knee: v3(0.5, -0.9, 0) };
  // la jambe droite pousse encore un peu
  const k = dead ? 0.25 : 0.5 - 0.5 * w;
  c.footR = { p: v3(-0.24 - 0.09 * k, 0.1, -0.86 + 0.22 * k), q: rot(84, -48), knee: v3(-1, -0.25, 0.2) };
  R.body(c);
  R.legs(c);
  for (const s of ['L', 'R']) {
    const x = s === 'L' ? 1 : -1,
      t = (((T + (s === 'L' ? 0 : 0.5)) % 1) + 1) % 1,
      u = t < 0.55 ? 0 : (t - 0.55) / 0.45,
      e = u * u * (3 - 2 * u);
    // appui : la main recule sous lui à la vitesse où il avance ; envol : elle repart devant
    const z = t < 0.55 ? 0.98 - st * t : 0.98 - st * 0.55 * (1 - e);
    c['hand' + s] = dead
      ? s === 'L'
        ? v3(0.34, 0.06, 1.02)
        : v3(-0.42, 0.06, 0.34)
      : v3(x * (0.2 + 0.07 * Math.sin(Math.PI * u)), 0.06 + 0.13 * Math.sin(Math.PI * u), z);
    c['pole' + s] = v3(x, 0.15, -0.15);
  }
  R.set('weapon', R.gunRot(v3(0.96, 0, 0.25), v3(-0.25, 0.1, 0.96)), v3(-0.4, 0.05, 0.9));
  R.M.weapon.t.y -= R.low(['weapon']) - 0.004;
  if (R.hasShield) {
    R.set('shield', rot(88, 25, 0), v3(0.7, 0.05, -0.3));
    R.M.shield.t.y -= R.low(['shield']) - 0.004;
  }
  R.arms(c);
}
/** sur le dos, mains au ventre, jambes qui se tordent ; origine sous le bassin, tête vers -Z */
function poseWrithe(R, T, dead) {
  const a = dead ? 0 : Math.sin(TAU * T),
    b = dead ? 0 : Math.sin(TAU * T * 2 + 0.9),
    c = {
      pelvis: v3(0.02 * a, dead ? 0.13 : 0.145 + 0.012 * b, 0),
      pelvisQ: rot(-90, 6 * a, 8 * a),
      torsoQ: rot(dead ? -86 : -72 + 7 * b, 10 * a, 9 * a),
      headQ: rot(dead ? -88 : -52 + 16 * b, dead ? 48 : 24 * a, dead ? 0 : 10 * a)
    },
    kl = dead ? 0.1 : 0.55 + 0.45 * a,
    kr = dead ? 0.55 : 0.55 - 0.45 * a;
  c.footL = { p: v3(0.2, 0.12, 0.86 - 0.4 * kl), q: rot(-52 + 44 * kl, 24), knee: v3(0.35, 1, 0) };
  c.footR = { p: v3(-0.22, 0.12, 0.86 - 0.4 * kr), q: rot(-52 + 44 * kr, -30), knee: v3(-0.4, 1, 0) };
  R.body(c);
  R.legs(c);
  c.handL = dead ? v3(0.52, 0.06, -0.38) : R.at('torso', v3(0.02 + 0.03 * a, 1.12, 0.17));
  c.handR = dead ? R.at('torso', v3(-0.06, 1.14, 0.17)) : R.at('torso', v3(-0.07, 1.16 + 0.03 * b, 0.18));
  c.poleL = v3(1, 0.2, 0.3);
  c.poleR = v3(-1, 0.2, 0.3);
  R.set('weapon', R.gunRot(v3(0.3, 0, 0.95), v3(-0.95, 0.1, 0.3)), v3(-0.7, 0.05, -0.2));
  R.M.weapon.t.y -= R.low(['weapon']) - 0.004;
  if (R.hasShield) {
    R.set('shield', rot(88, 25, 0), v3(0.75, 0.05, 0.2));
    R.M.shield.t.y -= R.low(['shield']) - 0.004;
  }
  R.arms(c);
}

/** raidi par le feu : couché sur le côté droit, genoux remontés, poings au menton */
function poseCurl(R) {
  const side = new Q4(0.5, 0.5, 0.5, 0.5), // gauche du corps vers le haut, tête vers +Z, ventre vers +X
    turn = a => new Q4().setFromAxisAngle(v3(0, 1, 0), a * D),
    lean = new Q4().setFromAxisAngle(v3(0, 0, 1), 9 * D),
    at = a => turn(a).multiply(lean).multiply(side),
    c = { pelvis: v3(0, 0.17, 0), pelvisQ: at(-6), torsoQ: at(24), headQ: at(46) };
  c.footL = { p: v3(0.2, 0.27, -0.3), q: at(22), knee: v3(1, 0.3, 0.5) };
  c.footR = { p: v3(0.3, 0.08, -0.22), q: at(12), knee: v3(1, -0.1, 0.6) };
  R.body(c);
  R.legs(c);
  const q = R.M.torso.q;
  c.handL = R.at('torso', v3(0.1, 1.5, 0.3));
  c.handR = R.at('torso', v3(-0.06, 1.42, 0.34));
  c.poleL = v3(0.8, -0.7, 0.4).applyQuaternion(q);
  c.poleR = v3(-0.5, -0.8, 0.6).applyQuaternion(q);
  R.set('weapon', R.gunRot(v3(0.3, 0, 0.95), v3(-0.95, 0.1, 0.3)), v3(-0.6, 0.05, -0.2));
  R.M.weapon.t.y -= R.low(['weapon']) - 0.004;
  if (R.hasShield) {
    R.set('shield', rot(88, 25, 0), v3(-0.75, 0.05, 0.2));
    R.M.shield.t.y -= R.low(['shield']) - 0.004;
  }
  R.arms(c);
}

// ------------------------------------------------------------------ servants des tours alliées
/** arme rangée en travers du dos */
function slung(R) {
  const q = R.M.torso.q;
  R.set('weapon', R.gunRot(v3(0.5, -0.86, 0).applyQuaternion(q), v3(0, 0, -1).applyQuaternion(q)), R.at('torso', v3(-0.03, 1.3, -0.27)));
  if (R.hasShield) R.set('shield', q, R.at('torso', R.p.shield.clone().add(v3(0, 0, -0.75))));
}
const standing = (R, o) => {
  const r = R.r,
    c = {
      pelvis: r.pelvis.clone().add(v3(o.x || 0, o.y, o.z || 0)),
      pelvisQ: rot(o.pp || 0, o.py || 0, o.pr || 0),
      torsoQ: rot(o.tp || 0, o.ty || 0, o.tr || 0),
      headQ: rot(o.hp || 0, o.hy || 0, o.hr || 0)
    };
  c.footL = { p: v3(o.lx ?? r.footL.x, r.footL.y, o.lz), q: rot(0, o.lo ?? 8), knee: v3(0.16, 0, 1) };
  c.footR = { p: v3(o.rx ?? r.footR.x, r.footR.y + (o.ry || 0), o.rz), q: rot(o.rp || 0, o.ro ?? -22), knee: v3(-0.26, 0, 1) };
  return c;
};
const kneeling = (R, y, o = {}) => {
  const r = R.r;
  return {
    pelvis: v3(0, y, -0.02),
    pelvisQ: rot(o.pp ?? 6, o.py ?? -16, 0),
    footL: { p: v3(0.13, r.footL.y, 0.31), q: rot(0, 6), knee: v3(0.22, 0, 1) },
    footR: { p: v3(-0.17, 0.112, -0.4), q: rot(66, -8), knee: v3(-0.12, -1, 0.6) }
  };
};
/** T : avancement de la boucle (0..1) ; f : numéro d'image */
const CREW = {
  gunner(R, T, f, fire) {
    const a = Math.sin(TAU * T),
      j = fire ? k => Math.sin(f * 2.4 + k * 1.9) * 0.6 + Math.sin(f * 3.9 + k) * 0.4 : () => 0,
      b = fire ? 0.0035 : 0,
      c = standing(R, {
        y: -0.1 + 0.004 * a + b * j(1),
        z: -0.06 + (fire ? -0.012 : 0),
        pp: 8,
        tp: 17 + 0.8 * a + 0.9 * j(2) + (fire ? 2 : 0),
        ty: 2.5 * a * (fire ? 0.2 : 1),
        tr: 0.7 * j(3),
        hp: 9 + (fire ? 2.5 : 0) + 0.9 * j(4),
        hy: fire ? 0 : 9 * sweep(T),
        lx: 0.16,
        lz: 0.13,
        rx: -0.17,
        rz: -0.2
      });
    R.body(c);
    R.legs(c);
    // poignées fixes par rapport au sol : elles appartiennent à l'arme
    for (const s of ['L', 'R']) {
      const x = s === 'L' ? 1 : -1;
      c['hand' + s] = v3(0.13 * x + b * j(5), 1.15 + b * j(6), 0.35 + (fire ? 0.008 * j(7) : 0));
      c['pole' + s] = v3(0.85 * x, -0.75, -0.25);
    }
    slung(R);
    R.arms(c);
  },
  gunnerfire: (R, T, f) => CREW.gunner(R, T, f, true),
  kneel(R, T, f, fire) {
    const a = Math.sin(TAU * T),
      c = kneeling(R, 0.53 + 0.003 * a);
    let kick = 0;
    if (fire) for (const s of [1, 9, 17]) kick = Math.max(kick, f >= s ? Math.exp(-(f - s) * 0.75) : 0);
    c.torsoQ = rot(13 - 2.4 * kick + 0.5 * a, -26, 0);
    c.headQ = rot(7 - 1.2 * kick, fire ? 0 : 3 * sweep(T), -9);
    R.body(c);
    R.legs(c);
    shoulderGun(R, rot(-1.6 * kick + 0.4 * a, fire ? 0 : 3 * sweep(T), 0), kick);
    c.poleL = v3(0.35, -1, 0.1);
    R.arms(c);
  },
  kneelfire: (R, T, f) => CREW.kneel(R, T, f, true),
  prone(R, T) {
    const a = Math.sin(TAU * T),
      r = R.r,
      c = {
        pelvis: v3(0, 0.15, 0),
        pelvisQ: rot(88, 0, 0),
        torsoQ: rot(68 + 0.7 * a, 0, 0, -7),
        headQ: rot(6 + 0.6 * a, 3 * sweep(T), -7),
        footL: { p: v3(0.3, 0.115, -0.83), q: rot(80, 58), knee: v3(0.5, -0.9, 0) },
        footR: { p: v3(-0.24, 0.115, -0.85), q: rot(80, -52), knee: v3(-0.5, -0.9, 0) }
      };
    R.body(c);
    R.legs(c);
    const q = rot(0.4 * a, 1.5 * sweep(T), 0),
      G = R.gunRot(v3(0, 0, 1).applyQuaternion(q), v3(0, 1, 0));
    R.set('weapon', G, v3(-0.07, 0.31, 0.62).add(r.handR.clone().sub(r.butt).applyQuaternion(G)));
    c.poleL = v3(0.75, -1, 0.1);
    c.poleR = v3(-0.85, -1, -0.1);
    R.arms(c);
  },
  load(R, T) {
    const t = T * 2.4,
      seg = (a, b) => smooth(t, a, b),
      down = seg(0.05, 0.5) * (1 - seg(0.68, 1.08)), // penché vers la pile
      lift = seg(0.68, 1.1) * (1 - seg(1.95, 2.35)),
      push = seg(1.15, 1.5) * (1 - seg(1.75, 2.1)),
      side = seg(0.0, 0.4) * (1 - seg(0.85, 1.25)),
      c = standing(R, {
        y: -0.06 - 0.31 * down - 0.03 * push,
        x: -0.06 * down,
        z: -0.02 - 0.16 * down + 0.1 * push,
        pp: 6 + 30 * down + 5 * push,
        py: -26 * side,
        tp: 9 + 47 * down + 13 * push - 6 * lift * (1 - push),
        ty: -44 * side,
        hp: 14 + 26 * down - 4 * push,
        hy: -40 * side,
        lx: 0.16,
        lz: 0.17,
        rx: -0.17,
        rz: -0.17,
        rp: 14 * push,
        ry: 0.012 * push
      });
    R.body(c);
    R.legs(c);
    // mains : pile (à droite, 0,38 m de haut) -> contre la poitrine -> culasse, 1,2 m
    const pile = v3(-0.5, 0.42, 0.28),
      chest = v3(-0.04, 1.14, 0.3),
      breech = v3(0, LOAD.y, LOAD.z),
      rest = v3(0, 1.0, 0.3),
      p = rest
        .clone()
        .lerp(pile, seg(0.02, 0.5) * (1 - seg(0.68, 1.12)))
        .lerp(chest, lift * (1 - push))
        .lerp(breech, push),
      along = v3(0.35, 0, 1)
        .lerp(v3(0, 0, 1), lift)
        .normalize(),
      hold = t > 0.35 && t < 1.95 ? 1 : 0.6;
    p.y += 0.05 * Math.sin(Math.PI * clamp((t - 0.7) / 0.5));
    c.handL = p
      .clone()
      .addScaledVector(along, 0.15 * hold)
      .add(v3(0.07, -0.02, 0));
    c.handR = p
      .clone()
      .addScaledVector(along, -0.16 * hold)
      .add(v3(-0.07, -0.02, 0));
    c.poleL = v3(0.9, -0.6, -0.3).applyQuaternion(R.M.torso.q);
    c.poleR = v3(-0.9, -0.6, -0.3).applyQuaternion(R.M.torso.q);
    slung(R);
    R.arms(c);
  },
  spot(R, T) {
    const a = Math.sin(TAU * T * 2),
      look = 24 * sweep(T),
      c = standing(R, {
        y: -0.018 + 0.002 * a,
        x: 0.012 * Math.sin(TAU * T),
        pp: 1,
        py: look * 0.25,
        tp: 3 + 0.7 * a,
        ty: look * 0.6,
        hp: 2,
        hy: look,
        lz: 0.06,
        lx: 0.15,
        rz: -0.09,
        rx: -0.15
      }),
      h = R.r.head.y;
    R.body(c);
    R.legs(c);
    c.handL = R.at('head', v3(0.066, h + 0.145, 0.185));
    c.handR = R.at('head', v3(-0.066, h + 0.145, 0.185));
    c.poleL = v3(0.8, -1, 0.1).applyQuaternion(R.M.torso.q);
    c.poleR = v3(-0.8, -1, 0.1).applyQuaternion(R.M.torso.q);
    slung(R);
    R.arms(c);
  },
  cover(R, T, f) {
    const a = Math.sin(TAU * T * 2),
      j = Math.sin(f * 2.2) * 0.35,
      r = R.r,
      c = {
        pelvis: v3(0, 0.36 + 0.004 * a, -0.16),
        pelvisQ: rot(24, 0, 0),
        torsoQ: rot(50 + 1.5 * a + j, 5, 0),
        headQ: rot(44 + 2.5 * a + j, 9 * Math.sin(TAU * T), 5),
        footL: { p: v3(0.17, r.footL.y, 0.12), q: rot(0, 16), knee: v3(0.32, 0.4, 1) },
        footR: { p: v3(-0.16, r.footR.y + 0.03, -0.14), q: rot(22, -16), knee: v3(-0.32, 0.2, 1) }
      };
    R.body(c);
    R.legs(c);
    const h = r.head.y;
    c.handL = R.at('head', v3(0.07, h + 0.31, -0.03));
    c.handR = R.at('head', v3(-0.13, h + 0.24, 0.02));
    c.poleL = v3(0.9, 0.1, 0.6).applyQuaternion(R.M.torso.q);
    c.poleR = v3(-0.9, -0.2, 0.6).applyQuaternion(R.M.torso.q);
    slung(R);
    R.arms(c);
  },
  idle(R, T) {
    const a = Math.sin(TAU * T * 3),
      w = Math.sin(TAU * T),
      look = 32 * sweep(T),
      c = standing(R, {
        y: -0.012 + 0.002 * a,
        x: 0.022 * w,
        pr: 1.4 * w,
        tp: 3.5 + 0.9 * a,
        ty: 3 + look * 0.16,
        tr: -1.2 * w,
        hp: 4 + 3 * Math.sin(TAU * T * 2 + 1),
        hy: look,
        lz: 0.05,
        lx: 0.13,
        rz: -0.07,
        rx: -0.15,
        ro: -26
      });
    R.body(c);
    R.legs(c);
    if (R.hasShield) R.carry('shield', new Q4(), v3(0, 0, 0));
    R.carry('weapon', rot(9 + 0.6 * a, 2, 0), v3(0.0, -0.05, 0.005));
    R.arms(c);
  }
};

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
  shield: /^(patrol|crouch|stalk|jog|run|dash|kneel|fire.+)$/,
  gun: /^(shield|rush)$/
};
/** texture d'animation RGBA16F : largeur BONES.length*3 (3 lignes 3x4 par os), hauteur ANIM_ROWS. restPivots vient de buildSoldierGeometry() */
export function buildAnimTexture(restPivots, crew = true) {
  const R = new Rig(restPivots),
    W = BONES.length * 3,
    data = new Float32Array(W * ANIM_ROWS * 4),
    m = new M4(),
    one = v3(1, 1, 1),
    miss = {},
    skip = SKIP[restPivots.shield ? 'shield' : 'gun'],
    fireFoot = footCycle(restPivots, FIRE);
  for (const [name, c] of Object.entries(CLIPS)) {
    if (skip.test(name) || (c.crew && !crew && !c.both)) continue;
    R.maxMiss = R.legMiss = 0;
    const g = c.yaw !== undefined ? FIRE : GAITS[name] && (name === 'run' && restPivots.shield ? { ...GAITS.run, ...HEAVY_RUN } : GAITS[name]),
      foot = c.yaw !== undefined ? fireFoot : g && footCycle(restPivots, g);
    for (let f = 0; f < c.count; f++) {
      if (g) poseGait(R, g, foot, (f / c.count) * c.cyc, f / c.count, c.yaw);
      else if (c.death) poseDeath(R, c.death, f);
      else if (c.crew) CREW[name](R, f / c.count, f);
      else if (name === 'stun') poseStun(R, f / c.count);
      else if (/^crawl/.test(name)) poseCrawl(R, f / c.count, name === 'crawldie');
      else if (/^writhe/.test(name)) poseWrithe(R, f / c.count, name === 'writhedie');
      else if (name === 'curl') poseCurl(R);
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
  // demi-précision pour la carte graphique (2 fois moins de mémoire) ; la copie exacte reste lisible par le processeur (S.point)
  const half = new Uint16Array(data.length),
    toHalf = THREE.DataUtils.toHalfFloat;
  for (let i = 0; i < data.length; i++) if (data[i]) half[i] = toHalf(data[i]);
  const t = new THREE.DataTexture(half, W, ANIM_ROWS, THREE.RGBAFormat, THREE.HalfFloatType);
  t.magFilter = t.minFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  t.userData = { miss, data };
  return t; // miss : [main, jambe] hors de portée par clip, en mètres (contrôle)
}

// ------------------------------------------------------------------ allègement
/** Version de loin : une coque par os. [os, côtés, positions des anneaux le long de l'axe (0 à 1), axe imposé, demi-tranche regardée, bouts fermés]
 *  Une réduction automatique troue les membres ; ici chaque os reste un volume plein, à peine plus gros que l'original. */
const SHELL = [
    ['head', 6, [0.02, 0.38, 0.62, 0.97], 'y', 0.16, 2],
    ['torso', 8, [-0.1, 0.4, 0.74, 0.97], 'y', 0.14, 2],
    ['pelvis', 6, [0.04, 0.96], 'y', 0.3, 1],
    ['armL', 5, [0.04, 0.97], 0, 0.3, 2],
    ['armR', 5, [0.04, 0.97], 0, 0.3, 2],
    ['foreL', 4, [0.02, 0.66, 0.99], 0, 0.2, 2],
    ['foreR', 4, [0.02, 0.66, 0.99], 0, 0.2, 2],
    ['thighL', 5, [0.03, 0.97], 0, 0.22, 0],
    ['thighR', 5, [0.03, 0.97], 0, 0.22, 0],
    ['shinL', 5, [0.02, 0.4, 0.98], 0, 0.18, 1],
    ['shinR', 5, [0.02, 0.4, 0.98], 0, 0.18, 1],
    ['footL', 4, [0.03, 0.5, 0.97], 'z', 0.2, 1],
    ['footR', 4, [0.03, 0.5, 0.97], 'z', 0.2, 1],
    ['weapon', 4, [0.01, 0.4, 0.5, 0.99], 'gun', 0.05, 3],
    ['shield', 4, [0.01, 0.99], 'y', 0.5, 3]
  ],
  /** la même en plus simple, pour les ombres */
  SHADE = [
    ['head', 5, [0.02, 0.6, 0.97], 'y', 0.2, 2],
    ['torso', 5, [-0.1, 0.74, 0.97], 'y', 0.2, 2],
    ['pelvis', 4, [0.04, 0.96], 'y', 0.3, 0],
    ['armL', 3, [0.04, 0.97], 0, 0.3, 0],
    ['armR', 3, [0.04, 0.97], 0, 0.3, 0],
    ['foreL', 3, [0.02, 0.99], 0, 0.3, 0],
    ['foreR', 3, [0.02, 0.99], 0, 0.3, 0],
    ['thighL', 4, [0.03, 0.97], 0, 0.22, 0],
    ['thighR', 4, [0.03, 0.97], 0, 0.22, 0],
    ['shinL', 4, [0.02, 0.98], 0, 0.25, 0],
    ['shinR', 4, [0.02, 0.98], 0, 0.25, 0],
    ['footL', 4, [0.03, 0.97], 'z', 0.4, 3],
    ['footR', 4, [0.03, 0.97], 'z', 0.4, 3],
    ['weapon', 3, [0.01, 0.42, 0.99], 'gun', 0.12, 0],
    ['shield', 4, [0.01, 0.99], 'y', 0.5, 0]
  ];
/** construit les coques de `spec` à partir du maillage détaillé (idx : ses triangles) et renvoie leurs triangles */
function shells(spec, idx, pos, nor, uv, bone, rest) {
  const out = [],
    tris = {}, // triangles d'origine par os : [i, j, k, centre, normale]
    V = i => new V3().fromArray(pos, i * 3),
    NEXT = { armL: 'foreL', armR: 'foreR', foreL: 'handL', foreR: 'handR', thighL: 'shinL', thighR: 'shinR', shinL: 'footL', shinR: 'footR' };
  for (let i = 0; i < idx.length; i += 3) {
    const [a, b, c] = [idx[i], idx[i + 1], idx[i + 2]],
      A = V(a),
      B = V(b),
      C = V(c),
      n = B.clone().sub(A).cross(C.clone().sub(A));
    if (n.lengthSq() < 1e-14) continue;
    (tris[bone[a * 3]] || (tris[bone[a * 3]] = [])).push({ i: [a, b, c], A, B, C, n: n.normalize(), m: A.clone().add(B).add(C).divideScalar(3) });
  }
  for (const [name, sides, at, how, win, caps] of spec) {
    const b = BONES.indexOf(name),
      T = tris[b];
    if (!T) continue;
    const pts = T.flatMap(t => [t.A, t.B, t.C]),
      ax = v3(0, 1, 0);
    if (how === 'z') ax.set(0, 0, 1);
    else if (how === 'gun' && rest.muzzle0 && rest.butt) ax.copy(rest.muzzle0).sub(rest.butt).normalize();
    else if (!how && rest[name] && rest[NEXT[name]]) ax.copy(rest[NEXT[name]]).sub(rest[name]).normalize();
    // repère de la section : u vers la droite, w vers le haut ou l'avant
    const u = Math.abs(ax.x) > 0.8 ? v3(0, 0, 1) : v3(1, 0, 0);
    u.addScaledVector(ax, -u.dot(ax)).normalize();
    const w = ax.clone().cross(u),
      H = pts.map(p => p.dot(ax)).sort((p, q) => p - q),
      h0 = H[Math.floor(H.length * 0.01)],
      h1 = H[Math.floor(H.length * 0.99)],
      grow = name === 'weapon' ? 0.012 : name === 'torso' || name === 'pelvis' ? 0.004 : name === 'shield' ? 0 : 0.012,
      rings = at.map(k => {
        const h = h0 + (h1 - h0) * k,
          // au moins les six points les plus proches
          lim = pts.map(p => Math.abs(p.dot(ax) - h)).sort((p, q) => p - q)[Math.min(pts.length - 1, 17)] + 1e-4,
          near = pts.filter(p => Math.abs(p.dot(ax) - h) < Math.max(lim, (h1 - h0) * win)),
          c = ax.clone().multiplyScalar(h);
        // centre de la tranche, puis avancée de la matière dans chaque direction ; les pointes isolées (antenne) ne comptent pas
        const ext = d => {
          const q = near.map(p => p.dot(d)).sort((p, r) => r - p);
          return q[Math.min(q.length - 1, Math.floor(q.length * 0.04))];
        };
        const cu = (ext(u) - ext(u.clone().negate())) / 2,
          cw = (ext(w) - ext(w.clone().negate())) / 2;
        c.addScaledVector(u, cu).addScaledVector(w, cw);
        const R = [];
        for (let i = 0; i < sides; i++) {
          const g = ((i + 0.5) / sides) * TAU,
            d = u.clone().multiplyScalar(Math.cos(g)).addScaledVector(w, Math.sin(g));
          // coin d'une boîte si quatre côtés, sommet du polygone sinon
          const r = sides === 4 ? null : Math.max(0.012, (ext(d) - c.dot(d)) * (sides === 3 ? 1.35 : 1.06) + grow);
          const p =
            sides === 4
              ? c
                  .clone()
                  .addScaledVector(u, Math.sign(Math.cos(g)) * ((ext(u) + ext(u.clone().negate())) * 0.46 + grow))
                  .addScaledVector(w, Math.sign(Math.sin(g)) * ((ext(w) + ext(w.clone().negate())) * 0.46 + grow))
              : c.clone().addScaledVector(d, r);
          R.push({ p, d });
        }
        R.c = c;
        return R;
      });
    /** une face : sommets à elle, texture reprise du triangle d'origine le plus proche de même orientation */
    const face = (P, N) => {
      const m = P.reduce((s, p) => s.add(p), v3(0, 0, 0)).divideScalar(P.length),
        fn = P[1].clone().sub(P[0]).cross(P[2].clone().sub(P[0])).normalize();
      let best = null,
        bd = 1e9;
      for (const t of T) {
        const d = t.m.distanceTo(m) + 0.12 * (1 - t.n.dot(fn));
        if (d < bd) {
          bd = d;
          best = t;
        }
      }
      const [i, j, k] = best.i,
        e1 = best.B.clone().sub(best.A),
        e2 = best.C.clone().sub(best.A),
        d11 = e1.dot(e1),
        d12 = e1.dot(e2),
        d22 = e2.dot(e2),
        den = d11 * d22 - d12 * d12 || 1,
        uvc = [0, 1].map(o => (uv[i * 2 + o] + uv[j * 2 + o] + uv[k * 2 + o]) / 3),
        span = Math.max(...[i, j, k].map(q => Math.hypot(uv[q * 2] - uvc[0], uv[q * 2 + 1] - uvc[1]))),
        base = pos.length / 3;
      P.forEach((p, q) => {
        const r = p.clone().sub(m),
          a = (r.dot(e1) * d22 - r.dot(e2) * d12) / den,
          c = (r.dot(e2) * d11 - r.dot(e1) * d12) / den;
        let du = a * (uv[j * 2] - uv[i * 2]) + c * (uv[k * 2] - uv[i * 2]),
          dv = a * (uv[j * 2 + 1] - uv[i * 2 + 1]) + c * (uv[k * 2 + 1] - uv[i * 2 + 1]);
        const l = Math.hypot(du, dv),
          f = l > span ? span / l : 1;
        pos.push(p.x, p.y, p.z);
        nor.push(N[q].x, N[q].y, N[q].z);
        uv.push(uvc[0] + du * f, uvc[1] + dv * f);
        bone.push(b, -1, /^arm/.test(name) ? 0.4 : 0);
      });
      for (let q = 1; q < P.length - 1; q++) out.push(base, base + q, base + q + 1);
    };
    const soft = (d, n, k) => d.clone().multiplyScalar(k).add(n).normalize();
    for (let r = 0; r < rings.length - 1; r++)
      for (let i = 0; i < sides; i++) {
        const j = (i + 1) % sides,
          A = rings[r][i],
          B = rings[r][j],
          C = rings[r + 1][j],
          E = rings[r + 1][i],
          n = B.p.clone().sub(A.p).cross(E.p.clone().sub(A.p)).normalize();
        face([A.p, B.p, C.p, E.p], [soft(A.d, n, 1.2), soft(B.d, n, 1.2), soft(C.d, n, 1.2), soft(E.d, n, 1.2)]);
      }
    const lid = (R, s) => {
      const L = s > 0 ? R : [...R].reverse(),
        n = ax.clone().multiplyScalar(s);
      face(
        L.map(q => q.p),
        L.map(q => soft(q.d, n, 0.5))
      );
    };
    if (caps & 1) lid(rings[0], -1);
    if (caps & 2) lid(rings[rings.length - 1], 1);
  }
  return out;
}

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
      bone.push(bi, -1, /^arm/.test(BONES[bi]) ? 0.2 : 0); // 0,2 : bras, porte le brassard
    }
    const n = g.index ? g.index.count : P.count;
    for (let i = 0; i < n; i++) idx.push(a + (g.index ? g.index.getX(i) : i));
  }
  const body = idx.length,
    farProps = [],
    caps = [], // dessus des plaies, os et entrailles : de près
    farCaps = []; // les mêmes, vus de loin
  /** tube de section polygonale le long de pts, rayons rs ; code : voir l'attribut bone */
  const tube = (L, b, other, code, pts, rs, n, flat) => {
    const a = pos.length / 3,
      m = pts.length,
      up = v3(0, 0, 1);
    for (let i = 0; i < m; i++) {
      const t = pts[Math.min(m - 1, i + 1)]
          .clone()
          .sub(pts[Math.max(0, i - 1)])
          .normalize(),
        x = up.clone().addScaledVector(t, -up.dot(t));
      if (x.lengthSq() < 1e-4) x.set(1, 0, 0);
      x.normalize();
      const y = t.clone().cross(x);
      for (let k = 0; k < n; k++) {
        const g = ((k + 0.5) / n) * TAU,
          c = Math.cos(g),
          s = Math.sin(g) * (flat || 1);
        pos.push(pts[i].x + (x.x * c + y.x * s) * rs[i], pts[i].y + (x.y * c + y.y * s) * rs[i], pts[i].z + (x.z * c + y.z * s) * rs[i]);
        v.copy(x).multiplyScalar(c).addScaledVector(y, s).normalize();
        if (i === 0 || i === m - 1) v.addScaledVector(t, i ? 0.7 : -0.7).normalize();
        nor.push(v.x, v.y, v.z);
        uv.push(0.5, 0.5);
        bone.push(BONES.indexOf(b), other ? BONES.indexOf(other) : -1, code);
      }
    }
    for (let i = 0; i < m - 1; i++)
      for (let k = 0; k < n; k++) {
        const p = a + i * n + k,
          q = a + i * n + ((k + 1) % n);
        L.push(p, q, q + n, p, q + n, p + n);
      }
    for (let k = 1; k < n - 1; k++) {
      L.push(a, a + k + 1, a + k);
      const e = a + (m - 1) * n;
      L.push(e, e + k, e + k + 1);
    }
  };
  if (cloud.torso) {
    // équipement en option, porté dans le dos : lance-roquettes, couverture roulée, musette
    const code = (o, col) => -(Math.log2(o) * 8 + col),
      back = Math.min(...cloud.torso.filter(p => p.y > 1.15).map(p => p.z)), // arrière du sac déjà présent
      top = Math.max(...cloud.torso.filter(p => p.z < back + 0.12).map(p => p.y)),
      A = v3(0.21, 0.98, back - 0.02),
      B = v3(-0.17, 1.92, back + 0.03),
      at = k => A.clone().lerp(B, k),
      rpg = code(OPT.rpg, 1),
      nose = code(OPT.rpg, 2);
    tube(idx, 'torso', null, rpg, [at(0), at(0.05), at(0.09), at(0.74)], [0.052, 0.042, 0.026, 0.026], 7);
    tube(idx, 'torso', null, nose, [at(0.73), at(0.79), at(0.88), at(1)], [0.026, 0.05, 0.046, 0.008], 7);
    tube(idx, 'torso', null, rpg, [at(0.33).add(v3(0, 0, -0.02)), at(0.36).add(v3(0.03, -0.06, -0.1))], [0.02, 0.016], 4);
    tube(farProps, 'torso', null, rpg, [at(-0.02), at(0.74)], [0.052, 0.04], 3);
    tube(farProps, 'torso', null, nose, [at(0.73), at(0.86), at(1.02)], [0.04, 0.074, 0.01], 3);
    const y = Math.min(1.56, top + 0.03),
      z = back + 0.09,
      roll = code(OPT.roll, 3);
    tube(idx, 'torso', null, roll, [v3(-0.24, y, z), v3(-0.21, y, z), v3(0.21, y, z), v3(0.24, y, z)], [0.05, 0.078, 0.078, 0.05], 8);
    tube(farProps, 'torso', null, roll, [v3(-0.25, y, z), v3(0.25, y, z)], [0.09, 0.09], 4);
    const bag = code(OPT.bag, 4);
    tube(
      idx,
      'torso',
      null,
      bag,
      [v3(0.25, 1.17, -0.06), v3(0.25, 1.12, -0.06), v3(0.25, 0.86, -0.06), v3(0.25, 0.83, -0.06)],
      [0.09, 0.12, 0.125, 0.09],
      6,
      0.6
    );
    tube(farProps, 'torso', null, bag, [v3(0.26, 1.18, -0.06), v3(0.26, 0.82, -0.06)], [0.13, 0.13], 4, 0.7);
  }
  const solid = idx.length; // au-delà : les plaies, inutiles tant que personne n'est mutilé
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
      const o2 = o.clone(),
        V = i => new V3().fromArray(pos, (a + i) * 3),
        w = V(0).sub(o).cross(V(1).sub(o)).dot(d) > 0,
        tri = (i, k, l, L = idx) => (w ? L.push(a + i, a + k, a + l) : L.push(a + i, a + l, a + k));
      for (let i = 0; i < n; i++) {
        const k = (i + 1) % n;
        tri(i, k, n + i);
        tri(k, n + k, n + i);
        tri(n + i, n + k, 2 * n, caps);
      }
      // os qui dépasse de la chair ; entrailles sous un buste coupé
      const waist = out === 'torso',
        bw = waist ? 0.03 : out === 'head' ? 0.022 : /thigh|shin/.test(out) ? 0.021 : 0.015,
        far = o2.clone().addScaledVector(d, r * (waist ? 0.75 : 1.05));
      if (waist) o2.z -= 0.06;
      tube(caps, b, other, 2.2, [o2, far.setZ(waist ? o2.z : far.z).add(v3(0.008, 0, 0.006))], [bw, bw * 0.8], 5);
      if (waist) {
        const g = side ? 1 : -1,
          low = o.y;
        for (const [x0, z0, l, w] of side
          ? [
              [-0.07, 0.03, 0.2, 0.026],
              [0.045, 0.05, 0.27, 0.03],
              [0.0, 0.0, 0.14, 0.034]
            ]
          : [[0.05, 0.03, 0.05, 0.034]])
          tube(
            caps,
            b,
            other,
            3,
            [
              v3(x0, low, z0),
              v3(x0 + 0.03, low - g * l * 0.45, z0 + 0.05),
              v3(x0 - 0.02, low - g * l * 0.85, z0 + 0.06),
              v3(x0 + 0.05, low - g * l, z0 + 0.03),
              v3(x0 + 0.07, low - g * l * 0.7, z0 + 0.07)
            ],
            [w * 0.8, w, w * 1.1, w, w * 0.6],
            5
          );
      }
      // de loin : une simple pointe rouge
      const c0 = pos.length / 3;
      for (let i = 0; i < 4; i++) put(r * 1.05, r * 0.05, (i / 4) * TAU, 1.3);
      put(0, r * 0.55, 0, 1.6);
      for (let i = 0; i < 4; i++) {
        const k = (i + 1) % 4;
        w ? farCaps.push(c0 + i, c0 + k, c0 + 4) : farCaps.push(c0 + i, c0 + 4, c0 + k);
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
  // versions de loin et d'ombre : sommets à part, un volume plein par os
  const first = idx.slice(0, body),
    low = shells(SHELL, first, pos, nor, uv, bone, rest),
    shade = [...shells(SHADE, first, pos, nor, uv, bone, rest), ...farProps];
  low.push(...farProps);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(nor), 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uv), 2));
  geometry.setAttribute('bone', new THREE.BufferAttribute(new Float32Array(bone), 3));
  // index : [ détaillé | plaies | plaies de loin | de loin | ombre ] ; on dessine toujours une plage d'un seul tenant
  idx.push(...caps);
  const near = idx.length;
  idx.push(...farCaps, ...low, ...shade);
  geometry.setIndex(new THREE.BufferAttribute(pos.length > 196605 ? new Uint32Array(idx) : new Uint16Array(idx), 1));
  geometry.boundingSphere = new THREE.Sphere(v3(0, 0.9, 0), 2.2);
  geometry.userData.part = { solid, near, caps: farCaps.length, low: low.length, shade: shade.length };
  return { geometry, restPivots: rest };
}

// ------------------------------------------------------------------ shaders
/** aAnim = (ligne A, ligne B, mélange, masque d'os coupés) ; aAnim2 = (ligne C, ligne D, mélange, poids de cette seconde pose) ;
 *  aGore = (buste plié vers x, vers z, tirage des plaies + sang, brûlure) ; bone : voir JOINTS. Poids négatif : pose figée d'un autre repère. */
export const SOLDIER_VERT = {
  pars: /* glsl */ `
    attribute vec3 bone; attribute vec4 aAnim, aAnim2, aGore; uniform highp sampler2D uAnimTex;
    vec4 sB0, sB1, sB2; bool sHid; int sB;
    vec4 sRow( int x, int a, int b, float k ) { return k < .001 ? texelFetch( uAnimTex, ivec2( x, a ), 0 ) : mix( texelFetch( uAnimTex, ivec2( x, a ), 0 ), texelFetch( uAnimTex, ivec2( x, b ), 0 ), k ); }
    void soldierBone() {
      sB = int( bone.x + .5 );
      int m = int( aAnim.w + .5 ), n = int( bone.y + .5 ), x = sB * 3, a = int( aAnim.x + .5 ), b = int( aAnim.y + .5 );
      sHid = ( ( m >> sB ) & 1 ) == 1 || ( bone.y > -.5 && ( ( m >> n ) & 1 ) == 0 );
      if ( bone.z < -.5 && ( ( m >> ( int( .5 - bone.z ) >> 3 ) ) & 1 ) == 0 ) sHid = true;
      if ( sHid ) { sB0 = sB1 = sB2 = vec4( 0. ); return; }
      sB0 = sRow( x, a, b, aAnim.z ); sB1 = sRow( x + 1, a, b, aAnim.z ); sB2 = sRow( x + 2, a, b, aAnim.z );
      if ( aAnim2.w > .001 ) {
        int c = int( aAnim2.x + .5 ), d = int( aAnim2.y + .5 );
        sB0 = mix( sB0, sRow( x, c, d, aAnim2.z ), aAnim2.w ); sB1 = mix( sB1, sRow( x + 1, c, d, aAnim2.z ), aAnim2.w ); sB2 = mix( sB2, sRow( x + 2, c, d, aAnim2.z ), aAnim2.w );
      } else if ( aAnim2.w < -.001 ) {
        int c = int( aAnim2.x + .5 ); float t = cos( aAnim2.z ), s = sin( aAnim2.z );
        vec4 p0 = texelFetch( uAnimTex, ivec2( x, c ), 0 ), p1 = texelFetch( uAnimTex, ivec2( x + 1, c ), 0 ), p2 = texelFetch( uAnimTex, ivec2( x + 2, c ), 0 );
        sB0 = mix( sB0, p0 * t + p2 * s + vec4( 0., 0., 0., aGore.x ), -aAnim2.w ); sB1 = mix( sB1, p1 + vec4( 0., 0., 0., aAnim2.y ), -aAnim2.w ); sB2 = mix( sB2, p2 * t - p0 * s + vec4( 0., 0., 0., aGore.y ), -aAnim2.w );
      }
    }
    vec3 sTurn( vec3 p, vec3 ax, float a ) { float c = cos( a ); return p * c + cross( ax, p ) * sin( a ) + ax * dot( ax, p ) * ( 1. - c ); }
    // soubresaut : le haut du corps plie dans le sens du coup, la tête davantage
    vec3 soldierBend( vec3 p, float k ) {
      float a = length( aGore.xy );
      if ( a < .004 || aAnim2.w < 0. || sB == 0 || ( sB > 6 && sB < 13 ) ) return p;
      vec3 ax = vec3( aGore.y, 0., -aGore.x ) / a;
      if ( sB == 2 ) p = sTurn( p - vec3( 0., 1.52, 0. ) * k, ax, a * .9 ) + vec3( 0., 1.52, 0. ) * k;
      return sTurn( p - vec3( 0., .96, 0. ) * k, ax, a ) + vec3( 0., .96, 0. ) * k;
    }`,
  normal: /* glsl */ `
    soldierBone(); vec3 objectNormal = soldierBend( normalize( vec3( dot( sB0.xyz, normal ), dot( sB1.xyz, normal ), dot( sB2.xyz, normal ) ) + vec3( 0., 1e-5, 0. ) ), 0. );`,
  transform: /* glsl */ `
    vec3 transformed; { vec4 sp = vec4( position, 1. ); transformed = sHid ? vec3( 0. ) : soldierBend( vec3( dot( sB0, sp ), dot( sB1, sp ), dot( sB2, sp ) ), 1. ); }`,
  vary: /* glsl */ `
    varying vec3 vSP, vSG; varying vec4 vSC; uniform vec4 uJoint[ 10 ];
    // distance (au repos) à l'articulation tranchée la plus proche : l'étoffe est trempée tout autour
    float sCut( vec3 p ) {
      int m = int( aAnim.w + .5 ); float c = 9.;
      if ( ( m & 32767 ) != 0 ) for ( int i = 0; i < 10; i ++ ) {
        int e = int( uJoint[ i ].w + .5 ), o = e / 16; e -= o * 16;
        if ( ( ( m >> e ) & 1 ) != ( ( m >> o ) & 1 ) ) c = min( c, distance( p, uJoint[ i ].xyz ) );
      }
      return c;
    }\n`,
  // l'arme ne se tache pas ; aGore.z = tirage des plaies (partie entière) + quantité de sang
  varyOut:
    '\nvSP = position; vSG = vec3( bone.z < -.5 ? -float( int( .5 - bone.z ) & 7 ) : bone.z, sB == 13 ? 0. : fract( aGore.z ), aGore.w ); vSC = vec4( sCut( position ), floor( aGore.z ), float( ( int( aAnim.w + .5 ) >> 18 ) & 3 ), float( ( int( aAnim.w + .5 ) >> 20 ) & 1 ) );\n'
};
/** chair des plaies, taches de sang autour des impacts et des moignons, uniforme carbonisé (bruit fixé au corps) */
const SOLDIER_FRAG = {
  pars: /* glsl */ `
    varying vec3 vSP, vSG; varying vec4 vSC; uniform vec4 uBand, uDrap, uBord; uniform vec3 uRim; float sWet = 0., sFond = 0., sVif = 0., sMort = 0.;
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
    #if defined( FURTIF ) && defined( USE_COLOR )
      sFond = vColor.r < -1.5 ? 0. : clamp( -vColor.r, 0., 1. ); sVif = vSC.w * ( 1. - sFond ); sMort = clamp( -2. - vColor.r, 0., 1. );
    #endif
    if ( vSG.x > .5 ) {
      float n = sN( vSP * 90. );
      diffuseColor.rgb = mix( mix( vec3( .075, .002, .002 ), vec3( .25, .009, .008 ), n ), vec3( .42, .33, .23 ), smoothstep( 1.66, 1.74, vSG.x + n * .08 ) );
      if ( vSG.x > 2.6 ) diffuseColor.rgb = mix( vec3( .16, .012, .012 ), vec3( .40, .11, .085 ), smoothstep( .3, .8, sN( vSP * 60. ) ) );
      sWet = 1.;
      // aucune goutte de sang sur ce corps : plaie cautérisée
      if ( vSG.y < .01 ) { diffuseColor.rgb *= vec3( .26, .32, .36 ); sWet = 0.; }
    } else {
      if ( vSG.x < -.5 ) {
        // équipement en option : couleurs unies, un peu usées
        float c = -vSG.x; vec3 k = c < 1.5 ? vec3( .052, .056, .036 ) : c < 2.5 ? vec3( .115, .125, .055 ) : c < 3.5 ? vec3( .150, .120, .075 ) : vec3( .095, .088, .055 );
        diffuseColor.rgb = k * ( .72 + .56 * sN( vSP * 22. ) );
      } else {
        // trois teintes de tenue dans la foule
        float t = vSC.z;
        diffuseColor.rgb *= mix( vec3( 1. ), t < .5 ? vec3( 1. ) : t < 1.5 ? vec3( 1.28, 1.05, .78 ) : t < 2.5 ? vec3( .70, .80, .80 ) : vec3( 1.26, 1.20, 1.08 ), nmTex.b );
        // brassard de l'ennemi, plus large vu de loin ; masqué sur un furtif non détecté
        float bd = uBand.a * ( 1. - .85 * sFond );
        // vivant : drap au soleil, uni de loin où l'écran ne rendrait pas mieux ; de plus près il garde les teintes, les plis et l'usure ; les armes restent sombres
        if ( sVif > 0. ) {
          float l = dot( diffuseColor.rgb, vec3( .3, .59, .11 ) );
          vec3 uni = uDrap.rgb * ( .5 + .5 * smoothstep( .0, .3, l ) ), tenue = mix( uDrap.rgb, diffuseColor.rgb * ( dot( uDrap.rgb, vec3( .3, .59, .11 ) ) / max( l, .01 ) ), .6 ) * ( .1 + 1.2 * l / ( l + .45 * dot( uTint, vec3( .3, .59, .11 ) ) + .01 ) );
          diffuseColor.rgb = mix( diffuseColor.rgb, mix( uni, tenue, uBord.a ), sVif * uDrap.a * ( .25 + .75 * nmTex.b ) );
        }
        if ( vSG.x > .1 ) diffuseColor.rgb = mix( diffuseColor.rgb, uBand.rgb * ( .8 + .4 * sN( vSP * 60. ) ), bd * ( 1. - smoothstep( .026, .034, abs( vSP.y - 1.335 ) / ( vSG.x > .3 ? 1.7 : 1. ) ) ) );
      }
      if ( vSG.y > .01 ) {
        float n = sN( vSP * 13. + 3.7 ) * .6 + sN( vSP * 41. ) * .4, w = sWounds( vSG.y, floor( vSC.y + .5 ) ) + ( n - .5 ) * .95;
        // étoffe imbibée (le treillis reste lisible), sang frais au coeur, fines projections ailleurs
        float s = max( smoothstep( .10, .38, w ), .8 * smoothstep( .80 - .12 * vSG.y, .84 - .12 * vSG.y, sN( vSP * 52. + 9. ) ) * smoothstep( .1, .5, vSG.y ) ), k = smoothstep( .50, .95, w );
        diffuseColor.rgb = mix( mix( diffuseColor.rgb, diffuseColor.rgb * vec3( .60, .12, .10 ) + vec3( .036, .0012, .001 ), s ), mix( vec3( .125, .0045, .0035 ), vec3( .050, .002, .002 ), n ), k * .94 );
        sWet = max( s * .55, k );
      }
      if ( vSG.z > .01 ) { float n = sN( vSP * 14. ); diffuseColor.rgb = mix( diffuseColor.rgb, mix( vec3( .010, .009, .008 ), vec3( .045, .036, .030 ), n * n ), clamp( vSG.z * 1.5 - n * .5, 0., .97 ) ); }
    }
    #if defined( FURTIF ) && defined( USE_COLOR )
      // mort en retrait : l'étoffe et le sang foncent, sèchent et prennent le ton du sol
      if ( sMort > 0. ) { float l = dot( diffuseColor.rgb, vec3( .3, .59, .11 ) ); diffuseColor.rgb = mix( diffuseColor.rgb, mix( diffuseColor.rgb * .7, uSoil * ( .08 + l ), .6 ), sMort ); sWet *= 1. - sMort; }
    #endif`,
  // liseré discret : détache la silhouette du sol, surtout par le haut
  rim: /* glsl */ `
    { float rf = 1. - saturate( dot( normal, normalize( vViewPosition ) ) ); outgoingLight += ( uRim * ( 1. - sMort ) + uBord.rgb * sVif ) * ( rf * rf * rf * ( .55 + .45 * vWN.y ) * ( 1. - .7 * max( sWet, vSG.z ) ) ); }
    #include <opaque_fragment>`,
  rough: /* glsl */ `
    roughnessFactor = mix( roughnessFactor, .58, sWet ); metalnessFactor *= 1. - max( sWet, vSG.z );`
};
/** chaîne l'animation derrière l'onBeforeCompile existant (patchPBR), sans l'écraser */
export function patchSoldier(mat, animTex, joints) {
  const look = (mat.userData.soldierLook = mat.userData.soldierLook || {
    uBand: { value: new THREE.Vector4(0, 0, 0, 0) },
    uRim: { value: new THREE.Color(0, 0, 0) }
  });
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
    if (lit) Object.assign(sh.uniforms, look, vif, { uJoint });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\n' + SOLDIER_VERT.pars + (lit ? SOLDIER_VERT.vary : ''))
      .replace('#include <beginnormal_vertex>', SOLDIER_VERT.normal)
      // la passe de profondeur (ombre) n'exécute pas le bloc des normales : les os y sont lus ici
      .replace('#include <begin_vertex>', (lit ? SOLDIER_VERT.varyOut : 'soldierBone();\n') + SOLDIER_VERT.transform);
    if (lit)
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\n' + SOLDIER_FRAG.pars)
        .replace('#include <alphamap_fragment>', SOLDIER_FRAG.color)
        .replace('#include <emissivemap_fragment>', SOLDIER_FRAG.rough)
        .replace('#include <opaque_fragment>', SOLDIER_FRAG.rim);
  };
  mat.customProgramCacheKey = () => key + '|soldier10';
  mat.needsUpdate = true;
  return mat;
}

/** opt.crew = false : sans les poses des servants alliés (gain de temps au chargement) ; opt.from : maillage dont on partage géométrie et poses (voir S.twin) */
export function makeSoldierMesh(gltf, material, maxCount = 150, opt = {}) {
  const from = opt.from,
    { geometry, restPivots } = from
      ? { geometry: new THREE.BufferGeometry(), restPivots: from.restPivots }
      : buildSoldierGeometry(gltf.scene || gltf),
    tex = from ? from.animTexture : buildAnimTexture(restPivots, opt.crew !== false),
    data = tex.userData.data,
    W = BONES.length * 12;
  if (from) {
    const g = from.mesh.geometry;
    for (const k of ['position', 'normal', 'uv', 'bone']) geometry.setAttribute(k, g.attributes[k]);
    geometry.setIndex(g.index);
    geometry.boundingSphere = g.boundingSphere;
    geometry.userData.part = g.userData.part;
  }
  // tout ce qui décrit un homme tient dans un seul tampon de 32 nombres : place (16), animation (4 + 4), plaies (4), teinte (3 + 1 libre).
  // Un seul envoi à la carte graphique par maillage et par image, au lieu de cinq.
  const X = new Float32Array(maxCount * 32),
    lot = new THREE.InstancedInterleavedBuffer(X, 32, 1);
  lot.setUsage(THREE.DynamicDrawUsage);
  for (const [n, o] of [
    ['aAnim', 16],
    ['aAnim2', 20],
    ['aGore', 24]
  ])
    geometry.setAttribute(n, new THREE.InterleavedBufferAttribute(lot, 4, o));
  if (!from) patchSoldier(material, tex, restPivots.joints);
  const mesh = new THREE.InstancedMesh(geometry, material, 0);
  mesh.instanceMatrix = new THREE.InterleavedBufferAttribute(lot, 16, 0);
  // couleurs d'instance présentes d'emblée : pas de recompilation du shader en cours de partie
  mesh.instanceColor = new THREE.InterleavedBufferAttribute(lot, 3, 28);
  mesh.customDepthMaterial = from ? from.mesh.customDepthMaterial : patchSoldier(new THREE.MeshDepthMaterial(), tex);
  mesh.customDistanceMaterial = from ? from.mesh.customDistanceMaterial : patchSoldier(new THREE.MeshDistanceMaterial(), tex);
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  // ombres : seules les `cast` premières instances en portent, avec le maillage allégé et sans les plaies
  const { solid, near, caps, low, shade } = geometry.userData.part;
  /** plage d'index à dessiner : détaillé ou allégé, avec ou sans plaies */
  const range = (far, wounds) => {
    const d = geometry.drawRange;
    if (far) {
      d.start = wounds ? near : near + caps;
      d.count = wounds ? caps + low : low;
    } else {
      d.start = 0;
      d.count = wounds ? near : solid;
    }
  };
  let all0 = 0;
  mesh.onBeforeShadow = () => {
    all0 = mesh.count;
    if (S.cast !== null) mesh.count = Math.min(all0, S.cast);
    geometry.drawRange.start = near + caps + low;
    geometry.drawRange.count = shade;
  };
  mesh.onAfterShadow = () => {
    mesh.count = all0;
    range(S.far, S.cut);
  };
  mesh.count = 0;
  const st = { a: 0, b: 0, k: 0, c: 0, d: 0, k2: 0, w: 0, mask: 0, bx: 0, bz: 0, blood: 0, sd: 0, char: 0, r: 1, g: 1, b2: 1 };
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
    const j = i * 32,
      e = m.elements;
    for (let n = 0; n < 16; n++) X[j + n] = e[n];
    X[j + 16] = o.a;
    X[j + 17] = o.b;
    X[j + 18] = o.k;
    X[j + 19] = o.mask;
    if (o.mask & LIMBS) S.cut = true;
    X[j + 20] = o.c;
    X[j + 21] = o.d;
    X[j + 22] = o.k2;
    X[j + 23] = o.w;
    X[j + 24] = o.bx;
    X[j + 25] = o.bz;
    X[j + 26] = o.blood > 0 ? Math.min(0.99, o.blood) + (o.sd | 0) : 0;
    X[j + 27] = o.char;
    X[j + 28] = o.r;
    X[j + 29] = o.g;
    X[j + 30] = o.b2;
  };
  const S = {
    mesh,
    look: { band: material.userData.soldierLook.uBand.value, rim: material.userData.soldierLook.uRim.value },
    twin: n => makeSoldierMesh(null, material, n, { from: S }),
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
      lot.clearUpdateRanges();
      lot.addUpdateRange(0, n * 32);
      lot.needsUpdate = true;
    },
    dispose() {
      geometry.dispose();
      if (from) return mesh.dispose();
      tex.dispose();
      mesh.customDepthMaterial.dispose();
      mesh.customDistanceMaterial.dispose();
      mesh.dispose();
    }
  };
  return S;
}
