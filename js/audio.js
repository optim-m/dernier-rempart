// Son : WebAudio. Vrais enregistrements en plusieurs prises (jamais deux fois la même de suite), éloignement (niveau, aigus, écho du terrain) lié au
// cadrage et au zoom, voix limitées par priorité, gros tirs qui écrasent un instant le reste, armes rotatives qui montent et descendent en régime.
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
  build: 0.08
};
/** [importance 0 à 3, voix simultanées de ce son, écart de hauteur, part d'écho] ; le premier motif qui convient l'emporte */
const KIND = [
  [/^(explosion_big|a10_|ac130_105|cannon_big|howitzer)/, 3, 5, 0.05, 0.4],
  [/^(siren|victory|defeat|radio_beep|error|upgrade|build|sell|click|coin)/, 3, 3, 0, 0],
  [/^(explosion|mine|cannon|railgun|sniper|enemy_cannon|ac130_40|emp|jet_)/, 2, 6, 0.06, 0.6],
  [/^(missile|javelin|rocket|mortar_out|drone_dive|shell_whistle)/, 2, 5, 0.05, 0.7],
  [/^scream/, 1, 2, 0.05, 1],
  [/^(mg|ac130_25)/, 1, 7, 0.04, 0.8],
  [/^(gore|enemy_|minigun_down|debris)/, 1, 4, 0.07, 0.9],
  [/./, 0, 4, 0.09, 0.8]
];
/** gros coups : [creux des petits sons, creux de la musique et de l'ambiance, tenue (s), retour (s)] */
const DUCK = {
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
const VOICES = 26,
  HOLD = 0.22, // une boucle non rappelée s'éteint après ce délai
  rnd = (a, b) => a + Math.random() * (b - a),
  clamp = (x, a, b) => Math.max(a, Math.min(b, x)),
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
  /** petits sons et boucles -> lo ; gros coups -> hi ; écho commun ; musique et ambiance baissent sous les explosions ; compresseur, écrêtage doux */
  graph(c) {
    const G = (v, ...to) => {
      const g = c.createGain();
      g.gain.value = v;
      for (const t of to) g.connect(t);
      return g;
    };
    const clip = c.createWaveShaper(),
      half = G(0.5, clip); // la courbe couvre ±2
    clip.curve = curve();
    clip.connect(c.destination);
    const lim = c.createDynamicsCompressor();
    lim.threshold.value = -12;
    lim.knee.value = 8;
    lim.ratio.value = 5;
    lim.attack.value = 0.004;
    lim.release.value = 0.18;
    lim.connect(G(0.8, half));
    this.fx = G(1, lim);
    this.hi = G(1, this.fx);
    this.lo = G(1, this.fx);
    this.mu = G(1, lim);
    this.duMu = G(1, this.mu);
    this.duAm = G(1, this.fx);
    this.am = this.duAm;
    this.rv = G(1);
    try {
      const v = c.createConvolver();
      v.normalize = false;
      v.buffer = impulse(c);
      this.rv.connect(v);
      v.connect(G(0.55, this.fx));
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
        this.live = [];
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
        B = N.filter(n => /_loop$/.test(n) && this.info[n].duration < 7.5);
      for (const Q of [L, B]) for (let i = 0; i < Q.length; i += 6) await Promise.all(Q.slice(i, i + 6).map(n => this.get(n)));
      this.pk = null;
    })());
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
  place(x, z) {
    if (x === undefined || !isFinite(x)) return [1, 0, 0, 0];
    const c = this.cam,
      dx = x - c.x,
      dz = z - c.z,
      r = dx * Math.cos(c.az) - dz * Math.sin(c.az),
      D = Math.hypot(c.dist, Math.hypot(dx, dz) * 1.6);
    return [
      clamp(Math.pow(24 / D, 0.85), 0.3, 1.5),
      clamp(r / (c.dist * 0.34), -0.75, 0.75),
      D < 18 ? 0 : clamp(15000 * Math.pow(18 / D, 1.15), 3200, 15000),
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
  /** prise au hasard, jamais deux fois la même de suite */
  pick(n) {
    const V = this.info[n]?.var;
    if (!V) return n;
    const ok = V.filter(v => this.buf[v]?.v && v !== this.last['=' + n]);
    return (this.last['=' + n] = ok.length ? ok[Math.floor(Math.random() * ok.length)] : n);
  }
  play(n, x, z, v = 1, rate = 1) {
    const c = this.ctx;
    if (!c || !this.set.sound || c.state !== 'running' || !(v > 0)) return;
    const b0 = this.buf[n];
    if (!b0?.v) {
      if (!b0) this.get(n);
      return;
    }
    const t = c.currentTime;
    if (t - (this.last[n] || -9) < (GAP[n] || 0.03)) return;
    const [, pr, max, dev, wet] = kind(n),
      [g, p, fc, far] = this.place(x, z);
    let same = 0,
      old = null,
      weak = null;
    for (const w of this.live) {
      if (w.n === n) {
        same++;
        if (!old || w.t < old.t) old = w;
      }
      if (w.pr < pr || (w.pr === pr && t - w.t > 0.5)) if (!weak || w.pr < weak.pr || (w.pr === weak.pr && w.t < weak.t)) weak = w;
    }
    // trop de voix : le nouveau coup coupe le plus ancien du même type, sinon le moins important ; à défaut il est ignoré
    if (same >= max) {
      if (t - old.t < 0.12) return;
      this.kill(old);
    } else if (this.live.length >= VOICES) {
      if (!weak) return;
      this.kill(weak);
    }
    this.last[n] = t;
    const m = this.pick(n),
      b = this.buf[m],
      s = c.createBufferSource(),
      k = x === undefined ? 1 : rnd(0.86, 1.08),
      amp = v * g * k * this.vol(m),
      o = this.out(pr > 1 ? this.hi : this.lo, amp, p || null, fc, x === undefined ? 0 : wet * (0.1 + 0.55 * far));
    s.buffer = b.v;
    s.playbackRate.value = rate * (x === undefined ? 1 : rnd(1 - dev, 1 + dev));
    s.connect(o.g);
    const w = { n, s, o, t, pr };
    this.live.push(w);
    s.onended = () => {
      const i = this.live.indexOf(w);
      if (i >= 0) this.live.splice(i, 1);
      for (const q of o.l) q.disconnect();
    };
    s.start(t, b.t0);
    const d = DUCK[n];
    if (d) this.duck(d, Math.min(1, v * g));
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
  /** creux sous un gros coup ; k = force du coup entendue */
  duck([a, b, hold, back], k) {
    const t = this.ctx.currentTime;
    for (const [p, q] of [
      [this.lo.gain, a],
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
    // garde : le jeu peut cesser d'appeler update() (réglages, retour au menu, affichage repris par iOS) ; les boucles doivent s'éteindre quand même
    if (!this.dog)
      this.dog = setInterval(() => {
        if (performance.now() - this.seen > 1000) this.update(); // une image très lente n'est pas un arrêt
        if (this.loops.size) return;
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
      s.playbackRate.setValueAtTime(rate * r0, t);
      if (up) s.playbackRate.setTargetAtTime(rate, t, up / 3);
      s.connect(L.o.g);
      s.start(t, s.loopStart + Math.random() * ((s.loopEnd || s.buffer.duration) - s.loopStart));
      L.o.g.gain.setTargetAtTime(g, t, 0.03);
      L.at = t + up;
    } else {
      L.o.g.gain.setTargetAtTime(g, t, 0.06);
      L.o.p?.pan.setTargetAtTime(p, t, 0.1);
      L.o.f?.frequency.setTargetAtTime(Math.min(20000, fc), t, 0.1);
      if (t > L.at && Math.abs(rate - (L.r || 1)) > 0.004) L.s.playbackRate.setTargetAtTime((L.r = rate), t, 0.08);
    }
    return true;
  }
  update(cam) {
    if (cam) this.cam = cam;
    this.seen = performance.now();
    const c = this.ctx;
    if (!c) return;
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
