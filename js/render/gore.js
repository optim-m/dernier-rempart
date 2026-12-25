// Morts de l'infanterie : choix de la chute selon l'arme, sang, démembrement, brûlés, corps et morceaux au sol.
// Les chutes sont des clips de pantin simulé (deathdata.js) ; un membre arraché est le même maillage dessiné avec ses seuls os.
import * as THREE from '../../vendor/three.min.js';
import { Batch } from './fx.js';
import { loadTex } from './pbr.js';
import { waterDist } from '../sim/map.js';
import { DEATHS, DEATH_FPS } from './deathdata.js';
import { ALL, BIT, CLIPS } from './soldieranim.js';

const V3 = THREE.Vector3,
  R = (a, b) => a + Math.random() * (b - a),
  P = p => Math.random() < p,
  pick = L => L[Math.floor(Math.random() * L.length)],
  clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)),
  smooth = x => ((x = clamp(x)), x * x * (3 - 2 * x)),
  wrap = a => ((((a + Math.PI) % 6.283185) + 6.283185) % 6.283185) - Math.PI;
const G = 4.2; // pesanteur à l'échelle des soldats (cases/s²)
const v = new V3(),
  v2 = new V3(),
  M = new THREE.Matrix4(),
  M2 = new THREE.Matrix4(),
  q = new THREE.Quaternion(),
  q2 = new THREE.Quaternion(),
  s3 = new V3(),
  UP = new V3(0, 1, 0);

/** cases de la planche blood.webp */
const DROPS = 0,
  STRING = [1, 5],
  MIST = 2,
  JET = 3,
  DROP = 4,
  FLESH = [6, 7],
  SPLAT = [8, 9],
  LONG = 10,
  ROUND = 11,
  POOL = [12, 13],
  DOTS = 14,
  SMEAR = 15;

// ------------------------------------------------------------------ taches au sol
/** flaques et projections posées sur le relief, éclairées comme le sol ; tout le vieillissement se calcule dans le shader */
export class Stains {
  constructor(tex, big, small, h) {
    // deux réserves dans le même tampon : les gouttelettes, très nombreuses, ne chassent pas les flaques et les grandes gerbes
    const max = (this.max = big + small);
    this.big = big;
    this.i = this.j = 0;
    this.h = h;
    this.t = 0;
    const g = (this.g = new THREE.InstancedBufferGeometry());
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, 0, -1, 1, 0, -1, 1, 0, 1, -1, 0, 1]), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]), 3));
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.A = ['iA', 'iB', 'iC', 'iD'].map(n => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4);
      a.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute(n, a);
      return a;
    });
    g.instanceCount = 0;
    this.u = { uT: { value: 0 } };
    const m = new THREE.MeshLambertMaterial({
      map: tex,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -6
    });
    m.onBeforeCompile = sh => {
      sh.uniforms.uT = this.u.uT;
      sh.vertexShader = sh.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          attribute vec4 iA, iB, iC, iD; uniform float uT; varying vec4 vS;`
        )
        .replace(
          '#include <uv_vertex>',
          `{ vec2 cell = vec2( mod( iB.z, 4. ), floor( iB.z / 4. ) ); vMapUv = ( cell + vec2( uv.x, iD.z < 0. ? uv.y : 1. - uv.y ) ) / 4.; }`
        )
        .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vec3( iD.x, sqrt( max( .1, 1. - iD.x * iD.x - iD.y * iD.y ) ), iD.y );')
        .replace(
          '#include <begin_vertex>',
          `float age = uT - iC.x, gr = iC.z > 0. ? mix( .16, 1., 1. - exp( -max( age, 0. ) * iC.z ) ) : .72 + .28 * smoothstep( 0., .09, age );
          vec2 sp = position.xz * vec2( iA.w, iA.w * abs( iD.z ) ) * gr, sq = sp.x * iB.xy + sp.y * vec2( iB.y, -iB.x );
          vec3 transformed = vec3( iA.x + sq.x, iA.y + .02 - ( iD.x * sq.x + iD.y * sq.y ) / objectNormal.y, iA.z + sq.y );
          if ( age < 0. || age > iC.y ) transformed = vec3( 0., -50., 0. );
          vS = vec4( iB.w * smoothstep( 0., .05, age ) * clamp( ( iC.y - age ) / 12., 0., 1. ), smoothstep( 3., 55., age ), iC.w, 0. );`
        );
      // profondeur avancée de 5 centièmes de case : un sol bombé ou un talus ne coupe plus les grandes taches
      sh.vertexShader = sh.vertexShader.replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        { vec4 near = projectionMatrix * ( mvPosition + vec4( 0., 0., .05, 0. ) ); gl_Position.z = near.z / near.w * gl_Position.w; }`
      );
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec4 vS;').replace(
        '#include <alphamap_fragment>',
        `float th = diffuseColor.a;
          // couche mince : plus rouge et plus franche, sinon elle vire au mauve sur la neige
          diffuseColor.rgb *= mix( vec3( 2.1, .55, .45 ), vec3( 1. ), smoothstep( .15, .85, th ) );
          diffuseColor.a = smoothstep( .03, .7, th ) * vS.x;
          // le sang sèche : il fonce et brunit ; vS.z = 1 : suie
          diffuseColor.rgb *= mix( vec3( .58, .60, .58 ), vec3( .28, .50, .46 ), vS.y );
          diffuseColor.rgb = mix( diffuseColor.rgb, vec3( .016, .014, .012 ), vS.z );`
      );
    };
    m.customProgramCacheKey = () => 'taches';
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.mesh.renderOrder = 2;
    this.mesh.visible = false;
  }
  /** o : { x, z, s demi-taille, dx, dz sens de l'axe X de la case, c case, a opacité, life, wait retard, grow vitesse de croissance, asp étirement (négatif : image retournée), soot } */
  add(o) {
    const { x, z } = o,
      d = Math.hypot(o.dx ?? 1, o.dz ?? 0),
      dx = d > 1e-6 ? (o.dx ?? 1) / d : 1, // sens seulement : la longueur ne doit pas changer la taille
      dz = d > 1e-6 ? (o.dz ?? 0) / d : 0,
      e = Math.min(0.25, o.s * 0.6),
      h = this.h,
      y = h(x, z);
    let nx = (h(x - e, z) - h(x + e, z)) / (2 * e),
      nz = (h(x, z - e) - h(x, z + e)) / (2 * e);
    const l = Math.hypot(nx, 1, nz);
    if (l > 1.5) return; // paroi : une tache à plat n'y ressemblerait à rien
    nx /= l;
    nz /= l;
    const j = (o.s < 0.125 && !o.grow ? this.big + (this.j++ % (this.max - this.big)) : this.i++ % this.big) * 4,
      [A, B, C, D] = this.A;
    A.array.set([x, y, z, o.s], j);
    B.array.set([dx, dz, o.c, o.a ?? 0.95], j);
    C.array.set([this.t + (o.wait || 0), o.life || R(62, 92), o.grow || 0, o.soot ? 1 : 0], j);
    D.array.set([nx, nz, o.asp || 1, 0], j);
    for (const a of this.A) {
      a.addUpdateRange(j, 4);
      a.needsUpdate = true;
    }
    this.g.instanceCount = this.j ? this.max : Math.min(this.i, this.big);
    this.mesh.visible = true;
  }
  step(dt) {
    this.u.uT.value = this.t += dt;
  }
  clear() {
    this.i = this.j = this.g.instanceCount = 0;
    this.mesh.visible = false;
    // durées remises à zéro : une case déjà servie ne doit pas réapparaître
    const C = this.A[2];
    C.array.fill(0);
    C.addUpdateRange(0, this.max * 4);
    C.needsUpdate = true;
  }
  dispose() {
    this.g.dispose();
    this.mesh.material.dispose();
  }
}

// ------------------------------------------------------------------ sang en vol
let sheet = null;
export class Blood {
  constructor(fx, height) {
    this.fx = fx;
    this.k = fx.k ?? 1;
    this.h = height;
    this.group = new THREE.Group();
    this.sky = 0;
    this.heat = 0;
    this.cover = new Float32Array(26 * 40); // surface tachée par carré de 0,7 case
  }
  async load() {
    // la planche est gardée d'une carte à l'autre
    if (!sheet) sheet = await loadTex('assets/fx/blood.webp', true);
    if (this.bat) return;
    this.bat = new Batch(sheet, 4, 4, Math.ceil(460 * this.k), { order: 5 });
    this.sol = new Stains(sheet, Math.ceil(520 * this.k), Math.ceil(260 * this.k), this.h);
    this.group.add(this.bat.mesh, this.sol.mesh);
  }
  dispose() {
    if (!this.bat) return;
    this.bat.g.dispose();
    this.bat.mesh.material.dispose();
    this.sol.dispose();
  }
  clear() {
    if (!this.bat) return;
    this.bat.L.length = 0;
    this.bat.update(0);
    this.sol.clear();
    this.cover.fill(0);
  }
  step(dt, map) {
    this.map = map;
    if (!this.bat) return;
    this.heat = Math.max(0, this.heat - dt * 9);
    const dry = 1 - Math.min(1, dt / 45);
    for (let i = 0; i < this.cover.length; i++) this.cover[i] *= dry;
    this.bat.update(dt);
    this.sol.step(dt);
  }
  /** les particules ne reçoivent pas la lumière de la scène : on l'estime une fois pour que le sang ne brille jamais */
  get lum() {
    if (!this.sky) {
      let s = this.group;
      while (s.parent) s = s.parent;
      const sun = s.children.find(o => o.isDirectionalLight);
      this.sky = sun ? clamp(sun.intensity * 0.17 + (s.environmentIntensity ?? 0.6) * 0.3, 0.16, 0.86) : 0.8;
    }
    return this.sky * R(0.85, 1.08);
  }
  wet(x, z) {
    const m = this.map;
    return !!(m && m.water && m.water.length && waterDist(m, x, z) < -0.02 && (!m.pathDist || m.pathDist(x, z) > 0.55));
  }
  /** moins de particules quand tout explode en même temps */
  n(x) {
    const f = (x * this.k) / (1 + this.heat * 0.09);
    return Math.floor(f) + (P(f % 1) ? 1 : 0);
  }
  /** angle à l'écran d'une direction du monde */
  ang(x, y, z) {
    const a = this.fx.cam ? this.fx.cam.az || 0 : 0,
      c = Math.cos(a),
      s = Math.sin(a);
    return Math.atan2(y * 0.52 - (x * s + z * c) * 0.85, x * c - z * s);
  }
  put(x, y, z, c, o) {
    const l = this.lum;
    this.bat.add({ x, y, z, f0: c, f1: c, r: l, g: l, b: l, fout: 0.45, rot: R(0, 6.28), ...o });
  }
  stain(o) {
    if (!this.bat || this.wet(o.x, o.z)) return;
    if (o.s >= 0.125) {
      // sol déjà couvert : on n'en rajoute plus, les gerbes restent distinctes au lieu de former un tapis
      const i = (Math.floor(clamp(o.z + 4, 0, 27.9) / 0.7) * 26 + Math.floor(clamp(o.x + 4, 0, 18.1) / 0.7)) | 0,
        full = this.cover[i] / 0.49;
      if (full > 0.3 && !P((0.95 - full) / 0.65)) return;
      this.cover[i] += o.s * o.s * (o.asp ? Math.abs(o.asp) : 1) * 1.1;
    }
    this.sol.add(o);
  }
  /** projection au sol dans le sens du coup */
  splat(x, z, dx, dz, s, o = {}) {
    const c = o.c ?? pick(SPLAT),
      a = R(-0.16, 0.16),
      ux = dx * Math.cos(a) - dz * Math.sin(a),
      uz = dx * Math.sin(a) + dz * Math.cos(a);
    // la case 8, 9, 10 part de x = -0,7
    this.stain({ x: x + ux * s * 0.62, z: z + uz * s * 0.62, dx: ux, dz: uz, s, asp: P(0.5) ? 1 : -1, wait: 0.13, ...o, c });
  }
  /** goutte ou lambeau en chute libre : la tache apparaît là où il retombe */
  fall(x, y, z, vx, vy, vz, c, s, mark, o = {}) {
    const h = Math.max(0.05, y - this.h(x, z)),
      T = (vy + Math.sqrt(vy * vy + 2 * G * h)) / G,
      flesh = c >= 6;
    this.put(x, y, z, c, {
      vx,
      vy,
      vz,
      grav: G,
      life: T,
      s0: s,
      s1: flesh ? s : s * 0.8,
      fout: 0.01,
      rot: flesh ? R(0, 6) : this.ang(vx, vy * 0.3, vz),
      vr: flesh ? R(-14, 14) : 0,
      ...o
    });
    if (mark && T < 3)
      this.stain({
        x: x + vx * T,
        z: z + vz * T,
        dx: vx,
        dz: vz,
        s: mark * 0.6,
        c: flesh ? (P(0.55) ? ROUND : DOTS) : P(0.6) ? DOTS : ROUND,
        wait: T,
        a: 0.92
      });
    return T;
  }
  /** impact : gerbe, brume et gouttes dans la direction (dx,dz) ; p = violence (0,3 blessure, 1 balle, 3 déchiqueté) */
  burst(x, y, z, dx, dz, p = 1, mist = 1) {
    if (!this.bat) return;
    const w = Math.sqrt(p);
    this.heat += p;
    for (let i = this.n(0.9 + p * 0.9); i > 0; i--) {
      const a = R(-0.3, 0.3),
        ux = dx * Math.cos(a) - dz * Math.sin(a),
        uz = dx * Math.sin(a) + dz * Math.cos(a),
        s = R(0.15, 0.24) * w,
        vy = R(-0.1, 0.7);
      this.put(x + ux * s * 0.6, y, z + uz * s * 0.6, JET, {
        vx: ux * R(1, 2) * w,
        vy,
        vz: uz * R(1, 2) * w,
        drag: 5,
        life: R(0.2, 0.36),
        s0: s * 0.55,
        s1: s * 1.5,
        rot: this.ang(ux, vy * 0.35, uz),
        a: 0.96,
        fout: 0.5
      });
    }
    for (let i = this.n(mist * (0.8 + p * 0.8)); i > 0; i--)
      this.put(x + dx * R(0, 0.16) * w, y + R(-0.05, 0.08), z + dz * R(0, 0.16) * w, MIST, {
        vx: dx * R(0.2, 0.8) * w,
        vy: R(0, 0.3),
        vz: dz * R(0.2, 0.8) * w,
        drag: 3,
        life: R(0.45, 0.95),
        s0: 0.07 * w,
        s1: R(0.24, 0.36) * w,
        vr: R(-0.5, 0.5),
        a: 0.62,
        fout: 0.8
      });
    for (let i = this.n(2 + p * 5); i > 0; i--) {
      const sp = R(0.4, 2.6) * w,
        a = R(-0.55, 0.55),
        ux = dx * Math.cos(a) - dz * Math.sin(a),
        uz = dx * Math.sin(a) + dz * Math.cos(a);
      this.fall(
        x,
        y + R(-0.05, 0.05),
        z,
        ux * sp,
        R(0.1, 1.5) * w,
        uz * sp,
        P(0.45) ? DROPS : P(0.5) ? DROP : pick(STRING),
        R(0.03, 0.062) * (0.6 + 0.4 * w),
        P(0.16) ? R(0.05, 0.11) : 0
      );
    }
  }
  /** lambeaux de chair projetés tout autour, qui restent au sol */
  chunks(x, y, z, n, up, dx = 0, dz = 0, spread = 1) {
    if (!this.bat) return;
    for (let i = this.n(n); i > 0; i--) {
      const a = R(0, 6.28),
        s = R(0.2, 1.3) * spread,
        vx = Math.cos(a) * s + dx * R(0, 1.2),
        vz = Math.sin(a) * s + dz * R(0, 1.2),
        vy = R(0.5, 1) * up,
        z0 = R(0.03, 0.062),
        T = this.fall(x, y, z, vx, vy, vz, pick(FLESH), z0, R(0.05, 0.1));
      if (P(0.75)) this.stain({ x: x + vx * T, z: z + vz * T, dx: Math.cos(a), dz: Math.sin(a), s: z0 * 0.95, c: pick(FLESH), wait: T, a: 1 });
    }
  }
}

// ------------------------------------------------------------------ corps et morceaux
const LEG = s => ['thigh' + s, 'shin' + s, 'foot' + s],
  SHIN = s => ['shin' + s, 'foot' + s],
  ARM = s => ['arm' + s, 'fore' + s],
  bits = L => L.reduce((m, b) => m | BIT[b], 0);
/** ce qu'on peut arracher : os emportés, os porteur de la plaie, point de l'articulation, rayon au sol (m), axe long du morceau */
const CUT = {};
for (const s of ['L', 'R']) {
  CUT['arm' + s] = { bones: ARM(s), own: 'torso', at: 'arm' + s, end: ['fore' + s, 'hand' + s], r: 0.055 };
  CUT['fore' + s] = { bones: ['fore' + s], own: 'arm' + s, at: 'fore' + s, end: ['fore' + s, 'hand' + s], r: 0.05 };
  CUT['leg' + s] = { bones: LEG(s), own: 'pelvis', at: 'thigh' + s, end: ['foot' + s, 'foot' + s], r: 0.085 };
  CUT['shin' + s] = { bones: SHIN(s), own: 'thigh' + s, at: 'shin' + s, end: ['foot' + s, 'foot' + s], r: 0.07 };
}
CUT.head = { bones: ['head'], own: 'torso', at: 'head', r: 0.13 };
CUT.gun = { bones: ['weapon'], end: ['weapon', 'muzzle0'], from: ['weapon', 'butt'], r: 0.03 };
for (const k in CUT) CUT[k].bits = bits(CUT[k].bones);
const LOWER = bits(['pelvis', ...LEG('L'), ...LEG('R')]),
  UPPER = ALL & ~LOWER;
/** sens de poussée prévu de chaque chute, dans le repère du soldat */
const PUSH = { F: 0, B: Math.PI, L: Math.PI / 2, R: -Math.PI / 2 };

const BLASTS = /^(cannon|mortar|javelin|missile|drone|mlrs|mine|strike|cruise|ac130)$/;

export class Corpses {
  constructor(units, blood) {
    this.u = units;
    this.b = blood;
    this.k = blood.k;
    this.L = [];
    this.bits = [];
    // plafonds : corps, morceaux, et corps récents qui portent encore une ombre
    this.max = this.k >= 1 ? 64 : this.k > 0.6 ? 46 : 28;
    this.maxBits = this.k >= 1 ? 46 : this.k > 0.6 ? 30 : 16;
    this.shade = this.k >= 1 ? 26 : this.k > 0.6 ? 16 : 8;
    this.stay = this.k >= 1 ? 40 : this.k > 0.6 ? 29 : 20;
    this.cry = 0;
    this.thud = 0;
    this.st = { a: 0, b: 0, k: 0, c: 0, d: 0, k2: 0, w: 0, mask: 0, bx: 0, bz: 0, blood: 0, sd: 0, char: 0, r: 1, g: 1, b2: 1 };
  }
  clear() {
    this.L.length = this.bits.length = 0;
  }
  /** le joueur vient de couper le sang : les corps mutilés et leurs morceaux disparaissent, les autres restent */
  clean() {
    this.L = this.L.filter(b => !b.mask && !b.stumps.length);
    for (const b of this.L) {
      b.cuts.length = b.fx.length = 0;
      b.pool = 0;
    }
    this.bits = this.bits.filter(o => o.gun);
  }
  snd(n, x, z, vol, every = 0.07) {
    const t = this.u.t,
      l = (this.last = this.last || {});
    if (l[n] !== undefined && t - l[n] < every && t >= l[n]) return;
    l[n] = t;
    this.u.onShot && this.u.onShot(x, z, n, vol);
  }
  scream(x, z, p) {
    if (this.u.t < this.cry || !P(p)) return;
    this.cry = this.u.t + R(2.4, 5);
    this.u.onShot && this.u.onShot(x, z, pick(['scream1', 'scream2', 'scream3']), 0.55);
  }
  /** trop de corps ou de morceaux : les plus anciens s'enfoncent, ceux qui s'enfoncent déjà disparaissent */
  room(L, max) {
    let n = L.length - max;
    if (n <= 0) return;
    for (const o of L) {
      if (o.t < o.life) o.life = o.t;
      if (n > max * 0.2) o.end = 1;
      if (--n <= 0) return;
    }
  }
  /** nouveau corps ; o : { clip, rel cap de la poussée, push cap prévu du clip, mask, cuts, ... } */
  body(e, S, k, pose, o) {
    const x = e.rx ?? e.x,
      z = e.rz ?? e.z,
      d = DEATHS[o.clip],
      yaw = o.yaw ?? e.ryaw ?? 0,
      rate = R(0.92, 1.1);
    const b = {
      S,
      x,
      z,
      k,
      yaw,
      turn: 0,
      clip: o.clip,
      t: 0,
      t0: o.t0 || 0,
      rate,
      hit: d ? (d.hit / DEATH_FPS - (o.t0 || 0)) / rate : 9,
      fade: 0.13,
      pose,
      mask: o.mask || 0,
      hide: 0,
      cuts: o.cuts || [],
      stumps: [],
      wet: o.wet ?? 0.75,
      sd: e.an ? e.an.sd : 0, // les plaies reçues debout restent en place
      char: 0,
      char1: o.char || 0,
      smoke: o.smoke || 0,
      fire: o.fire || 0,
      pool: o.pool || 0,
      shock: o.shock,
      life: this.stay * R(0.75, 1.1),
      fx: o.fx || [],
      drip: 0,
      wt: 0,
      nx: 0,
      nz: 0,
      y0: this.u.low(x, z),
      lim: 9, // recul permis avant une paroi, dans le sens (ux,uz)
      ux: 0,
      uz: 0
    };
    // la chute part dans le sens du coup : le soldat pivote de l'écart pendant les premiers dixièmes
    if (o.rel !== undefined) b.turn = wrap(o.rel - (o.push ?? 0));
    // il ne finit pas dans le socle d'une tour : on dévie un peu la chute
    const t0 = b.turn;
    for (const a of [0, 0.45, -0.45, 0.9, -0.9, 1.4, -1.4]) {
      b.turn = t0 + a;
      this.rest(b);
      if (!d || !this.tower(b.fx1, b.fz1, 0.62)) break;
    }
    this.L.push(b);
    this.room(this.L, this.max);
    return b;
  }
  /** tour à moins de r cases du point */
  tower(x, z, r) {
    for (const t of this.u.towers || []) if ((t.x - x) ** 2 + (t.z - z) ** 2 < r * r) return t;
    return null;
  }
  /** position finale du buste : hauteur et pente du sol à cet endroit ; une paroi (falaise, tunnel) arrête la chute à son pied */
  rest(b) {
    const d = DEATHS[b.clip],
      h = this.u.low;
    b.lim = 9;
    if (!d) {
      b.y1 = b.y0;
      return;
    }
    const c = CLIPS[b.clip],
      yaw = b.yaw + b.turn,
      p = b.S.point(c.start + c.count - 1, 'torso', v.set(0, 1.2, 0), v2).multiplyScalar(b.k),
      cs = Math.cos(yaw),
      sn = Math.sin(yaw);
    let x = p.x * cs + p.z * sn,
      z = p.z * cs - p.x * sn;
    const l = Math.hypot(x, z);
    if (l > 0.05) {
      const ux = (b.ux = x / l),
        uz = (b.uz = z / l),
        at = q => h(b.x + ux * q, b.z + uz * q);
      for (let q = 0.1; q < l + 0.3; q += 0.1)
        // le sol monte de plus de 0,3 case sur 0,3 case : le corps est retenu juste avant
        if (at(q) - at(Math.max(0, q - 0.3)) > 0.3) {
          b.lim = Math.max(0, q - 0.35);
          x = ux * Math.min(l, b.lim);
          z = uz * Math.min(l, b.lim);
          break;
        }
    }
    b.fx1 = b.x + x;
    b.fz1 = b.z + z;
    b.y1 = h(b.fx1, b.fz1);
    b.nx = b.nz = 0;
    const m = this.b.map;
    if (m && m.deck(b.fx1, b.fz1) !== null) return; // à plat sur un pont, même au ras du bord
    const e = 0.22;
    b.nx = clamp((h(b.fx1 - e, b.fz1) - h(b.fx1 + e, b.fz1)) / (2 * e), -0.6, 0.6);
    b.nz = clamp((h(b.fx1, b.fz1 - e) - h(b.fx1, b.fz1 + e)) / (2 * e), -0.6, 0.6);
  }
  /** morceau arraché du corps b dans sa pose actuelle (M : matrice du corps, row : ligne de la pose) */
  piece(b, name, row, vx, vy, vz, spin = 9) {
    const C = CUT[name],
      S = b.S,
      r = S.restPivots;
    if (P(1 - this.k) && this.bits.length > this.maxBits * 0.5) return;
    const c = new V3();
    for (const n of C.bones) if (r.mid[n]) c.add(S.point(row, n, r.mid[n], v));
    c.divideScalar(C.bones.length);
    const o = {
      S,
      row,
      c,
      p: c.clone().applyMatrix4(M),
      v: new V3(vx, vy, vz),
      q: new THREE.Quaternion().setFromRotationMatrix(M2.extractRotation(M)),
      ax: new V3(R(-1, 1), R(-1, 1), R(-1, 1)).normalize(),
      w: R(0.5, 1) * spin,
      k: b.k,
      r: C.r * b.k,
      mask: ALL & ~C.bits,
      long: null,
      round: name === 'head',
      gun: name === 'gun',
      t: 0,
      life: this.stay * R(0.7, 1.05),
      char: b.char1,
      wet: b.wet,
      sd: b.sd,
      drip: 0,
      down: 0
    };
    if (C.end && r[C.end[1]]) {
      const a = C.from ? S.point(row, C.from[0], r[C.from[1]], v) : S.point(row, C.bones[0], r[C.at], v);
      o.long = S.point(row, C.end[0], r[C.end[1]], new V3()).sub(a).normalize();
    }
    this.bits.push(o);
    this.room(this.bits, this.maxBits);
    return o;
  }

  // ---------------------------------------------------------------- choix de la mort
  /** e : ennemi ; ev : évènement 'kill' ; S : maillage du type ; k : échelle ; pose : dernière pose affichée ; kneel : il était à genoux */
  kill(e, ev, S, k, pose, kneel) {
    const x = e.rx ?? e.x,
      z = e.rz ?? e.z,
      y = this.u.low(x, z),
      B = this.b,
      gore = this.u.gore && !!B.bat,
      yaw = e.ryaw ?? 0;
    let { dx, dz } = ev;
    const l = Math.hypot(dx, dz) || 1;
    dx /= l;
    dz /= l;
    const rel = wrap(Math.atan2(dx, dz) - yaw),
      ar = Math.abs(rel),
      side = ar < 0.87 ? 'F' : ar > 2.27 ? 'B' : rel > 0 ? 'L' : 'R',
      fb = ar < Math.PI / 2 ? 'F' : 'B',
      w = ev.w,
      pow = ev.pow || 0,
      run = e.type === 'eclaireur' || e.type === 'commando',
      T = { x, z, y, dx, dz, rel, side, fb, gore, run, e, S, k, pose, pow, near: ev.near || 0, w, chest: y + 1.25 * k };
    if (ev.dt === 'fire') return this.burnt(T);
    if (ev.dt === 'energy') return this.fried(T);
    if (w === 'sniper') return this.sniped(T);
    if (w === 'rail') return this.railed(T);
    if (w === 'minigun' || w === 'gatling' || w === 'a10' || (w === 'ac130' && pow < 2.4 && T.near < 0.9)) return this.shredded(T, kneel);
    if (BLASTS.test(w) || ev.dt === 'he') {
      // coup au but d'un obus plein ou d'un missile antichar : `near` vaut 0 mais c'est le centre
      if (ev.dt === 'ap' && !T.near) T.near = 0.85;
      return this.blasted(T);
    }
    return this.shot(T, kneel);
  }
  hitSound(T, vol = 0.42) {
    this.snd(T.gore ? 'impact_flesh' : 'impact_dirt', T.x, T.z, vol);
  }
  /** balles de fusil-mitrailleur */
  shot(T, kneel) {
    const { x, z, dx, dz, rel, side, gore, chest, k } = T,
      B = this.b;
    let clip,
      t0 = 0;
    if (kneel) {
      clip = 'knee1';
      t0 = 0.75;
    } else if (P(0.16)) clip = pick(['knee1', 'knee2']);
    else if (T.run && side === 'F') clip = P(0.7) ? 'mow1' : 'fwd1';
    else if (side !== 'F' && P(0.22)) clip = pick(['spinL', 'spinR']);
    else if (P(0.12)) clip = pick(['drop1', 'drop2']);
    else clip = { F: pick(['fwd1', 'fwd2', 'fwd3', 'mow1']), B: pick(['back1', 'back2', 'back3']), L: 'left1', R: 'right1' }[side];
    const cuts = [];
    if (gore && P(0.07)) cuts.push({ t: 0.05, n: pick(['foreL', 'foreR', 'armL', 'armR']) });
    const free = /knee|drop/.test(clip);
    this.body(T.e, T.S, k, T.pose, {
      clip,
      t0,
      rel: free ? undefined : rel,
      push: /spin/.test(clip) ? Math.PI : PUSH[side],
      cuts,
      wet: R(0.5, 0.85),
      pool: gore ? R(0.17, 0.27) : 0,
      fx: gore && P(0.5) ? [{ t: 0.12, f: b => B.burst(x + dx * 0.05, chest - 0.1, z + dz * 0.05, dx, dz, 0.6) }] : []
    });
    if (gore) {
      B.burst(x, chest, z, dx, dz, 1.15);
      B.splat(x, z, dx, dz, R(0.36, 0.54));
      if (P(0.4)) B.splat(x, z, dx, dz, R(0.24, 0.36));
    } else this.dust(T);
    this.hitSound(T);
    this.scream(x, z, 0.09);
  }
  dust(T, s = 0.2) {
    this.u.fx.puff && this.u.fx.puff(T.x + T.dx * 0.06, T.chest - 0.08, T.z + T.dz * 0.06, s, 0.42, 0.42, 0.55, 0.15);
  }
  /** cadence folle (minigun, Phalanx, GAU-8, 25 mm) : haché debout, membres arrachés, brume rouge */
  shredded(T, kneel) {
    const { x, z, dx, dz, rel, fb, gore, chest, k, w } = T,
      B = this.b,
      big = w === 'a10' || w === 'ac130',
      cuts = [],
      fx = [];
    const stand = !kneel && !big && P(0.72),
      clip = kneel
        ? 'knee1'
        : stand
          ? 'riddle' + fb
          : big
            ? 'blow' + fb + pick([1, 2, 4, 5])
            : fb === 'F'
              ? pick(['fwd1', 'fwd3', 'mow1'])
              : pick(['back1', 'back2', 'back3']);
    if (gore) {
      const n = big ? pick([2, 3, 3]) : pick([1, 1, 2, 2, 3]),
        L = ['foreL', 'foreR', 'armL', 'armR', 'shinL', 'shinR', 'legL', 'legR', 'head'].sort(() => Math.random() - 0.5);
      for (let i = 0; i < L.length && cuts.length < n; i++) {
        const s = L[i].slice(-1),
          same = cuts.some(c => c.n.slice(-1) === s && /^(arm|fore)/.test(c.n) === /^(arm|fore)/.test(L[i]));
        if (same || (L[i] === 'head' && !P(big ? 0.7 : 0.45))) continue;
        // les jambes ne partent qu'une fois le corps en train de tomber
        const leg = /^(leg|shin)/.test(L[i]);
        cuts.push({ t: stand ? (leg ? R(0.5, 0.75) : R(0.1, 0.6)) : R(0, 0.12), n: L[i] });
      }
      const m = stand ? 6 : 2;
      for (let i = 0; i < m; i++)
        fx.push({
          t: i * (stand ? 0.11 : 0.08) + R(0, 0.04),
          f: b => {
            this.at(b, 'torso', v.set(R(-0.15, 0.15), R(1.05, 1.5), 0), v2);
            B.burst(v2.x, v2.y, v2.z, dx, dz, big ? 1.8 : R(0.8, 1.3), 1.3);
            if (P(0.5)) B.chunks(v2.x, v2.y, v2.z, 1, R(0.8, 1.8), dx, dz, 0.6);
            if (i % 2) this.snd('impact_flesh', x, z, 0.35);
          }
        });
      B.burst(x, chest, z, dx, dz, big ? 2.6 : 1.7, 1.6);
      B.splat(x, z, dx, dz, R(0.5, 0.72), { c: P(0.4) ? LONG : undefined });
      B.splat(x, z, dx, dz, R(0.36, 0.52), { wait: 0.35 });
      if (big || P(0.5)) B.stain({ x: x + dx * 0.12, z: z + dz * 0.12, s: R(0.24, 0.36), c: ROUND, wait: 0.2 });
      if (big) B.chunks(x, chest, z, 4, 2.6, dx, dz);
      this.snd('gore', x, z, 0.5, 0.12);
    } else {
      this.dust(T, 0.26);
      if (stand) for (let i = 1; i < 5; i++) fx.push({ t: i * 0.12, f: () => this.dust(T, 0.2) });
    }
    this.body(T.e, T.S, k, T.pose, {
      clip,
      t0: kneel ? 0.75 : 0,
      rel: kneel ? undefined : rel,
      push: PUSH[fb],
      cuts,
      wet: R(0.7, 1),
      pool: gore ? R(0.26, 0.38) : 0,
      fx
    });
    this.hitSound(T, 0.5);
    this.scream(x, z, stand ? 0.1 : 0.03);
  }
  /** calibre .50 : tête ou membre emporté, longue gerbe derrière */
  sniped(T) {
    const { x, z, dx, dz, rel, side, gore, chest, k, y } = T,
      B = this.b,
      m = P(0.46) ? 'head' : P(0.62) ? 'arm' : 'body';
    let clip,
      cuts = [],
      push = PUSH[side],
      h = chest;
    if (m === 'head') {
      clip = side === 'F' ? 'drop2' : 'drop1';
      cuts = [{ t: 0, n: 'head', v: 2.2, up: 1.5 }];
      h = y + 1.66 * k;
    } else if (m === 'arm') {
      const s = pick(['L', 'R']);
      clip = 'spin' + s;
      push = Math.PI;
      cuts = [{ t: 0, n: 'arm' + s, v: 2.4, up: 1.6 }];
      h = y + 1.4 * k;
    } else clip = { F: pick(['fwd1', 'fwd3']), B: pick(['back1', 'back3']), L: 'left1', R: 'right1' }[side];
    this.body(T.e, T.S, k, T.pose, {
      clip,
      rel: m === 'head' ? undefined : rel,
      push,
      cuts: gore ? cuts : [],
      wet: 0.8,
      pool: gore ? R(0.26, 0.36) : 0
    });
    if (gore) {
      B.burst(x, h, z, dx, dz, 2.6, 1.3);
      B.splat(x + dx * 0.1, z + dz * 0.1, dx, dz, R(0.78, 1.0), { c: LONG });
      B.splat(x, z, dx, dz, R(0.5, 0.66));
      B.chunks(x, h, z, m === 'head' ? 4 : 2, 1.6, dx, dz, 0.5);
      this.snd('gore', x, z, 0.5, 0.12);
    } else this.dust(T, 0.28);
    this.hitSound(T, 0.5);
  }
  /** projectile hypervéloce : coupé en deux à la taille */
  railed(T) {
    const { x, z, dx, dz, rel, fb, side, gore, k, y, chest } = T,
      B = this.b;
    if (!gore) {
      this.body(T.e, T.S, k, T.pose, { clip: 'blow' + fb + 1, rel, push: PUSH[fb], pool: 0 });
      this.dust(T, 0.34);
      return this.hitSound(T, 0.5);
    }
    const waist = y + 1.05 * k,
      arm = P(0.4) ? [{ t: 0, n: pick(['armL', 'armR', 'foreL', 'foreR']), v: 2.4, up: 2 }] : [];
    this.body(T.e, T.S, k, T.pose, {
      clip: 'blow' + fb + (P(0.45) ? 2 : 1),
      rel,
      push: PUSH[fb],
      mask: LOWER,
      cuts: arm,
      wet: 1,
      pool: R(0.26, 0.36),
      gut: 1
    }).stumps.push({ n: 'torso', p: 'torso', t: 0 });
    this.body(T.e, T.S, k, T.pose, { clip: side === 'F' ? 'drop2' : pick(['drop1', 'knee1']), mask: UPPER, wet: 1, pool: R(0.24, 0.32) }).stumps.push(
      { n: 'pelvis', p: 'torso', t: 0 }
    );
    B.burst(x, waist, z, dx, dz, 3.4, 1.6);
    B.burst(x, chest, z, dx, dz, 2);
    B.splat(x, z, dx, dz, R(0.95, 1.2), { c: LONG });
    B.splat(x, z, dx, dz, R(0.6, 0.8));
    B.stain({ x, z, s: R(0.32, 0.42), c: ROUND, wait: 0.12 });
    B.chunks(x, waist, z, 6, 2, dx, dz, 0.7);
    this.snd('gore', x, z, 0.7, 0.1);
    this.hitSound(T, 0.5);
  }
  /** explosions : au centre le corps est mis en pièces, au bord il est projeté */
  blasted(T) {
    const { x, z, dx, dz, rel, fb, gore, k, w, near, pow, chest } = T,
      B = this.b,
      f = near * 0.66 + (Math.min(1.5, pow) / 1.5) * 0.34 + (/mlrs|strike|cruise|mine/.test(w) ? 0.08 : 0),
      lvl = f > 0.7 ? 3 : f > 0.45 ? 2 : 1,
      cuts = [];
    if (gore) {
      if (lvl === 3) {
        // 4 à 6 morceaux : les deux jambes ou presque, un ou deux bras, parfois la tête
        cuts.push({ t: 0, n: P(0.6) ? 'legL' : 'shinL', v: 1, up: 1 }, { t: 0, n: P(0.6) ? 'legR' : 'shinR', v: 1, up: 1 });
        const a = P(0.5) ? 'L' : 'R';
        cuts.push({ t: 0, n: (P(0.75) ? 'arm' : 'fore') + a, v: 1, up: 1 });
        if (P(0.55)) cuts.push({ t: 0, n: (P(0.5) ? 'arm' : 'fore') + (a === 'L' ? 'R' : 'L'), v: 1, up: 1 });
        if (P(0.45)) cuts.push({ t: 0, n: 'head', v: 1, up: 1 });
      } else if (lvl === 2) {
        const L = w === 'mine' ? ['legL', 'shinR', 'shinL'] : ['legL', 'legR', 'shinL', 'shinR', 'armL', 'armR'],
          a = pick(L);
        cuts.push({ t: 0, n: a, v: 0.8, up: 0.8 });
        if (P(0.5)) {
          const c = pick(['armL', 'armR', 'foreL', 'foreR', 'shinL', 'shinR'].filter(n => n.slice(-1) !== a.slice(-1)));
          cuts.push({ t: 0, n: c, v: 0.8, up: 0.8 });
        }
      } else if (P(0.6))
        cuts.push({ t: 0, n: pick(w === 'mine' ? ['shinL', 'shinR'] : ['foreL', 'foreR', 'shinL', 'shinR', 'armL', 'armR']), v: 0.6, up: 0.6 });
    }
    // un soldat tué au centre est coupé en deux une fois sur trois
    const half = gore && lvl === 3 && P(0.34);
    const clip =
        'blow' +
        fb +
        pick(
          [
            [1, 4],
            [2, 5, 1],
            [3, 3, 2, 5]
          ][lvl - 1]
        ),
      o = {
        rel: rel + R(-0.25, 0.25),
        push: PUSH[fb],
        wet: [0.5, 0.72, 0.9][lvl - 1],
        char: R(0.2, 0.5) * near,
        pool: gore ? 0.18 + lvl * 0.05 : 0,
        smoke: lvl > 1 && P(0.35) ? R(1.5, 3) : 0,
        blast: 1
      };
    if (half) {
      this.body(T.e, T.S, k, T.pose, { ...o, clip, mask: LOWER, cuts: cuts.filter(c => !/^(leg|shin)/.test(c.n)) }).stumps.push({
        n: 'torso',
        p: 'torso',
        t: 0
      });
      this.body(T.e, T.S, k, T.pose, {
        ...o,
        rel: rel + R(-1.2, 1.2),
        clip: 'blow' + (fb === 'F' ? 'B2' : 'F2'),
        push: PUSH[fb === 'F' ? 'B' : 'F'],
        mask: UPPER
      }).stumps.push({ n: 'pelvis', p: 'torso', t: 0 });
    } else this.body(T.e, T.S, k, T.pose, { ...o, clip, cuts });
    if (gore) {
      B.burst(x, chest, z, dx, dz, 1.2 + lvl * 0.8, 1.5);
      if (lvl > 1) {
        const a = R(0, 6.28);
        B.burst(x, chest, z, Math.cos(a), Math.sin(a), lvl * 0.7, 1);
        B.stain({ x, z, dx: Math.cos(a), dz: Math.sin(a), s: 0.22 + lvl * 0.1, c: ROUND, wait: 0.1 });
      }
      B.splat(x, z, dx, dz, R(0.4, 0.55) + lvl * 0.13);
      B.chunks(x, chest, z, [1.5, 4, 9][lvl - 1], 1.4 + lvl * 0.75, dx, dz, 0.7 + lvl * 0.25);
      this.snd('gore', x, z, 0.35 + lvl * 0.13, 0.12);
    } else this.dust(T, 0.3);
    if (lvl < 3) this.scream(x, z, 0.07);
  }
  /** laser, micro-ondes : raidi, secoué, tombe d'une pièce ; brûlures et fumée, pas de sang */
  fried(T) {
    const { x, z, k, chest } = T,
      laser = T.w === 'laser',
      clip = P(0.8) ? pick(['shock1', 'shock2']) : pick(['knee1', 'drop1']);
    this.body(T.e, T.S, k, T.pose, {
      clip,
      wet: 0,
      char: laser ? R(0.75, 0.95) : R(0.45, 0.7),
      smoke: R(5, 9),
      fire: laser && P(0.6) ? R(1.2, 2.4) : 0,
      soot: 0.2,
      shock: laser ? undefined : 0.9
    });
    const F = this.u.fx;
    if (F.puff) for (let i = 0; i < 3; i++) F.puff(x, chest + R(-0.1, 0.1), z, R(0.2, 0.34), 0.3, 0.4, 0.9, 0.4);
    this.scream(x, z, 0.2);
  }
  /** brûlé vif : court en battant des bras, s'écroule et se tord ; carbonisé, flammes puis fumée, pas de sang */
  burnt(T) {
    const { x, z, k, S } = T,
      go = P(0.68) ? R(0.6, 1.7) : 0,
      b = this.body(T.e, S, k, T.pose, {
        clip: go ? 'burn' : 'burnfall',
        wet: 0,
        char: 0.95,
        fire: go + R(3.2, 5.2),
        smoke: go + R(8, 13),
        soot: 0.3
      });
    if (go) {
      b.run = go;
      b.bend = R(-1.6, 1.6);
      b.ph = Math.random() * 3;
      b.gun = 1; // l'arme tombe
    }
    this.scream(x, z, 0.34);
  }

  // ---------------------------------------------------------------- vie des corps
  /** point `p` (repère de repos, mètres) de l'os n dans la pose affichée du corps b, dans le monde */
  at(b, n, p, out) {
    b.S.point(b.row, n, p, out);
    return out.applyMatrix4(b.m || M);
  }
  matrix(b) {
    const t0 = b.base || 0,
      w = b.clip === 'burn' ? 0 : smooth((b.t - t0) / Math.max(0.2, b.hit - t0)),
      yaw = b.yaw + b.turn * smooth(b.t / 0.3),
      sink = Math.max(0, b.t - b.life) * 0.05;
    let x = b.x,
      z = b.z;
    if (b.lim < 9) {
      // projeté contre une paroi : il s'y arrête
      const p = b.S.point(this.st.a, 'torso', v.set(0, 1.2, 0), v2),
        cs = Math.cos(yaw),
        sn = Math.sin(yaw),
        d = ((p.x * cs + p.z * sn) * b.ux + (p.z * cs - p.x * sn) * b.uz) * b.k - b.lim;
      if (d > 0) {
        x -= b.ux * d;
        z -= b.uz * d;
      }
    }
    q.setFromAxisAngle(UP, yaw);
    let y = b.y0 + (b.y1 - b.y0) * w;
    if (w && (b.nx || b.nz)) {
      // couché sur la pente
      const l = 1 / Math.hypot(b.nx, 1, b.nz);
      q2.setFromUnitVectors(UP, v.set(b.nx * l * w, 1, b.nz * l * w).normalize());
      q.premultiply(q2);
      y -= (b.nx * (x - b.fx1) + b.nz * (z - b.fz1)) * w;
    }
    return M.compose(v.set(x, y - sink, z), q, s3.setScalar(b.k));
  }
  step(dt) {
    const L = this.L,
      m = Math.max(0, L.length - this.shade),
      sol = this.u.sol;
    this.gore = this.u.gore && !!this.b.bat;
    this.tick = (this.tick || 0) + 1;
    this.st.bx = this.st.bz = 0;
    // d'abord ceux qui portent une ombre (corps récents, morceaux en vol), puis les autres
    for (let i = L.length - 1; i >= m; i--) this.stepBody(L[i], dt);
    for (const o of this.bits) if (!o.low) this.stepBit(o, dt);
    for (const k in sol) sol[k].cast = sol[k].used;
    for (let i = m - 1; i >= 0; i--) this.stepBody(L[i], dt);
    for (const o of this.bits) if (o.tick !== this.tick) this.stepBit(o, dt);
    if (L.some(b => b.end)) this.L = L.filter(b => !b.end);
    if (this.bits.some(o => o.end)) this.bits = this.bits.filter(o => !o.end);
  }
  stepBody(b, dt) {
    const F = this.u.fx,
      B = this.b,
      st = this.st,
      gore = this.gore;
    b.t += dt;
    if (b.end || b.t > b.life + 5) {
      b.end = 1;
      return;
    }
    const S = b.S;
    let time = (b.t - (b.base || 0)) * b.rate + b.t0;
    if (b.run) {
      // brûlé vif : il court encore, sa trajectoire se courbe
      const near = this.tower(b.x + Math.sin(b.yaw) * 0.45, b.z + Math.cos(b.yaw) * 0.45, 0.68);
      if (near) b.yaw += (Math.sin(b.yaw - Math.atan2(near.x - b.x, near.z - b.z)) < 0 ? -11 : 11) * dt;
      else if (this.u.low(b.x + Math.sin(b.yaw) * 0.4, b.z + Math.cos(b.yaw) * 0.4) - b.y0 > 0.15)
        b.yaw += (b.bend < 0 ? -11 : 11) * dt; // paroi
      else b.yaw += b.bend * dt;
      const s = 2.5 * b.k * dt;
      b.x += Math.sin(b.yaw) * s;
      b.z += Math.cos(b.yaw) * s;
      b.y0 = b.y1 = this.u.low(b.x, b.z);
      b.ph += (2.5 * dt) / CLIPS.burn.stride;
      time = ((b.ph / CLIPS.burn.cyc) * CLIPS.burn.count) / CLIPS.burn.fps;
      if (b.t >= b.run) {
        b.pose = { ...S.rows({}, 'burn', time, true) };
        b.life += b.t;
        b.base = b.t;
        b.run = 0;
        b.clip = 'burnfall';
        b.hit = b.t + DEATHS.burnfall.hit / DEATH_FPS / b.rate;
        this.rest(b);
        time = 0;
      }
    }
    S.rows(st, b.clip, time);
    const m = this.matrix(b),
      since = b.t - (b.base || 0);
    b.row = st.k > 0.5 ? st.b : st.a;
    st.mask = b.mask | b.hide;
    // fondu depuis la dernière pose vivante
    st.w = b.pose && since < b.fade ? 1 - since / b.fade : 0;
    if (st.w) {
      st.c = b.pose.c;
      st.d = b.pose.d;
      st.k2 = b.pose.k2;
    }
    // membres tranchés
    for (const c of b.cuts)
      if (!c.done && b.t >= c.t) {
        c.done = 1;
        this.sever(b, c);
        st.mask = b.mask | b.hide;
      }
    if (b.gun && b.t > 0.06) {
      b.gun = 0;
      b.hide = CUT.gun.bits;
      this.piece(b, 'gun', b.row, R(-0.5, 0.5), 0.9, R(-0.5, 0.5), 5);
    }
    for (const f of b.fx)
      if (!f.done && b.t >= f.t) {
        f.done = 1;
        f.f(b);
      }
    // moignons : jets qui faiblissent
    if (gore && b.stumps.length && (b.drip -= dt) <= 0) {
      b.drip = 0.045 / this.k;
      for (const s of b.stumps) {
        const a = b.t - s.t;
        if (a > 1.7 || P(a / 2.2)) continue;
        const r = S.restPivots;
        this.at(b, s.n, r[s.p], v2);
        const p = v2.clone();
        B.fall(
          p.x,
          p.y,
          p.z,
          R(-0.35, 0.35),
          R(0.1, 1) * (1.2 - a * 0.5),
          R(-0.35, 0.35),
          P(0.6) ? DROPS : pick(STRING),
          R(0.026, 0.05),
          P(0.22) ? R(0.05, 0.12) : 0
        );
      }
    }
    if (!b.down && b.t >= b.hit) this.land(b, gore);
    if (b.char1) b.char = Math.min(b.char1, b.char + dt * (b.fire ? 0.75 : 2.5));
    if (dt > 0) this.burn(b, dt, F);
    if (b.shock !== undefined && b.t < 0.7 && P(dt * 26 * this.k) && F.spark) {
      this.at(b, 'torso', v.set(R(-0.2, 0.2), R(1, 1.7), R(-0.1, 0.15)), v2);
      F.spark.add({
        x: v2.x,
        y: v2.y,
        z: v2.z,
        vx: R(-0.6, 0.6),
        vy: R(0, 0.8),
        vz: R(-0.6, 0.6),
        grav: 3,
        life: R(0.1, 0.25),
        s0: 0.035,
        s1: 0.01,
        r: 2.2,
        g: 2.8,
        b: 4
      });
    }
    st.blood = gore ? b.wet * smooth(since / 0.35) : 0;
    st.sd = b.sd;
    st.char = b.char;
    const l = 0.86 - 0.3 * b.char;
    st.r = st.g = st.b2 = l;
    S.put(S.used++, m, st);
  }
  /** tranche le membre c.n du corps b : os masqués, morceau projeté, jet de sang */
  sever(b, c) {
    const C = CUT[c.n];
    if ((b.mask & C.bits) === C.bits || b.mask & BIT[C.own]) return;
    const S = b.S,
      r = S.restPivots,
      p = this.at(b, C.own, r[C.at], new V3()),
      up = c.up ?? 0.7,
      sp = c.v ?? 0.8,
      a = R(0, 6.28),
      yaw = b.yaw + b.turn,
      d = DEATHS[b.clip],
      hd = yaw + (d ? d.dir : 0);
    this.piece(
      b,
      c.n,
      b.row,
      Math.sin(hd) * R(0.3, 1.3) * sp + Math.cos(a) * R(0.2, 0.9) * sp,
      R(1.5, 3.3) * up,
      Math.cos(hd) * R(0.3, 1.3) * sp + Math.sin(a) * R(0.2, 0.9) * sp,
      c.n === 'head' ? 11 : 13
    );
    b.mask |= C.bits;
    b.stumps.push({ n: C.own, p: C.at, t: b.t });
    b.pool = Math.max(b.pool, 0.3);
    this.b.burst(p.x, p.y, p.z, Math.cos(a), Math.sin(a), 0.7, 0.6);
    if (c.t > 0) this.snd('gore', b.x, b.z, 0.35, 0.15);
  }
  /** le corps touche le sol : bruit, poussière, flaque, traînée */
  land(b, gore) {
    b.down = 1;
    const F = this.u.fx,
      B = this.b,
      x = b.fx1 ?? b.x,
      z = b.fz1 ?? b.z,
      p = this.at(b, 'torso', v.set(0, 1.2, 0), new V3());
    this.snd('body_fall', x, z, 0.36, 0.1);
    if (F.dust) F.dust(p.x, p.z, 0.3, Math.max(1, Math.round(2 * this.k)));
    if (gore && b.pool) {
      const a = R(0, 6.28);
      B.stain({
        x: x + R(-0.03, 0.03),
        z: z + R(-0.03, 0.03),
        dx: Math.cos(a),
        dz: Math.sin(a),
        s: b.pool * 1.12,
        c: pick(POOL),
        wait: 0.35,
        grow: R(0.22, 0.42),
        a: 0.97
      });
      // il a glissé ou roulé : traînée
      const dx = x - p.x,
        dz = z - p.z,
        l = Math.hypot(dx, dz);
      if (l > 0.16)
        B.stain({
          x: p.x + dx * 0.45,
          z: p.z + dz * 0.45,
          dx: dx / l,
          dz: dz / l,
          s: l * 0.62 + 0.08,
          asp: Math.min(1, 0.17 / (l * 0.62 + 0.08)),
          c: SMEAR,
          wait: 0.12,
          a: 0.85
        });
      if (b.mask) B.stain({ x: p.x, z: p.z, dx: Math.sin(a), dz: Math.cos(a), s: R(0.16, 0.24), c: ROUND, wait: 0.03 });
    }
    if (b.char1 > 0.4) B.stain({ x, z, s: R(0.22, 0.32), c: pick(POOL), wait: 0.4, grow: 0.5, a: 0.55, soot: 1 });
  }
  /** flammes puis fumée sur le corps */
  burn(b, dt, F) {
    if (b.fire > 0 && F.flame) {
      const s = Math.min(1, (b.fire - b.t) / 1.4);
      if (s <= 0) b.fire = 0;
      else if (P(dt * 26 * this.k * (0.4 + 0.6 * s))) {
        const n = pick(['torso', 'torso', 'head', 'armL', 'armR', 'thighL', 'thighR', 'pelvis']);
        this.at(b, n, b.S.restPivots.mid[n], v2);
        F.flame(
          v2.x + R(-0.03, 0.03),
          v2.y - 0.02,
          v2.z + R(-0.03, 0.03),
          R(0.11, 0.2) * (0.5 + 0.5 * s),
          R(-0.1, 0.1),
          R(0.35, 0.7),
          R(-0.1, 0.1),
          R(0.35, 0.55)
        );
      }
    }
    if (b.smoke > 0 && F.puff) {
      const s = (b.smoke - b.t) / b.smoke;
      if (s <= 0) b.smoke = 0;
      else if (P(dt * 5.5 * this.k * (0.35 + s))) {
        this.at(b, 'torso', v.set(0, 1.25, 0), v2);
        F.puff(v2.x, v2.y + 0.06, v2.z, R(0.18, 0.34), b.char1 > 0.9 ? 0.08 : 0.22, 0.34 * (0.4 + s), 1.5, 0.42);
      }
    }
  }
  stepBit(o, dt) {
    const st = this.st,
      B = this.b,
      gore = this.gore;
    o.tick = this.tick;
    o.t += dt;
    if (o.end || o.t > o.life + 4) {
      o.end = 1;
      return;
    }
    st.w = st.k = 0;
    if (!o.still) {
      let g = this.u.low(o.p.x, o.p.z) + o.r;
      if (o.gy !== undefined && g - o.gy > 0.2 && g - o.p.y > 0.12) {
        // paroi : le morceau rebondit au lieu de remonter dessus
        o.p.x = o.bx;
        o.p.z = o.bz;
        o.v.x *= -0.35;
        o.v.z *= -0.35;
        g = o.gy;
      }
      o.gy = g;
      o.bx = o.p.x;
      o.bz = o.p.z;
      o.v.y -= G * dt;
      o.p.addScaledVector(o.v, dt);
      q.setFromAxisAngle(o.ax, o.w * dt);
      o.q.premultiply(q).normalize();
      if (o.p.y < g) {
        const hard = -o.v.y;
        o.p.y = g;
        o.v.y = hard > 0.5 ? hard * (o.gun ? 0.2 : 0.3) : 0;
        o.v.x *= 0.62;
        o.v.z *= 0.62;
        o.w *= 0.5;
        if (o.down < 3 && hard > 0.45) {
          o.down++;
          if (!o.gun && gore) {
            B.stain({ x: o.p.x, z: o.p.z, dx: o.v.x, dz: o.v.z, s: R(0.1, 0.17) / (0.6 + o.down * 0.4), c: P(0.6) ? ROUND : DOTS });
            if (o.down === 1) this.snd('impact_flesh', o.p.x, o.p.z, 0.2, 0.15);
          }
        }
        o.low = 1;
      }
      if (o.low) {
        // au sol : il s'aplatit et finit de rouler
        const f = Math.exp(-dt * (o.round ? 2.2 : 6));
        o.v.x *= f;
        o.v.z *= f;
        if (o.round) {
          const l = Math.hypot(o.v.x, o.v.z);
          if (l > 0.01) o.ax.set(o.v.z / l, 0, -o.v.x / l);
          o.w = l / o.r;
        } else o.w *= Math.exp(-dt * 5);
        if (o.long) {
          v.copy(o.long).applyQuaternion(o.q);
          v2.set(v.x, 0, v.z);
          if (v2.lengthSq() > 1e-4) {
            q.setFromUnitVectors(v, v2.normalize());
            q2.identity().slerp(q, 1 - Math.exp(-dt * 11));
            o.q.premultiply(q2);
          }
        }
        if (o.p.y - g < 0.004 && Math.hypot(o.v.x, o.v.z) < 0.03 && Math.abs(o.v.y) < 0.3 && o.w < 0.25) {
          if ((o.rest = (o.rest || 0) + dt) > 0.4) {
            o.still = 1;
            o.p.y = g;
            if (!o.gun && gore) B.stain({ x: o.p.x, z: o.p.z, dx: R(-1, 1), dz: R(-1, 1), s: R(0.09, 0.15), c: pick(POOL), grow: 0.5, wait: 0.1 });
          }
        } else o.rest = 0;
      }
      if (!o.gun && gore && !o.low && (o.drip -= dt) <= 0) {
        // traînée de gouttes derrière le membre
        o.drip = 0.035 / this.k;
        B.fall(
          o.p.x,
          o.p.y,
          o.p.z,
          o.v.x * 0.4 + R(-0.2, 0.2),
          o.v.y * 0.4,
          o.v.z * 0.4 + R(-0.2, 0.2),
          P(0.55) ? DROPS : pick(STRING),
          R(0.026, 0.05),
          P(0.14) ? R(0.05, 0.1) : 0
        );
      }
    }
    const sink = Math.max(0, o.t - o.life) * 0.04;
    M.compose(v.set(o.p.x, o.p.y - sink, o.p.z), o.q, s3.setScalar(o.k)).multiply(M2.makeTranslation(-o.c.x, -o.c.y, -o.c.z));
    st.a = st.b = o.row;
    st.mask = o.mask;
    st.blood = gore && !o.gun ? o.wet : 0;
    st.sd = o.sd;
    st.char = o.gun ? 0 : o.char;
    st.r = st.g = st.b2 = 0.86;
    o.S.put(o.S.used++, M, st);
  }
}
