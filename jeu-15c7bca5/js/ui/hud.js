// Tableau de bord en jeu : ressources, vagues, barre de construction, panneau de tour, pouvoirs, messages.
import { h, icon, num, dec, pic, vignette, plu, short, vagues } from './dom.js';
import { TOWERS, TRAPS, TOWER_ORDER, TRAP_ORDER, MODES, MODE_ORDER, towerStats, upgradeCost } from '../data/towers.js';
import { ENEMIES } from '../data/enemies.js';
import { respite } from '../sim/waves.js';
import { ABILITIES, ABILITY_ORDER } from '../data/tech.js';
import { ecran } from './ecran.js';
import { entree } from './entree.js';

const KINDN = { essaim: 'Infanterie en masse', blindes: 'Colonne blindée', assaut: 'Assaut massif', boss: 'Cible majeure' };
/** ces noms (voir kindName) en un mot, pour le titre qui passe dans la frise ; les autres y tiennent tels quels */
const TITRE = { 'Infanterie en masse': 'Infanterie', 'Colonne blindée': 'Blindés', 'Colonne motorisée': 'Motorisés' };
/** dégâts par seconde théoriques sur une cible */
export function dps(type, s) {
  const k = TOWERS[type].kind;
  if (k === 'support') return 0;
  if (k === 'flame' || k === 'aura') return s.dps + (s.burn ? s.burn * 0.5 : 0) + (s.pulse ? s.pulseDmg / s.pulse : 0);
  if (k === 'beam') return ((s.dps * (1 + s.ramp)) / 2) * (s.beams || 1);
  return s.dmg * s.rate * (s.salvo || 1) * (1 + (s.crit || 0) * 1.5);
}
/** lignes de caractéristiques : [libellé, valeur, unité, valeur après amélioration] */
export function statRows(type, a, b) {
  const k = TOWERS[type].kind,
    L = [],
    add = (n, x, y, u = '', f = num) =>
      L.push([n, f(x), y === undefined ? null : f(y), u, y !== undefined && y > x * 1.0001 ? 1 : y !== undefined && y < x * 0.9999 ? -1 : 0]);
  const pct = x => '+' + Math.round(x * 100);
  if (k === 'support') {
    add('Dégâts alliés', a.bDmg, b?.bDmg, ' %', pct);
    add('Portée alliée', a.bRange, b?.bRange, ' %', pct);
    if (a.bRate || b?.bRate) add('Cadence alliée', a.bRate || 0, b ? b.bRate || 0 : undefined, ' %', pct);
  } else add('Dégâts/s', dps(type, a), b && dps(type, b));
  if (k === 'aura') add('Ralentit', a.slow * 100, b && b.slow * 100, ' %');
  add('Portée', a.range, b && b.range, '', x => dec(x));
  if ((a.splash && a.splash > 0.3) || b?.splash > 0.3) add('Zone', a.splash || 0, b && (b.splash || 0), '', x => dec(x));
  else if (a.rate && a.rate < 5) add('Cadence', a.rate * 60, b && b.rate * 60, '/min');
  return L;
}
/** vagues annoncées par la frise */
const SUITE = 3;
/** poids d'une sorte d'ennemi dans une vague : le plus lourd la représente */
const poids = ([t, n]) => ENEMIES[t].w * n ** 0.3;
const btn = (c, ic, label, on) => h('button', { class: 'btn ' + c, 'aria-label': label, type: 'button', onclick: on }, icon(ic));

export class Hud {
  constructor(g) {
    this.g = g;
    const v = (this.v = {});
    this.pool = [];
    this.last = {};
    v.lives = h('b');
    v.money = h('b');
    v.wave = h('b');
    v.wbar = h('i');
    v.left = h('small');
    v.pause = btn('stop', 'pause', 'Pause', () => g.togglePause());
    v.speed = h('button', { class: 'btn spd', type: 'button', 'aria-label': 'Vitesse du jeu', onclick: () => g.cycleSpeed() });
    v.cam = h('button', { class: 'btn cam', type: 'button', onclick: () => g.toggleCombat() }, (v.camI = h('span')), (v.camT = h('small')));
    v.turn = h('button', { class: 'btn', type: 'button', onclick: () => g.turnScreen() }, icon('turn'), (v.turnT = h('small')));
    v.home = h(
      'button',
      { class: 'btn', type: 'button', 'aria-label': 'Recentrer la vue', onclick: () => g.overview() },
      icon('centre'),
      h('small', null, 'Centrer')
    );
    v.call = h(
      'button',
      {
        class: 'call',
        type: 'button',
        onpointerdown: () => (this.pose = performance.now()),
        onclick: () => {
          g.callWave(this.pose);
          this.pose = undefined;
        }
      },
      (v.callL = h('b')),
      h('span', { class: 'cs' }, (v.callT = h('small')), (v.callB = h('em')))
    );
    v.slot = h('div', { class: 'slot' }, v.call); // garde sa place quand il ne reste plus de vague à appeler
    v.boss = h('div', { class: 'boss', hidden: true }, (v.bossN = h('span')), h('span', { class: 'bb' }, (v.bossB = h('i'))));
    // bande du haut : pause et vitesse à gauche, sous l'index ; vue et réglages à droite, loin de la pause
    v.top = h(
      'div',
      { class: 'top' },
      v.pause,
      v.speed,
      h(
        'div',
        { class: 'cpt' },
        (v.lw = h('span', { class: 'r lives', title: 'Structure du QG' }, icon('shield'), v.lives, (v.lost = h('i', { class: 'dl' })))),
        (v.mw = h('span', { class: 'r money', title: 'Crédits' }, icon('coin'), v.money, (v.gain = h('i', { class: 'dl' }))))
      ),
      (v.ctl = h(
        'div',
        { class: 'ctl' },
        v.cam,
        v.turn,
        btn('', 'gear', 'Menu et réglages', () => g.openMenu())
      ))
    );
    // frise des vagues : celle en cours et sa progression, puis les suivantes ; un toucher ouvre leur composition. Le titre d'une vague et la fiche
    // d'un ennemi inédit s'y affichent aussi, un instant : jamais sur la carte
    v.banner = h('small', { class: 'banner', role: 'status' });
    v.info = h('span', { class: 'infoc', hidden: true });
    v.frise = h(
      'button',
      { class: 'frise', type: 'button', 'aria-label': 'Vagues à venir', onclick: () => this.compo(v.compo.hidden) },
      h('span', { class: 'fv' }, h('span', null, (v.waveL = h('small')), v.wave, v.banner, v.left), h('span', { class: 'wb' }, v.wbar)),
      (v.suite = h('span', { class: 'fs' })),
      v.info
    );
    v.compo = h('div', { class: 'compo', hidden: true, onclick: () => this.compo(false) });
    v.res = h('div', { class: 'haut' }, v.top, v.frise); // ce que la vue doit laisser libre en haut (Game.margins)
    v.etat = h('div', { class: 'etat' }, 'Pause');
    v.under = h('div', { class: 'under' }, v.etat, v.boss);
    v.side = h('div', { class: 'side' }, v.home);
    v.abil = h('div', { class: 'abil' });
    v.tray = h('div', { class: 'tray' });
    v.panel = h('div', { class: 'panel', hidden: true });
    v.toast = h('div', { class: 'toast', role: 'status' });
    v.pops = h('div', { class: 'pops' });
    v.combo = h('div', { class: 'combo' }, (v.comboN = h('b')), h('span', null, 'hommes d’un coup'));
    v.ok = h(
      'div',
      { class: 'okbar', hidden: true },
      (v.okN = h('span')),
      btn('no', 'close', 'Annuler', () => g.disarm()),
      btn('yes', 'check', 'Construire ici', () => g.confirm())
    );
    v.aim = h(
      'div',
      { class: 'aim', hidden: true },
      (v.aimT = h('span')),
      h('button', { class: 'txt', type: 'button', onclick: () => g.cancelAim() }, 'Annuler')
    );
    v.coach = h('div', { class: 'coach', hidden: true });
    // messages, bulles et consigne de visée s'empilent en bas, au-dessus des frappes ou du panneau : jamais l'un sur
    // l'autre, et le haut de la carte, d'où arrive l'ennemi, reste dégagé
    v.low = h('div', { class: 'low' }, v.toast, v.coach, v.aim);
    this.el = h(
      'div',
      { class: 'hud', hidden: true },
      v.pops,
      v.res,
      v.under,
      v.combo,
      v.side,
      v.abil,
      v.slot,
      h('div', { class: 'dock' }, v.tray, v.panel),
      v.low,
      v.ok,
      v.compo
    );
    for (let i = 0; i < 8; i++) {
      const e = h('span', { class: 'pop' });
      e.style.display = 'none';
      v.pops.append(e);
      this.pool.push({ e, t: 9 });
    }
  }
  open(world, towers, abils) {
    this.w = world;
    this.last = {};
    const v = this.v,
      g = this.g;
    // les paquets entrent juste hors de ce que l'on voit : bord de l'image, bande du haut, barre des tours
    world.vue = entree(world.map, g.engine, () => [v.res, v.tray].map(q => ecran.box(q)));
    v.tray.replaceChildren();
    this.cards = {};
    for (const t of [...TOWER_ORDER, ...TRAP_ORDER]) {
      if (!towers.has(t)) continue;
      const D = TOWERS[t] || TRAPS[t],
        c = h(
          'button',
          { class: 'card' + (TRAPS[t] ? ' trap' : ''), type: 'button', 'aria-label': `${D.name}, ${D.cost} crédits` },
          pic('t', t),
          h('span', { class: 'cn' }, D.short),
          h('span', { class: 'cc' }, icon('coin'), D.cost)
        );
      g.input.card(c, t);
      this.cards[t] = c;
      v.tray.append(c);
    }
    v.abil.replaceChildren();
    this.ab = {};
    for (const a of ABILITY_ORDER) {
      if (!abils.has(a)) continue;
      const b = h(
        'button',
        { class: 'ab', type: 'button', 'aria-label': ABILITIES[a].name, onclick: () => g.ability(a) },
        icon(ABILITIES[a].icon),
        h('i'),
        h('small', null, ABILITIES[a].short)
      );
      this.ab[a] = b;
      v.abil.append(b);
    }
    v.info.hidden = v.coach.hidden = v.boss.hidden = true;
    this.compo(false); // laissée ouverte en quittant, elle laisserait la frise allumée
    this.hadL = undefined;
    this.gain = this.gainT = this.lostT = 0;
    this.earned = world.earned;
    v.gain.className = v.lost.className = 'dl';
    this.cine(false);
    v.toast.className = 'toast';
    v.combo.className = 'combo';
    for (const b of [v.cam, v.turn]) b.classList.remove('hint');
    for (const e of [v.lw, v.mw]) e.classList.remove('hit'); // la secousse de la partie précédente repartirait à l'affichage
    this.kc = this.kt = this.ks = 0;
    v.banner.className = 'banner';
    this.select(null);
    this.el.hidden = false;
    v.tray.scrollTop = v.tray.scrollLeft = 0; // la barre garderait le défilement de la carte précédente
    this.speed();
  }
  close() {
    this.el.hidden = true;
    this.w = null;
  }
  set(k, val, f) {
    if (this.last[k] !== val) {
      this.last[k] = val;
      f(val);
    }
  }
  speed() {
    const s = this.g.speed;
    this.v.speed.replaceChildren(h('b', null, '×' + s));
    this.v.speed.setAttribute('aria-label', 'Vitesse du jeu : ×' + s);
    this.v.speed.classList.toggle('on', s > 1);
  }
  /** pause tactique : le bouton devient « lecture », bien visible, et une mention discrète le dit ; rien d'autre ne change */
  pause(on) {
    const b = this.v.pause;
    this.el.classList.toggle('stopped', on);
    b.classList.toggle('on', on);
    b.setAttribute('aria-label', on ? 'Reprendre' : 'Pause');
    b.replaceChildren(icon(on ? 'play' : 'pause'));
  }
  /** caméra de combat : la barre de construction s'efface, les frappes et l'assaut restent sous le pouce */
  cine(on) {
    this.el.classList.toggle('cine', on);
  }
  /** vague lancée : le bouton d'assaut et la frise se mettent à jour */
  refresh() {
    this.last.call = this.last.cdt = this.last.cbn = this.last.wave = undefined;
  }
  update() {
    const w = this.w;
    if (!w) return;
    const v = this.v,
      m = Math.floor(w.money);
    // le QG perd des fractions de point : arrondi au-dessus, il n'affiche 0 que détruit
    this.set('lives', Math.max(0, Math.ceil(w.lives - 1e-6)), x => {
      v.lives.textContent = x;
      v.lw.classList.toggle('alerte', w.lives <= w.maxLives * 0.35);
      if (this.hadL !== undefined && x < this.hadL) {
        this.pulse(v.lw, 'hit');
        this.lost = (this.lostT > 0 ? this.lost : 0) + this.hadL - x;
        this.lostT = 1.6;
        v.lost.textContent = '−' + this.lost;
        v.lost.className = 'dl on bad';
      }
      this.hadL = x;
    });
    this.set('money', m, x => {
      v.money.textContent = x < 1e5 ? num(x) : short(x);
    });
    // primes : une seule somme, à côté du compteur, pour toute une série de victimes
    if (w.earned > this.earned) {
      this.gain = (this.gainT > 0 ? this.gain : 0) + w.earned - this.earned;
      this.gainT = 1.4;
    }
    this.earned = w.earned;
    this.set('gain', this.gainT > 0 ? Math.round(this.gain) : 0, x => {
      v.gain.classList.toggle('on', x > 0);
      if (x) v.gain.textContent = '+' + num(x);
    });
    // une ou plusieurs vagues en cours : la frise les nomme, l'effectif et la barre portent sur leur ensemble
    const C = w.enCours(),
      de = C.length > 1 ? C[0].w : w.wave;
    this.set('cours', `${de} ${w.wave}`, () => {
      const [mot, n] = vagues(de, w.wave);
      v.waveL.textContent = mot;
      v.frise.classList.toggle('multi', de < w.wave);
      v.wave.replaceChildren(n, w.endless ? '' : h('i', null, `/${w.lastWave}`));
    });
    this.set('wave', w.wave, () => this.suite());
    let left = w.enemies.length,
      tot = 0;
    for (const q of w.spawn) left += q.left;
    for (const q of C) tot += q.tot;
    const pr = tot ? 1 - left / tot : w.wave ? 1 : 0;
    // composition ouverte : une vague qui commence à entrer ou qui tombe y change aussitôt
    if (!v.compo.hidden) this.set('compo', C.map(q => `${q.w}${q.a < q.tot}`).join(), () => this.compo(true));
    this.set('pr', Math.round(Math.max(0, Math.min(1, pr)) * 50), x => {
      v.wbar.style.transform = `scaleX(${x / 50})`;
    });
    this.set('mille', left >= 1000, x => v.frise.classList.toggle('mille', x));
    this.set('left', left, x => {
      v.left.textContent = x ? plu(x, 'ennemi') : w.wave ? 'Repoussée' : 'En attente';
    });
    this.set('afford', m, x => {
      for (const t in this.cards) this.cards[t].classList.toggle('poor', (TOWERS[t] || TRAPS[t]).cost > x);
    });
    const g = this.g,
      e = g.engine;
    this.set('cam', g.combat.on ? 0 : 1, x => {
      v.camI.replaceChildren(icon(x ? 'film' : 'map'));
      v.camT.textContent = x ? 'Combat' : 'Carte';
      v.cam.setAttribute('aria-label', x ? 'Caméra de combat' : 'Vue d’ensemble');
    });
    this.set('fige', g.paused ? 1 : 0, x => {
      v.cam.disabled = !!x; // rien à filmer tant que le monde est figé
    });
    this.set('sens', ecran.land ? 1 : 0, x => {
      v.turnT.textContent = x ? 'Portrait' : 'Paysage';
      v.turn.setAttribute('aria-label', x ? 'Passer en portrait' : 'Passer en paysage');
    });
    this.set('ailleurs', !g.combat.on && (e.moved ?? !e.whole) ? 1 : 0, x => v.side.classList.toggle('on', !!x));
    // toujours là tant qu'il reste une vague ; pendant qu'une autre entre, seulement son numéro et sa prime
    this.set('call', w.canCall() ? w.wave + 1 : 0, n => {
      v.call.hidden = !n;
      if (!n) {
        // appuis de trop d'une rafale : sa place les retient un instant, ils ne choisissent rien sur la carte et ne ferment pas le panneau
        v.slot.style.pointerEvents = 'auto';
        setTimeout(() => (v.slot.style.pointerEvents = ''), 700);
      }
      v.callL.textContent = n === 1 ? 'Assaut' : `Vague ${n}`;
      this.last.cdt = this.last.cbn = -1;
    });
    // champ libre : la suivante part dans la demi-seconde, inutile de faire clignoter le décompte
    if (w.canCall() && (g.paused || !(w.autoWave && w.state === 'run' && !w.spawn.length && w.desert()))) {
      const entre = w.spawn.length > 0,
        cd = entre ? w.repit() : w.countdown;
      this.set('cdt', entre ? -2 : cd > 0 ? Math.min(99, Math.ceil(cd)) : 0, x => {
        v.callT.textContent = x > 0 ? (w.autoWave ? `${x} s` : 'prête') : x ? '' : 'Lancer';
        v.call.classList.toggle('go', !x);
      });
      this.set('cbn', w.callBonus(), x => {
        v.callB.textContent = x ? '+' + num(x) : '';
      });
      this.set('cdp', cd > 0 ? Math.min(100, Math.ceil((cd / respite(w.level)) * 100)) : 100, x => v.call.style.setProperty('--p', x / 100));
    }
    for (const a in this.ab || {}) {
      const c = w.cd[a],
        A = ABILITIES[a],
        k = A.cd * (a === 'emp' ? 1 : 1 - w.tech.air * 0.08);
      this.set('ab' + a, Math.ceil(c), x => {
        const b = this.ab[a];
        b.classList.toggle('cool', x > 0);
        b.children[1].textContent = x > 0 ? x : '';
      });
      if (c > 0) this.set('ap' + a, Math.ceil((c / k) * 100), x => this.ab[a].style.setProperty('--p', x / 100));
      this.ab[a].classList.toggle('sel', g.abil === a);
    }
    let B = null;
    for (const e of w.enemies) if (e.E.boss && !e.dead && (!B || e.max > B.max)) B = e;
    this.set('boss', B ? B.type : '', x => {
      v.boss.hidden = !x;
      this.el.classList.toggle('bossy', !!x);
      if (x) v.bossN.textContent = ENEMIES[x].name;
    });
    if (B)
      this.set('bhp', Math.round((B.hp / B.max) * 200), x => {
        v.bossB.style.transform = `scaleX(${x / 200})`;
      });
    if (this.t) this.panelTick();
    if (!v.ok.hidden) this.moveOk();
  }
  /** l'ennemi qui représente une vague : son boss, sinon la sorte qui pèse le plus */
  chef(W) {
    return W.kind === 'boss' && W.boss ? W.boss : Object.entries(W.total).sort((a, b) => poids(b) - poids(a))[0][0];
  }
  /** vagues suivantes : [numéro, composition] */
  after() {
    const w = this.w,
      L = [];
    for (let n = w.wave + 1; n <= w.wave + SUITE && (w.endless || n <= w.lastWave); n++) L.push([n, w.preview(n)]);
    return L;
  }
  suite() {
    const L = this.after();
    this.v.suite.replaceChildren(
      ...L.map(([n, W]) => {
        const t = this.chef(W);
        return h('span', { class: ENEMIES[t].boss ? 'b' : '' }, h('small', null, n), pic('e', t, ENEMIES[t].name));
      }),
      ...(L.length < SUITE ? [h('span', { class: 'fin' }, icon('flag'))] : [])
    );
    this.last.compo = undefined;
  }
  /** composition détaillée de chaque vague en cours, puis des suivantes ; un toucher la referme */
  compo(on) {
    const w = this.w,
      e = this.v.compo;
    e.hidden = !on;
    this.v.frise.classList.toggle('on', !!on);
    if (!on) return;
    const row = (n, W, k) =>
      h(
        'div',
        { class: 'cv' + (W.kind === 'boss' ? ' b' : '') },
        h('b', null, n),
        h(
          'div',
          null,
          h('small', null, k || this.kindName(W) || (W.kind === 'boss' ? 'Cible majeure' : 'Forces mêlées')),
          h(
            'span',
            null,
            Object.entries(W.total)
              .sort((a, b) => poids(b) - poids(a))
              .map(([t, k]) => h('i', { class: ENEMIES[t].boss ? 'b' : '' }, pic('e', t, ENEMIES[t].name), num(k)))
          )
        )
      );
    const C = w.enCours(),
      L = this.after();
    e.classList.toggle('large', C.length + L.length > 4);
    e.replaceChildren(...C.map(q => row(q.w, q.W, q.a < q.tot ? 'Vague en cours' : 'Vague en approche')), ...L.map(([n, W]) => row(n, W)));
  }
  pulse(e, c) {
    e.classList.remove(c);
    void e.offsetWidth;
    e.classList.add(c);
  }
  toast(t, bad) {
    const e = this.v.toast;
    e.textContent = t;
    e.className = 'toast show' + (bad ? ' bad' : '');
    clearTimeout(this.tt);
    this.tt = setTimeout(() => {
      e.className = 'toast';
    }, 1900);
  }
  /** effectif de la vague, boss à part : [hommes, véhicules, aéronefs] */
  count(W) {
    const n = [0, 0, 0];
    for (const t in W.total) {
      const E = ENEMIES[t];
      if (!E.boss) n[E.fly ? 2 : E.soldier ? 0 : 1] += W.total[t];
    }
    return n;
  }
  /** nom donné à la vague d'après ce qu'elle contient vraiment */
  kindName(W) {
    const [men, veh, air] = this.count(W);
    if (W.kind === 'essaim' && men < 60) return air >= 12 ? 'Raid aérien' : veh >= 8 ? 'Colonne motorisée' : '';
    if (W.kind === 'blindes' && veh < 3) return '';
    return KINDN[W.kind] || '';
  }
  /** titre d'une vague : la frise s'éclaire et dit un instant ce qui arrive, à la place de l'effectif */
  waveBanner(W, final) {
    const e = this.v.banner,
      k = this.kindName(W);
    e.textContent = W.kind === 'boss' ? ENEMIES[W.boss].name : final ? 'Dernière' : TITRE[k] || k;
    this.pulse(e, 'show');
    clearTimeout(this.bt);
    this.bt = setTimeout(() => e.classList.remove('show'), 1200);
  }
  /** ennemi inédit : son portrait et son nom couvrent un instant les vagues à venir ; un toucher ouvre la composition, l'arsenal le décrit */
  enemyCard(t) {
    const e = this.v.info;
    e.replaceChildren(pic('e', t, ''), h('span', null, h('small', null, 'Nouvelle menace'), h('b', null, ENEMIES[t].name)));
    e.hidden = false;
    clearTimeout(this.it);
    this.it = setTimeout(() => {
      e.hidden = true;
    }, 2500);
  }
  /** le joueur vise, pose ou ouvre un panneau : la bulle lui laisse la place ; à peine affichée, elle reviendra */
  hush() {
    const g = this.g;
    this.compo(false);
    if (g.tip) {
      if (g.tip > 11) g.save.d[g.tipK] = 0; // à peine affichée : elle reviendra
      g.tip = 0;
      this.coach(null);
    }
  }
  coach(text, next) {
    const e = this.v.coach;
    this.v.cam.classList.remove('hint');
    this.v.turn.classList.remove('hint');
    if (!text) {
      e.hidden = true;
      return;
    }
    e.replaceChildren(h('p', null, text), next ? h('button', { class: 'txt', type: 'button', onclick: next }, 'Compris') : '');
    e.hidden = false;
  }
  /** gros plan et caméra de combat, présentés une seule fois ; le bouton du haut se signale en même temps */
  filmTip(done) {
    const v = this.v;
    v.coach.replaceChildren(
      h('p', null, 'Pince la carte pour voir de près. La caméra, en haut, filme le combat au ras du sol.'),
      h('button', { class: 'txt', type: 'button', onclick: () => this.g.toggleCombat() }, icon('film'), 'Filmer'),
      h('button', { class: 'btn x', type: 'button', 'aria-label': 'Fermer', onclick: done }, icon('close'))
    );
    v.coach.hidden = false;
    v.cam.classList.add('hint');
  }
  /** une seule fois, en portrait : la vue de côté, et le bouton qui y mène */
  landTip(done) {
    const v = this.v;
    v.coach.replaceChildren(
      h('p', null, 'Le jeu passe en paysage, même si la rotation de l’iPhone est verrouillée.'),
      h('button', { class: 'txt', type: 'button', onclick: () => (done(), this.g.turnScreen()) }, icon('turn'), 'Essayer'),
      h('button', { class: 'btn x', type: 'button', 'aria-label': 'Fermer', onclick: done }, icon('close'))
    );
    v.coach.hidden = false;
    v.turn.classList.add('hint');
  }
  /** mention brève au-dessus d'un point de la carte, réservée à ce qui demande une réaction */
  pop(x, y, z, txt, c = '') {
    const p = this.g.engine.toScreen(x, y, z);
    if (!p.on) return;
    const s = this.pool.find(q => q.t > 0.9);
    if (!s) return;
    s.t = 0;
    const e = s.e;
    e.textContent = txt;
    e.className = 'pop ' + c;
    e.style.display = '';
    e.style.left = p.x + 'px';
    e.style.top = p.y + 'px';
    e.style.animation = 'none';
    void e.offsetWidth;
    e.style.animation = '';
  }
  /** une même salve a fauché n hommes : annoncé une fois, le compte s'arrête avec elle */
  massacre(n) {
    this.kc = Math.max(n, this.kt > 0 ? this.kc : 0);
    this.kt = 2.2;
    this.ks = 0.35; // le temps que tombent les derniers
    this.v.comboN.textContent = this.kc;
    this.v.combo.className = 'combo on';
    return this.kc;
  }
  /** un homme de plus dans la salve en cours ; renvoie le compte, 0 hors salve */
  fell() {
    if (!(this.ks > 0)) return 0;
    this.v.comboN.textContent = ++this.kc;
    return this.kc;
  }
  tick(dt) {
    if (this.ks > 0) this.ks -= dt;
    if (this.askT > 0 && (this.askT -= dt) <= 0) {
      this.askB.classList.remove('ask');
      this.askB.querySelector('small').textContent = 'Vendre';
    }
    if (this.kt > 0 && (this.kt -= dt) <= 0) this.v.combo.classList.remove('on');
    if (this.gainT > 0) this.gainT -= dt;
    if (this.lostT > 0 && (this.lostT -= dt) <= 0) this.v.lost.classList.remove('on');
    for (const p of this.pool)
      if (p.t < 1) {
        p.t += dt;
        if (p.t >= 1) {
          p.e.style.display = 'none';
          p.t = 9;
        }
      }
  }
  arm(type) {
    for (const t in this.cards) this.cards[t].classList.toggle('sel', t === type);
    this.el.classList.toggle('placing', !!type);
    if (type) this.hush();
  }
  aim(id) {
    this.v.aim.hidden = !id;
    this.el.classList.toggle('aiming', !!id);
    if (!id) return;
    this.hush();
    this.aimN = ABILITIES[id].short;
    this.off = null;
    this.aimOff(false);
  }
  /**
   * Visée en cours. on : doigt revenu sur la barre des tours, relâcher annule ; doigt : posé sur la carte, la consigne s'efface pour ne rien cacher de la
   * route qu'elle recouvre.
   */
  aimOff(on, doigt = false) {
    if (this.off === on && this.doigt === doigt) return;
    this.off = on;
    this.doigt = doigt;
    this.el.classList.toggle('vise', doigt);
    this.v.aim.classList.toggle('off', on);
    this.v.aimT.textContent = on ? 'Relâche ici pour annuler' : `${this.aimN} : glisse pour viser, lâche pour frapper`;
  }
  okBar(show, name) {
    this.v.ok.hidden = !show;
    if (show) {
      this.v.toast.className = 'toast'; // « Choisis une case » : c’est fait
      this.v.okN.textContent = name;
      this.moveOk();
    }
  }
  moveOk() {
    const c = this.g.cell;
    if (!c) {
      this.v.ok.hidden = true;
      return;
    }
    const e = this.g.engine,
      p = e.toScreen(c.c, this.g.gy(c.c, c.r), c.r),
      { l, r } = e.insets,
      t = Math.max(...[this.v.res, this.v.under].map(q => ecran.box(q).bottom)), // mention « Pause » et barre du boss comprises, quand elles sont là
      w = this.v.ok.offsetWidth / 2 + 8,
      px = e.scaleAt(c.c, this.g.gy(c.c, c.r), c.r),
      // une bulle ouverte en bas repousse la barre vers le haut
      low = this.v.coach.hidden ? 1e9 : ecran.box(this.v.coach).top - this.v.ok.offsetHeight - 6,
      up = Math.min(low, p.y - Math.max(112, 44 + px * 1.3));
    this.v.ok.style.left = Math.max(l + w, Math.min(e.w - r - w, p.x)) + 'px';
    // au-dessus de la case, ou dessous s'il manque de place : jamais dessus, le doigt y revient pour confirmer
    this.v.ok.style.top = (up > t + 8 ? up : p.y + Math.max(46, px * 0.6)) + 'px';
  }

  // ------------------------------------------------ panneau de tour
  select(t) {
    this.t = t;
    const v = this.v;
    v.panel.hidden = !t;
    v.tray.classList.toggle('off', !!t);
    v.abil.classList.toggle('off', !!t);
    this.el.classList.toggle('pan', !!t);
    if (!t) return;
    this.hush();
    this.panel();
  }
  panel() {
    const t = this.t,
      T = TOWERS[t.type],
      w = this.w,
      g = this.g,
      name = t.level >= 4 ? T[t.branch].name : T.name,
      mk = branch => {
        const n = towerStats(t.type, t.level + 1, branch),
          cur = towerStats(t.type, t.level, t.branch),
          c = upgradeCost(t.type, t.level, branch),
          k = this.ratio(t);
        const D = branch ? T[branch] : null;
        return { n: scale(n, k), cur: t.s, c, D };
      };
    const head = h(
      'div',
      { class: 'ph' },
      pic('t', vignette(t.type, t.level >= 4 ? t.branch : t.level)),
      h(
        'div',
        { class: 'pn' },
        h('b', null, name),
        h(
          'div',
          { class: 'pl' },
          h(
            'span',
            { class: 'pips' },
            [1, 2, 3, 4].map(i => h('i', { class: i <= t.level ? 'on' : '' }))
          ),
          (this.rankE = h('span', { class: 'rk' })),
          (this.killE = h('small'))
        )
      ),
      h('button', { class: 'btn', type: 'button', 'aria-label': 'Fermer', onclick: () => g.disarm() }, icon('close'))
    );
    this.ups = [];
    let body,
      up = null; // à côté de « Cible » et « Vendre » en portrait, au-dessus en paysage : le panneau laisse voir la carte
    const row = r =>
      h(
        'div',
        { class: 'st' },
        h('small', null, r[0]),
        h('b', null, r[1] + (r[2] === null ? r[3] : '')),
        r[2] !== null && r[4] ? h('em', { class: r[4] > 0 ? 'up' : 'dn' }, r[2] + r[3]) : r[2] !== null ? h('em', { class: 'eq' }, r[3]) : null
      );
    if (t.level < 3) {
      new Image().src = pic('t', vignette(t.type, t.level + 1)).src; // prête quand le joueur améliore
      const u = mk();
      body = h('div', { class: 'sts' }, statRows(t.type, u.cur, u.n).map(row));
      up = this.upBtn('Améliorer', u.c, null);
    } else if (t.level === 3) {
      let born = performance.now(); // un appui de trop sur « Améliorer » ne doit pas choisir à la place du joueur
      body = h(
        'div',
        { class: 'brs' },
        ['A', 'B'].map(b => {
          const u = mk(b);
          const e = h(
            'button',
            {
              class: 'br',
              type: 'button',
              onclick: () => {
                const n = performance.now(),
                  early = n - born < 500;
                born = n;
                if (!early) g.upgrade(b);
              }
            },
            h('b', null, u.D.name),
            h('p', null, u.D.desc),
            h('span', { class: 'bp' }, h('span', { class: 'cc' }, icon('coin'), num(u.c)), pic('t', vignette(t.type, b)))
          );
          this.ups.push([e, u.c, b]);
          return e;
        })
      );
    } else body = h('div', { class: 'sts' }, statRows(t.type, t.s).map(row));
    const modes = MODE_ORDER.filter(
      m => (m !== 'air' || T.air) && (m !== 'cluster' || T.kind === 'arty' || T.kind === 'rocket' || T.mode === 'cluster')
    );
    this.modes = modes;
    const foot = h(
      'div',
      { class: 'pf' + (up ? ' tri' : '') },
      up,
      T.kind !== 'support' && T.kind !== 'aura'
        ? h(
            'button',
            {
              class: 'txt md',
              type: 'button',
              onclick: () => {
                const i = modes.indexOf(t.mode);
                t.mode = modes[(i + 1) % modes.length];
                t.scan = 0;
                this.modeE.textContent = MODES[t.mode];
                g.audio.ui('click', 0.4);
              }
            },
            icon('scope'),
            h('small', null, 'Cible'),
            (this.modeE = h('b', null, MODES[t.mode]))
          )
        : h('span', { class: 'grow' }),
      h(
        'button',
        { class: 'txt sl', type: 'button', onclick: e => this.askSell(e.currentTarget, t) },
        icon('sell'),
        (this.sellT = h('small', null, 'Vendre')),
        h('b', null, '+' + num(w.sellValue(t)))
      )
    );
    this.v.panel.replaceChildren(head, h('div', { class: 'pb' }, body), foot);
    this.el.style.setProperty('--low', this.v.panel.offsetHeight + 8 + 'px');
    this.lp = '';
    this.panelTick();
  }
  /** une tour de niveau 3 ou plus ne se vend pas d'un seul appui, ni de deux d'un trait : le premier demande confirmation, pendant 3 s */
  askSell(b, t) {
    const n = performance.now();
    if (t.level < 3) return this.g.sell();
    if (b.classList.contains('ask')) return n - this.askN > 350 ? this.g.sell() : undefined;
    this.askN = n;
    b.classList.add('ask');
    this.sellT.textContent = 'Confirmer';
    this.g.audio.ui('click', 0.5);
    this.askB = b;
    this.askT = 3;
  }
  /** crédits insuffisants : le bouton dit ce qui manque, le temps de le lire */
  short(branch) {
    const u = this.ups.find(q => q[2] === (branch || null));
    if (!u) return;
    const [b, c] = u,
      T = b.querySelector('b');
    clearTimeout(b.st);
    b.was = b.was || T.textContent;
    T.textContent = `Il manque ${plu(Math.ceil(c - this.w.money), 'crédit')}`;
    b.classList.add('miss');
    b.st = setTimeout(() => {
      T.textContent = b.was;
      b.classList.remove('miss');
    }, 1600);
  }
  /** rapport entre stats effectives et stats de base : sert à chiffrer honnêtement l'aperçu d'amélioration */
  ratio(t) {
    const b = towerStats(t.type, t.level, t.branch),
      s = t.s,
      r = k => (b[k] ? s[k] / b[k] : 1);
    return { dmg: r('dmg'), dps: r('dps'), range: r('range'), rate: r('rate'), splash: r('splash'), pow: b.dmg ? r('dmg') : r('dps') };
  }
  upBtn(label, c, b) {
    const e = h(
      'button',
      { class: 'upg', type: 'button', onclick: () => this.g.upgrade(b) },
      icon('up'),
      h('b', null, label),
      h('span', { class: 'cc' }, icon('coin'), num(c))
    );
    this.ups.push([e, c, b]);
    return e;
  }
  panelTick() {
    const t = this.t,
      k = `${t.rank}|${t.kills}|${this.w.money | 0}`;
    if (k === this.lp) return;
    this.lp = k;
    for (const [e, c] of this.ups) e.classList.toggle('poor', this.w.money < c);
    this.rankE.replaceChildren(...Array.from({ length: t.rank }, () => icon('up')));
    this.killE.textContent = t.kills ? plu(t.kills, 'éliminé') : '';
  }
}
function scale(s, k) {
  const o = { ...s };
  if (o.dmg) o.dmg *= k.pow;
  if (o.dps) o.dps *= k.pow;
  if (o.pulseDmg) o.pulseDmg *= k.pow;
  if (o.burn) o.burn *= k.pow;
  o.range *= k.range;
  if (o.rate) o.rate *= k.rate;
  if (o.splash) o.splash *= k.splash;
  return o;
}
