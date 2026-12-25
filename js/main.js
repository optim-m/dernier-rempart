// Chef d'orchestre : états du jeu, sélection, construction, boucle d'affichage, reprise.
import { Engine } from './render/engine.js';
import { Stage, enemyTypes } from './render/stage.js';
import { HIGH } from './sim/world.js';
import { Audio } from './audio.js';
import { Save } from './save.js';
import { Cloud } from './cloud.js';
import { Hud } from './ui/hud.js';
import { Input } from './ui/input.js';
import { Screens } from './ui/screens.js';
import { LEVELS, UNLOCKS } from './data/levels.js';
import { TOWERS, TRAPS, towerStats } from './data/towers.js';
import { ABILITIES, ABILITY_ORDER } from './data/tech.js';
import { num } from './ui/dom.js';

const $ = id => document.getElementById(id);

/** bataille de l'écran titre : carte, flot d'assaillants, défenses [type, colonne, rangée, niveau, branche] */
const DEMO = {
  level: 8,
  wave: 13,
  gap: 0.36, // un ennemi toutes les 0,36 s, au plus 40 à la fois
  max: 40,
  s: 17.5, // point d'entrée sur la route, ou plus en amont si l'endroit est à l'écran
  pool: ['soldat', 'soldat', 'soldat', 'soldat', 'soldat', 'soldat', 'eclaireur', 'jeep', 'blinde', 'tank'].map(t => [t, 1]),
  towers: [
    ['minigun', 5, 7, 4, 'A'],
    ['cannon', 5, 10, 4, 'A'],
    ['mlrs', 4, 10, 3],
    ['cannon', 3, 7, 3],
    ['minigun', 7, 9, 2],
    ['javelin', 6, 10, 2],
    ['mg', 6, 7, 2],
    ['flame', 2, 7, 2],
    ['cannon', 1, 14, 4, 'B'],
    ['missile', 9, 8, 3]
  ]
};

export class Game {
  constructor() {
    this.save = new Save();
    this.audio = new Audio(this.save.d.set);
    this.engine = new Engine($('view'), this.wantQ());
    this.stage = new Stage(this.engine, this.audio);
    this.input = new Input(this, $('view'));
    this.hud = new Hud(this);
    this.screens = new Screens(this);
    $('ui').append(this.hud.el, this.screens.el);
    this.playing = false;
    this.paused = false;
    this.speed = this.save.d.set.speed;
    this.arm = null;
    this.cell = null;
    this.tower = null;
    this.abil = null;
    this.applySettings();
    this.bindStage();
    this.bindPage();
    this.t0 = 0;
    this.loop = this.loop.bind(this);
    requestAnimationFrame(this.loop);
    this.cloud = new Cloud(this.save, () => {
      this.applySettings();
      if (this.screens.name === 'title') this.screens.title();
      else if (this.screens.name === 'campaign') this.screens.campaign();
    });
    this.cloud.start();
  }
  wantQ() {
    const q = this.save.d.set.quality;
    return q === 'auto' ? this.autoQ || 'haute' : q;
  }
  applySettings() {
    const S = this.save.d.set,
      q = this.wantQ();
    if (this.engine.qName !== q) this.engine.setQuality(q);
    this.audio.set = S;
    this.audio.apply();
    this.engine.setLook(S.vivid);
    this.stage.shakeOn = S.shake;
    if (this.stage.setGore) this.stage.setGore(S.gore);
    else this.stage.gore = S.gore;
    if (this.stage.world && this.playing) this.stage.world.autoWave = S.auto;
  }
  bindPage() {
    const un = () => this.audio.unlock();
    for (const t of ['pointerup', 'touchend', 'click', 'keydown']) addEventListener(t, un, { passive: true });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        if (this.playing && !this.paused && !this.over) this.pause();
        this.audio.suspend();
        this.cloud.flush();
      } else if (this.engine.lost && !this.save.volatile) location.reload();
      else this.audio.wake();
    });
    addEventListener('pagehide', () => {
      this.autosave();
      this.cloud.flush();
    });
    let rt;
    const rs = () => {
      this.layout();
      clearTimeout(rt);
      rt = setTimeout(() => this.layout(), 260);
    };
    addEventListener('resize', rs);
    addEventListener('orientationchange', rs);
    if (window.visualViewport) visualViewport.addEventListener('resize', rs);
    this.engine.onlost = () => {
      this.autosave();
      this.cloud.flush();
      this.paused = true;
      this.disarm();
      this.screens.error(
        'Safari a repris la mémoire graphique. ' +
          (this.save.d.run ? 'Ta partie est enregistrée au début de la vague.' : 'Relance le jeu pour continuer.'),
        () => location.reload(),
        {
          title: 'Affichage interrompu',
          label: 'Relancer le jeu',
          menu: false
        }
      );
    };
  }
  /** marges occupées par l'interface, pour cadrer la carte dans la zone libre */
  layout() {
    const e = this.engine,
      r = document.documentElement,
      land = innerWidth > innerHeight * 1.05;
    r.classList.toggle('land', land);
    // pouvoirs : en ligne au-dessus de la barre sur un écran haut, en colonne à droite sinon, sans jamais couvrir la carte
    const row = !land && this.hud.v.abil.childElementCount > 0 && innerHeight > innerWidth * 1.85;
    r.classList.toggle('abrow', row);
    if (this.playing && !this.hud.el.hidden) {
      const t = this.hud.v.ctl.getBoundingClientRect(),
        d = this.hud.v.tray.getBoundingClientRect(),
        haut = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].some(c => this.W.map.high(c, 0)), // plateau en première rangée : dessiné plus haut
        a = this.hud.v.abil; // ni les pouvoirs ni le bouton d'assaut ne doivent couvrir de cases constructibles
      e.insets = land
        ? {
            t: t.bottom + 2,
            b: 6,
            l: a.childElementCount ? a.getBoundingClientRect().right + 3 : parseFloat(getComputedStyle(this.hud.el).paddingLeft) || 0,
            r: innerWidth - d.left + 4
          }
        : {
            t: t.bottom + (haut ? 62 : 44), // le bouton d'assaut en fait 52, la première rangée commence plus bas que le cadre
            b: innerHeight - (row ? a.getBoundingClientRect().top : d.top) + 4,
            l: 0,
            r: a.childElementCount && !row ? innerWidth - a.getBoundingClientRect().left + 3 : 0
          };
    } else e.insets = { t: 0, b: 0, l: 0, r: 0 };
    const w = e.w,
      hh = e.h,
      u = e.user;
    e.resize();
    if (e.w === w && e.h === hh) {
      if (!u) e.fit();
    }
  }

  // ------------------------------------------------ scène du titre
  async demo() {
    const L = { ...LEVELS[DEMO.level - 1], waves: 9, money: 0, pool: DEMO.pool, boss: undefined, tuto: false },
      st = this.stage;
    st.demo = true;
    try {
      const w = await st.open(L, { endless: true, autoWave: false, towers: new Set(DEMO.towers.map(q => q[0])) }, (a, b) =>
        this.screens.progress(a, b)
      );
      w.maxLives = w.lives = 1e9;
      w.wave = DEMO.wave - 1;
      for (const [t, c, r, l, b] of DEMO.towers) {
        let q = null,
          bd = 9;
        for (let y = r - 2; y <= r + 2; y++)
          for (let x = c - 2; x <= c + 2; x++)
            if (w.canPlace(t, x, y)) {
              const d = Math.hypot(x - c, y - r);
              if (d < bd) {
                bd = d;
                q = [x, y];
              }
            }
        if (!q) continue;
        const o = w.place(t, q[0], q[1], true);
        o.level = l;
        o.branch = b || null;
      }
      w.refresh();
      w.events.length = 0;
      for (const t of w.towers) st.guns.add(t);
      st.lampDirty = true;
      w.callWave();
      w.spawn.length = 0; // le flot continu de feed() remplace la vague
      this.engine.place(this.demoCam(0));
      this.engine.cam.updateMatrixWorld();
      for (let i = 0; i < 600; i++) {
        this.feed(1 / 30);
        w.step();
      }
      w.events.length = 0;
      this.demoT = 0;
      this.ready = true;
    } catch (e) {
      if (e.message !== 'annulé') {
        console.error(e);
        st.close(); // nouvel essai au prochain passage par le titre
        this.screens.loadE && (this.screens.loadE.textContent = 'Décor indisponible, le jeu reste jouable.');
      }
    }
  }
  /** caméra du titre : les combats restent dans la partie de l'écran que ni le logo ni les boutons ne couvrent */
  demoCam(t) {
    const land = this.engine.land;
    return {
      x: (land ? 7.4 : 6.1) + Math.sin(t * 0.11) * 1.1,
      z: (land ? 6.8 : 7.8) + Math.sin(t * 0.07) * 1.6,
      dist: (land ? 13 : 19) + Math.sin(t * 0.13) * 2,
      az: (land ? 1.2 : 0.35) + Math.sin(t * 0.05) * 0.5
    };
  }
  /** bataille du titre : flot continu d'assaillants, qui entrent toujours hors du champ de la caméra */
  feed(dt) {
    const w = this.W,
      e = this.engine,
      P = DEMO.pool;
    this.demoF = (this.demoF || 0) + dt;
    while (this.demoF > DEMO.gap) {
      this.demoF -= DEMO.gap;
      if (w.enemies.length >= DEMO.max) continue;
      let s = DEMO.s;
      for (; s > 0; s -= 1.5) {
        const q = w.map.paths[0].at(s, 0, {}),
          o = e.toScreen(q.x, 0, q.z);
        if (o.x < -30 || o.x > e.w + 30 || o.y < -30 || o.y > e.h + 30) break;
      }
      w.addEnemy(P[Math.floor(Math.random() * P.length)][0], 0, Math.max(0, s));
    }
  }
  title() {
    this.playing = false;
    this.hud.close();
    this.screens.title();
    this.audio.music('music_menu');
    this.audio.ambience(null);
    this.layout();
    if (!(this.stage.demo && this.stage.tok)) this.demo();
  }

  // ------------------------------------------------ partie
  async start(level, opt = {}) {
    this.level = level;
    this.opt = opt;
    this.over = false;
    this.paused = false;
    this.playing = false;
    this.hud.close();
    this.engine.free = null;
    const sv = this.save,
      st = this.stage;
    st.demo = false;
    this.screens.loading(level);
    await new Promise(r => setTimeout(r, 30));
    const tow = new Set(Object.keys(UNLOCKS).filter(t => sv.hasTower(t, level.id))),
      ab = new Set(Object.keys(ABILITIES).filter(a => sv.hasAbility(a, level.id)));
    try {
      const w = await st.open(
        level,
        {
          diff: opt.diff || 'normal',
          endless: opt.endless,
          tech: sv.d.tech,
          autoWave: sv.d.set.auto,
          seed: level.id * 7 + (sv.d.stat.wins % 97),
          save: opt.save,
          towers: tow
        },
        (a, b) => this.screens.progress(a, b)
      );
      this.screens.hide();
      this.hud.open(w, tow, ab);
      this.playing = true;
      this.engine.frames.length = 0;
      if (this.engine.scale < 1) this.engine.next = 1;
      this.disarm();
      this.engine.user = false;
      this.layout();
      Object.assign(this.engine.cur, this.engine.home, { dist: this.engine.home.dist * 0.62, z: this.engine.home.z + (level.id === 1 ? 3 : 2) });
      this.time = 0;
      this.audio.music('music_battle');
      this.audio.ambience(st.amb);
      sv.d.last = level.id;
      this.coachStep = level.tuto && !sv.d.tuto && !opt.save ? 1 : 0;
      this.coach();
      this.snap = w.wave ? null : w.save();
    } catch (e) {
      if (e.message === 'annulé') return;
      console.error(e);
      if (e.name === 'Reprise') {
        sv.setRun(null);
        sv.write();
        return this.screens.error('Cette partie enregistrée ne peut plus être reprise. Tes étoiles sont intactes.', () => this.title(), {
          title: 'Reprise impossible',
          label: 'Menu principal',
          menu: false
        });
      }
      this.screens.error('Vérifie ta connexion puis réessaie.', () => this.start(level, opt));
    }
  }
  /** progression effacée ou restaurée : la partie ouverte n'a plus de sens */
  dropGame() {
    if (!this.playing) return;
    this.snap = null;
    this.leave();
    this.paused = false;
    this.title();
  }
  resume() {
    const r = this.save.d.run;
    if (!r) return this.screens.title();
    this.start(LEVELS[r.level - 1], { diff: r.diff, endless: r.endless, save: r });
  }
  restart() {
    this.save.setRun(null);
    this.save.write();
    this.start(this.level, { diff: this.opt.diff, endless: this.opt.endless });
  }
  leave() {
    this.playing = false;
    this.hud.close();
    this.audio.music('music_menu');
    this.audio.ambience(null);
    this.over = false;
    this.stage.close();
  }
  quit() {
    this.autosave();
    this.leave();
    this.paused = false;
    this.title();
  }
  /** la partie est enregistrée entre deux vagues ; en pleine vague on garde le dernier état stable */
  autosave() {
    const w = this.stage.world;
    if (!w || !this.playing || this.over || w.state === 'won' || w.state === 'lost') return;
    if (!w.spawn.length && !w.enemies.length) this.snap = w.save();
    this.keep();
  }
  /** enregistre le dernier point de reprise, et le record en mode sans fin */
  keep() {
    const s = this.snap,
      d = this.save.d;
    if (!s || !(s.wave > 0 || s.towers.length)) return;
    if (s.endless) d.best[s.level] = Math.max(d.best[s.level] || 0, s.wave);
    if (d.run !== s) this.save.setRun(s);
    this.save.write();
  }
  pause() {
    if (!this.playing || this.over) return;
    this.paused = true;
    this.disarm();
    this.autosave();
    this.audio.ui('click', 0.5);
    this.screens.pause();
  }
  unpause() {
    this.paused = false;
    this.screens.hide();
  }
  cycleSpeed() {
    this.speed = (this.speed % 3) + 1;
    this.save.d.set.speed = this.speed;
    this.save.write();
    this.hud.speed();
    this.audio.ui('click', 0.5);
  }
  callWave() {
    const w = this.stage.world;
    if (w && this.playing && !this.paused && w.canCall()) w.callWave();
  }

  bindStage() {
    const on = this.stage.on,
      H = this.hud,
      P = () => this.playing;
    Object.assign(on, {
      kill: ev => {
        if (!P()) return;
        const e = ev.e;
        if (e.E.gold && e.rx !== undefined && ev.gold >= 4) H.pop(e.rx, (e.ry || 0) + 0.7, e.rz, '+' + ev.gold, 'g');
        this.save.d.stat.kills++;
        H.streak();
      },
      wave: ev => {
        if (!P()) return;
        const w = this.stage.world,
          W = ev.wave;
        this.snap = w.mark;
        this.keep();
        H.waveBanner(W, !w.endless && W.w === w.lastWave);
        this.audio.play(W.kind === 'boss' ? 'siren' : 'radio_beep', undefined, undefined, 0.7);
        if (ev.bonus) H.toast(`Appel anticipé : +${ev.bonus} crédits`);
        const nw = Object.keys(W.total).find(t => !this.save.d.seen[t]);
        for (const t in W.total) this.save.d.seen[t] = 1;
        if (nw && !this.coachStep) H.enemyCard(nw);
        if (this.coachStep && this.coachStep < 4) {
          this.coachStep = 4;
          this.coach();
        }
      },
      cleared: ev => {
        if (!P()) return;
        H.toast(`Vague ${ev.wave} repoussée : +${ev.bonus} crédits`);
        this.audio.ui('coin', 0.6);
        setTimeout(() => this.autosave(), 0);
        if (this.coachStep === 4) {
          this.coachStep = 5;
          this.coach();
        }
      },
      leak: ev => {
        const q = this.stage.world.map.hq;
        if (P()) H.pop(q.x, 1.2 + this.gy(q.x, q.z), q.z, '-' + ev.n, 'l');
      },
      rank: ev => {
        if (P()) H.pop(ev.tower.x, 1.1 + this.gy(ev.tower.x, ev.tower.z), ev.tower.z, 'Grade ' + ev.tower.rank, 'k');
      },
      build: () => {
        if (P() && !this.stage.world.enemies.length) this.autosave();
        if (this.coachStep === 1 || this.coachStep === 2) {
          this.coachStep = 3;
          this.coach();
        }
      },
      upgrade: () => {
        if (this.coachStep === 5) this.endCoach();
      },
      towerOff: ev => {
        if (P()) H.pop(ev.tower.x, 1.1 + this.gy(ev.tower.x, ev.tower.z), ev.tower.z, 'Neutralisée', 'l');
      },
      won: ev => this.finish(true, ev.stars),
      lost: () => this.finish(false, 0)
    });
  }
  finish(won, st) {
    if (!this.playing) {
      return;
    }
    this.over = true;
    this.disarm();
    const w = this.stage.world,
      l = this.level,
      sv = this.save;
    this.audio.music(null);
    this.audio.play(won ? 'victory' : 'defeat', undefined, undefined, 0.9);
    const f0 = sv.front,
      diff = w.diff.id;
    let best = [...w.towers].sort((a, b) => b.dealt - a.dealt)[0];
    const T = best && TOWERS[best.type],
      r = {
        won,
        stars: st,
        life: w.lives / w.maxLives,
        kills: w.kills,
        earned: w.earned,
        time: `${Math.floor(w.t / 60)} min ${String(Math.floor(w.t % 60)).padStart(2, '0')}`,
        wave: w.wave,
        endless: w.endless,
        unlocks: [],
        mvp:
          best && best.dealt > 0
            ? { type: best.type, name: best.level >= 4 ? T[best.branch].name : T.name, dealt: best.dealt, kills: best.kills }
            : null
      };
    if (w.endless) {
      r.best = sv.d.best[l.id] || 0;
      r.record = w.wave > r.best;
      if (r.record) sv.d.best[l.id] = r.best = w.wave;
      sv.setRun(null);
      sv.write();
    } else if (won) {
      const n0 = sv.left;
      sv.win(l.id, diff, st);
      // la campagne s'achève avec la dernière carte manquante ; ensuite, seulement en rejouant l'ultime opération
      if (!sv.left && (n0 || l.id === LEVELS.length)) r.final = true;
      else if (l.id === LEVELS.length) r.left = sv.left;
      if (sv.front > f0 && !sv.d.set.all) {
        for (const t in UNLOCKS) if (UNLOCKS[t] > f0 && UNLOCKS[t] <= sv.front) r.unlocks.push({ pic: t, name: (TOWERS[t] || TRAPS[t]).name });
        for (const a of ABILITY_ORDER)
          if (ABILITIES[a].unlock > f0 && ABILITIES[a].unlock <= sv.front) r.unlocks.push({ icon: ABILITIES[a].icon, name: ABILITIES[a].name });
      }
    } else {
      sv.setRun(null);
      sv.write();
      const air = w.enemies.some(e => e.E.fly),
        hv = w.enemies.some(e => e.E.cls === 'heavy');
      r.tip = air
        ? 'Des aéronefs sont passés. Renforce la défense antiaérienne près du QG.'
        : hv
          ? 'Le blindage lourd a percé. Il faut plus de canons ou de missiles.'
          : 'Concentre tes tours dans les virages : elles tirent plus longtemps.';
    }
    const w0 = w;
    setTimeout(
      () => {
        if (this.stage.world === w0 && this.over) {
          this.hud.close();
          this.screens.end(r);
        }
      },
      won ? 1800 : 2600
    );
  }

  // ------------------------------------------------ tutoriel
  coach() {
    const H = this.hud,
      n = this.coachStep;
    this.hud.v.tray.classList.toggle('hint', n === 2);
    if (n === 1)
      H.coach('L’ennemi suit la route jusqu’à ton QG. Arrête-le avant.', () => {
        this.coachStep = 2;
        this.coach();
      });
    else if (n === 2) H.coach('Fais glisser la mitrailleuse M2 .50 sur une case au bord de la route, de préférence dans un virage.');
    else if (n === 3) H.coach('Bien placée. Ajoute une tour si tu veux, puis lance l’assaut avec le bouton du haut.');
    else if (n === 5) H.coach('Vague repoussée. Touche une tour pour l’améliorer avec les crédits gagnés.', () => this.endCoach());
    else H.coach(null);
  }
  endCoach() {
    this.coachStep = 0;
    this.save.d.tuto = 1;
    this.save.write();
    this.coach();
  }

  // ------------------------------------------------ sélection et construction
  get W() {
    return this.stage.world;
  }
  /** hauteur du sol en un point de la carte (plateaux, gorges) */
  gy(x, z) {
    return this.engine.heightAt ? this.engine.heightAt(x, z) || 0 : 0;
  }
  disarm() {
    this.arm = this.cell = this.tower = this.abil = null;
    this.dragging = false;
    const G = this.stage.guns;
    if (G) {
      G.hideGhost();
      G.showRange(null);
      G.showGrid(this.W, null);
    }
    this.hud.arm(null);
    this.hud.aim(null);
    this.hud.okBar(false);
    this.hud.select(null);
  }
  cost(t) {
    return (TOWERS[t] || TRAPS[t]).cost;
  }
  afford(t) {
    if (this.W.money >= this.cost(t)) return true;
    this.hud.toast(`Il manque ${num(this.cost(t) - Math.floor(this.W.money))} crédits`, true);
    this.hud.pulse(this.hud.v.mw, 'hit');
    this.audio.ui('error', 0.5);
    return false;
  }
  armTower(t) {
    if (!this.active) return;
    const c = this.cell,
      same = this.arm === t;
    if (same && c && this.W.canPlace(t, c.c, c.r)) return this.confirm();
    if (same) return this.disarm();
    if (!this.afford(t)) return;
    const keep = !this.tower ? c : null;
    this.disarm();
    this.arm = t;
    this.hud.arm(t);
    this.audio.ui('click', 0.5);
    this.stage.guns.showGrid(this.W, t);
    if (keep && this.W.canPlace(t, keep.c, keep.r)) this.ghost(keep.c, keep.r);
    else if (!this.hintT) {
      this.hintT = 1;
      this.hud.toast(TRAPS[t] ? 'Choisis un point de la route' : 'Choisis une case au bord de la route');
    }
  }
  get active() {
    return this.playing && !this.paused && !this.over;
  }
  rangeOf(t, c, r) {
    if (TRAPS[t]) return [TRAPS[t].radius || TRAPS[t].splash, 0];
    const s = towerStats(t, 1);
    return [s.range * (1 + this.W.tech.optics * 0.03) * (1 + this.W.map.high(c, r) * HIGH), s.minRange ?? TOWERS[t].minRange ?? 0];
  }
  /** case valide la plus proche du doigt */
  snap2(t, x, z, R = 0.95) {
    let b = null,
      d = R;
    for (let r = Math.round(z) - 1; r <= Math.round(z) + 1; r++)
      for (let c = Math.round(x) - 1; c <= Math.round(x) + 1; c++)
        if (this.W.canPlace(t, c, r)) {
          const q = Math.hypot(c - x, r - z);
          if (q < d) {
            d = q;
            b = { c, r };
          }
        }
    return b;
  }
  ghost(c, r, ok = true, bar = true) {
    this.cell = { c, r };
    const [R, m] = this.rangeOf(this.arm, c, r);
    this.stage.guns.ghost(this.arm, c, r, ok, R, m);
    this.hud.okBar(ok && bar, `${(TOWERS[this.arm] || TRAPS[this.arm]).short} · ${this.cost(this.arm)}`);
  }
  confirm() {
    if (!this.active || !this.arm || !this.cell) return;
    const t = this.arm,
      { c, r } = this.cell;
    if (!this.afford(t)) return;
    if (this.W.place(t, c, r)) {
      const trap = !!TRAPS[t];
      this.disarm();
      if (trap && this.W.money >= this.cost(t)) {
        this.arm = t;
        this.hud.arm(t);
        this.stage.guns.showGrid(this.W, t);
      }
    }
  }
  beginDrag(t) {
    if (!this.active || !this.afford(t)) return false;
    this.disarm();
    this.arm = t;
    this.dragging = true;
    this.hud.arm(t);
    this.stage.guns.showGrid(this.W, t);
    return true;
  }
  drag(x, y, touch) {
    if (!this.dragging || !this.arm) return;
    const e = this.engine,
      p = e.pick(x, y - (touch ? 58 : 0));
    if (!p) return;
    const s = this.snap2(this.arm, p.x, p.z),
      c = s ? s.c : Math.round(p.x),
      r = s ? s.r : Math.round(p.z);
    this.dropOk = !!s;
    this.ghost(c, r, !!s, false);
    if (this.overTray(x, y)) {
      this.dropOk = false;
      this.stage.guns.hideGhost();
      this.stage.guns.showRange(null);
    }
  }
  /** doigt revenu sur la barre de construction : relâcher annule (petite marge pour viser les dernières rangées) */
  overTray(x, y) {
    const q = this.hud.v.tray.getBoundingClientRect();
    return this.engine.land ? x > q.left + 20 : y > q.top + 36;
  }
  drop(x, y, cancel) {
    if (!this.dragging) return;
    this.dragging = false;
    if (cancel || !this.dropOk || !this.cell || this.overTray(x, y)) return this.disarm();
    this.confirm();
    this.disarm();
  }
  towerAt(x, y, near) {
    const e = this.engine;
    let b = null,
      d = 34;
    if (near) {
      const a = e.toScreen(near.x, this.gy(near.x, near.z), near.z),
        q = e.toScreen(near.x + 1, this.gy(near.x, near.z), near.z);
      d = Math.min(d, 0.62 * Math.hypot(q.x - a.x, q.y - a.y));
    }
    for (const t of this.W.towers) {
      const sol = this.gy(t.x, t.z);
      for (const hy of near ? [0.1] : [0.1, 0.55]) {
        const s = e.toScreen(t.x, sol + hy, t.z),
          q = Math.hypot(s.x - x, s.y - y);
        if (q < d) {
          d = q;
          b = t;
        }
      }
    }
    return b;
  }
  tap(x, y) {
    if (!this.active) return;
    const p = this.engine.pick(x, y);
    if (!p) return;
    const c = Math.round(p.x),
      r = Math.round(p.z),
      W = this.W;
    if (this.abil) {
      if (W.ability(this.abil, p.x, p.z)) this.audio.ui('radio_beep', 0.6);
      return this.disarm();
    }
    if (this.arm) {
      const s = this.snap2(this.arm, p.x, p.z, 1.1);
      if (s && this.cell && s.c === this.cell.c && s.r === this.cell.r) return this.confirm();
      if (s) {
        this.audio.ui('click', 0.35);
        return this.ghost(s.c, s.r);
      }
      if (!this.towerAt(x, y)) {
        this.hud.toast(TRAPS[this.arm] ? 'Un piège se pose sur la route' : 'Emplacement impossible', true);
        return;
      }
    }
    // case libre touchée : une tour voisine ne répond que si le doigt est vraiment dessus
    const t = W.at(c, r) || this.towerAt(x, y, W.canPlace('mg', c, r) && p);
    if (t && t !== this.tower) return this.pickTower(t);
    const had = this.tower || this.cell;
    this.disarm();
    if (!t && W.canPlace('mg', c, r) && !(had && had.c === c && had.r === r)) {
      this.cell = { c, r };
      this.stage.guns.showRange({ x: c, z: r, r: 0, sel: true });
      this.hud.pulse(this.hud.v.tray, 'nudge');
    }
  }
  pickTower(t) {
    this.disarm();
    this.tower = t;
    this.audio.ui('click', 0.4);
    this.stage.guns.showRange({ x: t.x, z: t.z, r: t.s.range, min: t.s.minRange, sel: true });
    this.hud.select(t);
    const e = this.engine,
      s = e.toScreen(t.x, this.gy(t.x, t.z), t.z),
      q = this.hud.v.panel.getBoundingClientRect();
    if (e.land ? s.x > q.left - 30 : s.y > q.top - 50) e.pan(e.land ? q.left - 60 - s.x : 0, e.land ? 0 : q.top - 80 - s.y);
  }
  upgrade(b) {
    const t = this.tower;
    if (!this.active || !t) return;
    if (this.W.upgrade(t, b)) {
      this.stage.guns.showRange({ x: t.x, z: t.z, r: t.s.range, min: t.s.minRange, sel: true });
      this.hud.panel();
    } else {
      this.hud.toast('Crédits insuffisants', true);
      this.hud.pulse(this.hud.v.mw, 'hit');
      this.audio.ui('error', 0.5);
    }
  }
  sell() {
    const t = this.tower;
    if (!this.active || !t) return;
    const v = this.W.sell(t);
    this.disarm();
    const T = TOWERS[t.type];
    this.hud.toast(`${T.name} vendu${T.fem ? 'e' : ''}${T.plur ? 's' : ''} : +${num(v)} crédits`);
  }
  ability(a) {
    if (!this.active) return;
    const W = this.W;
    if (W.cd[a] > 0) return this.audio.ui('error', 0.4);
    if (this.abil === a) return this.disarm();
    this.disarm();
    if (!ABILITIES[a].target) {
      W.ability(a);
      return;
    }
    this.abil = a;
    this.hud.aim(a);
    this.audio.ui('click', 0.5);
  }
  toggleZoom(x, y) {
    const e = this.engine;
    if (e.goal.dist < e.fitDist * 0.85) e.reset();
    else e.zoomAt(0.5, x, y);
  }

  /** adapte la résolution, puis la qualité si le réglage est sur Auto */
  pace(ms, dt) {
    const e = this.engine;
    e.adapt(ms);
    if (this.save.d.set.quality !== 'auto' || !e.heavy || e.scale > 0.66) {
      this.slow = 0;
      return;
    }
    this.slow = (this.slow || 0) + dt;
    if (this.slow < 10) return;
    this.slow = 0;
    const n = { haute: 'moyenne', moyenne: 'basse' }[e.qName];
    if (!n) return;
    this.autoQ = n;
    e.setQuality(n);
  }
  // ------------------------------------------------ boucle
  loop(now) {
    requestAnimationFrame(this.loop);
    const ms = Math.min(250, now - (this.t0 || now)),
      dt = ms / 1000;
    this.t0 = now;
    if (document.hidden || this.engine.lost) return;
    const e = this.engine,
      st = this.stage,
      full = this.screens.el.classList.contains('full');
    if (full && !this.playing) {
      if (this.screens.name !== 'loading') e.idle(ms);
      this.audio.update();
      return;
    }
    if (!st.world || st.warming || full) return;
    if (st.demo) {
      const t = (this.demoT = (this.demoT || 0) + dt);
      this.feed(dt);
      e.free = this.demoCam(t);
      st.frame(dt, 1);
    } else st.frame(dt, this.paused ? 0 : this.over ? 0.35 : this.speed);
    if (!st.world) return;
    const p = e.mOut.uniforms.pause,
      pw = this.paused ? 1 : 0;
    p.value += (pw - p.value) * Math.min(1, dt * 9);
    if (this.playing && !this.paused && !this.over && ms > 0 && ms < 200) this.pace(ms, dt);
    // en pause, une seule image suffit une fois le fondu terminé : inutile de chauffer le téléphone
    if (this.paused && p.value > 0.995 && !e.dirty) {
      e.idle(ms);
      this.audio.update(e.cur);
      return;
    }
    // écran de résultat : une image sur deux suffit
    if (this.over && this.screens.name === 'end' && (this.skip = !this.skip)) return;
    e.update(dt);
    e.render();
    this.audio.update(e.cur);
    if (this.playing) {
      this.hud.update();
      this.hud.tick(dt);
    }
  }
}
