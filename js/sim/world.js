// Simulation pure (aucun rendu, aucun DOM) : pas fixe, déterministe, testable dans Node.
import { TOWERS, TRAPS, towerStats, upgradeCost } from '../data/towers.js';
import { ENEMIES, MULT } from '../data/enemies.js';
import { ABILITIES } from '../data/tech.js';
import { DIFFS } from '../data/levels.js';
import { buildMap, ROAD, T_FREE, T_ROAD } from './map.js';
import { makeWave, hpScale, goldScale, rankOf } from './waves.js';
import { rng } from './rng.js';

export const DT = 1 / 30;
/** gain de portée d'une tour posée sur une hauteur */
export const HIGH = 0.15;
/** profondeur (cases) à laquelle un ennemi disparaît dans un tunnel : on le voit encore sous l'arche */
export const DEEP = 0.6;
/** récupération d'un ennemi sonné : secondes d'étourdissement oubliées par seconde de mouvement (deux obusiers ne bloquent pas une colonne) */
const RECOVER = 1.5;
const RANKS = [0, 1, 2.6, 6]; // paliers d'expérience (x coût cumulé de la tour x 9)
/** explosions des pouvoirs du commandant */
const BOOMS = ['bomb', 'gau8', 'cruise', 'gun25', 'gun40', 'gun105'];
const hyp = Math.hypot,
  TAU = Math.PI * 2;
const angd = (a, b) => {
  let d = (b - a) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return d;
};

/** un piège barre toute la route : le décalage latéral d'un véhicule qui double ne permet pas de l'éviter */
const onTrap = (e, t, r) => hyp(e.x - t.x, e.z - t.z) < r + (e.E.cls === 'inf' ? 0 : Math.abs(e.lat) * 0.8);

export class World {
  constructor(level, opt = {}) {
    this.level = level;
    this.map = opt.map || buildMap(level);
    this.diff = DIFFS.find(d => d.id === (opt.diff || 'normal')) || DIFFS[0];
    this.endless = !!opt.endless;
    const k = (this.tech = {
      ammo: 0,
      explo: 0,
      energy: 0,
      optics: 0,
      loader: 0,
      logi: 0,
      bounty: 0,
      fort: 0,
      recup: 0,
      air: 0,
      iem: 0,
      veteran: 0,
      ...(opt.tech || {})
    });
    this.R = rng(((opt.seed ?? 1) * 2654435761) >>> 0);
    this.t = 0;
    this.wave = 0;
    this.maxLives = 20 + k.fort * 3;
    this.lives = this.maxLives;
    this.money = level.money + k.logi * 60;
    this.enemies = [];
    this.towers = [];
    this.traps = [];
    this.proj = [];
    this.strikes = [];
    this.spawn = [];
    this.events = [];
    this.grid = new Map();
    this.nextId = 1;
    this.state = 'ready';
    this.countdown = -1;
    this.autoWave = opt.autoWave ?? true;
    this.kills = 0;
    this.leaks = 0;
    this.earned = 0;
    this.spent = 0;
    this.gunships = [];
    this.cd = Object.fromEntries(Object.keys(ABILITIES).map(k => [k, 0]));
    this.unlocked = opt.unlocked || null;
    this.stat = { byType: {}, dmg: {} };
    this._o = { x: 0, z: 0, dx: 0, dz: 1 };
    this._aura = 0;
    // routes aériennes : du bord d'arrivée vers le QG, légèrement courbées
    this.air = this.map.air;
    if (opt.save) this.load(opt.save);
  }
  emit(t, o) {
    o.t = t;
    this.events.push(o);
  }

  // ------------------------------------------------------------ construction
  at(c, r) {
    return this.grid.get(r * 32 + c);
  }
  trapAt(c, r) {
    return this.traps.find(t => t.c === c && t.r === r);
  }
  canPlace(type, c, r) {
    if (TRAPS[type]) return this.map.tile(c, r) === T_ROAD && !this.trapAt(c, r) && hyp(c - this.map.hq.x, r - this.map.hq.z) > 1.2;
    return this.map.tile(c, r) === T_FREE && !this.at(c, r);
  }
  place(type, c, r, free = false) {
    const D = TOWERS[type] || TRAPS[type];
    if (!D || !this.canPlace(type, c, r) || (!free && this.money < D.cost)) return null;
    if (!free) {
      this.money -= D.cost;
      this.spent += D.cost;
    }
    if (TRAPS[type]) {
      const n = this.map.paths.map(p => ({ p, ...p.nearest(c, r) })).sort((a, b) => a.d - b.d)[0],
        q = n.p.at(n.s, 0, {});
      const t = { id: this.nextId++, type, c, r, x: q.x, z: q.z, rot: Math.atan2(q.dx, q.dz), charges: D.charges || 0, hp: D.hp || 0, cost: D.cost };
      this.traps.push(t);
      this.emit('trap', { trap: t });
      return t;
    }
    const near = this.map.paths.map(p => ({ p, ...p.nearest(c, r) })).sort((a, b) => a.d - b.d)[0];
    const t = {
      id: this.nextId++,
      type,
      c,
      r,
      x: c,
      z: r,
      level: 1,
      branch: null,
      mode: D.mode || 'first',
      cd: 0.2,
      yaw: Math.atan2(near.p.x[Math.round(near.s / near.p.step)] - c, near.p.z[Math.round(near.s / near.p.step)] - r),
      target: null,
      invested: D.cost,
      xp: 0,
      rank: 0,
      kills: 0,
      dealt: 0,
      off: 0,
      jam: 0,
      spin: 0,
      ramp: 0,
      salvo: 0,
      sTimer: 0,
      pulse: 0,
      bDmg: 0,
      bRange: 0,
      bRate: 0,
      bounty: 0,
      scan: this.R() * 0.15,
      shots: 0,
      active: false,
      hi: this.map.high(c, r)
    };
    this.towers.push(t);
    this.grid.set(r * 32 + c, t);
    this.refresh();
    this.emit('build', { tower: t });
    return t;
  }
  upgrade(t, branch) {
    if (!this.towers.includes(t) || t.level >= 4 || (t.level === 3 && !branch)) return false;
    const c = upgradeCost(t.type, t.level, branch);
    if (this.money < c) return false;
    this.money -= c;
    this.spent += c;
    t.invested += c;
    t.level++;
    if (t.level === 4) t.branch = branch;
    t.ramp = 0;
    if (t.salvo > 0) t.salvo = Math.min(t.salvo, towerStats(t.type, t.level, t.branch).salvo || 0);
    this.refresh();
    this.emit('upgrade', { tower: t });
    return true;
  }
  sellValue(t) {
    return Math.floor((t.invested * (7 + this.tech.recup)) / 10);
  }
  sell(t) {
    const i = this.towers.indexOf(t);
    if (i < 0) return 0;
    const v = this.sellValue(t);
    this.money += v;
    this.towers.splice(i, 1);
    this.grid.delete(t.r * 32 + t.c);
    this.refresh();
    this.emit('sell', { tower: t, value: v });
    return v;
  }
  /** recalcule stats effectives (niveau, recherche, grade, radars) */
  refresh() {
    const k = this.tech;
    for (const t of this.towers) {
      t.bDmg = t.bRange = t.bRate = t.bounty = 0;
    }
    const sup = this.towers.filter(t => t.type === 'radar' && t.off <= 0).map(t => ({ t, s: towerStats(t.type, t.level, t.branch) }));
    for (const { t: r, s } of sup)
      for (const t of this.towers)
        if (t.type !== 'radar' && hyp(t.x - r.x, t.z - r.z) <= s.range * (1 + k.optics * 0.03) * (1 + r.hi * HIGH) + 0.05) {
          t.bDmg = Math.max(t.bDmg, s.bDmg);
          t.bRange = Math.max(t.bRange, s.bRange);
          t.bRate = Math.max(t.bRate, s.bRate || 0);
          t.bounty = Math.max(t.bounty, s.bounty || 0);
        }
    for (const t of this.towers) {
      const T = TOWERS[t.type],
        b = towerStats(t.type, t.level, t.branch),
        s = (t.s = {
          ...b,
          kind: T.kind,
          air: T.air,
          ground: T.ground,
          minRange: b.minRange ?? T.minRange ?? 0,
          speed: T.speed,
          airMult: T.airMult || 1,
          turn: T.turn,
          spinup: T.spinup || 0,
          top: T.top,
          armorPen: b.armorPen ?? T.armorPen ?? 0,
          drone: T.drone
        });
      const kt = s.dt === 'he' ? k.explo * 0.05 : s.dt === 'energy' || s.dt === 'fire' ? k.energy * 0.06 : k.ammo * 0.05,
        m = (1 + kt) * (1 + t.bDmg) * (1 + t.rank * 0.06);
      if (s.dmg) s.dmg *= m;
      if (s.dps) s.dps *= m;
      if (s.burn) s.burn *= m;
      if (s.pulseDmg) s.pulseDmg *= m;
      s.range *= (1 + k.optics * 0.03) * (1 + t.bRange) * (1 + t.hi * HIGH);
      if (s.rate) s.rate *= (1 + k.loader * 0.04) * (1 + t.bRate) * (1 + t.rank * 0.03);
      else if (s.dps) s.dps *= (1 + k.loader * 0.04) * (1 + t.bRate); // tir continu : la cadence devient de la puissance
      if (s.splash) s.splash *= 1 + k.explo * 0.02;
    }
  }

  // ------------------------------------------------------------ vagues
  preview(w = this.wave + 1) {
    return makeWave(this.level, w, this.map.paths.length);
  }
  get lastWave() {
    return this.level.waves;
  }
  canCall() {
    return (this.state === 'ready' || this.state === 'run') && !this.spawn.length && (this.endless || this.wave < this.lastWave);
  }
  callBonus() {
    return this.countdown > 0 ? Math.ceil(this.countdown * (1.6 + this.wave * 0.12)) : 0;
  }
  callWave() {
    if (!this.canCall()) return false;
    this.mark = this.save(); // point de reprise : juste avant la vague
    const b = this.callBonus();
    if (b) {
      this.money += b;
      this.earned += b;
    }
    this.wave++;
    this.state = 'run';
    this.countdown = -1;
    const W = (this.cur = makeWave(this.level, this.wave, this.map.paths.length));
    for (const g of W.groups) this.spawn.push({ ...g, left: g.n, timer: g.delay, k: 0 });
    this.pend = (this.pend || 0) + W.bonus;
    this.emit('wave', { wave: W, bonus: b });
    return true;
  }
  addEnemy(type, path, s = 0, opt = {}) {
    const E = ENEMIES[type],
      h =
        hpScale(this.level, this.wave || 1, this.diff) *
        (E.boss ? 1 / Math.sqrt(Math.max(1, hpScale(this.level, this.wave, { hp: 1 }) / this.level.f)) : 1);
    const lat = E.fly ? (this.R() - 0.5) * 1.6 : (opt.lat ?? (this.R() - 0.5) * (E.cls === 'inf' ? ROAD * 2 - 0.42 : 0.12));
    const e = {
      id: this.nextId++,
      type,
      E,
      path,
      s,
      lat,
      hp: E.hp * h,
      max: E.hp * h,
      shield: (E.shield || 0) * h,
      shieldMax: (E.shield || 0) * h,
      speed: E.speed * (this.diff.speed || 1) * (1 + (this.R() - 0.5) * (E.cls === 'inf' ? 0.1 : 0.03)),
      x: 0,
      z: 0,
      px: 0,
      pz: 0,
      dx: 0,
      dz: 1,
      slow: 0,
      sl: 0, // ralentissement réellement subi au dernier pas (slow est remis à zéro puis rempli par les tours)
      stun: 0,
      res: 0,
      burn: 0,
      burnT: 0,
      burnBy: null,
      dead: false,
      vis: !E.stealth,
      hid: false,
      reveal: 0,
      seen: 0,
      aps: E.aps ? E.aps.n : 0,
      apsCd: 0,
      act: E.disable ? E.disable.cd * 0.6 : 0,
      sp: E.spawns ? E.spawns.cd * 0.5 : 0,
      phase: 0,
      prog: 0,
      age: 0,
      seed: this.R(),
      alt: E.alt || 0
    };
    if (E.fly) {
      const a = this.air[path] || this.air[0],
        hq = this.map.hq,
        ox = opt.x ?? a.x + (this.R() - 0.5) * 3,
        oz = opt.z ?? a.z;
      e.ax = ox;
      e.az = oz;
      e.len = Math.max(0.5, hyp(hq.x - ox, hq.z - oz));
      e.bend = (this.R() - 0.5) * 2.4 * Math.min(1, e.len / 10);
    } else e.len = this.map.paths[path].length;
    this.move(e, 0);
    e.px = e.x;
    e.pz = e.z;
    this.enemies.push(e);
    this.emit('spawn', { e });
    return e;
  }
  move(e, ds) {
    e.s += ds;
    if (e.E.fly) {
      const hq = this.map.hq,
        f = Math.min(1, e.s / e.len),
        ux = (hq.x - e.ax) / e.len,
        uz = (hq.z - e.az) / e.len,
        b = Math.sin(f * Math.PI) * e.bend,
        l = e.lat * (1 - f);
      const nx = e.ax + ux * e.s - uz * (b + l),
        nz = e.az + uz * e.s + ux * (b + l);
      if (ds > 0) {
        const d = hyp(nx - e.x, nz - e.z) || 1;
        e.dx = (nx - e.x) / d;
        e.dz = (nz - e.z) / d;
      } else {
        e.dx = ux;
        e.dz = uz;
      }
      e.x = nx;
      e.z = nz;
    } else {
      const p = this.map.paths[e.path],
        o = p.at(e.s, e.lat, this._o);
      if (p.hid.length) e.hid = p.hid.some(h => e.s > h[0] + DEEP && e.s < h[1] - DEEP); // sous terre : ni visible ni touchable
      e.x = o.x;
      e.z = o.z;
      e.dx = o.dx;
      e.dz = o.dz;
    }
    e.prog = e.len - e.s;
  }

  // ------------------------------------------------------------ dégâts
  /**
   * o : options de l'arme (armorPen, airMult) et, pour le rendu de la mort, w = arme, dx/dz = direction du coup,
   * near = proximité du centre de l'explosion (0 à 1)
   */
  damage(e, dmg, dt, src, o = {}) {
    if (e.dead || e.gone || dmg <= 0) return 0;
    const E = e.E;
    let m = MULT[dt][E.cls];
    if (o.airMult && E.cls === 'air') m *= o.airMult;
    const a = (E.armor || 0) * (1 - (o.armorPen || 0));
    let d = dmg * m * (1 - a / (a + 30));
    if (e.shield > 0) {
      if (dt === 'bullet' || dt === 'ap') {
        const ab = Math.min(e.shield, d * 0.55);
        e.shield -= ab;
        d -= ab;
      } else if (dt === 'he') {
        e.shield -= d * 0.8;
        d *= 0.7;
      }
      if (e.shield <= 0) {
        e.shield = 0;
        this.emit('shieldbreak', { e });
      }
    }
    const real = Math.min(d, e.hp);
    e.hp -= d;
    e.hit = this.t;
    if (E.stealth) e.reveal = Math.max(e.reveal, 0.8);
    if (src && src.s) {
      src.dealt += real;
      src.xp += real * (1 + this.tech.veteran * 0.25);
      const need = src.invested * 9;
      while (src.rank < 3 && src.xp > need * RANKS[src.rank + 1]) {
        src.rank++;
        this.refresh();
        this.emit('rank', { tower: src });
      }
    }
    if (e.hp <= 0) this.kill(e, src, dt, o, d);
    return real;
  }
  kill(e, src, dt, o = {}, d = 0) {
    e.dead = true;
    this.kills++;
    const E = e.E;
    let g = E.gold * goldScale(this.level, this.wave) * this.diff.gold * (1 + this.tech.bounty * 0.04) * (src && src.bounty ? 1 + src.bounty : 1);
    g = E.boss ? Math.round(E.gold) : Math.max(1, Math.floor(g) + (this.R() < g % 1 ? 1 : 0));
    this.money += g;
    this.earned += g;
    if (src && src.s) src.kills++;
    this.stat.byType[e.type] = (this.stat.byType[e.type] || 0) + 1;
    let dx = o.dx,
      dz = o.dz;
    if (dx === undefined) {
      const a = src && src.s ? hyp(e.x - src.x, e.z - src.z) : 0;
      dx = a > 0.01 ? (e.x - src.x) / a : e.dx;
      dz = a > 0.01 ? (e.z - src.z) / a : e.dz;
    }
    // w : arme (type de tour, piège ou pouvoir) ; pow : dégâts du coup fatal rapportés aux PV ; near : 1 au centre d'une explosion, 0 au bord
    this.emit('kill', {
      e,
      gold: g,
      dt,
      w: o.w || (src && src.type) || dt,
      dx,
      dz,
      pow: Math.min(9, d / e.max),
      near: o.near ?? (dt === 'he' ? 0.6 : 0)
    });
    if (E.drops && !E.fly)
      for (let i = 0; i < E.drops.n; i++)
        this.addEnemy(E.drops.type, e.path, Math.max(0, e.s - 0.35 + i * 0.22), { lat: (i % 2 ? 1 : -1) * (0.12 + 0.1 * this.R()) });
  }
  splash(x, z, r, dmg, dt, src, o = {}) {
    // dégâts pleins au centre, 45 % au bord
    for (const e of this.enemies) {
      if (e.dead || e.hid || (e.E.fly && !o.air) || (!e.E.fly && o.airOnly)) continue;
      const D = hyp(e.x - x, e.z - z),
        d = D - e.E.r * 0.6;
      if (d < r) {
        const n = 1 - Math.max(0, d) / r;
        this.damage(e, dmg * (0.45 + 0.55 * n), dt, src, {
          ...o,
          near: n,
          dx: D > 0.02 ? (e.x - x) / D : (o.dx ?? e.dx),
          dz: D > 0.02 ? (e.z - z) / D : (o.dz ?? e.dz)
        });
        if (o.stun && !e.dead) this.stun(e, o.stun);
      }
    }
  }
  /** étourdissement ; ceux des tours ne s'enchaînent pas : la cible y résiste tant qu'elle n'a pas récupéré du précédent */
  stun(e, t, full = false) {
    if (e.E.boss) t *= 0.3;
    if (!full) t -= e.res;
    const left = Math.max(0, e.stun);
    if (t <= left) return;
    if (!full) e.res += t - left;
    e.stun = t;
  }

  // ------------------------------------------------------------ pouvoirs
  ability(id, x = 0, z = 0) {
    const A = ABILITIES[id];
    if (!A || this.cd[id] > 0 || (this.state !== 'run' && this.state !== 'ready')) return false;
    const k = this.tech.air;
    this.cd[id] = A.cd * (id === 'emp' ? 1 : 1 - k * 0.08);
    const lv = 1 + rankOf(this.level) * 0.09 + this.wave * 0.05,
      dm = (1 + k * 0.15) * lv;
    if (id === 'emp') {
      const T = A.dur + this.tech.iem * 0.7;
      for (const e of this.enemies) {
        if (e.E.cls === 'inf') {
          e.empSlow = T;
        } else this.stun(e, T, true);
        if (e.shield > 0 || e.aps) {
          e.aps = 0;
          e.apsCd = 9;
        }
      }
      this.emit('emp', { dur: T });
      return true;
    }
    if (id === 'strike') {
      // bande orientée comme la route la plus proche
      const n = this.map.paths.map(p => ({ p, ...p.nearest(x, z) })).sort((a, b) => a.d - b.d)[0],
        q = n.p.at(n.s, 0, {}),
        N = 8;
      for (let i = 0; i < N; i++) {
        const f = (i / (N - 1) - 0.5) * A.len;
        this.strikes.push({
          t: 1.5 + i * 0.11,
          x: x + q.dx * f + (this.R() - 0.5) * 0.3,
          z: z + q.dz * f + (this.R() - 0.5) * 0.3,
          r: A.r,
          dmg: A.dmg * dm,
          kind: 'bomb',
          w: 'strike'
        });
      }
      this.emit('strike', { x, z, dx: q.dx, dz: q.dz, len: A.len });
      return true;
    }
    if (id === 'a10') {
      // passe de canon : rafale continue qui remonte la route sur A.len cases, dans l'axe même si le doigt est à côté ;
      // entre deux routes voisines, celle où passent des ennemis
      const near = this.map.paths.map((p, i) => ({ p, i, ...p.nearest(x, z) })).sort((a, b) => a.d - b.d),
        busy = n => n.d < 1.5 && this.enemies.some(e => !e.dead && !e.E.fly && e.path === n.i && Math.abs(e.s - n.s) < A.len / 2),
        n = near.find(busy) || near[0],
        q = n.p.at(n.s, 0, {}),
        N = A.n;
      for (let i = 0; i < N; i++) {
        const f = (0.5 - i / (N - 1)) * A.len; // à contresens des ennemis
        this.strikes.push({
          t: A.delay + (i / (N - 1)) * A.dur,
          x: q.x + q.dx * f + (this.R() - 0.5) * 0.5,
          z: q.z + q.dz * f + (this.R() - 0.5) * 0.5,
          r: A.r,
          dmg: A.dmg * dm,
          kind: 'gau8',
          w: 'a10',
          dx: -q.dx,
          dz: -q.dz
        });
      }
      this.emit('a10', { x: q.x, z: q.z, dx: -q.dx, dz: -q.dz, len: A.len, delay: A.delay, dur: A.dur });
      return true;
    }
    if (id === 'ac130') {
      const g = { id: this.nextId++, t: 0, x, z, R: A.r, dur: A.dur, dm, next: [1.6, 1.9, 2.4], n: 0 };
      this.gunships.push(g);
      this.emit('ac130', { g });
      return true;
    }
    this.strikes.push({ t: 1.9, x, z, r: A.r, dmg: A.dmg * dm, kind: 'cruise', w: 'cruise' });
    this.emit('cruise', { x, z, delay: 1.9 });
    return true;
  }
  /** canonnière en orbite : 25 mm en rafales, 40 mm réguliers, 105 mm de temps en temps, sur ce qui bouge dans le cercle */
  stepGunships(dt) {
    if (!this.gunships.length) return;
    const A = ABILITIES.ac130;
    for (const g of this.gunships) {
      g.t += dt;
      for (let i = 0; i < 3; i++) {
        if (g.t < g.next[i] || g.t > g.dur) continue;
        const W = A.guns[i],
          c = this.enemies.filter(e => !e.dead && !e.gone && !e.E.fly && e.s > 0.2 && this.visible(e) && hyp(e.x - g.x, e.z - g.z) < g.R);
        g.next[i] = g.t + W.gap * (0.85 + 0.3 * this.R());
        if (!c.length) continue;
        // le 105 vise le plus gros, les autres tirent au hasard dans le cercle
        const e = i === 2 ? c.reduce((a, b) => (b.hp > a.hp ? b : a)) : this.R.pick(c),
          o = this.lead(e, W.tf, {}),
          x = o.x + (this.R() - 0.5) * W.spread,
          z = o.z + (this.R() - 0.5) * W.spread;
        this.strikes.push({ t: W.tf, x, z, r: W.r, dmg: W.dmg * g.dm, kind: W.k, w: 'ac130' });
        this.emit('gunship', { g, k: W.k, x, z, tf: W.tf });
      }
      if (g.t > g.dur + 1.5) g.dead = true;
    }
    if (this.gunships.some(g => g.dead)) this.gunships = this.gunships.filter(g => !g.dead);
  }

  // ------------------------------------------------------------ ciblage
  visible(e) {
    return !e.hid && (e.vis || e.reveal > 0);
  }
  pick(t, s, n = 1, not = null) {
    const c = [];
    for (const e of this.enemies) {
      if (e.dead || (e.E.fly ? !s.air : !s.ground) || !this.visible(e) || e.s < 0.2) continue;
      const d = hyp(e.x - t.x, e.z - t.z);
      if (d > s.range + e.E.r * 0.5 || d < s.minRange || (not && not.includes(e))) continue;
      e._d = d;
      c.push(e);
    }
    if (!c.length) return n === 1 ? null : c;
    let k;
    switch (t.mode) {
      case 'last':
        k = e => e.prog;
        break;
      case 'strong':
        k = e => -e.hp - e.shield;
        break;
      case 'weak':
        k = e => e.hp;
        break;
      case 'close':
        k = e => e._d;
        break;
      case 'air':
        k = e => (e.E.fly ? 0 : 1e6) + e.prog;
        break;
      case 'cluster':
        k = e => {
          let m = 0;
          for (const f of this.enemies) if (!f.dead && !f.hid && !f.E.fly && Math.abs(f.x - e.x) < 1 && Math.abs(f.z - e.z) < 1) m += f.E.w;
          return -m * 100 + e.prog;
        };
        break;
      default:
        k = e => e.prog;
    }
    if (n === 1) {
      let b = c[0],
        bk = k(b);
      for (let i = 1; i < c.length; i++) {
        const q = k(c[i]);
        if (q < bk) {
          bk = q;
          b = c[i];
        }
      }
      return b;
    }
    return c
      .map(e => [k(e), e])
      .sort((a, b) => a[0] - b[0])
      .slice(0, n)
      .map(a => a[1]);
  }
  valid(t, s, e) {
    if (!e || e.dead || !this.visible(e) || e.gone) return false;
    const d = hyp(e.x - t.x, e.z - t.z);
    return d <= s.range + e.E.r * 0.5 + 0.1 && d >= s.minRange;
  }
  /** point d'impact anticipé pour un vol de durée tf */
  lead(e, tf, o) {
    if (e.stun > tf) {
      o.x = e.x;
      o.z = e.z;
      return o;
    }
    const v = e.speed * (1 - e.sl);
    tf -= Math.max(0, e.stun); // sonné : il ne repart qu'ensuite
    if (e.E.fly) {
      o.x = e.x + e.dx * v * tf;
      o.z = e.z + e.dz * v * tf;
      return o;
    }
    const q = this.map.paths[e.path].at(e.s + v * tf, e.lat, this._o);
    o.x = q.x;
    o.z = q.z;
    return o;
  }

  // ------------------------------------------------------------ pas de simulation
  step(dt = DT) {
    if (this.state === 'won' || this.state === 'lost') {
      this.stepStrikes(dt); // partie finie : les bombes déjà lancées finissent de tomber
      return this.sweep();
    }
    this.t += dt;
    for (const k in this.cd) if (this.cd[k] > 0) this.cd[k] = Math.max(0, this.cd[k] - dt);
    this.stepSpawn(dt);
    this.stepEnemies(dt);
    this.stepTraps(dt);
    this.stepTowers(dt);
    this.stepProj(dt);
    this.stepGunships(dt);
    this.stepStrikes(dt);
    this.sweep();
    if (this.lives <= 0) {
      this.lives = 0;
      this.state = 'lost';
      this.emit('lost', {});
      return;
    }
    if (this.state === 'run' && !this.spawn.length) {
      if (!this.enemies.length && !this.cleared) {
        this.cleared = this.wave;
        const b = this.pend || 0;
        this.pend = 0;
        this.money += b;
        this.earned += b;
        this.emit('cleared', { wave: this.wave, bonus: b });
        if (!this.endless && this.wave >= this.lastWave) {
          this.state = 'won';
          this.emit('won', { stars: this.stars() });
          return;
        }
        if (this.countdown > 12) this.countdown = 12;
      }
      if (this.countdown < 0 && (this.endless || this.wave < this.lastWave)) {
        this.countdown = 22;
      }
      if (this.countdown > 0 && (this.endless || this.wave < this.lastWave)) {
        this.countdown = Math.max(0, this.countdown - dt);
      }
      if (this.countdown === 0 && this.autoWave) this.callWave();
    }
  }
  /** retire les ennemis détruits ou passés */
  sweep() {
    if (this.enemies.some(e => e.dead || e.gone)) this.enemies = this.enemies.filter(e => !e.dead && !e.gone);
  }
  stars() {
    const f = this.lives / this.maxLives;
    return f >= 0.9 ? 3 : f >= 0.5 ? 2 : 1;
  }

  stepSpawn(dt) {
    if (!this.spawn.length) return;
    this.cleared = 0;
    for (const g of this.spawn) {
      g.timer -= dt;
      while (g.left > 0 && g.timer <= 0) {
        const n = this.map.paths.length,
          p = g.path >= 0 ? g.path : g.k++ % n;
        this.addEnemy(g.type, p, 0);
        g.left--;
        g.timer += g.gap;
      }
    }
    if (this.spawn.some(g => g.left <= 0)) this.spawn = this.spawn.filter(g => g.left > 0);
  }

  /** un véhicule rapide déboîte pour doubler celui qui le précède ; purement visuel, la vitesse ne change pas */
  lanes(L) {
    const V = L.filter(e => !e.dead && !e.E.fly && e.E.cls !== 'inf');
    for (const e of V) e.latT = 0;
    for (const e of V)
      for (const f of V) {
        if (f === e || (f.path !== e.path && Math.hypot(e.x - f.x, e.z - f.z) > 1)) continue;
        const g = f.prog - e.prog;
        if (g > 0 || g < -(e.E.r + f.E.r) * 2.1 || (g === 0 && f.id < e.id)) continue;
        // face à un boss, très large, c'est surtout l'autre véhicule qui s'écarte
        const boss = e.E.boss || f.E.boss,
          k = e.lat >= f.lat ? 1 : -1;
        e.latT = k * (boss ? (e.E.boss ? 0.2 : 0.62) : 0.3);
        f.latT = -k * (boss ? (f.E.boss ? 0.2 : 0.62) : 0.3);
      }
  }
  stepEnemies(dt) {
    const L = this.enemies;
    this._aura -= dt;
    const aura = this._aura <= 0;
    if (aura) {
      this._aura = 0.2;
      for (const t of this.towers) t.jam = 0;
    }
    if (aura) this.lanes(L);
    for (let i = 0; i < L.length; i++) {
      const e = L[i];
      if (e.dead) continue;
      const E = e.E;
      if (e.latT !== undefined) {
        const d = e.latT - e.lat,
          m = 0.45 * dt;
        e.lat += Math.abs(d) < m ? d : Math.sign(d) * m;
      }
      e.px = e.x;
      e.pz = e.z;
      e.age += dt;
      if (e.reveal > 0) e.reveal -= dt;
      if (e.empSlow > 0) e.empSlow -= dt;
      if (E.stealth && aura) {
        let v = false;
        for (const t of this.towers) {
          const d = hyp(t.x - e.x, t.z - e.z);
          if (d < 1.25 || (t.off <= 0 && (t.s.reveal || t.type === 'radar') && d <= t.s.range)) {
            v = true;
            break;
          }
        }
        if (v !== e.vis) {
          e.vis = v;
        }
      }
      if (E.phase) {
        e.phase = (e.phase + dt) % (E.phase.on + E.phase.off);
        const h = e.phase > E.phase.off;
        let v = !h;
        if (h) for (const t of this.towers) if (t.type === 'radar' && t.off <= 0 && hyp(t.x - e.x, t.z - e.z) <= t.s.range) v = true;
        e.vis = v;
      }
      if (e.burnT > 0) {
        e.burnT -= dt;
        this.damage(e, e.burn * dt, 'fire', e.burnBy, { w: 'burn' });
        if (e.dead) continue;
      }
      if (aura && E.heal) {
        const inf = E.heal.cls === 'inf';
        for (const o of L)
          if (o !== e && !o.dead && (o.E.cls === 'inf') === inf && !o.E.boss && !o.E.fly && o.hp < o.max && hyp(o.x - e.x, o.z - e.z) < E.heal.r) {
            o.hp = Math.min(o.max, o.hp + o.max * E.heal.pct * 0.2);
            o.healed = this.t;
          }
      }
      if (aura && E.jam && e.stun <= 0 && !e.hid)
        for (const t of this.towers) if (hyp(t.x - e.x, t.z - e.z) < E.jam.r) t.jam = Math.max(t.jam, E.jam.rate);
      if (E.aps && e.aps < E.aps.n) {
        e.apsCd -= dt;
        if (e.apsCd <= 0) {
          e.aps++;
          e.apsCd = E.aps.cd;
        }
      }
      if (e.stun > 0) {
        e.stun -= dt;
        e.slow = 0;
        e.v = 0;
        continue;
      }
      if (e.res > 0) e.res = Math.max(0, e.res - RECOVER * dt);
      if (E.disable && e.s > 3 && !e.hid) {
        e.act -= dt;
        if (e.act <= 0) {
          const c = this.towers.filter(t => t.off <= 0 && hyp(t.x - e.x, t.z - e.z) <= E.disable.r).sort((a, b) => b.invested - a.invested);
          if (c.length) {
            e.act = E.disable.cd;
            const T = E.disable.t * (1 - this.tech.iem * 0.2),
              main = c[0],
              D = t => hyp(t.x - main.x, t.z - main.z), // la tour visée d'abord, puis ses plus proches voisines
              hit = this.towers
                .filter(t => D(t) < 1.6)
                .sort((a, b) => D(a) - D(b))
                .slice(0, E.disable.n);
            this.emit('bossfire', { e, x: main.x, z: main.z, missile: !!E.disable.missile });
            this.strikes.push({ t: E.disable.missile ? 1.1 : 0.25, kind: 'disable', ids: hit.map(h => h.id), dur: T, x: main.x, z: main.z });
          } else e.act = 0.5;
        }
      }
      if (E.spawns && e.s > 2 && !e.hid) {
        e.sp -= dt;
        if (e.sp <= 0) {
          e.sp = E.spawns.cd;
          for (let k = 0; k < E.spawns.n; k++) {
            if (ENEMIES[E.spawns.type].fly) this.addEnemy(E.spawns.type, e.path, 0, { x: e.x + (k - 1) * 0.5, z: e.z });
            else this.addEnemy(E.spawns.type, e.path, Math.max(0, e.s - 1 - k * 0.25));
          }
          this.emit('deploy', { e });
        }
      }
      let sl = e.slow;
      if (e.empSlow > 0) sl = Math.max(sl, 0.5);
      if (E.boss) sl *= 0.5;
      e.sl = sl;
      e.v = e.speed * (1 - sl);
      e.slow = 0;
      this.move(e, e.v * dt);
      if (e.s >= e.len) {
        e.gone = true;
        this.lives -= E.leak;
        this.leaks++;
        this.emit('leak', { e, n: E.leak });
      }
    }
  }

  stepTraps(dt) {
    for (const t of this.traps) {
      const D = TRAPS[t.type];
      if (t.type === 'mine') {
        t.arm = (t.arm || 0) - dt;
        if (t.arm > 0) continue;
        for (const e of this.enemies)
          if (!e.dead && !e.hid && !e.E.fly && onTrap(e, t, 0.42)) {
            t.charges--;
            t.arm = 0.35;
            this.emit('mine', { trap: t, x: e.x, z: e.z });
            this.splash(e.x, e.z, D.splash, D.dmg * (1.09 + rankOf(this.level) * 0.09) * (1 + this.tech.explo * 0.05), D.dt, null, { w: 'mine' });
            if (t.charges <= 0) t.dead = true;
            break;
          }
      } else
        for (const e of this.enemies)
          if (!e.dead && !e.hid && !e.E.fly && onTrap(e, t, D.radius)) {
            const inf = e.E.cls === 'inf';
            e.slow = Math.max(e.slow, inf ? D.slowInf : D.slowVeh);
            t.hp -= dt * (inf ? 0.8 : e.E.cls === 'heavy' ? 14 : 7);
            if (t.hp <= 0) {
              t.dead = true;
              break;
            }
          }
    }
    if (this.traps.some(t => t.dead)) {
      for (const t of this.traps) if (t.dead) this.emit('trapgone', { trap: t });
      this.traps = this.traps.filter(t => !t.dead);
    }
  }

  aim(t, x, z, turn, dt) {
    const w = Math.atan2(x - t.x, z - t.z),
      d = angd(t.yaw, w),
      m = turn * dt;
    t.yaw += Math.abs(d) < m ? d : Math.sign(d) * m;
    return Math.abs(angd(t.yaw, w));
  }
  stepTowers(dt) {
    const o = { x: 0, z: 0 };
    for (const t of this.towers) {
      const s = t.s;
      t.active = false;
      if (t.off > 0) {
        t.off -= dt;
        t.spin = Math.max(0, t.spin - dt);
        t.ramp = 0;
        if (t.off <= 0 && t.type === 'radar') this.refresh();
        continue;
      }
      if (s.kind === 'support') {
        t.active = true;
        continue;
      }
      const jam = 1 - t.jam;
      t.cd -= dt * jam;
      t.scan -= dt;
      if (s.kind === 'aura') {
        this.stepAura(t, s, dt * jam);
        continue;
      }
      const sticky = s.kind === 'beam' || s.kind === 'flame' || t.salvo > 0;
      if (t.scan <= 0 || !this.valid(t, s, t.target)) {
        if (!(sticky && this.valid(t, s, t.target))) {
          const n = this.pick(t, s);
          if (n !== t.target) {
            t.target = n;
            if (s.kind === 'beam') t.ramp = 0;
          }
        }
        t.scan = 0.16;
      }
      const e = t.target;
      if (s.beams > 1) {
        this.stepBeams(t, s, dt * jam);
        continue;
      }
      if (!e) {
        t.ramp = 0;
        if (t.salvo <= 0) {
          t.spin = Math.max(0, t.spin - dt * 0.8);
          if (t.cd < 0) t.cd = 0; // sans cible, on ne met pas de tirs en réserve
          continue;
        }
      }
      if (s.kind === 'rocket') {
        this.stepRocket(t, s, e, dt, o);
        continue;
      }
      if (s.kind === 'arty') {
        const tf = this.flight(t, e, s);
        this.lead(e, tf, o);
        if (this.aim(t, o.x, o.z, s.turn, dt) < 0.08 && t.cd <= 0) {
          t.cd += 1 / s.rate;
          if (t.cd < 0) t.cd = 1 / s.rate;
          t.shots++;
          const p = this.shoot(t, {
            k: 'arty',
            x: t.x,
            z: t.z,
            tx: o.x + (this.R() - 0.5) * 0.2,
            tz: o.z + (this.R() - 0.5) * 0.2,
            tf,
            dmg: s.dmg,
            splash: s.splash,
            dt: s.dt,
            stun: s.stun
          });
          this.emit('fire', { tower: t, k: 'arty', x: o.x, z: o.z, tf, p });
        }
        continue;
      }
      const err = this.aim(t, e.x, e.z, s.turn, dt);
      t.active = err < 0.25;
      if (s.kind === 'beam') {
        if (err < 0.2) {
          t.ramp = Math.min(1, t.ramp + dt / 2.4);
          this.damage(e, s.dps * (1 + (s.ramp - 1) * t.ramp) * dt * jam, s.dt, t, s);
          e.seen = this.t;
        }
        continue;
      }
      if (s.kind === 'flame') {
        if (err < 0.5)
          for (const f of this.enemies) {
            if (f.dead || f.hid || f.E.fly) continue;
            const d = hyp(f.x - t.x, f.z - t.z);
            if (d < s.range + f.E.r && (d < 0.7 || Math.abs(angd(t.yaw, Math.atan2(f.x - t.x, f.z - t.z))) < s.arc)) {
              this.damage(f, s.dps * dt * jam, 'fire', t, s);
              if (!f.dead) {
                if (s.burn >= f.burn || f.burnT <= 0) {
                  f.burn = s.burn;
                  f.burnBy = t;
                }
                f.burnT = Math.max(f.burnT, s.burnT);
              }
            }
          }
        continue;
      }
      if (s.spinup) {
        t.spin = Math.min(1, t.spin + dt / s.spinup);
        if (t.spin < 1) {
          t.cd = Math.max(t.cd, 0);
          continue;
        }
      }
      if (err > (s.kind === 'missile' ? 0.6 : 0.12)) {
        if (t.cd < 0) t.cd = 0;
        continue;
      }
      let guard = 4;
      while (t.cd <= 0 && guard--) {
        t.cd += 1 / s.rate;
        if (e.dead) {
          if (t.cd < 0) t.cd = 0;
          break;
        }
        t.shots++;
        this.fireOne(t, s, e);
      }
    }
  }
  fireOne(t, s, e) {
    if (s.kind === 'bullet') {
      let d = s.dmg,
        crit = false;
      if (s.crit && this.R() < s.crit) {
        d *= 2.5;
        crit = true;
      }
      this.emit('fire', { tower: t, k: 'bullet', e, x: e.x, z: e.z, alt: e.alt, crit });
      this.damage(e, d, s.dt, t, s);
      if (s.burn && !e.dead) {
        if (s.burn >= e.burn || e.burnT <= 0) {
          e.burn = s.burn;
          e.burnBy = t;
        }
        e.burnT = Math.max(e.burnT, s.burnT);
      }
      if (s.splash) this.splash(e.x, e.z, s.splash, d * 0.4, s.dt, t, { air: true });
      return;
    }
    if (s.kind === 'shell') {
      const tf = Math.max(0.05, hyp(e.x - t.x, e.z - t.z) / s.speed),
        o = this.lead(e, tf, {}),
        p = this.shoot(t, { k: 'shell', x: t.x, z: t.z, tx: o.x, tz: o.z, tf, dmg: s.dmg, splash: s.splash, dt: s.dt, e, armorPen: s.armorPen });
      this.emit('fire', { tower: t, k: 'shell', x: o.x, z: o.z, tf, p });
      return;
    }
    if (s.kind === 'missile') {
      const p = this.shoot(t, {
        k: 'missile',
        x: t.x,
        z: t.z,
        e,
        sp: s.speed,
        v: 1.2,
        top: s.top, // plonge sur la cible après une montée
        drone: s.drone, // munition rôdeuse : garde l'air tant qu'il n'y a pas de cible
        armorPen: s.armorPen,
        yaw: t.yaw + (this.R() - 0.5) * (s.top ? 0.1 : 0.9),
        h: 0.8,
        dmg: s.dmg,
        splash: s.splash,
        dt: s.dt,
        airMult: s.airMult,
        life: s.drone ? 14 : 6
      });
      this.emit('fire', { tower: t, k: s.drone ? 'drone' : 'missile', x: e.x, z: e.z, p });
      return;
    }
    if (s.kind === 'rail') {
      const a = Math.atan2(e.x - t.x, e.z - t.z),
        sx = Math.sin(a),
        sz = Math.cos(a),
        L = s.range + 1.5;
      t.yaw = a;
      this.emit('fire', { tower: t, k: 'rail', x: t.x + sx * L, z: t.z + sz * L, alt: e.alt });
      for (const f of this.enemies) {
        if (f.dead || f.hid) continue;
        const px = f.x - t.x,
          pz = f.z - t.z,
          al = px * sx + pz * sz,
          pe = Math.abs(px * sz - pz * sx);
        if (al > 0 && al < L && pe < f.E.r + 0.16) this.damage(f, s.dmg * (f === e ? 1 : 0.8), 'ap', t, s);
      }
    }
  }
  flight(t, e, s) {
    return 0.55 + hyp(e.x - t.x, e.z - t.z) / s.speed;
  }
  shoot(t, p) {
    p.id = this.nextId++;
    p.t = 0;
    p.src = t;
    p.px = p.x;
    p.pz = p.z;
    p.py = p.h || 0;
    this.proj.push(p);
    return p;
  }
  stepRocket(t, s, e, dt, o) {
    if (t.salvo > 0) {
      t.sTimer -= dt;
      if (t.sTimer <= 0) {
        t.sTimer = 0.13;
        t.salvo--;
        const a = this.R() * TAU,
          r = Math.sqrt(this.R()) * (s.spread || 0);
        const ok = e && this.valid(t, s, e);
        if (ok) {
          this.lead(e, this.flight(t, e, s), o);
          t.lx = o.x;
          t.lz = o.z;
        }
        const tf = 0.55 + hyp(t.lx - t.x, t.lz - t.z) / s.speed;
        t.shots++;
        const p = this.shoot(t, {
          k: s.salvo === 1 ? 'tactical' : 'rocket',
          x: t.x,
          z: t.z,
          tx: t.lx + Math.cos(a) * r,
          tz: t.lz + Math.sin(a) * r,
          tf,
          dmg: s.dmg,
          splash: s.splash,
          dt: s.dt
        });
        this.emit('fire', { tower: t, k: 'rocket', x: t.lx, z: t.lz, tf, big: s.salvo === 1, p });
      }
      return;
    }
    if (!e) return;
    this.lead(e, this.flight(t, e, s), o);
    if (this.aim(t, o.x, o.z, s.turn, dt) < 0.1 && t.cd <= 0) {
      t.cd = 1 / s.rate;
      t.salvo = s.salvo;
      t.sTimer = 0;
      t.lx = o.x;
      t.lz = o.z;
    }
  }
  stepAura(t, s, dt) {
    let any = false,
      near = null,
      nd = 1e9;
    for (const e of this.enemies) {
      if (e.dead || e.hid || e.s < 0.2) continue;
      const d = hyp(e.x - t.x, e.z - t.z);
      if (d > s.range) continue;
      any = true;
      if (d < nd) {
        nd = d;
        near = e;
      }
      e.slow = Math.max(e.slow, s.slow);
      e.seen = this.t;
      if (e.E.stealth) e.reveal = Math.max(e.reveal, 0.3);
      this.damage(e, s.dps * dt, 'energy', t, s);
    }
    t.active = any;
    if (near) this.aim(t, near.x, near.z, s.turn, dt);
    if (s.pulse) {
      t.pulse -= dt;
      if (t.pulse <= 0 && any) {
        t.pulse = s.pulse;
        for (const e of this.enemies)
          if (!e.dead && !e.hid && hyp(e.x - t.x, e.z - t.z) <= s.range) {
            this.damage(e, s.pulseDmg, 'energy', t, s);
            if (!e.dead) this.stun(e, s.pulseStun);
          }
        this.emit('pulse', { tower: t, r: s.range });
      }
    }
  }
  stepBeams(t, s, dt) {
    const L = this.pick(t, s, s.beams);
    t.targets = L;
    if (!L.length) {
      t.ramp = 0;
      t.active = false;
      return;
    }
    const err = this.aim(t, L[0].x, L[0].z, s.turn, dt);
    if (err > 0.3) return;
    t.active = true;
    t.rm = t.rm || new Map();
    const m = new Map();
    for (const e of L) {
      const r = Math.min(1, (t.rm.get(e.id) || 0) + dt / 2.4);
      m.set(e.id, r);
      this.damage(e, s.dps * (1 + (s.ramp - 1) * r) * dt, s.dt, t, s);
    }
    t.rm = m;
    t.ramp = Math.max(...m.values());
  }

  stepProj(dt) {
    let dead = false;
    for (const p of this.proj) {
      p.t += dt;
      p.px = p.x;
      p.pz = p.z;
      p.py = p.h || 0;
      if (p.k === 'missile') {
        p.life -= dt;
        let e = p.e;
        if (!e || e.dead || e.gone || e.hid) {
          let b = 1e9;
          e = null;
          const R = p.drone ? 6 : 3.5;
          for (const f of this.enemies)
            if (!f.dead && this.visible(f) && !(f.E.fly && (p.top || p.drone))) {
              const d = hyp(f.x - p.x, f.z - p.z);
              if (d < b && d < R) {
                b = d;
                e = f;
              }
            }
          p.e = e;
          if (!e && !p.drone) {
            p.life = Math.min(p.life, 0.35);
          }
        }
        p.v = Math.min(p.sp, p.v + 14 * dt);
        if (e) {
          const w = Math.atan2(e.x - p.x, e.z - p.z),
            d = angd(p.yaw, w),
            m = (3 + p.t * 9) * dt;
          p.yaw += Math.abs(d) < m ? d : Math.sign(d) * m;
          if (p.top || p.drone) {
            // croisière en altitude, puis piqué quand la cible est proche
            const D = hyp(e.x - p.x, e.z - p.z),
              hc = p.drone ? 1.5 : 2.3,
              dive = p.drone ? 1.1 : 1.3;
            p.h += (hc - p.h) * Math.min(1, dt * 3.2);
            if (D < dive) p.h = Math.min(p.h, 0.3 + (hc * D) / dive);
          } else {
            p.h += ((e.alt || 0.15) - p.h) * Math.min(1, dt * (p.t < 0.35 ? -1.5 : 5));
            p.h = Math.min(p.h, 3);
          }
        } else if (p.drone) {
          p.yaw += 1.6 * dt; // tourne en attendant une cible
          p.h += (1.5 - p.h) * Math.min(1, dt * 3);
        }
        p.x += Math.sin(p.yaw) * p.v * dt;
        p.z += Math.cos(p.yaw) * p.v * dt;
        const d = e ? hyp(e.x - p.x, e.z - p.z) : 9;
        if (d < Math.max(0.22, p.v * dt * 1.1) || p.life <= 0) {
          p.dead = dead = true;
          if (e && this.intercept(e, p)) continue;
          const x = e && d < 1 ? e.x : p.x,
            z = e && d < 1 ? e.z : p.z;
          if (e && d < 1 && (p.top || p.drone)) p.h = 0.35; // sur le toit
          this.emit('boom', { x, z, y: p.h, k: 'missile', r: p.splash });
          if (e && d < 1) {
            p.near = 1; // coup au but
            this.damage(e, p.dmg, p.dt, p.src, p);
            this.splash(x, z, p.splash, p.dmg * 0.45, p.dt, p.src, { air: e.E.fly, airOnly: e.E.fly, airMult: p.airMult });
          }
        }
        continue;
      }
      const f = Math.min(1, p.t / p.tf),
        x0 = p.src.x,
        z0 = p.src.z;
      p.x = x0 + (p.tx - x0) * f;
      p.z = z0 + (p.tz - z0) * f;
      p.h =
        p.k === 'shell'
          ? 0.42 * (1 - f) + 0.12 * f
          : p.k === 'tactical'
            ? Math.sin(Math.PI * Math.min(1, f)) * 5 + 0.4 * (1 - f)
            : Math.sin(Math.PI * f) * (1.1 + hyp(p.tx - x0, p.tz - z0) * 0.32) + 0.4 * (1 - f);
      if (f >= 1) {
        p.dead = dead = true;
        if (p.k === 'shell') {
          const e = p.e;
          if (e && !e.dead && !e.gone && !e.hid && hyp(e.x - p.x, e.z - p.z) < 0.5) {
            if (this.intercept(e, p)) continue;
            p.near = 1;
            this.damage(e, p.dmg, p.dt, p.src, p);
            this.emit('boom', { x: e.x, z: e.z, k: 'shell', r: p.splash });
            this.splash(e.x, e.z, p.splash, p.dmg * 0.4, 'he', p.src);
          } else {
            this.emit('boom', { x: p.x, z: p.z, k: 'shell', r: p.splash });
            this.splash(p.x, p.z, p.splash + 0.1, p.dmg * 0.7, p.dt, p.src);
          }
        } else {
          this.emit('boom', { x: p.x, z: p.z, k: p.k, r: p.splash });
          this.splash(p.x, p.z, p.splash, p.dmg, p.dt, p.src, { stun: p.stun });
        }
      }
    }
    if (dead) this.proj = this.proj.filter(p => !p.dead);
  }
  intercept(e, p) {
    if (e.aps > 0) {
      e.aps--;
      if (e.apsCd <= 0) e.apsCd = e.E.aps ? e.E.aps.cd : 9;
      this.emit('aps', { e, x: p.x, z: p.z });
      return true;
    }
    return false;
  }

  stepStrikes(dt) {
    if (!this.strikes.length) return;
    for (const s of this.strikes) {
      s.t -= dt;
      if (s.t > 0) continue;
      s.dead = true;
      if (s.kind === 'disable') {
        for (const id of s.ids) {
          const t = this.towers.find(q => q.id === id);
          if (t) {
            t.off = Math.max(t.off, s.dur);
            if (t.type === 'radar') this.refresh();
            this.emit('towerOff', { tower: t, dur: s.dur });
          }
        }
        continue;
      }
      this.emit('boom', { x: s.x, z: s.z, k: s.kind, r: s.r });
      this.splash(s.x, s.z, s.r, s.dmg, ABILITIES[s.w].dt || 'he', null, {
        air: s.kind === 'bomb' || s.kind === 'cruise',
        armorPen: 0.5,
        w: s.w,
        dx: s.dx,
        dz: s.dz
      });
    }
    this.strikes = this.strikes.filter(s => !s.dead);
  }

  // ------------------------------------------------------------ sauvegarde entre deux vagues
  save() {
    return {
      v: 1,
      level: this.level.id,
      diff: this.diff.id,
      endless: this.endless,
      wave: this.wave,
      money: Math.floor(this.money),
      lives: this.lives,
      maxLives: this.maxLives,
      t: Math.round(this.t),
      kills: this.kills,
      leaks: this.leaks,
      earned: this.earned,
      spent: this.spent,
      cd: { ...this.cd },
      seed: this.R.state(),
      towers: this.towers.map(t => ({
        type: t.type,
        c: t.c,
        r: t.r,
        l: t.level,
        b: t.branch,
        m: t.mode,
        i: t.invested,
        xp: Math.round(t.xp),
        rk: t.rank,
        k: t.kills,
        d: Math.round(t.dealt),
        y: +t.yaw.toFixed(2)
      })),
      // ennemis des vagues précédentes encore en route, et primes pas encore versées
      pend: this.pend || 0,
      en: this.enemies
        .filter(e => !e.dead && !e.gone)
        .map(e => ({
          t: e.type,
          p: e.path,
          s: +e.s.toFixed(2),
          l: +e.lat.toFixed(2),
          x: +e.x.toFixed(2),
          z: +e.z.toFixed(2),
          h: Math.ceil(e.hp),
          m: Math.ceil(e.max),
          b: Math.ceil(e.shield)
        })),
      traps: this.traps.map(t => ({ type: t.type, c: t.c, r: t.r, ch: t.charges, hp: t.hp })),
      // bombes, obus et missiles des pouvoirs déjà lancés
      st: this.strikes
        .filter(s => s.w)
        .map(s => ({ k: s.kind, w: s.w, t: +s.t.toFixed(2), x: +s.x.toFixed(2), z: +s.z.toFixed(2), r: s.r, d: Math.round(s.dmg) })),
      // canonnière encore en orbite
      gs: this.gunships.map(g => ({ x: +g.x.toFixed(2), z: +g.z.toFixed(2), t: +g.t.toFixed(2), dm: +g.dm.toFixed(3) })),
      stat: this.stat
    };
  }
  load(s) {
    s = { ...s };
    this.wave = s.wave;
    this.state = 'ready';
    for (const a of s.towers) {
      const t = this.place(a.type, a.c, a.r, true);
      if (!t) {
        s.money += a.i || 0; // la case n'existe plus (carte modifiée) : la tour est remboursée
        continue;
      }
      Object.assign(t, { level: a.l, branch: a.b, mode: a.m, invested: a.i, xp: a.xp, rank: a.rk, kills: a.k, dealt: a.d, yaw: a.y });
    }
    for (const a of s.traps || []) {
      const t = this.place(a.type, a.c, a.r, true);
      if (t) {
        t.charges = a.ch;
        t.hp = a.hp;
      }
    }
    Object.assign(this, {
      money: s.money,
      lives: Math.max(1, Math.min(this.maxLives, s.lives + this.maxLives - (s.maxLives ?? this.maxLives))),
      t: s.t || 0,
      kills: s.kills,
      leaks: s.leaks,
      earned: s.earned,
      spent: s.spent,
      cd: { ...this.cd, ...s.cd },
      stat: s.stat || this.stat
    });
    this.refresh();
    if (this.wave > 0) this.cleared = this.wave;
    for (const a of s.en || []) {
      const fly = ENEMIES[a.t].fly,
        e = this.addEnemy(a.t, a.p, fly ? 0 : a.s, fly ? { x: a.x, z: a.z } : { lat: a.l });
      if (fly) {
        e.lat = 0; // repart exactement d'où il était
        this.move(e, 0);
        e.px = e.x;
        e.pz = e.z;
      }
      e.hp = a.h;
      e.max = a.m;
      e.shield = a.b;
    }
    for (const q of Array.isArray(s.st) ? s.st : [])
      if (q && BOOMS.includes(q.k) && ABILITIES[q.w] && [q.t, q.x, q.z, q.r, q.d].every(Number.isFinite))
        this.strikes.push({ t: q.t, x: q.x, z: q.z, r: q.r, dmg: q.d, kind: q.k, w: q.w });
    for (const g of Array.isArray(s.gs) ? s.gs : []) {
      if (!g || ![g.x, g.z, g.t, g.dm].every(Number.isFinite)) continue;
      const A = ABILITIES.ac130,
        o = { id: this.nextId++, t: g.t, x: g.x, z: g.z, R: A.r, dur: A.dur, dm: g.dm, next: [g.t + 0.2, g.t + 0.5, g.t + 1], n: 0 };
      this.gunships.push(o);
    }
    if (this.enemies.length) {
      this.state = 'run';
      this.cleared = 0;
      this.pend = s.pend || 0;
    } else this.money += s.pend || 0;
    this.events.length = 0;
    for (const g of this.gunships) this.emit('ac130', { g }); // l'affichage recrée l'avion
    this.R.set(s.seed || 1); // en dernier : poser des tours consomme de l'aléa
  }
}
