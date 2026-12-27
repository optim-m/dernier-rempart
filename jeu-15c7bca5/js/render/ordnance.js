// Munitions : modèles orientés, douilles, vol des projectiles et leurs traînées, avions et armes des pouvoirs du commandant.
import * as THREE from '../../vendor/three.min.js';
import { mergeGeometries } from '../../vendor/three-addons.min.js';
import { tryModel, assembly, S } from './models.js';
import { DT } from '../sim/world.js';

const R = (a, b) => a + Math.random() * (b - a),
  sm = (a, b, x) => {
    const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  },
  M = new THREE.Matrix4(),
  Q = new THREE.Quaternion(),
  E3 = new THREE.Euler(),
  P3 = new THREE.Vector3(),
  S3 = new THREE.Vector3(),
  V3 = new THREE.Vector3();

/**
 * Munitions : longueur et rayon réels (m) pour la forme de repli, nombre maximal affiché. Le grossissement g reste proche de l'échelle des soldats
 * et des engins (1,04 à 1,12) ; seuls les plus petits, invisibles sinon, sont un peu agrandis.
 */
const MUN = {
  msl_sam: { l: 2.9, r: 0.09, g: 1.15, n: 48, c: 0xd9d8d0 },
  msl_patriot: { l: 5.2, r: 0.14, g: 1.05, n: 12, c: 0xdcdad0 },
  msl_javelin: { l: 1.1, r: 0.07, g: 1.4, n: 24, c: 0x4a5138 },
  msl_tow: { l: 1.2, r: 0.08, g: 1.35, n: 24, c: 0x51573f },
  msl_atacms: { l: 4, r: 0.3, g: 1.15, n: 8, c: 0xb9b6a4 },
  msl_tomahawk: { l: 5.6, r: 0.27, g: 1.2, n: 4, c: 0xb8bcbd, wing: 1.3 },
  rkt_227: { l: 3.9, r: 0.115, g: 1.05, n: 90, c: 0x767a5c },
  bomb_500: { l: 2.2, r: 0.14, g: 1.35, n: 16, c: 0x565c46 },
  shell_105: { l: 0.55, r: 0.053, g: 1.6, n: 16, c: 0x3f4634 },
  shell_155: { l: 0.8, r: 0.078, g: 1.45, n: 60, c: 0x484f38 },
  sb300: { l: 0.5, r: 0.04, g: 2.1, n: 40, c: 0x3a3c3c, wing: 0.35 },
  sb600: { l: 1.3, r: 0.075, g: 1.5, n: 16, c: 0x3a3c3c, wing: 0.8 }
};
/** douilles : longueur, rayon (m), grossissement, nombre maximal */
const CASES = {
  case_762: { l: 0.051, r: 0.006, g: 3, n: 200 },
  case_50: { l: 0.099, r: 0.0102, g: 2.3, n: 120 },
  case_20: { l: 0.102, r: 0.0148, g: 2.3, n: 140 },
  case_105: { l: 0.617, r: 0.068, g: 1.12, n: 14 },
  case_155: { l: 0.62, r: 0.08, g: 1.12, n: 10 }
};

/** n'envoie à la puce que les n premières matrices */
const envoyer = (a, n) => {
  a.clearUpdateRanges();
  a.addUpdateRange(0, n * 16);
  a.needsUpdate = true;
};
const paint = (g, c) => {
  const n = g.attributes.position.count,
    a = new Float32Array(n * 3),
    q = new THREE.Color(c);
  for (let i = 0; i < n; i++) q.toArray(a, i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  g.deleteAttribute('uv');
  return g.index ? g.toNonIndexed() : g;
};
function fallback(name) {
  const m = MUN[name] || CASES[name];
  if (CASES[name]) return paint(new THREE.CylinderGeometry(m.r * 0.8, m.r * 1.05, m.l, 6).rotateX(Math.PI / 2), 0xc79a3e);
  const { l, r } = m,
    nose = Math.min(l * 0.3, r * 5),
    gs = [
      paint(new THREE.CylinderGeometry(r, r, l - nose, 10).rotateX(Math.PI / 2).translate(0, 0, -nose / 2), m.c),
      paint(
        new THREE.ConeGeometry(r, nose, 10).rotateX(Math.PI / 2).translate(0, 0, l / 2 - nose / 2),
        name.startsWith('shell') ? 0x8d7a3a : 0x3a3d3a
      ),
      paint(new THREE.CylinderGeometry(r * 1.03, r * 1.03, l * 0.03, 10).rotateX(Math.PI / 2).translate(0, 0, l * 0.12), 0xc9a531)
    ];
  if (!name.startsWith('shell'))
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2 + Math.PI / 4,
        f = r * 2.4;
      gs.push(paint(new THREE.BoxGeometry(f, r * 0.14, l * 0.11).translate(r + f / 2, 0, -l / 2 + l * 0.07).rotateZ(a), 0x33362f));
    }
  if (m.wing)
    gs.push(
      paint(new THREE.BoxGeometry(m.wing * 2, r * 0.2, l * 0.13), m.c),
      paint(new THREE.BoxGeometry(m.wing * 1.6, r * 0.2, l * 0.1).translate(0, 0, -l * 0.34), m.c)
    );
  return mergeGeometries(gs);
}
/** géométrie d'un nœud du modèle « ordnance », ramenée à son origine */
function extract(scene, name) {
  const root = scene.getObjectByName(name);
  if (!root) return null;
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert(),
    gs = [];
  root.traverse(o => {
    if (!o.isMesh || (o.material.name || '').startsWith('emit_')) return;
    const g = o.geometry,
      T = new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld),
      N = new THREE.Matrix3().getNormalMatrix(T),
      A = g.attributes,
      n = A.position.count,
      p = new Float32Array(n * 3),
      q = new Float32Array(n * 3),
      u = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      V3.fromBufferAttribute(A.position, i)
        .applyMatrix4(T)
        .toArray(p, i * 3);
      if (A.normal)
        V3.fromBufferAttribute(A.normal, i)
          .applyMatrix3(N)
          .normalize()
          .toArray(q, i * 3);
      if (A.uv) {
        u[i * 2] = A.uv.getX(i);
        u[i * 2 + 1] = A.uv.getY(i);
      }
    }
    const b = new THREE.BufferGeometry();
    b.setAttribute('position', new THREE.BufferAttribute(p, 3));
    b.setAttribute('normal', new THREE.BufferAttribute(q, 3));
    b.setAttribute('uv', new THREE.BufferAttribute(u, 2));
    b.setIndex(g.index ? Array.from(g.index.array) : [...Array(n).keys()]);
    gs.push(b);
  });
  return gs.length ? (gs.length > 1 ? mergeGeometries(gs) : gs[0]) : null;
}

/** toutes les munitions instanciées d'une carte, et les douilles éjectées */
export class Ordnance {
  constructor(height) {
    this.h = height;
    this.group = new THREE.Group();
    this.sets = {};
    this.cs = {};
    this.onDrop = null;
    this.own = [];
  }
  async load() {
    const m = await tryModel('ordnance'),
      flat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.35 }),
      brass = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.28, metalness: 0.75, emissive: 0x3a2606 });
    this.own.push(flat, brass);
    if (m) {
      m.scene.updateMatrixWorld(true);
      m.mat.userData.u.uTintAmt.value = 0;
      m.mat.userData.u.uFillAmt.value = 2.6;
    }
    const mk = (n, d, mat) => {
      // les petites douilles, vues de quelques points à l'écran, gardent une forme légère
      const g = m && !/^case_(762|50|20)$/.test(n) && extract(m.scene, n),
        geo = g || fallback(n),
        im = new THREE.InstancedMesh(geo, g ? m.mat : mat, d.n);
      this.own.push(geo);
      im.count = 0;
      im.visible = false;
      im.frustumCulled = false;
      im.castShadow = !!MUN[n];
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.group.add(im);
      return im;
    };
    for (const n in MUN) this.sets[n] = { im: mk(n, MUN[n], flat), n: 0, s: S * MUN[n].g, len: MUN[n].l * S * MUN[n].g, max: MUN[n].n };
    for (const n in CASES) {
      const N = CASES[n].n;
      this.cs[n] = {
        im: mk(n, CASES[n], brass),
        N,
        i: 0,
        used: 0,
        s: S * CASES[n].g,
        r: CASES[n].r * S * CASES[n].g,
        l: CASES[n].l,
        p: Array.from({ length: N }, () => ({ on: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, a: 0, w: 0, yaw: 0, b: 0, t: 0, g: 0 }))
      };
    }
  }
  begin() {
    for (const n in this.sets) this.sets[n].n = 0;
  }
  /** affiche une munition pour cette image, nez vers (dx,dy,dz) ; renvoie la demi-longueur (distance de la tuyère) */
  put(name, x, y, z, dx, dy, dz, roll = 0, k = 1) {
    const s = this.sets[name];
    if (!s) return 0;
    if (s.n < s.max) {
      const h = Math.hypot(dx, dz);
      Q.setFromEuler(E3.set(-Math.atan2(dy, h), Math.atan2(dx, dz), roll, 'YXZ'));
      const q = s.s * k;
      s.im.setMatrixAt(s.n++, M.compose(P3.set(x, y, z), Q, S3.set(q, q, q)));
    }
    return s.len * 0.5 * k;
  }
  end() {
    for (const n in this.sets) {
      const s = this.sets[n];
      s.im.count = s.n;
      s.im.visible = s.n > 0;
      if (s.n) envoyer(s.im.instanceMatrix, s.n);
    }
  }
  /** éjecte une douille */
  eject(name, x, y, z, vx, vy, vz) {
    const c = this.cs[name];
    if (!c) return;
    const p = c.p[c.i];
    c.i = (c.i + 1) % c.N;
    c.used = Math.max(c.used, c.i || c.N);
    p.on = 1;
    p.x = x;
    p.y = y;
    p.z = z;
    p.vx = vx;
    p.vy = vy;
    p.vz = vz;
    p.a = R(0, 6.28);
    p.w = R(12, 26) * (Math.random() < 0.5 ? -1 : 1);
    p.yaw = R(0, 6.28);
    p.b = p.t = 0;
    p.g = this.h(x + vx * 0.4, z + vz * 0.4);
    c.live = true;
  }
  step(dt) {
    for (const n in this.cs) {
      const c = this.cs[n];
      if (!c.live) continue;
      let live = false,
        ch = false;
      for (let i = 0; i < c.used; i++) {
        const p = c.p[i];
        if (!p.on) continue;
        live = true;
        p.t += dt;
        let k = 1;
        if (p.on === 1) {
          p.vy -= 7 * dt;
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          p.z += p.vz * dt;
          p.a += p.w * dt;
          if (p.y < p.g + c.r && p.vy < 0) {
            p.g = this.h(p.x, p.z);
            p.y = p.g + c.r;
            if (p.b++ === 0 && this.onDrop) this.onDrop(n, p.x, p.z);
            if (p.b > 3 || p.vy > -0.35) {
              p.on = 2;
              p.t = 0;
              p.a = R(-0.12, 0.12);
              p.life = R(5, 9);
            } else {
              p.vy *= -R(0.3, 0.45);
              p.vx = p.vx * 0.55 + R(-0.15, 0.15);
              p.vz = p.vz * 0.55 + R(-0.15, 0.15);
              p.w = R(-18, 18);
            }
          }
        } else {
          if (p.t < p.life && p.t > dt * 1.5) continue; // posée : rien à recalculer
          k = p.t < p.life ? 1 : 1 - (p.t - p.life) / 0.6;
          if (k <= 0) {
            p.on = 0;
            k = 0;
          }
        }
        ch = true;
        Q.setFromEuler(E3.set(p.a, p.yaw, 0, 'YXZ'));
        const s = c.s * Math.max(0.0001, k);
        c.im.setMatrixAt(i, M.compose(P3.set(p.x, p.y, p.z), Q, S3.set(s, s, s)));
      }
      c.im.count = c.used;
      c.im.visible = live;
      c.live = live;
      if (!live) c.used = c.i = 0;
      if (ch) envoyer(c.im.instanceMatrix, c.used);
    }
  }
  dispose() {
    for (const n in this.sets) this.sets[n].im.dispose();
    for (const n in this.cs) this.cs[n].im.dispose();
    for (const o of this.own) o.dispose();
    this.own.length = 0;
  }
}

/**
 * Comportement visuel des engins : m modèle, k échelle, ign allumage du moteur (s), burn fraction du vol moteur allumé (tirs balistiques),
 * s0/s1/life/step : bouffées de la traînée, c clarté, a opacité, plume longueur de flamme, roll tours, up bosse de trajectoire ajoutée.
 */
const MOT = {
  sam: { m: 'msl_sam', ign: 0, s0: 0.065, s1: 0.32, life: 2.1, step: 0.08, c: 0.78, a: 0.5, plume: 0.3, roll: 2, up: 0.8 },
  patriot: { m: 'msl_patriot', ign: 0, s0: 0.13, s1: 0.66, life: 3.6, step: 0.105, c: 0.82, a: 0.6, plume: 0.62, roll: 1.5, up: 1.9 },
  swarm: { m: 'msl_sam', k: 0.62, ign: 0, s0: 0.05, s1: 0.2, life: 1.15, step: 0.066, c: 0.8, a: 0.45, plume: 0.2, roll: 7, up: 0.5, cork: 0.16 },
  javelin: { m: 'msl_javelin', ign: 0.2, s0: 0.055, s1: 0.28, life: 1.7, step: 0.07, c: 0.76, a: 0.5, plume: 0.26, roll: 1, up: 0 },
  spike: { m: 'msl_javelin', k: 1.6, ign: 0.2, s0: 0.09, s1: 0.45, life: 2.6, step: 0.085, c: 0.76, a: 0.52, plume: 0.4, roll: 1, up: 0.7 },
  tow: { m: 'msl_tow', ign: 0.1, s0: 0.05, s1: 0.21, life: 1.1, step: 0.066, c: 0.7, a: 0.42, plume: 0.2, roll: 9, up: 0 },
  sb300: { m: 'sb300', drone: 1 },
  sb600: { m: 'sb600', drone: 1 },
  rkt: { m: 'rkt_227', ign: 0, burn: 0.55, s0: 0.085, s1: 0.42, life: 1.9, step: 0.1, c: 0.74, a: 0.55, plume: 0.42, roll: 9 },
  atacms: { m: 'msl_atacms', ign: 0, burn: 0.7, s0: 0.17, s1: 0.85, life: 3.8, step: 0.095, c: 0.8, a: 0.66, plume: 0.9, roll: 2 },
  shell: { m: 'shell_155', ign: 9, roll: 20 },
  bossm: { m: 'msl_atacms', k: 0.8, ign: 0, s0: 0.1, s1: 0.45, life: 1.8, step: 0.09, c: 0.6, a: 0.55, plume: 0.5, roll: 3 }
};
const motorOf = p => {
  const b = p.src.branch;
  if (p.k === 'arty') return MOT.shell;
  if (p.k === 'tactical') return MOT.atacms;
  if (p.k === 'rocket') return MOT.rkt;
  if (p.drone) return b === 'A' ? MOT.sb600 : MOT.sb300;
  if (p.top) return b === 'A' ? MOT.spike : b === 'B' ? MOT.tow : MOT.javelin;
  return b === 'A' ? MOT.patriot : b === 'B' ? MOT.swarm : MOT.sam;
};

/** vol des projectiles de la simulation : position au-dessus du relief, orientation, moteur, traînée */
export class Flights {
  constructor(st) {
    this.st = st;
    this.T = new Map();
    this.n = 0;
  }
  clear() {
    this.T.clear();
  }
  /** projectile tout juste tiré : connu dès maintenant, même s'il explose avant la prochaine image */
  see(p) {
    if (this.T.has(p.id)) return this.T.get(p.id);
    const o = {
      p,
      m: motorOf(p),
      x: 0,
      y: 0,
      z: 0,
      d: 0,
      gt: 0,
      dx: p.ux ?? 0,
      dy: p.uy ?? 0,
      dz: p.uz ?? 1,
      roll: R(0, 6),
      bank: 0,
      yaw: p.yaw || 0,
      r: Math.random(),
      neu: true
    };
    this.T.set(p.id, o);
    return o;
  }
  /** projectile qui vient d'exploser en (x,z), pour connaître son arme et sa direction */
  hit(k, x, z) {
    let b = null,
      d = 1.2;
    for (const o of this.T.values()) {
      if (!o.p.dead || o.used || o.p.k !== k) continue;
      const q = Math.hypot(o.p.x - x, o.p.z - z);
      if (q < d) {
        d = q;
        b = o;
      }
    }
    if (b) b.used = true;
    return b;
  }
  /** bouffée de traînée : incandescente à la tuyère, puis blanche, puis dissipée */
  smoke(m, x, y, z, k, q) {
    this.st.fx.smoke.add({
      x,
      y,
      z,
      vx: R(-0.05, 0.05) * q,
      vy: R(0, 0.09),
      vz: R(-0.05, 0.05) * q,
      life: m.life * R(0.75, 1.2) * (0.6 + 0.4 * k),
      s0: m.s0 * R(0.85, 1.15),
      s1: m.s1 * R(0.8, 1.25) * (0.55 + 0.45 * k),
      rot: R(0, 6),
      vr: R(-0.35, 0.35),
      r: k > 0.5 ? 2.6 : m.c,
      g: k > 0.5 ? 1.5 : m.c,
      b: k > 0.5 ? 0.8 : m.c,
      r1: m.c,
      g1: m.c * 0.985,
      b1: m.c * 0.965,
      em: k > 0.5 ? 0.9 : 0,
      ce: 9 * m.life,
      a: m.a * (0.45 + 0.55 * k),
      f0: R(2, 12),
      f1: 60,
      fe: 0.8,
      fout: 0.82
    });
  }
  sync(a, dt) {
    const st = this.st,
      F = st.fx,
      W = st.world,
      T = this.T,
      A = st.mun,
      low = st.ter.height.low || st.ter.height,
      hi = st.ter.height,
      stamp = ++this.n,
      dens = Math.max(0.34, F.dens());
    let drone = null,
      nd = 0;
    for (const p of W.proj) {
      if (p.dead) continue;
      const o = this.see(p),
        neu = o.neu,
        mis = p.k === 'missile';
      o.neu = false;
      o.seen = stamp;
      const m = o.m,
        tt = Math.max(0, p.t - DT + a * DT),
        f = p.tf ? Math.min(1, tt / p.tf) : Math.min(1, tt / 0.5);
      let x = p.px + (p.x - p.px) * a,
        z = p.pz + (p.z - p.pz) * a,
        y = p.py + (p.h - p.py) * a;
      if (p.mx !== undefined) {
        const k = 1 - f;
        x += (p.mx - p.src.x) * k;
        z += (p.mz - p.src.z) * k;
        y += (p.my - (mis ? 0.8 : 0.4)) * k;
      }
      let D = 9;
      if (mis) {
        const e = p.e;
        if (e && !e.dead) {
          D = Math.hypot(e.x - x, e.z - z);
          const g = e.E.fly ? e.way.sol(e.s) : low(e.x, e.z);
          o.gt += (g - o.gt) * Math.min(1, dt * 6);
          // il finit sa course sur l'appareil, là où l'image le montre
          if (e.E.fly && e.rx !== undefined) {
            const c = 1 - sm(0.3, 2.6, D);
            x += (e.rx - e.x) * c;
            z += (e.rz - e.z) * c;
          }
        }
        y += o.gt * f + (m.up || 0) * sm(0, 0.4, tt) * sm(0.15, 2.3, D) * (0.75 + 0.5 * o.r);
        if (m.cork) {
          const c = m.cork * sm(0, 0.3, tt) * sm(0.1, 1.2, D),
            w = tt * 9 + o.r * 6.28;
          x += Math.cos(p.yaw) * Math.sin(w) * c;
          z -= Math.sin(p.yaw) * Math.sin(w) * c;
          y += Math.cos(w) * c;
        }
        y = Math.max(y, low(x, z) + 0.12);
        if (D > 0.9) y = Math.max(y, hi(x, z) + 0.14);
      } else {
        y += low(p.tx, p.tz) * f;
        if (f > 0.1 && f < 0.85) y = Math.max(y, hi(x, z) + 0.12);
      }
      if (neu) {
        o.x = x;
        o.y = y;
        o.z = z;
      }
      const dx = x - o.x,
        dy = y - o.y,
        dz = z - o.z,
        L = Math.hypot(dx, dy, dz);
      if (L > 1e-5) {
        const q = neu ? 0 : Math.min(1, dt * (p.k === 'shell' ? 60 : 15));
        o.dx += (dx / L - o.dx) * q;
        o.dy += (dy / L - o.dy) * q;
        o.dz += (dz / L - o.dz) * q;
        const n = Math.hypot(o.dx, o.dy, o.dz) || 1;
        o.dx /= n;
        o.dy /= n;
        o.dz /= n;
      }
      if (p.k === 'shell') {
        const dart = p.src.branch === 'A',
          l = dart ? 0.75 : 0.6;
        F.lines.now({
          ax: x - o.dx * l,
          ay: y - o.dy * l,
          az: z - o.dz * l,
          bx: x,
          by: y,
          bz: z,
          w: dart ? 0.02 : 0.034,
          r: dart ? 4.6 : 4.8,
          g: dart ? 3.5 : 2.1,
          b: dart ? 2.3 : 0.65
        });
        if (dt > 0) F.glow.add({ x, y, z, s0: dart ? 0.1 : 0.15, one: 1, r: 1.3, g: 0.75, b: 0.3 });
      } else if (m.drone) {
        const w = p.yaw - o.yaw;
        o.yaw = p.yaw;
        o.bank += (Math.max(-0.9, Math.min(0.9, (-w / Math.max(dt, 0.008)) * 0.35)) - o.bank) * Math.min(1, dt * 6);
        A.put(m.m, x, y, z, o.dx, o.dy, o.dz, o.bank, 0.4 + 0.6 * sm(0.03, 0.26, tt)); // les ailes se déplient à la sortie du tube
        if (D < 1.25 && !o.dive && tt > 0.4) {
          o.dive = true;
          st.audio.play('drone_dive', x, z, 0.75);
        }
        if (o.dive && dt > 0)
          F.vapor(x - o.dx * 0.1, y - o.dy * 0.1, z - o.dz * 0.1, x - o.dx * 0.1 - dx, y - o.dy * 0.1 - dy, z - o.dz * 0.1 - dz, 0.012, 0.35, 0.3, 2);
        if (dt > 0 && tt > 0.5 && tt % 0.7 < 0.09) F.glow.add({ x, y: y + 0.03, z, s0: 0.09, one: 1, r: 3.5, g: 0.35, b: 0.15 });
        if (!o.dive) {
          nd++;
          drone = o;
        }
      } else {
        o.roll += m.roll * dt;
        const len = A.put(m.m, x, y, z, o.dx, o.dy, o.dz, o.roll, m.k || 1),
          tx = x - o.dx * len,
          ty = y - o.dy * len,
          tz = z - o.dz * len;
        if (m === MOT.shell) {
          if (dt > 0 && L > 0.004) F.vapor(tx, ty, tz, tx - dx, ty - dy, tz - dz, 0.014, 0.4, 0.22, 2.4);
          if (!o.whistle && p.tf - tt < 0.8) {
            o.whistle = true;
            st.audio.play('shell_whistle', p.tx, p.tz, 0.5);
          }
        } else if (dt > 0 && tt >= m.ign) {
          const on = !m.burn || f < m.burn,
            k = on ? 1 : Math.max(0, 1 - (f - m.burn) * 4);
          if (!o.lit) {
            o.lit = true;
            if (m.ign > 0) {
              // allumage du moteur, après l'éjection
              F.muzzle(tx, ty, tz, m.plume * 0.9, Math.atan2(-o.dx, -o.dz), [4.4, 2.8, 1.3], {
                kind: 'mg',
                el: Math.asin(Math.max(-1, Math.min(1, -o.dy)))
              });
              F.jet(5, tx, ty, tz, -o.dx, -o.dy, -o.dz, 0.4, 0.5, 1.6, 0.08, 0.32, 1.1, [0.7, 0.69, 0.67], 0.5);
              st.audio.play('missile', x, z, 0.45, 1.1);
            }
          }
          o.d += L;
          const step = (m.step / dens) * (on ? 1 : 1.7);
          let g = 0;
          while (o.d > step && g++ < 14) {
            o.d -= step;
            const q = L ? o.d / L : 0;
            this.smoke(m, tx - dx * q, ty - dy * q, tz - dz * q, k, 1);
          }
          if (g >= 14) o.d = 0;
          if (on) {
            const l = m.plume * R(0.8, 1.2);
            F.plume(tx, ty, tz, -o.dx, -o.dy, -o.dz, l * 0.8, 3.7, 2.2, 1.1);
            F.glow.add({ x: tx, y: ty, z: tz, s0: m.plume * 0.85, one: 1, r: 1.2, g: 0.65, b: 0.28 });
            if (y - hi(x, z) < 1.1) F.gglow.add({ x: tx, y: hi(tx, tz) + 0.05, z: tz, k: 1, s0: m.plume * 2.6, one: 1, r: 0.3, g: 0.15, b: 0.055 });
          }
        }
      }
      if (L > 1e-5 || neu) {
        o.x = x;
        o.y = y;
        o.z = z;
      }
    }
    if (drone && dt > 0) st.audio.loop('drone_loop', 1, drone.x, drone.z, Math.min(0.4, 0.2 + nd * 0.05));
    for (const [k, o] of T) if (o.seen !== stamp) T.delete(k);
  }
}

// ------------------------------------------------------------------ avions et pouvoirs
class Plane {
  constructor(model, k, fill = 1.6) {
    this.g = new THREE.Group();
    this.spin = [];
    this.muz = [];
    const A = assembly(model, 1),
      o = [];
    A.parts.forEach((p, i) => {
      const q = new THREE.Object3D();
      p.rest.decompose(q.position, q.quaternion, q.scale);
      for (const m of p.meshes) {
        const e = new THREE.Mesh(m.geo, m.mat);
        e.castShadow = m.mat.isMeshStandardMaterial === true;
        q.add(e);
      }
      o.push(q);
      (p.parent < 0 ? this.g : o[p.parent]).add(q);
      if (/^(rotor|spin)/.test(p.name)) this.spin.push(q);
    });
    model.mat.userData.u.uTintAmt.value = 0;
    model.mat.userData.u.uFillAmt.value = fill;
    this.pts = A.muz.map(m => ({ o: o[m.part], p: m.pos }));
    this.g.scale.setScalar(S * k);
    this.g.visible = false;
  }
  pose(x, y, z, yaw, pitch, roll) {
    this.g.visible = true;
    this.g.position.set(x, y, z);
    this.g.rotation.set(pitch, yaw, roll, 'YXZ');
  }
  /** bouche de tir i, ou point (px,py,pz) du modèle en mètres */
  point(i, px, py, pz) {
    this.g.updateMatrixWorld(true);
    const m = this.pts[i];
    if (m) return V3.copy(m.p).applyMatrix4(m.o.matrixWorld);
    return V3.set(px, py, pz).applyMatrix4(this.g.matrixWorld);
  }
}

/** appui aérien : chasseur-bombardier, A-10, AC-130, Tomahawk ; tirs de boss vers les tours */
export class Air {
  constructor(st) {
    this.st = st;
    this.L = [];
    this.run = null;
    this.group = new THREE.Group();
  }
  async load() {
    const [j, a, g] = await Promise.all(['jet', 'a10', 'ac130'].map(tryModel)),
      mk = (m, k) => {
        if (!m && !j) return null;
        const p = new Plane(m || j, m ? k : k * 1.1);
        this.group.add(p.g);
        return p;
      };
    this.jet = mk(j, 1.04);
    this.a10 = mk(a, 0.98); // 17,5 m d'envergure : plus de quatre cases
    this.ac = mk(g, 0.62); // le seul réduit : à l'échelle, ses 40 m couvriraient toute la carte pendant treize secondes
  }
  clear() {
    this.L.length = 0;
    for (const p of [this.jet, this.a10, this.ac]) if (p) p.g.visible = false;
  }
  add(o) {
    o.t = 0;
    this.L.push(o);
    return o;
  }
  /** tuyères et voile de chaleur derrière un avion à réaction */
  burner(p, pts, l, dt, c = [2.7, 1.8, 1.15]) {
    if (dt <= 0) return;
    for (const [px, py, pz] of pts) {
      const v = p.point(-1, px, py, pz),
        x = v.x,
        y = v.y,
        z = v.z;
      V3.set(0, 0, -1).applyQuaternion(p.g.quaternion);
      this.st.fx.plume(x, y, z, V3.x, V3.y, V3.z, l * R(0.85, 1.15), c[0], c[1], c[2]);
      this.st.fx.glow.add({ x, y, z, s0: l * 0.6, one: 1, r: c[0] * 0.3, g: c[1] * 0.3, b: c[2] * 0.3 });
    }
  }
  /** traînées de condensation en bout d'aile */
  tips(p, half, back, dt, o, a = 0.3) {
    if (dt <= 0) return;
    [-half, half].forEach((x, i) => {
      const v = p.point(-1, x, 0.1, back),
        k = 'w' + i;
      if (o[k]) this.st.fx.vapor(o[k][0], o[k][1], o[k][2], v.x, v.y, v.z, 0.014, 0.55, a, 2.2);
      o[k] = [v.x, v.y, v.z];
    });
  }
  step(dt, W) {
    const L = this.L;
    let n = 0;
    for (const p of [this.jet, this.a10, this.ac]) if (p) p.g.visible = false;
    for (let i = 0; i < L.length; i++) {
      const q = L[i];
      q.t += dt;
      if (this[q.k](q, dt, W) !== false) L[n++] = q;
    }
    L.length = n;
    // bombes en chute : larguées par l'avion, elles gardent son élan
    for (const b of W.strikes) {
      if (b.kind === 'bomb') this.bomb(b, dt);
      else if (b.kind === 'gau8') this.gau(b);
    }
  }
  // ------------------------------------------------ frappe aérienne
  strike(q, dt) {
    const J = this.jet,
      V = 11,
      d = (q.t - 1.62) * V,
      up = Math.max(0, q.t - 1.95),
      x = q.x + q.dx * d - q.dz * up * up * 1.6,
      z = q.z + q.dz * d + q.dx * up * up * 1.6,
      y = q.gy + 3 + up * up * 3.4;
    if (q.t > 3.6) return false;
    q.px = x;
    q.py = y;
    q.pz = z;
    if (!J) return;
    J.pose(x, y, z, Math.atan2(q.dx, q.dz) - up * 0.75, -Math.min(0.5, up * 0.9), Math.min(1.1, up * 1.9));
    this.burner(J, [[0, 0, -5.6]], 0.85, dt);
    this.tips(J, 4.4, -1.5, dt, q, 0.34);
    if (q.t < 2.4 && dt > 0) this.wash(x, z, y - q.gy, dt);
  }
  /** souffle d'un avion très bas : la poussière se lève sous lui */
  wash(x, z, y, dt) {
    const F = this.st.fx;
    if (Math.random() < dt * 26 * F.dens() * Math.max(0, 1 - y / 4.5)) {
      const h = F.h(x, z);
      F.smoke.add({
        x: x + R(-0.5, 0.5),
        y: h + 0.08,
        z: z + R(-0.5, 0.5),
        vx: R(-0.9, 0.9),
        vy: R(0.1, 0.35),
        vz: R(-0.9, 0.9),
        drag: 1.8,
        life: R(0.9, 1.6),
        s0: 0.12,
        s1: R(0.45, 0.8),
        rot: R(0, 6),
        r: F.soil[0],
        g: F.soil[1],
        b: F.soil[2],
        a: 0.34,
        f0: 0,
        f1: 60,
        fout: 0.8
      });
    }
  }
  bomb(b, dt) {
    const T = 0.85;
    if (b.t > T) return;
    if (!b.v) {
      const j = this.L.find(q => q.k === 'strike'),
        gy = this.st.fx.h(b.x, b.z);
      b.v =
        j && j.px !== undefined
          ? { x: j.px - j.dx * 0.3, y: j.py - 0.2, z: j.pz - j.dz * 0.3, dx: j.dx, dz: j.dz }
          : { x: b.x, y: gy + 3, z: b.z, dx: 0, dz: 1 };
      b.v.gy = gy;
      b.v.r = R(0, 6);
    }
    const v = b.v,
      f = 1 - b.t / T,
      g = f * (1.55 - 0.55 * f), // freinée par ses ailettes
      x = v.x + (b.x - v.x) * g,
      z = v.z + (b.z - v.z) * g,
      y = v.y + (v.gy - v.y) * f * f;
    this.st.mun.put('bomb_500', x, y, z, v.dx * (1.25 - f), -1.9 * f, v.dz * (1.25 - f) + 0.001, v.r);
    if (dt > 0 && v.lx !== undefined) this.st.fx.vapor(v.lx, v.ly, v.lz, x, y, z, 0.014, 0.35, 0.2, 2);
    v.lx = x;
    v.ly = y;
    v.lz = z;
  }
  // ------------------------------------------------ A-10
  a10run(q, dt) {
    const P = this.a10,
      st = this.st,
      F = st.fx,
      V = 7.4,
      lead = 4.6,
      t = q.t - q.delay,
      d = -q.len / 2 - lead + t * V,
      out = Math.max(0, t - q.dur - 0.1),
      side = q.side,
      x = q.x + q.dx * d + q.dz * side * out * out * 1.5,
      z = q.z + q.dz * d - q.dx * side * out * out * 1.5,
      dive = 1 - sm(-0.9, q.dur, t),
      y = q.gy + 2.7 + dive * 1.5 + out * out * 2.1;
    if (t > q.dur + 2.5) return false;
    this.run = q; // passe en cours : les gerbes au sol s'inclinent dans son sens
    const yaw = Math.atan2(q.dx, q.dz) + side * out * 0.42;
    if (P) {
      P.pose(x, y, z, yaw, t < q.dur ? 0.17 : 0.17 - Math.min(0.55, out * 1.2), -side * Math.min(1, out * 1.6) + Math.sin(q.t * 5) * 0.03);
      const m = P.point(0, 0, -0.6, 8.2);
      q.mx = m.x;
      q.my = m.y;
      q.mz = m.z;
      this.tips(P, 8.4, -0.5, dt, q, 0.2);
    } else {
      q.mx = x + q.dx;
      q.my = y;
      q.mz = z + q.dz;
    }
    if (dt > 0) this.wash(x, z, y - q.gy, dt * 0.8);
    if (!q.s1 && t > -1.0) {
      q.s1 = true;
      st.audio.play('a10_fly', q.x, q.z, 1);
    }
    if (!q.s2 && t > 0.32) {
      q.s2 = true; // le son du canon arrive après les obus
      st.audio.play('a10_brrt', q.x, q.z, 1);
    }
    if (t > -0.14 && t < q.dur - 0.02 && dt > 0) {
      // le nez crache : flamme continue et fumée avalée par les ailes
      const sy = -0.42;
      F.muzzle(q.mx, q.my, q.mz, 0.4 * R(0.8, 1.2), yaw, [3.6, 2.1, 0.9], { kind: 'mg', el: sy, life: 0.035 });
      if (Math.random() < dt * 60) F.jet(2, q.mx, q.my, q.mz, q.dx, 0, q.dz, 0.4, 3, 5, 0.12, 0.55, 1.1, [0.6, 0.58, 0.55], 0.46, 1.2);
      st.shakeAt(q.x, q.z, 0.14);
    }
    // il dégage en larguant des leurres : points éblouissants qui tombent en traînant une fumée blanche
    if (P && dt > 0 && out > 0.12 && (q.fl || 0) < 9 && out > 0.12 + (q.fl || 0) * 0.1) {
      const s = q.fl & 1 ? 1 : -1,
        v = V * 0.55;
      q.fl = (q.fl || 0) + 1;
      F.arcs.put(
        x,
        y - 0.15,
        z,
        q.dx * v + q.dz * s * R(1, 1.9),
        R(0.2, 1),
        q.dz * v - q.dx * s * R(1, 1.9),
        0.032,
        F.h(x, z) + 0.6,
        R(1.2, 1.7),
        2.6,
        3.4,
        0.8,
        0.55
      );
    }
  }
  gau(b) {
    const T = 0.17;
    if (b.t > T || b.fx) return;
    b.fx = true;
    const q = this.L.find(o => o.k === 'a10run');
    if (!q || q.mx === undefined) return;
    const F = this.st.fx,
      y = F.h(b.x, b.z) + 0.05,
      D = Math.hypot(b.x - q.mx, y - q.my, b.z - q.mz);
    for (let i = 0; i < 2; i++)
      F.tr.put(q.mx, q.my, q.mz, b.x + R(-0.16, 0.16), y, b.z + R(-0.16, 0.16), 0.018, 5, 2.2, 0.65, D / Math.max(0.05, b.t), 1.5, i * 0.018, 1.3);
  }
  // ------------------------------------------------ AC-130
  gunship(q, dt, W) {
    const g = q.g,
      P = this.ac,
      st = this.st,
      T = g.dur + 2.6;
    if (q.t > T) return false;
    if ((W.state === 'won' || W.state === 'lost') && q.x !== undefined) return this.goHome(q, dt);
    const pos = t => {
      const a = ((-22 + (224 * t) / T) * Math.PI) / 180,
        u = 5.2 * Math.cos(a) + (1 - sm(0, 1.7, t)) * 8 - sm(T - 1.9, T, t) * 9,
        w = 2.4 * Math.sin(a);
      return [q.cx + q.rx * u + q.ux * w, q.cz + q.rz * u + q.uz * w];
    };
    const [x, z] = pos(q.t),
      [x2, z2] = pos(q.t + 0.05),
      yaw = Math.atan2(x2 - x, z2 - z),
      y = 5.6 + Math.sin(q.t * 0.9) * 0.12;
    if (P) {
      P.pose(x, y, z, yaw, -0.02, -0.34 + Math.sin(q.t * 0.7) * 0.03);
      for (const s of P.spin) s.rotation.z += dt * 40;
    }
    q.x = x;
    q.y = y;
    q.z = z;
    q.yaw = yaw;
    q.vol = 0.75 * sm(0, 1.5, q.t) * (1 - sm(T - 1.5, T, q.t));
    // cercle bien visible le temps de se repérer, puis à peine suggéré une fois le tir commencé
    q.ring = sm(0.2, 0.9, q.t) * (1 - 0.65 * sm(1.7, 3.2, q.t)) * (1 - sm(g.dur - 0.3, g.dur + 0.4, q.t));
    if (dt > 0) st.audio.loop('ac130_loop', 0, x, z, q.vol);
    st.aim.show(g.x, g.z, g.R, q.ring);
  }
  /** partie finie : il quitte son orbite droit devant lui, le cercle s'efface et le moteur s'éloigne */
  goHome(q, dt) {
    const o = (q.out = (q.out || 0) + dt),
      d = o * (1.6 + 2.6 * o),
      x = q.x + Math.sin(q.yaw) * d,
      z = q.z + Math.cos(q.yaw) * d,
      vol = q.vol * (1 - sm(0.4, 2.4, o));
    if (o > 2.6) return false;
    if (this.ac) {
      this.ac.pose(x, q.y + o * 0.3, z, q.yaw, -0.02 - 0.04 * sm(0, 1, o), -0.34 * (1 - sm(0, 1, o)));
      for (const s of this.ac.spin) s.rotation.z += dt * 40;
    }
    if (dt > 0 && vol > 0.01) this.st.audio.loop('ac130_loop', 0, x, z, vol);
    this.st.aim.show(q.g.x, q.g.z, q.g.R, q.ring * (1 - sm(0, 0.5, o)));
  }
  /** départ d'un coup de l'AC-130 */
  gunfire(ev) {
    const q = this.L.find(o => o.k === 'gunship' && o.g === ev.g),
      st = this.st,
      F = st.fx;
    if (!q || q.x === undefined) return;
    const i = { gun25: 0, gun40: 1, gun105: 2 }[ev.k],
      m = this.ac ? this.ac.point(i, 2.4, -0.4, 4 - i * 4) : V3.set(q.x, q.y, q.z),
      x = m.x,
      y = m.y,
      z = m.z,
      ty = F.h(ev.x, ev.z) + 0.05,
      D = Math.hypot(ev.x - x, ty - y, ev.z - z),
      yaw = Math.atan2(ev.x - x, ev.z - z),
      el = -Math.asin(Math.min(1, (y - ty) / D)),
      sp = D / ev.tf;
    if (i === 0) {
      F.muzzle(x, y, z, 0.26, yaw, [4.6, 2.8, 1.2], { kind: 'mg', el });
      for (let k = 0; k < 3; k++)
        F.tr.put(x, y, z, ev.x + R(-0.22, 0.22) * k, ty, ev.z + R(-0.22, 0.22) * k, 0.016, 4.8, 1.9, 0.55, sp, 1.3, k * 0.032, 1.2);
      st.audio.play('ac130_25', x, z, 0.6);
    } else if (i === 1) {
      F.muzzle(x, y, z, 0.42, yaw, [4.8, 3, 1.3], { kind: 'mg', el, life: 0.07 });
      F.tr.put(x, y, z, ev.x, ty, ev.z, 0.034, 5.2, 2.3, 0.65, sp, 1.5, 0, 1.9);
      F.jet(3, x, y, z, Math.sin(yaw), -0.6, Math.cos(yaw), 0.3, 1, 2.4, 0.1, 0.4, 0.9, [0.6, 0.58, 0.55], 0.4);
      st.audio.play('ac130_40', x, z, 0.75);
    } else {
      F.muzzle(x, y, z, 0.85, yaw, [5, 3.3, 1.6], { kind: 'gun', el, life: 0.12 });
      F.glow.add({ x, y, z, s0: 1.7, s1: 0.8, life: 0.1, r: 1.6, g: 1, b: 0.45, fout: 0.9 });
      F.jet(9, x, y, z, Math.sin(yaw), -0.6, Math.cos(yaw), 0.4, 1, 4, 0.2, 0.85, 1.6, [0.55, 0.53, 0.5], 0.5);
      F.tr.put(x, y, z, ev.x, ty, ev.z, 0.055, 6, 3.2, 1.1, sp, 2.2, 0, 2.6);
      F.vapor(x, y, z, ev.x, ty, ev.z, 0.03, 0.9, 0.35, 2.4);
      st.shakeAt(ev.x, ev.z, 0.16);
      st.audio.play('ac130_105', x, z, 1);
    }
  }
  // ------------------------------------------------ Tomahawk
  cruise(q, dt) {
    const st = this.st,
      F = st.fx,
      T = q.T,
      f = q.t / T;
    if (f >= 1) return false;
    // vol rasant depuis le bord de la carte, ressource, puis piqué final
    const pos = t => {
      const g = Math.max(0, (t - T * 0.62) / (T * 0.38)),
        d = (T - t) * 10.5 * (1 - 0.32 * g),
        k = sm(0, 1, g),
        y = 1.9 + 2.0 * Math.sin(Math.min(1, g * 1.02) * Math.PI * 0.62) - (1.9 + 2.0 * Math.sin(Math.PI * 0.62)) * g * g * g;
      return [
        q.x + q.dx * d + q.dz * Math.sin(t * 2.4) * 0.5 * (1 - k),
        Math.max(0.05, y) + F.h(q.x, q.z),
        q.z + q.dz * d - q.dx * Math.sin(t * 2.4) * 0.5 * (1 - k)
      ];
    };
    const [x, y, z] = pos(q.t),
      [a, b, c] = pos(q.t + 0.02),
      l = Math.hypot(a - x, b - y, c - z) || 1,
      dx = (a - x) / l,
      dy = (b - y) / l,
      dz = (c - z) / l,
      h = st.mun.put('msl_tomahawk', x, y, z, dx, dy, dz, Math.sin(q.t * 2.4) * -0.3);
    if (dt <= 0) return;
    const tx = x - dx * h,
      ty = y - dy * h,
      tz = z - dz * h;
    F.plume(tx, ty, tz, -dx, -dy, -dz, 0.6 * R(0.8, 1.2), 3.7, 2.2, 1.1);
    F.glow.add({ x: tx, y: ty, z: tz, s0: 0.5, one: 1, r: 1.4, g: 0.75, b: 0.33 });
    if (q.lx !== undefined) {
      const L = Math.hypot(tx - q.lx, ty - q.ly, tz - q.lz);
      q.d = (q.d || 0) + L;
      while (q.d > 0.13) {
        q.d -= 0.13;
        const k = L ? q.d / L : 0;
        st.fly.smoke({ life: 2.3, s0: 0.09, s1: 0.42, c: 0.7, a: 0.42 }, tx - (tx - q.lx) * k, ty - (ty - q.ly) * k, tz - (tz - q.lz) * k, 1, 1);
      }
    }
    q.lx = tx;
    q.ly = ty;
    q.lz = tz;
    this.wash(x, z, y - F.h(x, z), dt);
  }
  // ------------------------------------------------ tir d'un boss vers une tour
  boss(q, dt) {
    const f = q.t / q.T,
      F = this.st.fx;
    if (f >= 1) return false;
    const at = f => [q.x0 + (q.x - q.x0) * f, q.y0 * (1 - f) + (q.ty + 0.5) * f + (q.msl ? Math.sin(Math.PI * f) * 2.4 : 0), q.z0 + (q.z - q.z0) * f],
      [x, y, z] = at(f),
      [a, b, c] = at(Math.min(1, f + 0.02)),
      l = Math.hypot(a - x, b - y, c - z) || 1,
      dx = (a - x) / l,
      dy = (b - y) / l,
      dz = (c - z) / l;
    if (!q.msl) {
      F.lines.now({ ax: x - dx * 0.8, ay: y - dy * 0.8, az: z - dz * 0.8, bx: x, by: y, bz: z, w: 0.036, r: 5, g: 1.7, b: 0.55 });
      return;
    }
    const m = MOT.bossm,
      h = this.st.mun.put(m.m, x, y, z, dx, dy, dz, q.t * 3, m.k);
    if (dt <= 0) return;
    F.plume(x - dx * h, y - dy * h, z - dz * h, -dx, -dy, -dz, m.plume, 3.7, 1.9, 0.8);
    for (let i = 0; i < 2; i++) this.st.fly.smoke(m, x - dx * h + R(-0.04, 0.04), y - dy * h, z - dz * h + R(-0.04, 0.04), 1, 1);
  }
}
