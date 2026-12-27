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
import { Mesures } from './ui/mesures.js';
import { zone } from './ui/zone.js';
import { ecran } from './ui/ecran.js';
import { choisir } from './ui/choix.js';
import { LEVELS, UNLOCKS } from './data/levels.js';
import { TOWERS, TRAPS, towerStats } from './data/towers.js';
import { ABILITIES, ABILITY_ORDER } from './data/tech.js';
import { ENEMIES } from './data/enemies.js';
import { num, plu, vignette } from './ui/dom.js';

// InstancedMesh.dispose() libère ses attributs un à un, et ceux des envois entrelacés (véhicules) n'ont pas cette méthode : le tampon commun est déjà
// rendu par le moteur, il ne manque que de quoi ne pas interrompre la fermeture de la carte
InterleavedBufferAttribute.prototype.dispose ??= () => {};

const $ = id => document.getElementById(id);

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

/** temps qu'il faut à un doigt déjà lancé vers l'écran pour tenir compte de ce qui vient d'y changer (ms) */
const REFLEXE = 400;

export class Game {
  constructor() {
    this.save = new Save();
    ecran.choisir(this.save.d.set.ecran);
    this.audio = new Audio(this.save.d.set);
    this.engine = new Engine($('view'), this.wantQ());
    this.stage = new Stage(this.engine, this.audio);
    this.ralenti = new Ralenti(this.audio);
    this.combat = new Combat(this);
    this.input = new Input(this, $('view'));
    this.hud = new Hud(this);
    this.input.plaques([this.hud.v.res, this.hud.v.side, this.hud.v.abil, this.hud.v.slot, this.hud.v.low]);
    this.screens = new Screens(this);
    this.mesures = new Mesures(this.engine, () => this.rythme());
    $('ui').append(this.hud.el, this.screens.el, this.mesures.el);
    this.playing = false;
    this.paused = false; // le monde est figé ; la carte reste à jouer
    this.menu = false; // menu de la roue crantée ouvert : plus rien ne répond derrière
    this.held = []; // frappes ordonnées pendant la pause : leurs avions partent à la reprise
    this.speed = this.save.d.set.speed;
    this.arm = null;
    this.cell = null;
    this.tower = null;
    this.abil = null;
    this.aiming = null; // doigt posé pendant la visée d'une frappe
    this.nw = []; // ennemis inédits dont la fiche attend son tour
    this.seule = -1e9; // instant où une vague est partie d'elle-même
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
    // sens venu de la copie en ligne, sur un appareil neuf
    if (S.ecran !== ecran.pref) {
      ecran.choisir(S.ecran);
      this.layout();
    }
    if (this.engine.qName !== q) this.engine.setQuality(q);
    this.audio.set = S;
    this.audio.apply();
    this.engine.setLook(S.vivid);
    this.engine.eco = !!S.eco; // une image sur deux : cadence tenue par la boucle
    this.mesures?.montre(S.perf);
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
        this.pause(true); // au retour, la carte est là, figée, prête à jouer
        this.autosave(); // déjà en pause : ce qui vient d'être amélioré ou vendu compte aussi, iOS peut fermer l'app sans prévenir
        this.audio.suspend();
        this.cloud.flush();
      } else if (this.engine.lost && !this.save.volatile) location.reload();
      else {
        this.retour = performance.now();
        this.audio.wake();
      }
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
      // mémoire reprise pendant l'arrière-plan, mais annoncée juste après le retour : relance sans rien demander, comme ci-dessus
      if (!this.save.volatile && performance.now() - this.retour < 4000) return location.reload();
      this.paused = this.menu = true;
      this.disarm();
      this.screens.error(
        'Safari a repris la mémoire graphique. ' +
          (this.save.d.run ? 'Ta partie est enregistrée au début de la dernière vague lancée.' : 'Relance le jeu pour continuer.'),
        () => location.reload(),
        {
          title: 'Affichage interrompu',
          label: 'Relancer le jeu',
          menu: false
        }
      );
    };
  }
  /**
   * Cadre la carte dans la zone que l'interface laisse libre. Appelé à tout changement d'écran, y compris en pleine vague : la partie, la tour choisie
   * et l'endroit que regardait le joueur sont gardés ; une pose ou une visée en cours est abandonnée proprement.
   */
  layout() {
    const e = this.engine,
      C = document.documentElement.classList,
      w = e.w,
      hh = e.h,
      m = e.insets,
      now = performance.now(),
      R = this.vuR; // écran tourné à l'instant : Safari donne ses marges en deux fois, le regard d'avant compte encore
    let vu = this.playing && e.user ? e.regard() : null; // à lire avant que la taille change
    if (vu && R && now - R.t < 700 && !(e.geste > R.t) && Math.abs(e.goal.dist - R.d) < 1e-6) vu = R.vu;
    ecran.mesure();
    const land = ecran.land,
      sens = `${land}${ecran.rot}`;
    if (this.sens && this.sens !== sens) {
      this.input?.vide();
      if (this.playing && (this.dragging || this.arm || this.abil)) this.disarm();
    }
    this.sens = sens;
    // les marges se mesurent sans la caméra de combat, ni panneau ouvert, ni glissement de barre en cours
    const hud = this.hud.el.classList,
      cine = hud.contains('cine'),
      pan = hud.contains('pan');
    hud.add('still');
    hud.remove('cine', 'pan');
    e.resize();
    if (!this.playing || this.hud.el.hidden) {
      C.remove('abrow');
      e.insets = { t: 0, b: 0, l: 0, r: 0 };
    } else if (land) {
      C.remove('abrow');
      e.insets = this.degage(this.margins(true));
    } else {
      // frappes et assaut : en ligne au-dessus de la barre, ou en colonne à droite ; on garde ce qui montre la carte de plus près
      let best = null;
      for (const row of [true, false]) {
        C.toggle('abrow', row);
        const v = this.hud.v;
        if (row && v.abil.childElementCount && ecran.box(v.abil).right > ecran.box(v.slot).left) continue;
        const i = this.airy(this.margins(false)),
          s = e.best(i).s;
        if (!best || s < best.s) best = { s, i, row };
      }
      C.toggle('abrow', best.row);
      e.insets = best.i;
    }
    hud.toggle('pan', pan);
    if (cine) {
      hud.add('cine');
      void this.hud.el.offsetWidth;
    }
    hud.remove('still');
    // la vue d'ensemble suit le nouvel écran ; une vue choisie par le joueur reste où elle est, au même endroit et à la même grandeur
    if (this.playing && e.user && e.w === w && e.h === hh && Object.keys(m).every(k => Math.abs(m[k] - e.insets[k]) < 1)) e.fit(true);
    else if (!vu) e.fit();
    else {
      e.fit();
      e.revoir(vu);
      this.vuR = { vu, t: now, d: e.goal.dist };
    }
    if (this.playing && this.tower) this.montre(this.tower);
    this.input?.sens();
    e.dirty = true; // marges changées à taille égale, pendant une longue pause : à redessiner aussi
  }
  /** écran plus haut que la carte : le QG remonte un peu, pour ne pas finir sous la pile du bas (prochaine vague, fiches) ; la carte y perd 2 % au plus */
  airy(i) {
    const e = this.engine,
      { dist, n } = e.best(i);
    for (const b of [34, 17]) {
      const o = { ...i, b: i.b + b },
        c = e.best(o);
      if (c.dist <= dist * 1.02 && c.n >= n) return o; // jamais au prix de la route par où l'ennemi arrive
    }
    return i;
  }
  /** paysage : la frise des vagues et le bouton d'assaut n'occupent qu'un coin du bas ; la carte remonte juste assez pour que rien n'y passe dessous */
  degage(i) {
    const e = this.engine,
      B = [this.hud.v.frise, this.hud.v.slot].map(q => q && ecran.box(q)).filter(q => q && q.width > 0 && q.top > e.h / 2),
      haut = B.length ? Math.max(i.b, e.h + 11 - Math.min(...B.map(q => q.top))) : i.b;
    for (let b = i.b; b < haut; b += 6) {
      const o = { ...i, b };
      if (!e.sous(e.best(o), B)) return o;
    }
    return { ...i, b: haut };
  }
  margins(land) {
    const v = this.hud.v,
      box = q => ecran.box(q),
      top = box(v.res),
      d = box(v.tray),
      a = v.abil.childElementCount ? box(v.abil) : null,
      c = box(v.slot); // place du bouton d'assaut, même quand il est masqué
    if (land)
      return {
        t: top.bottom + 4,
        b: 8,
        l: a ? a.right + 4 : parseFloat(getComputedStyle(this.hud.el).paddingLeft) || 0,
        r: ecran.w - d.left + 2
      };
    if (document.documentElement.classList.contains('abrow')) return { t: top.bottom + 6, b: ecran.h - c.top + 4, l: 0, r: 0 };
    return { t: top.bottom + 6, b: ecran.h - d.top + 2, l: 0, r: ecran.w - Math.min(a ? a.left : 1e9, c.left) + 3 };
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
    this.resetPause();
    this.playing = false;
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
      e.vole(1.1);
      this.time = 0;
      this.nw.length = 0;
      this.quiet = 3;
      this.salvo = 0; // plus grande salve de la partie, pour le rapport
      this.lost = {}; // points de QG perdus par classe d'ennemi, pour le conseil après une défaite
      this.record = opt.save?.rec ?? (sv.d.best[level.id] || 0); // sans fin : celui d'avant la partie, que chaque point de reprise relève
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
  /** progression effacée : la partie ouverte n'a plus de sens */
  dropGame() {
    if (!this.playing) return;
    this.snap = null;
    this.leave();
    this.title();
  }
  /** sauvegarde remplacée par un code : la partie ouverte est abandonnée sans rien enregistrer, les réglages du code valent tout de suite */
  replaced() {
    this.snap = null;
    if (this.playing) this.leave();
    this.speed = this.save.d.set.speed;
    this.applySettings();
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
    this.resetPause();
    this.stage.close();
  }
  quit() {
    this.autosave();
    this.leave();
    this.title();
  }
  /** la partie est enregistrée entre deux vagues ; en pleine vague on garde le dernier état stable */
  autosave() {
    const w = this.stage.world;
    if (!w || !this.playing || this.over || w.state === 'won' || w.state === 'lost') return;
    if (!w.spawn.length && !w.enemies.length) this.snap = w.save();
    this.keep(true);
  }
  /**
   * enregistre le dernier point de reprise, et le record en mode sans fin ; vite : tout de suite (pause, départ, construction), sinon juste
   * après l'image en cours, déjà chargée par le lancement de la vague
   */
  keep(vite) {
    const s = this.snap,
      d = this.save.d;
    if (!s || !(s.wave > 0 || s.towers.length)) return;
    if (s.endless) {
      s.rec = this.record;
      d.best[s.level] = Math.max(d.best[s.level] || 0, s.pal ?? s.wave);
    }
    if (d.run !== s) this.save.setRun(s);
    clearTimeout(this.ecrit);
    if (vite) this.save.write();
    else this.ecrit = setTimeout(() => this.save.write(), 0);
  }
  /**
   * Pause tactique : le monde se fige, sans menu ni voile. La vue, les tours, la barre et les frappes répondent comme en pleine vague.
   * La caméra de combat rend la main : en pause, on regarde et on construit soi-même.
   */
  pause(silent) {
    if (!this.playing || this.over || this.paused) return;
    this.stopCombat();
    this.back = false;
    this.ralenti.stop();
    this.freeze(true);
    this.autosave();
    if (!silent) this.audio.ui('click', 0.5);
  }
  unpause() {
    if (!this.paused || this.menu) return;
    this.freeze(false);
    this.depart();
  }
  /** les avions des frappes ordonnées pendant que le monde était figé décollent maintenant */
  depart() {
    if (this.held.length) this.W.events.push(...this.held.splice(0));
  }
  togglePause() {
    if (!this.active) return;
    if (!this.paused) return this.pause();
    this.unpause();
    this.audio.ui('click', 0.5);
  }
  freeze(on) {
    this.paused = on;
    this.stage.pause = on; // les flèches du trajet reparaissent
    this.engine.dirty = true;
    this.hud.pause(on);
  }
  /** nouvelle partie ou retour au titre : ni pause, ni menu, ni ordre en attente */
  resetPause() {
    this.menu = false;
    this.held.length = 0;
    this.freeze(false);
  }
  /** roue crantée : la partie se fige et le menu s'ouvre ; le fermer rend la partie comme elle était, en pause ou non, tour choisie comprise */
  openMenu() {
    if (!this.active) return;
    this.input?.vide(); // un doigt encore posé ne vise ni ne pose plus rien derrière le menu
    this.menu = true;
    this.was = this.paused;
    this.paused = true;
    this.engine.dirty = true;
    this.autosave();
    this.audio.ui('click', 0.5);
    this.screens.pause();
  }
  closeMenu() {
    if (!this.menu) return;
    this.menu = false;
    this.paused = this.was;
    if (!this.paused) this.depart();
    this.engine.dirty = true;
    this.screens.hide();
  }
  /** bouton « tourner l'écran » : paysage ou portrait, à tout moment, rotation de l'iPhone verrouillée ou non */
  turnScreen(p) {
    const D = this.save.d;
    D.set.ecran = p === undefined ? ecran.basculer() : (ecran.choisir(p), ecran.pref);
    D.vue = 1; // plus besoin de le lui proposer
    this.save.write();
    this.audio.ui('click', 0.5);
    this.layout();
    this.engine.dirty = true;
  }
  // ------------------------------------------------ caméra de combat et ralentis
  /** bouton caméra : lance la caméra de combat, d'abord là où le joueur regarde déjà ; pendant qu'elle filme, ramène la vue d'ensemble */
  toggleCombat() {
    if (!this.live) return;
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
    if (!this.save.d.set.slowmo || !this.live) return false;
    if (!this.ralenti.go(k, t, this.speed)) return false;
    if (this.combat.on) this.combat.punch();
    return true;
  }
  /** avance la partie de dt secondes réelles : ralenti, caméra de combat, scène */
  advance(dt) {
    const c = this.combat;
    if (this.stage.units) this.stage.units.bars = !c.on; // la caméra de combat filme : ni barres de vie ni repères
    let k = this.paused ? 0 : this.over ? 0.35 : this.speed;
    if (this.live) k = this.ralenti.step(dt, k);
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
  /**
   * Bouton de la vague suivante : chaque appui en appelle une de plus. pose : instant où le doigt s'est posé ; si une vague venait de partir d'elle-même,
   * c'est elle que le joueur voulait, pas celle dont le numéro vient de prendre sa place.
   */
  callWave(pose = performance.now()) {
    const w = this.stage.world;
    if (!w || !this.active || !w.canCall()) return;
    const vain = pose - this.seule < REFLEXE;
    this.seule = -1e9; // un seul appui absorbé : le suivant est voulu
    if (vain) return;
    this.unpause(); // lancer l'assaut depuis la pause reprend le jeu
    w.callWave();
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
        if (ev.seule) this.seule = performance.now();
        this.snap = w.mark;
        this.keep();
        H.waveBanner(W, !w.endless && W.w === w.lastWave);
        H.refresh();
        this.audio.play(W.kind === 'boss' ? 'siren' : 'radio_beep', undefined, undefined, 0.7);
        // la fiche d'un ennemi inédit passe après le titre de la vague : une seule par vague, le plus dangereux ; les autres attendent leur prochaine venue
        const seen = this.save.d.seen,
          L = Object.keys(W.total)
            .filter(t => !seen[t] && !this.nw.includes(t))
            .sort((a, b) => ENEMIES[b].w - ENEMIES[a].w);
        if (this.coachStep && W.w === 1) for (const t of L) seen[t] = 1;
        else if (!this.nw.length) this.nw.push(...L.slice(0, 1));
        this.quiet = 1.4;
        if (this.coachStep && this.coachStep < 4) {
          this.coachStep = 4;
          this.coach();
        } else this.repoussee(w);
      },
      cleared: ev => {
        if (!P()) return;
        this.audio.ui('coin', 0.6); // la prime s'inscrit à côté des crédits, et la frise dit « Repoussée »
        if (!this.W.autoWave) setTimeout(() => this.autosave(), 0); // sinon la vague suivante, qui part aussitôt, enregistre la partie
        this.repoussee(this.stage.world);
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
        wave: w.palier,
        avance: w.wave > w.palier,
        endless: w.endless,
        unlocks: [],
        mvp:
          best && best.dealt > 0
            ? {
                pic: vignette(best.type, best.level >= 4 ? best.branch : best.level),
                name: best.level >= 4 ? T[best.branch].name : T.name,
                dealt: best.dealt,
                kills: best.kills
              }
            : null
      };
    if (w.endless) {
      r.record = r.wave > this.record;
      r.best = sv.d.best[l.id] = Math.max(sv.d.best[l.id] || 0, r.wave);
      sv.setRun(null);
      sv.write();
    } else if (won) {
      const n0 = sv.left;
      if (this.coachStep) sv.d.tuto = 1; // carte gagnée en appelant tout d'un coup : le tutoriel n'a plus rien à apprendre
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
          ? 'Des aéronefs sont passés. Il faut plus d’armes qui tirent en l’air le long de leur route.'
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
    this.hud.el.classList.toggle('debut', n === 1 || n === 2); // bulles en haut : elles parlent du QG, qui est en bas
    if (n === 1)
      H.coach('L’ennemi suit la route jusqu’à ton QG. Arrête-le avant.', () => {
        this.coachStep = 2;
        this.coach();
      });
    else if (n === 2) H.coach('Fais glisser la mitrailleuse M2 .50 sur une case au bord de la route, de préférence dans un virage.');
    else if (n === 3) H.coach('Bien placée. Ajoute une tour si tu veux, puis lance l’assaut.');
    else if (n === 5)
      H.coach(`Vague repoussée${this.W.autoWave ? ', la suivante arrive' : ''}. Touche une tour pour l’améliorer avec les crédits gagnés.`, () => {
        this.coachStep = 6;
        this.coach();
      });
    else if (n === 6) H.filmTip(() => this.endCoach());
    else H.coach(null);
  }
  /** première vague tombée, même si d'autres sont déjà là : le moment d'apprendre à améliorer ; à la dernière, il est trop tard */
  repoussee(w) {
    if (this.coachStep !== 4 || w.wave >= w.lastWave || w.enCours()[0]?.w === 1) return;
    this.coachStep = 5;
    this.coach();
  }
  endCoach() {
    this.coachStep = 0;
    this.save.d.tuto = this.save.d.cam = 1;
    this.save.write();
    this.coach();
  }
  /**
   * Fiches et bulles attendent leur tour : après le titre de la vague, jamais deux à la fois, ni pendant une visée ou la caméra de combat. La fiche
   * tient dans la frise ; une bulle, posée sur la carte, attend aussi que le joueur ait fini de poser ou d'améliorer. Appelée à chaque image de la partie.
   */
  tell(dt) {
    const v = this.hud.v;
    // case choisie d'avance, puis laissée là : son cadre s'efface de lui-même, sauf en pause, où rien ne presse
    if (this.cell && !this.arm && !this.paused && (this.cellT -= dt) <= 0) this.disarm();
    if (this.tip && (this.tip -= dt) <= 0) {
      this.tip = 0;
      this.hud.coach(null);
      this.quiet = 1;
    }
    if (!this.live || this.coachStep || this.combat.on || this.back || this.abil) return;
    if (!v.info.hidden || !v.coach.hidden || v.compo?.hidden === false || (this.quiet -= dt) > 0) return;
    this.quiet = 0.5; // rien à dire : on ne regarde que deux fois par seconde
    const t = this.nw.shift();
    if (t) {
      this.save.d.seen[t] = 1;
      this.hud.enemyCard(t);
    } else if (this.arm || this.tower) return;
    else if (!this.save.d.cam && this.melee() >= 16) {
      // une seule fois, en pleine mêlée : c'est là que la caméra vaut d'être essayée
      this.save.d.cam = 1;
      this.save.write();
      this.tip = 14;
      this.tipK = 'cam';
      this.hud.filmTip(() => this.untip());
    } else if (!this.save.d.vue && !ecran.land && !this.W.enemies.length && !this.W.spawn?.length && (this.W.state === 'ready' || !this.W.autoWave)) {
      // une seule fois, en portrait, quand rien ne presse : ni pendant une vague, ni dans la demi-seconde qui la sépare de la suivante
      this.save.d.vue = 1;
      this.save.write();
      this.tip = 16;
      this.tipK = 'vue';
      this.hud.landTip(() => this.untip());
    }
  }
  untip() {
    this.tip = 0;
    this.hud.coach(null);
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
    this.porte = this.bordT = null;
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
  /** le joueur peut agir : partie en cours, même en pause */
  get active() {
    return this.playing && !this.over && !this.menu;
  }
  /** le monde tourne */
  get live() {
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
  /**
   * Écart entre le doigt et la case visée : la case se voit au-dessus du doigt. Il ne se réduit que tout en bas, juste assez pour que la dernière
   * rangée reste à portée.
   */
  lead(y) {
    const e = this.engine,
      end = e.land ? e.h : ecran.box(this.hud.v.tray).top + 36,
      bas = Math.max(8, Math.min(58, end - e.h + e.insets.b + 14));
    return bas + (58 - bas) * Math.max(0, Math.min(1, (end - y) / 70));
  }
  /**
   * Doigt qui porte une tour ou une frappe près d'un bord, sur une vue rapprochée : la carte défile, tant qu'il en reste de ce côté. En vue
   * d'ensemble rien ne bouge : toutes les cases sont déjà à portée du doigt.
   */
  bord(x, y, dt) {
    const e = this.engine;
    if (!e.moved) return false;
    const i = e.insets,
      q = ecran.box(this.hud.v.tray),
      fin = e.land ? e.h : q.top + 36,
      X0 = i.l + 26,
      X1 = e.w - (e.land ? i.r : 0) - 26,
      Y0 = i.t + 26,
      Y1 = fin - 72,
      ty = y - this.lead(y),
      D = this.bordT || (this.bordT = { in: false, vx: 0, vy: 0 }),
      // la barre d'où part la tour ne fait défiler qu'une fois le doigt vraiment entré sur la carte
      loin = e.land ? x < q.left - 70 : y < q.top - 80;
    if (loin) D.in = true;
    let dx = x < X0 ? X0 - x : x > X1 ? X1 - x : 0,
      dy = ty < Y0 ? Y0 - ty : ty > Y1 ? Y1 - ty : 0;
    if (!D.in || (e.land ? x > q.left + 10 : y > q.top + 20)) dx = dy = 0;
    if (dx || dy) {
      // reste-t-il de la carte de ce côté ?
      const p = e.plane(Math.max(X0, Math.min(X1, x)), Math.max(Y0, Math.min(Y1, ty)), e.cur, 0, D.p || (D.p = { x: 0, y: 0, z: 0 }));
      if (!p) dx = dy = 0;
      else if (e.land) {
        if (dx > 0 ? p.z > 18.4 : p.z < -0.4) dx = 0;
        if (dy > 0 ? p.x < -0.4 : p.x > 10.4) dy = 0;
      } else {
        if (dx > 0 ? p.x < -0.4 : p.x > 10.4) dx = 0;
        if (dy > 0 ? p.z < -0.4 : p.z > 18.4) dy = 0;
      }
    }
    const k = Math.min(1, dt * 9),
      v = d => Math.sign(d) * Math.min(460, 60 + Math.abs(d) * 9) * (d ? 1 : 0);
    D.vx += (v(dx) - D.vx) * k;
    D.vy += (v(dy) - D.vy) * k;
    if (Math.abs(D.vx) + Math.abs(D.vy) < 6) return false;
    e.pousse(D.vx * dt, D.vy * dt);
    return true;
  }
  drag(x, y, touch) {
    if (!this.dragging || !this.arm) return;
    this.porte = { x, y, touch }; // repris à chaque image tant que la carte défile (aimStep)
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
    const q = ecran.box(this.hud.v.tray);
    return this.engine.land ? x > q.left + 20 : y > q.top + 36;
  }
  drop(x, y, cancel) {
    if (!this.dragging) return;
    this.dragging = false;
    this.porte = this.bordT = null;
    if (cancel || !this.dropOk || !this.cell || this.overTray(x, y)) return this.disarm();
    this.confirm();
    this.disarm();
  }
  /** tour sous le doigt, ou null : la plus proche à l'écran, du socle au sommet (ui/choix.js) ; de près, toute sa case répond */
  towerAt(x, y) {
    const e = this.engine,
      W = this.W,
      c = e._free || e.cur,
      sa = Math.sin(c.az),
      ca = Math.cos(c.az),
      a = { x: 0, y: 0 },
      b = { x: 0, y: 0 },
      t = choisir(W.towers, x, y, {
        pied: (t, o) => e.vers(t.x, this.gy(t.x, t.z), t.z, c, o),
        tete: (t, o) => e.vers(t.x, this.gy(t.x, t.z) + this.tall(t), t.z, c, o),
        case: t => {
          const h = this.gy(t.x, t.z);
          e.vers(t.x - ca / 2, h, t.z + sa / 2, c, a);
          e.vers(t.x + ca / 2, h, t.z - sa / 2, c, b);
          return Math.hypot(a.x - b.x, a.y - b.y);
        }
      });
    if (t || e._free) return t;
    const p = e.pick(x, y);
    return (p && W.at(Math.round(p.x), Math.round(p.z))) || null;
  }
  /** hauteur d'une tour, en cases */
  tall(t) {
    return this.stage.guns?.heights?.(t)[2] ?? 0.55;
  }
  // ---- visée d'une frappe : la zone touchée apparaît sous le doigt et le suit ; la frappe part au relâcher
  aimDown(x, y, touch) {
    this.bordT = null;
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
    const A = this.aiming,
      P = this.porte;
    if (this.dragging && P && dt && this.bord(P.x, P.y, dt)) this.drag(P.x, P.y, P.touch);
    if (!A || !this.abil) return;
    if (A.mv && dt) this.bord(A.x, A.y, dt);
    A.t += dt;
    const up = A.touch && (A.mv || A.t > 0.22) ? this.lead(A.y) : 0;
    A.up += (up - A.up) * Math.min(1, dt * 14);
    A.off = this.overTray(A.x, A.y);
    A.p = A.off ? null : this.engine.pick(A.x, A.y - A.up, undefined, A.q || (A.q = { x: 0, y: 0, z: 0 }));
    this.hud.aimOff(A.off, true);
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
    if (this.order(this.abil, x, z)) this.audio.ui('radio_beep', 0.6);
    this.back = false;
    this.disarm();
    // frappe demandée depuis la caméra de combat : elle y retourne pour montrer l'impact
    if (back) this.rejoin({ x, z, dist: 9.5, pri: 2, dur: 6 });
  }
  /** ordonne une frappe ; en pause, ses avions et ses bruits attendent la reprise avec elle */
  order(a, x, z) {
    const L = this.W.events || [],
      n = L.length,
      ok = this.W.ability(a, x, z);
    if (ok && this.paused) {
      this.held.push(...L.splice(n));
      this.hud.toast(`${ABILITIES[a].short} : départ à la reprise`);
    }
    return ok;
  }
  /** simple toucher en (x, y) : T = tour sous le doigt, p = point du sol (déjà lus par ui/input.js, avant que la vue reprenne sa place) */
  tap(x, y, T = this.towerAt(x, y), p = this.engine.pick(x, y)) {
    if (!this.active) return;
    const W = this.W;
    if (this.abil) return p && this.fire(p.x, p.z);
    if (this.arm) {
      // tour en main : la case sous le doigt d'abord ; un doigt franchement sur une tour déjà posée l'ouvre
      const s = p && this.snap2(this.arm, p.x, p.z, T ? 0.5 : 1.1);
      if (s && this.cell && s.c === this.cell.c && s.r === this.cell.r) return this.confirm();
      if (s) {
        this.audio.ui('click', 0.35);
        return this.ghost(s.c, s.r);
      }
      if (!T) {
        this.hud.toast(TRAPS[this.arm] ? 'Un piège se pose sur la route' : 'Emplacement impossible', true);
        return;
      }
    }
    if (T && T !== this.tower) return this.pickTower(T);
    // appui répété sur la tour choisie, en pleine action : son panneau reste ouvert
    if (T && performance.now() - this.pickT < 600) return;
    const ouvert = this.tower,
      had = this.cell,
      c = p ? Math.round(p.x) : -9,
      r = p ? Math.round(p.z) : -9;
    this.disarm();
    if (ouvert) return; // un panneau ouvert : ce toucher le ferme, rien de plus
    if (!T && W.canPlace('mg', c, r) && !(had && had.c === c && had.r === r)) {
      this.cell = { c, r };
      this.cellT = 6;
      this.stage.guns.showRange({ x: c, z: r, r: 0, sel: true });
      this.hud.pulse(this.hud.v.tray, 'nudge');
    }
  }
  pickTower(t) {
    this.disarm();
    this.tower = t;
    this.pickT = performance.now();
    this.audio.ui('click', 0.4);
    this.stage.guns.showRange({ x: t.x, z: t.z, r: t.s.range, min: t.s.minRange, sel: true });
    this.hud.select(t);
    this.montre(t);
  }
  /**
   * La vue ne bouge que si le panneau cache la tour choisie : elle se décale alors juste assez, d'un seul mouvement, et y reste. Une tour ouverte depuis
   * la caméra de combat peut aussi se trouver hors de l'écran une fois la vue redressée : elle y revient.
   */
  montre(t) {
    const e = this.engine,
      i = e.insets,
      v = this.hud.v.panel,
      y = this.gy(t.x, t.z),
      a = e.vers(t.x, y, t.z),
      b = e.vers(t.x, y + this.tall(t), t.z),
      k = e.taille(e.goal.dist),
      m = Math.min(90, k * 0.6) + 10, // la pièce déborde de sa case
      p = Math.min(45, k * 0.35), // demi-largeur de ce qui doit rester à découvert
      // en paysage le panneau s'arrête à la fin de son contenu : une tour plus bas que lui est déjà bien visible
      cote = e.land && b.y < i.t + v.offsetHeight,
      x1 = e.w - (cote ? v.offsetWidth : 0),
      s = this.hud.v.slot, // debout, le bouton d'assaut se tient juste au-dessus du panneau, à droite
      y1 = e.h - (e.land ? 0 : v.offsetHeight + (a.x + p > s.offsetLeft ? s.offsetHeight + 8 : 0)),
      haut = e.off.on ? i.t : 0,
      dx = a.x + (cote ? p : 0) > x1 ? x1 - m - a.x : a.x < 0 ? i.l + m - a.x : 0,
      dy = a.y + (e.land ? 0 : p) > y1 ? y1 - m - a.y : a.y < haut ? Math.min(i.t + m / 2 - b.y, y1 - m - a.y) : 0;
    if (dx || dy) e.decale(dx, dy, a.x, a.y);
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
    if (!this.live) return;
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
      this.order(a);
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

  /**
   * Garde l'image fluide : fumées, décor et ombres s'allègent seuls (render/regulateur.js). En réglage Auto, un appareil encore loin du compte après
   * vingt secondes au dernier cran passe au palier « moyenne » : lissage plus simple, même finesse. Jamais plus bas de lui-même.
   */
  pace(ms, vise) {
    const e = this.engine,
      F = this.stage.fx;
    e.adapt(ms, vise);
    if (F) F.k = e.q.fx * e.fxK;
    if (this.save.d.set.quality !== 'auto' || e.qName !== 'haute' || e.reg.bout < 20) return;
    this.autoQ = 'moyenne';
    e.setQuality('moyenne', true);
  }
  // ------------------------------------------------ boucle
  /**
   * Temps voulu entre deux images (ms) : 60 par seconde. 30 suffisent à l'écran titre et à une pause où rien ne bouge ; le joueur peut les demander
   * (économie de batterie) ; doigt posé, la carte le suit quand même à 60, et un toucher en pause se voit aussitôt. Une demi-minute de pause sans y
   * toucher : le téléphone est posé, plus rien n'est dessiné.
   */
  rythme() {
    const e = this.engine;
    if (this.stage.demo) return 33.4;
    if (this.paused) {
      if (e.held || e.bouge || e.dirty || this.dragging || this.aiming || this.menu) return 16.7;
      const t = performance.now();
      return t - e.geste < 300 ? 16.7 : t - Math.max(e.geste, this.figeT) > 30000 ? 1e9 : 33.4;
    }
    return e.eco && !e.held && !this.dragging && !this.aiming ? 33.4 : 16.7;
  }
  /** en pause les ombres ne bougent plus : elles ne sont refaites que de loin en loin, ou dès qu'une tour est posée, améliorée ou vendue */
  figer() {
    const e = this.engine,
      W = this.W;
    if (!this.paused || !W) {
      this.figeT = performance.now(); // début de la pause, s'il y en a une
      return void (e.fixe = 0);
    }
    let n = W.towers.length + W.traps.length * 64;
    for (const t of W.towers) n = (n * 31 + t.id * 7 + t.level + (t.branch ? 5 : 0)) % 1e9;
    if (n !== this.fige) e.still = 0;
    this.fige = n;
    e.fixe = e.bouge || this.arm ? 0 : 30;
  }
  /**
   * L'image d'abord, la suite du jeu ensuite. Safari n'accorde l'image suivante qu'une fois celle-ci finie par la puce : dessinée au début, elle l'occupe
   * pendant que le jeu calcule la suite. Dans l'autre sens, la puce attendrait la fin de ce calcul, 3 à 5 ms perdues sur les 16,7.
   */
  loop(now) {
    requestAnimationFrame(this.loop);
    const e = this.engine,
      st = this.stage,
      R = e.reg,
      S = this.save.d.set,
      full = this.screens.el.classList.contains('full'),
      p = e.mOut.uniforms.pause,
      brut = Math.min(250, now - (this.t1 || now)); // depuis le dernier rafraîchissement de l'écran
    this.t1 = now;
    if (document.hidden || e.lost || this.banc) return void (this.t0 = now);
    if (full && !this.playing) {
      if (this.screens.name !== 'loading') R.ecran(brut, true);
      this.audio.update();
      this.t0 = now;
      return;
    }
    if (!st.world || st.warming || full) return void (this.t0 = now);
    // menu ouvert, une seule image suffit une fois le fondu terminé : ni calcul ni dessin, inutile de chauffer le téléphone
    if (this.menu && p.value > 0.995 && !e.dirty) {
      R.ecran(brut, true);
      this.audio.update(e.cur);
      this.t0 = now;
      return;
    }
    e.eco = !!S.eco;
    if (R.essai && this.live) {
      R.tester(brut); // cadence de l'écran, sans rien dessiner
      return void (this.t0 = now);
    }
    R.ecran(brut);
    const n = R.tours(this.rythme());
    if (this.t0 && ++this.tour < n && now - this.t0 < n * R.tic - 4) return;
    this.tour = 0;
    const brute = now - (this.t0 || now),
      ms = Math.min(250, brute),
      dt = R.temps(ms) / 1000,
      vise = n * R.tic,
      c0 = performance.now(),
      demi = st.demo ? 0.72 : 1;
    this.t0 = now;
    if (e.demi !== demi) {
      e.demi = demi; // derrière le titre et ses boutons, une image moins fine ne se remarque pas
      e.setScale();
    }
    if (this.vu !== st.world) {
      this.vu = st.world;
      this.suite(0); // première image d'une carte : tout est à sa place avant d'être montré
      if (!st.world) return;
    }
    this.input.image?.(now); // les doigts sont lus une fois par image, juste avant elle
    // tour posée, améliorée ou vendue pendant la pause : montrée dès cette image, sinon l'aperçu s'effacerait une image avant qu'elle n'apparaisse
    if (this.paused && st.world.events?.length) st.frame(0, 0);
    this.figer();
    if (!st.demo) this.aimStep(dt);
    const pw = this.menu ? 1 : this.paused ? 0.14 : 0; // pause tactique : voile à peine visible, couleurs gardées
    p.value += (pw - p.value) * Math.min(1, dt * 9);
    if (this.live && ms > 0) this.pace(ms, vise);
    e.update(dt);
    e.render();
    this.suite(dt);
    if (!st.world) return;
    this.audio.update(e.cur);
    if (this.playing) {
      this.hud.update();
      this.hud.tick(dt);
      this.tell(dt);
    }
    if (e.mesurer(Math.min(1000, brute), performance.now() - c0, vise) && this.live) this.vif = { ...e.mesure }; // pour banc.js
  }
  /** avance le jeu de dt secondes : ce que montrera l'image suivante */
  suite(dt) {
    const e = this.engine,
      st = this.stage;
    if (!st.demo) return this.advance(dt);
    const t = (this.demoT = (this.demoT || 0) + dt);
    this.feed(dt);
    e.free = this.demoCam(t);
    if (st.fx) st.fx.k = e.q.fx * 0.7;
    st.frame(dt, 1);
  }
}
