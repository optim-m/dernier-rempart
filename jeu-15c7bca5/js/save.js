// Progression : étoiles, recherche, réglages, partie en cours. Stockage local tolérant aux pannes.
import { LEVELS, UNLOCKS } from './data/levels.js';
import { TECH, ABILITIES } from './data/tech.js';
import { TOWERS, TRAPS } from './data/towers.js';
import { ENEMIES } from './data/enemies.js';
import { ecrire, lire, souci } from './code.js';
const KEY = 'dernier-rempart.v1',
  AVANT = 'dernier-rempart.avant'; // état d'avant la dernière restauration
/** cartes de la première version (30, six théâtres) replacées dans la campagne de 50 */
const V1 = id => (id <= 5 ? id : id <= 10 ? id + 5 : id <= 15 ? id + 10 : id <= 20 ? id + 15 : id + 20);
const DEF = () => ({
  v: 2,
  gen: 0,
  t: 0,
  tt: 0,
  rt: 0,
  stars: {},
  best: {},
  tech: {},
  run: null,
  seen: {},
  tuto: 0,
  cam: 0, // caméra de combat et gros plan déjà présentés au joueur
  vue: 0, // paysage déjà proposé, ou déjà choisi
  from: 1, // carte où reprend la campagne après la migration depuis la première version
  last: 1,
  stat: { kills: 0, wins: 0, time: 0 },
  set: {
    quality: 'auto',
    sound: true,
    music: true,
    auto: true,
    shake: true,
    gore: true,
    slowmo: true, // ralenti sur les coups énormes
    vivid: false, // image « Vive » ; sinon « Reportage », le rendu normal
    img: false, // image choisie à la main
    all: false,
    loud: false,
    speed: 1,
    ecran: 'auto', // sens de l'écran : 'auto' suit le téléphone, 'port' et 'land' l'imposent (voir ui/ecran.js)
    eco: false, // 30 images par seconde : le téléphone chauffe moins
    perf: false, // affiche la cadence et la finesse de l'image
    vib: true
  }
});
const num = (v, a, b, d) => (typeof v === 'number' && isFinite(v) ? Math.max(a, Math.min(b, Math.floor(v))) : d);
const connu = (T, k) => Object.hasOwn(T, k); // « constructor » n'est ni une tour ni un ennemi
/** rang d'un effacement ou d'une restauration : le dernier en date l'emporte, même fait avant d'avoir lu la copie en ligne */
const rang = gen => Math.max(gen + 1, Math.floor((Date.now() - Date.UTC(2026, 0)) / 1000));
/**
 * Vagues qui se chevauchent (World.file) : seulement des vagues déjà lancées, chacune une fois, dans l'ordre ; ce qui ne se lit pas est écarté, et un
 * ennemi dont la vague n'est pas dans la liste suit les barèmes de la dernière
 */
function vagues(r, o) {
  const ent = (v, a, b) => Number.isInteger(v) && v >= a && v <= b,
    vues = new Set();
  o.vg = (Array.isArray(r.vg) ? r.vg.slice(-500) : [])
    .filter(a => a && ent(a.w, 1, o.wave) && !vues.has(a.w) && vues.add(a.w))
    .sort((a, b) => a.w - b.w);
  o.vg = o.vg.map(a => {
    const v = { w: a.w };
    if (a.a) v.a = 1;
    if (ent(a.b, a.w + 1, o.wave)) v.b = a.b;
    if (ent(a.p, 1, 1e4)) v.p = a.p;
    if (a.e >= 0 && isFinite(a.e)) {
      v.e = +a.e;
      if (ent(a.d, 1, 1e4)) v.d = a.d;
      if (Array.isArray(a.x) && a.x.length) v.x = a.x.filter(i => ent(i, 0, 1e4));
    }
    return v;
  });
  if (!o.vg.length) delete o.vg;
  o.en = o.en.map(({ n, ...e }) => (n !== undefined && vues.has(n) ? { ...e, n } : e));
  if (!ent(r.pal, 0, o.wave)) delete o.pal;
  if (!(r.tc >= 0 && isFinite(r.tc))) delete o.tc;
}
/** partie en cours : renvoie une copie saine, ou null si elle n'est pas exploitable */
function cleanRun(r) {
  const ok = v => typeof v === 'number' && isFinite(v);
  if (!r || typeof r !== 'object' || r.v !== 1 || !LEVELS[r.level - 1] || !Array.isArray(r.towers)) return null;
  if (!ok(r.wave) || r.wave < 0 || !ok(r.lives) || r.lives <= 0 || !ok(r.money)) return null;
  const o = { ...r, wave: Math.min(9999, Math.floor(r.wave)), money: Math.max(0, Math.floor(r.money)) };
  // au-delà de la dernière vague, la partie n'aurait ni assaut à lancer ni fin possible : on la rend à sa dernière vague
  if (!r.endless) o.wave = Math.min(o.wave, LEVELS[r.level - 1].waves - 1);
  for (const k of ['kills', 'leaks', 'earned', 'spent', 't']) o[k] = num(r[k], 0, 1e12, 0);
  if (!ok(r.maxLives)) delete o.maxLives;
  o.cd = {};
  if (r.cd && typeof r.cd === 'object') for (const k in ABILITIES) if (ok(r.cd[k])) o.cd[k] = Math.max(0, r.cd[k]);
  o.towers = r.towers
    .filter(t => t && connu(TOWERS, t.type) && ok(t.c) && ok(t.r) && t.l >= 1 && t.l <= 4 && (t.l < 4 || t.b === 'A' || t.b === 'B'))
    .map(t => ({
      ...t,
      l: Math.floor(t.l),
      i: num(t.i, 0, 1e9, 0),
      xp: num(t.xp, 0, 1e12, 0),
      rk: num(t.rk, 0, 9, 0),
      k: num(t.k, 0, 1e9, 0),
      d: num(t.d, 0, 1e12, 0),
      y: ok(t.y) ? t.y : 0
    }));
  o.traps = (Array.isArray(r.traps) ? r.traps : []).filter(t => t && connu(TRAPS, t.type) && ok(t.c) && ok(t.r));
  o.pend = num(r.pend, 0, 1e9, 0);
  if (!ok(r.rec)) delete o.rec;
  const good = e =>
      e &&
      connu(ENEMIES, e.t) &&
      [e.s, e.l, e.x, e.z, e.h, e.m, e.b].every(ok) &&
      Number.isInteger(e.p) &&
      e.p >= 0 &&
      e.p < LEVELS[r.level - 1].paths.length &&
      e.h > 0,
    all = Array.isArray(r.en) ? r.en.slice(0, 600) : []; // le jeu n'en met jamais plus de 320 à la fois
  // hors son type, un ennemi n'est fait que de nombres
  o.en = all.filter(good).map(e => Object.fromEntries(Object.entries(e).filter(([k, v]) => k === 't' || ok(v))));
  // g : rang de l'engin escorté dans la liste ; si une entrée abîmée a disparu, les rangs ne veulent plus rien dire
  if (o.en.length < all.length) o.en = o.en.map(({ g, d, ...e }) => e);
  vagues(r, o);
  const T = r.stat?.byType;
  if (T && typeof T === 'object') o.stat = { ...r.stat, byType: Object.fromEntries(Object.entries(T).filter(([t, n]) => connu(ENEMIES, t) && ok(n))) };
  else delete o.stat;
  return o;
}
export class Save {
  constructor() {
    this.d = DEF();
    try {
      const s = localStorage.getItem(KEY);
      if (s) this.d = this.clean(JSON.parse(s));
    } catch {
      this.volatile = true;
    }
  }
  /** reconstruit un état valide à partir de données potentiellement abîmées ou importées */
  clean(o) {
    const d = DEF();
    if (!o || typeof o !== 'object') return d;
    if (o.v === 1) {
      // sauvegarde d'avant la campagne de 50 cartes : numéros déplacés, partie en cours abandonnée (les tracés ont changé)
      const mv = m =>
        Object.fromEntries(
          Object.entries(m || {})
            .filter(([k]) => +k >= 1 && +k <= 30)
            .map(([k, v]) => [V1(+k), v])
        );
      const won = Object.keys(o.stars || {}).filter(k => +k >= 1 && +k <= 30 && Object.values(o.stars[k] || {}).some(n => n > 0));
      o = { ...o, stars: mv(o.stars), best: mv(o.best), last: V1(num(o.last, 1, 30, 1)), run: null, from: won.length ? V1(Math.max(...won)) + 1 : 1 };
    }
    for (const l of LEVELS) {
      const s = o.stars?.[l.id];
      if (s && typeof s === 'object') {
        const q = {};
        for (const k of ['normal', 'veteran', 'elite']) {
          const n = num(s[k], 0, 3, 0);
          if (n) q[k] = n;
        }
        if (Object.keys(q).length) d.stars[l.id] = q;
      }
      const b = num(o.best?.[l.id], 0, 9999, 0);
      if (b) d.best[l.id] = b;
    }
    let left = this.total(d);
    for (const t of TECH) {
      let n = num(o.tech?.[t.id], 0, t.max, 0),
        r = 0;
      while (r < n && t.cost[r] <= left) left -= t.cost[r++];
      if (r) d.tech[t.id] = r;
    }
    if (o.seen && typeof o.seen === 'object') for (const k of Object.keys(o.seen).slice(0, 60)) d.seen[k] = 1;
    d.gen = num(o.gen, 0, 1e9, 0);
    d.t = num(o.t, 0, 1e15, 0);
    d.tt = num(o.tt, 0, 1e15, 0);
    d.tuto = num(o.tuto, 0, 9, 0);
    d.cam = num(o.cam, 0, 1, 0); // absent des sauvegardes d'avant la v3 : la présentation aura lieu une fois
    d.vue = num(o.vue, 0, 1, 0);
    d.from = num(o.from, 1, LEVELS.length, 1);
    d.last = num(o.last, 1, LEVELS.length, 1);
    for (const k of ['kills', 'wins', 'time']) d.stat[k] = num(o.stat?.[k], 0, 1e12, 0);
    const s = o.set || {};
    if (['auto', 'basse', 'moyenne', 'haute'].includes(s.quality)) d.set.quality = s.quality;
    if (['auto', 'port', 'land'].includes(s.ecran)) d.set.ecran = s.ecran;
    for (const k of ['sound', 'music', 'auto', 'shake', 'gore', 'slowmo', 'vivid', 'img', 'all', 'loud', 'vib', 'eco', 'perf'])
      if (typeof s[k] === 'boolean') d.set[k] = s[k];
    if (!d.set.img) d.set.vivid = false; // avant la v3, « couleurs vives » était la valeur de départ, pas un choix
    d.set.speed = num(s.speed, 1, 3, 1);
    d.run = cleanRun(o.run);
    d.rt = num(o.rt, 0, 1e15, 0);
    return d;
  }
  write(silent) {
    if (!silent) this.d.t = Date.now();
    try {
      localStorage.setItem(KEY, JSON.stringify(this.d));
      this.volatile = false;
    } catch {
      this.volatile = true;
    }
    if (!silent && this.onwrite) this.onwrite();
  }
  /** partie en cours, datée à part : un réglage changé ailleurs ne doit pas l'effacer */
  setRun(r) {
    this.d.run = r;
    this.d.rt = Date.now();
  }
  /**
   * Réunit la progression locale et une autre copie (sauvegarde en ligne) : étoiles et records au maximum,
   * recherche et partie en cours chacune selon sa date, réglages de la copie la plus récente, sauf le sens de l'écran : il dépend de l'appareil, et ne
   * vient d'ailleurs que si rien n'a encore été enregistré ici. Un effacement ou un import (gen) l'emporte.
   * Renvoie vrai si l'état local a changé.
   */
  merge(other) {
    const a = this.d,
      set = a.set, // les réglages gardent le même objet : l'interface et le son y font référence
      b = this.clean(other),
      ici = a.t ? { ecran: set.ecran } : null,
      before = JSON.stringify(a);
    if (b.gen > a.gen) this.d = b;
    else if (b.gen === a.gen) {
      const [n, o] = a.t >= b.t ? [a, b] : [b, a],
        d = JSON.parse(JSON.stringify(n));
      for (const id in o.stars) {
        const s = d.stars[id] || (d.stars[id] = {});
        for (const q in o.stars[id]) s[q] = Math.max(s[q] || 0, o.stars[id][q]);
      }
      for (const id in o.best) d.best[id] = Math.max(d.best[id] || 0, o.best[id]);
      for (const k in o.seen) d.seen[k] = 1;
      for (const k in o.stat) d.stat[k] = Math.max(d.stat[k], o.stat[k]);
      if (o.tt > d.tt) {
        d.tech = o.tech;
        d.tt = o.tt;
      }
      if (o.rt > d.rt) {
        d.run = o.run;
        d.rt = o.rt;
      }
      d.tuto = Math.max(d.tuto, o.tuto);
      d.cam = Math.max(d.cam, o.cam);
      d.vue = Math.max(d.vue, o.vue);
      d.from = Math.max(d.from, o.from);
      this.d = this.clean(d);
    }
    this.d.set = Object.assign(set, this.d.set, ici);
    return JSON.stringify(this.d) !== before;
  }
  total(d = this.d) {
    let n = 0;
    for (const k in d.stars) for (const q in d.stars[k]) n += d.stars[k][q];
    return n;
  }
  spent(d = this.d) {
    let n = 0;
    for (const t of TECH) for (let i = 0; i < (d.tech[t.id] || 0); i++) n += t.cost[i];
    return n;
  }
  get free() {
    return this.total() - this.spent();
  }
  starsOf(id, diff) {
    return this.d.stars[id]?.[diff] || 0;
  }
  bestOf(id, d = this.d) {
    const s = d.stars[id];
    return s ? Math.max(0, ...Object.values(s)) : 0;
  }
  /** opérations de la campagne pas encore gagnées */
  get left() {
    return LEVELS.length - this.won();
  }
  /** opérations gagnées */
  won(d = this.d) {
    return LEVELS.filter(l => this.bestOf(l.id, d)).length;
  }
  open(id) {
    return this.d.set.all || id <= this.front;
  }
  /** niveau le plus avancé de la campagne */
  get front() {
    let n = this.d.from;
    while (n < LEVELS.length && this.bestOf(n) > 0) n++;
    return n;
  }
  hasTower(t, level) {
    return this.d.set.all || Math.max(this.front, level || 1) >= (UNLOCKS[t] || 1);
  }
  hasAbility(a, level) {
    return this.d.set.all || Math.max(this.front, level || 1) >= ABILITIES[a].unlock;
  }
  win(id, diff, stars) {
    const s = this.d.stars[id] || (this.d.stars[id] = {}),
      old = s[diff] || 0;
    if (stars > old) s[diff] = stars;
    this.d.stat.wins++;
    this.setRun(null);
    this.write();
    return Math.max(0, stars - old);
  }
  buy(t) {
    const r = this.d.tech[t.id] || 0;
    if (r >= t.max || t.cost[r] > this.free) return false;
    this.d.tech[t.id] = r + 1;
    this.d.tt = Date.now();
    this.write();
    return true;
  }
  refund() {
    this.d.tech = {};
    this.d.tt = Date.now();
    this.write();
  }
  /** tout l'état en un code court (voir code.js) : progression, statistiques, réglages, et la partie en cours au début de sa vague */
  export() {
    const { gen, tt, rt, ...d } = this.d; // dates et rang propres à cet appareil et à sa copie en ligne
    d.t = Math.floor(Date.now() / 6e4) * 6e4;
    return ecrire(d);
  }
  /** état contenu dans un code, sans rien changer ; erreur qui s'explique au joueur (`message`) si le code est abîmé, coupé ou absent */
  read(s) {
    const o = lire(s);
    if (o?.v !== 1 && o?.v !== 2) throw souci(o?.v > 2 ? 'recent' : 'abime');
    const d = this.clean(o);
    // un réglage que le code ne connaît pas reste celui de l'appareil
    for (const k in d.set) if (!(k in Object(o.set))) d.set[k] = this.d.set[k];
    return d;
  }
  /** restaure un code : tout, ou rien si le code n'est pas bon. L'état remplacé est gardé pour `undo` */
  import(s) {
    const d = this.read(s);
    this.garde(this.vierge ? null : { at: Date.now(), d: JSON.parse(JSON.stringify(this.d)) });
    this.remplace(d);
  }
  /** annule la dernière restauration ; une seule fois */
  undo() {
    const a = this.avant;
    if (!a) return false;
    this.garde(null);
    this.remplace(a.d);
    return true;
  }
  /** état d'avant la dernière restauration { at, d }, ou null */
  get avant() {
    if (this.vieux === undefined) {
      this.vieux = null;
      try {
        const o = JSON.parse(localStorage.getItem(AVANT));
        if (o?.d) this.vieux = { at: num(o.at, 0, 1e15, 0), d: this.clean(o.d) };
      } catch {
        /* rien de lisible : rien à proposer */
      }
    }
    return this.vieux;
  }
  garde(o) {
    this.vieux = o;
    try {
      if (o) localStorage.setItem(AVANT, JSON.stringify(o));
      else localStorage.removeItem(AVANT);
    } catch {
      /* stockage refusé : gardé en mémoire, le temps de cette visite */
    }
  }
  /** rien à perdre ici : ni étoile, ni partie, ni ennemi détruit */
  get vierge() {
    const d = this.d;
    return !this.total() && !d.run && !d.stat.kills && !Object.keys(d.best).length;
  }
  /** met un autre état à la place de celui-ci ; les réglages gardent le même objet, et l'emportent sur la copie en ligne comme le reste */
  remplace(d) {
    const { set, gen } = this.d,
      t = Date.now();
    this.d = { ...d, gen: rang(gen), tt: t, rt: t, set: Object.assign(set, d.set) };
    this.write();
  }
  reset() {
    const { set, gen } = this.d;
    this.garde(null);
    this.d = DEF();
    this.d.set = set;
    this.d.rt = Date.now();
    this.d.gen = rang(gen);
    this.write();
  }
}
