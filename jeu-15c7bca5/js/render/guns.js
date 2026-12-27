// Tourelles : assemblage par palier, visée à inertie, recul, rotors, chaleur des canons, douilles, tirs ; aperçu de construction et portée.
// Le dessin des tours est instancié (rigs.js) : ici, le mouvement des pièces et les départs de coups. Depuis la v3.1, l'arme est seule sur son socle.
import { TOWER, MAN } from '../data/scale.js';
import * as THREE from '../../vendor/three.min.js';
import { loadModel, tryModel, assembly, flatGeometry, gust, stepGusts, S } from './models.js';
import { Rigs, ready } from './rigs.js';
import { RoadMap, arrange, preview, dress, hullOf, clearance, aside } from './emprise.js';
import { TOWERS, TRAPS } from '../data/towers.js';
import { skinOf } from '../data/themes.js';
import { before } from './engine.js';
import { mire, POINT, NET, TEINTE, ORDRE } from './reperes.js';

const PIECES = 48, // pièces d'un aperçu, au plus (comme rigs.js)
  K = S * TOWER,
  v = new THREE.Vector3(),
  dir = new THREE.Vector3(),
  w3 = new THREE.Vector3(),
  R = (a, b) => a + Math.random() * (b - a),
  clamp = (x, a, b) => (x < a ? a : x > b ? b : x),
  wrap = d => ((((d + Math.PI) % 6.283185) + 6.283185) % 6.283185) - Math.PI,
  tierOf = t => (t.level >= 4 ? t.branch : t.level),
  HOT = [4, 2.35, 0.9],
  /** hauteur visée sur un fantassin : le bas de la poitrine */
  CHEST = S * MAN * 1.15;
/** méthode de tir selon l'évènement */
const SHOT = { bullet: 'bullet', rail: 'rail', shell: 'shell', arty: 'howitzer', missile: 'missile', drone: 'drone', rocket: 'rocket' };
/** modèle d'une tour quand il ne porte pas son nom (« drone » est aussi un ennemi) */
const MODEL = { drone: 'switchblade' },
  PALIERS = [1, 2, 3, 'A', 'B'];
/** site de tir fixe des armes à tir courbe ; les autres visent leur cible */
const ELEV = { mortar: 0.82, mlrs: 0.62, missile: 0.42, missileA: 0.66, javelin: 0.3, drone: 0 };
/** site apparent des tubes inclinés dans le modèle même */
const TILT = { drone: 0.8, javelinA: 0.85 };
/** longs tubes : hauteur du pivot et avance (m), pour passer au-dessus des voisines et des engins de la route */
const LONG = { cannon: [1.5, 0.6], rail: [1.62, 0.1], gatling: [1.55, 0], sniper: [1.65, 0], mg: [1.42, 0] };
/** site le plus bas des longs tubes (rad) ; -0,35 pour les autres : la pièce ne touche pas son propre socle */
const LOW = { cannon: -0.12, rail: -0.16 };
/**
 * En vue d'ensemble, l'arme (jamais le socle) est grossie : un tube de 10 cm n'y fait pas un point d'écran. Un facteur par palier 1, 2, 3, A, B ; les
 * armes légères en ont le plus besoin, et chaque palier prend de la carrure. De près et en caméra de combat, tout revient à l'échelle réelle.
 */
export const GROS = {
  mg: [1.3, 1.38, 1.45, 1.25, 1.3],
  minigun: [1.3, 1.34, 1.36, 1.25, 1.34],
  sniper: [1.4, 1.42, 1.44, 1.24, 1.34],
  javelin: [1.22, 1.24, 1.26, 1.2, 1.2],
  cannon: [1, 1.08, 1.14, 1.2, 1.16],
  mortar: [1, 1.04, 1.06, 1.06, 1.14],
  rail: [1, 1, 1, 1, 1]
};
const GROS0 = [1.12, 1.14, 1.16, 1.14, 1.14],
  rang = { A: 3, B: 4 };
/** nervosité de la visée (pulsation du ressort) */
const AIM = {
  mg: 21,
  minigun: 19,
  gatling: 24,
  sniper: 17,
  cannon: 13,
  flame: 16,
  javelin: 10,
  mortar: 8,
  missile: 11,
  emp: 8,
  drone: 8,
  laser: 15,
  mlrs: 7,
  rail: 10
};
/**
 * recul : a course (m), w vivacité ; kick : bascule de la tourelle (rad) ; base : bascule du socle ; push : glissade de toute la pièce (cases)
 */
const REC = {
  mg: { a: 0.13, w: 46, kick: 0.012, base: 0.004 },
  minigun: { a: 0.03, w: 60, kick: 0.004, base: 0.002 },
  gatling: { a: 0.05, w: 60, kick: 0.005, base: 0.003 },
  cannon: { a: 0.42, w: 19, kick: 0.085, base: 0.05, push: 0.036 },
  sniper: { a: 0.24, w: 22, kick: 0.05, base: 0.02, push: 0.008 },
  mortar: { a: 0.85, w: 13, kick: 0.075, base: 0.06, push: 0.05 },
  rail: { a: 0.55, w: 13, kick: 0.07, base: 0.05, push: 0.034 },
  missile: { a: 0, w: 20, kick: 0.045, base: 0.02, push: 0.014 },
  javelin: { a: 0.1, w: 20, kick: 0.05, base: 0.015, push: 0.01 },
  drone: { a: 0, w: 20, kick: 0.03, base: 0.01 },
  mlrs: { a: 0, w: 20, kick: 0.035, base: 0.022, push: 0.02 }
};
/** rechargement : la pièce s'abaisse pendant que t.cd dépasse th */
const RELOAD = { mlrs: { el: 0.04, th: 1.3 }, javelin: { el: -0.28, th: 1.0 }, mortar: { el: 0.36, th: 0.8 } };
/** pièces dont le métal chauffe : temps de chauffe et de refroidissement (s), k : force de la lueur, shot : chaleur ajoutée par coup */
const HEAT = {
  minigun: { up: 2.6, dn: 6, k: 1 },
  gatling: { up: 3, dn: 7, k: 1 },
  mg: { up: 6, dn: 7, k: 0.66 },
  cannon: { dn: 9, k: 0.34, shot: 0.24 },
  mortar: { dn: 11, k: 0.34, shot: 0.26 },
  rail: { dn: 7, k: 0.55, shot: 0.42 }
};
/** souffle de bouche au sol et dans la végétation : rayon (cases) et force */
const WASH = {
  mg: [1.1, 0.16],
  minigun: [1.25, 0.22],
  gatling: [1.5, 0.3],
  sniper: [1.5, 0.45],
  cannon: [2.6, 1.1],
  mortar: [3.4, 1.4],
  missile: [2, 0.7],
  javelin: [1.5, 0.5],
  drone: [1.1, 0.3],
  mlrs: [2.4, 0.9],
  rail: [3, 1.2]
};

/** laiton tombé au pied des pièces : il reste jusqu'à la fin de la partie, le plus ancien laisse sa place */
class Brass {
  constructor(height) {
    const g = new THREE.CylinderGeometry(0.82, 1, 2, 6, 1).rotateX(Math.PI / 2), // demi-longueur 1, rayon 1
      m = (this.im = new THREE.InstancedMesh(
        g,
        new THREE.MeshStandardMaterial({ color: 0x8f7340, roughness: 0.42, metalness: 0.7, emissive: 0x140e04 }),
        800
      ));
    this.h = height;
    this.i = this.n = 0;
    m.count = 0;
    m.visible = false;
    m.frustumCulled = false;
    m.receiveShadow = true;
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.setColorAt(0, new THREE.Color(1, 1, 1));
    this.o = new THREE.Object3D();
    this.c = new THREE.Color();
  }
  /** l, r : longueur et rayon de l'étui en mètres */
  put(x, z, l, r) {
    const o = this.o,
      m = this.im,
      y = this.h(x, z),
      sx = this.h(x + 0.06, z) - y,
      sz = this.h(x, z + 0.06) - y;
    o.position.set(x, y + r * S * 0.9, z);
    o.rotation.set(Math.atan2(sz, 0.06), R(0, 6.28), -Math.atan2(sx, 0.06));
    o.scale.set(r * S, r * S, l * S * 0.5);
    o.updateMatrix();
    m.setMatrixAt(this.i, o.matrix);
    m.setColorAt(this.i, this.c.setScalar(R(0.6, 1.15)));
    m.instanceMatrix.addUpdateRange(this.i * 16, 16);
    m.instanceColor.addUpdateRange(this.i * 3, 3);
    m.instanceMatrix.needsUpdate = m.instanceColor.needsUpdate = true;
    this.i = (this.i + 1) % 800;
    this.n = Math.max(this.n, this.i || 800);
    m.count = this.n;
    m.visible = true;
  }
  dispose() {
    this.im.geometry.dispose();
    this.im.material.dispose();
    this.im.dispose();
  }
}
/** étuis : longueur et rayon réels (m), grossissement de ceux qu'on ne verrait pas, un étui posé pour n éjectés */
const CASE = {
  case_762: { l: 0.051, r: 0.006, g: 2.6, n: 2 },
  case_50: { l: 0.099, r: 0.0102, g: 1.9, n: 1 },
  case_20: { l: 0.102, r: 0.0148, g: 1.7, n: 1 },
  case_105: { l: 0.617, r: 0.068, g: 1, n: 1 },
  case_155: { l: 0.62, r: 0.08, g: 1, n: 1 }
};

export class Guns {
  constructor(fx, height) {
    this.group = new THREE.Group();
    this.fx = fx;
    this.h = height;
    this.map = new Map();
    this.traps = new Map();
    this.models = {};
    this.t = 0;
    this.snow = 0;
    this.lay = false; // une tour posée, vendue ou remaniée : emprises à refaire
    this.mun = null; // munitions et douilles, posé par la scène
    this.world = null;
    this.rapid = 0; // tours à cadence élevée en action (lissé) : leurs lueurs s'allègent quand elles sont nombreuses
    this.nr = 0;
    this.dirtTok = 0;
    this.Q = [];
    this.pt = 0;
    /** secousse demandée à la scène : (x, z, force, dx, dz) */
    this.jolt = () => {};
    this.rigs = new Rigs();
    this.loin = 1; // part du grossissement des armes : 1 en vue d'ensemble, 0 de près
    this.off = false; // carte refermée
    this.brass = new Brass(height);
    this.group.add(this.rigs.group, this.brass.im);
    /** juste avant chaque rendu, avec la caméra de l'image : tours visibles, finesse, envoi des matrices */
    this.hook = e => {
      e.cam.updateMatrixWorld();
      this.enfler(e);
      this.rigs.view(e.cam, e.cur.dist);
      this.rigs.update();
    };
    before.add(this.hook);
    this.makeOverlay();
  }
  /** noms des modèles à garder en mémoire pour ces tours */
  static files(types) {
    return types.map(t => MODEL[t] || t);
  }
  /** paliers : ceux à préparer d'avance (l'écran titre n'améliore rien) */
  async load(types, snow, step, paliers = PALIERS) {
    this.snow = snow;
    // la terre des socles prend la couleur du sol de la carte
    const d = (this.m && this.m.level && skinOf(this.m.level).ground.earth) || [0.24, 0.18, 0.12];
    this.rigs.uTerre.value.set(d[0], d[1], d[2], snow * 0.85);
    await Promise.all(
      types.map(async t => {
        const m = (this.models[t] = (MODEL[t] && (await tryModel(MODEL[t]))) || (await loadModel(t).catch(() => loadModel('mg')))).mat;
        m.userData.u.uSnow.value = snow * 0.24;
        m.userData.u.uTintAmt.value = 0;
        m.userData.u.uFillAmt.value = 2.3; // les tours restent lisibles à contre-jour
        m.color.setScalar(1.5); // peinture mate et sombre : éclaircie pour se détacher de l'herbe et de la nuit
        step && step();
      })
    );
    // chaque palier de chaque arme, réuni et allégé d'avance (gardé d'une carte à l'autre) : ni la pose ni l'amélioration ne figent l'image
    await ready().catch(e => console.warn('allègement', e.message));
    let t0 = performance.now();
    for (const q of paliers)
      for (const t of types) {
        if (this.off) return; // carte refermée entre-temps : rien à préparer
        if (!TOWERS[t] || !this.models[t]) continue;
        this.rigs.set(t, this.models[t], q);
        if (performance.now() - t0 < 12) continue;
        await new Promise(ok => setTimeout(ok, 0));
        t0 = performance.now();
      }
  }
  /** ce qui n'entre dans la scène qu'à la première pose, à dessiner une fois pendant le chargement (Stage.warm) */
  avance() {
    const L = [];
    for (const t in this.models) {
      if (TOWERS[t]) for (const m of this.holo) L.push(new THREE.Mesh(this.holoGeo(t, this.rigs.set(t, this.models[t], 1).G), m.material));
      else L.push(this.trapMesh(t), ...this.holo.map(m => new THREE.Mesh(this.holoGeo(t, this.trapGeo(t)), m.material)));
    }
    return L;
  }
  // ---------------------------------------------------- objets
  /** pièces mobiles d'une tour : des repères seulement, le dessin est fait par rigs.js ; seul : aperçu, hors du lot des tours */
  build(type, tier, seul) {
    const model = this.models[type] || this.models.mg || Object.values(this.models)[0],
      A = assembly(model, tier),
      g = new THREE.Object3D(),
      objs = [];
    g.scale.setScalar(K);
    g.rotation.order = 'XZY'; // bascule du monde par-dessus le cap du socle
    A.parts.forEach(p => {
      const o = new THREE.Object3D();
      p.rest.decompose(o.position, o.quaternion, o.scale);
      o.userData.x0 = o.position.x;
      o.userData.y0 = o.position.y;
      o.userData.z0 = o.position.z;
      let cx = 0,
        n = 0;
      for (const m of p.meshes) {
        if (!m.geo.boundingBox) m.geo.computeBoundingBox();
        const b = m.geo.boundingBox;
        cx += (b.min.x + b.max.x) / 2;
        n++;
      }
      o.userData.cx = o.position.x + (n ? cx / n : 0);
      objs.push(o);
      (p.parent < 0 ? g : objs[p.parent]).add(o);
    });
    const f = n => objs.filter((_, i) => A.parts[i].name.startsWith(n)),
      o = { g, objs, A, turret: f('turret')[0], pitch: f('pitch')[0], recoil: f('recoil'), spin: f('spin'), dish: f('dish'), tubes: f('missile') };
    // pièce de recul de chaque bouche : son parent, sinon la plus proche en largeur
    o.rec = A.muz.map(m => {
      for (let p = m.part; p >= 0; p = A.parts[p].parent) {
        const j = o.recoil.indexOf(objs[p]);
        if (j >= 0) return j;
      }
      let b = -1,
        d = 1e9;
      o.recoil.forEach((r, j) => {
        const q = Math.abs(r.userData.cx - m.pos.x);
        if (q < d) {
          d = q;
          b = j;
        }
      });
      return b;
    });
    for (const r of o.recoil) r.userData.q = r.userData.v = 0;
    o.gros = (GROS[type] || GROS0)[rang[tier] ?? tier - 1] || 1;
    if (o.turret) o.turret.scale.setScalar(1 + (o.gros - 1) * this.loin);
    // hauteur de l'axe de tir au-dessus du socle, et longueur des tubes de la bouche au souffle arrière (cases)
    const ax = o.pitch ? A.parts[objs.indexOf(o.pitch)].world.elements : null;
    o.axe = ax ? ax[13] * K : 0.5;
    if (ax && A.muz.length) {
      let z = 1e9;
      for (const p of A.parts)
        if (/^(pitch|missile)/.test(p.name)) for (const m of p.meshes) z = Math.min(z, p.world.elements[14] + m.geo.boundingBox.min.z);
      const q = A.muz[0];
      o.back = (A.parts[q.part].world.elements[14] + q.pos.z - z) * K + 0.02;
    }
    // fenêtres d'éjection des douilles (« eject* », sinon « exhaust* »)
    for (const n of ['eject', 'exhaust'])
      if (!o.exh?.length)
        o.exh = Object.keys(A.pts)
          .filter(k => k.startsWith(n))
          .map(k => A.pts[k]);
    if (seul) o.rset = this.rigs.set(type, model, tier);
    else this.rigs.add(o, type, model, tier);
    return o;
  }
  add(t, fresh) {
    const was = this.map.get(t.id);
    this.remove(t.id);
    const o = this.build(t.type, tierOf(t));
    Object.assign(o, {
      t,
      tier: tierOf(t),
      born: fresh ? 0 : 1,
      el: 0,
      ev: 0,
      yaw: t.yaw,
      yv: 0,
      ty: t.yaw,
      tv: 0,
      idle: 0,
      ik: 0,
      tk: 0, // bascule de la tourelle et du socle : position et vitesse
      tkv: 0,
      sh: 0,
      heat: 0,
      sv: 0,
      since: 9, // temps écoulé depuis le dernier tir
      burst: 0,
      fl: 0,
      cs: 0,
      gy: this.h(t.x, t.z) - 0.02,
      seed: (t.id * 2.399) % 6.28,
      sl: 0, // glissade de la pièce sous le recul : position et vitesse
      slv: 0,
      sx: 0,
      sz: 0,
      sig: NaN,
      ix: 0, // point d'impact courant de la rafale
      iz: 0,
      ie: null,
      wt: 0,
      face: was ? was.face : this.face(t.x, t.z, t.yaw),
      // emprise (emprise.js) : but, puis valeurs affichées qui le rejoignent en douceur
      E: was ? was.E : null,
      ox: was ? was.ox : 0,
      oz: was ? was.oz : 0,
      by: was ? was.by : 0,
      mask: 0,
      lim: null,
      ce: -1, // site le plus bas permis au tube par une voisine ou un engin tout proche (-1 : libre)
      ct: R(0, 0.2)
    });
    if (!was) o.fresh = true;
    o.g.position.set(t.x + o.ox, o.gy, t.z + o.oz);
    if (o.turret) {
      o.turret.rotation.order = 'YXZ';
      o.turret.rotation.y = t.yaw - o.by;
    }
    this.map.set(t.id, o);
    this.lay = true;
    return o;
  }
  /** refait les emprises : place dans la case, cap des véhicules, garniture cachée ; les tours déjà posées glissent vers leur nouvelle place */
  settle() {
    this.lay = false;
    const road = (this.road ??= new RoadMap(this.m)),
      low = this.low,
      L = [];
    for (const o of this.map.values()) {
      const H = hullOf(o.rset.name, o.rset.tier),
        E = (o.E ||= { x: o.t.x, z: o.t.z, H, by: 0, set: false, face: o.face, y: o.gy });
      if (E.H !== H) {
        E.H = H;
        E.set = false;
      }
      L.push(E);
    }
    arrange(L, road, low);
    for (const o of this.map.values()) {
      const E = o.E;
      dress(E, o.rset.G.groups, road, low);
      o.mask = E.mask;
      o.lim = E.lim;
      o.sig = NaN;
      if (o.fresh) {
        o.fresh = false;
        o.ox = E.ox;
        o.oz = E.oz;
        o.by = E.by;
      }
    }
  }
  /** hauteurs (cases au-dessus du sol) où toucher une tour du doigt : du socle au sommet de la pièce */
  heights(t) {
    const o = this.map.get(t.id),
      H = o && o.rset ? Math.min(1.35, o.rset.G.box.max.y * K * 0.82) : 0.55;
    return [0.1, H * 0.5, H];
  }
  /** cap vers le point de route le plus proche */
  face(x, z, yaw = 0) {
    const m = this.m;
    if (!m || !m.paths || !m.paths.length || !m.paths[0].nearest) return yaw;
    let b = null,
      p = null;
    for (const q of m.paths) {
      const n = q.nearest(x, z);
      if (!b || n.d < b.d) {
        b = n;
        p = q;
      }
    }
    const i = Math.round(b.s / p.step);
    return p.x[i] === undefined ? yaw : Math.atan2(p.x[i] - x, p.z[i] - z);
  }
  remove(id) {
    const o = this.map.get(id);
    if (o) {
      this.rigs.remove(o);
      this.map.delete(id);
      this.lay = true;
    }
  }
  refresh(t) {
    const o = this.map.get(t.id);
    if (o && o.tier !== tierOf(t)) {
      const n = this.add(t);
      n.el = o.el;
      n.yaw = o.yaw;
      n.born = 0.55;
      const y = this.h(t.x, t.z);
      this.fx.dust(t.x, t.z, 0.7, 6);
      for (let i = 0; i < 16; i++)
        this.fx.motes.put(
          t.x + R(-0.35, 0.35),
          y + R(0.1, 0.7),
          t.z + R(-0.35, 0.35),
          R(-0.2, 0.2),
          R(0.5, 1.2),
          R(-0.2, 0.2),
          R(0.5, 0.9),
          0.012,
          3.4,
          3.2,
          1.9,
          -0.3,
          1,
          0.03,
          -9
        );
    }
  }
  trapMesh(type) {
    const m = this.models[type] || this.models.mg,
      g = new THREE.Mesh(flatGeometry(m), m.mat);
    g.castShadow = g.receiveShadow = true;
    g.scale.setScalar(S);
    return g;
  }
  addTrap(t) {
    const g = this.trapMesh(t.type);
    g.position.set(t.x, (this.h.low || this.h)(t.x, t.z) + 0.01, t.z);
    g.rotation.y = t.rot;
    this.traps.set(t.id, g);
    this.group.add(g);
    this.fx.dust(t.x, t.z, 0.5, 4);
  }
  removeTrap(id) {
    const g = this.traps.get(id);
    if (g) {
      this.group.remove(g);
      this.traps.delete(id);
    }
  }
  clear() {
    for (const id of [...this.map.keys()]) this.remove(id);
    for (const id of [...this.traps.keys()]) this.removeTrap(id);
    this.hideGhost();
    this.showRange(null);
    for (const o of [this.grid, this.range, this.ring, this.ring2, this.sel, this.sel2, ...this.holo]) {
      if (!o) continue;
      o.geometry.dispose();
      o.material.dispose();
    }
    before.delete(this.hook);
    this.off = true;
    this.rigs.dispose();
    this.brass.dispose();
    for (const g of this.holos.values()) g.dispose();
    this.holos.clear();
    this.Q.length = 0;
    this.deaf();
    this.world = null;
  }
  /** position de la bouche n ; remplit aussi « dir », la direction du canon */
  muzzle(o, n, out) {
    const M = o.A.muz,
      t = o.t;
    if (!M.length) {
      dir.set(Math.sin(t.yaw), 0, Math.cos(t.yaw));
      return out.set(t.x, o.gy + 0.6, t.z);
    }
    const m = M[n % M.length],
      p = o.objs[m.part];
    p.updateWorldMatrix(true, false);
    const E = p.matrixWorld.elements;
    dir.set(E[8], E[9], E[10]).normalize();
    const e = TILT[t.type + (t.branch || '')] ?? TILT[t.type];
    if (e) dir.set(Math.sin(o.yaw) * Math.cos(e), Math.sin(e), Math.cos(o.yaw) * Math.cos(e));
    return out.copy(m.pos).applyMatrix4(p.matrixWorld);
  }
  later(t, f) {
    this.Q.push({ t, f });
  }

  // ---------------------------------------------------- explosions
  /** écoute les évènements de la partie au moment où ils sont émis : l'équipe se baisse, la végétation plie */
  listen(world) {
    const L = world.events;
    if (!L || this.ear === L) return;
    this.deaf();
    this.ear = L;
    L.push = (...a) => {
      for (const ev of a) this.hear(ev);
      return Array.prototype.push.apply(L, a);
    };
  }
  deaf() {
    if (this.ear) delete this.ear.push;
    this.ear = null;
  }
  hear(ev) {
    const k = ev.t;
    if (k === 'boom' || k === 'mine') this.blast(ev.x, ev.z, ev.r || 0.8);
    else if (k === 'kill' && ev.e && !ev.e.E.soldier && !ev.e.E.fly) this.blast(ev.e.x, ev.e.z, 0.5);
  }
  /** explosion en (x,z), rayon r (0 : tir qui arrive, sans souffle) : couche la végétation */
  blast(x, z, r) {
    if (r > 0.15) gust(x, z, 1.1 + r * 2.1, clamp(0.25 + r * 0.85, 0.3, 2.2));
  }

  // ---------------------------------------------------- image par image
  sync(world, a, dt) {
    this.t += dt;
    this.world = world;
    this.listen(world);
    const F = this.fx,
      T = this.t;
    this.dirtTok = Math.min(14, this.dirtTok + dt * 62 * F.k);
    this.rapid += (this.nr - this.rapid) * Math.min(1, dt * 5);
    this.nr = 0;
    if (this.Q.length) {
      let n = 0;
      for (const q of this.Q) {
        q.t -= dt;
        if (q.t <= 0) q.f();
        else this.Q[n++] = q;
      }
      this.Q.length = n;
    }
    this.loopM = this.loopG = null;
    stepGusts(dt);
    for (const t of world.towers) if (!this.map.has(t.id)) this.add(t);
    if (this.lay) this.settle();
    for (const t of world.towers) {
      const o = this.map.get(t.id),
        off = t.off > 0;
      this.motion(o, t, dt, off, T);
      this.place(o, off);
      if (off) {
        this.short(o, t, dt);
        continue;
      }
      o.since += dt;
      this.barrels(o, t, dt);
      const k = t.s.kind;
      if (k === 'beam' && t.active) this.laser(o, t, dt);
      else if (k === 'flame') this.flamer(o, t, dt, t.active && t.target);
      else if (k === 'aura' && t.active) this.aura(o, t, dt, world);
      else if (k === 'rail') this.charge(o, t, dt);
    }
    // une seule boucle sonore par type d'arme, placée sur la tour la plus proche du regard
    const A = this.audio;
    if (A && dt > 0) {
      if (this.loopM) A.loop('minigun_loop', 0, this.loopM.t.x, this.loopM.t.z, Math.min(0.85, 0.55 + 0.06 * this.rapid));
      if (this.loopG) A.loop('gatling', 0, this.loopG.t.x, this.loopG.t.z, Math.min(0.85, 0.55 + 0.06 * this.rapid));
    }
    for (const t of world.traps) if (!this.traps.has(t.id)) this.addTrap(t);
  }
  /** l'arme grossit quand la vue s'éloigne (voir GROS), par crans assez fins pour ne pas se voir ; rien à faire tant que le zoom ne change pas */
  enfler(e) {
    const f = e.fitDist || e.cur.dist,
      k = e._free ? 0 : Math.round(clamp((e.cur.dist / f - 0.45) / 0.4, 0, 1) * 32) / 32;
    if (k === this.loin) return;
    this.loin = k;
    for (const o of this.map.values()) {
      if (!o.turret) continue;
      o.turret.scale.setScalar(1 + (o.gros - 1) * k);
      o.g.updateMatrixWorld(true);
      o.dirty = true;
    }
  }
  /** matrices du monde d'une tour, refaites seulement si une de ses pièces a bougé */
  place(o, off) {
    const p = o.g.position,
      q = o.g.rotation;
    let k =
      o.by * 23 +
      o.yaw * 1.31 +
      o.el * 7.77 +
      o.tk * 91 +
      p.x * 3.3 +
      p.y * 17 +
      p.z * 5.1 +
      q.x * 41 +
      q.z * 67 +
      o.g.scale.y * 29 +
      (off ? 1000 : 0);
    for (const r of o.recoil) k = k * 1.07 + r.position.z;
    for (const r of o.spin) k = k * 1.03 + r.rotation.z;
    for (const r of o.dish) k = k * 1.01 + r.rotation.y;
    for (const r of o.tubes) k = k * 1.09 + (r.visible ? 0.37 : 0);
    const hot = (HEAT[o.t.type]?.k || 0) * o.heat,
      lit = off ? 0.06 : 1;
    if (k === o.sig && Math.abs(hot - o.hot) < 0.004 && lit === o.lit) return;
    o.sig = k;
    o.hot = hot;
    o.lit = lit;
    o.g.updateMatrixWorld(true);
    o.dirty = true;
  }
  /** visée à inertie, bascule, recul, naissance */
  motion(o, t, dt, off, T) {
    const s = t.s,
      k = TOWERS[t.type].kind,
      rec = REC[t.type],
      n = Math.max(1, Math.ceil(dt / 0.009)),
      h = dt / n;
    let gx = 0,
      gz = 0;
    const G = o.E;
    if (G && (o.ox !== G.ox || o.oz !== G.oz || o.by !== G.by)) {
      // une voisine arrive ou s'en va : la pièce se range en quelques dixièmes de seconde
      const q = 1 - Math.exp(-dt * 5),
        db = wrap(G.by - o.by);
      o.ox += (G.ox - o.ox) * q;
      o.oz += (G.oz - o.oz) * q;
      o.by = Math.abs(db) < 0.004 ? G.by : o.by + db * q;
      if (Math.abs(G.ox - o.ox) + Math.abs(G.oz - o.oz) < 0.001) {
        o.ox = G.ox;
        o.oz = G.oz;
      }
    }
    if (LONG[t.type] && dt > 0 && (o.ct -= dt) <= 0) {
      o.ct = 0.2;
      o.ce = this.lift(o, t);
    }
    if (o.born < 1 && dt <= 0) {
      // posée ou améliorée pendant la pause : en place tout de suite, elle ne reste pas suspendue
      o.born = 1;
      o.drop = 0;
      o.g.scale.setScalar(K);
    } else if (o.born < 1) {
      // la tour tombe en place et tasse le sol
      const b0 = o.born;
      o.born = Math.min(1, o.born + dt * 2.9);
      const b = o.born,
        q = Math.min(1, b / 0.55),
        z = Math.max(0, b - 0.55) / 0.45,
        sq = z > 0 ? 1 - 0.13 * Math.sin(z * Math.PI) * (1 - z * 0.4) : 1.04;
      o.g.scale.set(K * (2 - sq), K * sq, K * (2 - sq));
      o.drop = (1 - q * q) * 0.85;
      if (b0 < 0.55 && b >= 0.55) {
        this.fx.ring(t.x, t.z, 0.75, 15);
        this.fx.dust(t.x, t.z, 0.8, 5);
        this.jolt(t.x, t.z, 0.05);
      }
      if (b >= 1) o.g.scale.setScalar(K);
    } else o.drop = 0;
    if (o.turret && k !== 'support' && dt > 0) {
      const W = AIM[t.type] || 14,
        C = 2 * 0.52 * W;
      // vitesse de la consigne, lissée : la tourelle suit sans retard et dépasse un peu quand elle s'arrête
      const vv = wrap(t.yaw - o.ty) / dt;
      o.ty = t.yaw;
      o.tv += (clamp(vv, -14, 14) - o.tv) * Math.min(1, dt * 22);
      o.idle = t.target || t.salvo > 0 || t.cd > 0.05 ? 0 : o.idle + dt;
      const scan = /mg|minigun|gatling|sniper|cannon|flame|laser|javelin/.test(t.type) && o.idle > 2.2 ? 1 : 0;
      o.ik += (scan - o.ik) * Math.min(1, dt * (scan ? 0.8 : 6));
      // un long tube au repos se range à côté des pièces voisines, pas au travers
      let goal = t.yaw;
      if (LONG[t.type] && G && G.near.length && o.idle > 1.2) {
        if (o.ay !== t.yaw || o.an !== G.near) {
          o.ay = t.yaw;
          o.an = G.near;
          o.ad = wrap(aside(G, t.yaw) - t.yaw);
        }
        goal += o.ad * Math.min(1, (o.idle - 1.2) * 0.7) + (o.ad ? 0.1 : 0.3) * o.ik * Math.sin(T * 0.42 + o.seed);
      } else goal += o.ik * 0.5 * Math.sin(T * 0.42 + o.seed);
      // un aéronef se vise là où il se voit (voir RASE)
      const vol = t.target;
      if (vol && vol.E.fly && vol.rx !== undefined) goal += wrap(Math.atan2(vol.rx - t.x, vol.rz - t.z) - Math.atan2(vol.x - t.x, vol.z - t.z));
      for (let i = 0; i < n; i++) {
        o.yv += (wrap(goal - o.yaw) * W * W + (o.tv * 0.9 - o.yv) * C) * h;
        o.yaw += o.yv * h;
      }
      o.turret.rotation.y = o.yaw - o.by;
    }
    if (o.pitch && dt > 0) {
      let el = 0;
      const e = t.target,
        q = RELOAD[t.type];
      if (ELEV[t.type] !== undefined) {
        el =
          t.type === 'missile' && e && !e.E.fly && t.branch !== 'A'
            ? 0.24
            : t.type === 'javelin' && t.branch === 'B'
              ? 0.1
              : (ELEV[t.type + (t.branch || '')] ?? ELEV[t.type]);
        if (q && t.cd > q.th && !(t.salvo > 0) && s.rate < 0.7) el = q.el;
      } else if (e && !e.dead) {
        const D = Math.max(0.4, Math.hypot(e.x - t.x, e.z - t.z)),
          y = e.ry !== undefined ? this.spot(e).y : this.h(e.x, e.z) + (e.alt || 0.2);
        el = clamp(Math.atan2(y - o.gy - o.axe, D), LOW[t.type] ?? -0.35, 1.1);
      } else if (LONG[t.type]) el = 0.1; // au repos, le tube reste haut
      if (el < o.ce && !off) el = o.ce;
      if (off) el = -0.2;
      const W = ELEV[t.type] !== undefined ? 5.5 : 15;
      for (let i = 0; i < n; i++) {
        o.ev += ((el - o.el) * W * W - o.ev * 2 * 0.7 * W) * h;
        o.el += o.ev * h;
      }
      o.pitch.rotation.x = -o.el;
    }
    if (rec && dt > 0) {
      for (let i = 0; i < n; i++) {
        // bascule : ressort peu amorti, le châssis balance deux ou trois fois
        o.tkv += (-o.tk * 340 - o.tkv * 9) * h;
        o.tk += o.tkv * h;
        for (const r of o.recoil) {
          const u = r.userData;
          if (!u.q && !u.v) continue;
          const w = u.v < 0 ? rec.w * 0.5 : rec.w; // le retour en batterie est plus lent que le recul
          u.v += (-u.q * w * w - u.v * 2 * 0.85 * w) * h;
          u.q += u.v * h;
          if (Math.abs(u.q) < 1e-4 && Math.abs(u.v) < 1e-3) u.q = u.v = 0;
        }
      }
      for (const r of o.recoil) r.position.z = r.userData.z0 - r.userData.q;
      o.sh *= Math.exp(-dt * 9);
      gx = R(-1, 1) * o.sh;
      gz = R(-1, 1) * o.sh;
      if (o.turret) o.turret.rotation.x = -o.tk;
      const b = o.tk * (rec.base / rec.kick);
      o.g.rotation.set(-b * Math.cos(o.yaw), o.by, b * Math.sin(o.yaw));
      if (rec.push && (o.sl || o.slv)) {
        // toute la pièce glisse sous le recul puis revient lentement
        for (let i = 0; i < n; i++) {
          o.slv += (-o.sl * 210 - o.slv * 24) * h;
          o.sl += o.slv * h;
        }
        if (Math.abs(o.sl) < 2e-4 && Math.abs(o.slv) < 2e-3) o.sl = o.slv = 0;
        gx += o.sx * o.sl;
        gz += o.sz * o.sl;
      }
    }
    // tubes de lancement vidés : l'engin réapparaît une fois la pièce rechargée
    for (const q of o.tubes) if (!q.visible && (q.userData.back -= dt) <= 0) q.visible = true;
    if (!rec) o.g.rotation.y = o.by;
    o.g.position.set(t.x + o.ox + gx, o.gy + (o.drop || 0), t.z + o.oz + gz);
    if (o.spin.length) {
      const run = t.spin > 0 && (t.active || o.since < 0.3) ? 25 * Math.min(1, t.spin * 1.1) : 0;
      o.sv += (run - o.sv) * Math.min(1, dt * (run > o.sv ? 7 : 1.15));
      if (o.sv < 0.05) o.sv = 0;
      for (const q of o.spin) q.rotation.z += o.sv * dt;
    }
    if (o.dish.length && !off) for (const q of o.dish) q.rotation.y += dt * 1.5;
  }
  /** site à donner à un long tube pour passer au-dessus des tours voisines et des engins qui défilent au pied de la pièce */
  lift(o, t) {
    if (!o.E) return -1;
    const [h, z] = LONG[t.type],
      sx = Math.sin(o.yaw),
      cz = Math.cos(o.yaw);
    let el = clearance(o.E, o.yaw, h, z);
    // une voisine plus basse sous le tube : il reste au moins à l'horizontale
    if (!el) {
      el = -1;
      for (const n of o.E.near) {
        const dx = n.x + n.ox - t.x - o.ox,
          dz = n.z + n.oz - t.z - o.oz;
        if (dx * sx + dz * cz > 0.3 && Math.hypot(dx, dz) < 2 && Math.abs(dx * cz - dz * sx) < 0.62) el = 0;
      }
    }
    for (const e of this.world.enemies) {
      if (e.dead || e.hid || e.E.soldier || e.E.fly) continue;
      const dx = e.x - t.x - o.ox,
        dz = e.z - t.z - o.oz,
        al = dx * sx + dz * cz;
      if (al < 0.3 || al > 1.75 || Math.abs(dx * cz - dz * sx) > 0.5) continue;
      el = Math.max(el, clamp((0.62 + (e.ry ?? o.gy) - o.gy - h * K) / Math.max(0.25, al - 0.45 - z * K), 0, 0.3));
    }
    return el;
  }
  /** chaleur, fumée de bouche après la rafale, sons d'arrêt */
  barrels(o, t, dt) {
    const H = HEAT[t.type],
      type = t.type;
    const rot = type === 'minigun' || type === 'gatling',
      on = o.since < (rot ? 0.14 : 0.2);
    if (rot && on) {
      this.nr++;
      const c = this.fx.cam,
        d = c ? Math.hypot(t.x - c.x, t.z - c.z) : 0,
        L = type === 'minigun' ? 'loopM' : 'loopG';
      if (!this[L] || d < this[L].d) this[L] = { t, d };
      o.run = true;
    } else if (o.run && rot) {
      o.run = false;
      if (this.t - this.pt > 0.25) {
        this.pt = this.t;
        this.audio && this.audio.play('minigun_down', t.x, t.z, 0.5, type === 'gatling' ? 0.85 : 1);
      }
    }
    if (!H) return;
    if (on && H.up) {
      o.heat = Math.min(1, o.heat + dt / H.up);
      o.burst += dt;
    } else {
      if (dt > 0) o.heat = Math.max(0, o.heat - (dt / H.dn) * (0.35 + 0.65 * o.heat));
      if (o.since > 0.7) o.burst = 0;
    }
    // les canons fument encore quelques secondes
    if (!on && o.heat > 0.12 && o.since < 4.2 && Math.random() < dt * 22 * o.heat * this.fx.dens()) {
      const m = this.muzzle(o, (Math.random() * 8) | 0, v),
        b = H.shot ? R(0, 0.12) : R(0, 0.35),
        g = H.shot ? 1.7 : 1;
      this.fx.smoke.add({
        x: m.x - dir.x * b,
        y: m.y - dir.y * b + 0.02,
        z: m.z - dir.z * b,
        vx: R(-0.05, 0.05),
        vy: R(0.28, 0.5),
        vz: R(-0.05, 0.05),
        life: R(0.9, 1.6),
        s0: 0.03 * g,
        s1: R(0.14, 0.26) * g,
        rot: R(0, 6),
        vr: R(-0.6, 0.6),
        r: 0.78,
        g: 0.77,
        b: 0.76,
        a: 0.34 * Math.min(1, o.heat * 2),
        f0: 0,
        f1: 60,
        fin: 0.1,
        fout: 0.8
      });
    }
  }
  /** tour neutralisée : arcs et fumée */
  short(o, t, dt) {
    const F = this.fx,
      y = o.gy;
    if (Math.random() < dt * 14)
      F.motes.put(
        t.x + R(-0.25, 0.25),
        y + R(0.3, 0.8),
        t.z + R(-0.25, 0.25),
        R(-1.2, 1.2),
        1.6,
        R(-1.2, 1.2),
        0.4,
        0.016,
        2.4,
        3.8,
        7,
        7,
        0.8,
        0.03,
        y
      );
    if (Math.random() < dt * 5) this.zap(t.x + R(-0.2, 0.2), y + R(0.3, 0.8), t.z + R(-0.2, 0.2), 0.28, 0.1);
    if (Math.random() < dt * 5) F.puff(t.x, y + 0.55, t.z, 0.45, 0.12, 0.45, 1.4, 0.5);
  }
  /** petit arc électrique brisé */
  zap(x, y, z, r, life, w = 0.009, c = [2.2, 3.8, 7]) {
    let ax = x + R(-r, r),
      ay = y + R(-r, r) * 0.6,
      az = z + R(-r, r);
    const n = 4,
      ex = (x + R(-r, r) - ax) / n,
      ey = (y + R(-r, r) * 0.6 - ay) / n,
      ez = (z + R(-r, r) - az) / n;
    for (let i = 0; i < n; i++) {
      const bx = ax + ex + R(-r, r) * 0.25,
        by = ay + ey + R(-r, r) * 0.25,
        bz = az + ez + R(-r, r) * 0.25;
      this.fx.lines.add({ ax, ay, az, bx, by, bz, w, r: c[0], g: c[1], b: c[2], life });
      ax = bx;
      ay = by;
      az = bz;
    }
  }
  /** donne le coup de recul : k force relative, n numéro de bouche */
  kick(o, k = 1, n = 0) {
    const c = REC[o.t.type];
    if (!c) return;
    const r = o.recoil[o.rec[n % Math.max(1, o.rec.length)]] || null;
    for (const q of o.recoil) if (q === r || o.recoil.length === 1 || o.t.type === 'mg') q.userData.v += c.a * k * c.w * 2.4;
    o.tkv += c.kick * k * 27;
    o.sh = Math.min(0.03, o.sh + c.base * k * 0.28);
    if (c.push) {
      o.sx = -Math.sin(o.yaw);
      o.sz = -Math.cos(o.yaw);
      o.slv = Math.min(3, o.slv + c.push * k * 34);
    }
    const H = HEAT[o.t.type];
    if (H && H.shot) o.heat = Math.min(1, o.heat + H.shot * Math.min(1, k, 1.1 / (o.t.s.rate || 1)));
  }
  /**
   * Souffle de bouche : il couche l'herbe et les branches, et arrache la poussière du sol devant la pièce.
   * k : force relative ; n : bouffées de poussière au ras du sol (0 : végétation seule).
   */
  wash(o, x, y, z, dx, dz, k = 1, n = 0) {
    const [r, p] = WASH[o.t.type] || [1, 0.2],
      F = this.fx;
    gust(x + dx * 0.2, z + dz * 0.2, r * (0.7 + 0.3 * k), p * k);
    if (!n) return;
    const l = Math.hypot(dx, dz) || 1,
      ux = dx / l,
      uz = dz / l,
      q = clamp(1.4 - (y - this.h(x, z)) * 0.9, 0.25, 1); // une bouche haute soulève moins de terre
    if (this.wet(x + ux * 0.4, z + uz * 0.4)) return;
    for (let i = 0; i < n; i++) {
      const d = 0.12 + i * 0.26 * r * 0.5,
        px = x + ux * d,
        pz = z + uz * d;
      F.jet(
        1.6 * k * q,
        px,
        this.h(px, pz) + 0.05,
        pz,
        ux * 0.8,
        0.16,
        uz * 0.8,
        0.75,
        0.7,
        2.6 * k,
        0.07,
        (0.3 + 0.16 * i) * k * q,
        1.2,
        F.soil,
        0.42 * q,
        2.6
      );
    }
  }
  wet(x, z) {
    return !!(this.fx.water && this.fx.water(x, z));
  }
  /** éjecte une douille sur le côté droit de l'arme */
  shellOut(o, name, px, py, pz, n = 0) {
    const M = this.mun;
    if (!M) return;
    const p = o.pitch || o.turret;
    if (!p) return;
    const e = o.exh.length ? o.exh[n % o.exh.length] : null;
    if (e) {
      const q = o.objs[e.part];
      q.updateWorldMatrix(true, false);
      w3.copy(e.pos).applyMatrix4(q.matrixWorld);
    } else {
      p.updateWorldMatrix(true, false);
      w3.set(px, py, pz).applyMatrix4(p.matrixWorld);
    }
    const s = Math.sin(o.yaw),
      c = Math.cos(o.yaw),
      sd = (e ? Math.sign(e.pos.x) || 1 : px < 0 ? -1 : 1) * R(0.8, 1.5),
      bk = R(-0.35, 0.15);
    const vx = c * sd + s * bk,
      vz = -s * sd + c * bk;
    M.eject(name, w3.x, w3.y, w3.z, vx, R(0.9, 1.7), vz);
    this.litter(o, name, w3.x + vx * 0.5, w3.z + vz * 0.5);
  }
  /** étui retombé : il reste au pied de la pièce, hors de la dalle */
  litter(o, name, x, z) {
    const c = CASE[name],
      t = o.t;
    if (!c || (o.lt = (o.lt || 0) + 1) % c.n) return;
    let dx = x - t.x + R(-0.1, 0.1),
      dz = z - t.z + R(-0.1, 0.1);
    const d = Math.hypot(dx, dz) || 1,
      m = Math.max(d, R(0.5, 0.74)) / d;
    dx = t.x + dx * m;
    dz = t.z + dz * m;
    this.later(0.75, () => this.wet(dx, dz) || this.brass.put(dx, dz, c.l * c.g, c.r * c.g));
  }

  // ---------------------------------------------------- armes à effet continu
  laser(o, t, dt) {
    const F = this.fx,
      s = t.s,
      L = s.beams > 1 ? t.targets || [] : [t.target],
      B = t.branch === 'B',
      c = B ? [6.5, 2.4, 1.3] : [1.5, 3.4, 6.6];
    for (let i = 0; i < L.length; i++) {
      const e = L[i];
      if (!e || e.dead || e.rx === undefined) continue;
      const m = this.muzzle(o, i, v),
        r = s.beams > 1 ? t.rm?.get(e.id) || 0 : t.ramp,
        j = 0.012 + 0.02 * r,
        bx = e.rx + R(-j, j),
        by = this.spot(e).y + R(-j, j),
        bz = e.rz + R(-j, j),
        fl = R(0.82, 1.12),
        w = (0.012 + 0.016 * r + (B ? 0.008 : 0)) * fl;
      F.lines.now({ ax: m.x, ay: m.y, az: m.z, bx, by, bz, w: w * 3, r: c[0] * 0.2, g: c[1] * 0.2, b: c[2] * 0.2 });
      F.lines.now({ ax: m.x, ay: m.y, az: m.z, bx, by, bz, w: w * 0.8, r: c[0] * (0.8 + r), g: c[1] * (0.8 + r), b: c[2] * (0.8 + r) });
      if (dt <= 0) continue;
      F.glow.add({ x: m.x, y: m.y, z: m.z, s0: 0.16 + 0.1 * r, one: 1, r: c[0] * 0.5, g: c[1] * 0.5, b: c[2] * 0.5 });
      F.glow.add({ x: bx, y: by, z: bz, s0: (0.15 + r * 0.24) * fl, one: 1, r: 3, g: 1.5 + c[1] * 0.12, b: 0.6 + c[2] * 0.12 });
      if (!e.E.fly) F.gglow.add({ x: bx, y: e.ry + 0.05, z: bz, k: 1, s0: 0.75 + 0.7 * r, one: 1, r: 0.7, g: 0.4, b: 0.22 });
      // métal en fusion qui gicle et retombe
      if (Math.random() < dt * (18 + 50 * r) * F.dens())
        F.sparks(2, bx, by, bz, (m.x - bx) * 0.12, 0.7, (m.z - bz) * 0.12, 0.8, 0.8, 2.6 + 1.6 * r, 0.7, 0.012, [7, 3.2, 0.9], 8, 0.035);
      if (Math.random() < dt * (4 + 12 * r) * F.dens()) F.puff(bx, by + 0.06, bz, 0.3 + 0.2 * r, 0.14, 0.42, 1, 0.75);
    }
  }
  flamer(o, t, dt, on) {
    const F = this.fx,
      s = t.s,
      A = t.branch === 'A',
      B = t.branch === 'B',
      n = o.A.muz.length || 1;
    // veilleuse à la bouche
    if (dt > 0 && !on && Math.random() < dt * 14) {
      const m = this.muzzle(o, 0, v);
      F.flame(m.x, m.y - 0.02, m.z, 0.05, 0, 0.25, 0, 0.3);
    }
    if (!on || dt <= 0) return;
    o.since = 0;
    o.fT = (o.fT || 0) + dt;
    const D = clamp(Math.hypot(t.target.x - t.x, t.target.z - t.z) + 0.35, s.range * 0.55, s.range * 1.05),
      gy = this.h(t.target.x, t.target.z),
      // le jet balaie lentement et ondule
      sweep = Math.sin(this.t * 5.3 + o.seed) * s.arc * 0.42 + Math.sin(this.t * 12.7) * 0.05,
      yaw = o.yaw + sweep * (A ? 1 : 0.7),
      V = (B ? 6.2 : 4.7) * (0.75 + D * 0.16);
    o.fl += dt * (B ? 78 : 70) * (0.45 + 0.55 * F.k);
    while (o.fl > 1) {
      o.fl--;
      const m = this.muzzle(o, (Math.random() * n) | 0, v),
        y = yaw + R(-1, 1) * s.arc * 0.26,
        q = R(0.82, 1.12),
        life = (D / V) * q * 1.5,
        vy = (gy + 0.12 - m.y) / (life * 0.8) + 0.55,
        f = R(0, 24);
      F.fire.add({
        x: m.x,
        y: m.y,
        z: m.z,
        vx: Math.sin(y) * V,
        vy,
        vz: Math.cos(y) * V,
        drag: 1.35,
        grav: 1.6,
        gy: gy + 0.07,
        wait: R(0, dt),
        life,
        s0: 0.035,
        s1: (B ? 0.27 : 0.34) + s.arc * 0.3,
        rot: R(0, 6.28),
        vr: R(-3, 3),
        f0: f,
        f1: f + 26,
        r: B ? 1.8 : 2.5,
        g: B ? 1.7 : 1.45,
        b: B ? 2 : 0.6,
        r1: 1.8,
        g1: 0.85,
        b1: 0.32,
        a: 0.62,
        fin: 0.04,
        fout: 0.42
      });
    }
    // racine du jet : flammes serrées qui s'élargissent en serpentant, sans trou entre la buse et l'embrasement
    const m = this.muzzle(o, 0, v),
      fx = Math.sin(yaw),
      fz = Math.cos(yaw),
      wob = B ? 0.3 : 1,
      len = B ? 0.62 : 0.5;
    o.fj = Math.min(6, (o.fj || 0) + dt * 180 * (0.4 + 0.6 * F.k));
    for (; o.fj > 1; o.fj--) {
      const q = Math.pow(Math.random(), 1.2) * len,
        side = 0.075 * q * wob * Math.sin(this.t * 21 - q * 18 + o.seed),
        f = R(0, 30),
        w = q * D;
      F.fire.add({
        x: m.x + (fx * q + fz * side) * D,
        y: m.y + (gy + 0.12 - m.y) * q * q + 0.1 * Math.sin(q * 3),
        z: m.z + (fz * q - fx * side) * D,
        vx: fx * V * 0.55,
        vy: 0.12,
        vz: fz * V * 0.55,
        life: R(0.1, 0.17),
        s0: 0.055 + 0.075 * w,
        s1: 0.08 + 0.13 * w,
        rot: R(0, 6.28),
        vr: R(-5, 5),
        f0: f,
        f1: f + 7,
        r: 2.9,
        g: 1.5,
        b: 0.5,
        r1: 2.3,
        g1: 1,
        b1: 0.32,
        a: 0.8,
        fin: 0.12,
        fout: 0.5
      });
    }
    F.glow.add({ x: m.x + fx * 0.05, y: m.y, z: m.z + fz * 0.05, s0: R(0.1, 0.15), one: 1, r: 2.4, g: 1, b: 0.28 });
    F.gglow.add({
      x: t.x + fx * D * 0.72,
      y: gy + 0.05,
      z: t.z + fz * D * 0.72,
      k: 1,
      s0: D * 0.62 * R(0.9, 1.1),
      one: 1,
      r: 0.85,
      g: 0.36,
      b: 0.09
    });
    // le liquide enflammé reste au sol
    o.pl = (o.pl || 0) - dt;
    if (o.pl <= 0) {
      o.pl = A ? 0.1 : 0.17;
      const q = R(0.55, 1.05) * D,
        y = yaw + R(-0.5, 0.5) * s.arc;
      F.pool(t.x + Math.sin(y) * q, t.z + Math.cos(y) * q, A ? R(0.2, 0.34) : R(0.13, 0.22), A ? 4.2 : 1.7, t);
    }
    if (Math.random() < dt * (A ? 15 : 9) * F.dens()) {
      const q = R(0.6, 1.05) * D;
      F.puff(t.x + fx * q, gy + R(0.35, 0.6), t.z + fz * q, R(0.5, 0.85), 0.06, 0.45, 1.9, 0.95);
    }
    if (B) {
      // aérosol : détonation à l'extrémité du jet
      o.tb = (o.tb ?? 0.35) - dt;
      if (o.tb <= 0) {
        o.tb = R(0.4, 0.62);
        const x = t.target.rx ?? t.target.x,
          z = t.target.rz ?? t.target.z;
        F.explosion(x + R(-0.25, 0.25), gy + 0.12, z + R(-0.25, 0.25), R(0.42, 0.58), {
          kind: 'fuel',
          nodec: Math.random() < 0.7,
          quiet: true,
          col: 0
        });
        F.shock(x, gy + 0.08, z, 1.5, 0.22, 0.7, [0.8, 0.75, 0.7]);
        this.jolt(x, z, 0.05);
        this.audio && this.audio.play('explosion1', x, z, 0.4, 0.8);
      }
    }
  }
  aura(o, t, dt, world) {
    const F = this.fx,
      s = t.s;
    o.aT = (o.aT || 0) - dt;
    if (o.aT <= 0) {
      o.aT = 0.85;
      F.shockB.add({
        x: t.x,
        y: o.gy + 0.12,
        z: t.z,
        k: 1,
        s0: 0.3,
        s1: s.range * 1.02,
        life: 1.15,
        r: 0.26,
        g: 0.44,
        b: 0.66,
        a: 0.6,
        fin: 0.1,
        fout: 0.6
      });
    }
    // l'air tremble au-dessus des cibles, leur équipement fume : une victime au hasard parmi celles qui sont à portée
    if (Math.random() < dt * 30) {
      let e = null,
        n = 0;
      for (const q of world.enemies) {
        if (q.dead || q.hid || q.rx === undefined) continue;
        const dx = q.x - t.x,
          dz = q.z - t.z;
        if (dx * dx + dz * dz < s.range * s.range && Math.random() * ++n < 1) e = q;
      }
      if (e) {
        const man = e.E.soldier;
        F.puff(e.rx + R(-0.1, 0.1), e.ry + (man ? CHEST : 0.3), e.rz + R(-0.1, 0.1), 0.34, 0.75, 0.3, 0.8, 0.6);
        if (Math.random() < (man ? (t.branch === 'B' ? 0.5 : 0.15) : 0.5))
          this.zap(e.rx, e.ry + (man ? CHEST : 0.25), e.rz, man ? 0.12 : 0.24, 0.1, 0.007);
      }
    }
  }
  /** condensateurs du railgun : arcs de plus en plus serrés avant le coup */
  charge(o, t, dt) {
    if (!t.target || dt <= 0) return;
    const per = 1 / t.s.rate,
      k = 1 - t.cd / Math.min(1.1, per * 0.6);
    if (k <= 0) return;
    const F = this.fx,
      m = this.muzzle(o, (o.n ?? t.shots) + 1, v),
      L = R(0.05, 0.75);
    if (Math.random() < dt * (12 + 50 * k)) this.zap(m.x - dir.x * L, m.y - dir.y * L, m.z - dir.z * L, 0.12 + 0.06 * k, 0.07, 0.006 + 0.005 * k);
    F.glow.add({
      x: m.x - dir.x * 0.1,
      y: m.y,
      z: m.z - dir.z * 0.1,
      s0: 0.1 + 0.24 * k * R(0.7, 1.1),
      one: 1,
      r: 0.8 * k,
      g: 1.6 * k,
      b: 3 * k
    });
  }

  // ---------------------------------------------------- tirs
  /** évènement de tir : lueurs, traçantes, recul, douilles, sons */
  fire(ev, audio) {
    const t = ev.tower,
      o = this.map.get(t.id);
    this.audio = audio;
    if (!o) return;
    // numéro du coup : compté ici, car plusieurs coups d'une même cadence arrivent ensemble (t.shots a déjà pris la valeur du dernier)
    o.n = (o.n ?? t.shots - 1) + 1;
    const m = this.muzzle(o, o.n, v);
    o.gap = o.since; // silence avant ce coup
    o.since = 0;
    if (ev.p) {
      ev.p.mx = m.x;
      ev.p.my = m.y;
      ev.p.mz = m.z;
      ev.p.ux = dir.x;
      ev.p.uy = dir.y;
      ev.p.uz = dir.z;
    }
    this[SHOT[ev.k]](o, t, ev, m.x, m.y, m.z, dir.x, dir.y, dir.z, audio);
  }
  /** point visé sur un ennemi */
  spot(e) {
    return w3.set(
      e.rx ?? e.x,
      (e.ry ?? this.h(e.x, e.z) + (e.alt ?? 0)) + (e.E.fly ? 0.03 : e.E.soldier ? CHEST : 0.12 + Math.min(0.75, e.E.r) * 0.3),
      e.rz ?? e.z
    );
  }
  /**
   * Une balle : traçante de la bouche à la cible, ou à côté si elle manque. sp : dispersion (cases à 1 case), hit : part au but,
   * c couleur, w largeur, seg longueur, pix largeur minimale à l'écran. Renvoie vrai si elle touche.
   */
  round(o, e, x, y, z, sp, hit, c, w, seg, pix, speed, wait, size) {
    const F = this.fx,
      p = this.spot(e),
      D = Math.hypot(p.x - x, p.z - z) || 1,
      ux = (p.x - x) / D,
      uz = (p.z - z) / D,
      fly = e.E.fly,
      lock = fly || o.wt >= 1,
      ok = lock && Math.random() < hit,
      s = sp * D;
    let bx, by, bz;
    if (ok || fly) {
      bx = p.x + R(-1, 1) * (ok ? e.E.r * 0.45 : s);
      by = p.y + R(-1, 1) * (ok ? 0.05 : s * 0.5);
      bz = p.z + R(-1, 1) * (ok ? e.E.r * 0.45 : s);
      if (!ok) {
        // rafale perdue dans le ciel : elle continue derrière l'appareil
        const g = R(1.6, 3.4) / D;
        bx += (bx - x) * g;
        by += (by - y) * g;
        bz += (bz - z) * g;
      }
    } else {
      // les impacts suivent le point qui court vers la cible, puis fouillent le sol devant et derrière elle
      const g = lock ? Math.sin(this.t * 6.5 + o.seed) * 0.5 + R(-0.2, 0.7) : R(-0.07, 0.07),
        q = lock ? s : s * 0.4;
      bx = (lock ? p.x : o.ix) + ux * g + R(-1, 1) * q;
      bz = (lock ? p.z : o.iz) + uz * g + R(-1, 1) * q;
      by = this.h(bx, bz) + 0.02;
    }
    if (fly) F.tr.put(x, y, z, bx, by, bz, w, c[0], c[1], c[2], speed, seg, wait, pix, 0, ok ? 0 : 1);
    else F.trace(x, y, z, bx, by, bz, w, c[0], c[1], c[2], speed, seg, wait, pix);
    if (!ok && !fly && this.dirtTok >= 1) {
      this.dirtTok--;
      if (this.wet(bx, bz)) F.splash(bx, bz, size * 0.7);
      else F.dirt(bx, bz, size * R(0.75, 1.3), 2, wait + D / speed);
    }
    if (ok) {
      const h = o.hx || (o.hx = [0, 0, 0, 0, 0]);
      h[0] = bx;
      h[1] = by;
      h[2] = bz;
      h[3] = ux;
      h[4] = uz;
    }
    return ok;
  }
  /**
   * Conduite de la rafale : nouvelle cible, ou reprise du tir, la gerbe tombe court puis remonte vers elle ; d'une cible à la suivante
   * elle balaie le sol de l'une à l'autre. o.wt : 1 quand la gerbe est sur la cible.
   */
  walk(o, t, e, dt) {
    const p = this.spot(e),
      cold = o.gap > 0.7;
    if (o.ie !== e || cold) {
      const D = Math.hypot(p.x - t.x, p.z - t.z) || 1;
      if (cold || !o.ie) {
        // début de rafale : aux deux tiers de la distance
        o.ix = t.x + ((p.x - t.x) / D) * Math.max(0.7, D * 0.52);
        o.iz = t.z + ((p.z - t.z) / D) * Math.max(0.7, D * 0.52);
      }
      o.ie = e;
      o.wt = Math.hypot(p.x - o.ix, p.z - o.iz) < 0.3 ? 1 : 0;
    }
    if (o.wt >= 1) {
      o.ix = p.x;
      o.iz = p.z;
      return;
    }
    const dx = p.x - o.ix,
      dz = p.z - o.iz,
      d = Math.hypot(dx, dz) || 1,
      v = 7.5 * dt;
    if (d < v + 0.16) o.wt = 1;
    else {
      o.ix += (dx / d) * v;
      o.iz += (dz / d) * v;
    }
  }
  /** effet au but selon la cible : étincelles et ricochets sur le métal, rien sur l'infanterie (sang : units.hurt) */
  strike(o, e, heavy, rico, c) {
    if (e.E.soldier) return;
    const F = this.fx,
      [x, y, z, ux, uz] = o.hx;
    if (F.hit(x, y, z, heavy || e.E.cls === 'heavy' || e.E.boss, ux, 0, uz)) {
      if (Math.random() < rico * (e.E.cls === 'heavy' || e.E.boss ? 2.2 : 1) && !e.E.fly) {
        F.ricochet(x, y, z, ux, uz, c);
        if (Math.random() < 0.3) this.audio && this.audio.play('ricochet', x, z, 0.25);
      }
      if (Math.random() < 0.25) this.audio && this.audio.play('impact_metal', x, z, 0.2);
    }
  }
  bullet(o, t, ev, x, y, z, dx, dy, dz, audio) {
    const F = this.fx,
      e = ev.e,
      b = t.branch,
      type = t.type,
      n = o.n,
      yaw = o.yaw,
      el = o.el;
    if (type === 'sniper') return this.sniper(o, t, ev, x, y, z, dx, dy, dz, audio);
    this.walk(o, t, e, Math.min(0.2, o.gap));
    // quand les pièces sont nombreuses, chaque lueur s'efface un peu pour laisser voir l'ennemi
    const q = clamp(1.25 / Math.sqrt(Math.max(1, this.rapid / 2.2)), 0.5, 1);
    if (type === 'minigun' || type === 'gatling') {
      const gat = type === 'gatling',
        big = gat && b === 'B',
        inc = !gat && b === 'B',
        c = big ? [8, 3, 0.8] : gat ? [7.5, 3.1, 0.9] : inc ? [7.5, 2, 0.5] : [7, 3.7, 1.2];
      this.kick(o, 1, n);
      // flamme presque continue, forme et longueur changeantes
      if (this.t - (o.mf?.[n % 2] ?? -1) > 0.026 || o.A.muz.length < 2) {
        (o.mf = o.mf || [])[n % 2] = this.t;
        if (inc || !gat || Math.random() < 0.7)
          F.muzzle(x, y, z, (big ? 0.3 : gat ? 0.23 : 0.18) * R(0.75, 1.2) * (0.6 + 0.4 * q), yaw, inc ? [4.4, 1.7, 0.45] : HOT, {
            kind: 'mg',
            el,
            a: q * R(0.75, 1.1),
            life: 0.042
          });
      }
      const N = big ? 1 : t.s.rate > 40 ? 2 : gat ? 2 : 3,
        dt = 1 / 30;
      for (let i = 0; i < N; i++)
        if (
          this.round(
            o,
            e,
            x,
            y,
            z,
            gat ? 0.04 : 0.06,
            e.E.soldier ? 0.4 : gat ? 0.6 : 0.5,
            c,
            big ? 0.03 : gat ? 0.019 : 0.0125,
            big ? 1.9 : gat ? 1.5 : 1.2,
            (big ? 1.9 : gat ? 1.5 : 1.15) * (0.75 + 0.25 * q),
            gat ? 32 : 28,
            i ? R(0, dt) : 0,
            gat ? 0.24 : 0.17
          )
        ) {
          this.strike(o, e, gat, 0.16, c);
          if (big) {
            const h = o.hx;
            F.muz.add({
              x: h[0],
              y: h[1],
              z: h[2],
              s0: 0.42,
              s1: 0.3,
              life: 0.07,
              f0: 12 + ((Math.random() * 4) | 0),
              rot: R(0, 6),
              r: 4,
              g: 2.6,
              b: 1.3,
              fout: 0.7
            });
            if (Math.random() < 0.5) F.puff(h[0], h[1], h[2], 0.35, 0.2, 0.45, 0.7, 0.4);
          } else if (inc && Math.random() < 0.35) F.flame(o.hx[0], o.hx[1], o.hx[2], 0.16, 0, 0.5, 0, 0.35);
        } else if (gat && e.E.fly && Math.random() < 0.12) {
          // autodestruction des obus de 20 mm
          const D = Math.hypot(e.x - x, e.z - z) || 1,
            g = 1 + R(0.5, 1.6) / D,
            p = this.spot(e);
          F.glow.add({
            wait: 0.12,
            x: x + (p.x - x) * g + R(-0.3, 0.3),
            y: y + (p.y - y) * g + R(-0.2, 0.3),
            z: z + (p.z - z) * g + R(-0.3, 0.3),
            s0: 0.16,
            s1: 0.05,
            life: 0.08,
            r: 5,
            g: 3,
            b: 1.4
          });
        }
      // pluie de douilles
      o.cs += (gat ? 0.42 : 0.4) * q * F.k * Math.min(1, 30 / t.s.rate);
      if (o.cs >= 1) {
        o.cs--;
        this.shellOut(o, gat ? 'case_20' : 'case_762', 0.3, -0.1, 0.2, n);
      }
      // gaz qui s'accumulent autour de la bouche
      if (Math.random() < 0.13 * q * F.dens())
        F.jet(1, x, y, z, dx, dy + 0.1, dz, 0.25, 0.8, 1.8, 0.05, gat ? 0.34 : 0.26, 0.7, [0.6, 0.58, 0.55], 0.26, 2.5);
      // le souffle couche l'herbe et lève la poussière devant la pièce
      if (this.t - (o.wa ?? -1) > (gat ? 0.1 : 0.12)) {
        o.wa = this.t;
        this.wash(o, x, y, z, dx, dz, (gat ? 0.85 : 0.7) * q, Math.random() < F.dens() ? 2 : 0);
      }
      if (Math.random() < 0.12) this.jolt(t.x, t.z, gat ? 0.028 : 0.018, dx, dz);
      return;
    }
    // ------------------------------------------- 12,7 mm
    const ap = b === 'B',
      quadr = b === 'A',
      c = ap ? [7, 5, 2.4] : [7.4, 3.3, 0.9];
    this.kick(o, ap ? 1.7 : quadr ? 0.6 : 1, n);
    F.muzzle(x, y, z, (ap ? 0.28 : quadr ? 0.17 : 0.19) * R(0.8, 1.2), yaw, HOT, { kind: 'mg', el, a: 0.75 + 0.3 * q, life: 0.05 });
    const hit = this.round(
      o,
      e,
      x,
      y,
      z,
      0.045,
      e.E.soldier ? 0.55 : 0.72,
      c,
      ap ? 0.026 : 0.02,
      ap ? 2.2 : 1.45,
      ap ? 2 : 1.6,
      ap ? 48 : 34,
      0,
      0.24
    );
    if (hit) {
      this.strike(o, e, true, ap ? 0.02 : 0.13, c);
      if (ap && !e.E.soldier) {
        const h = o.hx;
        F.sparks(3, h[0], h[1], h[2], h[3], 0.25, h[4], 0.4, 2, 5, 0.3, 0.012, [8, 4.6, 1.6], 8, 0.04); // ressort de l'autre côté
      }
    }
    if (n % (quadr ? 3 : 1) === 0) this.shellOut(o, 'case_50', 0.24, 0.02, 0.25, n);
    if (Math.random() < 0.18) F.jet(1, x, y, z, dx, dy + 0.1, dz, 0.2, 0.8, 1.7, 0.05, 0.28, 0.8, [0.62, 0.6, 0.57], 0.3, 2.5);
    if (this.t - (o.wa ?? -1) > 0.13) {
      o.wa = this.t;
      this.wash(o, x, y, z, dx, dz, (ap ? 1 : 0.65) * q, Math.random() < F.dens() * 0.8 ? 2 : 0);
    }
    if (Math.random() < 0.25) this.jolt(t.x, t.z, 0.02, dx, dz);
    audio && (!quadr || n % 2 === 0) && audio.play('mg', t.x, t.z, quadr ? 0.5 : 0.45, ap ? 0.86 : R(0.97, 1.04));
  }
  sniper(o, t, ev, x, y, z, dx, dy, dz, audio) {
    const F = this.fx,
      e = ev.e,
      A = t.branch === 'A',
      k = A ? 1.35 : t.branch === 'B' ? 0.9 : 1,
      p = this.spot(e).clone();
    this.kick(o, k, o.n);
    F.muzzle(x, y, z, 0.16 * k, o.yaw, [4, 2.7, 1.3], { kind: 'gun', el: o.el, life: 0.06 });
    // onde de choc visible : deux anneaux dans l'axe, et la poussière chassée du parapet
    F.hoop(x + dx * 0.12, y + dy * 0.12, z + dz * 0.12, dx, dy, dz, 0.4 * k, 0.17, 0.7);
    F.hoop(x + dx * 0.5, y + dy * 0.5, z + dz * 0.5, dx, dy, dz, 0.24 * k, 0.15, 0.6, undefined, 0.025);
    F.shock(t.x, o.gy + 0.09, t.z, 1.5 * k, 0.3, 0.45);
    F.jet(6, x, y - 0.05, z, dx, 0, dz, 0.5, 1.2, 3.2, 0.06, 0.34 * k, 0.9, [0.66, 0.64, 0.6], 0.42);
    F.jet(5, x - dx * 0.2, this.h(x, z) + 0.07, z - dz * 0.2, dx * 0.5, 0.08, dz * 0.5, 0.9, 0.9, 2.2, 0.08, 0.42, 1, F.soil, 0.4);
    this.wash(o, x, y, z, dx, dz, k, 2);
    // traînée de vapeur le long de la trajectoire
    const m = e.E.fly ? null : F.crest(x, y, z, p.x, p.y, p.z);
    if (m) F.vapor(x, y, z, m[0], m[1], m[2], 0.013 * k, 0.7, 0.5, 2.4, 0.9);
    F.vapor(m ? m[0] : x, m ? m[1] : y, m ? m[2] : z, p.x, p.y, p.z, 0.013 * k, 0.7, 0.5, 2.4, 0.9);
    F.trace(x, y, z, p.x, p.y, p.z, 0.012 * k, 4, 3.2, 1.8, 75, 2.2, 0, 1.2);
    const D = Math.hypot(p.x - x, p.z - z) || 1,
      ux = (p.x - x) / D,
      uz = (p.z - z) / D;
    if (!e.E.soldier) {
      F.tok++;
      F.hit(p.x, p.y, p.z, true, ux, 0, uz);
      F.sparks(9 * k, p.x, p.y, p.z, -ux * 0.6, 0.55, -uz * 0.6, 0.8, 1.5, 5, 0.42, 0.014, [8, 5, 2], 8, 0.04);
      F.sparks(7 * k, p.x, p.y, p.z, ux, 0.2, uz, 0.35, 3, 7, 0.34, 0.012, [8, 3.8, 1], 8, 0.045);
      F.glow.add({ x: p.x, y: p.y, z: p.z, s0: ev.crit ? 0.7 : 0.42, s1: 0.1, life: 0.12, r: 5, g: 3, b: 1.4 });
      if (ev.crit)
        F.muz.add({ x: p.x, y: p.y, z: p.z, s0: 0.62, s1: 0.4, life: 0.09, f0: 12 + ((Math.random() * 4) | 0), r: 5, g: 2.6, b: 1, fout: 0.7 });
      F.puff(p.x, p.y, p.z, 0.4, 0.35, 0.4, 0.8, 0.3);
      audio && audio.play('impact_metal', p.x, p.z, 0.45);
    } else if (!e.E.fly) F.dirt(p.x + ux * 0.35, p.z + uz * 0.35, 0.3, 4, 0.05);
    this.later(0.24, () => this.shellOut(o, 'case_50', 0.2, 0.05, 0));
    this.jolt(t.x, t.z, 0.055 * k, dx, dz);
    audio && audio.play('sniper', t.x, t.z, A ? 0.95 : 0.8, A ? 0.86 : 1);
  }
  shell(o, t, ev, x, y, z, dx, dy, dz, audio) {
    const F = this.fx,
      A = t.branch === 'A',
      B = t.branch === 'B',
      n = o.n,
      k = A ? 1.35 : B ? 0.62 : 1,
      gy = this.h(x, z);
    this.kick(o, A ? 1.3 : B ? 0.62 : 1, n);
    F.muzzle(x, y, z, 0.56 * k, o.yaw, [2.2, 1.08, 0.4], { kind: 'gun', el: o.el, life: B ? 0.09 : 0.13 });
    F.gglow.add({ x: x + dx * 0.5, y: gy + 0.05, z: z + dz * 0.5, k: 1, s0: 2 * k, life: 0.12, r: 0.8, g: 0.42, b: 0.17, fout: 0.95 });
    F.light && !B && F.light(x + dx * 0.4, y + 0.35, z + dz * 0.4, 13 * k, [1, 0.66, 0.36], 4.6 * k, 0.12);
    // onde de choc : au bout du tube et au sol
    F.hoop(x + dx * 0.15, y, z + dz * 0.15, dx, dy, dz, 0.95 * k, 0.17, 0.55);
    F.shock(x + dx * 0.2, gy + 0.08, z + dz * 0.2, 2.7 * k, 0.34, 0.62);
    // frein de bouche : deux jets latéraux, un nuage devant
    const lx = dz,
      lz = -dx;
    F.jet(7 * k, x, y, z, dx, 0.06, dz, 0.28, 1.4, 5.2, 0.1 * k, 0.6 * k, 1.5, [0.68, 0.65, 0.6], 0.5);
    for (const q of [-1, 1])
      F.jet(4 * k, x, y, z, lx * q + dx * 0.15, 0.08, lz * q + dz * 0.15, 0.3, 1.5, 4, 0.08 * k, 0.45 * k, 1.1, [0.7, 0.67, 0.62], 0.48);
    // la poussière du sol s'arrache sous le souffle
    F.jet(9 * k, x - dx * 0.1, gy + 0.08, z - dz * 0.1, dx * 0.9, 0.12, dz * 0.9, 0.85, 1.2, 4.2, 0.12 * k, 0.62 * k, 1.5, F.soil, 0.52, 2.8);
    F.ring(t.x, t.z, 0.85 * k, B ? 6 : 12);
    this.wash(o, x, y, z, dx, dz, k, B ? 1 : 3);
    if (!B) this.later(0.08, () => F.ring(x, z, 1.5 * k, 14, undefined, 0.26)); // l'onde continue de lécher le sol
    F.sparks(Math.round(10 * k * F.k), x, y, z, dx, 0.05, dz, 0.28, 3, 9, 0.35, 0.012, [7, 3.6, 1.2], 5, 0.035);
    if (A) this.sabot(x, y, z, dx, dy, dz);
    // culasse : bouffée, puis étui éjecté vers l'arrière
    this.later(B ? 0.1 : 0.3, () => {
      const T = (B ? o.pitch : o.turret) || o.g;
      T.updateWorldMatrix(true, false);
      // bitube : derrière la culasse du tube qui vient de tirer ; sinon, au dos de la tourelle
      if (B) w3.set(o.A.muz[n % o.A.muz.length].pos.x, 0.05, -1.05);
      else w3.set(0.25, 0.75, -1.5);
      w3.applyMatrix4(T.matrixWorld);
      const s = Math.sin(o.yaw),
        c = Math.cos(o.yaw);
      F.jet(3, w3.x, w3.y, w3.z, -s, 0.5, -c, 0.4, 0.3, 0.9, 0.06, 0.32, 1.3, [0.7, 0.69, 0.66], 0.4, 2);
      if (this.mun && (!B || n % 4 < 2)) {
        const vx = -s * R(0.7, 1.1) + c * R(-0.4, 0.4),
          vz = -c * R(0.7, 1.1) - s * R(-0.4, 0.4);
        this.mun.eject('case_105', w3.x, w3.y, w3.z, vx, R(0.9, 1.4), vz);
        this.litter(o, 'case_105', w3.x + vx * 0.6, w3.z + vz * 0.6);
      }
      if (!B) F.puff(x, y, z, 0.35, 0.6, 0.4, 1.4, 0.4);
    });
    this.jolt(t.x, t.z, A ? 0.2 : B ? 0.07 : 0.12, dx, dz);
    audio && audio.play(A ? 'cannon_big' : 'cannon', t.x, t.z, B ? 0.55 : 0.9, B ? 1.12 : 1);
  }
  /** pétales du sabot qui s'écartent derrière la flèche */
  sabot(x, y, z, dx, dy, dz) {
    const F = this.fx,
      lx = dz,
      lz = -dx;
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * 6.283 + R(-0.3, 0.3),
        q = R(1.3, 2.1),
        f = R(6.5, 9);
      F.clods.put(
        x + dx * 0.35,
        y,
        z + dz * 0.35,
        dx * f + lx * Math.cos(a) * q,
        Math.sin(a) * q + 0.6,
        dz * f + lz * Math.cos(a) * q,
        1.3,
        0.036,
        0.75,
        0.74,
        0.7,
        5,
        1.6,
        0,
        this.h(x, z),
        0.02
      );
      F.motes.put(
        x + dx * 0.35,
        y,
        z + dz * 0.35,
        dx * f + lx * Math.cos(a) * q,
        Math.sin(a) * q + 0.6,
        dz * f + lz * Math.cos(a) * q,
        0.35,
        0.016,
        5,
        3.4,
        1.8,
        5,
        1.6,
        0.03,
        this.h(x, z),
        0.02
      );
    }
  }
  howitzer(o, t, ev, x, y, z, dx, dy, dz, audio) {
    const F = this.fx,
      A = t.branch === 'A',
      B = t.branch === 'B',
      k = A ? 1.4 : B ? 0.62 : 1.12,
      gy = this.h(t.x, t.z),
      h = Math.hypot(dx, dz) || 1,
      hx = dx / h,
      hz = dz / h;
    this.kick(o, A ? 1.2 : B ? 0.5 : 1, o.n);
    F.muzzle(x, y, z, 0.62 * k, o.yaw, [2.3, 1.14, 0.42], { kind: 'gun', el: o.el, life: B ? 0.1 : 0.16 });
    F.glow.add({ x, y, z, s0: 1.3 * k, s1: 0.7 * k, life: 0.13, r: 0.7, g: 0.4, b: 0.17, fout: 0.95 });
    F.gglow.add({ x: t.x + hx * 0.4, y: gy + 0.05, z: t.z + hz * 0.4, k: 1, s0: 2.4 * k, life: 0.14, r: 0.8, g: 0.42, b: 0.16, fout: 0.95 });
    F.light && !B && F.light(x, y + 0.3, z, 14 * k, [1, 0.66, 0.36], 5.6 * k, 0.14);
    F.hoop(x + dx * 0.2, y + dy * 0.2, z + dz * 0.2, dx, dy, dz, 1.3 * k, 0.2, 0.55);
    F.shock(t.x, gy + 0.08, t.z, 3.6 * k, 0.42, 0.72);
    F.ring(t.x, t.z, 1.35 * k, B ? 9 : 20, undefined, 0.52);
    this.wash(o, x, y, z, hx, hz, k, B ? 1 : 3);
    if (!B) this.later(0.1, () => F.ring(t.x + hx * 0.4, t.z + hz * 0.4, 2.3 * k, 18, undefined, 0.28));
    F.jet(10 * k, x, y, z, dx, dy, dz, 0.3, 1.5, 5, 0.12 * k, 0.8 * k, 2.1, [0.66, 0.63, 0.58], 0.54);
    F.jet(7 * k, x, gy + 0.12, z, hx, 0.2, hz, 0.8, 1, 3.4, 0.14 * k, 0.75 * k, 1.8, F.soil, 0.5, 2.4);
    F.clod(Math.round(8 * k * F.k), t.x + hx * 0.4, t.z + hz * 0.4, 0.016, 1.7);
    F.sparks(Math.round(14 * k * F.k), x, y, z, dx, dy, dz, 0.3, 3, 9, 0.45, 0.013, [7, 3.6, 1.2], 5, 0.035);
    if (!B)
      this.later(0.42, () => {
        const T = o.pitch || o.g;
        T.updateWorldMatrix(true, false);
        w3.set(0, 0.1, -0.9).applyMatrix4(T.matrixWorld);
        F.jet(4, w3.x, w3.y, w3.z, -hx, 0.4, -hz, 0.4, 0.3, 0.9, 0.08, 0.42, 1.6, [0.72, 0.7, 0.67], 0.42, 2);
      });
    this.jolt(t.x, t.z, A ? 0.3 : B ? 0.09 : 0.22, dx, dz);
    audio && audio.play(B ? 'mortar_out' : 'howitzer', t.x, t.z, B ? 0.7 : 1, A ? 0.88 : 1);
  }
  /** départ d'engin : flamme, souffle arrière, nuage au sol */
  launch(o, t, k, x, y, z, dx, dy, dz, back, c = [0.8, 0.79, 0.77]) {
    const F = this.fx,
      gy = this.h(t.x, t.z),
      q = o.back || back,
      bx = x - dx * q,
      by = y - dy * q,
      bz = z - dz * q,
      h = Math.hypot(dx, dz) || 1;
    F.muzzle(x, y, z, 0.28 * k, o.yaw, [5, 3.2, 1.5], { kind: 'mg', el: Math.asin(clamp(dy, -1, 1)), life: 0.09 });
    // souffle arrière : flamme puis fumée qui frappe le sol et s'étale
    F.muzzle(bx, by, bz, 0.42 * k, o.yaw + Math.PI, [4.6, 2.7, 1.1], { kind: 'mg', el: -Math.asin(clamp(dy, -1, 1)), life: 0.08 });
    F.jet(7 * k, bx, by, bz, -dx, -dy, -dz, 0.4, 1.4, 4.4, 0.1 * k, 0.55 * k, 1.8, c, 0.55, 2.6);
    F.jet(
      6 * k,
      bx - (dx / h) * 0.2,
      gy + 0.1,
      bz - (dz / h) * 0.2,
      (-dx / h) * 0.8,
      0.1,
      (-dz / h) * 0.8,
      0.8,
      0.8,
      2.8,
      0.12 * k,
      0.6 * k,
      2,
      c,
      0.5,
      2.2
    );
    F.jet(3 * k, x, y, z, dx, dy, dz, 0.4, 0.6, 1.8, 0.08 * k, 0.4 * k, 1.4, c, 0.48);
    F.gglow.add({ x: t.x, y: gy + 0.05, z: t.z, k: 1, s0: Math.min(2.6, 2.1 * k), life: 0.18, r: 0.95, g: 0.52, b: 0.22, fout: 0.95 });
    this.wash(o, bx, by, bz, -dx, -dz, Math.min(1.6, k), k > 0.7 ? 2 : 1);
    this.empty(o);
  }
  /** le tube tiré reste vide jusqu'au rechargement (nœuds « missileN » du modèle) */
  empty(o) {
    const n = o.tubes.length,
      t = o.t;
    if (!n) return;
    const i = o.n % Math.max(1, o.A.muz.length),
      q = o.tubes[i % n];
    q.visible = false;
    q.userData.back = (0.82 / (t.s.rate || 1)) * (t.s.salvo > 1 || n === 1 ? 1 : Math.min(n - 1, 3));
  }
  missile(o, t, ev, x, y, z, dx, dy, dz, audio) {
    const F = this.fx,
      b = t.branch,
      jav = t.type === 'javelin';
    this.kick(o, jav ? 1 : b === 'A' ? 1.8 : b === 'B' ? 0.5 : 1, o.n);
    if (jav && b !== 'B') {
      // éjection à froid : bouffée grise, le moteur s'allume une fois l'engin sorti (voir Flights)
      const k = b === 'A' ? 1.5 : 1;
      F.muzzle(x, y, z, 0.26 * k, o.yaw, [3.6, 2.4, 1.2], { kind: 'mg', el: Math.asin(clamp(dy, -1, 1)), life: 0.06 });
      F.jet(6 * k, x, y, z, dx, dy, dz, 0.45, 0.8, 2.4, 0.08, 0.4 * k, 1.2, [0.7, 0.69, 0.67], 0.5);
      F.jet(8 * k, x - dx * 0.55, y - dy * 0.55, z - dz * 0.55, -dx, -dy * 0.5, -dz, 0.5, 1.4, 4, 0.09, 0.55 * k, 1.6, [0.74, 0.73, 0.71], 0.52, 2.6);
      F.ring(t.x, t.z, 0.65 * k, 8);
      this.wash(o, x - dx * 0.55, y, z - dz * 0.55, -dx, -dz, k, 2);
      this.empty(o);
      this.jolt(t.x, t.z, 0.04 * k, dx, dz);
      audio && audio.play('javelin', t.x, t.z, 0.8, b === 'A' ? 0.85 : 1);
      return;
    }
    const k = jav ? 0.75 : b === 'A' ? 1.75 : b === 'B' ? 0.55 : 1;
    this.launch(o, t, k, x, y, z, dx, dy, dz, b === 'A' ? 0.95 : 0.5);
    if (b === 'A' && !jav) {
      F.ring(t.x, t.z, 1.3, 16, [0.72, 0.71, 0.69], 0.5);
      F.shock(t.x, o.gy + 0.09, t.z, 3, 0.36, 0.55);
      F.light && F.light(x, y + 0.2, z, 14, [1, 0.72, 0.44], 5.4, 0.22);
      this.jolt(t.x, t.z, 0.13, dx, dz);
    } else this.jolt(t.x, t.z, 0.035, dx, dz);
    audio && audio.play('missile', t.x, t.z, b === 'A' ? 0.95 : b === 'B' ? 0.45 : 0.65, b === 'A' ? 0.82 : 1);
  }
  drone(o, t, ev, x, y, z, dx, dy, dz, audio) {
    // catapulte pneumatique : un souffle blanc, sans flamme
    const F = this.fx,
      k = t.branch === 'A' ? 1.35 : t.branch === 'B' ? 0.8 : 1;
    this.kick(o, 1, o.n);
    F.jet(8 * k, x, y, z, dx, dy, dz, 0.35, 0.8, 2.8, 0.07, 0.42 * k, 1, [0.82, 0.83, 0.84], 0.5);
    F.ring(t.x, t.z, 0.55 * k, 6);
    this.wash(o, x, y, z, dx, dz, k, 0);
    this.empty(o);
    F.hoop(x, y, z, dx, dy, dz, 0.42 * k, 0.16, 0.4);
    audio && audio.play('rocket', t.x, t.z, 0.28, 1.6);
  }
  rocket(o, t, ev, x, y, z, dx, dy, dz, audio) {
    const F = this.fx;
    this.kick(o, ev.big ? 2.4 : 1, o.n);
    if (ev.big) {
      this.launch(o, t, 2.3, x, y, z, dx, dy, dz, 1.05);
      F.ring(t.x, t.z, 2, 24, [0.74, 0.72, 0.69], 0.55);
      F.shock(t.x, o.gy + 0.09, t.z, 4.2, 0.45, 0.8);
      F.light && F.light(x, y + 0.3, z, 16, [1, 0.72, 0.42], 7, 0.35);
      F.column(t.x, o.gy, t.z, 0.7, 1.6, 0.62);
      this.jolt(t.x, t.z, 0.34, dx, dz);
      audio && audio.play('rocket', t.x, t.z, 1, 0.72);
      return;
    }
    this.launch(o, t, 1.05, x, y, z, dx, dy, dz, 0.75, [0.72, 0.7, 0.66]);
    // le nuage de la salve grossit autour du camion
    if (o.n % 2) F.ring(t.x, t.z, 1, 8, [0.68, 0.65, 0.6], 0.48);
    if (o.n % 3 === 0) F.light && F.light(x, y + 0.2, z, 16, [1, 0.66, 0.34], 5.5, 0.22);
    this.jolt(t.x, t.z, 0.075, dx, dz);
    audio && audio.play('rocket', t.x, t.z, 0.6, R(0.94, 1.06));
  }
  rail(o, t, ev, x, y, z, dx, dy, dz, audio) {
    const F = this.fx,
      A = t.branch === 'A',
      B = t.branch === 'B',
      k = A ? 1.4 : B ? 0.78 : 1,
      e = t.target,
      D = Math.hypot(ev.x - t.x, ev.z - t.z) || 1,
      sx = (ev.x - t.x) / D,
      sz = (ev.z - t.z) / D,
      de = e ? Math.hypot((e.rx ?? e.x) - x, (e.rz ?? e.z) - z) : D,
      ty = e ? this.spot(e).y : this.h(ev.x, ev.z) + 0.25,
      slope = clamp((ty - y) / Math.max(0.8, de), -0.7, 0.9),
      L = Math.hypot(ev.x - x, ev.z - z);
    // le projectile file jusqu'au sol, ou se perd dans le ciel
    let ex = ev.x,
      ez = ev.z,
      ey = y + slope * L,
      ground = false;
    for (let q = Math.max(0.6, de * 0.8); q < L; q += 0.25) {
      const px = x + sx * q,
        pz = z + sz * q,
        py = y + slope * q;
      if (py < this.h(px, pz) + 0.02) {
        ex = px;
        ez = pz;
        ey = this.h(px, pz) + 0.03;
        ground = true;
        break;
      }
    }
    const at = q => [x + (ex - x) * q, y + (ey - y) * q, z + (ez - z) * q],
      len = Math.hypot(ex - x, ez - z);
    this.kick(o, k, o.n);
    // éclair de bouche : plasma blanc-bleu, puis flamme orangée du métal vaporisé
    F.muzzle(x, y, z, 0.62 * k, o.yaw, [0.42, 0.6, 1.3], { kind: 'gun', el: o.el, life: 0.12 });
    F.muzzle(x, y, z, 0.62 * k, o.yaw, [2.6, 1.2, 0.4], { kind: 'mg', el: o.el, life: 0.2 });
    F.hoop(x + sx * 0.15, y, z + sz * 0.15, sx, slope, sz, 1.15 * k, 0.2, 0.6, [0.7, 0.9, 1.3]);
    F.shock(t.x, o.gy + 0.09, t.z, 3.2 * k, 0.38, 0.7, [0.5, 0.62, 0.8]);
    F.light && F.light(x + sx * 0.5, y + 0.4, z + sz * 0.5, 20 * k, [0.6, 0.8, 1], 7, 0.2);
    F.ring(t.x, t.z, 1.05 * k, 12);
    this.wash(o, x, y, z, sx, sz, k, 3);
    F.jet(7 * k, x, y, z, sx, 0.05, sz, 0.35, 1.2, 4, 0.1, 0.6 * k, 1.6, [0.66, 0.67, 0.7], 0.46);
    for (let i = 0; i < 7; i++) this.zap(x - sx * R(0, 0.8), y, z - sz * R(0, 0.8), 0.3, R(0.08, 0.26), 0.011);
    // tunnel de plasma : trait blanc, gaine, puis vapeur qui reste
    const [ax, ay, az] = [x, y, z];
    F.lines.add({ ax, ay, az, bx: ex, by: ey, bz: ez, w: 0.13 * k, r: 0.55, g: 1.2, b: 2.6, life: 0.34, grow: 1.4 });
    F.lines.add({ ax, ay, az, bx: ex, by: ey, bz: ez, w: 0.034 * k, r: 8, g: 8.5, b: 9.5, life: 0.26 });
    F.vapor(ax, ay, az, ex, ey, ez, 0.045 * k, 1.7, 0.6, 2.6, 0.86);
    // anneaux d'air comprimé semés sur la trajectoire
    const n = Math.min(9, Math.round(len * 1.25));
    for (let i = 1; i <= n; i++) {
      const [px, py, pz] = at((i - 0.3) / n);
      F.hoop(px, py, pz, sx, slope, sz, 0.3 * k * R(0.8, 1.25), 0.2, 0.7, [1, 1.05, 1.15], i * 0.007);
      if (py - this.h(px, pz) < 1.2)
        F.jet(1.5, px, this.h(px, pz) + 0.06, pz, sz * (i % 2 ? 1 : -1), 0.25, sx * (i % 2 ? -1 : 1), 0.5, 0.6, 1.8, 0.07, 0.42, 1.1, F.soil, 0.4);
    }
    // arcs qui s'enroulent autour du faisceau
    let p = at(0);
    const N = Math.round(len * 3.2);
    for (let i = 1; i <= N; i++) {
      const [qx, qy, qz] = at(i / N),
        a = i * 1.9,
        r = 0.085 * k * R(0.5, 1.5),
        q = [qx + sz * Math.cos(a) * r, qy + Math.sin(a) * r, qz - sx * Math.cos(a) * r];
      F.lines.add({ ax: p[0], ay: p[1], az: p[2], bx: q[0], by: q[1], bz: q[2], w: 0.008, r: 1.6, g: 3.6, b: 7, life: R(0.16, 0.42) });
      p = q;
    }
    // tout ce qui est sur la ligne est traversé de part en part
    for (const f of (this.world && this.world.enemies) || []) {
      if (f.dead || f.hid) continue;
      const px = f.x - t.x,
        pz = f.z - t.z,
        al = px * sx + pz * sz,
        pe = Math.abs(px * sz - pz * sx);
      if (al <= 0 || al > D || pe > f.E.r + 0.16) continue;
      const q = this.spot(f);
      F.glow.add({ x: q.x, y: q.y, z: q.z, s0: 0.9 * k, s1: 0.2, life: 0.16, r: 4, g: 3.6, b: 3.4 });
      if (!f.E.soldier) {
        F.sparks(Math.round(14 * F.k), q.x, q.y, q.z, sx, 0.22, sz, 0.32, 4, 10, 0.4, 0.015, [8, 4.4, 1.4], 7, 0.045);
        F.sparks(Math.round(7 * F.k), q.x, q.y, q.z, -sx * 0.6, 0.6, -sz * 0.6, 0.7, 1.5, 5, 0.4, 0.013, [7, 6, 5], 8, 0.035);
        F.jet(3, q.x, q.y, q.z, sx, 0.3, sz, 0.3, 1, 3, 0.06, 0.35, 1, [0.3, 0.3, 0.3], 0.5);
      }
    }
    if (ground) {
      F.impact(ex, ez, 0.75 * k, undefined, false);
      F.clod(8, ex, ez, 0.02, 3);
      F.sparks(10, ex, ey, ez, sx * 0.4, 0.7, sz * 0.4, 0.8, 1.5, 5, 0.5, 0.013, [7, 4, 1.6], 8, 0.035);
      F.dec && F.dec.add(ex, ez, 0.6, 0.8);
    }
    this.jolt(t.x, t.z, A ? 0.32 : B ? 0.14 : 0.24, dx, dz);
    audio && audio.play('railgun', t.x, t.z, B ? 0.75 : 1, A ? 0.88 : 1);
  }

  // ---------------------------------------------------- aperçu, portée, grille
  // Même langage que le trajet et les repères (reperes.js) : aplats à peine teintés, traits fins comptés en points d'écran, liseré sombre ;
  // vert = possible, rouge = refusé, blanc = choisi. Tout se dessine après les fumées.
  makeOverlay() {
    const mat = (vertexShader, fragmentShader, uniforms, o = {}) =>
        new THREE.ShaderMaterial({
          uniforms: { ...mire, ...uniforms },
          transparent: true,
          depthWrite: false,
          side: THREE.DoubleSide,
          vertexShader: POINT + vertexShader,
          fragmentShader: `uniform float uEx, uD; ${NET} ${fragmentShader}`,
          ...o
        }),
      put = (geo, m, order) => {
        const q = new THREE.Mesh(geo, m);
        q.frustumCulled = false;
        q.renderOrder = order;
        q.visible = false;
        this.group.add(q);
        return q;
      },
      /** trait franc là où le sol se voit, léger rappel à travers ce qui le cache (tours, arbres, relief) */
      two = (geo, vert, frag, uni, n) => {
        this[n + '2'] = put(geo, mat(vert, 'uniform float k; ' + frag, { ...uni, k: { value: 0.3 } }, { depthTest: false }), ORDRE.trait);
        this[n] = put(geo, mat(vert, 'uniform float k; ' + frag, { ...uni, k: { value: 1 } }), ORDRE.trait);
      },
      tint = (this.rU = { c: { value: new THREE.Vector3() } });

    // portée : aplat léger, un peu plus soutenu vers le bord, moulé sur le relief (NA secteurs, NR couronnes, dont une au bord de la zone aveugle)
    const NA = 72,
      NR = 7,
      g = new THREE.BufferGeometry(),
      ix = [],
      d = new Float32Array(NA * NR);
    for (let r = 0; r < NR; r++)
      for (let a = 0; a < NA; a++) {
        d[r * NA + a] = r / (NR - 1);
        if (r) {
          const b = (a + 1) % NA,
            p = (r - 1) * NA,
            q = r * NA;
          ix.push(p + a, q + a, q + b, p + a, q + b, p + b);
        }
      }
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(NA * NR * 3), 3));
    g.setAttribute('d', new THREE.BufferAttribute(d, 1));
    g.setIndex(ix);
    this.range = put(
      g,
      mat(
        'attribute float d; varying float p; void main() { p = d; gl_Position = devant( viewMatrix * vec4( position, 1. ), .2 ); }',
        'varying float p; uniform vec3 c; void main() { gl_FragColor = vec4( c * uEx * .75, .025 + .085 * p * p * p ); }',
        tint
      ),
      ORDRE.sol
    );
    // cercle de portée (NC segments), puis cercle en tirets de la zone aveugle (NC / 2 segments)
    const NC = 144,
      N = NC * 1.5,
      h = new THREE.BufferGeometry(),
      jx = [];
    for (let i = 0; i < N; i++) {
      const b = i < NC ? (i + 1) % NC : NC + ((i - NC + 1) % (NC / 2));
      jx.push(i * 2, i * 2 + 1, b * 2 + 1, i * 2, b * 2 + 1, b * 2);
    }
    h.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 6), 3));
    h.setAttribute('n', new THREE.BufferAttribute(new Float32Array(N * 8), 4)); // direction du rayon, côté, repère du tiret
    h.setIndex(jx);
    this.rN = [NA, NR, NC];
    two(
      h,
      `attribute vec4 n; varying vec2 v; void main() { vec4 m = viewMatrix * vec4( position, 1. ); float l = n.z * 3.4 * point( m );
        v = vec2( n.z * 3.4, n.w ); gl_Position = devant( viewMatrix * vec4( position + vec3( n.x, 0., n.y ) * l, 1. ), .2 ); }`,
      // trait clair de 1,5 point, liseré sombre, faible lueur vers l'intérieur
      `varying vec2 v; uniform vec3 c; void main() { float y = abs( v.x ), t = net( .8 - y, 1. / uD ), o = clamp( ( 2.6 - y ) / 1.6, 0., 1. ), s = v.y < 0. ? 1. : net( .27 - abs( fract( v.y ) - .5 ), .06 );
        gl_FragColor = vec4( mix( vec3( .01 ), c * 1.15 * uEx, t ), max( t * .95, o * .38 ) * s * k ); }`,
      tint,
      'ring'
    );
    // case choisie ou visée : quatre équerres fines, fond teinté pendant une pose
    two(
      new THREE.PlaneGeometry(1.36, 1.36).rotateX(-Math.PI / 2),
      'varying vec2 u; varying float p; void main() { u = position.xz; vec4 m = modelViewMatrix * vec4( position, 1. ); p = point( m ); gl_Position = devant( m, .16 ); }',
      `varying vec2 u; varying float p; uniform vec3 c; uniform float f;
      void main() { vec2 q = abs( u ); float e = max( q.x, q.y ), n = min( q.x, q.y ), z = p / uD, w = 1.9 * p,
          t = min( min( .62 - e, e - .62 + w ), n - .36 ), a = net( t, z ), o = clamp( 1. + t / ( 1.5 * p ), 0., 1. ), i = net( .5 - e, z ) * f;
        gl_FragColor = vec4( mix( mix( vec3( .01 ), c * .8, step( o, .01 ) ), c * 1.2, a ) * uEx, max( max( a, o * .45 ), i * ( .1 + .34 * smoothstep( .2, .5, e ) ) ) * k ); if ( gl_FragColor.a < .01 ) discard; }`,
      { ...(this.sU = { c: { value: new THREE.Vector3() }, f: { value: 0 } }) },
      'sel'
    );
    this.makeHolo(put);
  }
  /**
   * Aperçu d'une tour ou d'un piège : maquette translucide verte ou rouge, toujours devant le décor. Même géométrie que la tour posée (rigs.js), mais les
   * matrices de ses pièces passent en uniformes : elle ne prend pas de place parmi les tours et ne réécrit aucune texture quand le doigt bouge.
   */
  makeHolo(put) {
    const M = Array.from({ length: PIECES }, () => new THREE.Matrix4()),
      u = (this.hU = {
        ...mire,
        M: { value: M },
        L: { value: new THREE.Vector4(-99, -99, 99, 99) },
        mask: { value: 0 },
        map: { value: null },
        c: { value: new THREE.Vector3() }
      }),
      // profondeur ramenée tout près de l'œil : rien ne la cache, ses propres pièces se cachent entre elles
      vert = `attribute vec4 aPart; uniform mat4 M[ ${PIECES} ]; uniform vec4 L; uniform int mask; varying vec2 vU; varying vec3 vN, vP;
        void main() { mat4 r = M[ int( aPart.x + .5 ) ]; int g = int( aPart.w + .5 ); vec4 w = r * vec4( position, 1. );
          if ( g >= 40 ) { vec2 o = r[ 3 ].xz, d = w.xz - o, l = max( mix( o - L.xy, L.zw - o, step( 0., d ) ), .01 ); w.xz = o + sign( d ) * min( abs( d ), l ); }
          else if ( g > 0 && ( ( mask >> ( g - 1 ) ) & 1 ) == 1 ) w = vec4( 0., -60., 0., 1. );
          vec4 m = viewMatrix * w; vU = uv; vN = mat3( viewMatrix ) * mat3( r ) * normal; vP = m.xyz; gl_Position = projectionMatrix * m;
          gl_Position.z = gl_Position.z * .1 - gl_Position.w * .9; }`,
      mat = o => new THREE.ShaderMaterial({ uniforms: u, vertexShader: vert, ...o });
    this.holos = new Map(); // géométries par modèle : elles partagent les tampons des tours
    this.holo = [
      mat({ fragmentShader: 'void main() { gl_FragColor = vec4( 0. ); }', colorWrite: false, transparent: true }),
      mat({
        transparent: true,
        depthWrite: false,
        fragmentShader: `uniform sampler2D map; uniform vec3 c; uniform float uEx; varying vec2 vU; varying vec3 vN, vP;
          void main() { vec3 n = normalize( vN ), t = texture2D( map, vU ).rgb; float f = 1. - abs( dot( n, normalize( vP ) ) ), l = dot( t, vec3( .3, .59, .11 ) );
            vec3 k = ( c * ( .02 + 2.3 * l ) + t * .3 ) * ( .42 + .58 * n.y ) + c * f * f * .8; gl_FragColor = vec4( k * uEx, .86 + .14 * f ); }`
      })
    ].map((m, i) => put(new THREE.BufferGeometry(), m, ORDRE.fantome + i * 0.5));
  }
  /** géométrie de la maquette d'un modèle ; geo : ses tampons, partagés avec les tours posées */
  holoGeo(type, geo) {
    let g = this.holos.get(type);
    if (g) return g;
    this.holos.set(type, (g = new THREE.BufferGeometry()));
    for (const k of ['position', 'normal', 'uv', 'aPart']) g.setAttribute(k, geo[k]);
    g.setIndex(geo.index);
    if (geo.near) g.setDrawRange(0, geo.near);
    return g;
  }
  /** tampons d'un piège pour sa maquette : à part, la maquette partie, les pièges posés gardent les leurs */
  trapGeo(type) {
    const g = flatGeometry(this.models[type] || this.models.mg),
      { position, normal, uv } = g.attributes,
      own = a => new THREE.BufferAttribute(a.array, a.itemSize);
    return {
      position: own(position),
      normal: own(normal),
      uv: own(uv),
      aPart: new THREE.BufferAttribute(new Float32Array(position.count * 4), 4), // une seule pièce, sans garniture
      index: own(g.index)
    };
  }
  /** maquette du modèle type, aux matrices données */
  showHolo(type, L, ok, map, geo, o) {
    const g = this.holoGeo(type, geo),
      u = this.hU,
      l = o?.lim;
    for (let i = 0; i < Math.min(L.length, PIECES); i++) u.M.value[i].copy(L[i].matrixWorld);
    u.L.value.set(...(l || [-99, -99, 99, 99]));
    u.mask.value = o?.mask || 0;
    u.map.value = map;
    u.c.value.set(...TEINTE[ok ? 'vert' : 'rouge']);
    for (const m of this.holo) {
      m.geometry = g;
      m.visible = true;
    }
  }
  /** grille de construction : un carreau par case, tendu entre les hauteurs de ses quatre coins */
  setMap(map) {
    if (this.grid) {
      this.group.remove(this.grid);
      this.grid.geometry.dispose();
      this.grid.material.dispose();
    }
    const { W, H } = map,
      n = W * H,
      g = new THREE.InstancedBufferGeometry(),
      p = new Float32Array(n * 2),
      y = new Float32Array(n * 4),
      // un coin passe au-dessus des bosses qui l'entourent ; deux cases voisines partagent les leurs : le quadrillage ne casse pas
      coin = (x, z) => Math.max(this.h(x, z), this.h(x - 0.25, z), this.h(x + 0.25, z), this.h(x, z - 0.25), this.h(x, z + 0.25)) + 0.03,
      C = new Float32Array((W + 1) * (H + 1));
    for (let r = 0; r <= H; r++) for (let c = 0; c <= W; c++) C[r * (W + 1) + c] = coin(c - 0.5, r - 0.5);
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-0.5, 0, -0.5, -0.5, 0, 0.5, 0.5, 0, 0.5, 0.5, 0, -0.5]), 3));
    g.setAttribute('aC', new THREE.BufferAttribute(new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]), 4));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    for (let r = 0; r < H; r++)
      for (let c = 0; c < W; c++) {
        const i = r * W + c,
          k = r * (W + 1) + c,
          m = this.h(c, r) + 0.03, // bord de plateau ou de berge : la case garde le niveau de son centre
          q = v => Math.max(m - 0.05, Math.min(m + 0.12, v));
        p.set([c, r], i * 2);
        y.set([q(C[k]), q(C[k + W + 1]), q(C[k + W + 2]), q(C[k + 1])], i * 4);
      }
    g.setAttribute('iP', new THREE.InstancedBufferAttribute(p, 2));
    g.setAttribute('iY', new THREE.InstancedBufferAttribute(y, 4));
    this.gd = new THREE.InstancedBufferAttribute(new Float32Array(n), 1);
    g.setAttribute('iO', this.gd);
    g.instanceCount = n;
    this.grid = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({
        uniforms: mire,
        transparent: true,
        depthWrite: false,
        // iO : 1 + voisines constructibles (2 gauche, 4 droite, 8 haut, 16 bas) ; vE : côtés qui bordent la zone
        vertexShader: `${POINT} attribute vec4 aC, iY; attribute vec2 iP; attribute float iO; varying vec2 u; varying vec4 vE; varying float p;
          void main() { u = position.xz; if ( iO < .5 ) { gl_Position = vec4( 2., 2., 2., 1. ); return; }
            vec4 m = viewMatrix * vec4( iP.x + u.x, dot( aC, iY ), iP.y + u.y, 1. ); p = point( m ); vE = 1. - step( 1., mod( floor( iO * vec4( .5, .25, .125, .0625 ) ), 2. ) );
            gl_Position = devant( m, .2 ); }`,
        // trait franc autour de la zone constructible, quadrillage discret à l'intérieur
        fragmentShader: `uniform float uEx, uD; varying vec2 u; varying vec4 vE; varying float p; ${NET}
          void main() { vec4 d = vec4( u.x + .5, .5 - u.x, u.y + .5, .5 - u.y ) / p, w = mix( vec4( .5 ), vec4( 1.2 ), vE ), l = clamp( .5 + ( w - d ) * uD, 0., 1. ) * mix( vec4( .34 ), vec4( .88 ), vE ), o = clamp( ( w + 2.4 - d ) / 1.8, 0., 1. ) * vE;
            float a = max( max( l.x, l.y ), max( l.z, l.w ) ), s = max( max( o.x, o.y ), max( o.z, o.w ) ) * .5, f = .19;
            gl_FragColor = vec4( mix( mix( vec3( ${TEINTE.vert} ) * .5, vec3( .004, .02, .008 ), s * 2. ), vec3( .46, .98, .54 ), a ) * uEx, max( max( a, s ), f ) ); }`
      })
    );
    this.road = null;
    /** le sol se dérobe, ou un obstacle occupe la case : ni garniture ni véhicule à cet endroit */
    this.low = (x, z, o) => {
      const q = map.tile(Math.round(x), Math.round(z));
      return q > 1 || Math.abs(this.h(x, z) - o.y) > 0.2;
    };
    this.grid.frustumCulled = false;
    this.grid.renderOrder = ORDRE.sol;
    this.grid.visible = false;
    this.group.add(this.grid);
    this.m = map;
  }
  showGrid(world, type) {
    if (!type) {
      this.grid.visible = false;
      return;
    }
    const { W, H } = this.m,
      A = this.gd.array,
      ok = (c, r) => (c >= 0 && r >= 0 && c < W && r < H && world.canPlace(type, c, r) ? 1 : 0);
    for (let r = 0; r < H; r++)
      for (let c = 0; c < W; c++) A[r * W + c] = ok(c, r) && 1 + 2 * ok(c - 1, r) + 4 * ok(c + 1, r) + 8 * ok(c, r - 1) + 16 * ok(c, r + 1);
    this.gd.needsUpdate = true;
    this.grid.visible = true;
  }
  ghost(type, c, r, ok, range, min = 0) {
    if (!this.gh || this.gh.type !== type) {
      this.hideGhost();
      if (TRAPS[type]) {
        const g = new THREE.Object3D();
        g.scale.setScalar(S);
        this.gh = { g, type };
      } else {
        const o = this.build(type, 1, true);
        if (o.turret) o.turret.rotation.order = 'YXZ';
        if (o.pitch) o.pitch.rotation.x = -(ELEV[type] || 0);
        this.gh = { g: o.g, type, o };
      }
    }
    const H = this.gh,
      o = H.o;
    H.g.position.set(c, this.h(c, r) - (o ? 0.02 : 0), r);
    if (o) {
      const f = this.face(c, r),
        E = (o.E ||= { H: hullOf(o.rset.name, o.rset.tier) }),
        L = [];
      if (E.x !== c || E.z !== r || E.n !== this.map.size) {
        // même place et même sens que la tour une fois posée
        E.x = c;
        E.z = r;
        E.n = this.map.size;
        E.face = f;
        E.y = this.h(c, r) - 0.02;
        for (const q of this.map.values()) q.E && L.push(q.E);
        const road = (this.road ??= new RoadMap(this.m));
        dress(preview(E, L, road, this.low), o.rset.G.groups, road, this.low);
        o.mask = E.mask;
        o.lim = E.lim;
      }
      H.g.position.x += E.ox;
      H.g.position.z += E.oz;
      H.g.rotation.y = E.by;
      if (o.turret) {
        o.turret.rotation.y = f - E.by; // la pièce regarde déjà la route
        o.turret.scale.setScalar(1 + (o.gros - 1) * this.loin); // même carrure que la tour une fois posée
      }
    }
    H.g.updateMatrixWorld(true);
    const m = this.models[type] || this.models.mg;
    if (o) this.showHolo(type, o.objs, ok, m.mat.map, o.rset.G, o);
    else this.showHolo(type, [H.g], ok, m.mat.map, this.holos.has(type) ? null : this.trapGeo(type));
    this.showRange({ x: c, z: r, r: range, min, ok });
  }
  hideGhost() {
    this.gh = null;
    for (const m of this.holo) m.visible = false;
  }
  /** moule la portée sur le terrain : aplat, cercle et zone aveugle ; ne recalcule que si elle change */
  drape(x, z, r, r0) {
    const k = x + '|' + z + '|' + r + '|' + r0;
    if (k === this.rK) return;
    this.rK = k;
    const [NA, NR, NC] = this.rN,
      at = (g, n) => g.geometry.attributes[n],
      P = at(this.range, 'position'),
      Q = at(this.ring, 'position'),
      N = at(this.ring, 'n'),
      sol = (px, pz) => Math.max(-0.1, this.h(px, pz)) + 0.05;
    for (let i = 0; i < NR; i++)
      for (let a = 0; a < NA; a++) {
        const q = (a / NA) * 6.283185,
          d = r0 + ((r - r0) * i) / (NR - 1), // la zone aveugle reste vide
          px = x + Math.cos(q) * d,
          pz = z + Math.sin(q) * d;
        P.setXYZ(i * NA + a, px, sol(px, pz), pz);
      }
    // cercles : hauteur adoucie d'un point à l'autre, pour franchir un talus sans cran
    for (const [d, n, i0] of [
      [r, NC, 0],
      [r0, NC / 2, NC]
    ]) {
      const Y = Array.from({ length: n }, (_, i) => sol(x + Math.cos((i / n) * 6.283185) * d, z + Math.sin((i / n) * 6.283185) * d));
      for (let i = 0; i < n; i++) {
        const c = Math.cos((i / n) * 6.283185),
          s = Math.sin((i / n) * 6.283185);
        let y = 0;
        for (let k = -3; k <= 3; k++) {
          const a = (i + k + n) % n;
          y += (Math.max(Y[a], Y[(a + 1) % n], Y[(a + n - 1) % n]) * (4 - Math.abs(k))) / 16;
        }
        for (const j of [0, 1]) {
          Q.setXYZ((i0 + i) * 2 + j, x + c * d, y, z + s * d);
          N.setXYZW((i0 + i) * 2 + j, c, s, j * 2 - 1, i0 ? i / 2 : -1);
        }
      }
    }
    this.ring.geometry.setDrawRange(0, (r0 ? NC * 1.5 : NC) * 6);
    P.needsUpdate = Q.needsUpdate = N.needsUpdate = true;
  }
  /** o : { x, z, r (portée), min (zone aveugle), ok (pose possible ou non ; absent : tour choisie), sel (équerres autour de la case) } */
  showRange(o) {
    const on = !!(o && o.r),
      pose = !!o && o.ok !== undefined,
      sel = !!o && (!!o.sel || pose),
      c = TEINTE[!pose ? 'blanc' : o.ok ? 'vert' : 'rouge'];
    this.range.visible = this.ring.visible = this.ring2.visible = on;
    this.sel.visible = this.sel2.visible = sel;
    if (on) {
      this.drape(o.x, o.z, o.r, o.min || 0);
      this.rU.c.value.set(...c);
    }
    if (sel) {
      this.sU.c.value.set(...c);
      this.sU.f.value = pose ? 1 : 0;
      this.sel.position.set(o.x, this.h(o.x, o.z) + 0.05, o.z);
      this.sel2.position.copy(this.sel.position);
    }
  }
}
