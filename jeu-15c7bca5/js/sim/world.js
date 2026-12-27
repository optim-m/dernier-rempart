// Simulation pure (aucun rendu, aucun DOM) : pas fixe, déterministe, testable dans Node.
import { TOWERS, TRAPS, towerStats, upgradeCost } from '../data/towers.js';
import { ENEMIES, MULT } from '../data/enemies.js';
import { ABILITIES } from '../data/tech.js';
import { DIFFS } from '../data/levels.js';
import { buildMap, T_FREE, T_ROAD } from './map.js';
import { makeWave, hpScale, goldScale, rankOf, mass, isLine, respite } from './waves.js';
import { rng } from './rng.js';
import { Traffic, WALK, FREIN, SERRE, WING, COULOIR, ecart, fonce } from './traffic.js';

export const DT = 1 / 30;
/** gain de portée d'une tour posée sur une hauteur */
export const HIGH = 0.15;
/** profondeur (cases) à laquelle un ennemi disparaît dans un tunnel : on le voit encore sous l'arche */
export const DEEP = 0.6;
/** récupération d'un ennemi sonné : secondes d'étourdissement oubliées par seconde de mouvement (deux obusiers ne bloquent pas une colonne) */
const RECOVER = 1.5;
/** cases à parcourir sur la carte avant d'être pris pour cible : la bataille se voit, elle ne se joue pas hors du cadre (moins au début de la campagne) */
export const front = level => (level.id < 16 || level.id === 19 ? 1.6 : 3);
/** sauf à bout portant : à moins de cette distance d'une tour, il lui suffit d'être sur la carte */
const CLOSE = 1.6;
/** cases de route entre l'entrée d'un paquet et le bord de la carte, quand l'affichage n'en décide pas (World.vue) : ce que montre la vue d'ensemble */
const VENUE = 3;
/** jamais plus loin en arrière, ni plus près du bord que cela */
const LOIN = 10,
  PRES = 0.6;
/** débarquement : la troupe n'a pas de chemin à regagner avant la carte, l'aviation si ; elle lui laisse ces secondes, sinon tout arrive ensemble */
const LARGE = 4.5;
/** dans une barge, un engin prend toute la largeur : ceux qui marchaient à ses flancs le suivent, par rangs de trois */
const enFile = (m, E) => {
  const [, d] = m[0],
    fin = Math.max(d + E.rear, ...m.map(q => q[1])) + 0.3;
  let n = 0;
  return m.map((q, i) => (i && q[1] > d - E.front && q[1] < d + E.rear ? [q[0], fin + Math.floor(n / 3) * 0.36, ((n++ % 3) - 1) * 0.5, q[3]] : q));
};
/** champ libre : secondes avant que la vague suivante parte d'elle-même, le temps de voir tomber le dernier */
export const RELAIS = 0.6;
/** même moment, vagues lancées à la main : secondes au bout desquelles la prime d'appel anticipé est épuisée */
const CALME = 12;
/** jamais plus d'ennemis vivants à la fois (hommes encore à bord des transports compris) : les paquets suivants attendent leur tour */
export const CROWD = 320;
/** même plafond pour une vague appelée en avance tant qu'une plus ancienne tient : son surplus attend hors de la carte, l'entrée reste continue */
export const MELEE = 200;
/** vagues qui entrent en même temps, au plus : celle en cours et trois de mieux ; les suivantes attendent que la plus ancienne ait fini d'entrer */
export const FRONT = 4;
/** coup direct d'un pouvoir : le point d'impact est dans la caisse de l'engin (tube non compris), à une main près ; dx, dz : de l'impact à son centre */
const struck = (e, dx, dz) => {
  const E = e.E,
    al = -dx * e.dx - dz * e.dz;
  return E.len ? al < E.front * 0.75 + 0.12 && al > -E.rear - 0.12 && Math.abs(dz * e.dx - dx * e.dz) < E.hw + 0.12 : dx * dx + dz * dz < 0.36;
};
/** nombre de morts d'une même salve qui mérite d'être signalé à l'affichage (évènement salvo) */
export const MASSACRE = 12;
/** ce qui reste de force à une balle après chaque homme traversé */
const THRU = 0.6;
/** part des hommes tués à bord quand leur transport est détruit, selon le type de dégâts */
const ABOARD = { he: 0.55, ap: 0.3, fire: 0.4, energy: 0.1, bullet: 0.15 };
const RANKS = [0, 1, 2.6, 6]; // paliers d'expérience (x coût cumulé de la tour x 9)
/** explosions des pouvoirs du commandant */
const BOOMS = ['bomb', 'gau8', 'cruise', 'gun25', 'gun40', 'gun105'];
// Math.hypot est plusieurs fois plus lent
const hyp = (x, z) => Math.sqrt(x * x + z * z),
  clamp = (v, a, b) => (v < a ? a : v > b ? b : v),
  TAU = Math.PI * 2;
const angd = (a, b) => {
  let d = (b - a) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return d;
};

/** tous les champs qu'une arme peut avoir : même forme pour toutes les tours, lectures plus rapides */
const STATS = {
  dmg: undefined,
  rate: undefined,
  range: undefined,
  pierce: undefined,
  dt: undefined,
  cost: undefined,
  name: undefined,
  desc: undefined,
  burn: undefined,
  burnT: undefined,
  splash: undefined,
  frag: undefined,
  armorPen: undefined,
  crit: undefined,
  reveal: undefined,
  dps: undefined,
  arc: undefined,
  stun: undefined,
  slow: undefined,
  pulse: undefined,
  pulseStun: undefined,
  pulseDmg: undefined,
  ramp: undefined,
  beams: undefined,
  salvo: undefined,
  spread: undefined,
  bDmg: undefined,
  bRange: undefined,
  bRate: undefined,
  bounty: undefined,
  kind: undefined,
  air: undefined,
  ground: undefined,
  minRange: undefined,
  speed: undefined,
  airMult: undefined,
  turn: undefined,
  spinup: undefined,
  top: undefined,
  drone: undefined,
  soft: undefined
};

/** copie des décomptes : la partie qui continue ne doit pas modifier celle qui est enregistrée */
const tallies = s => ({ byType: { ...s?.byType }, dmg: { ...s?.dmg } });
/** au centième : les fractions de point du QG ne doivent pas dériver */
const cent = v => Math.round(v * 100) / 100;
/** un piège barre toute la route : le décalage latéral d'un véhicule ne permet pas de l'éviter */
const onTrap = (e, t, r) => hyp(e.x - t.x, e.z - t.z) < r + (e.E.cls === 'inf' ? 0 : Math.abs(e.lat) * 0.8);

export class World {
  constructor(level, opt = {}) {
    this.level = level;
    this.front = front(level);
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
    this.mass = mass(level);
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
    this.cours = []; // vagues en cours, de la plus ancienne à la dernière lancée (voir enCours)
    this.wing = 0; // dernier couloir aérien attribué
    this.tails = []; // par route : dernier entré, dernier engin entré
    this.traffic = new Traffic(this);
    // sur chaque route, où l'ennemi arrive à portée des tours, puis par où entrent les paquets : juste avant la carte ; sous terre, près de la
    // bouche, pour une route née dans un tunnel ; dans la cale, pour une barge
    const sous = p => p.hid.find(h => h[0] < 0);
    this.prises = this.map.paths.map(p => (sous(p) ? sous(p)[1] - DEEP : p.seen ? p.seen + this.front : 0));
    this.portes = this.map.paths.map((p, i) => (sous(p) ? this.prises[i] - FREIN - 0.1 : p.seen ? p.seen - VENUE : (p.cale ?? 0.25) - 0.25));
    this.vue = null; // (route, vol) => abscisse juste hors de l'image : posée par l'affichage (ui/entree.js)
    this.terre = false; // plus un ennemi au jour à ce pas (voir desert)
    if (opt.save) this.load(opt.save);
  }
  /** renvoie l'évènement : une explosion y ajoute ensuite le nombre de ses victimes (kills) */
  emit(t, o) {
    o.t = t;
    this.events.push(o);
    return o;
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
    this.traffic.walls();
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
    this.traffic.walls();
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
          ...STATS,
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
          drone: T.drone,
          soft: b.soft ?? T.soft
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
      if (s.frag) s.frag *= 1 + k.explo * 0.02;
    }
  }

  // ------------------------------------------------------------ vagues
  preview(w = this.wave + 1) {
    return makeWave(this.level, w, this.map.paths.length);
  }
  get lastWave() {
    return this.level.waves;
  }
  /** à tout moment, tant qu'il reste une vague : pendant qu'une autre entre, et plusieurs d'affilée */
  canCall() {
    return (this.state === 'ready' || this.state === 'run') && (this.endless || this.wave < this.lastWave);
  }
  /** répit accordé une fois la dernière vague entrée (s) ; plus elle met de temps à entrer, plus il est court */
  repit() {
    return Math.max(10, respite(this.level) - 0.2 * Math.max(0, this.t - (this.tCall ?? this.t) - 20));
  }
  /**
   * Prime d'appel : le répit que le joueur abandonne ; entier tant que la dernière vague n'a pas fini d'entrer. Versée aussitôt pour les vagues qui entrent
   * ensemble (FRONT), à son tour pour chacune des suivantes : en appeler dix d'un coup n'avance pas de quoi s'armer contre elles.
   */
  callBonus() {
    const s = this.spawn.length ? this.repit() : this.countdown;
    return s > 0 ? Math.ceil(s * (1.6 + this.wave * 0.12)) : 0;
  }
  /** vagues dont il reste quelqu'un, de la plus ancienne à la dernière lancée ; n : combien, dont a encore attendus */
  enCours() {
    const L = this.cours;
    for (const v of L) v.a = 0;
    for (const q of this.spawn) if (q.vague) q.vague.a += q.left;
    for (const v of L) v.n = v.a;
    for (const e of this.enemies) if (e.vague && !e.dead && !e.gone) e.vague.n++;
    return L.every(v => v.n) ? L : (this.cours = L.filter(v => v.n));
  }
  /**
   * Vague réellement atteinte : appelée en avance, une vague ne compte qu'une fois les précédentes tombées. Sert au record du mode sans fin et à la force
   * des pouvoirs, qu'une rafale d'appels ne doit pas gonfler.
   */
  get palier() {
    const L = this.enCours();
    let i = 0;
    while (i + 1 < L.length && L[i + 1].seule) i++;
    return L.length ? L[i].w : this.wave;
  }
  /** appelle la vague suivante ; seule : elle part d'elle-même, à la fin du répit */
  callWave(seule = false) {
    if (!this.canCall()) return false;
    this.mark = this.save(); // point de reprise : juste avant la vague
    const b = this.callBonus();
    this.wave++;
    this.tCall = this.t;
    this.state = 'run';
    this.countdown = -1;
    // à son heure, elle donne ses barèmes aux retardataires de la précédente ; appelée en avance, chacune garde les siens
    if (seule) for (const v of this.cours) if (v.rang === this.wave - 1) v.rang = this.wave;
    const v = this.ouvre(this.wave, seule);
    v.prime = b;
    this.attend(v, 0);
    this.pend = (this.pend || 0) + v.W.bonus;
    this.emit('wave', { wave: v.W, bonus: b, seule });
    return true;
  }
  /** nouvelle vague en cours : numéro, composition W, effectif, rang dont elle suit les barèmes (PV, primes), prime d'appel à verser */
  ouvre(w, seule, rang = w) {
    const W = (this.cur = makeWave(this.level, w, this.map.paths.length)),
      v = { w, rang, seule, W, tot: W.packs.reduce((a, q) => a + q.n, 0), n: 0, a: 0, prime: 0 };
    this.cours.push(v);
    return v;
  }
  /** met en attente les paquets d'une vague lancée depuis t secondes ; seul(i) : le paquet de rang i n'est pas encore entré */
  attend(v, t, seul = () => true) {
    v.W.packs.forEach((q, i) => seul(i) && this.spawn.push({ ...q, i, left: q.n, timer: q.at + this.large(q) - t, k: v.W.tough, vague: v }));
  }
  /** retard d'un aéronef sur son heure d'entrée, quand la troupe débarque */
  large(q) {
    return q.air && this.map.paths[q.path]?.cale !== undefined ? LARGE : 0;
  }
  addEnemy(type, path, s = 0, opt = {}) {
    const E = ENEMIES[type],
      rang = opt.vague ? opt.vague.rang : this.wave,
      h =
        hpScale(this.level, rang || 1, this.diff) *
        (E.boss ? 1 / Math.sqrt(Math.max(1, hpScale(this.level, rang, { hp: 1 }) / this.level.f)) : isLine(type) ? 1 / this.mass : (opt.k ?? 1)) *
        (E.fly ? this.map.air[path].tient : 1);
    const inf = E.cls === 'inf',
      // aéronefs : au-dessus de la route, chacun son couloir, loin de celui du précédent (suite du nombre d'or)
      lat =
        opt.lat ?? (E.fly ? ((this.wing = (this.wing + 0.618) % 1) - 0.5) * 2 * (COULOIR[type] || 0) : (this.R() - 0.5) * (inf ? WALK * 1.8 : 0.08)),
      jit = opt.jit ?? this.R() - 0.5; // un groupe de combat marche du même pas
    const e = {
      id: this.nextId++,
      type,
      E,
      path,
      way: E.fly ? this.map.air[path] : this.map.paths[path], // sa route : au sol, ou la ligne de vol au-dessus d'elle
      s,
      lat,
      hp: E.hp * h,
      max: E.hp * h,
      shield: (E.shield || 0) * h,
      shieldMax: (E.shield || 0) * h,
      speed: E.speed * (this.diff.speed || 1) * (1 + jit * (inf ? 0.08 : 0.03)) * (E.fly ? this.map.air[path].allure : 1),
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
      alt: E.fly ? E.alt + (E.boss ? 0 : (((this.nextId * 0.618) % 1) - 0.5) * 0.1) : 0, // un rien d'écart : une escadrille ne vole pas à plat
      k: opt.k ?? 1, // engin renforcé : autant de fois les PV et la prime ordinaires
      vague: opt.vague || null, // la sienne (voir cours)
      // marche : voir traffic.js
      home: opt.home ?? lat, // place dans le rang (décalage latéral voulu)
      latT: lat, // décalage visé à cet instant
      latV: 0, // vitesse latérale, lissée
      rate: 0.6, // vitesse latérale permise
      hold: Infinity, // vitesse imposée par ce qui précède
      lag: 0, // retard sur son groupe, à rattraper
      lead: opt.lead || null, // engin escorté
      ds: opt.ds || 0, // recul par rapport à lui
      sq: opt.sq || 0, // groupe de combat
      side: 0,
      by: null,
      wait: 0,
      pass: 0,
      late: 0, // arrêt au débouché sur un tronc commun (s)
      due: 0, // et l'avance que cela lui donne
      v: undefined, // vitesse réelle au dernier pas
      // le reste est rempli plus tard ; déclaré ici pour que tous les ennemis aient la même forme (lectures plus rapides)
      len: 0,
      hit: -9,
      healed: -9,
      empSlow: 0,
      gone: false,
      elan: 0, // aéronef : abscisse où il arrive en vue des tours et reprend son allure
      _dt: -1,
      _dn: 0
    };
    e.len = e.way.length;
    if (E.fly) e.elan = this.vol(e);
    this.move(e, 0);
    e.px = e.x;
    e.pz = e.z;
    this.enemies.push(e);
    this.emit('spawn', { e });
    return e;
  }
  move(e, ds) {
    e.s += ds;
    const p = e.way,
      o = p.at(e.s, e.lat, this._o);
    // sous terre : ni visible ni touchable
    if (p.hid.length) {
      e.hid = false;
      for (const h of p.hid) if (e.s > h[0] + DEEP && e.s < h[1] - DEEP) e.hid = true;
    }
    e.x = o.x;
    e.z = o.z;
    e.dx = o.dx;
    e.dz = o.dz;
    e.prog = e.len - e.s;
  }

  // ------------------------------------------------------------ dégâts
  /**
   * o : options de l'arme (armorPen, airMult, soft = coefficient contre l'infanterie) et, pour le rendu de la mort, w = arme, dx/dz = direction du coup,
   * near = proximité du centre de l'explosion (0 à 1)
   */
  damage(e, dmg, dt, src, o = {}) {
    if (e.dead || e.gone || dmg <= 0) return 0;
    const E = e.E;
    let m = MULT[dt][E.cls];
    if (o.airMult && E.cls === 'air') m *= o.airMult;
    if (o.soft && E.cls === 'inf') m *= o.soft;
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
    let g =
      E.gold *
      goldScale(this.level, e.vague ? e.vague.rang : this.wave) *
      this.diff.gold *
      (1 + this.tech.bounty * 0.04) *
      (src && src.bounty ? 1 + src.bounty : 1);
    g *= isLine(e.type) ? 1 / this.mass : e.k;
    // la fraction est tirée au sort : un fantassin rapporte parfois un crédit, parfois deux ou trois, parfois rien en fin de campagne
    g = E.boss ? Math.round(E.gold) : Math.floor(g) + (this.R() < g % 1 ? 1 : 0);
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
    if (E.drops) this.unload(e, src, dt, o);
  }
  /** transport détruit : les hommes sautent des deux côtés ; ce qui a percé la tôle en a tué une partie à bord */
  unload(e, src, dt, o) {
    const D = e.E.drops,
      p = Math.min(0.9, ABOARD[dt] * (o.near > 0.8 ? 1.25 : 1)),
      sq = this.nextId++,
      jit = this.R() - 0.5,
      n = Math.min(D.n, CROWD - this.enemies.length);
    for (let i = 0; i < n; i++) {
      const row = i >> 1,
        k = i % 2 ? 1 : -1,
        lat = Math.max(-0.62, Math.min(0.62, e.lat + k * (e.E.hw + 0.1 + 0.08 * this.R()))),
        q = this.addEnemy(D.type, e.path, Math.max(0, e.s + e.E.front * 0.4 - row * 0.3 - 0.08 * this.R()), {
          lat,
          home: k * (0.16 + 0.34 * this.R()),
          jit,
          sq,
          vague: e.vague
        });
      if (this.R() < p) this.kill(q, src, dt, { w: o.w || (src && src.type), dx: o.dx, dz: o.dz, near: o.near }, q.max * (1 + this.R()));
    }
  }
  /**
   * Explosion : dégâts pleins au centre, 45 % au bord. o.frag : rayon des éclats, qui ne fauchent que l'infanterie (pleins jusqu'à la moitié du rayon).
   * o.core : coup direct, facteur sur l'engin que le projectile touche en plein (voir struck) ; un boss encaisse presque tout.
   * Renvoie le nombre de tués.
   */
  splash(x, z, r, dmg, dt, src, o = {}) {
    const L = this.enemies,
      frag = Math.max(r, o.frag || 0),
      k0 = this.kills;
    for (let i = 0, N = L.length; i < N; i++) {
      const e = L[i];
      if (e.dead || e.gone || e.hid) continue;
      const E = e.E,
        inf = E.cls === 'inf',
        R = inf ? frag : r,
        ex = e.x - x,
        ez = e.z - z,
        lim = R + E.r * 0.6;
      if (ex > lim || ex < -lim || ez > lim || ez < -lim || (E.fly ? !o.air : o.airOnly)) continue;
      const D = hyp(ex, ez),
        d = D - E.r * 0.6;
      if (d < R) {
        const n = 1 - Math.max(0, d) / R,
          far = D > 0.02,
          hit = !o.core || inf || !struck(e, ex, ez) ? 1 : E.boss ? 1.25 : o.core;
        this.damage(e, hit * dmg * (inf && o.frag ? Math.min(1, 0.4 + 1.2 * n) : 0.45 + 0.55 * n), dt, src, {
          ...o,
          near: n,
          dx: far ? ex / D : (o.dx ?? e.dx),
          dz: far ? ez / D : (o.dz ?? e.dz)
        });
        if (o.stun && !e.dead) this.stun(e, o.stun);
      }
    }
    return this.kills - k0;
  }
  /** compte les morts d'une salve entière (roquettes, bombes, obus d'une même passe) et signale une seule fois un massacre */
  tally(sv, x, z, n, k) {
    if (!sv || !n) return;
    sv.n += n;
    if (sv.n >= MASSACRE && !sv.told) {
      sv.told = true;
      this.emit('salvo', { x, z, n: sv.n, k });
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
    const lv = 1 + rankOf(this.level) * 0.09 + this.palier * 0.05,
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
        sv = { n: 0 },
        N = 8;
      for (let i = 0; i < N; i++) {
        const f = (i / (N - 1) - 0.5) * A.len;
        this.strikes.push({
          t: 1.5 + i * 0.11,
          x: x + q.dx * f + (this.R() - 0.5) * 0.3,
          z: z + q.dz * f + (this.R() - 0.5) * 0.3,
          r: A.r,
          f: A.frag,
          dmg: A.dmg * dm,
          kind: 'bomb',
          w: 'strike',
          sv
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
        sv = { n: 0 },
        N = A.n;
      for (let i = 0; i < N; i++) {
        const f = (0.5 - i / (N - 1)) * A.len; // à contresens des ennemis
        this.strikes.push({
          t: A.delay + (i / (N - 1)) * A.dur,
          x: q.x + q.dx * f + (this.R() - 0.5) * 0.5,
          z: q.z + q.dz * f + (this.R() - 0.5) * 0.5,
          r: A.r,
          f: A.frag,
          dmg: A.dmg * dm,
          kind: 'gau8',
          w: 'a10',
          dx: -q.dx,
          dz: -q.dz,
          sv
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
    this.strikes.push({ t: 1.9, x, z, r: A.r, f: A.frag, dmg: A.dmg * dm, kind: 'cruise', w: 'cruise' });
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
        this.strikes.push({ t: W.tf, x, z, r: W.r, f: W.frag, dmg: W.dmg * g.dm, kind: W.k, w: 'ac130' });
        this.emit('gunship', { g, k: W.k, x, z, tf: W.tf });
      }
      if (g.t > g.dur + 1.5) g.dead = true;
    }
    if (this.gunships.some(g => g.dead)) this.gunships = this.gunships.filter(g => !g.dead);
  }

  // ------------------------------------------------------------ ciblage
  /** un point survolé est-il dans le cadre ? en vol on paraît plus haut dans l'image : d'autant plus loin du bord que l'on a de l'altitude */
  over(x, z, alt) {
    return x > -0.4 && x < this.map.W - 0.6 && z > alt * 0.8 - 1.2 && z < this.map.H - 0.6;
  }
  /** l'ennemi est-il assez entré sur la carte pour être engagé ? */
  framed(e) {
    if (e.E.fly) return e.s >= e.elan;
    const p = this.map.paths[e.path].seen;
    return e.s > (p ? p + this.front : 0.2);
  }
  /** a-t-il passé le bord de la carte ? (ennemi au sol) */
  inside(e) {
    return e.s > this.map.paths[e.path].seen;
  }
  /** à bout portant, une tour n'attend pas : posée à l'entrée, elle resterait muette devant des hommes qui passent sous son nez */
  close(t, e) {
    return !e.E.fly && this.inside(e) && (e.x - t.x) ** 2 + (e.z - t.z) ** 2 < CLOSE * CLOSE;
  }
  /** t : la tour qui regarde, s'il y en a une */
  visible(e, t) {
    return !e.hid && (e.vis || e.reveal > 0) && (this.framed(e) || (t !== undefined && this.close(t, e)));
  }
  /** note d'une cible selon la consigne de la tour : la plus petite l'emporte */
  score(t, e) {
    switch (t.mode) {
      case 'last':
        return -e.prog;
      case 'strong':
        return -e.hp - e.shield + e.prog * 1e-3;
      case 'weak':
        return e.hp;
      case 'close':
        return hyp(e.x - t.x, e.z - t.z);
      case 'air':
        return (e.E.fly ? 0 : 1e6) + e.prog;
      case 'cluster':
        return this.traffic.density(e) * -100 + e.prog;
    }
    return e.prog;
  }
  /** à portée, visible et du bon milieu */
  inRange(t, s, e) {
    if (e.dead || e.gone || e.s < 0.2 || (e.E.fly ? !s.air : !s.ground) || !this.visible(e, t)) return false;
    const R = s.range + e.E.r * 0.5,
      dx = e.x - t.x,
      dz = e.z - t.z;
    if (dx > R || dx < -R || dz > R || dz < -R) return false;
    const d = dx * dx + dz * dz;
    return d <= R * R && d >= s.minRange * s.minRange;
  }
  pick(t, s, n = 1) {
    if (n === 1) {
      let b = null,
        bk = 0;
      for (const e of this.enemies) {
        if (!this.inRange(t, s, e)) continue;
        const k = this.score(t, e);
        if (!b || k < bk) {
          bk = k;
          b = e;
        }
      }
      return b;
    }
    const c = [];
    for (const e of this.enemies) if (this.inRange(t, s, e)) c.push([this.score(t, e), e]);
    return c
      .sort((a, b) => a[0] - b[0])
      .slice(0, n)
      .map(a => a[1]);
  }
  /** fauchage : la cible vient de tomber, l'arme passe à la plus proche de son axe parmi les premiers rangs, sans perdre une balle */
  sweepTo(t, s, e) {
    let b = null,
      bk = 1e9;
    const lim = t.mode === 'first' ? e.prog + 2.2 : 1e9;
    for (const f of this.enemies) {
      if (!this.inRange(t, s, f) || (t.mode === 'air' && !f.E.fly) || f.prog > lim) continue;
      const k = Math.abs(angd(t.yaw, Math.atan2(f.x - t.x, f.z - t.z)));
      if (k < bk) {
        bk = k;
        b = f;
      }
    }
    return bk < 0.32 ? b : null;
  }
  /** hommes alignés derrière la cible, que la même balle traverse (au plus n), du plus proche au plus loin */
  through(t, e, n) {
    if (e.E.cls !== 'inf') return null;
    const dx = e.x - t.x,
      dz = e.z - t.z,
      D = hyp(dx, dz) || 1,
      ux = dx / D,
      uz = dz / D,
      o = [];
    for (const f of this.enemies) {
      if (f === e || f.dead || f.gone || f.hid || f.E.cls !== 'inf' || !this.inside(f)) continue;
      const px = f.x - t.x,
        pz = f.z - t.z,
        al = px * ux + pz * uz - D;
      if (al < 0.02 || al > 1.6 || Math.abs(px * uz - pz * ux) > 0.14) continue;
      o.push([al, f]);
    }
    if (!o.length) return null;
    return o
      .sort((a, b) => a[0] - b[0])
      .slice(0, n)
      .map(a => a[1]);
  }
  valid(t, s, e) {
    if (!e || e.dead || e.gone || !this.visible(e, t)) return false;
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
    const q = e.way.at(e.s + v * tf, e.lat, this._o);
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
      const suite = this.endless || this.wave < this.lastWave;
      if (!this.enemies.length && !this.cleared) {
        this.cleared = this.wave;
        if (!(this.countdown >= 0 && this.countdown < CALME)) this.countdown = CALME;
        // vagues enchaînées : le joueur ne peut plus appeler la suivante en avance ici, la moitié de cette prime lui est versée d'office
        const b = (this.pend || 0) + (this.autoWave && suite ? Math.round(this.callBonus() / 2) : 0);
        this.pend = 0;
        this.money += b;
        this.earned += b;
        this.emit('cleared', { wave: this.wave, bonus: b });
        if (!suite) {
          this.state = 'won';
          this.emit('won', { stars: this.stars() });
          return;
        }
      }
      if (suite) {
        // des ennemis tiennent encore : la vague suivante n'attend pas leur fin ; vague longue à entrer, répit plus court
        if (this.countdown < 0) this.countdown = this.repit();
        if (this.autoWave && this.desert()) this.countdown = Math.min(this.countdown, RELAIS); // champ libre : elle part aussitôt
        this.countdown = Math.max(0, this.countdown - dt);
        if (this.countdown === 0 && this.autoWave) this.callWave(true);
      }
    }
  }
  /** retire les ennemis détruits ou passés */
  sweep() {
    if (this.enemies.some(e => e.dead || e.gone)) this.enemies = this.enemies.filter(e => !e.dead && !e.gone);
  }
  stars() {
    const f = Math.ceil(this.lives) / this.maxLives; // le point entamé compte, comme à l'affichage
    return f >= 0.9 ? 3 : f >= 0.5 ? 2 : 1;
  }

  /** ennemis vivants, plus les hommes encore à bord des transports : tous peuvent se retrouver sur le terrain */
  crowd() {
    let n = this.enemies.length;
    for (const e of this.enemies) if (e.E.drops && !e.dead) n += e.E.drops.n;
    return n;
  }
  /** plus personne à combattre, terrain vide ou derniers ennemis sous terre : ni la vague ni le paquet suivant n'attendent leur heure */
  desert() {
    return !this.enemies.some(e => !e.hid);
  }
  stepSpawn(dt) {
    if (!this.spawn.length) return;
    this.cleared = 0;
    const [tete] = this.enCours(),
      F = this.cours.filter(v => v.a),
      dernier = F[FRONT],
      fin = this.spawn.findIndex(q => q.vague === dernier),
      L = dernier ? this.spawn.slice(0, fin) : this.spawn; // les suivantes attendent leur tour
    for (let i = 0; i < FRONT && i < F.length; i++) {
      this.money += F[i].prime;
      this.earned += F[i].prime;
      F[i].prime = 0;
    }
    if (this.desert()) {
      const t = Math.min(...L.map(q => q.timer));
      if (t > 0) for (const q of L) q.timer -= t;
    }
    const busy = this._busy || (this._busy = []);
    let room = -1;
    busy.length = 0;
    for (const q of L) {
      q.timer -= dt;
      const gate = this.traffic.net.entry[q.path] + (q.air ? 50 : 0);
      if (q.timer > 0 || busy[gate]) continue;
      busy[gate] = true; // un paquet à la fois par entrée, au sol comme en l'air ; les suivants attendent, dans l'ordre
      if (room < 0) room = CROWD - this.crowd();
      let load = q.n;
      for (const m of q.m) load += ENEMIES[m[0]].drops?.n || 0;
      if (load > room - (q.vague?.seule === false && q.vague !== tete ? CROWD - MELEE : 0)) continue;
      const s = q.air ? 0 : this.entree(q.path);
      if (!(q.air ? this.libre(q) : this.open(q, s))) continue;
      room -= load;
      this.deploy(q, s);
    }
    if (this.spawn.some(q => q.left <= 0)) this.spawn = this.spawn.filter(q => q.left > 0);
  }
  /** cases qui restent à un ennemi avant d'arriver à portée des tours : il les parcourt au pas de course */
  approche(e) {
    return (e.E.fly ? e.elan : this.prises[e.path]) - e.s;
  }
  /** abscisse où entre un paquet au sol : juste hors de l'image quand l'affichage la connaît, jamais sur la carte */
  entree(path) {
    const porte = this.portes[path],
      b = this.map.paths[path].seen;
    return !b || porte > b ? porte : clamp(this.vue ? this.vue(path) : porte, b - LOIN, b - PRES);
  }
  /** abscisse où un aéronef entre dans le cadre */
  vol(e) {
    const o = this._o;
    let s = 0;
    while (s < e.len && !this.over(e.way.at(s, e.lat, o).x, o.z, e.alt)) s += 0.2;
    return s;
  }
  /** aéronef qui arrive : il se montre juste hors de l'image, derrière celui qui le précède */
  decolle(e, T) {
    const [long, large] = WING[e.type],
      vol = { at: (s, o) => e.way.at(s, e.lat, o), sol: s => e.way.sol(s), fin: e.elan, alt: e.alt, large: large / 2, long },
      f = T.air;
    e.s = clamp((this.vue ? this.vue(e.path, vol) : e.elan - VENUE) - long / 2, -LOIN, e.elan - PRES);
    if (f && !f.dead && !f.gone) e.s = Math.min(e.s, f.s - ecart(f.type, e.type));
    this.move(e, 0);
    e.px = e.x;
    e.pz = e.z;
    T.air = e;
    T.de = e.s;
  }
  /** le ciel est dégagé à l'entrée : l'appareil qui précède a pris sa distance */
  libre(q) {
    const T = this.tails[this.traffic.net.entry[q.path]],
      f = T?.air;
    return !f || f.dead || f.gone || f.s - T.de >= ecart(f.type, q.m[0][0]);
  }
  /** l'entrée de la route est dégagée : le paquet précédent a fini d'entrer, et l'engin qui précède a pris sa distance ; s : place de l'entrée */
  open(q, s) {
    const T = this.tails[this.traffic.net.entry[q.path]];
    if (!T) return true;
    const a = T.last,
      v = T.veh;
    if (a && !a.dead && !a.gone && a.s < s + 0.35) return false;
    return !v || v.dead || v.gone || v.s > s + v.E.rear + (ENEMIES[q.m[0][0]].len ? 0.35 : 0.1);
  }
  /** fait entrer un paquet entier, en formation, sa tête à l'abscisse s */
  deploy(q, s = this.entree(q.path)) {
    const sq = this.nextId++,
      jit = this.R() - 0.5,
      gate = this.traffic.net.entry[q.path],
      T = this.tails[gate] || (this.tails[gate] = {}),
      { cale } = this.map.paths[q.path],
      tete = ENEMIES[q.m[0][0]],
      serre = !tete.len && (s < this.prises[q.path] - FREIN || s < cale) ? fonce(tete.speed) : 1; // à la course, le groupe se resserre en entrant
    let lead = null,
      last = null;
    for (const [type, ds, lat, k] of s < cale && tete.len ? enFile(q.m, tete) : q.m) {
      const fly = ENEMIES[type].fly,
        e = this.addEnemy(
          type,
          q.path,
          fly ? 0 : s - ds * serre,
          fly
            ? { vague: q.vague }
            : {
                vague: q.vague,
                lat: s < cale ? lat * SERRE : lat,
                home: lat,
                jit,
                sq,
                k: ENEMIES[type].len && !ENEMIES[type].boss ? q.k : 1,
                lead: k >= 0 ? lead : null,
                ds: lead && k >= 0 ? lead.s - s + ds : 0
              }
        );
      if (fly) this.decolle(e, T);
      if (e.E.len) {
        lead ||= e;
        T.veh = e;
      }
      if (!fly && (!last || e.s < last.s)) last = e;
    }
    if (last) T.last = last;
    q.left = 0;
  }

  stepEnemies(dt) {
    const L = this.enemies;
    this._aura -= dt;
    const aura = this._aura <= 0;
    if (aura) {
      this._aura = 0.2;
      for (const t of this.towers) t.jam = 0;
    }
    this.terre = this.desert();
    this.traffic.step(dt);
    for (let i = 0; i < L.length; i++) {
      const e = L[i];
      if (e.dead) continue;
      const E = e.E;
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
      if (E.disable && this.framed(e) && !e.hid) {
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
      if (E.spawns && this.framed(e) && !e.hid) {
        e.sp -= dt;
        if (e.sp <= 0) {
          e.sp = E.spawns.cd;
          for (let k = 0; k < E.spawns.n; k++) {
            if (this.enemies.length >= CROWD - 20) break;
            if (ENEMIES[E.spawns.type].fly)
              this.addEnemy(E.spawns.type, e.path, e.s - 0.25 * k, { lat: (k - 1) * 0.36, vague: e.vague }); // lâchés de sous le ventre
            else {
              // les hommes descendent par l'arrière, en rangs de quatre
              const lat = ((k % 4) - 1.5) * 0.28 + (this.R() - 0.5) * 0.08;
              this.addEnemy(E.spawns.type, e.path, Math.max(0, e.s - E.rear - 0.25 - (k >> 2) * 0.36), {
                lat,
                jit: 0,
                sq: e.id * 1000 + (this.t | 0),
                vague: e.vague
              });
            }
          }
          this.emit('deploy', { e });
        }
      }
      let sl = e.slow;
      if (e.empSlow > 0) sl = Math.max(sl, 0.5);
      if (E.boss) sl *= 0.5;
      e.sl = sl;
      e.slow = 0;
      e.v = this.traffic.pace(e, e.speed * (1 - sl), dt);
      this.move(e, e.v * dt);
      if (e.s >= e.len) {
        e.gone = true;
        this.lives = cent(this.lives - E.leak);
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
            const b = this.emit('mine', { trap: t, x: e.x, z: e.z, kills: 0 });
            b.kills = this.splash(e.x, e.z, D.splash, D.dmg * (1.09 + rankOf(this.level) * 0.09) * (1 + this.tech.explo * 0.05), D.dt, null, {
              w: 'mine',
              frag: D.frag
            });
            if (t.charges <= 0) t.dead = true;
            break;
          }
      } else
        for (const e of this.enemies)
          if (!e.dead && !e.hid && !e.E.fly && onTrap(e, t, D.radius)) {
            const inf = e.E.cls === 'inf';
            e.slow = Math.max(e.slow, inf ? D.slowInf : D.slowVeh);
            t.hp -= dt * (inf ? 0.3 : e.E.cls === 'heavy' ? 14 : 7);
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
            frag: s.frag,
            soft: s.soft,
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
            if (f.dead || f.hid || f.E.fly || !this.inside(f)) continue;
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
      let guard = 4,
        q = e;
      while (t.cd <= 0 && guard--) {
        if (q.dead) {
          q = this.sweepTo(t, s, q);
          if (!q) {
            t.cd = 0;
            break;
          }
          t.target = q;
        }
        t.cd += 1 / s.rate;
        t.shots++;
        this.fireOne(t, s, q);
      }
      // la cible tombe : l'arme glisse sur sa voisine dès maintenant
      if (q && q.dead && s.kind === 'bullet') t.target = this.sweepTo(t, s, q) || q;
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
      const thru = s.pierce ? this.through(t, e, s.pierce) : null; // hommes traversés derrière la cible
      this.emit('fire', { tower: t, k: 'bullet', e, x: e.x, z: e.z, alt: e.alt, crit, thru });
      this.damage(e, d, s.dt, t, s);
      if (thru)
        for (let i = 0, k = d * THRU; i < thru.length; i++, k *= THRU) {
          thru[i].seen = this.t;
          this.damage(thru[i], k, s.dt, t, s);
        }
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
        p = this.shoot(t, {
          k: 'shell',
          x: t.x,
          z: t.z,
          tx: o.x,
          tz: o.z,
          tf,
          dmg: s.dmg,
          splash: s.splash,
          frag: s.frag,
          soft: s.soft,
          dt: s.dt,
          e,
          armorPen: s.armorPen
        });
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
        low: false, // vise le sol
        dmg: s.dmg,
        splash: s.splash,
        frag: s.frag,
        soft: s.soft,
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
        // l'onde de choc couche les hommes de part et d'autre du trait
        if (al > 0 && al < L && pe < (f.E.cls === 'inf' ? 0.45 : f.E.r + 0.16)) this.damage(f, s.dmg * (f === e ? 1 : 0.8), 'ap', t, s);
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
          frag: s.frag,
          soft: s.soft,
          dt: s.dt,
          sv: t.sv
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
      t.sv = s.salvo > 1 ? { n: 0 } : null;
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
      if (e.dead || e.hid || !(this.framed(e) || this.close(t, e))) continue;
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
          if (!e.dead && !e.hid && (this.framed(e) || this.close(t, e)) && hyp(e.x - t.x, e.z - t.z) <= s.range) {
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
            p.low = !e.E.fly;
            if (p.low) p.h = Math.min(p.h, 0.15 + 0.9 * Math.max(0, hyp(e.x - p.x, e.z - p.z) - 0.15)); // cible au sol : il pique dessus et frappe la terre
          }
        } else if (p.drone) {
          p.yaw += 1.6 * dt; // tourne en attendant une cible
          p.h += (1.5 - p.h) * Math.min(1, dt * 3);
        } else if (p.low) p.h = Math.max(0.1, p.h - 5 * dt); // cible au sol disparue : il s'écrase là où elle était
        p.x += Math.sin(p.yaw) * p.v * dt;
        p.z += Math.cos(p.yaw) * p.v * dt;
        const d = e ? hyp(e.x - p.x, e.z - p.z) : 9;
        if (d < Math.max(0.22, p.v * dt * 1.1) || p.life <= 0) {
          p.dead = dead = true;
          if (e && this.intercept(e, p)) continue;
          const x = e && d < 1 ? e.x : p.x,
            z = e && d < 1 ? e.z : p.z;
          if (e && d < 1 && (p.top || p.drone)) p.h = 0.35; // sur le toit
          const b = this.emit('boom', { x, z, y: p.h, k: 'missile', r: p.splash, kills: 0 }),
            k0 = this.kills;
          if (e && d < 1) {
            this.damage(e, p.dmg, p.dt, p.src, { armorPen: p.armorPen, airMult: p.airMult, near: 1 }); // coup au but
            this.splash(x, z, p.splash, p.dmg * 0.45, p.dt, p.src, {
              air: e.E.fly,
              airOnly: e.E.fly,
              airMult: p.airMult,
              frag: p.frag,
              soft: p.soft
            });
          }
          b.kills = this.kills - k0;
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
            const k0 = this.kills;
            this.damage(e, p.dmg, p.dt, p.src, { armorPen: p.armorPen, airMult: p.airMult, near: 1 }); // coup au but
            const b = this.emit('boom', { x: e.x, z: e.z, k: 'shell', r: p.splash, kills: 0 });
            this.splash(e.x, e.z, p.splash, p.dmg * 0.4, 'he', p.src, { frag: p.frag, soft: p.soft });
            b.kills = this.kills - k0;
          } else {
            const b = this.emit('boom', { x: p.x, z: p.z, k: 'shell', r: p.splash, kills: 0 });
            b.kills = this.splash(p.x, p.z, p.splash + 0.1, p.dmg * 0.7, p.dt, p.src, { frag: p.frag, soft: p.soft });
          }
        } else {
          const b = this.emit('boom', { x: p.x, z: p.z, k: p.k, r: p.splash, kills: 0 });
          b.kills = this.splash(p.x, p.z, p.splash, p.dmg, p.dt, p.src, { stun: p.stun, frag: p.frag, soft: p.soft });
          this.tally(p.sv, p.x, p.z, b.kills, p.k);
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
      const b = this.emit('boom', { x: s.x, z: s.z, k: s.kind, r: s.r, kills: 0 });
      b.kills = this.splash(s.x, s.z, s.r, s.dmg, ABILITIES[s.w].dt || 'he', null, {
        frag: s.f,
        air: s.kind === 'bomb' || s.kind === 'cruise',
        armorPen: ABILITIES[s.w].pen ?? 0.5,
        core: ABILITIES[s.w].core,
        w: s.w,
        dx: s.dx,
        dz: s.dz
      });
      this.tally(s.sv, s.x, s.z, b.kills, s.kind);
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
      en: this.marching(),
      ...this.file(),
      traps: this.traps.map(t => ({ type: t.type, c: t.c, r: t.r, ch: t.charges, hp: t.hp })),
      // bombes, obus et missiles des pouvoirs déjà lancés
      st: this.strikes
        .filter(s => s.w)
        .map(s => ({ k: s.kind, w: s.w, t: +s.t.toFixed(2), x: +s.x.toFixed(2), z: +s.z.toFixed(2), r: s.r, f: s.f, d: Math.round(s.dmg) })),
      // canonnière encore en orbite
      gs: this.gunships.map(g => ({ x: +g.x.toFixed(2), z: +g.z.toFixed(2), t: +g.t.toFixed(2), dm: +g.dm.toFixed(3) })),
      stat: tallies(this.stat)
    };
  }
  /**
   * Vagues qui se chevauchent, pour la sauvegarde ; rien quand une seule est en cours. vg : numéro w, appelée en avance a, rang de ses barèmes b s'il n'est
   * pas le sien, prime d'appel à verser p ; tant que des paquets attendent, e secondes depuis qu'elle entre, rang d du premier et rangs x de ceux qui sont
   * passés avant lui. Les paquets eux-mêmes se recalculent. tc : secondes depuis le dernier appel. pal : vague réellement
   * atteinte, si ce n'est pas la dernière lancée.
   */
  file() {
    const L = this.enCours(),
      o = {};
    if (!this.spawn.length && L.every(v => v.w === this.wave)) return o;
    o.vg = L.map(v => {
      const a = { w: v.w },
        I = this.spawn.filter(q => q.vague === v);
      if (!v.seule) a.a = 1;
      if (v.rang !== v.w) a.b = v.rang;
      if (v.prime) a.p = v.prime;
      if (I.length) {
        const [q] = I,
          x = v.W.packs.map((p, i) => i).filter(i => i > q.i && !I.some(q => q.i === i));
        a.e = +(q.at + this.large(q) - q.timer).toFixed(3);
        if (q.i) a.d = q.i;
        if (x.length) a.x = x;
      }
      return a;
    });
    if (this.spawn.length) o.tc = +(this.t - this.tCall).toFixed(2);
    if (this.palier !== this.wave) o.pal = this.palier;
    return o;
  }
  /**
   * Ennemis en route, pour la sauvegarde ; n : numéro de leur vague, si ce n'est pas la dernière lancée ; o (place dans le rang), v (vitesse), g et d
   * (engin escorté, recul) n'existent pas dans les parties de la v2, ni o et v, avant la v3.4, pour un aéronef : il allait alors droit au QG, et s ne
   * dit rien de la route.
   */
  marching() {
    const L = this.enemies.filter(e => !e.dead && !e.gone);
    return L.map(e => {
      const o = {
        t: e.type,
        p: e.path,
        s: +e.s.toFixed(2),
        l: +e.lat.toFixed(2),
        x: +e.x.toFixed(2),
        z: +e.z.toFixed(2),
        h: Math.ceil(e.hp),
        m: Math.ceil(e.max),
        b: Math.ceil(e.shield),
        o: +e.home.toFixed(2),
        v: +e.speed.toFixed(3)
      };
      if (e.vague && e.vague.w !== this.wave) o.n = e.vague.w;
      if (e.k !== 1) o.k = +e.k.toFixed(2);
      const g = e.lead ? L.indexOf(e.lead) : -1;
      if (g >= 0) {
        o.g = g;
        o.d = +e.ds.toFixed(2);
      }
      return o;
    });
  }
  /** aéronef qui volait en ligne droite : le point de sa route le plus proche de là où il était, sans être plus près du QG qu'il ne l'était */
  rejoint(a) {
    const p = this.map.air[a.p],
      { hq } = this.map;
    return Math.min(p.nearest(a.x, a.z).s, p.length - Math.max(1.5, hyp(a.x - hq.x, a.z - hq.z)));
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
    const qg = s.lives + this.maxLives - (s.maxLives ?? this.maxLives); // QG fortifié entre-temps : la structure suit
    Object.assign(this, {
      money: s.money,
      lives: qg > 0 ? cent(Math.min(this.maxLives, qg)) : 1,
      t: s.t || 0,
      kills: s.kills,
      leaks: s.leaks,
      earned: s.earned,
      spent: s.spent,
      cd: { ...this.cd, ...s.cd },
      stat: tallies(s.stat)
    });
    this.refresh();
    if (this.wave > 0) this.cleared = this.wave;
    // vagues en cours : avant la v3.4, une seule, et rien en attente
    for (const a of s.vg || (s.en?.length && this.wave ? [{ w: this.wave }] : [])) {
      const v = this.ouvre(a.w, !a.a, a.b);
      v.prime = a.p || 0;
      if (!(a.e >= 0)) continue;
      this.attend(v, a.e, i => i >= (a.d || 0) && !a.x?.includes(i));
    }
    if (s.tc >= 0) this.tCall = (s.t || 0) - s.tc;
    for (const a of s.en || []) {
      const place = Number.isFinite(a.o),
        vague = this.cours.find(v => v.w === (a.n ?? this.wave)),
        e =
          ENEMIES[a.t].fly && !place
            ? this.addEnemy(a.t, a.p, this.rejoint(a), { vague }) // partie d'avant la v3.4
            : this.addEnemy(a.t, a.p, a.s, { lat: a.l, home: place ? a.o : undefined, vague });
      e.hp = a.h;
      e.max = a.m;
      e.shield = a.b;
      if (a.v > 0 && a.v < 5) e.speed = a.v;
      if (a.k > 0 && a.k < 5) e.k = a.k;
      const g = this.enemies[a.g];
      if (g && g !== e && g.E.len && Number.isFinite(a.d)) {
        e.lead = g;
        e.ds = a.d;
      }
    }
    // les paquets suivants attendent ceux qui venaient d'entrer : par entrée, le dernier au sol, le dernier engin, le dernier aéronef
    for (const e of this.enemies) {
      const T = (this.tails[this.traffic.net.entry[e.path]] ||= {});
      for (const k of e.E.fly ? ['air'] : e.E.len ? ['last', 'veh'] : ['last']) if (!(T[k]?.s <= e.s)) T[k] = e;
      if (T.air === e) T.de = Math.min(e.s, e.elan - VENUE);
    }
    for (const q of Array.isArray(s.st) ? s.st : [])
      if (q && BOOMS.includes(q.k) && ABILITIES[q.w] && [q.t, q.x, q.z, q.r, q.d].every(Number.isFinite))
        this.strikes.push({ t: q.t, x: q.x, z: q.z, r: q.r, f: q.f > 0 ? q.f : undefined, dmg: q.d, kind: q.k, w: q.w });
    for (const g of Array.isArray(s.gs) ? s.gs : []) {
      if (!g || ![g.x, g.z, g.t, g.dm].every(Number.isFinite)) continue;
      const A = ABILITIES.ac130,
        o = { id: this.nextId++, t: g.t, x: g.x, z: g.z, R: A.r, dur: A.dur, dm: g.dm, next: [g.t + 0.2, g.t + 0.5, g.t + 1], n: 0 };
      this.gunships.push(o);
    }
    if (this.enemies.length || this.spawn.length) {
      this.state = 'run';
      this.cleared = 0;
      this.pend = s.pend || 0;
    } else this.money += s.pend || 0;
    this.events.length = 0;
    for (const g of this.gunships) this.emit('ac130', { g }); // l'affichage recrée l'avion
    this.R.set(s.seed || 1); // en dernier : poser des tours consomme de l'aléa
  }
}
