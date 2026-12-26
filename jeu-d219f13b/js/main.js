// Chef d'orchestre : états du jeu, sélection, construction, boucle d'affichage, reprise.
import { InterleavedBufferAttribute } from '../vendor/three.min.js';
import { Engine } from './render/engine.js';
import { Stage, enemyTypes } from './render/stage.js';
import { HIGH } from './sim/world.js';
import { Audio } from './audio.js';
import { Save } from './save.js';
import { Cloud } from './cloud.js';
import { Hud } from './ui/hud.js';
import { Input } from './ui/input.js';
import { Screens } from './ui/screens.js';
import { Combat } from './ui/combat.js';
import { Ralenti } from './ui/ralenti.js';
import { zone } from './ui/zone.js';
import { LEVELS, UNLOCKS } from './data/levels.js';
import { TOWERS, TRAPS, towerStats } from './data/towers.js';
import { ABILITIES, ABILITY_ORDER } from './data/tech.js';
import { ENEMIES } from './data/enemies.js';
import { num, plu } from './ui/dom.js';

// InstancedMesh.dispose() libère ses attributs un à un, et ceux des envois entrelacés (véhicules) n'ont pas cette méthode : le tampon commun est déjà
// rendu par le moteur, il ne manque que de quoi ne pas interrompre la fermeture de la carte
InterleavedBufferAttribute.prototype.dispose ??= () => {};

const $ = id => document.getElementById(id);

/** triangles par image au-delà desquels les soldats les plus lointains passent au maillage simple (600 000 au plus, ombres comprises) */
const TRI = 56e4;

/** bataille de l'écran titre : carte, flot d'assaillants, défenses [type, colonne, rangée, niveau, branche], cadrages [x, z, distance, inclinaison] */
const DEMO = {
  level: 35,
  wave: 16,
  gap: 0.18, // un ennemi toutes les 0,18 s, au plus 75 à la fois
  max: 75,
  s: 58, // point d'entrée sur la route, ou plus en amont si l'endroit est à l'écran
  warm: 24, // secondes de combat jouées avant la première image : la défense est déjà bousculée
  az: 0.42,
  port: [6.1, 6.4, 13, 0.5],
  land: [4.6, 5, 10.5, 0.46],
  dur: 0.25, // résistance ajoutée par case d'avance sur le point d'entrée
  cars: 8, // véhicules en même temps, au plus : ils tombent moins vite que les hommes et finiraient par remplir la route
  pool: ['soldat', 'soldat', 'soldat', 'soldat', 'soldat', 'soldat', 'soldat', 'eclaireur', 'eclaireur', 'jeep', 'truck', 'blinde', 'tank'].map(t => [
    t,
    1
  ]),
  towers: [
    ['minigun', 5, 10, 4, 'A'],
    ['cannon', 8, 11, 4, 'A'],
    ['mg', 5, 8, 3],
    ['mg', 8, 9, 3],
    ['cannon', 5, 12, 3],
    ['flame', 8, 7, 2],
    ['mlrs', 3, 13, 3],
    ['mortar', 9, 13, 3]
  ]
};

export class Game {
  constructor() {
    this.save = new Save();
    this.audio = new Audio(this.save.d.set);
    this.engine = new Engine($('view'), this.wantQ());
    this.stage = new Stage(this.engine, this.audio);
    this.ralenti = new Ralenti(this.audio);
    this.combat = new Combat(this);
    this.input = new Input(this, $('view'));
    this.hud = new Hud(this);
    this.screens = new Screens(this);
    $('ui').append(this.hud.el, this.screens.el);
    this.fine = 99; // portée du maillage fin des soldats, en cases (voir budget)
    this.playing = false;
    this.paused = false;
    this.speed = this.save.d.set.speed;
    this.arm = null;
    this.cell = null;
    this.tower = null;
    this.abil = null;
    this.aiming = null; // doigt posé pendant la visée d'une frappe
    this.nw = []; // ennemis inédits dont la fiche attend son tour
    this.quiet = 0;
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
    this.stage.freeze = S.slowmo; // la pause d'impact suit le même réglage que les ralentis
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
      C = document.documentElement.classList,
      land = innerWidth > innerHeight * 1.05,
      w = e.w,
      hh = e.h,
      u = e.user;
    C.toggle('land', land);
    // les marges se mesurent sans la caméra de combat, ni glissement de barre en cours
    const hud = this.hud.el.classList,
      cine = hud.contains('cine');
    hud.add('still');
    hud.remove('cine');
    e.resize();
    if (!this.playing || this.hud.el.hidden) {
      C.remove('abrow');
      e.insets = { t: 0, b: 0, l: 0, r: 0 };
    } else if (land) {
      C.remove('abrow');
      e.insets = this.margins(true);
    } else {
      // frappes et assaut : en ligne au-dessus de la barre, ou en colonne à droite ; on garde ce qui montre la carte de plus près
      let best = null;
      for (const row of [true, false]) {
        C.toggle('abrow', row);
        const v = this.hud.v;
        if (row && v.abil.childElementCount && v.abil.getBoundingClientRect().right > v.slot.getBoundingClientRect().left) continue;
        const i = this.airy(this.margins(false)),
          s = e.best(i).s;
        if (!best || s < best.s) best = { s, i, row };
      }
      C.toggle('abrow', best.row);
      e.insets = best.i;
    }
    if (cine) {
      hud.add('cine');
      void this.hud.el.offsetWidth;
    }
    hud.remove('still');
    // un écran redimensionné se recadre ; une vue choisie par le joueur, non
    if (!u || e.w !== w || e.h !== hh) e.fit();
  }
  /** écran plus haut que la carte : le QG remonte un peu, pour ne pas finir sous la pile du bas (prochaine vague, fiches) ; la carte y perd 2 % au plus */
  airy(i) {
    const e = this.engine,
      d = e.best(i).dist * 1.02;
    for (const b of [34, 17]) {
      const o = { ...i, b: i.b + b };
      if (e.best(o).dist <= d) return o;
    }
    return i;
  }
  margins(land) {
    const v = this.hud.v,
      box = q => q.getBoundingClientRect(),
      top = box(v.res),
      d = box(v.tray),
      a = v.abil.childElementCount ? box(v.abil) : null,
      c = box(v.slot); // place du bouton d'assaut, même quand il est masqué
    if (land)
      return {
        t: top.bottom + 4,
        b: 8,
        l: a ? a.right + 4 : parseFloat(getComputedStyle(this.hud.el).paddingLeft) || 0,
        r: innerWidth - d.left + 2
      };
    if (document.documentElement.classList.contains('abrow')) return { t: top.bottom + 6, b: innerHeight - c.top + 4, l: 0, r: 0 };
    return { t: top.bottom + 6, b: innerHeight - d.top + 2, l: 0, r: innerWidth - Math.min(a ? a.left : 1e9, c.left) + 3 };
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
      for (let i = 0; i < DEMO.warm * 30; i++) {
        this.feed(1 / 30);
        w.step();
      }
      w.events.length = 0;
      st.units.bars = false; // un champ de bataille, pas une partie : ni barres de vie ni repères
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
  /** caméra du titre : au ras des combats, qui restent dans la partie de l'écran que ni le logo ni les boutons ne couvrent */
  demoCam(t) {
    const land = this.engine.land,
      [x, z, dist, pitch] = land ? DEMO.land : DEMO.port,
      o = this.demoP || (this.demoP = {});
    o.x = x + Math.sin(t * 0.11) * 0.9;
    o.z = z + Math.sin(t * 0.07) * 1.2;
    o.dist = dist + Math.sin(t * 0.13) * 1.4;
    o.az = DEMO.az + Math.sin(t * 0.05) * 0.36;
    o.pitch = pitch + Math.sin(t * 0.09) * 0.06;
    o.y = 0.2;
    o.fov = land ? 34 : 40;
    o.clear = true;
    return o;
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
      const t = P[Math.floor(Math.random() * P.length)][0],
        full = !ENEMIES[t].soldier && w.enemies.filter(q => !q.E.soldier && !q.dead).length >= DEMO.cars;
      const q = w.addEnemy(full ? 'soldat' : t, 0, Math.max(0, s));
      // entré plus loin en amont (écran large), il lui faut tenir plus longtemps pour tomber sous les yeux du joueur
      if (q) q.hp = q.max *= 1 + Math.max(0, DEMO.s - s) * DEMO.dur;
    }
  }
  title() {
    this.playing = false;
    this.closeUp();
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
    this.fine = 99;
    this.closeUp();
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
      this.disarm();
      const e = this.engine;
      e.fluid();
      e.user = false;
      e.area = zone(w.map, e.heightAt);
      this.layout();
      // arrivée : on part du QG, près du sol, et la vue s'élève jusqu'à toute la carte
      const hq = w.map.hq;
      Object.assign(e.cur, e.home, { x: hq.x * 0.7 + 1.5, z: Math.max(3, Math.min(16, hq.z)), dist: e.home.dist * 0.34 });
      e.ease = 2.6;
      this.time = 0;
      this.nw.length = 0;
      this.quiet = 3;
      this.salvo = 0; // plus grande salve de la partie, pour le rapport
      this.lost = {}; // points de QG perdus par classe d'ennemi, pour le conseil après une défaite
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
    this.closeUp();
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
  // ------------------------------------------------ caméra de combat et ralentis
  /** bouton caméra : lance la caméra de combat, d'abord là où le joueur regarde déjà ; pendant qu'elle filme, ramène la vue d'ensemble */
  toggleCombat() {
    if (!this.active) return;
    if (this.combat.on) return this.overview();
    const f = this.watched();
    this.audio.ui('click', 0.5);
    this.disarm();
    this.combat.start(f);
    this.hud.cine(true);
    this.known();
  }
  /** vue rapprochée sur des ennemis : leur centre, à filmer en premier ; rien en vue d'ensemble, ou si l'endroit est calme */
  watched() {
    const e = this.engine,
      c = e.goal;
    if (e.whole) return undefined;
    let n = 0,
      x = 0,
      z = 0;
    const R = Math.max(2.5, c.dist * 0.4);
    for (const q of this.W.enemies) {
      if (q.dead || q.hid || Math.hypot(q.x - c.x, q.z - c.z) > R) continue;
      n++;
      x += q.x;
      z += q.z;
    }
    return n ? { x: x / n, z: z / n, dist: Math.max(6.5, Math.min(9, c.dist)), pri: 1, dur: 5 } : undefined;
  }
  /** le joueur connaît la caméra de combat : on ne la lui présente plus */
  known() {
    if (this.coachStep === 6) return this.endCoach();
    if (this.tip) this.hud.coach(null);
    this.tip = 0;
    if (this.save.d.cam) return;
    this.save.d.cam = 1;
    this.save.write();
  }
  /** rend la main au joueur, là où la caméra se trouve */
  stopCombat() {
    if (!this.combat?.on) return;
    this.combat.stop();
    this.hud.cine(false);
  }
  /** vue d'ensemble demandée par le joueur */
  overview() {
    if (!this.active) return;
    this.stopCombat();
    this.engine.reset();
    this.audio.ui('click', 0.4);
  }
  /** fin de partie ou retour au menu : plus de caméra ni de ralenti en cours */
  closeUp() {
    this.back = false;
    this.tip = 0;
    this.stopCombat();
    this.ralenti.clear();
  }
  /** ralenti du monde à k (0,25 à 0,6) pendant t secondes réelles ; renvoie vrai s'il a lieu */
  slowmo(k, t) {
    if (!this.save.d.set.slowmo || !this.active) return false;
    if (!this.ralenti.go(k, t, this.speed)) return false;
    if (this.combat.on) this.combat.punch();
    return true;
  }
  /** budget de triangles : trop d'hommes détaillés à la fois, la limite du maillage fin se rapproche (et y reste : pas de clignotement) */
  budget() {
    const u = this.stage.units,
      n = this.engine.r.info.render.triangles;
    if (!u || !(u.reach > 0)) return;
    if (n > TRI) this.fine = Math.max(6, Math.min(this.fine, u.reach) * 0.97);
    else if (n < TRI * 0.85) this.fine = Math.min(99, this.fine * 1.004);
    u.reach = Math.min(u.reach, this.fine);
  }
  /** avance la partie de dt secondes réelles : ralenti, caméra de combat, scène */
  advance(dt) {
    this.budget();
    const c = this.combat;
    if (this.stage.units) this.stage.units.bars = !c.on; // la caméra de combat filme : ni barres de vie ni repères
    let k = this.paused ? 0 : this.over ? 0.35 : this.speed;
    if (this.active) k = this.ralenti.step(dt, k);
    // la caméra ralentit elle aussi, mais moins que le monde : le mouvement reste vivant
    if (c.on && !this.paused) {
      c.step(dt * (0.4 + 0.6 * this.ralenti.f), dt);
      this.engine.settle();
    }
    this.stage.frame(dt, k);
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
        this.save.d.stat.kills++;
        if (ev?.e?.E.soldier) this.salvo = Math.max(this.salvo, H.fell());
      },
      salvo: ev => {
        if (P()) this.salvo = Math.max(this.salvo, H.massacre(ev.n));
      },
      any: ev => {
        if (P()) this.combat.see(ev);
      },
      leak: ev => {
        if (P()) this.lost[ev.e.E.cls] = (this.lost[ev.e.E.cls] || 0) + ev.n;
      },
      wave: ev => {
        if (!P()) return;
        const w = this.stage.world,
          W = ev.wave;
        this.snap = w.mark;
        this.keep();
        H.waveBanner(W, !w.endless && W.w === w.lastWave);
        H.refresh();
        this.audio.play(W.kind === 'boss' ? 'siren' : 'radio_beep', undefined, undefined, 0.7);
        if (ev.bonus) H.toast(`Appel anticipé : +${ev.bonus} crédits`);
        // les fiches des ennemis inédits passent après le titre de la vague ; deux par vague au plus, les plus dangereux
        const seen = this.save.d.seen,
          L = Object.keys(W.total)
            .filter(t => !seen[t] && !this.nw.includes(t))
            .sort((a, b) => ENEMIES[b].w - ENEMIES[a].w);
        if (this.coachStep && W.w === 1) for (const t of L) seen[t] = 1;
        else {
          for (const t of L.slice(2)) seen[t] = 1;
          this.nw.push(...L.slice(0, 2));
        }
        this.quiet = 2.6;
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
      build: () => {
        if (P() && !this.stage.world.enemies.length) this.autosave();
        if (this.coachStep === 1 || this.coachStep === 2) {
          this.coachStep = 3;
          this.coach();
        }
      },
      upgrade: () => {
        if (this.coachStep !== 5) return;
        this.coachStep = 6;
        this.coach();
      },
      towerOff: ev => {
        if (P()) H.pop(ev.tower.x, 1.1 + this.gy(ev.tower.x, ev.tower.z), ev.tower.z, 'Neutralisée', 'l');
      },
      won: ev => this.finish(true, ev.stars),
      lost: () => this.finish(false, 0)
    });
    this.stage.onSlow = (k, t) => this.slowmo(k, t);
  }
  /** pertes ennemies : [hommes, véhicules, aéronefs] */
  losses(w) {
    let v = 0,
      a = 0;
    const T = w.stat?.byType || {};
    for (const t in T) {
      const E = ENEMIES[t];
      if (!E || E.soldier) continue;
      if (E.fly) a += T[t];
      else v += T[t];
    }
    return [Math.max(0, w.kills - v - a), v, a];
  }
  finish(won, st) {
    if (!this.playing) {
      return;
    }
    this.over = true;
    this.disarm();
    this.ralenti?.clear();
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
        loss: this.losses(w),
        salvo: this.salvo,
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
      // le conseil porte sur ce qui a coûté le plus au QG, pas sur ce qui se trouvait encore en route
      const { air = 0, heavy = 0, inf = 0, light = 0 } = this.lost || {},
        most = Math.max(air, heavy, inf, light);
      r.tip =
        air && air === most
          ? 'Des aéronefs sont passés. Renforce la défense antiaérienne près du QG.'
          : heavy && heavy === most
            ? 'Le blindage lourd a percé. Il faut plus de canons ou de missiles.'
            : 'Concentre tes tours dans les virages : elles tirent plus longtemps.';
    }
    const w0 = w;
    setTimeout(
      () => {
        if (this.stage.world === w0 && this.over) {
          this.stopCombat();
          this.engine?.reset();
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
    else if (n === 3) H.coach('Bien placée. Ajoute une tour si tu veux, puis lance l’assaut.');
    else if (n === 5)
      H.coach('Vague repoussée. Touche une tour pour l’améliorer avec les crédits gagnés.', () => {
        this.coachStep = 6;
        this.coach();
      });
    else if (n === 6) H.filmTip(() => this.endCoach());
    else H.coach(null);
  }
  endCoach() {
    this.coachStep = 0;
    this.save.d.tuto = this.save.d.cam = 1;
    this.save.write();
    this.coach();
  }
  /**
   * Fiches et bulles attendent leur tour : après le titre de la vague, jamais deux à la fois, ni pendant une visée, un panneau ouvert ou la caméra
   * de combat. Appelée à chaque image de la partie.
   */
  tell(dt) {
    const v = this.hud.v;
    if (this.tip && (this.tip -= dt) <= 0) {
      this.tip = 0;
      this.hud.coach(null);
      this.quiet = 1;
    }
    if (!this.active || this.coachStep || this.combat.on || this.back || this.arm || this.abil || this.tower) return;
    if (!v.info.hidden || !v.coach.hidden || (this.quiet -= dt) > 0) return;
    this.quiet = 0.5; // rien à dire : on ne regarde que deux fois par seconde
    const t = this.nw.shift();
    if (t) {
      this.save.d.seen[t] = 1;
      this.hud.enemyCard(t);
    } else if (!this.save.d.cam && this.melee() >= 16) {
      // une seule fois, en pleine mêlée : c'est là que la caméra vaut d'être essayée
      this.save.d.cam = 1;
      this.save.write();
      this.tip = 14;
      this.hud.filmTip(() => {
        this.tip = 0;
        this.hud.coach(null);
      });
    }
  }
  /** ennemis au sol visibles à l'écran, quand la bataille est engagée */
  melee() {
    const e = this.engine,
      T = this.W.t,
      o = this._o || (this._o = {});
    let n = 0,
      hot = 0;
    for (const q of this.W.enemies) {
      if (q.dead || q.hid || q.E.fly) continue;
      e.toScreen(q.x, 0, q.z, o);
      if (!o.on || o.y < e.insets.t || o.y > e.h - e.insets.b || o.x < 0 || o.x > e.w) continue;
      n++;
      if (T - q.hit < 2) hot = 1;
    }
    return hot ? n : 0;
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
    const e = this.engine;
    // la vue s'était écartée pour montrer la tour au-dessus du panneau : elle reprend sa place
    if (this.tower && e?.goal?.dist > e.fitDist * 0.97) e.reset();
    this.back = false;
    this.arm = this.cell = this.tower = this.abil = this.aiming = null;
    this.dragging = false;
    const G = this.stage.guns;
    if (G) {
      if (this.stage.aimZone) this.stage.aimZone(null);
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
    this.hud.toast(`Il manque ${plu(this.cost(t) - Math.floor(this.W.money), 'crédit')}`, true);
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
  /** écart entre le doigt et la case visée : le doigt ne la cache pas ; il se réduit au bord, sans quoi les dernières rangées seraient hors d'atteinte */
  lead(y) {
    const e = this.engine,
      end = e.land ? e.h : this.hud.v.tray.getBoundingClientRect().top + 36;
    return 58 * Math.max(0, Math.min(1, (end - y) / 70));
  }
  drag(x, y, touch) {
    if (!this.dragging || !this.arm) return;
    const e = this.engine,
      p = e.pick(x, y - (touch ? this.lead(y) : 0));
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
  /** tour sous le doigt, du pied au sommet ; de près, la zone de toucher grandit avec elle */
  towerAt(x, y, near) {
    const e = this.engine,
      px = p => {
        const a = e.toScreen(p.x, this.gy(p.x, p.z), p.z),
          q = e.toScreen(p.x + Math.cos(e.cur?.az || 0), this.gy(p.x, p.z), p.z - Math.sin(e.cur?.az || 0));
        return Math.hypot(q.x - a.x, q.y - a.y);
      };
    let b = null,
      d = near ? Math.min(34, 0.62 * px(near)) : 34;
    for (const t of this.W.towers) {
      const sol = this.gy(t.x, t.z),
        m = near ? 1 : Math.max(1, (px(t) * 0.6) / 34); // part de la case, au moins 34 points
      for (const hy of near ? [0.1] : [0.1, 0.45, 0.8]) {
        const s = e.toScreen(t.x, sol + hy, t.z),
          q = Math.hypot(s.x - x, s.y - y) / m;
        if (q < d) {
          d = q;
          b = t;
        }
      }
    }
    return b;
  }
  // ---- visée d'une frappe : la zone touchée apparaît sous le doigt et le suit ; la frappe part au relâcher
  aimDown(x, y, touch) {
    this.aiming = { x, y, touch, t: 0, up: 0, mv: false, p: null, off: false };
    this.aimStep(0);
  }
  aimMove(x, y) {
    const A = this.aiming;
    if (!A) return;
    if (Math.hypot(x - A.x, y - A.y) > 8) A.mv = true;
    if (!A.mv) return; // un doigt posé tremble toujours un peu
    A.x = x;
    A.y = y;
  }
  /** un toucher bref frappe l'endroit exact ; un doigt qui reste ou qui glisse porte la zone au-dessus de lui, pour qu'il ne la cache pas */
  aimStep(dt) {
    const A = this.aiming;
    if (!A || !this.abil) return;
    A.t += dt;
    const up = A.touch && (A.mv || A.t > 0.22) ? this.lead(A.y) : 0;
    A.up += (up - A.up) * Math.min(1, dt * 14);
    A.off = this.overTray(A.x, A.y) || this.hud.overAim(A.x, A.y);
    A.p = A.off ? null : this.engine.pick(A.x, A.y - A.up, undefined, A.q || (A.q = { x: 0, y: 0, z: 0 }));
    this.hud.aimOff(A.off);
    this.showZone(A.p);
  }
  showZone(p) {
    const st = this.stage,
      a = ABILITIES[this.abil];
    if (st.aimZone) p ? st.aimZone(this.abil, p.x, p.z) : st.aimZone(null);
    else st.guns.showRange(p && { x: p.x, z: p.z, r: a.len ? a.len / 2 : a.r });
  }
  /** cancel : geste interrompu ou second doigt posé ; la frappe reste armée */
  aimUp(cancel) {
    const A = this.aiming;
    if (!A) return;
    if (!cancel) this.aimStep(0);
    this.aiming = null;
    this.showZone(null);
    this.hud.aimOff(false);
    if (cancel) return;
    if (A.off) return this.cancelAim();
    if (A.p) this.fire(A.p.x, A.p.z);
  }
  fire(x, z) {
    const back = this.back;
    if (this.W.ability(this.abil, x, z)) this.audio.ui('radio_beep', 0.6);
    this.back = false;
    this.disarm();
    // frappe demandée depuis la caméra de combat : elle y retourne pour montrer l'impact
    if (back) this.rejoin({ x, z, dist: 9.5, pri: 2, dur: 6 });
  }
  tap(x, y) {
    if (!this.active) return;
    const p = this.engine.pick(x, y);
    if (!p) return;
    const c = Math.round(p.x),
      r = Math.round(p.z),
      W = this.W;
    if (this.abil) return this.fire(p.x, p.z);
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
      this.hud.short(b); // le manque s'écrit sur le bouton touché : rien ne cache les chiffres du panneau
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
  /** retour à la caméra de combat après une visée */
  rejoin(focus) {
    this.back = false;
    if (!this.active) return;
    this.combat.start(focus);
    this.hud.cine(true);
  }
  /** bouton Annuler de la visée */
  cancelAim() {
    const b = this.back;
    this.disarm();
    if (b) this.rejoin();
  }
  ability(a) {
    if (!this.active) return;
    const W = this.W;
    if (W.cd[a] > 0) return this.audio.ui('error', 0.4);
    if (this.abil === a) return this.cancelAim();
    if (!ABILITIES[a].target) {
      if (!this.combat.on) this.disarm();
      W.ability(a);
      return;
    }
    const cine = this.combat.on || this.back;
    this.disarm();
    if (this.combat.on) {
      // viser demande de voir toute la carte
      this.stopCombat();
      this.engine.reset();
    }
    this.back = cine;
    this.abil = a;
    this.hud.aim(a);
    this.audio.ui('click', 0.5);
  }
  toggleZoom(x, y) {
    const e = this.engine;
    this.disarm();
    if (e.goal.dist < e.fitDist * 0.85) e.reset();
    else e.zoomTo(x, y);
  }

  /**
   * Garde l'image fluide : résolution interne, ombres puis effets s'allègent seuls (engine.adapt). En réglage Auto, un appareil qui peine
   * encore au dernier cran passe au palier inférieur : moins de points à calculer, matières et décors inchangés jusqu'à la carte suivante.
   */
  pace(ms, js) {
    const e = this.engine,
      F = this.stage.fx;
    e.adapt(ms, js);
    if (F) F.k = e.q.fx * e.fxK;
    if (this.save.d.set.quality !== 'auto' || e.stuck < 6) return;
    const n = { haute: 'moyenne', moyenne: 'basse' }[e.qName];
    e.stuck = 0;
    if (!n) return;
    this.autoQ = n;
    e.setQuality(n);
  }
  // ------------------------------------------------ boucle
  loop(now) {
    requestAnimationFrame(this.loop);
    const ms = Math.min(250, now - (this.t0 || now)),
      dt = ms / 1000,
      c0 = performance.now();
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
      this.budget();
      st.frame(dt, 1);
    } else {
      this.aimStep(dt);
      this.advance(dt);
    }
    if (!st.world) return;
    const p = e.mOut.uniforms.pause,
      pw = this.paused ? 1 : 0;
    p.value += (pw - p.value) * Math.min(1, dt * 9);
    if (this.active && ms > 0 && ms < 200) this.pace(ms, this.js || 0);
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
      this.tell(dt);
    }
    this.js = performance.now() - c0;
  }
}
