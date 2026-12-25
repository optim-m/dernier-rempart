// Scène d'un niveau : relie la simulation au rendu (évènements -> effets et sons, projectiles, pouvoirs, QG, météo).
import * as THREE from '../../vendor/three.min.js';
import { World, DT } from '../sim/world.js';
import { skinOf, TIMES, weatherFor } from '../data/themes.js';
import { ENEMIES } from '../data/enemies.js';
import { TOWER_ORDER, TRAP_ORDER } from '../data/towers.js';
import { buildTerrain } from './terrain.js';
import { planScenery, Scenery } from './scenery.js';
import { Units } from './units.js';
import { Guns } from './guns.js';
import { FX } from './fx.js';
import { Weather } from './weather.js';
import { Ordnance, Flights, Air } from './ordnance.js';
import { tryModel, assembly, wind, retain, S } from './models.js';
import { waterDist } from '../sim/map.js';

const R = (a, b) => a + Math.random() * (b - a),
  D = new THREE.Object3D();
/** armes dont le coup fatal fait sauter un véhicule sur-le-champ */
const BLAST = /cannon|rail|missile|javelin|mortar|mlrs|mine|strike|cruise|a10|ac130|drone/;

/** cercle discret posé au sol sous l'AC-130 : trait fin en pointillé qui suit le relief */
class Aim {
  constructor(h) {
    const N = 120,
      g = new THREE.BufferGeometry(),
      ix = [],
      u = new Float32Array(N * 4);
    this.h = h;
    this.N = N;
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 6), 3));
    for (let i = 0; i < N; i++) {
      const a = i * 2,
        b = ((i + 1) % N) * 2;
      u.set([i, -1, i, 1], i * 4);
      ix.push(a, a + 1, b + 1, a, b + 1, b);
    }
    g.setAttribute('u', new THREE.BufferAttribute(u, 2));
    g.setIndex(ix);
    this.m = new THREE.ShaderMaterial({
      uniforms: { a: { value: 0 }, t: { value: 0 } },
      transparent: true,
      depthWrite: false,
      depthTest: false,
      side: THREE.DoubleSide,
      vertexShader: 'attribute vec2 u; varying vec2 q; void main(){ q = u; gl_Position = projectionMatrix * viewMatrix * vec4( position, 1. ); }',
      fragmentShader:
        'uniform float a, t; varying vec2 q; void main(){ float d = step( .42, fract( q.x / 5. + t * .35 ) ), e = 1. - abs( q.y ); gl_FragColor = vec4( .95, .93, .86, a * d * smoothstep( 0., .5, e ) * .55 ); }'
    });
    this.mesh = new THREE.Mesh(g, this.m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
    this.mesh.visible = false;
  }
  show(x, z, r, a) {
    const m = this.mesh;
    m.visible = a > 0.01;
    this.m.uniforms.a.value = a;
    if (this.k === x + '|' + z) return;
    this.k = x + '|' + z;
    const p = m.geometry.attributes.position;
    for (let i = 0; i < this.N; i++)
      for (let j = 0; j < 2; j++) {
        const q = (i / this.N) * 6.283185,
          d = r + (j ? 0.03 : -0.03),
          px = x + Math.cos(q) * d,
          pz = z + Math.sin(q) * d;
        p.setXYZ(i * 2 + j, px, Math.max(-0.05, this.h(px, pz)) + 0.06, pz);
      }
    p.needsUpdate = true;
  }
  dispose() {
    this.mesh.geometry.dispose();
    this.m.dispose();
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
    this.vis = [];
    this.holes = []; // trous incandescents laissés dans le blindage
    this.hold = this.calm = this.lag = 0; // pause d'impact en cours, délai avant la suivante, et retard de son début
    this.tired = 0; // lassitude de la secousse : elle s'atténue quand les coups s'enchaînent
    this.kx = this.kz = this.kd = this.jit = 0;
    this.t = 0;
    this.shakeOn = true;
    this.lights = [0, 1].map(() => {
      const l = new THREE.PointLight(0xffa050, 0, 7, 1.6);
      l.userData = { t: 0, life: 1, i: 0 };
      this.scene.add(l);
      return l;
    });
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
    if (!this.fx || this.fx.k !== q.fx) {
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
    const F = this.fx;
    F.light = (...a) => this.light(...a);
    F.cam = e.cur;
    const plan = planScenery(map, theme, q.scenery);
    const g = (this.root = new THREE.Group());
    this.scene.add(g);
    await e.setTime(tm);
    alive();
    const ter = await buildTerrain(map, theme, tm);
    if (this.tok !== tok) ter.dispose();
    alive();
    this.ter = ter;
    g.add(ter.group);
    step();
    F.ground(ter.height);
    F.dustC = T.dust.map(c => c * (tm.night ? 0.45 : 1));
    F.soil = T.dust;
    // fumées et terre reçoivent la lumière du moment
    const nu = tm.night || 0,
      sun = new THREE.Color(tm.sun).lerp(new THREE.Color(1, 1, 1), 0.55),
      lum = (0.62 + 0.1 * Math.min(3.8, tm.si)) * (1 - 0.66 * Math.min(1, nu));
    F.ambient(sun.r * lum, sun.g * lum, sun.b * lum);
    F.water = (x, z) => this.water(x, z);
    const sc = (this.sce = new Scenery()),
      units = (this.units = new Units(F, ter.height)),
      guns = (this.guns = new Guns(F, ter.height)),
      mun = (this.mun = guns.mun = new Ordnance(ter.height)),
      air = (this.air = new Air(this));
    this.fly = new Flights(this);
    this.aim = new Aim(ter.height);
    retain([...new Set(plan.map(p => p.t)), ...types, ...Guns.files(tows), 'mg', 'hq', 'jet', 'a10', 'ac130', 'ordnance', T.grass?.type]);
    g.add(sc.group, this.units.group, this.guns.group, mun.group, air.group, this.aim.mesh);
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
      (x, z, nom, vol = d) =>
        this.audio.play(nom, x, z, vol);
    units.onShot = snd(0.35);
    units.veh.onShot = snd(0.5);
    if (units.veh.solo !== undefined) units.veh.solo = true;
    this.guns.setMap(map);
    units.veh.onCrash = w => {
      const B = w.e.E.boss;
      this.audio.play(B ? 'explosion_big' : 'explosion2', w.x, w.z, B ? 1 : 0.8);
      this.shakeAt(w.x, w.z, B ? 0.9 : 0.12 + w.e.E.r * 0.3);
      if (B) {
        this.flash(0.55);
        this.stop(0.09, true);
      }
    };
    await Promise.all([
      sc.build(map, theme, plan, ter.height, q).then(step),
      units.load(types, T.enemy, T.snow || 0, step),
      guns.load(tows, T.snow || 0, step),
      this.loadHQ(g, map, level, T.snow || 0, ter.height).then(step),
      Promise.all([air.load(), mun.load()]).then(step)
    ]);
    alive();
    this.wx = new Weather(weatherFor(theme, level.time), q.fx);
    g.add(this.wx.group);
    wind.uWind.value = level.time === 'tempete' ? 3 : 1;
    this.makeRoute(map, ter.height);
    if (tm.night) this.makeLamps(map, plan, ter.height, tm.night);
    units.gore = this.gore !== false;
    this.world = guns.world = world;
    this.level = level;
    this.acc = this.hold = this.lag = this.calm = this.tired = this.kx = this.kz = this.kd = this.jit = 0;
    this.lastLives = world.lives;
    for (const t of world.towers) {
      this.guns.add(t);
      sc.setTile(t.c, t.r, false);
    }
    world.events.length = 0;
    this.lampDirty = true;
    this.amb = weatherFor(theme, level.time) === 'rain' ? 'rain_loop' : T.amb;
    await e.setTime(tm);
    alive();
    e.home && e.reset();
    try {
      await this.warm(alive);
    } finally {
      if (this.tok === tok) this.warming = false;
    }
    alive();
    // partie reprise : les engins des pouvoirs déjà lancés sont encore en l'air
    for (const g of world.gunships) this.orbit(g, e.goal.az);
    for (const b of world.strikes) if (b.kind === 'cruise') this.tomahawk(b.x, b.z, 1.9, e.goal.az, Math.max(0, 1.9 - b.t));
    step();
    return world;
  }
  /**
   * Prépare tout ce qui servira plus tard (ennemis, tirs, explosions, tours pas encore posées) derrière l'écran
   * de chargement : compilation des shaders et envoi des textures. Sans cela, l'image se fige à chaque nouveauté.
   */
  async warm(alive) {
    const e = this.e,
      r = e.r,
      tex = new Set(),
      hid = [],
      pause = ms => new Promise(ok => setTimeout(ok, ms)),
      grab = m => {
        if (!m) return;
        for (const q of [].concat(m)) {
          for (const k in q) if (q[k]?.isTexture) tex.add(q[k]);
          for (const u of [q.uniforms, q.userData.u]) for (const k in u || {}) if (u[k].value?.isTexture) tex.add(u[k].value);
        }
      };
    this.warming = true;
    this.scene.traverse(o => {
      if (o.isLight) return;
      grab(o.material);
      grab(o.customDepthMaterial);
      if (!o.visible || (o.isInstancedMesh && !o.count)) {
        hid.push([o, o.visible, o.count]);
        o.visible = true;
        if (o.isInstancedMesh && !o.count) o.count = 1;
      }
    });
    for (const n in this.guns.models) grab(this.guns.models[n].mat);
    try {
      for (const t of tex) {
        if (t.image && !t.isRenderTargetTexture) r.initTexture(t);
        await pause(0);
        alive();
      }
      e.still = 0;
      r.setRenderTarget(e.rt);
      const done = r.compileAsync ? r.compileAsync(this.scene, e.cam) : null;
      r.setRenderTarget(null);
      if (done) await Promise.race([done, pause(6000)]);
      alive();
      e.render(); // variantes d'ombre et de post-traitement
      r.setRenderTarget(null);
      r.clear();
    } catch (x) {
      if (x.message === 'annulé') throw x;
      console.warn('préchauffage', x.message);
    } finally {
      for (const [o, v, n] of hid) {
        o.visible = v;
        if (o.isInstancedMesh) o.count = n;
      }
      e.still = 0;
    }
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
      this.guns && this.guns.clear();
      this.units && this.units.dispose();
      this.sce && this.sce.dispose();
      this.ter && this.ter.dispose();
      this.wx && this.wx.dispose();
      this.mun && this.mun.dispose();
      this.air && this.air.clear();
      this.aim && this.aim.dispose();
      for (const o of [this.route, this.lamps])
        if (o) {
          o.geometry.dispose();
          o.material.dispose();
          o.dispose();
        }
      this.root = null;
    }
    if (this.fx) this.fx.water = null;
    this.world = this.units = this.guns = this.sce = this.ter = this.wx = this.route = this.lamps = this.mun = this.air = this.fly = this.aim = null;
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
  makeRoute(map, h) {
    // chevrons animés le long du chemin tant qu'aucune vague n'est en cours
    const g = new THREE.BufferGeometry();
    g.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array([-0.17, 0, -0.1, 0, 0, 0.07, 0, 0, -0.03, -0.17, 0, -0.2, 0.17, 0, -0.1, 0.17, 0, -0.2]), 3)
    );
    g.setIndex([0, 1, 2, 0, 2, 3, 1, 4, 2, 4, 5, 2]);
    const n = 26 * map.paths.length,
      m = new THREE.MeshBasicMaterial({
        color: new THREE.Color(2.6, 0.1, 0.02),
        transparent: true,
        opacity: 0.8,
        depthWrite: false,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -3
      });
    this.route = new THREE.InstancedMesh(g, m, n);
    this.route.frustumCulled = false;
    this.route.renderOrder = 3;
    this.route.userData = { map, h, a: 0 };
    this.root.add(this.route);
  }
  stepRoute(dt) {
    const r = this.route;
    if (!r) return;
    const w = this.world,
      show = !this.demo && w.state !== 'won' && w.state !== 'lost' && !w.spawn.length && !w.enemies.length,
      u = r.userData;
    u.a += ((show ? 0.8 : 0) - u.a) * Math.min(1, dt * 4);
    r.visible = u.a > 0.02;
    if (!r.visible) return;
    r.material.opacity = u.a;
    let i = 0;
    const o = {};
    for (const p of u.map.paths) {
      const L = p.length - 1.2,
        N = 26,
        gap = L / N;
      for (let k = 0; k < N; k++) {
        const s = (k * gap + this.t * 0.8) % L;
        p.at(s, 0, o);
        const f = p.hid.some(q => s > q[0] && s < q[1]) ? 0 : Math.min(1, s / 2, (L - s) / 1.2); // rien au-dessus des tunnels
        D.position.set(o.x, u.h.low(o.x, o.z) + 0.035, o.z);
        D.rotation.set(0, Math.atan2(o.dx, o.dz), 0);
        D.scale.setScalar(Math.max(0.01, f));
        D.updateMatrix();
        r.setMatrixAt(i++, D.matrix);
      }
    }
    r.instanceMatrix.needsUpdate = true;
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
  light(x, y, z, i, c, r = 6, life = 0.35) {
    const l = this.lights.reduce((a, b) => (a.userData.t / a.userData.life > b.userData.t / b.userData.life ? a : b));
    l.position.set(x, y, z);
    l.color.setRGB(c[0], c[1], c[2]);
    l.distance = r;
    Object.assign(l.userData, { t: 0, life, i });
    l.intensity = i;
  }
  /** secousse générale (0 à 1,4) */
  shake(k) {
    if (this.shakeOn && !this.demo) this.e.shake = Math.min(1.4, Math.max(this.e.shake, k));
  }
  /**
   * Secousse située : s'atténue avec la distance au regard et avec la fréquence des coups ; (dx,dz) : sens de la poussée.
   * La caméra est poussée d'un coup sec (kx,kz), avance un peu (kd) et tremble (jit) ; le moteur la ramène en douceur.
   */
  shakeAt(x, z, k, dx = 0, dz = 0) {
    if (!this.shakeOn || this.demo) return;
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
    const e = this.e,
      c = e.cur;
    this.tired = Math.max(0, this.tired - dt * (0.6 + this.tired * 0.5));
    if (this.kx || this.kz || this.kd || this.jit > 0.002) {
      const j = this.jit * c.dist * 0.0035;
      c.x += this.kx + R(-1, 1) * j;
      c.z += this.kz + R(-1, 1) * j;
      c.dist *= 1 - this.kd;
      this.kx = this.kz = this.kd = 0;
      this.jit = this.jit > 0.002 ? this.jit * Math.exp(-dt * 7) : 0;
    }
    e.place(e.free || c);
  }
  /** surexposition brève */
  flash(k) {
    const u = this.e.mOut.uniforms.flash;
    u.value = Math.max(u.value, k);
  }
  /** pause d'impact ; grand : prioritaire (boss, missile balistique), sinon une au plus toutes les 5 s */
  stop(t, grand) {
    if (this.demo || (this.calm > 0 && !(grand && this.calm < 4))) return;
    this.hold = t;
    this.lag = grand ? 0.1 : 0.06; // l'éclair passe d'abord : c'est la boule de feu qui se fige, pas l'écran blanc
    this.calm = 5;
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
        this.sce.setTile(ev.tower.c, ev.tower.r, true);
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
        F.explosion(x, H(x, z), z, 0.85, { kind: 'he', col: 1.2 });
        F.impact(x, z, 0.95, undefined, true);
        F.light(x, H(x, z) + 0.7, z, 20, [1, 0.55, 0.2], 5, 0.35);
        A.play('mine', x, z, 0.9);
        this.shakeAt(x, z, 0.14);
        break;
      }
      case 'aps': {
        // protection active : le projectile est détruit en l'air tout près du blindé
        const e = ev.e,
          x = e.rx ?? e.x,
          z = e.rz ?? e.z,
          y = (e.ry ?? 0) + 0.45,
          a = Math.atan2(ev.x - x, ev.z - z),
          sx = Math.sin(a),
          sz = Math.cos(a);
        F.muzzle(x + sx * 0.4, y, z + sz * 0.4, 0.36, a, [4.4, 3.8, 3], { kind: 'gun' });
        F.explosion(x + sx * 0.75, y + 0.12, z + sz * 0.75, 0.36, { air: true, kind: 'he' });
        F.sparks(16, x + sx * 0.4, y, z + sz * 0.4, sx, 0.3, sz, 0.7, 2, 6, 0.4, 0.014, [6, 5, 4], 6, 0.04);
        A.play('impact_metal', x, z, 0.8);
        break;
      }
      case 'shieldbreak': {
        const e = ev.e,
          x = e.rx ?? e.x,
          z = e.rz ?? e.z,
          y = (e.ry ?? 0) + 0.35;
        F.sparks(16, x, y, z, 0, 0.6, 0, 1, 1, 3.4, 0.6, 0.014, [3, 4, 6.5], 7, 0.035);
        F.glow.add({ x, y, z, s0: 0.9, s1: 0.3, life: 0.16, r: 1.6, g: 2.4, b: 3.8 });
        break;
      }
      case 'pulse': {
        const t = ev.tower,
          y = H(t.x, t.z);
        F.shockB.add({ x: t.x, y: y + 0.12, z: t.z, k: 1, s0: 0.3, s1: ev.r * 1.1, life: 0.5, r: 1.1, g: 1.7, b: 2.9, fout: 0.5 });
        F.glow.add({ x: t.x, y: y + 0.9, z: t.z, s0: 1.5, s1: 0.3, life: 0.26, r: 2, g: 2.8, b: 4.4 });
        F.light(t.x, y + 1.2, t.z, 16, [0.6, 0.78, 1], 6, 0.35);
        A.play('emp', t.x, t.z, 0.45);
        this.arcs(t.x, t.z, ev.r, 7, y + 0.3);
        F.ring(t.x, t.z, ev.r * 0.7, 12, undefined, 0.3);
        break;
      }
      case 'emp':
        this.emp(w);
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
          y = (e.ry ?? 0) + (e.E.fly ? 0 : 0.7),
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
        this.e.mOut.uniforms.dmg.value = 1;
        this.shake(0.35 + ev.n * 0.05);
        F.explosion(x, H(x, z) + 0.2, z, 0.55 + ev.n * 0.06, { air: ev.e.E.fly });
        if (this.t - (this.sirT ?? -9) > 7) {
          this.sirT = this.t;
          A.play('siren', undefined, undefined, 0.45);
        }
        A.play('error', undefined, undefined, 0.6);
        A.play('explosion1', h.x, h.z, 0.7);
        break;
      }
      case 'lost': {
        const h = w.map.hq,
          y = H(h.x, h.z);
        for (let i = 0; i < 9; i++)
          this.later(i * 0.17, () => {
            F.explosion(h.x + R(-0.8, 0.8), y + R(0.1, 0.7), h.z + R(-0.8, 0.8), R(0.9, 1.6), { col: 4 });
            F.light(h.x, y + 1, h.z, 34, [1, 0.5, 0.2], 9, 0.3);
            this.shake(0.7);
            A.play(i % 3 ? 'explosion2' : 'explosion_big', h.x, h.z, 0.9);
          });
        break;
      }
    }
    const f = this.on[ev.t];
    f && f(ev);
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
  /** mort d'un ennemi : les corps et les épaves sont l'affaire d'Units, ici restent la déflagration, le son et la caméra */
  kill(ev) {
    const F = this.fx,
      A = this.audio,
      e = ev.e,
      E = e.E;
    if (e.gone) return;
    this.units.kill(e, ev);
    if (E.soldier) return;
    const x = e.rx ?? e.x,
      z = e.rz ?? e.z,
      y = e.ry ?? this.ter.height(x, z),
      solo = this.units.veh.solo,
      big = BLAST.test(ev.w || '') || ev.dt === 'he' || ev.dt === 'ap';
    if (!solo) {
      // l'épave a ses propres détonations : la première n'est forte que sous un gros calibre
      const s = E.fly ? 0.4 + E.r * 0.85 : (0.5 + E.r * 1.3) * (big ? 1 : 0.6);
      F.explosion(x, E.fly ? y : y + 0.1, z, s, { air: E.fly, kind: big ? undefined : 'fuel' });
      if (!E.fly) F.light(x, y + 0.8, z, 26 * s, [1, 0.55, 0.2], 7 * s, 0.5);
    }
    if (E.boss) {
      this.shakeAt(x, z, 0.8);
      this.flash(0.5);
      this.stop(0.09, true);
      A.play('explosion_big', x, z, 1);
      return;
    }
    A.play(E.cls === 'heavy' ? 'explosion2' : 'explosion1', x, z, big ? 0.8 : 0.55);
    this.shakeAt(x, z, (E.cls === 'heavy' ? 0.2 : 0.09) * (big ? 1 : 0.5));
  }
  /** arrivée d'un projectile : l'effet dépend de l'arme, de sa branche et de ce qui est touché */
  boom(ev) {
    const F = this.fx,
      A = this.audio,
      { x, z, k } = ev,
      gy = this.ter.height(x, z),
      o = this.fly.hit(k, x, z),
      p = o && o.p,
      b = p ? p.src.branch : null,
      ty = p ? p.src.type : null,
      dx = o ? o.dx : 0,
      dz = o ? o.dz : 1,
      hq = Math.hypot(dx, dz) || 1,
      ux = dx / hq,
      uz = dz / hq,
      wet = this.water(x, z);
    if (k === 'shell') return this.shellHit(ev, p, b, ux, uz, gy, wet);
    if (k === 'gau8') {
      // obus de 30 mm : éclair sec, gerbe haute et étroite, éclats
      F.muz.add({
        x,
        y: gy + 0.12,
        z,
        s0: 0.56,
        s1: 0.38,
        life: 0.055,
        f0: 12 + ((Math.random() * 4) | 0),
        rot: R(0, 6),
        r: 3.4,
        g: 2.1,
        b: 0.95,
        fout: 0.7
      });
      F.glow.add({ x, y: gy + 0.15, z, s0: 0.62, s1: 0.3, life: 0.1, r: 1.7, g: 0.85, b: 0.28 });
      if (wet) F.splash(x, z, 0.5);
      else {
        F.impact(x, z, R(0.42, 0.72), undefined, Math.random() < 0.6);
        F.clod(4, x, z, 0.02, 3);
        if (Math.random() < 0.7) F.dust(x, z, 0.5, 1);
        if (Math.random() < 0.5 && F.dec) F.dec.add(x, z, R(0.22, 0.36), 0.8);
        if (Math.random() < 0.22 && F.cra) F.cra.add(x, z, R(0.16, 0.24), 0.9);
      }
      F.sparks(5, x, gy + 0.08, z, 0, 0.8, 0, 0.9, 1.5, 5, 0.4, 0.013, [7.5, 4.2, 1.5], 8, 0.04);
      if (Math.random() < 0.16)
        F.blast.add({
          x,
          y: gy,
          z,
          up: 0.42,
          s0: 0.42,
          s1: 0.6,
          life: 0.5,
          f0: 5,
          f1: 31,
          fl: Math.random() < 0.5,
          r: 1.2,
          g: 0.75,
          b: 0.4,
          r1: 1.3,
          g1: 1.2,
          b1: 1.1,
          fout: 0.2
        });
      this.shakeAt(x, z, 0.1);
      if (Math.random() < 0.3) A.play('impact_dirt', x, z, 0.5);
      return;
    }
    if (k === 'gun25') {
      F.muz.add({
        x,
        y: gy + 0.1,
        z,
        s0: 0.42,
        s1: 0.28,
        life: 0.06,
        f0: 12 + ((Math.random() * 4) | 0),
        rot: R(0, 6),
        r: 4.6,
        g: 3,
        b: 1.4,
        fout: 0.7
      });
      if (wet) F.splash(x, z, 0.35);
      else F.dirt(x, z, R(0.3, 0.46), 3);
      for (let i = 0; i < 2; i++) F.dirt(x + R(-0.24, 0.24), z + R(-0.24, 0.24), R(0.22, 0.34), 2, R(0.03, 0.09));
      F.sparks(4, x, gy + 0.08, z, 0, 0.8, 0, 0.9, 1, 4, 0.35, 0.011, [7, 3.8, 1.3], 8, 0.035);
      if (Math.random() < 0.2) A.play('impact_dirt', x, z, 0.35);
      return;
    }
    const big = k === 'tactical' || k === 'cruise';
    if (big) {
      const s = k === 'tactical' ? 2.15 : 1.95;
      if (wet) F.splash(x, z, s);
      F.mushroom(x, z, s);
      F.light(x, gy + 1.4, z, 90, [1, 0.62, 0.3], 18, 0.8);
      this.flash(0.85);
      this.shakeAt(x, z, 1.25, ux * 0.4, uz * 0.4);
      this.stop(0.09, true);
      A.play('explosion_big', x, z, 1);
      A.play('debris', x, z, 0.8);
      this.later(0.5, () => A.play('explosion_far', x, z, 0.6));
      return;
    }
    const y = ev.y === undefined ? gy : ev.y + (o ? o.gt : 0),
      air = k === 'missile' && y > gy + 0.75 && !(p && p.top) && !(p && p.drone);
    let s = 0.6,
      opt = {},
      vol = 0.7,
      shake = 0.06,
      snd = 'explosion1';
    if (k === 'missile') {
      const jav = ty === 'javelin',
        dr = ty === 'drone';
      s = jav ? (b === 'A' ? 1.2 : 0.74) : dr ? (b === 'A' ? 1.25 : 0.86) : b === 'A' ? 1.1 : b === 'B' ? 0.5 : 0.7;
      opt = { air, kind: jav || dr ? 'he' : undefined };
      shake = s * 0.13;
      if (jav || (dr && b === 'A')) {
        // charge creuse : jet de métal en fusion planté dans le toit
        F.sparks(Math.round(26 * F.k), x, gy + 0.35, z, ux * 0.3, 0.8, uz * 0.3, 0.9, 2, 7.5, 0.7, 0.016, [8, 4.4, 1.4], 7, 0.045);
        F.lines.add({ ax: x, ay: gy + 1.4, az: z, bx: x, by: gy + 0.1, bz: z, w: 0.07, r: 7, g: 5, b: 2.6, life: 0.14 });
      }
      if (air) F.shock(x, y, z, s * 2, 0.26, 0.8, [0.9, 0.8, 0.68], false);
      snd = s > 0.9 ? 'explosion2' : 'explosion1';
      vol = Math.min(1, 0.5 + s * 0.35);
    } else if (k === 'arty') {
      s = b === 'A' ? 1.45 : b === 'B' ? 0.85 : 1.12;
      opt = { kind: 'he', col: b === 'B' ? 0 : 2.8 };
      if (!wet) {
        // la terre monte plus haut que le feu
        F.impact(x, z, s * 1.25, undefined, true);
        F.impact(
          x + R(-0.2, 0.2),
          z + 0.12,
          s * 0.85,
          F.soil.map(c => c * 0.75),
          true,
          0.05
        );
        F.clod(Math.round(14 * s * F.dens()), x, z, 0.04, 5.2);
      }
      F.shock(x, gy + 0.08, z, s * 3.6, 0.42, 0.62);
      shake = s * 0.17;
      snd = 'explosion2';
      vol = 0.9;
      if (Math.random() < 0.5) A.play('debris', x, z, 0.45);
    } else if (k === 'rocket') {
      s = R(0.82, 1.08) * (b === 'A' ? 1.08 : 1);
      opt = { col: Math.random() < 0.4 ? 2.2 : 0 };
      shake = 0.13;
      snd = 'explosion2';
      vol = 0.8;
    } else if (k === 'bomb') {
      s = 1.5;
      opt = { col: 3 };
      F.impact(x, z, 1.5, undefined, true);
      F.shock(x, gy + 0.08, z, 4.6, 0.45, 0.7);
      shake = 0.36;
      this.flash(0.22);
      snd = Math.random() < 0.4 ? 'explosion_big' : 'explosion2';
      vol = 1;
    } else if (k === 'gun40') {
      s = 0.6;
      opt = { kind: 'he' };
      shake = 0.09;
    } else if (k === 'gun105') {
      s = 1.5;
      opt = { kind: 'he', col: 3 };
      F.impact(x, z, 1.35, undefined, true);
      F.shock(x, gy + 0.08, z, 4.2, 0.42, 0.7);
      this.flash(0.3);
      shake = 0.42;
      snd = 'explosion_big';
      vol = 1;
      this.stop(0.07);
    }
    F.explosion(x, air ? y : gy, z, s, opt);
    if (s > 0.55) F.light(x, (air ? y : gy) + 0.9, z, 22 * s, [1, 0.55, 0.22], 6 * s, 0.4);
    this.shakeAt(x, z, shake, ux * 0.5, uz * 0.5);
    A.play(snd, x, z, vol, R(0.93, 1.07));
  }
  /** obus tendu de canon : flèche qui transperce, charge qui étincelle sur le blindage, ou obus explosif */
  shellHit(ev, p, b, ux, uz, gy, wet) {
    const F = this.fx,
      A = this.audio,
      e = p && p.e,
      { x, z } = ev,
      on = e && Math.hypot((e.rx ?? e.x) - x, (e.rz ?? e.z) - z) < 0.5 + e.E.r,
      metal = on && !e.E.soldier,
      y = on ? (e.ry ?? gy) + (metal ? 0.12 + e.E.r * 0.3 : 0.2) : gy + 0.04;
    if (b === 'B') {
      F.explosion(x, gy, z, 0.68, { kind: 'he', col: 0 });
      F.light(x, gy + 0.7, z, 14, [1, 0.58, 0.25], 4.5, 0.25);
      this.shakeAt(x, z, 0.08, ux, uz);
      A.play('explosion1', x, z, 0.7, 1.05);
      return;
    }
    const dart = b === 'A',
      k = dart ? 1.35 : 1;
    F.blink(x, y, z, 0.72 * k);
    F.glow.add({ x, y, z, s0: 0.7 * k, s1: 0.25, life: 0.2, r: 2.6, g: 1.3, b: 0.45, fout: 0.9 });
    F.shock(x, y, z, 1.1 * k, 0.18, 0.7, [0.95, 0.85, 0.7], false);
    F.light(x, gy + 0.6, z, 20 * k, [1, 0.68, 0.36], 5, 0.25);
    if (metal) {
      // gerbe rejetée vers le tireur, puis jet qui ressort de l'autre côté
      F.sparks(Math.round(20 * k * F.k), x - ux * 0.15, y, z - uz * 0.15, -ux * 0.7, 0.55, -uz * 0.7, 0.75, 2, 7, 0.55, 0.016, [8, 5, 2], 8, 0.045);
      F.sparks(
        Math.round((dart ? 34 : 14) * F.k),
        x + ux * 0.2,
        y,
        z + uz * 0.2,
        ux,
        0.22,
        uz,
        dart ? 0.3 : 0.5,
        4,
        dart ? 12 : 8,
        0.5,
        0.017,
        [8, 4, 1.2],
        7,
        0.05
      );
      F.jet(dart ? 7 : 4, x + ux * 0.2, y, z + uz * 0.2, ux, 0.25, uz, 0.3, 1.5, 4.5, 0.08, 0.55, 1.2, [0.22, 0.21, 0.2], 0.55);
      for (let i = 0; i < (dart ? 4 : 2); i++)
        F.shard(x + ux * 0.15, y + 0.1, z + uz * 0.15, ux * R(1, 3.4) + R(-1, 1), R(2, 4), uz * R(1, 3.4) + R(-1, 1), R(0.045, 0.07), gy);
      if (!dart) F.explosion(x, y - 0.08, z, 0.42, { kind: 'he', nodec: true, quiet: true });
      this.holes.push({ e, x: x - (e.rx ?? e.x), y: y - (e.ry ?? gy), z: z - (e.rz ?? e.z), t: 0, s: 0.085 * k });
      if (this.holes.length > 14) this.holes.shift();
      A.play('impact_metal', x, z, 0.9, dart ? 0.75 : 0.9);
    } else {
      if (wet) F.splash(x, z, 0.8);
      else F.explosion(x, gy, z, dart ? 0.5 : 0.62, { kind: 'he', col: 0 });
      A.play('impact_dirt', x, z, 0.7);
    }
    A.play('explosion1', x, z, 0.5);
    this.shakeAt(x, z, dart ? 0.24 : 0.12, ux, uz);
    if (dart) this.stop(0.065);
  }
  /** impulsion électromagnétique : éclair blanc, onde rasante, puis tout l'électronique grille */
  emp(w) {
    const F = this.fx,
      A = this.audio;
    this.flash(0.8);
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
        a: 0.42 - i * 0.22,
        fout: 0.6
      });
    for (let i = 0; i < 12; i++)
      this.later(0.02 + i * 0.045, () => {
        if (!this.world) return;
        const f = Math.min(1, (0.02 + i * 0.045) / 0.75),
          r = 0.7 * (1 + 15 * (1 - (1 - f) * (1 - f))),
          n = 3 + (i >> 1),
          o = R(0, 6.28);
        for (let k = 0; k < n; k++) {
          // tronçon d'éclair couché sur le front, avec une branche vers l'intérieur
          const a = o + ((k + R(-0.3, 0.3)) / n) * 6.28,
            w = R(0.7, 1.5) / Math.max(1, r);
          let p = null;
          for (let q = 0; q <= 5; q++) {
            const b = a + (q / 5 - 0.5) * w,
              l = r + R(-0.22, 0.22),
              x = 5 + Math.cos(b) * l,
              z = 9 + Math.sin(b) * l,
              c = [x, this.ter.height(x, z) + R(0.08, 0.4), z];
            if (p && x > -2 && x < 12) F.beam(p, c, R(0.012, 0.024), [1.6, 3.2, 7.5], 0.13);
            p = c;
          }
        }
        F.glow.add({ x: 5 + Math.cos(o) * r, y: 0.5, z: 9 + Math.sin(o) * r, s0: 1.6, s1: 0.6, life: 0.12, r: 0.5, g: 0.9, b: 2.2, fout: 0.9 });
      });
    F.glow.add({ x: 5, y: 5, z: 9, s0: 9, s1: 5, life: 0.35, r: 0.9, g: 1.1, b: 1.5, fout: 0.9 });
    A.play('emp', undefined, undefined, 1);
    for (const e of w.enemies) {
      if (e.rx === undefined || e.E.soldier) continue;
      const d = Math.hypot(e.rx - 5, e.rz - 9) * 0.05;
      for (let i = 0; i < 4; i++)
        this.later(d + i * R(0.12, 0.4), () => {
          if (e.dead || !this.world) return;
          this.arcs(e.rx, e.rz, 0.25 + e.E.r, 2, (e.ry || 0) + 0.15);
          F.sparks(4, e.rx, e.ry + 0.25, e.rz, 0, 0.6, 0, 1, 0.8, 2.8, 0.4, 0.012, [3, 4.4, 7], 7, 0.035);
          if (i === 1) F.puff(e.rx, e.ry + 0.3, e.rz, 0.5, 0.14, 0.5, 1.8, 0.7);
        });
    }
  }
  water(x, z) {
    const m = this.world && this.world.map;
    return (
      !!m &&
      m.water.length > 0 &&
      waterDist(m, x, z) < -0.05 &&
      m.pathDist(x, z) > 0.7 &&
      this.level.theme !== 'neige' &&
      this.level.theme !== 'volcan'
    );
  }
  arcs(x, z, r, n, y = 0.3) {
    for (let i = 0; i < n; i++) {
      let ax = x,
        ay = y + 0.3,
        az = z;
      const a = R(0, 6.28);
      for (let k = 1; k < 5; k++) {
        const q = (r * k) / 4,
          bx = x + Math.cos(a + R(-0.35, 0.35)) * q,
          bz = z + Math.sin(a + R(-0.35, 0.35)) * q,
          by = Math.max(this.ter.height(bx, bz) + 0.05, y + R(-0.25, 0.35));
        this.fx.beam([ax, ay, az], [bx, by, bz], 0.012, [2.2, 3.6, 6.6], 0.2);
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
      if (h.t > 2.6 || e.dead || e.gone || e.rx === undefined) continue;
      this.holes[n++] = h;
      if (dt <= 0) continue;
      const f = 1 - h.t / 2.6;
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
    this.units.sync(w, over ? 1 : a, s);
    if (over) {
      // plus de flammes, de faisceaux ni de missiles suspendus derrière l'écran de résultat
      for (const t of w.towers) t.active = false;
      w.proj.length = 0;
    }
    this.mun.begin();
    this.aim.mesh.visible = false;
    this.aim.m.uniforms.t.value = this.t;
    this.guns.sync(w, a, s);
    this.fly.sync(over ? 1 : a, s);
    this.air.step(s, w);
    this.stepVis(s);
    this.mun.step(s);
    this.mun.end();
    this.hqFx(s);
    this.kickCam(dt);
    // caméra de l'image à venir : oriente les flammes et règle l'épaisseur minimale des traits
    const cam = this.e.cam;
    cam.updateMatrixWorld();
    F.view(cam, this.e.h || 800);
    F.update(s);
    if (this.lampDirty) this.setLamps();
    this.stepRoute(dt);
    for (const l of this.lights) {
      const u = l.userData;
      if (u.i > 0) {
        u.t += s;
        const f = u.t / u.life;
        l.intensity = f >= 1 ? 0 : u.i * (1 - f) * (1 - f);
        if (f >= 1) u.i = 0;
      }
    }
    wind.uTime.value = this.t;
    if (this.ter.water) this.ter.water.material.userData.u.uTime.value = this.t;
    this.wx.update(dt * (k > 1 ? 1.4 : 1), this.e.cur, this.e.d);
    for (const t of w.towers)
      if (t.active && k > 0) {
        if (t.s.kind === 'beam') this.audio.loop('laser_loop', t.id, t.x, t.z, 0.5);
        else if (t.s.kind === 'flame') this.audio.loop('flame_loop', t.id, t.x, t.z, 0.6);
      }
    if (k > 0 && !over) {
      let q = null;
      for (const e of w.enemies) if (e.type === 'heli' || e.type === 'boss_heli') q = e;
      if (q) this.audio.loop('heli_loop', 0, q.x, q.z, 0.4);
      if (w.enemies.some(e => e.type === 'drone')) {
        const e = w.enemies.find(o => o.type === 'drone');
        this.audio.loop('drone_loop', 0, e.x, e.z, 0.22);
      }
      q = null;
      for (const e of w.enemies) if (!e.E.fly && !e.E.soldier && (!q || e.E.r > q.E.r)) q = e;
      if (q) this.audio.loop('engine_loop', 0, q.x, q.z, 0.28);
      if (q && q.E.cls === 'heavy') this.audio.loop('tracks_loop', 0, q.x, q.z, 0.22);
    }
  }
  hqFx(dt) {
    const w = this.world,
      f = w.lives / w.maxLives;
    if (f > 0.6 || dt <= 0) return;
    const h = w.map.hq,
      y = this.ter.height(h.x, h.z);
    if (Math.random() < dt * (f < 0.3 ? 14 : 7)) this.fx.puff(h.x + R(-0.5, 0.5), y + 0.7, h.z + R(-0.5, 0.5), 0.7, 0.1, 0.5, 2.4, 0.7);
    if (f < 0.35 && Math.random() < dt * 16) this.fx.flame(h.x + R(-0.5, 0.5), y + 0.5, h.z + R(-0.5, 0.5), 0.32, 0, 0.7, 0, 0.5);
  }
}
