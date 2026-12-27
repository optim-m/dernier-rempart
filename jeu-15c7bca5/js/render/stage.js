// Scène d'un niveau : relie la simulation au rendu (évènements -> effets et sons, projectiles, pouvoirs, QG, météo).
import * as THREE from '../../vendor/three.min.js';
import { World, DT } from '../sim/world.js';
import { skinOf, TIMES, weatherFor } from '../data/themes.js';
import { ENEMIES } from '../data/enemies.js';
import { TOWER_ORDER, TRAP_ORDER } from '../data/towers.js';
import { ABILITIES } from '../data/tech.js';
import { buildTerrain } from './terrain.js';
import { planScenery, Scenery } from './scenery.js';
import { Units } from './units.js';
import { Guns } from './guns.js';
import { FX, POWER } from './fx.js';
import { Front } from './front.js';
import { before, sky } from './engine.js';
import { eclats } from './eclats.js';
import { Weather } from './weather.js';
import { Ordnance, Flights, Air } from './ordnance.js';
import { tryModel, assembly, wind, retain, S } from './models.js';
import { waterDist } from '../sim/map.js';
import { Reperes } from './reperes.js';
import { Trajet } from './trajet.js';

const R = (a, b) => a + Math.random() * (b - a),
  D = new THREE.Object3D();
before.add(({ cam }) => eclats.place(cam)); // lueurs des tirs, dans le repère de l'oeil
/** violence d'une explosion pour les corps et le décor (0 à 3), rayon minimal du souffle (cases), secousse de caméra */
const FORCE = {
  gun25: [0.3, 0.3, 0],
  gau8: [0.6, 0.5, 0.05],
  gun40: [0.8, 0.6, 0.07],
  shell: [1, 0.6, 0.1],
  missile: [1.1, 0.65, 0.1],
  mortar: [1.2, 0.9, 0.12],
  arty: [1.6, 1.2, 0.2],
  rocket: [1.7, 1.2, 0.19],
  gun105: [1.9, 1.3, 0.34],
  bomb: [2.4, 1.9, 0.5],
  tactical: [3, 3, 1.25],
  cruise: [3, 3, 1.3]
};
/**
 * Matières de la carte quittée, rendues seulement quand la suivante est prête : tant qu'elles vivent, three retrouve leurs nuanceurs déjà compilés,
 * au lieu d'en refaire une quarantaine à chaque ouverture. Textures et géométries, elles, sont rendues tout de suite.
 */
const gardees = [];
function garder(f) {
  const P = THREE.Material.prototype,
    d = P.dispose;
  P.dispose = function () {
    gardees.push(this);
  };
  try {
    f();
  } finally {
    P.dispose = d;
  }
}
/** armes dont le coup fatal fait sauter un véhicule sur-le-champ */
const BLAST = /cannon|rail|missile|javelin|mortar|mlrs|mine|strike|cruise|a10|ac130|drone/;

/**
 * Zone qu'une frappe touchera si elle est demandée en (x,z) : même route, même axe et mêmes cotes que World.ability.
 * Couloir { x, z, dx, dz, len, w } (w : demi-largeur) pour les bombes et l'A-10, cercle { x, z, r } sinon ; far : portée des éclats.
 */
export function zoneOf(world, id, x, z) {
  const A = ABILITIES[id];
  if (!A) return null;
  if (id === 'emp') return { x: 5, z: 9, r: 0, all: true };
  if (id !== 'strike' && id !== 'a10') return { x, z, r: A.r, far: id === 'cruise' ? A.frag : 0 };
  const near = world.map.paths.map((p, i) => ({ p, i, ...p.nearest(x, z) })).sort((a, b) => a.d - b.d),
    busy = n => n.d < 1.5 && world.enemies.some(e => !e.dead && !e.E.fly && e.path === n.i && Math.abs(e.s - n.s) < A.len / 2),
    n = (id === 'a10' && near.find(busy)) || near[0],
    q = n.p.at(n.s, 0, {});
  return id === 'a10'
    ? { x: q.x, z: q.z, dx: -q.dx, dz: -q.dz, len: A.len, w: A.r + 0.25, one: true }
    : { x, z, dx: q.dx, dz: q.dz, len: A.len + A.r, w: A.r + 0.15 };
}

/** traits posés au sol, qui suivent le relief : cercle de l'AC-130 et zone d'une frappe pendant la visée */
class Aim {
  /** ghost : ce que le décor cache reste deviné (visée) */
  constructor(h, ghost) {
    const N = (this.max = 700),
      g = (this.g = new THREE.BufferGeometry()),
      ix = [];
    this.h = h;
    for (let i = 0; i < N; i++) {
      const a = i * 4;
      ix.push(a, a + 1, a + 3, a, a + 3, a + 2);
    }
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 12), 3));
    g.setAttribute('u', new THREE.BufferAttribute(new Float32Array(N * 12), 3));
    g.setIndex(ix);
    const mat = (k, top) =>
      new THREE.ShaderMaterial({
        uniforms: { a: { value: 0 }, k: { value: k } },
        transparent: true,
        depthWrite: false,
        depthTest: !top,
        side: THREE.DoubleSide,
        vertexShader: 'attribute vec3 u; varying vec3 q; void main(){ q = u; gl_Position = projectionMatrix * viewMatrix * vec4( position, 1. ); }',
        // trait de craie clair, bordé de sombre pour rester lisible sur la neige comme sur la terre
        fragmentShader:
          'uniform float a, k; varying vec3 q; void main(){ float e = abs( q.y ), c = 1. - smoothstep( .38, .62, e ), o = 1. - smoothstep( .55, 1., e ); gl_FragColor = vec4( vec3( .93, .9, .8 ) * c, a * k * q.z * mix( o * .4, 1., c ) ); }'
      });
    this.mesh = new THREE.Group();
    this.mats = ghost ? [mat(1, false), mat(0.28, true)] : [mat(1, false)];
    for (const m of this.mats) {
      const o = new THREE.Mesh(g, m);
      o.frustumCulled = false;
      o.renderOrder = 4;
      this.mesh.add(o);
    }
    this.mesh.visible = false;
    this.key = '';
  }
  /** bande de A à B, coupée tous les quarts de case pour épouser le relief ; w : demi-largeur, a : opacité */
  seg(ax, az, bx, bz, w = 0.045, a = 1) {
    const L = Math.hypot(bx - ax, bz - az),
      n = Math.max(1, Math.ceil(L * 4)),
      nx = (-(bz - az) / (L || 1)) * w,
      nz = ((bx - ax) / (L || 1)) * w,
      P = this.g.attributes.position.array,
      U = this.g.attributes.u.array;
    for (let i = 0; i < n && this.n < this.max; i++) {
      const j = this.n++ * 12;
      for (let e = 0; e < 2; e++) {
        const f = (i + e) / n,
          x = ax + (bx - ax) * f,
          z = az + (bz - az) * f;
        for (let c = 0; c < 2; c++) {
          const o = j + e * 6 + c * 3,
            px = x + nx * (c ? 1 : -1),
            pz = z + nz * (c ? 1 : -1);
          P[o] = px;
          P[o + 1] = Math.max(-0.05, this.h(px, pz)) + 0.06;
          P[o + 2] = pz;
          U[o] = L * f;
          U[o + 1] = c ? 1 : -1;
          U[o + 2] = a;
        }
      }
    }
  }
  /** cercle ; gap : part vide de chaque tiret (0 = trait plein) */
  ring(x, z, r, w = 0.045, a = 1, gap = 0) {
    const N = Math.max(28, Math.round(r * 26)),
      s = (Math.PI * 2) / N;
    for (let i = 0; i < N; i++) {
      const q = i * s,
        e = q + s * (1 - gap);
      this.seg(x + Math.cos(q) * r, z + Math.sin(q) * r, x + Math.cos(e) * r, z + Math.sin(e) * r, w, a);
    }
  }
  begin() {
    this.n = 0;
  }
  end() {
    this.g.setDrawRange(0, this.n * 6);
    this.g.attributes.position.needsUpdate = this.g.attributes.u.needsUpdate = true;
  }
  alpha(a) {
    this.mesh.visible = a > 0.01;
    for (const m of this.mats) m.uniforms.a.value = a;
  }
  /** cercle de tir de l'AC-130 : tirets fins et quatre repères */
  show(x, z, r, a) {
    this.alpha(a * 0.5);
    const k = x + '|' + z;
    if (this.key === k) return;
    this.key = k;
    this.begin();
    this.ring(x, z, r, 0.032, 1, 0.45);
    this.ticks(x, z, r, 0.3);
    this.end();
  }
  ticks(x, z, r, l, a = 1) {
    for (let i = 0; i < 4; i++) {
      const c = Math.round(Math.cos((i * Math.PI) / 2)),
        s = Math.round(Math.sin((i * Math.PI) / 2));
      this.seg(x + c * (r - l), z + s * (r - l), x + c * (r + l * 0.35), z + s * (r + l * 0.35), 0.04, a);
    }
  }
  /** zone d'une frappe (voir zoneOf) : couloir à coins marqués, ou cercle avec son centre */
  zone(q) {
    const k = [q.x, q.z, q.dx, q.dz, q.len, q.r].map(v => (v === undefined ? '' : v.toFixed(2))).join();
    if (this.key === k) return;
    this.key = k;
    this.begin();
    if (q.all) {
      // toute la carte : seuls les coins sont tracés
      for (const [x, z, a, b] of [
        [-0.4, -0.4, 1, 1],
        [10.4, -0.4, -1, 1],
        [10.4, 18.4, -1, -1],
        [-0.4, 18.4, 1, -1]
      ]) {
        this.seg(x, z, x + a * 2.2, z, 0.06);
        this.seg(x, z, x, z + b * 2.2, 0.06);
      }
    } else if (q.len) {
      const { x, z, dx, dz, w } = q,
        l = q.len / 2,
        P = (a, b) => [x + dx * a - dz * b, z + dz * a + dx * b],
        S = (a, b, c, d, t, o) => this.seg(...P(a, b), ...P(c, d), t, o);
      for (const s of [-1, 1]) {
        S(-l, s * w, l, s * w, 0.03, 0.5);
        S(s * l, -w, s * l, w, 0.03, 0.5);
        for (const e of [-1, 1]) {
          S(e * l, s * w, e * (l - 0.55), s * w, 0.06);
          S(e * l, s * w, e * l, s * (w - 0.4), 0.06);
        }
      }
      // axe en tirets, et sens de la passe
      for (let a = -l + 0.25; a < l - 0.3; a += 0.55) S(a, 0, a + 0.26, 0, 0.025, 0.6);
      if (q.one)
        for (const s of [-1, 1]) {
          S(l + 0.42, 0, l + 0.1, s * 0.26, 0.05);
          S(-l * 0.02 + 0.2, 0, -l * 0.02 - 0.06, s * 0.2, 0.04, 0.8);
        }
    } else {
      this.ring(q.x, q.z, q.r, 0.05);
      this.ticks(q.x, q.z, q.r, 0.28);
      if (q.far) this.ring(q.x, q.z, q.far, 0.028, 0.55, 0.5);
      this.seg(q.x - 0.16, q.z, q.x + 0.16, q.z, 0.03, 0.9);
      this.seg(q.x, q.z - 0.16, q.x, q.z + 0.16, 0.03, 0.9);
    }
    this.end();
  }
  dispose() {
    this.g.dispose();
    for (const m of this.mats) m.dispose();
  }
}

/** types d'ennemis à charger pour un niveau */
export function enemyTypes(level, endless) {
  const s = new Set(level.pool.map(p => p[0]));
  if (level.boss)
    (level.boss === 'omega'
      ? endless
        ? ['boss_tank', 'boss_heli', 'boss_launcher', 'boss_train', 'boss_wing']
        : ['boss_tank', 'boss_wing', 'boss_train']
      : [level.boss]
    ).forEach(b => s.add(b));
  for (const t of [...s]) {
    const E = ENEMIES[t];
    if (E.drops) s.add(E.drops.type);
    if (E.spawns) s.add(E.spawns.type);
  }
  return [...s];
}

export class Stage {
  constructor(engine, audio) {
    this.e = engine;
    this.audio = audio;
    this.scene = engine.scene;
    this.acc = 0;
    this.on = {};
    this.onSlow = null; // (k, t) : ralenti du monde, branché par l'interface
    this.vis = [];
    this.holes = []; // trous incandescents laissés dans le blindage
    this.hold = this.calm = this.lag = 0; // pause d'impact en cours, délai avant la suivante, et retard de son début
    this.tired = 0; // lassitude de la secousse : elle s'atténue quand les coups s'enchaînent
    this.kx = this.kz = this.kd = this.jit = 0;
    this.t = 0;
    this.shakeOn = true;
  }
  /** construit entièrement un niveau ; onStep(fait, total) sert à la barre de chargement */
  async open(level, opt, onStep) {
    this.close();
    const tok = (this.tok = {});
    const e = this.e,
      theme = level.theme,
      T = skinOf(level),
      tm = { ...TIMES[level.time], exp: TIMES[level.time].exp * (T.exp || 1) },
      q = e.q;
    let world;
    try {
      world = new World(level, opt);
    } catch (e) {
      if (opt.save) e.name = 'Reprise'; // partie enregistrée inexploitable
      throw e;
    }
    const map = world.map,
      types = enemyTypes(level, world.endless),
      tows = [...TOWER_ORDER, ...TRAP_ORDER].filter(
        t => !opt.towers || opt.towers.has(t) || [...world.towers, ...world.traps].some(o => o.type === t)
      );
    let done = 0;
    const total = 6 + types.length + tows.length,
      step = () => {
        if (this.tok === tok) onStep && onStep(++done, total);
      },
      alive = () => {
        if (this.tok !== tok) throw new Error('annulé');
      };
    if (!this.fx || this.fx.k0 !== q.fx) {
      const n = new FX(q.fx);
      await n.load();
      alive();
      if (this.fx) {
        this.scene.remove(this.fx.group);
        this.fx.dispose();
      }
      this.fx = n;
      this.scene.add(n.group);
    }
    step();
    this.amb = weatherFor(theme, level.time) === 'rain' ? 'rain_loop' : T.amb;
    this.sol = T.snow ? 'snow' : T.ground.road; // bruit des pas
    const sons = this.demo ? null : this.audio.apprete?.(this.amb, this.sol);
    const F = this.fx;
    F.k = q.fx; // l'allègement de la partie précédente ne compte plus
    F.light = (...a) => this.light(...a);
    F.cam = e.cur;
    const plan = planScenery(map, theme, q.scenery);
    const g = (this.root = new THREE.Group());
    this.scene.add(g);
    e.lisser?.();
    await e.setTime(tm);
    alive();
    const ter = await buildTerrain(map, theme, tm, e.r, e.qName);
    if (this.tok !== tok) ter.dispose();
    alive();
    this.ter = ter;
    ter.map = map;
    g.add(ter.group);
    step();
    F.dustC = T.dust.map(c => c * (tm.night ? 0.45 : 1));
    F.soil = T.dust;
    // ombre des gerbes : à l'opposé du soleil, plus longue quand il est bas
    const hz = Math.hypot(sky.dir.x, sky.dir.z);
    F.sun = {
      a: Math.atan2(sky.dir.x, -sky.dir.z), // cap de l'ombre d'un sprite couché
      c: Math.atan2(sky.dir.z, sky.dir.x) + 2.207, // cap des cratères, peints avec la lumière en haut à gauche
      l: Math.min(1.5, hz / Math.max(0.2, sky.dir.y)),
      k: (tm.night || 0) > 0.6 ? 0 : 0.36 * Math.min(1, tm.si / 2.6)
    };
    F.ground((x, z) => this.floor(x, z));
    F.deck = map.water.length ? (x, z) => this.deck(x, z) : null;
    // fumées et terre reçoivent la lumière du moment
    const nu = tm.night || 0,
      sun = new THREE.Color(tm.sun).lerp(new THREE.Color(1, 1, 1), 0.55),
      lum = (0.62 + 0.1 * Math.min(3.8, tm.si)) * (1 - 0.66 * Math.min(1, nu));
    F.ambient(sun.r * lum, sun.g * lum, sun.b * lum);
    F.water = (x, z) => this.water(x, z);
    F.lava = level.theme === 'volcan' && map.water.length ? (x, z) => waterDist(map, x, z) < 0.12 && map.pathDist(x, z) > 0.6 : null;
    const sc = (this.sce = new Scenery()),
      units = (this.units = new Units(F, ter.height)),
      guns = (this.guns = new Guns(F, ter.height)),
      mun = (this.mun = guns.mun = new Ordnance(ter.height)),
      air = (this.air = new Air(this));
    this.fly = new Flights(this);
    this.aim = new Aim(F.h);
    this.zone = new Aim(F.h, true); // zone d'une frappe pendant la visée
    retain([
      ...new Set([...plan, ...plan.loin].map(p => p.t)),
      ...types,
      ...Guns.files(tows),
      'mg',
      'hq',
      'jet',
      'a10',
      'ac130',
      'ordnance',
      T.grass?.type
    ]);
    this.front = new Front(this, theme, new THREE.Color(sun.r * lum, sun.g * lum, sun.b * lum));
    g.add(sc.group, this.units.group, this.guns.group, mun.group, air.group, this.aim.mesh, this.zone.mesh, this.front.group);
    guns.audio = this.audio;
    guns.jolt = (...a) => this.shakeAt(...a);
    mun.onDrop = (n, x, z) => {
      if (this.t - (this.dropT || 0) < 0.09) return;
      this.dropT = this.t;
      this.audio.play('shell_drop', x, z, /105|155/.test(n) ? 0.5 : n === 'case_762' ? 0.12 : 0.2, /105|155/.test(n) ? 0.6 : R(0.92, 1.12));
    };
    // crochets des autres modules : sons des tirs ennemis, des voix et des chocs
    const snd =
      d =>
      (x, z, nom, vol = d, v = 1) =>
        this.audio.play(nom, x, z, vol, v);
    units.onShot = snd(0.35);
    units.veh.onShot = snd(0.5);
    if (units.veh.solo !== undefined) units.veh.solo = true;
    this.guns.setMap(map);
    units.cam = e.cam;
    sc.feu = (...a) => F.torche(...a);
    units.veh.onRam = (x, z, r) => sc.shock(x, z, r, 0.6);
    units.veh.onSaute = w => this.saute(w.e, w.x, w.z, true);
    units.veh.onCrash = w => {
      const B = w.e.E.boss;
      this.audio.play(B ? 'explosion_big' : 'explosion2', w.x, w.z, B ? 1 : 0.8);
      this.shakeAt(w.x, w.z, B ? 0.9 : 0.12 + w.e.E.r * 0.3);
      this.quake(w.x, w.z, B ? 2.4 : 0.6 + w.e.E.r, B ? 2.6 : 1.3, 'crash');
      if (B) {
        this.flash(0.55);
        this.stop(0.09, true);
        this.slow(0.35, 1.2);
      }
    };
    await Promise.all([
      sc.build(map, theme, plan, ter.height, q).then(step),
      units.load(types, T.enemy, T.snow || 0, step),
      guns.load(tows, T.snow || 0, step, this.demo ? [1] : undefined),
      this.loadHQ(g, map, level, T.snow || 0, ter.height).then(step),
      Promise.all([air.load(), mun.load()]).then(step)
    ]);
    alive();
    this.wx = new Weather(weatherFor(theme, level.time), q.fx);
    g.add(this.wx.group);
    wind.uWind.value = level.time === 'tempete' ? 3 : 1;
    this.trajet = new Trajet(g, map, ter.height);
    this.reperes = new Reperes(g);
    if (tm.night) this.makeLamps(map, plan, ter.height, tm.night);
    units.gore = this.gore !== false;
    if (units.bars !== undefined) units.bars = !this.demo; // écran titre : ni barres de vie ni repères
    this.world = guns.world = world;
    this.level = level;
    this.acc = this.hold = this.lag = this.calm = this.tired = this.kx = this.kz = this.kd = this.jit = 0;
    this.mass = this.massT = this.owed = this.popTok = this.crackT = 0;
    this.lastLives = world.lives;
    for (const t of world.towers) {
      this.guns.add(t);
      sc.setTile(t.c, t.r, false);
    }
    ter.combler(world.towers);
    world.events.length = 0;
    this.lampDirty = true;
    if (units.veh.setup) units.veh.setup(world); // ornières : leur nuanceur est compilé avec le reste
    await e.setTime(tm);
    alive();
    e.home && e.reset();
    try {
      await this.warm(alive);
      await sons;
    } finally {
      if (this.tok === tok) this.warming = false;
    }
    alive();
    this.liberer();
    // partie reprise : les engins des pouvoirs déjà lancés sont encore en l'air
    for (const g of world.gunships) this.orbit(g, e.goal.az);
    for (const b of world.strikes) if (b.kind === 'cruise') this.tomahawk(b.x, b.z, 1.9, e.goal.az, Math.max(0, 1.9 - b.t));
    step();
    return world;
  }
  /** rend les matières de la carte précédente, sauf celles qui servent encore */
  liberer() {
    const vues = new Set();
    this.scene.traverse(o => {
      for (const m of [].concat(o.material || [], o.customDepthMaterial || [])) vues.add(m);
    });
    for (const m of gardees.splice(0)) if (!vues.has(m)) m.dispose();
  }
  /**
   * Prépare tout ce qui servira plus tard (ennemis, tirs, explosions, tours pas encore posées) derrière l'écran de chargement. Compiler ne suffit pas :
   * la puce de l'iPhone crée l'état de rendu d'un objet à son premier DESSIN (5 à 100 ms). Tout ce que la scène contient est donc dessiné une fois,
   * caché ou non, hors champ ou non, dans la carte d'ombre comme à l'écran, réduit à un triangle. tools/premiers.mjs vérifie que rien n'est oublié.
   */
  async warm(alive) {
    const e = this.e,
      r = e.r,
      tex = new Set(),
      pause = ms => new Promise(ok => setTimeout(ok, ms)),
      grab = m => {
        for (const q of [].concat(m || [])) {
          for (const k in q) if (q[k]?.isTexture) tex.add(q[k]);
          for (const u of [q.uniforms, q.userData.u]) for (const k in u || {}) if (u[k].value?.isTexture) tex.add(u[k].value);
        }
      };
    this.warming = true;
    for (const f of before) f(e); // tri de la première image, avant de tout montrer
    // ce qui n'entre dans la scène qu'à la première fois (piège posé, maquette, carcasse) : chaque module le prête
    const plus = new THREE.Group();
    for (const k of ['guns', 'sce', 'units', 'air']) for (const o of this[k]?.avance?.() || []) plus.add(o);
    this.root.add(plus);
    let rends = () => {};
    try {
      this.scene.traverse(o => {
        grab(o.material);
        // three laisse à cette matière commune l'image du dernier modèle dessiné, peut-être rendue depuis : la renvoyer la perdrait dans la puce
        const d = o.customDepthMaterial;
        if (d?.map && !d.alphaTest) d.map = null;
        grab(d);
      });
      for (const n in this.guns.models) grab(this.guns.models[n].mat);
      let t0 = performance.now();
      for (const t of tex) {
        if (t.image && !t.isRenderTargetTexture) r.initTexture(t);
        // par tranches : souffler après chacune des deux cents textures coûtait près d'une seconde d'attente (4 ms au moins à chaque fois)
        if (performance.now() - t0 < 12) continue;
        await pause(0);
        alive();
        t0 = performance.now();
      }
      rends = this.montrerTout();
      r.setRenderTarget(e.rt);
      const done = r.compileAsync ? r.compileAsync(this.scene, e.cam) : null;
      r.setRenderTarget(null);
      if (done) await Promise.race([done, pause(6000)]);
      alive();
      // sans le tri d'avant chaque image, qui recacherait ce qui ne sert pas encore
      const avant = [...before];
      before.clear();
      e.ciel.frame = () => {}; // le ciel se cacherait aussi
      e.still = 0;
      e.neuf = true; // halo compris, même si la partie d'avant a fini sur un cran qui le saute
      try {
        e.render();
      } finally {
        for (const f of avant) before.add(f);
        delete e.ciel.frame;
      }
      await this.puce(alive);
      r.setRenderTarget(null);
      r.clear();
    } catch (x) {
      if (x.message === 'annulé') throw x;
      console.warn('préchauffage', x.message);
    } finally {
      rends();
      plus.removeFromParent();
      e.still = 0;
    }
  }
  /** rend dessinable tout ce que contient la scène, un triangle par objet ; renvoie de quoi tout remettre comme avant */
  montrerTout() {
    const L = [],
      G = new Map();
    this.scene.traverse(o => {
      if (o.isLight) return;
      const g = o.geometry,
        crochets = Object.hasOwn(o, 'onBeforeShadow') && [o.onBeforeShadow, o.onAfterShadow];
      L.push([o, o.visible, o.frustumCulled, o.count, crochets]);
      o.visible = true;
      o.frustumCulled = false;
      if (o.isInstancedMesh && !o.count) o.count = 1;
      if (crochets) o.onBeforeShadow = o.onAfterShadow = () => {}; // ils recompteraient ce que la carte d'ombre doit dessiner
      if (!g || G.has(g)) return;
      G.set(g, [g.drawRange.start, g.drawRange.count, g.instanceCount]);
      g.drawRange.count = Math.min(3, g.drawRange.count || 3);
      if (g.instanceCount === 0) g.instanceCount = 1;
    });
    return () => {
      for (const [o, v, f, n, c] of L) {
        o.visible = v;
        o.frustumCulled = f;
        if (o.isInstancedMesh) o.count = n;
        if (c) [o.onBeforeShadow, o.onAfterShadow] = c;
      }
      for (const [g, [a, n, i]] of G) {
        g.setDrawRange(a, n);
        if (i !== undefined) g.instanceCount = i;
      }
    };
  }
  /** attend que la puce ait fini ce qu'on lui a donné (huit secondes au plus) : sinon la partie commencerait sur une image figée */
  async puce(alive) {
    const gl = this.e.r.getContext(),
      b = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0),
      fin = performance.now() + 8000;
    if (!b) return;
    gl.flush();
    do {
      await new Promise(ok => setTimeout(ok, 8));
      alive();
    } while (gl.clientWaitSync(b, 0, 0) === gl.TIMEOUT_EXPIRED && performance.now() < fin);
    gl.deleteSync(b);
  }
  close() {
    this.tok = null;
    this.warming = false;
    if (this.fx) {
      this.fx.clear();
      this.fx.ground(null);
    }
    if (this.root) {
      this.scene.remove(this.root);
      garder(() => {
        this.guns && this.guns.clear();
        for (const k of ['units', 'sce', 'ter', 'wx', 'mun', 'aim', 'zone', 'front', 'trajet', 'reperes']) this[k] && this[k].dispose();
        this.air && this.air.clear();
        if (this.lamps) {
          this.lamps.geometry.dispose();
          this.lamps.material.dispose();
          this.lamps.dispose();
        }
      });
      this.root = null;
    }
    if (this.fx) {
      this.fx.water = this.fx.lava = this.fx.deck = null;
      this.fx.h = () => 0;
    }
    // ni lueur, ni éclair, ni voile rouge, ni secousse d'une carte à l'autre
    eclats.clear();
    const u = this.e.mOut && this.e.mOut.uniforms;
    if (u) u.flash.value = u.dmg.value = 0;
    this.e.shake = this.dark = 0;
    this.world =
      this.units =
      this.guns =
      this.sce =
      this.ter =
      this.wx =
      this.trajet =
      this.reperes =
      this.lamps =
      this.mun =
      this.air =
      this.fly =
      this.aim =
      this.zone =
      this.front =
        null;
    this.vis.length = this.holes.length = 0;
  }
  async loadHQ(root, map, level, snow, h) {
    const m = await tryModel('hq');
    if (!m || this.root !== root) return;
    m.mat.userData.u.uSnow.value = snow * 0.5;
    const A = assembly(m, 1),
      g = (this.hq = new THREE.Group());
    for (const p of A.parts)
      for (const q of p.meshes) {
        const o = new THREE.Mesh(q.geo, q.mat);
        p.world.decompose(o.position, o.quaternion, o.scale);
        o.castShadow = o.receiveShadow = q.mat.isMeshStandardMaterial === true;
        g.add(o);
      }
    g.scale.setScalar(S * 0.92);
    g.position.set(map.hq.x, h(map.hq.x, map.hq.z), map.hq.z);
    g.rotation.y = ((level.hqrot ?? 180) * Math.PI) / 180;
    root.add(g);
  }
  /** réglage du joueur : sang et démembrement */
  setGore(on) {
    this.gore = !!on;
    if (this.units) this.units.gore = this.gore;
  }
  /**
   * Trajet des ennemis et repères des tours, en temps réel : ils vivent aussi quand la partie est figée. Le trajet se montre avant le premier assaut,
   * pendant une pose et pendant la pause (this.pause) ; une fois la bataille lancée, vague après vague, il s'efface et les repères des tours se
   * réduisent à un petit chevron. Entre deux vagues, il ne reparaît pas, même pour une pose. Jamais devant la caméra de combat.
   */
  signaler(dt) {
    const w = this.world,
      vue = !this.demo && !this.over && !this.e._free,
      calme = w.state === 'ready',
      pose = !!(this.guns.grid && this.guns.grid.visible),
      creux = w.state === 'run' && !w.spawn.length && !w.enemies.length;
    // vagues enchaînées : une pose commencée en pleine bataille garde son trajet pendant la demi-seconde de relais, au lieu de clignoter
    if (!pose || !creux) this.trace = pose;
    else if (!w.autoWave) this.trace = false;
    const plein = calme || this.trace || this.pause === true;
    this.trajet.frame(dt, vue && plein);
    this.reperes.frame(w, this.e, dt, vue, plein);
  }
  makeLamps(map, plan, h, k) {
    const L = plan.filter(p => p.t === 'streetlight').map(p => [p.x, p.z, 1.9, [1.1, 0.72, 0.34]]);
    L.push([map.hq.x, map.hq.z, 3.2, [1.0, 0.74, 0.42]]);
    const g = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2),
      m = new THREE.MeshBasicMaterial({
        map: this.fx.T.glow,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        polygonOffset: true,
        polygonOffsetFactor: -2
      });
    this.lampL = L;
    this.lampK = k;
    this.lampH = h;
    this.lamps = new THREE.InstancedMesh(g, m, 160);
    this.lamps.frustumCulled = false;
    this.lamps.renderOrder = 2;
    this.lamps.setColorAt(0, new THREE.Color());
    this.root.add(this.lamps);
  }
  setLamps() {
    this.lampDirty = false;
    if (!this.lamps) return;
    const c = new THREE.Color(),
      L = [
        ...this.lampL,
        ...this.world.towers
          .filter(t => t.off <= 0)
          .map(t => [t.x, t.z, 1.25, t.type === 'laser' || t.type === 'emp' || t.type === 'rail' ? [0.25, 0.5, 0.9] : [0.85, 0.6, 0.32]])
      ];
    let i = 0;
    for (const [x, z, s, q] of L) {
      if (i >= 160) break;
      D.position.set(x, this.lampH(x, z) + 0.03, z);
      D.rotation.set(0, 0, 0);
      D.scale.setScalar(s);
      D.updateMatrix();
      this.lamps.setMatrixAt(i, D.matrix);
      this.lamps.setColorAt(i++, c.setRGB(q[0], q[1], q[2]).multiplyScalar(0.42 * this.lampK));
    }
    this.lamps.count = i;
    this.lamps.instanceMatrix.needsUpdate = true;
    this.lamps.instanceColor.needsUpdate = true;
  }
  /** éclat d'un tir ou d'une explosion : sur les hommes, les tours et les engins alentour, et en nappe au sol ; i : force, r : portée (cases) */
  light(x, y, z, i, c, r = 6, life = 0.35) {
    eclats.put(x, y, z, i, c, r, life);
    const g = this.floor(x, z),
      k = Math.min(0.5, i * 0.013);
    if (y - g < r * 0.5) this.fx.gglow.add({ x, y: g + 0.07, z, k: 1, s0: Math.min(3.6, r * 0.45), life, r: c[0] * k, g: c[1] * k, b: c[2] * k, fout: 1 });
  }
  /** la caméra de combat filme : elle seule reçoit les secousses ; la vue du joueur ne bouge que sous son doigt */
  get secoue() {
    return this.shakeOn && !this.demo && !!this.e._free;
  }
  /** secousse générale (0 à 1,4) */
  shake(k) {
    if (this.secoue) this.e.shake = Math.min(1.4, Math.max(this.e.shake, k));
  }
  /**
   * Secousse située : s'atténue avec la distance au regard et avec la fréquence des coups ; (dx,dz) : sens de la poussée.
   * La caméra est poussée d'un coup sec (kx,kz), avance un peu (kd) et tremble (jit) ; le moteur la ramène en douceur.
   */
  shakeAt(x, z, k, dx = 0, dz = 0) {
    if (!this.secoue) return;
    const c = this.e.cur,
      d = Math.hypot(x - c.x, z - c.z) / Math.max(4, c.dist * 0.55),
      q = (k * Math.max(0.2, Math.min(1, 1.35 - d))) / (1 + this.tired * 1.5);
    this.tired = Math.min(4, this.tired + k * 1.3);
    const m = c.dist * 0.024 * q;
    this.kx = Math.max(-0.5, Math.min(0.5, this.kx - dx * m));
    this.kz = Math.max(-0.5, Math.min(0.5, this.kz - dz * m));
    this.kd = Math.min(0.03, this.kd + q * 0.022);
    this.jit = Math.min(0.9, Math.max(this.jit, q));
    if (q > 0.05) this.shake(q);
  }
  kickCam(dt) {
    const e = this.e;
    this.tired = Math.max(0, this.tired - dt * (0.6 + this.tired * 0.5));
    if (this.kx || this.kz || this.kd || this.jit > 0.002) {
      const j = this.jit * e.cur.dist * 0.0035;
      e.heurte(this.kx + R(-1, 1) * j, this.kz + R(-1, 1) * j, this.kd);
      this.kx = this.kz = this.kd = 0;
      this.jit = this.jit > 0.002 ? this.jit * Math.exp(-dt * 7) : 0;
    }
    e.place();
  }
  /** surexposition brève */
  flash(k) {
    const u = this.e.mOut.uniforms.flash;
    u.value = Math.max(u.value, k);
  }
  /** pause d'impact ; grand : prioritaire (boss, missile balistique), sinon une au plus toutes les 5 s */
  stop(t, grand) {
    if (this.demo || this.freeze === false || (this.calm > 0 && !(grand && this.calm < 4))) return;
    this.hold = t;
    this.lag = grand ? 0.1 : 0.06; // l'éclair passe d'abord : c'est la boule de feu qui se fige, pas l'écran blanc
    this.calm = 5;
  }

  /** ralenti du monde sur un coup énorme (l'interface décide s'il a lieu) */
  slow(k, t) {
    if (!this.demo && this.onSlow) this.onSlow(k, t);
  }
  /** toute une section fauchée d'un coup : un instant de ralenti, une seule fois par salve */
  carnage() {
    if (this.t - (this.carT ?? -9) < 2.5) return;
    this.carT = this.t;
    this.slow(0.45, 0.9);
  }
  /** souffle d'une explosion : les corps au sol sont relancés, arbres et objets secoués ou abattus ; r en cases, p de 0 à 3, k = sorte */
  quake(x, z, r, p, k) {
    const u = this.units,
      s = this.sce;
    if (u && u.blast) u.blast(x, z, r, p, k);
    if (s && s.shock) s.shock(x, z, r, p);
    if (!this.demo && this.audio.blast) this.audio.blast(x, z, p);
  }

  // ---------------------------------------------------- évènements de simulation
  handle(ev) {
    const F = this.fx,
      A = this.audio,
      w = this.world,
      H = this.ter.height;
    switch (ev.t) {
      case 'build':
        this.guns.add(ev.tower, true);
        this.sce.setTile(ev.tower.c, ev.tower.r, false);
        this.ter.combler(w.towers);
        this.lampDirty = true;
        A.play('build', ev.tower.x, ev.tower.z, 0.7);
        break;
      case 'upgrade':
        this.guns.refresh(ev.tower);
        this.lampDirty = true;
        A.play('upgrade', ev.tower.x, ev.tower.z, 0.7);
        break;
      case 'sell':
        this.guns.remove(ev.tower.id);
        F.eteins(ev.tower);
        this.sce.setTile(ev.tower.c, ev.tower.r, true);
        this.ter.combler(w.towers);
        this.lampDirty = true;
        F.dust(ev.tower.x, ev.tower.z, 0.8, 8);
        A.play('sell', ev.tower.x, ev.tower.z, 0.7);
        break;
      case 'trap':
        this.guns.addTrap(ev.trap);
        A.play('build', ev.trap.x, ev.trap.z, 0.5);
        break;
      case 'trapgone':
        this.guns.removeTrap(ev.trap.id);
        F.dust(ev.trap.x, ev.trap.z, 0.5, 4);
        break;
      case 'fire':
        this.guns.fire(ev, A);
        if (ev.p) this.fly.see(ev.p);
        if (ev.k === 'bullet' && ev.e && ev.e.E.soldier) this.units.hurt(ev.e, ev);
        break;
      case 'kill':
        this.kill(ev);
        break;
      case 'boom':
        this.boom(ev);
        break;
      case 'mine': {
        const x = ev.x,
          z = ev.z;
        F.burst(x, z, 2.1, { col: 5 });
        F.light(x, H(x, z) + 0.7, z, 20, [1, 0.55, 0.2], 5, 0.25);
        A.play('mine', x, z, 0.9);
        this.shakeAt(x, z, 0.14);
        this.quake(x, z, 0.8, 1.4, 'mine');
        break;
      }
      case 'salvo':
        this.carnage();
        break;
      case 'aps': {
        // protection active : le projectile est détruit en l'air tout près du blindé
        const e = ev.e,
          x = e.rx ?? e.x,
          z = e.rz ?? e.z,
          y = (e.ry ?? 0) + 0.62,
          a = Math.atan2(ev.x - x, ev.z - z),
          sx = Math.sin(a),
          sz = Math.cos(a);
        F.muzzle(x + sx * 0.4, y, z + sz * 0.4, 0.3, a, [3.4, 2.7, 1.9], { kind: 'gun' });
        F.explosion(x + sx * 0.75, y + 0.12, z + sz * 0.75, 0.36, { air: true, kind: 'he' });
        F.sparks(12, x + sx * 0.4, y, z + sz * 0.4, sx, 0.3, sz, 0.7, 2, 6, 0.4, 0.01, [4.6, 3, 1.5], 6, 0.035);
        A.play('impact_metal', x, z, 0.8);
        break;
      }
      case 'shieldbreak': {
        const e = ev.e,
          x = e.rx ?? e.x,
          z = e.rz ?? e.z,
          y = (e.ry ?? 0) + 0.35;
        F.sparks(9, x, y, z, 0, 0.6, 0, 1, 1, 3.2, 0.5, 0.009, [2.2, 2.6, 3.4], 7, 0.03);
        F.glow.add({ x, y, z, s0: 0.42, s1: 0.2, life: 0.09, r: 1, g: 1.3, b: 1.8 });
        break;
      }
      case 'pulse': {
        const t = ev.tower,
          y = H(t.x, t.z);
        // front blanc-bleu très bref, puis un second plus pâle, et la poussière du sol qui saute
        F.shockB.add({ x: t.x, y: y + 0.12, z: t.z, k: 1, s0: 0.3, s1: ev.r * 1.1, life: 0.46, r: 0.42, g: 0.72, b: 1.5, fout: 0.55 });
        F.shockB.add({ wait: 0.07, x: t.x, y: y + 0.1, z: t.z, k: 1, s0: 0.3, s1: ev.r * 0.92, life: 0.6, r: 0.16, g: 0.28, b: 0.6, fout: 0.8 });
        F.gglow.add({ x: t.x, y: y + 0.05, z: t.z, k: 1, s0: ev.r * 0.8, s1: ev.r * 1.1, life: 0.2, r: 0.12, g: 0.21, b: 0.46, fout: 0.95 });
        // lueur sur la bobine ou le panneau même, dont la hauteur change à chaque palier
        const o = this.guns.map.get(t.id),
          h = o ? this.guns.muzzle(o, 0, new THREE.Vector3()).y : y + 0.6;
        F.glow.add({ x: t.x, y: h, z: t.z, s0: 1.2, s1: 0.3, life: 0.2, r: 1, g: 1.5, b: 2.7 });
        F.light(t.x, h + 0.25, t.z, 15, [0.5, 0.72, 1], 6, 0.3);
        A.play('emp', t.x, t.z, 0.45);
        this.arcs(t.x, t.z, ev.r, 9, y + 0.3);
        F.ring(t.x, t.z, ev.r * 0.7, 14, undefined, 0.34);
        // le matériel de ceux qui sont pris dedans crépite quand le front les atteint
        let n = 0;
        for (const e of w.enemies) {
          if (e.dead || e.rx === undefined || n >= 12) continue;
          const d = Math.hypot(e.rx - t.x, e.rz - t.z);
          if (d > ev.r) continue;
          n++;
          this.later((0.3 * d) / ev.r, () => {
            if (e.gone || !this.world) return;
            const foot = e.E.soldier,
              h = (e.ry || 0) + (foot ? 0.34 : 0.25);
            if (!foot) this.arcs(e.rx, e.rz, 0.2 + e.E.r * 0.7, 2, h - 0.2);
            F.sparks(foot ? 3 : 7, e.rx, h, e.rz, 0, 0.6, 0, 1, 0.8, 2.6, 0.35, 0.01, [3.4, 4.6, 7], 7, 0.03);
            F.puff(e.rx, h, e.rz, foot ? 0.34 : 0.6, foot ? 0.6 : 0.16, foot ? 0.34 : 0.5, foot ? 0.9 : 1.5, 0.7);
          });
        }
        break;
      }
      case 'emp':
        this.emp(w, ev.dur);
        break;
      case 'strike':
        this.air.add({ k: 'strike', x: ev.x, z: ev.z, dx: ev.dx, dz: ev.dz, len: ev.len, gy: H(ev.x, ev.z) });
        A.play('jet_flyby', ev.x, ev.z, 0.95);
        break;
      case 'a10':
        // il dégage du côté où la carte est la plus large
        this.air.add({
          k: 'a10run',
          x: ev.x,
          z: ev.z,
          dx: ev.dx,
          dz: ev.dz,
          len: ev.len,
          delay: ev.delay,
          dur: ev.dur,
          gy: H(ev.x, ev.z),
          side: ev.dz * (5 - ev.x) - ev.dx * (9 - ev.z) > 0 ? 1 : -1
        });
        break;
      case 'ac130':
        this.orbit(ev.g, this.e.cur.az);
        A.play('radio_beep', ev.g.x, ev.g.z, 0.5);
        break;
      case 'gunship':
        this.air.gunfire(ev);
        break;
      case 'cruise':
        this.tomahawk(ev.x, ev.z, ev.delay, this.e.cur.az);
        A.play('missile', ev.x, ev.z, 0.9, 0.7);
        break;
      case 'bossfire': {
        const e = ev.e;
        e.aimX = ev.x;
        e.aimZ = ev.z;
        e.recoil = 1;
        const x = e.rx ?? e.x,
          z = e.rz ?? e.z,
          y = (e.ry ?? 0) + (e.E.fly ? 0 : 0.62),
          a = Math.atan2(ev.x - x, ev.z - z),
          sx = Math.sin(a),
          sz = Math.cos(a);
        F.muzzle(x + sx * 0.9, y, z + sz * 0.9, 0.95, a, undefined, { kind: ev.missile ? 'mg' : 'gun', life: 0.13 });
        F.jet(8, x + sx * 0.9, y, z + sz * 0.9, sx, 0.1, sz, 0.4, 1, 3.5, 0.12, 0.6, 1.4, [0.6, 0.57, 0.53], 0.5);
        F.light(x + sx * 0.9, y + 0.3, z + sz * 0.9, 20, [1, 0.6, 0.3], 6, 0.2);
        A.play(ev.missile ? 'missile' : 'enemy_cannon', x, z, 1);
        this.shakeAt(x, z, 0.16, sx, sz);
        this.air.add({
          k: 'boss',
          msl: !!ev.missile,
          T: ev.missile ? 1.1 : 0.25,
          x0: x + sx * 0.9,
          y0: y,
          z0: z + sz * 0.9,
          x: ev.x,
          z: ev.z,
          ty: H(ev.x, ev.z)
        });
        break;
      }
      case 'towerOff': {
        const t = ev.tower,
          y = H(t.x, t.z);
        F.explosion(t.x, y + 0.35, t.z, 0.6, { air: true });
        F.dust(t.x, t.z, 0.8, 6);
        this.arcs(t.x, t.z, 0.6, 6, y + 0.3);
        F.light(t.x, y + 0.8, t.z, 14, [1, 0.7, 0.45], 5, 0.4);
        this.lampDirty = true;
        this.shakeAt(t.x, t.z, 0.16);
        A.play('explosion1', t.x, t.z, 0.7);
        A.play('emp', t.x, t.z, 0.4);
        this.later(ev.dur + 0.1, () => {
          this.lampDirty = true;
        });
        break;
      }
      case 'deploy': {
        const e = ev.e;
        F.dust(e.rx ?? e.x, e.rz ?? e.z, 0.9, 6);
        A.play('radio_beep', e.x, e.z, 0.6);
        break;
      }
      case 'leak': {
        const h = w.map.hq,
          x = ev.e.rx ?? h.x,
          z = ev.e.rz ?? h.z;
        const foot = ev.e.E.soldier,
          u = this.e.mOut.uniforms.dmg;
        u.value = Math.max(u.value, foot ? 0.45 : 1);
        // un fantassin qui passe tiraille sur le QG ; un engin y met le feu ; pas plus de deux coups par seconde
        if (this.t - (this.lkT ?? -9) < (foot ? 0.5 : 0.25)) break;
        this.lkT = this.t;
        this.shake(foot ? 0.12 : 0.35 + Math.min(10, ev.n) * 0.05);
        F.explosion(x, H(x, z) + 0.2, z, foot ? 0.4 : 0.55 + Math.min(10, ev.n) * 0.06, { air: ev.e.E.fly });
        if (this.t - (this.sirT ?? -9) > 7) {
          this.sirT = this.t;
          A.play('siren', undefined, undefined, 0.45);
        }
        A.play('error', undefined, undefined, foot ? 0.35 : 0.6);
        A.play('explosion1', h.x, h.z, foot ? 0.4 : 0.7);
        break;
      }
      case 'lost': {
        const h = w.map.hq,
          y = H(h.x, h.z);
        for (let i = 0; i < 9; i++)
          this.later(i * 0.17, () => {
            if (i === 8) F.giant(h.x, h.z, 6.4, { nodec: true });
            else F.explosion(h.x + R(-0.8, 0.8), y + R(0.1, 0.7), h.z + R(-0.8, 0.8), R(0.8, 1.4), { col: 4, kind: 'fuel' });
            F.light(h.x, y + 1, h.z, 34, [1, 0.5, 0.2], 9, 0.3);
            this.shake(0.7);
            A.play(i % 3 ? 'explosion2' : 'explosion_big', h.x, h.z, 0.9);
          });
        break;
      }
    }
    const f = this.on[ev.t];
    if (f) {
      if (ev.t === 'kill') this.bounty(ev, f);
      else f(ev);
    }
    this.on.any && this.on.any(ev);
  }
  /** AC-130 : orbite au fond de l'écran (az : cap de la caméra), le flanc gauche tourné vers la zone */
  orbit(g, az) {
    const ux = -Math.sin(az),
      uz = -Math.cos(az),
      d = 5;
    this.air.add({
      k: 'gunship',
      g,
      rx: Math.cos(az),
      rz: -Math.sin(az),
      ux,
      uz,
      cx: Math.max(ux < -0.5 ? 5 : 2, Math.min(8, g.x + ux * d)), // en paysage le fond de l'écran est plus proche : il sortirait du cadre
      cz: Math.max(3, Math.min(15, g.z + uz * d))
    }).t = g.t;
  }
  /** Tomahawk : il arrive du bord le plus lointain, au ras du sol ; t : temps de vol déjà écoulé */
  tomahawk(x, z, T, az, t = 0) {
    const a = az + (x > 5 ? 0.55 : -0.55);
    this.air.add({ k: 'cruise', T, x, z, dx: Math.sin(a), dz: Math.cos(a) }).t = t;
  }
  /**
   * Primes affichées : quand toute une section tombe d'un coup, les petites sommes sont réunies dans l'annonce suivante au lieu de couvrir l'écran.
   * Le gain réel (world.money) n'est pas concerné, seul le texte change ; ev.mass = ennemis tués dans la demi-seconde.
   */
  bounty(ev, f) {
    ev.mass = this.mass;
    const g = ev.gold;
    this.owed += g || 0;
    if (this.popTok >= 1 && this.owed >= 4) {
      this.popTok--;
      ev.gold = this.owed;
      this.owed = 0;
    } else ev.gold = 0;
    f(ev);
    ev.gold = g;
  }
  /** mort d'un ennemi : les corps et les engins qui éclatent sont l'affaire d'Units, ici restent la déflagration, le son et la caméra */
  kill(ev) {
    const F = this.fx,
      A = this.audio,
      e = ev.e,
      E = e.E;
    if (e.gone) return;
    this.units.kill(e, ev);
    // salve dévastatrice : douze morts en un tiers de seconde sous une arme lourde
    if (this.t - this.massT > 0.35) this.mass = 0;
    this.massT = this.t;
    if (++this.mass === 12 && BLAST.test(ev.w || '')) this.carnage();
    if (E.soldier) return void (!this.demo && this.audio.fell && this.audio.fell(e.rx ?? e.x, e.rz ?? e.z));
    const x = e.rx ?? e.x,
      z = e.rz ?? e.z,
      y = e.ry ?? this.ter.height(x, z),
      solo = this.units.veh.solo,
      big = BLAST.test(ev.w || '') || ev.dt === 'he' || ev.dt === 'ap';
    if (!solo) {
      const s = E.fly ? 0.4 + E.r * 0.85 : (0.5 + E.r * 1.3) * (big ? 1 : 0.6);
      F.explosion(x, E.fly ? y : y + 0.1, z, s, { air: E.fly, kind: big ? undefined : 'fuel' });
      if (!E.fly) F.light(x, y + 0.8, z, 26 * s, [1, 0.55, 0.2], 7 * s, 0.5);
    }
    // engin au sol désemparé, ou soulevé par une mine : le bruit et la secousse viennent avec sa déflagration (onSaute)
    const v = solo && !E.fly && !E.boss && this.units.veh.wrecks.at(-1);
    if (v && v.e === e && v.mode !== 'eclat') return;
    if (E.boss) {
      this.quake(x, z, 2.6, 2.8, 'veh');
      this.slow(0.35, 1.2);
      this.shakeAt(x, z, 0.8);
      this.flash(0.5);
      this.stop(0.09, true);
      A.play('explosion_big', x, z, 1);
      return;
    }
    this.saute(e, x, z, big, solo);
  }
  /** un engin saute : souffle sur les corps et le décor, son, secousse */
  saute(e, x, z, big, solo = true) {
    const E = e.E,
      lourd = E.cls === 'heavy';
    if (big || solo) this.quake(x, z, 0.5 + E.r * 1.5, lourd ? 1.6 : 1.1, 'veh');
    this.audio.play(lourd ? 'explosion2' : 'explosion1', x, z, big ? 0.8 : 0.55);
    this.shakeAt(x, z, (lourd ? 0.2 : 0.09) * (big ? 1 : 0.5));
  }
  /** arrivée d'un projectile : l'effet dépend de l'arme, de sa branche et de ce qui est touché */
  boom(ev) {
    let { x, z } = ev;
    const F = this.fx,
      A = this.audio,
      { k } = ev,
      o = this.fly.hit(k, x, z),
      p = o && o.p,
      vol = p?.e?.E.fly && p.e.rx !== undefined && Math.hypot(p.e.x - x, p.e.z - z) < 0.1 && p.e;
    if (vol) ({ rx: x, rz: z } = vol); // coup au but en l'air : là où l'image montre l'appareil
    const gy = this.floor(x, z),
      b = p ? p.src.branch : null,
      ty = p ? p.src.type : null,
      dx = o ? o.dx : 0,
      dz = o ? o.dz : 1,
      hq = Math.hypot(dx, dz) || 1,
      ux = dx / hq,
      uz = dz / hq,
      wet = this.water(x, z);
    if (k === 'shell') return this.shellHit(ev, p, b, ux, uz, gy, wet);
    const mort = k === 'arty' && b === 'B',
      [vio, rad, shk] = FORCE[mort ? 'mortar' : k] || FORCE.missile,
      hit = (r = 0) => this.quake(x, z, Math.max(ev.r || 0, rad, r), vio, k);
    if (k === 'gau8') {
      // obus de 30 mm : tous les demi-mètres un geyser étroit couché dans le sens de la passe, le sol labouré derrière
      const c = this.e.cur,
        a = this.air.run,
        l = a ? R(0.1, 0.26) * (Math.cos(c.az) * a.dx - Math.sin(c.az) * a.dz) : 0;
      F.burst(x, z, POWER.gau8 * R(0.8, 1.35), { fire: 0.55, nodec: true, lean: -l });
      F.burst(x + R(-0.24, 0.24), z + R(-0.24, 0.24), POWER.gau8 * R(0.45, 0.75), { fire: 0.4, nodec: true, wait: R(0.02, 0.06), lean: -l });
      if (!wet) {
        if (F.cra && !F.cra.near(x, z, 0.28)) F.cra.add(x, z, R(0.24, 0.34), 0.95);
        if (F.dec) F.dec.add(x, z, R(0.3, 0.46), 0.6);
      }
      this.shakeAt(x, z, shk);
      hit();
      if (Math.random() < 0.3) A.play('impact_dirt', x, z, 0.5);
      return;
    }
    if (k === 'gun25') {
      F.burst(x, z, POWER.gun25 * R(0.85, 1.25), { fire: 0.7, nodec: Math.random() < 0.7 });
      if (!wet) for (let i = 0; i < 2; i++) F.dirt(x + R(-0.24, 0.24), z + R(-0.24, 0.24), R(0.2, 0.3), 1, R(0.03, 0.09));
      hit();
      if (Math.random() < 0.2) A.play('impact_dirt', x, z, 0.35);
      return;
    }
    if (k === 'tactical' || k === 'cruise') {
      F.giant(x, z, POWER.cruise * (k === 'tactical' ? 1.06 : 1));
      F.light(x, gy + 1.8, z, 70, [1, 0.6, 0.3], 15, 0.5);
      this.flash(0.6);
      this.shakeAt(x, z, shk, ux * 0.4, uz * 0.4);
      this.stop(0.09, true);
      this.slow(0.3, 1.3);
      hit();
      A.play('explosion_big', x, z, 1);
      A.play('debris', x, z, 0.8);
      this.later(0.5, () => A.play('explosion_far', x, z, 0.6));
      this.later(1.1, () => A.play('debris', x, z, 0.5));
      return;
    }
    if (k === 'bomb') {
      const first = this.t - (this.bombT ?? -9) > 2.5;
      this.bombT = first ? this.t : this.bombT;
      F.giant(x, z, POWER.bomb * R(0.88, 1.1), { col: Math.random() < 0.5 ? R(6, 10) : 0 });
      F.light(x, gy + 1.2, z, 34, [1, 0.6, 0.28], 9, 0.3);
      this.flash(first ? 0.42 : 0.16);
      this.shakeAt(x, z, shk);
      if (first) this.slow(0.5, 0.9);
      hit();
      A.play(first || Math.random() < 0.4 ? 'explosion_big' : 'explosion2', x, z, 1);
      if (Math.random() < 0.3) A.play('debris', x, z, 0.5);
      return;
    }
    if (k !== 'missile') {
      // obus et roquettes au sol
      let h = 2,
        col = 0,
        snd = 'explosion2',
        vol = 0.85;
      if (k === 'arty') {
        h = mort ? POWER.mortar : POWER.arty * (b === 'A' ? 1.14 : 1);
        col = mort ? 0 : 7;
        if (mort) snd = 'explosion1';
        if (Math.random() < 0.5) A.play('debris', x, z, 0.4);
      } else if (k === 'rocket') {
        h = POWER.rocket * R(0.86, 1.1);
        col = Math.random() < 0.35 ? 7 : 0;
      } else if (k === 'gun40') {
        h = POWER.gun40 * R(0.9, 1.1);
        snd = 'explosion1';
        vol = 0.7;
      } else if (k === 'gun105') {
        h = POWER.gun105;
        col = 6;
        snd = 'explosion_big';
        vol = 1;
        this.flash(0.24);
        this.stop(0.06);
      }
      F.burst(x, z, h, { col });
      if (h > 1.6) F.light(x, gy + 0.3 * h, z, 9 * h, [1, 0.58, 0.25], 2.4 * h, 0.22);
      this.shakeAt(x, z, shk, ux * 0.5, uz * 0.5);
      hit();
      A.play(snd, x, z, vol, R(0.93, 1.07));
      return;
    }
    // missiles et drones : ils frappent un engin par le toit, un aéronef en vol, ou le sol
    const y = ev.y === undefined ? gy : ev.y + (o ? o.gt : 0),
      jav = ty === 'javelin',
      dr = ty === 'drone',
      e = p && p.e,
      near = !!e && Math.hypot((e.rx ?? e.x) - x, (e.rz ?? e.z) - z) < 0.6 + e.E.r,
      // en l'air : seulement un aéronef touché en vol, ou un coup perdu loin du sol
      air = y > gy + 0.75 && !(p && (p.top || p.drone)) && !(near && !e.E.fly),
      car = near && !e.E.fly && !e.E.soldier ? e : null,
      s = jav ? (b === 'A' ? 1.05 : 0.9) : dr ? (b === 'A' ? 1.1 : 0.8) : b === 'A' ? 1.1 : b === 'B' ? 0.5 : 0.7;
    F.explosion(x, air ? y : gy, z, s, { air, kind: jav || dr || (!air && Math.random() < 0.75) ? 'he' : undefined });
    if (!air && s > 0.6) F.geyser(x, z, 0.8 + s * 1.5, true, 0.3);
    if (jav || (dr && b === 'A')) {
      // charge creuse : jet de métal en fusion planté dans le toit
      F.sparks(Math.round(20 * F.k), x, gy + 0.35, z, ux * 0.3, 0.8, uz * 0.3, 0.9, 2, 7, 0.6, 0.012, [6.4, 3.4, 1.1], 7, 0.04);
      F.lines.add({ ax: x, ay: gy + 1.2, az: z, bx: x, by: gy + 0.1, bz: z, w: 0.04, r: 5, g: 3.6, b: 1.9, life: 0.09 });
      if (car) this.pierce(car, x, z, ux, uz, s);
    }
    if (air) F.shock(x, y, z, s * 2, 0.26, 0.8, null, false);
    else hit();
    if (s > 0.55) F.light(x, (air ? y : gy) + 0.9, z, 22 * s, [1, 0.55, 0.22], 6 * s, 0.3);
    this.shakeAt(x, z, s * 0.13, ux * 0.5, uz * 0.5);
    A.play(s > 0.9 ? 'explosion2' : 'explosion1', x, z, Math.min(1, 0.5 + s * 0.35), R(0.93, 1.07));
  }
  /** charge creuse dans un toit : plaques de surblindage arrachées, puis feu et fumée brefs : l'engin reste visible */
  pierce(e, x, z, ux, uz, s) {
    const F = this.fx,
      r = e.E.r,
      y = (e.ry ?? this.floor(x, z)) + 0.2 + r * 0.45,
      lost = 1 - Math.max(0, Math.min(1, e.hp / (e.max || e.hp || 1))),
      n = Math.round((5 + r * 7) * F.k);
    for (let i = 0; i < n; i++) {
      const a = R(0, 6.28),
        v = R(0.8, 2.8);
      // tôles : larges, sombres, elles tournoient et restent un moment au sol
      F.clods.put(
        x,
        y,
        z,
        Math.cos(a) * v + ux,
        R(2.2, 5),
        Math.sin(a) * v + uz,
        R(2.2, 4),
        R(0.022, 0.055),
        0.12,
        0.125,
        0.1,
        8.5,
        0.2,
        0,
        F.h(x, z)
      );
      if (i % 3 === 0) F.shard(x, y, z, Math.cos(a) * v * 1.2, R(2, 4.4), Math.sin(a) * v * 1.2, R(0.02, 0.034), F.h(x, z));
    }
    if (e.dead) return;
    this.holes.push({
      e,
      x: x - (e.rx ?? x),
      y: y - (e.ry ?? 0),
      z: z - (e.rz ?? z),
      t: 0,
      s: 0.09,
      fire: 0.7 + 0.5 * lost,
      T: 1.1 + 0.4 * lost,
      c: 0.12 - 0.07 * lost
    });
    if (this.holes.length > 14) this.holes.shift();
  }
  /** obus tendu de canon : flèche qui transperce, charge qui étincelle sur le blindage, ou obus explosif */
  shellHit(ev, p, b, ux, uz, gy, wet) {
    const F = this.fx,
      A = this.audio,
      e = p && p.e,
      { x, z } = ev,
      on = e && Math.hypot((e.rx ?? e.x) - x, (e.rz ?? e.z) - z) < 0.5 + e.E.r,
      metal = on && !e.E.soldier,
      y = on ? (e.ry ?? gy) + (metal ? 0.14 + e.E.r * 0.3 : 0.2) : gy + 0.04;
    const dart = b === 'A',
      rap = b === 'B',
      k = dart ? 1.35 : rap ? 0.75 : 1;
    if (metal) {
      F.blink(x, y, z, 0.62 * k);
      F.glow.add({ x, y, z, s0: 0.45 * k, s1: 0.2, life: 0.12, r: 2, g: 1.05, b: 0.4, fout: 0.9 });
      // gerbe rejetée vers le tireur, puis jet qui ressort de l'autre côté
      F.sparks(
        Math.round(14 * k * F.k),
        x - ux * 0.15,
        y,
        z - uz * 0.15,
        -ux * 0.7,
        0.55,
        -uz * 0.7,
        0.75,
        2,
        7,
        0.5,
        0.011,
        [6.4, 3.8, 1.5],
        8,
        0.04
      );
      F.sparks(
        Math.round((dart ? 26 : 9) * F.k),
        x + ux * 0.2,
        y,
        z + uz * 0.2,
        ux,
        0.22,
        uz,
        dart ? 0.3 : 0.5,
        4,
        dart ? 12 : 8,
        0.42,
        0.012,
        [6.2, 3, 0.9],
        7,
        0.045
      );
      F.jet(dart ? 7 : 4, x + ux * 0.2, y, z + uz * 0.2, ux, 0.25, uz, 0.3, 1.5, 4.5, 0.08, 0.55, 1.2, [0.22, 0.21, 0.2], 0.55);
      F.jet(3, x, gy + 0.08, z, -ux * 0.4, 0.05, -uz * 0.4, 0.9, 1, 2.6, 0.1, 0.5, 1.2, F.soil, 0.42); // la poussière du blindage et du sol saute
      for (let i = 0; i < (dart ? 5 : 2); i++)
        F.shard(x + ux * 0.15, y + 0.1, z + uz * 0.15, ux * R(1, 3.4) + R(-1, 1), R(2, 4), uz * R(1, 3.4) + R(-1, 1), R(0.022, 0.036), gy);
      if (!dart) F.explosion(x, y - 0.08, z, rap ? 0.5 : 0.46, { kind: 'he', nodec: true, quiet: true });
      this.holes.push({ e, x: x - (e.rx ?? e.x), y: y - (e.ry ?? gy), z: z - (e.rz ?? e.z), t: 0, s: 0.06 * k });
      if (this.holes.length > 14) this.holes.shift();
      A.play('impact_metal', x, z, 0.9, dart ? 0.75 : 0.9);
    } else {
      // obus explosif dans l'infanterie ou dans la route
      F.burst(x, z, dart ? POWER.shell120 : POWER.shell105 * (rap ? 0.86 : 1), { col: dart ? 7 : 0 });
      if (!wet) A.play('impact_dirt', x, z, 0.6);
    }
    F.light(x, gy + 0.7, z, 18 * k, [1, 0.62, 0.3], 4.6 * k, 0.2);
    this.quake(x, z, Math.max(ev.r || 0, FORCE.shell[1]), FORCE.shell[0] * (dart ? 1.3 : 1), 'shell');
    A.play('explosion1', x, z, metal ? 0.5 : 0.7, rap ? 1.05 : 1);
    this.shakeAt(x, z, dart ? 0.24 : rap ? 0.08 : 0.12, ux, uz);
    if (dart) this.stop(0.065);
  }
  /** impulsion électromagnétique : éclair blanc, onde rasante, puis tout l'électronique grille */
  emp(w, T = 3.5) {
    const F = this.fx,
      A = this.audio;
    this.flash(0.6);
    this.shake(0.3);
    // front bleuté discret, et surtout des éclairs qui courent au sol avec lui
    for (let i = 0; i < 2; i++)
      F.shockB.add({
        wait: i * 0.14,
        x: 5,
        y: this.ter.height(5, 9) + 0.22,
        z: 9,
        k: 1,
        s0: 1,
        s1: 16,
        life: 0.75 + i * 0.25,
        r: 0.2,
        g: 0.42,
        b: 1,
        a: 0.5 - i * 0.24,
        fout: 0.6
      });
    this.dark = T; // l'éclairage de la carte saute
    for (let i = 0; i < 12; i++)
      this.later(0.02 + i * 0.045, () => {
        if (!this.world) return;
        const f = Math.min(1, (0.02 + i * 0.045) / 0.75),
          r = 0.7 * (1 + 15 * (1 - (1 - f) * (1 - f))),
          n = 5 + i,
          o = R(0, 6.28);
        for (let k = 0; k < n; k++) {
          // tronçon d'éclair couché sur le front, avec une branche vers l'intérieur
          const a = o + ((k + R(-0.3, 0.3)) / n) * 6.28,
            w = R(0.6, 1.6) / Math.max(1, r);
          let p = null;
          for (let q = 0; q <= 8; q++) {
            const b = a + (q / 8 - 0.5 + R(-0.05, 0.05)) * w,
              l = r + R(-0.13, 0.13),
              x = 5 + Math.cos(b) * l,
              z = 9 + Math.sin(b) * l,
              c = [x, F.h(x, z) + R(0.05, 0.22), z];
            if (p && x > -2 && x < 12) F.beam(p, c, R(0.004, 0.011), [1.8, 3.4, 7.5], 0.12);
            p = c;
          }
        }
        F.glow.add({ x: 5 + Math.cos(o) * r, y: 0.5, z: 9 + Math.sin(o) * r, s0: 1.6, s1: 0.6, life: 0.12, r: 0.5, g: 0.9, b: 2.2, fout: 0.9 });
      });
    F.glow.add({ x: 5, y: 5, z: 9, s0: 7, s1: 4, life: 0.22, r: 0.42, g: 0.58, b: 0.95, fout: 0.95 });
    A.play('emp', undefined, undefined, 1);
    let men = 0,
      cars = 0;
    for (const e of w.enemies) {
      if (e.rx === undefined || e.dead) continue;
      const d = Math.hypot(e.rx - 5, e.rz - 9) * 0.05;
      if (e.E.soldier) {
        // radios et optiques claquent dans les mains d'un homme sur deux
        if (++men & 1 && men < 70)
          for (let i = 0; i < 2; i++)
            this.later(d + R(0, 0.12) + i * R(0.25, 1.1), () => {
              if (e.gone || !this.world) return;
              const y = (e.ry || 0) + R(0.24, 0.42);
              F.glow.add({ x: e.rx, y, z: e.rz, s0: 0.2, s1: 0.06, life: 0.07, r: 2, g: 2.8, b: 4.6 });
              F.sparks(5, e.rx, y, e.rz, 0, 0.6, 0, 1, 0.7, 2.4, 0.4, 0.01, i ? [5, 3.2, 1.4] : [3.4, 4.6, 7], 7, 0.03);
              F.puff(e.rx, y, e.rz, 0.3, 0.32, 0.4, 1.2, 0.5);
            });
        continue;
      }
      // engin en panne : arcs sur la caisse, gerbe au compartiment moteur, puis filet de fumée tant que dure la paralysie ; un sur trois prend feu
      const r = e.E.r,
        y = 0.16 + r * 0.32,
        burn = cars++ % 3 === 0 && !e.E.boss,
        n = Math.round(3 + T * 2.2);
      for (let i = 0; i < n; i++)
        this.later(d + (i < 3 ? i * R(0.08, 0.16) : 0.35 + ((i - 3 + R(0, 0.6)) / (n - 3)) * T), () => {
          if (e.dead || e.gone || !this.world) return;
          const a = Math.atan2(e.dx ?? 0, e.dz ?? 1),
            bx = e.rx - Math.sin(a) * r * 0.7,
            bz = e.rz - Math.cos(a) * r * 0.7,
            by = (e.ry || 0) + y;
          if (i < 4 || i % 3 === 0) this.arcs(e.rx, e.rz, 0.25 + r, i < 3 ? 3 : 1, by - 0.15);
          if (i < 4 || i % 2)
            F.sparks(i ? 5 : 14, bx, by + 0.05, bz, 0, 0.7, 0, 1, 0.8, 3, 0.45, 0.012, i < 3 ? [3.4, 4.6, 7] : [5, 3.2, 1.4], 7, 0.035);
          F.puff(bx, by + 0.1, bz, (i < 3 ? 0.55 : 0.35) + r * 0.4, i < 3 ? 0.3 : 0.1, 0.45, i < 3 ? 1.9 : 1.1, 0.8);
          if (burn && i > 1) for (let k = 0; k < 2; k++) F.flame(bx + R(-0.08, 0.08), by, bz + R(-0.08, 0.08), R(0.16, 0.26), 0, 0.45, 0, 0.6);
        });
    }
  }
  /** eau libre : ni route, ni pont, ni glace, ni lave */
  water(x, z) {
    const m = this.world && this.world.map;
    return (
      !!m &&
      m.water.length > 0 &&
      waterDist(m, x, z) < -0.05 &&
      m.pathDist(x, z) > 0.6 &&
      !this.deck(x, z) &&
      this.level.theme !== 'neige' &&
      this.level.theme !== 'volcan'
    );
  }
  /** tablier d'un pont au-dessus de l'eau */
  deck(x, z) {
    const m = this.ter && this.ter.map;
    return !!m && m.deck(x, z) !== null;
  }
  /** sol tel que le voient les effets : le relief, ou le tablier du pont posé dessus */
  floor(x, z) {
    const h = this.ter.height(x, z),
      m = this.ter.map;
    if (!m || !m.water.length) return h;
    const d = m.deck(x, z);
    return d !== null && d > h ? d : h;
  }
  /**
   * Zone de la frappe id sous le doigt, tracée au sol dans l'axe que la simulation suivra ; null l'efface.
   * Appelée par l'interface pendant la visée, autant de fois que le doigt bouge.
   */
  aimZone(id, x = 5, z = 9) {
    if (!this.zone || !this.world) return;
    const q = id ? zoneOf(this.world, id, x, z) : null;
    if (q) this.zone.zone(q);
    this.zone.alpha(q ? 0.85 : 0);
  }
  arcs(x, z, r, n, y = 0.3) {
    const N = r > 1 ? 7 : 4; // éclairs ramifiés, d'autant plus fins qu'ils s'éloignent
    for (let i = 0; i < n; i++) {
      let ax = x,
        ay = y + 0.3,
        az = z,
        a = R(0, 6.28);
      const l = r * R(0.6, 1);
      for (let k = 1; k <= N; k++) {
        a += R(-0.3, 0.3);
        const q = (l * k) / N,
          bx = x + Math.cos(a) * q,
          bz = z + Math.sin(a) * q,
          by = Math.max(this.ter.height(bx, bz) + 0.05, y + R(-0.22, 0.22));
        this.fx.beam([ax, ay, az], [bx, by, bz], 0.011 - (0.007 * k) / N, [1.9, 3.3, 6.8], 0.15);
        ax = bx;
        ay = by;
        az = bz;
      }
    }
  }
  later(t, f) {
    this.vis.push({ t, f });
  }
  /** actions différées et métal encore incandescent sur les blindages percés */
  stepVis(dt) {
    let n = 0;
    const L = this.vis,
      N = L.length;
    for (let i = 0; i < N; i++) {
      const q = L[i];
      q.t -= dt;
      if (q.t <= 0) q.f();
      else L[n++] = q;
    }
    for (let i = N; i < L.length; i++) L[n++] = L[i]; // ajoutées pendant la boucle
    L.length = n;
    n = 0;
    for (const h of this.holes) {
      h.t += dt;
      const e = h.e;
      if (h.t > (h.T || 2.6) || e.dead || e.gone || e.rx === undefined) continue;
      this.holes[n++] = h;
      if (dt <= 0) continue;
      const f = 1 - h.t / (h.T || 2.6);
      if (h.fire) {
        const q = h.fire * Math.min(1, f * 1.8);
        if (Math.random() < dt * 34 * q)
          this.fx.flame(
            e.rx + h.x + R(-0.07, 0.07),
            e.ry + h.y - 0.05,
            e.rz + h.z + R(-0.07, 0.07),
            R(0.14, 0.26) * (0.6 + 0.4 * q),
            0,
            0.5,
            0,
            0.55
          );
        if (Math.random() < dt * 11 * q) this.fx.puff(e.rx + h.x, e.ry + h.y + 0.12, e.rz + h.z, R(0.35, 0.6), h.c, 0.5, 1, 0.95);
      }
      this.fx.glow.add({
        x: e.rx + h.x,
        y: e.ry + h.y,
        z: e.rz + h.z,
        s0: h.s * (1 + f),
        one: 1,
        r: 3 * f,
        g: 1.2 * f * f,
        b: 0.28 * f * f
      });
      if (Math.random() < dt * 9 * f) this.fx.puff(e.rx + h.x, e.ry + h.y + 0.04, e.rz + h.z, 0.22, 0.12, 0.45, 0.9, 0.5);
    }
    this.holes.length = n;
  }

  // ---------------------------------------------------- boucle
  get over() {
    const s = this.world && this.world.state;
    return s === 'won' || s === 'lost';
  }
  /** dt : temps réel écoulé ; k : vitesse de jeu (0 = pause) */
  frame(dt, k) {
    const w = this.world;
    if (!w) return;
    // partie finie : tout reprend la vitesse réelle, pour que les dernières bombes, leurs avions et leurs explosions restent ensemble
    let s = Math.min(dt, 0.1) * (this.over && k > 0 ? 1 : k);
    // pause d'impact : quelques images presque figées sur les très gros coups
    if (this.lag > 0) this.lag -= dt;
    else if (this.hold > 0) {
      this.hold -= dt;
      s *= 0.1;
    }
    // la surexposition retombe plus vite que le moteur ne le fait seul : deux images au plus
    const fl = this.e.mOut.uniforms.flash;
    if (fl.value > 0) fl.value *= Math.exp(-dt * 16);
    this.calm = Math.max(0, this.calm - dt);
    this.popTok = Math.min(4, this.popTok + dt * 6);
    this.t += dt;
    this.acc += s;
    let g = 0;
    while (this.acc >= DT && g++ < 12) {
      this.acc -= DT;
      w.step(DT);
      if (w.events.length) {
        const L = w.events.splice(0);
        for (const e of L) this.handle(e);
      }
      if (!this.world) return;
    }
    if (g >= 12) this.acc = 0;
    if (w.events.length) {
      const L = w.events.splice(0);
      for (const e of L) this.handle(e);
      if (!this.world) return;
    }
    const a = this.acc / DT,
      F = this.fx,
      over = this.over;
    this.units.pt = this.demo || this.e._free ? 0 : this.e.taille(this.e.cur.dist);
    this.units.sync(w, over ? 1 : a, s, dt);
    if (over) {
      // plus de flammes, de faisceaux ni de missiles suspendus derrière l'écran de résultat
      for (const t of w.towers) t.active = false;
      w.proj.length = 0;
    }
    this.mun.begin();
    this.aim.mesh.visible = false;
    this.guns.sync(w, a, s);
    this.fly.sync(over ? 1 : a, s);
    this.air.step(s, w);
    this.front.step(s, w, this.e.cur);
    this.stepVis(s);
    this.mun.step(s);
    this.mun.end();
    this.hqFx(s);
    this.kickCam(dt);
    // caméra de l'image à venir : oriente les flammes et règle l'épaisseur minimale des traits
    const cam = this.e.cam;
    cam.updateMatrixWorld();
    const at = this.e._free || this.e.cur;
    F.view(cam, this.e.h || 800, at.dist < (this.e.fitDist || 0) * 0.7 ? at.dist : 0);
    F.update(s);
    if (this.lampDirty) this.setLamps();
    if (this.dark > 0) {
      this.dark -= s;
      if (this.lamps) this.lamps.visible = this.dark <= 0 || (this.dark < 0.7 && Math.sin(this.dark * 47) + Math.sin(this.dark * 31) > 0.5);
    }
    this.signaler(dt);
    eclats.step(s);
    wind.uTime.value = this.t;
    if (this.ter.water) this.ter.water.material.userData.u.uTime.value = this.t;
    this.wx.update(dt * (k > 1 ? 1.4 : 1), this.e.cur, this.e.d, this.sce.pres);
    for (const t of w.towers)
      if (t.active && k > 0) {
        if (t.s.kind === 'beam') this.audio.loop('laser_loop', t.id, t.x, t.z, 0.5);
        else if (t.s.kind === 'flame') this.audio.loop('flame_loop', t.id, t.x, t.z, 0.6);
      }
    if (k > 0 && !over) {
      if (!this.demo && this.audio.battle) this.audio.battle(w.enemies, this.sol);
      let heli = null,
        drone = null,
        veh = null;
      for (const e of w.enemies) {
        if (e.E.soldier) continue;
        if (e.type === 'heli' || e.type === 'boss_heli') heli = e;
        else if (e.type === 'drone') drone = drone || e;
        else if (!e.E.fly && (!veh || e.E.r > veh.E.r)) veh = e;
      }
      if (heli) {
        this.audio.loop('heli_loop', 0, heli.x, heli.z, 0.4);
        this.sce.wash(heli.x, heli.z, heli.E.boss ? 3 : 2.3);
      }
      if (drone) this.audio.loop('drone_loop', 0, drone.x, drone.z, 0.22);
      if (veh) this.audio.loop('engine_loop', 0, veh.x, veh.z, 0.28);
      if (veh && veh.E.cls === 'heavy') this.audio.loop('tracks_loop', 0, veh.x, veh.z, 0.22);
    }
  }
  hqFx(dt) {
    const w = this.world,
      f = w.lives / w.maxLives;
    if (f > 0.6 || dt <= 0) return;
    const h = w.map.hq,
      y = this.ter.height(h.x, h.z);
    if (Math.random() < dt * (f < 0.3 ? 14 : 7)) this.fx.puff(h.x + R(-0.5, 0.5), y + 0.7, h.z + R(-0.5, 0.5), 0.5, 0.1, 0.4, 1.6, 0.7);
    if (f < 0.35 && Math.random() < dt * 16) this.fx.flame(h.x + R(-0.5, 0.5), y + 0.5, h.z + R(-0.5, 0.5), 0.24, 0, 0.7, 0, 0.5);
  }
}
