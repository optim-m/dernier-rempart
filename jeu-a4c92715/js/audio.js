// Son : WebAudio. Vrais enregistrements en plusieurs prises (jamais deux fois la même de suite), éloignement (niveau, aigus, écho du terrain) lié au
// cadrage et au zoom, voix limitées par priorité, gros tirs qui écrasent un instant le reste, armes rotatives qui montent et descendent en régime.
// Grandes batailles : lit sonore qui suit le nombre d'hommes (battle), cris de masse (fell), explosions en couches selon leur force (blast), oreille
// assourdie sous les plus proches, ralenti (slow). Chacune de ces méthodes est facultative pour l'appelant.
import { bin } from './bin.js';
/** délai minimal entre deux déclenchements du même son (s) */
const GAP = {
  mg: 0.05,
  cannon: 0.06,
  cannon_big: 0.09,
  howitzer: 0.09,
  sniper: 0.05,
  missile: 0.08,
  rocket: 0.06,
  javelin: 0.08,
  mine: 0.08,
  coin: 0.07,
  explosion1: 0.05,
  explosion2: 0.07,
  explosion_big: 0.14,
  explosion_far: 0.5,
  debris: 0.12,
  shell_drop: 0.12,
  impact_metal: 0.06,
  impact_dirt: 0.05,
  impact_flesh: 0.045,
  ricochet: 0.18,
  gore: 0.07,
  body_fall: 0.07,
  enemy_rifle: 0.06,
  enemy_mg: 0.2,
  enemy_cannon: 0.1,
  jet_flyby: 0.6,
  a10_brrt: 1,
  build: 0.08,
  scream1: 0.35,
  scream2: 0.45,
  scream3: 0.6,
  agony: 1.6,
  moan: 1.8,
  yell: 1.2,
  charge: 9,
  far_burst: 0.9,
  boom_giant: 0.45,
  boom_crack: 0.12,
  boom_sub: 0.18,
  boom_fall: 0.5,
  boom_echo: 1
};
/** [importance 0 à 3, voix simultanées de ce son, écart de hauteur, part d'écho] ; le premier motif qui convient l'emporte */
const KIND = [
  [/^(explosion_big|boom_giant|a10_|ac130_105|cannon_big|howitzer)/, 3, 5, 0.05, 0.4],
  [/^boom_(crack|sub)/, 2, 3, 0.05, 0.15],
  [/^boom_/, 1.5, 3, 0.07, 0.1],
  [/^(siren|victory|defeat|radio_beep|error|upgrade|build|sell|click|coin)/, 3, 3, 0, 0],
  [/^(explosion|mine|cannon|railgun|sniper|enemy_cannon|ac130_40|emp|jet_)/, 2, 6, 0.06, 0.6],
  [/^(missile|javelin|rocket|mortar_out|drone_dive|shell_whistle)/, 2, 5, 0.05, 0.7],
  [/^(agony|charge)/, 1.6, 1, 0.05, 0.9],
  [/^(scream|moan)/, 1.4, 2, 0.05, 1],
  [/^yell/, 1.2, 1, 0.06, 1],
  [/^far_burst/, 0, 2, 0.08, 0],
  [/^(mg|ac130_25)/, 1, 7, 0.04, 0.8],
  [/^(gore|enemy_|minigun_down|debris)/, 1, 4, 0.07, 0.9],
  [/./, 0, 4, 0.09, 0.8]
];
/** voix humaines : au plus CRY à la fois, étouffées bien plus vite que les armes par la distance */
const VOX = /^(scream|agony|moan|yell|charge)/,
  CRY = 5;
/** coups énormes */
const TOP = /^(explosion_big|boom_giant|a10_brrt|ac130_105)/;
/** couches ajoutées à une détonation : [force si la scène ne l'a pas donnée (blast), part du claquement, du grave, des retombées, de l'écho] */
const BOOM = {
  explosion_big: [2.2, 1, 1, 1, 1],
  explosion2: [1.3, 0.7, 0.75, 0.6, 0.55],
  explosion1: [0.9, 0.5, 0.45, 0.35, 0],
  mine: [1.2, 0.5, 0.8, 0.9, 0.3],
  cannon_big: [1.7, 0.6, 0.6, 0, 0.8],
  howitzer: [1.8, 0.3, 0.7, 0, 1],
  ac130_105: [1.9, 0.6, 0.7, 0, 0.8],
  cannon: [1.1, 0.4, 0.35, 0, 0.35],
  railgun: [1.5, 0.6, 0.45, 0, 0.6],
  sniper: [1.1, 0.4, 0, 0, 0.45]
};
/** sol de la route -> pas de course */
const SOL = { dirt: 'dirt', mud: 'dirt', gravel: 'gravel', sand: 'sand', asphalt: 'road', stonepath: 'road', snow: 'snow' };
/** gros coups : [creux des petits sons, creux de la musique et de l'ambiance, tenue (s), retour (s)] */
const DUCK = {
  boom_giant: [0.22, 0.16, 0.6, 0.6],
  explosion_big: [0.38, 0.3, 0.32, 0.45],
  ac130_105: [0.45, 0.35, 0.22, 0.35],
  a10_brrt: [0.4, 0.35, 1.25, 0.4],
  howitzer: [0.55, 0.5, 0.18, 0.3],
  cannon_big: [0.55, 0.5, 0.16, 0.3],
  railgun: [0.6, 0.6, 0.12, 0.25],
  sniper: [0.7, 0.75, 0.08, 0.2],
  cannon: [0.75, 0.75, 0.08, 0.2],
  explosion2: [0.72, 0.65, 0.12, 0.25],
  victory: [0.5, 0.2, 5, 1],
  defeat: [0.5, 0.2, 5, 1]
};
const VOICES = 30,
  OPEN = 20000, // filtre grand ouvert (Hz)
  HOLD = 0.22, // une boucle non rappelée s'éteint après ce délai
  rnd = (a, b) => a + Math.random() * (b - a),
  clamp = (x, a, b) => Math.max(a, Math.min(b, x)),
  soft = (x, a, b) => ((x = clamp((x - a) / (b - a), 0, 1)), x * x * (3 - 2 * x)),
  late = n => /^music|_loop$/.test(n), // chargés à la demande
  bytes = f => bin('assets/snd/' + f),
  kinds = new Map(),
  kind = n => {
    let k = kinds.get(n);
    if (!k) kinds.set(n, (k = KIND.find(q => q[0].test(n))));
    return k;
  };
/** réponse d'un terrain dégagé : premières réflexions puis traîne dont les aigus meurent d'abord (stéréo décorrélée) */
function impulse(c, d = 1.5) {
  const sr = c.sampleRate,
    n = Math.floor(d * sr),
    b = c.createBuffer(2, n, sr);
  for (let ch = 0; ch < 2; ch++) {
    const x = b.getChannelData(ch),
      echo = [0.031, 0.067, 0.118, 0.19, 0.29].map(t => [Math.floor(t * (1 + (ch ? 0.09 : -0.05)) * sr), 0.9 * Math.exp(-t * 5)]);
    let l = 0,
      e = 0;
    for (let i = 0; i < n; i++) {
      const t = i / sr,
        k = 0.1 + 0.62 * Math.exp(-t * 5.5); // passe-bas qui se ferme
      l += ((Math.random() * 2 - 1) * Math.min(1, t / 0.02) - l) * k;
      x[i] = l * Math.exp(-t * 4.2) * Math.min(1, (d - t) * 8);
    }
    for (const [i0, g] of echo) for (let i = 0; i < 260; i++) x[i0 + i] += (Math.random() * 2 - 1) * g * Math.exp(-i / 70);
    for (let i = 0; i < n; i++) e += x[i] * x[i];
    for (let i = 0, g = 1 / Math.sqrt(e); i < n; i++) x[i] *= g;
  }
  return b;
}
/** écrêtage doux du mélange final */
function curve() {
  const c = new Float32Array(2049);
  for (let i = 0; i < 2049; i++) {
    const x = (i / 1024 - 1) * 2,
      a = Math.abs(x);
    c[i] = Math.sign(x) * (a < 0.65 ? a : 0.65 + 0.33 * Math.tanh((a - 0.65) / 0.33));
  }
  return c;
}
export class Audio {
  constructor(set) {
    this.set = set;
    this.buf = {};
    this.last = {};
    this.loops = new Map();
    this.info = {};
    this.live = []; // voix en cours
    this.cam = { x: 5, z: 9, dist: 30, az: 0 };
    this.retry = {}; // sons en échec : pas de nouvel essai avant cette heure
    this.stale = 0; // retour d'arrière-plan : le contexte peut se dire actif avec une horloge figée
    this.seen = this.dog = 0; // dernier appel à update(), et garde des boucles
    this.rt = 1; // hauteur des bruits de la bataille pendant un ralenti
    this.heat = {}; // cadence récente de chaque son
    this.beds = new Map(); // lit de bataille en cours
    this.dead = []; // derniers endroits où des hommes sont tombés
    this.war = { next: 0, n: 0, slow: 0, sol: 'dirt', yell: 0, charge: 0, far: 0, moan: 0, agony: 0, f0: -9, fn: 0, toll: 0, drift: 0.5 };
    this.hit = { x: 0, z: 0, p: 0, t: -9 }; // dernière force d'explosion donnée par la scène
    this.deaf = -99;
  }
  get voices() {
    return this.live.length;
  }
  /** à appeler dans un geste utilisateur (contrainte iOS) */
  unlock() {
    if (!this.ctx) {
      const C = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!C) return;
      this.session();
      const c = (this.ctx = new C({ latencyHint: 'interactive' }));
      // fin d'une interruption (appel, alarme, Siri) sans quitter la page : le contexte se dit actif, on le vérifie au prochain toucher
      let cut = false;
      c.onstatechange = () => {
        if (c.state !== 'running') cut = true;
        else if (cut) {
          cut = false;
          if (c === this.ctx) this.stale ||= 1;
        }
      };
      this.graph(c);
      this.apply();
      const s = c.createBufferSource();
      s.buffer = c.createBuffer(1, 1, 22050);
      s.connect(c.destination);
      s.start();
      this.load();
      if (this.wantMusic) this.music(this.wantMusic);
      if (this.wantAmb) this.ambience(this.wantAmb);
    }
    const c = this.ctx;
    if (document.hidden) return;
    if (!Object.keys(this.info).length) this.load();
    if (c.state !== 'running') c.resume().catch(() => {});
    if (this.stale) this.check();
    // musique dont le chargement avait échoué
    if (this.wantMusic && !this.curMusic) this.music(this.wantMusic);
    if (this.wantAmb && !this.curAmb) this.ambience(this.wantAmb);
  }
  /** bouton silencieux de l'iPhone : respecté (« ambient »), sauf si le joueur demande le son malgré lui (réglage loud) */
  session() {
    try {
      if (navigator.audioSession) navigator.audioSession.type = this.set.loud ? 'playback' : 'ambient';
    } catch {
      /* Safari ancien */
    }
  }
  /**
   * petits sons et boucles -> lo, resserrés entre eux ; canons, explosions courantes -> hi ; les deux -> mi, niveleur lent : seize tours qui tirent sans
   * cesse prennent moins de place qu'un tir isolé, et laissent la leur aux coups énormes -> top, qui n'y passent pas ; lit de bataille -> bd ;
   * ambiance -> duAm. Tout ce monde passe par deux filtres (ralenti, oreille assourdie), pas l'interface ni la musique ; compresseur, écrêtage doux
   */
  graph(c) {
    const G = (v, ...to) => {
        const g = c.createGain();
        g.gain.value = v;
        for (const t of to) g.connect(t);
        return g;
      },
      C = (thr, knee, ratio, att, rel, to) => {
        const d = c.createDynamicsCompressor();
        d.threshold.value = thr;
        d.knee.value = knee;
        d.ratio.value = ratio;
        d.attack.value = att;
        d.release.value = rel;
        d.connect(to);
        return d;
      },
      F = to => {
        const f = c.createBiquadFilter();
        f.type = 'lowpass';
        f.Q.value = 0.4;
        f.frequency.value = OPEN;
        f.connect(to);
        return f;
      };
    const clip = c.createWaveShaper(),
      half = G(0.5, clip); // la courbe couvre ±2
    clip.curve = curve();
    clip.connect(c.destination);
    const lim = C(-12, 8, 5, 0.004, 0.18, G(0.8, half));
    this.fx = G(1, lim);
    this.ut = G(1, this.fx); // interface, annonces
    this.ear = G(1, this.fx); // baisse d'ensemble quand l'oreille est assourdie
    this.lpDeaf = F(this.ear);
    this.lpSlow = F(this.lpDeaf);
    this.top = G(1, this.lpSlow);
    // les gains de sortie compensent la remontée automatique des compresseurs
    this.mi = G(1, C(-28, 12, 3, 0.09, 0.6, G(0.37, this.lpSlow)));
    this.hi = G(1, this.mi);
    this.lo = G(1, C(-20, 12, 3, 0.004, 0.14, G(0.42, this.mi)));
    this.bd = G(1, this.lpSlow);
    this.mu = G(1, lim);
    this.duMu = G(1, this.mu);
    this.duAm = G(1, this.lpDeaf);
    this.am = this.duAm;
    this.rv = G(1);
    try {
      const v = c.createConvolver();
      v.normalize = false;
      v.buffer = impulse(c);
      this.rv.connect(v);
      v.connect(G(0.55, this.mi));
    } catch {
      /* pas d'écho */
    }
  }
  /** retour d'arrière-plan */
  wake() {
    if (!this.ctx) return;
    this.stale = 1;
    this.unlock();
  }
  /** Safari peut laisser le contexte « running » sans que son horloge avance : on le relance, puis on le recrée */
  check() {
    const c = this.ctx,
      t = c.currentTime;
    clearTimeout(this.chk);
    this.chk = setTimeout(() => {
      if (this.ctx !== c || document.hidden) return;
      if (c.state === 'running' && c.currentTime > t) this.stale = 0;
      else if (this.stale++ < 3) {
        // sans attendre la promesse : elle peut ne jamais se terminer
        c.suspend().catch(() => {});
        setTimeout(() => c.resume().catch(() => {}), 200);
      } else {
        // en dernier recours : tout recréer au prochain toucher
        c.close().catch(() => {});
        this.ctx = this.loading = this.curMusic = this.curAmb = null;
        this.buf = {};
        this.last = {};
        this.loops.clear();
        this.beds.clear();
        this.dip = null;
        this.live = [];
        this.heat = {};
        this.war.next = this.war.yell = this.war.charge = this.war.far = this.war.moan = this.war.agony = 0;
        this.war.f0 = this.deaf = this.hit.t = -99;
        this.stale = 0;
      }
    }, 300);
  }
  apply() {
    this.session();
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.fx.gain.setTargetAtTime(this.set.sound ? 1 : 0, t, 0.05);
    this.mu.gain.setTargetAtTime(this.set.music ? 1 : 0, t, 0.2);
  }
  /** catalogue : fichier, volume, points de boucle, variantes */
  catalog() {
    return (this.cat =
      this.cat ||
      fetch('assets/snd/snd.json')
        .then(r => r.json())
        .then(j => {
          this.info = j.sounds || j;
          this.file = j.pack;
          return true;
        })
        .catch(e => {
          console.warn('sons indisponibles', e.message);
          this.cat = null;
          return false;
        }));
  }
  async load() {
    if (this.loading) return this.loading;
    return (this.loading = (async () => {
      if (!(await this.catalog())) {
        this.loading = null;
        return;
      }
      // d'abord les premières prises, puis les variantes, puis les boucles d'armes et de véhicules (les ambiances et musiques attendent leur tour)
      const N = Object.keys(this.info),
        L = N.filter(n => !late(n)).sort((a, b) => /_v\d$/.test(a) - /_v\d$/.test(b)),
        B = N.filter(n => /_loop$/.test(n) && this.info[n].duration < 7.5),
        W = ['horde_loop', 'clamor_loop', 'fight_loop'].filter(n => this.info[n]); // le pas de course du sol de la carte est demandé par battle()
      for (const Q of [L, B, W]) for (let i = 0; i < Q.length; i += 6) await Promise.all(Q.slice(i, i + 6).map(n => this.get(n)));
      this.pk = null;
    })());
  }
  /**
   * Tout ce qu'une partie fera entendre, demandé pendant son chargement : rien à décoder en pleine vague. amb : ambiance de la carte ; sol : bruit des
   * pas. La promesse est tenue au plus tard après `max` ms : une connexion lente ne retient pas la partie.
   */
  apprete(amb, sol, max = 4000) {
    const S = this.set,
      L = this.ctx && S.sound ? [this.load(), this.get(`march_${SOL[sol] || 'dirt'}_loop`), amb && this.get(amb)] : [];
    if (this.ctx && S.music) L.push(this.get('music_battle'));
    return Promise.race([Promise.all(L), new Promise(ok => setTimeout(ok, max))]);
  }
  /** version livrée : les sons courts sont réunis dans un seul fichier (at = [début, taille]) */
  pack() {
    return (this.pk =
      this.pk ||
      bytes(this.file).catch(e => {
        this.pk = null;
        throw e;
      }));
  }
  get(n) {
    if (!this.buf[n]) {
      // un son court demandé avant le catalogue arrivera avec lui
      if (this.retry[n] > Date.now() || !(this.info[n] || late(n))) return Promise.resolve(null);
      const i = this.info[n] || {},
        c = this.ctx;
      this.buf[n] = (i.at ? this.pack().then(b => b.slice(i.at[0], i.at[0] + i.at[1])) : bytes(i.file || n + '.mp3'))
        .then(b => new Promise((ok, ko) => c.decodeAudioData(b, ok, ko)))
        .then(b => {
          const q = this.buf[n];
          if (q) {
            q.t0 = i.loop || late(n) ? 0 : this.onset(b);
            q.v = b;
          }
          return b;
        })
        .catch(() => {
          delete this.buf[n];
          this.retry[n] = Date.now() + 15000;
          return null;
        });
    }
    return this.buf[n];
  }
  /** les décodeurs mp3 ajoutent jusqu'à 50 ms de silence : un coup de feu doit partir tout de suite */
  onset(b) {
    const x = b.getChannelData(0),
      m = Math.min(x.length, Math.floor(b.sampleRate * 0.09));
    for (let i = 0; i < m; i++) if (Math.abs(x[i]) > 0.004) return Math.max(0, i / b.sampleRate - 0.0006);
    return 0;
  }
  vol(n) {
    const i = this.info[n];
    return i && i.volume !== undefined ? i.volume : 0.8;
  }
  /** ce qu'on entend d'ici : [gain, gauche-droite, coupure des aigus (0 = aucune), éloignement 0..1]. Zoomer sur une tour la rapproche vraiment */
  place(x, z, vox) {
    if (x === undefined || !isFinite(x)) return [1, 0, 0, 0];
    const c = this.cam,
      dx = x - c.x,
      dz = z - c.z,
      r = dx * Math.cos(c.az) - dz * Math.sin(c.az),
      D = Math.hypot(c.dist, Math.hypot(dx, dz) * 1.6);
    return [
      clamp(Math.pow(24 / D, vox ? 0.5 : 0.85), 0.3, 1.5),
      clamp(r / (c.dist * 0.34), -0.75, 0.75),
      vox ? (D < 7 ? 0 : clamp(12000 * Math.pow(7 / D, 1.1), 1500, 12000)) : D < 18 ? 0 : clamp(15000 * Math.pow(18 / D, 1.15), 3200, 15000),
      clamp((D - 12) / 40, 0, 1)
    ];
  }
  /** sortie d'une voix : gain, filtre, gauche-droite, départ vers l'écho */
  out(to, g, p, fc, send) {
    const c = this.ctx,
      G = c.createGain(),
      o = { g: G, l: [G] };
    G.gain.value = g;
    let e = G;
    const add = n => {
      e.connect(n);
      o.l.push(n);
      e = n;
    };
    if (fc) {
      add((o.f = c.createBiquadFilter()));
      o.f.type = 'lowpass';
      o.f.Q.value = 0.3;
      o.f.frequency.value = fc;
    }
    if (send > 0.015) {
      const s = (o.s = c.createGain());
      s.gain.value = send;
      e.connect(s);
      s.connect(this.rv);
      o.l.push(s);
    }
    if (p !== null && c.createStereoPanner) {
      add((o.p = c.createStereoPanner()));
      o.p.pan.value = p;
    }
    e.connect(to);
    return o;
  }
  /** prise au hasard parmi celles qui n'ont pas servi depuis longtemps : la moitié la plus récente attend son tour */
  pick(n) {
    const V = this.info[n]?.var;
    if (!V) return n;
    const H = (this.last['=' + n] = this.last['=' + n] || []),
      ok = V.filter(v => this.buf[v]?.v && !H.includes(v)),
      m = ok.length ? ok[Math.floor(Math.random() * ok.length)] : n;
    H.push(m);
    if (H.length > V.length >> 1) H.shift();
    return m;
  }
  /** rate : hauteur ; wait : départ retardé (s) ; top : hors du niveleur (true : coup énorme, qui porte loin ; 2 : gros coup) */
  play(n, x, z, v = 1, rate = 1, wait = 0, top = TOP.test(n)) {
    const c = this.ctx;
    if (!c || !this.set.sound || c.state !== 'running' || !(v > 0)) return;
    const b0 = this.buf[n];
    if (!b0?.v) {
      if (!b0) this.get(n);
      return;
    }
    const t = c.currentTime;
    if (t - (this.last[n] ?? -9) < (GAP[n] || 0.03)) return;
    const [, pr, max, dev, wet] = kind(n),
      vox = VOX.test(n),
      ui = x === undefined,
      [g0, p, fc, far] = this.place(x, z, vox),
      g = top === true ? Math.pow(g0, 0.6) : g0,
      rank = pr + Math.min(1, v * g);
    let same = 0,
      cries = 0,
      old = null,
      weak = null,
      low = rank;
    for (const w of this.live) {
      if (w.n === n) {
        same++;
        if (!old || w.t < old.t) old = w;
      }
      if (w.vox) cries++;
      const r = w.rank - Math.max(0, t - w.t) * 0.8; // un son qui s'achève compte moins
      if (r < low) {
        low = r;
        weak = w;
      }
    }
    // trop de voix : le nouveau coup coupe le plus ancien du même type, sinon le moins important ; à défaut il est ignoré
    if (vox && cries >= CRY && same < max) return;
    if (same >= max) {
      if (vox || t - old.t < 0.12) return; // un cri n'est jamais coupé
      this.kill(old);
    } else if (this.live.length >= VOICES) {
      if (!weak) return;
      this.kill(weak);
    }
    this.last[n] = t;
    // seize tours qui tirent ensemble : le même son répété s'allège au lieu de s'empiler
    const H = (this.heat[n] = this.heat[n] || { h: 0, t });
    H.h = H.h * Math.exp((H.t - t) / 0.4) + 1;
    H.t = t;
    const m = this.pick(n),
      b = this.buf[m],
      s = c.createBufferSource(),
      k = ui ? 1 : rnd(0.86, 1.08) / Math.sqrt(1 + Math.max(0, H.h - 3) * 0.16),
      amp = v * g * k * this.vol(m),
      o = this.out(ui ? this.ut : top ? this.top : pr > 1.8 ? this.hi : this.lo, amp, p || null, fc, ui ? 0 : wet * (0.1 + 0.55 * far)),
      r = rate * (ui ? 1 : rnd(1 - dev, 1 + dev));
    s.buffer = b.v;
    s.playbackRate.value = ui ? r : r * this.rt;
    s.connect(o.g);
    const w = { n, s, o, t: t + wait, pr, rank, vox, r: ui ? 0 : r };
    this.live.push(w);
    s.onended = () => {
      const i = this.live.indexOf(w);
      if (i >= 0) this.live.splice(i, 1);
      for (const q of o.l) q.disconnect();
    };
    s.start(t + wait, b.t0);
    const d = DUCK[n];
    if (d) this.duck(d, Math.min(1, v * g));
    const B = !ui && BOOM[n];
    if (B) this.boom(B, x, z, v, t);
  }
  /** force d'une explosion (0 à 3), donnée par la scène juste avant son bruit : elle règle les couches */
  blast(x, z, p) {
    const h = this.hit,
      t = this.ctx ? this.ctx.currentTime : 0;
    if (t === h.t && p < h.p) return;
    h.x = x;
    h.z = z;
    h.p = p;
    h.t = t;
  }
  /** couches d'une détonation : claquement (de près), coup dans le ventre, retombées, écho de vallée (surtout de loin) */
  boom([p0, crack, sub, fall, echo], x, z, v, t) {
    const h = this.hit,
      q = this.cam,
      known = t - h.t < 0.1 && Math.abs(h.x - x) + Math.abs(h.z - z) < 0.6,
      p = known ? Math.max(p0 * 0.6, h.p) : p0,
      f = Math.min(1.15, p / 2.2),
      far = clamp((Math.hypot(q.dist, Math.hypot(x - q.x, z - q.z) * 1.6) - 14) / 60, 0, 1), // la vue d'ensemble est vers 0,4
      near = 1 - far,
      top = p >= 2.2 || (p >= 1.5 && 2),
      room = top === true || this.live.length < VOICES - 8; // en pleine mêlée, les traînes des coups moyens cèdent la place
    if (p >= 2.35 && fall) this.play('boom_giant', x, z, v * Math.min(1, 0.45 + (p - 2.3) * 0.8), p > 2.9 ? 0.94 : 1.04);
    if (crack && near > 0.3) this.play('boom_crack', x, z, v * crack * f * near, 1, 0, top);
    if (sub) this.play('boom_sub', x, z, v * sub * f * (0.35 + 0.65 * near), p > 2.3 ? 0.9 : 1.08, 0, top);
    if (fall && room && p > 0.95) this.play('boom_fall', x, z, v * fall * Math.min(1, f) * near, p > 2 ? 0.92 : 1.1, rnd(0.1, 0.24), top);
    if (echo && room && p > 1) this.play('boom_echo', x, z, v * echo * f * (0.4 + 0.6 * far), rnd(0.94, 1.06), 0.12 + far * 0.3, top);
    if (top === true && fall && known) this.stun((v * Math.min(3, p)) / 3, x, z);
  }
  /** explosion énorme et proche : l'oreille se bouche une à deux secondes, avec un sifflement ténu ; pas plus d'une fois en quinze secondes */
  stun(k, x, z) {
    const c = this.ctx,
      t = c.currentTime,
      q = this.cam,
      D = Math.hypot(q.dist, Math.hypot(x - q.x, z - q.z) * 1.6);
    k *= clamp((54 - D) / 30, 0, 1); // la vue d'ensemble est à 39 : seuls les plus gros y assourdissent, à demi
    if (k < 0.3 || t - this.deaf < 15) return;
    this.deaf = t;
    const hold = 0.35 + 0.55 * k,
      back = 0.5 + 0.7 * k,
      fc = 2600 - 1800 * k,
      f = this.lpDeaf.frequency,
      e = this.ear.gain;
    f.cancelScheduledValues(t);
    f.setTargetAtTime(fc, t + 0.07, 0.05); // le claquement passe, puis tout s'éloigne
    f.setValueAtTime(fc, t + 0.07 + hold);
    f.exponentialRampToValueAtTime(OPEN, t + 0.07 + hold + back);
    e.cancelScheduledValues(t);
    e.setTargetAtTime(1 - 0.35 * k, t + 0.1, 0.08);
    e.setTargetAtTime(1, t + 0.07 + hold, back * 0.4);
    this.duck([1, 0.25, hold, back * 0.6], k);
    const g = c.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.011 * k, t + 0.22);
    g.gain.setTargetAtTime(0, t + hold + 0.1, back * 0.4);
    g.connect(this.fx);
    for (const [hz, a] of [
      [3870, 1],
      [5230, 0.45]
    ]) {
      const o = c.createOscillator(),
        G = c.createGain();
      o.frequency.value = hz * rnd(0.97, 1.03);
      G.gain.value = a;
      o.connect(G);
      G.connect(g);
      o.start(t);
      o.stop(t + hold + back * 2.2);
      o.onended = () => {
        G.disconnect();
        if (a === 1) setTimeout(() => g.disconnect(), 50);
      };
    }
  }
  /** ralenti : tout ce qui vient de la bataille devient grave et sourd ; k = vitesse du monde (1 : retour à la normale) */
  slow(k) {
    const up = !(k < 1),
      r = (this.rt = up ? 1 : 0.42 + 0.55 * k),
      c = this.ctx;
    if (!c || !this.lpSlow) return;
    const t = c.currentTime,
      f = this.lpSlow.frequency,
      turn = (s, r0) => s.playbackRate.setTargetAtTime(r0 * r, t, up ? 0.2 : 0.06);
    f.cancelScheduledValues(t);
    f.setTargetAtTime(up ? OPEN : 600 + 1600 * k, t, up ? 0.22 : 0.05);
    for (const w of this.live) if (w.r) turn(w.s, w.r);
    for (const L of this.loops.values()) if (L.s) turn(L.s, L.r || 1);
    for (const b of this.beds.values()) for (const s of b.s) turn(s, s.r0);
  }
  /**
   * Lit de bataille, à appeler à chaque image avec les ennemis vivants : pas de course selon le sol, masse, clameur, fusillade au loin. Le niveau suit le
   * nombre d'hommes et leur éloignement ; ordres criés, cris d'assaut, rafales lointaines et plaintes viennent par-dessus, au hasard et rarement.
   */
  battle(L, sol) {
    const c = this.ctx,
      W = this.war;
    if (!c || !this.set.sound || c.state !== 'running') return;
    const t = c.currentTime;
    if (t < W.next) return;
    if (t - W.next > 2) W.toll = this.dead.length = 0; // autre partie, ou longue pause
    const dt = Math.min(1, t - W.next + 0.2);
    W.next = t + 0.2;
    W.sol = SOL[sol] || 'dirt';
    const q = this.cam,
      ca = Math.cos(q.az),
      sa = Math.sin(q.az),
      wide = q.dist * 0.34;
    let n = 0,
      e = 0,
      p = 0,
      far = 0,
      cx = 0,
      cz = 0,
      man = null;
    for (const m of L) {
      if (!m.E.soldier || m.dead || m.hid) continue;
      const x = m.rx ?? m.x,
        z = m.rz ?? m.z,
        dx = x - q.x,
        dz = z - q.z,
        d2 = q.dist * q.dist + (dx * dx + dz * dz) * 2.56,
        a = Math.min(2.6, Math.pow(576 / d2, 0.85));
      n++;
      e += a;
      p += a * clamp((dx * ca - dz * sa) / wide, -0.75, 0.75);
      far += a * d2;
      cx += x;
      cz += z;
      if (Math.random() * n < 1) man = m;
    }
    W.n = n;
    W.slow += (n - W.slow) * Math.min(1, dt / 5);
    W.toll *= Math.exp(-dt / 9);
    W.drift = clamp(W.drift + rnd(-0.09, 0.09), 0, 1); // houle lente de la clameur
    this.get('march_' + W.sol + '_loop');
    const m = Math.sqrt(e / 250), // 250 hommes à distance moyenne : 1
      D = n ? Math.sqrt(far / e) : 30,
      fc = D < 14 ? OPEN : clamp(OPEN * Math.pow(14 / D, 1.6), 2400, OPEN),
      pan = n ? p / e : 0,
      sw = 0.7 + 0.45 * W.drift;
    for (const s of ['dirt', 'gravel', 'sand', 'road', 'snow'])
      if (s === W.sol || this.beds.has('march_' + s + '_loop'))
        this.bed('march_' + s + '_loop', s === W.sol && n > 2 ? Math.min(1, 0.95 * Math.pow(m, 0.4) * soft(n, 0, 24)) : 0, pan, fc);
    this.bed('horde_loop', soft(n, 12, 190) * Math.min(1, 0.8 * m), pan * 0.6, fc);
    this.bed('clamor_loop', soft(n, 15, 190) * Math.min(1, 0.85 * m) * sw, pan * 0.5, Math.min(OPEN, fc * 1.3));
    this.bed('fight_loop', soft(n, 8, 150) * (0.95 - 0.35 * W.drift), 0, OPEN);
    this.pain(t); // les blessés s'entendent encore quand il n'y a plus personne debout
    if (!n) return;
    cx /= n;
    cz /= n;
    const crowd = soft(n, 10, 160);
    if (n - W.slow > 14 && t > W.charge) {
      W.charge = t + rnd(14, 24);
      W.slow = n;
      this.play('charge', cx, cz, 0.45 + 0.5 * crowd);
    }
    if (n > 5 && t > W.yell) {
      if (W.yell) this.play('yell', man.rx ?? man.x, man.rz ?? man.z, rnd(0.8, 1.2), rnd(0.9, 1.1));
      W.yell = t + rnd(3.5, 9) * (1.3 - 0.6 * crowd);
    }
    if (n > 7 && t > W.far) {
      if (W.far) this.play('far_burst', q.x + rnd(-17, 17), q.z - rnd(6, 16), rnd(0.45, 1), rnd(0.92, 1.08));
      W.far = t + rnd(1.4, 6) * (1.3 - 0.6 * crowd);
    }
  }
  /** plaintes de blessés après une hécatombe, là où les hommes sont tombés ; coupées avec le réglage du sang */
  pain(t) {
    const W = this.war;
    if (this.set.gore === false || W.toll < 3 || t < W.moan || !this.dead.length) return;
    const d = this.dead[Math.floor(Math.random() * this.dead.length)];
    W.moan = t + rnd(2.4, 6);
    this.play('moan', d.x + rnd(-0.3, 0.3), d.z + rnd(-0.3, 0.3), rnd(0.85, 1.25), rnd(0.9, 1.1));
  }
  /** un fantassin tombe : quand toute une section est fauchée, un chœur de cris remplace la somme des cris isolés */
  fell(x, z) {
    const c = this.ctx,
      W = this.war;
    if (!c || !this.set.sound) return;
    const t = c.currentTime,
      d = this.dead.length > 5 ? this.dead.shift() : {};
    d.x = x;
    d.z = z;
    this.dead.push(d);
    W.toll++;
    if (t - W.f0 > 0.5) {
      W.f0 = t;
      W.fn = 0;
    }
    if (++W.fn === 5 && this.set.gore !== false && t > W.agony) {
      W.agony = t + rnd(2.4, 5);
      this.play('agony', x, z, rnd(0.65, 0.95), rnd(0.92, 1.08), 0.12);
    }
  }
  /** une nappe du lit de bataille : deux lectures décalées, à gauche et à droite ; g = 0 la laisse s'éteindre */
  bed(n, g, p, fc) {
    const c = this.ctx,
      t = c.currentTime;
    let b = this.beds.get(n);
    g *= this.vol(n);
    if (!b) {
      if (g < 0.002) return;
      const q = this.buf[n];
      if (!q?.v) {
        if (!q) this.get(n);
        return;
      }
      b = { g: c.createGain(), f: c.createBiquadFilter(), s: [], p: [], l: [] };
      b.g.gain.value = 0;
      b.f.type = 'lowpass';
      b.f.Q.value = 0.3;
      b.f.frequency.value = fc;
      b.f.connect(b.g);
      b.g.connect(this.bd);
      for (const k of c.createStereoPanner ? [-1, 1] : [0]) {
        const s = c.createBufferSource();
        s.buffer = q.v;
        this.points(s, n);
        s.r0 = 1 + k * 0.012; // les deux lectures ne se recalent jamais
        s.playbackRate.value = s.r0 * this.rt;
        if (k) {
          const o = c.createStereoPanner();
          o.pan.value = clamp(p + k * 0.55, -0.9, 0.9);
          s.connect(o);
          o.connect(b.f);
          b.p.push([o, k]);
        } else s.connect(b.f);
        const len = (s.loopEnd || q.v.duration) - s.loopStart;
        s.start(t, s.loopStart + Math.random() * 0.4 * len + (k > 0 ? 0.47 * len : 0));
        b.s.push(s);
      }
      this.beds.set(n, b);
      this.guard();
    }
    b.until = t + 0.8; // battle() n'est plus appelé (pause, fin, menu) : la nappe s'éteint
    b.last = g < 0.002 ? b.last || t : 0;
    b.g.gain.setTargetAtTime(g, t, g > (b.v || 0) ? 0.45 : 0.9);
    b.v = g;
    b.f.frequency.setTargetAtTime(fc, t, 0.25);
    for (const [o, k] of b.p) o.pan.setTargetAtTime(clamp(p + k * 0.55, -0.9, 0.9), t, 0.4);
  }
  /** arrêt des nappes muettes ou abandonnées */
  rest(t) {
    for (const [n, b] of this.beds) {
      const lost = t > b.until;
      if (!lost && !(b.last && t - b.last > 5)) continue;
      this.beds.delete(n);
      b.g.gain.cancelScheduledValues(t);
      b.g.gain.setTargetAtTime(0, t, 0.16);
      b.s[0].onended = () => {
        b.g.disconnect();
        b.f.disconnect();
        for (const [o] of b.p) o.disconnect();
      };
      for (const s of b.s) s.stop(t + 1);
    }
  }
  ui(n, v = 0.6) {
    this.play(n, undefined, undefined, v);
  }
  /** coupe une voix sans claquement */
  kill(w) {
    const t = this.ctx.currentTime,
      i = this.live.indexOf(w);
    if (i >= 0) this.live.splice(i, 1);
    w.o.g.gain.setTargetAtTime(0, t, 0.012);
    try {
      w.s.stop(t + 0.07);
    } catch {
      /* déjà arrêté */
    }
  }
  /** creux sous un gros coup ; k = force du coup entendue. Un creux plus faible n'interrompt pas un plus profond en cours */
  duck([a, b, hold, back], k) {
    const t = this.ctx.currentTime,
      deep = (1 - Math.min(a, b)) * k;
    if (this.dip && t < this.dip.t && deep < this.dip.k) return;
    this.dip = { t: t + hold, k: deep };
    for (const [p, q] of [
      [this.lo.gain, a],
      [this.bd.gain, a],
      [this.mi.gain, a < 0.5 ? 0.4 + a : 1], // sous un coup énorme, même les canons s'effacent
      [this.duMu.gain, b],
      [this.duAm.gain, b]
    ]) {
      p.cancelScheduledValues(t);
      p.setTargetAtTime(1 - (1 - q) * k, t, 0.012);
      p.setTargetAtTime(1, t + hold, back);
    }
  }
  /** points de boucle : le mp3 ajoute du silence au début et à la fin */
  points(s, n) {
    const i = this.info[n];
    s.loop = true;
    if (i?.loopEnd > i?.loopStart && i.loopEnd <= s.buffer.duration) {
      s.loopStart = i.loopStart;
      s.loopEnd = i.loopEnd;
    }
  }
  /** boucle entretenue : à rappeler à chaque image, sinon elle s'éteint. Plusieurs sources (id) du même son se fondent en une seule voix */
  loop(n, id, x, z, v = 1, rate = 1) {
    const c = this.ctx;
    if (!c || !this.set.sound || c.state !== 'running') return;
    const b = this.buf[n];
    if (!b?.v) {
      if (!b) this.get(n);
      return;
    }
    let L = this.loops.get(n);
    if (!L) this.loops.set(n, (L = { ids: new Map() }));
    const [g, p, fc, far] = this.place(x, z);
    L.ids.set(id, { a: v * g, p, fc, far, rate, until: c.currentTime + HOLD });
    if (!L.s) this.mix(n, L);
    this.guard();
  }
  /** garde : le jeu peut cesser d'appeler update() (réglages, retour au menu, affichage repris par iOS) ; les boucles doivent s'éteindre quand même */
  guard() {
    if (!this.dog)
      this.dog = setInterval(() => {
        if (performance.now() - this.seen > 1000) this.update(); // une image très lente n'est pas un arrêt
        if (this.loops.size || this.beds.size) return;
        clearInterval(this.dog);
        this.dog = 0;
      }, 250);
  }
  /** niveau d'ensemble d'une boucle : somme en énergie, position moyenne */
  mix(n, L) {
    const c = this.ctx,
      t = c.currentTime,
      i = this.info[n] || {};
    let e = 0,
      p = 0,
      far = 0,
      fc = 0,
      rate = 1;
    for (const [id, q] of L.ids) {
      if (t > q.until) {
        L.ids.delete(id);
        continue;
      }
      const w = q.a * q.a;
      e += w;
      p += q.p * w;
      far += q.far * w;
      fc = Math.max(fc, q.fc || 20000);
      rate = q.rate;
    }
    if (!L.ids.size) return false;
    const w = e || 1,
      g = Math.min(1.6, Math.sqrt(e)) * this.vol(n);
    p /= w;
    if (!L.s) {
      const s = (L.s = c.createBufferSource()),
        [r0, up] = i.up || [1, 0];
      L.o = this.out(this.lo, 0, p, Math.min(20000, fc), 0.35 * (0.1 + 0.55 * (far / w)));
      s.buffer = this.buf[n].v;
      this.points(s, n);
      // mise en route : le régime monte
      s.playbackRate.setValueAtTime(rate * r0 * this.rt, t);
      if (up) s.playbackRate.setTargetAtTime(rate * this.rt, t, up / 3);
      L.r = rate;
      s.connect(L.o.g);
      s.start(t, s.loopStart + Math.random() * ((s.loopEnd || s.buffer.duration) - s.loopStart));
      L.o.g.gain.setTargetAtTime(g, t, 0.03);
      L.at = t + up;
    } else {
      L.o.g.gain.setTargetAtTime(g, t, 0.06);
      L.o.p?.pan.setTargetAtTime(p, t, 0.1);
      L.o.f?.frequency.setTargetAtTime(Math.min(20000, fc), t, 0.1);
      if (t > L.at && Math.abs(rate - (L.r || 1)) > 0.004) L.s.playbackRate.setTargetAtTime((L.r = rate) * this.rt, t, 0.08);
    }
    return true;
  }
  update(cam) {
    if (cam) this.cam = cam;
    this.seen = performance.now();
    const c = this.ctx;
    if (!c) return;
    if (this.beds.size) this.rest(c.currentTime);
    for (const [n, L] of this.loops)
      if (!this.mix(n, L)) {
        this.loops.delete(n);
        if (!L.s) continue;
        // arrêt : le régime retombe en même temps que le volume
        const t = c.currentTime,
          d = this.info[n]?.down || 0.2,
          s = L.s,
          o = L.o;
        o.g.gain.setTargetAtTime(0, t, d / 3);
        if (this.info[n]?.down) s.playbackRate.setTargetAtTime(0.55, t, d);
        s.onended = () => o.l.forEach(q => q.disconnect());
        s.stop(t + d * 2);
      }
  }
  async track(key, n, out, v, wide) {
    this['want' + key] = n;
    const c = this.ctx;
    if (!c) return;
    const cur = this['cur' + key];
    if (cur && cur.n === n) return;
    if (cur) {
      const t = c.currentTime;
      cur.g.gain.cancelScheduledValues(t);
      cur.g.gain.setTargetAtTime(0, t, 0.6);
      for (const s of cur.s) s.stop(t + 3);
      // une musique décodée pèse des dizaines de Mo : on ne garde que celle qui joue
      setTimeout(() => {
        if (this['cur' + key]?.n !== cur.n && this['want' + key] !== cur.n) delete this.buf[cur.n];
      }, 3200);
      this['cur' + key] = null;
    }
    if (!n) return;
    await this.catalog(); // points de boucle et volume
    const b = await this.get(n);
    if (this.ctx === c && this['want' + key] !== n && this['cur' + key]?.n !== n) delete this.buf[n]; // remplacée pendant son chargement : 20 à 30 Mo pour rien
    if (!b || this.ctx !== c || this['want' + key] !== n || this['cur' + key]?.n === n) return;
    const g = c.createGain(),
      S = [];
    g.gain.value = 0;
    g.gain.setTargetAtTime(v * this.vol(n), c.currentTime, 0.9);
    g.connect(out);
    // ambiance mono : deux lectures décalées, à gauche et à droite, donnent la largeur
    for (const p of wide && c.createStereoPanner ? [-0.7, 0.7] : [0]) {
      const s = c.createBufferSource();
      s.buffer = b;
      this.points(s, n);
      if (p) {
        const q = c.createStereoPanner();
        q.pan.value = p;
        s.connect(q);
        q.connect(g);
      } else s.connect(g);
      s.start(0, s.loopStart + (p > 0 ? 0.47 * ((s.loopEnd || b.duration) - s.loopStart) : 0));
      S.push(s);
    }
    this['cur' + key] = { s: S, g, n };
  }
  music(n) {
    this.wantMusic = n;
    if (this.ctx) this.track('Music', n, this.duMu, 1);
  }
  ambience(n) {
    this.wantAmb = n;
    if (this.ctx) this.track('Amb', n, this.duAm, 0.75, true);
  }
  suspend() {
    if (this.ctx && this.ctx.state === 'running') this.ctx.suspend().catch(() => {});
  }
}
