// Tableau de bord en jeu : ressources, vagues, barre de construction, panneau de tour, pouvoirs, messages.
import { h, icon, num, dec, pic } from './dom.js';
import { TOWERS, TRAPS, TOWER_ORDER, TRAP_ORDER, MODES, MODE_ORDER, towerStats, upgradeCost } from '../data/towers.js';
import { ENEMIES } from '../data/enemies.js';
import { ABILITIES, ABILITY_ORDER } from '../data/tech.js';

const KINDN = { essaim: 'Essaim', blindes: 'Colonne blindée', assaut: 'Assaut massif', boss: 'Boss' };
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
    v.speed = h('button', { class: 'btn spd', type: 'button', 'aria-label': 'Vitesse du jeu', onclick: () => g.cycleSpeed() });
    v.call = h(
      'button',
      { class: 'call', type: 'button', onclick: () => g.callWave() },
      (v.callL = h('span', { class: 'cl' })),
      (v.callE = h('span', { class: 'ce' })),
      (v.callB = h('span', { class: 'cb' }))
    );
    v.boss = h('div', { class: 'boss', hidden: true }, (v.bossN = h('span')), h('span', { class: 'bb' }, (v.bossB = h('i'))));
    v.top = h(
      'div',
      { class: 'top' },
      h(
        'div',
        { class: 'res' },
        (v.lw = h('span', { class: 'r lives', title: 'Structure du QG' }, icon('shield'), v.lives)),
        (v.mw = h('span', { class: 'r money', title: 'Crédits' }, icon('coin'), v.money))
      ),
      h('div', { class: 'wv' }, h('small', null, 'Vague'), v.wave, h('span', { class: 'wb' }, v.wbar)),
      (v.ctl = h(
        'div',
        { class: 'ctl' },
        v.speed,
        btn('', 'pause', 'Pause', () => g.pause())
      )),
      h('div', { class: 'under' }, v.call, v.boss)
    );
    v.abil = h('div', { class: 'abil' });
    v.tray = h('div', { class: 'tray' });
    v.panel = h('div', { class: 'panel', hidden: true });
    v.toast = h('div', { class: 'toast', role: 'status' });
    v.banner = h('div', { class: 'banner' });
    v.pops = h('div', { class: 'pops' });
    v.combo = h('div', { class: 'combo' }, (v.comboN = h('b')), (v.comboT = h('span')));
    v.info = h('div', { class: 'infoc', hidden: true });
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
      h('button', { class: 'txt', type: 'button', onclick: () => g.disarm() }, 'Annuler')
    );
    v.coach = h('div', { class: 'coach', hidden: true });
    this.el = h(
      'div',
      { class: 'hud', hidden: true },
      v.pops,
      h('div', { class: 'stack' }, v.top, v.info, v.coach),
      v.combo, // sous tout ce qui s'empile en haut
      v.banner,
      v.abil,
      h('div', { class: 'dock' }, v.aim, v.tray, v.panel),
      v.ok,
      v.toast
    );
    for (let i = 0; i < 26; i++) {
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
    v.toast.className = 'toast';
    v.combo.className = 'combo';
    this.kc = this.kt = 0;
    v.banner.className = 'banner';
    this.select(null);
    this.el.hidden = false;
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
    this.v.speed.classList.toggle('on', s > 1);
  }
  update() {
    const w = this.w;
    if (!w) return;
    const v = this.v,
      m = Math.floor(w.money);
    this.set('lives', w.lives, x => {
      v.lives.textContent = x;
      v.lw.classList.toggle('low', x <= w.maxLives * 0.35);
      if (this.hadL !== undefined && x < this.hadL) this.pulse(v.lw, 'hit');
      this.hadL = x;
    });
    this.set('money', m, x => {
      v.money.textContent = num(x);
    });
    this.set('wave', w.wave, x => {
      v.wave.textContent = w.endless ? `${x}` : `${x}/${w.lastWave}`;
    });
    const W = w.cur;
    let pr = 0;
    if (W) {
      let left = w.spawn.reduce((a, s) => a + s.left, 0),
        tot = W.groups.reduce((a, s) => a + s.n, 0);
      pr = 1 - (left + Math.min(left + w.enemies.length, tot) * 0.0 + w.enemies.length) / Math.max(1, tot);
    }
    this.set('pr', Math.round(Math.max(0, Math.min(1, pr)) * 50), x => {
      v.wbar.style.transform = `scaleX(${x / 50})`;
    });
    this.set('afford', m, x => {
      for (const t in this.cards) this.cards[t].classList.toggle('poor', (TOWERS[t] || TRAPS[t]).cost > x);
    });
    const cc = w.canCall();
    this.set('call', cc ? w.wave + 1 : 0, n => {
      v.call.hidden = !n;
      if (n) this.callInfo(n);
    });
    if (cc) {
      const cd = w.countdown,
        b = w.callBonus();
      this.set('cdt', cd > 0 ? Math.ceil(cd) : 0, x => {
        v.callL.replaceChildren(
          h('b', null, w.wave === 0 ? 'Lancer l’assaut' : `Vague ${w.wave + 1}`),
          h('small', null, x ? (w.autoWave ? `dans ${x} s` : 'à ton signal') : 'touche pour démarrer')
        );
      });
      this.set('cbn', b, x => {
        v.callB.replaceChildren(...(x ? [h('small', null, 'bonus'), h('b', null, '+' + x)] : [icon('play')]));
      });
      v.call.style.setProperty('--p', cd > 0 ? (cd / 22).toFixed(3) : 1);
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
      if (c > 0) this.ab[a].style.setProperty('--p', (c / k).toFixed(3));
      this.ab[a].classList.toggle('sel', this.g.abil === a);
    }
    let B = null;
    for (const e of w.enemies) if (e.E.boss && !e.dead && (!B || e.max > B.max)) B = e;
    this.set('boss', B ? B.type : '', x => {
      v.boss.hidden = !x;
      if (x) v.bossN.textContent = ENEMIES[x].name;
    });
    if (B)
      this.set('bhp', Math.round((B.hp / B.max) * 200), x => {
        v.bossB.style.transform = `scaleX(${x / 200})`;
      });
    if (this.t) this.panelTick();
    if (!v.ok.hidden) this.moveOk();
  }
  callInfo(n) {
    const W = this.w.preview(n),
      L = Object.entries(W.total).sort((a, b) => ENEMIES[b[0]].w - ENEMIES[a[0]].w);
    this.v.callE.replaceChildren(
      ...L.slice(0, 4).map(([t, k]) => h('span', { class: ENEMIES[t].boss ? 'b' : '' }, pic('e', t, ENEMIES[t].name), h('small', null, k)))
    );
    this.last.cdt = this.last.cbn = -1;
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
  waveBanner(W, final) {
    const e = this.v.banner,
      k = W.kind === 'boss' ? `Boss : ${ENEMIES[W.boss].name}` : final ? 'Dernière vague' : KINDN[W.kind] || '';
    e.replaceChildren(h('b', null, `Vague ${W.w}`), k ? h('span', null, k) : '');
    e.className = 'banner' + (W.kind === 'boss' || W.kind === 'assaut' ? ' hot' : '');
    void e.offsetWidth;
    e.classList.add('show');
  }
  enemyCard(t) {
    const E = ENEMIES[t],
      e = this.v.info;
    e.replaceChildren(
      pic('e', t, ''),
      h('div', null, h('small', null, 'Nouvelle menace'), h('b', null, E.name), h('p', null, E.desc)),
      h(
        'button',
        {
          class: 'btn x',
          type: 'button',
          'aria-label': 'Fermer',
          onclick: () => {
            e.hidden = true;
          }
        },
        icon('close')
      )
    );
    e.hidden = false;
    clearTimeout(this.it);
    this.it = setTimeout(() => {
      e.hidden = true;
    }, 6500);
  }
  coach(text, next) {
    const e = this.v.coach;
    if (!text) {
      e.hidden = true;
      return;
    }
    e.replaceChildren(h('p', null, text), next ? h('button', { class: 'txt', type: 'button', onclick: next }, 'Compris') : '');
    e.hidden = false;
  }
  /** « +12 » flottant au-dessus d'un point de la carte */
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
  /** série d'éliminations rapprochées : compteur à droite, qui grossit avec la série */
  streak(n = 1) {
    this.kc = (this.kt > 0 ? this.kc : 0) + n;
    this.kt = 0.8;
    if (this.kc < 5) return;
    const c = this.kc,
      v = this.v,
      lv = c >= 40 ? 3 : c >= 20 ? 2 : c >= 10 ? 1 : 0;
    v.comboN.textContent = c;
    v.comboT.textContent = ['éliminations', 'Carnage', 'Massacre', 'Annihilation'][lv];
    v.combo.className = 'combo on c' + lv;
    this.pulse(v.comboN, 'hit');
  }
  tick(dt) {
    if (this.kt > 0 && (this.kt -= dt) <= 0) this.v.combo.classList.remove('on');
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
  }
  aim(id) {
    this.v.aim.hidden = !id;
    if (id) this.v.aimT.textContent = `${ABILITIES[id].name} : touche la zone à frapper`;
  }
  okBar(show, name) {
    this.v.ok.hidden = !show;
    if (show) {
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
      { t, l, r } = e.insets,
      w = this.v.ok.offsetWidth / 2 + 8,
      up = p.y - 112;
    this.v.ok.style.left = Math.max(l + w, Math.min(e.w - r - w, p.x)) + 'px';
    // au-dessus de la case, ou dessous s'il manque de place : jamais dessus, le doigt y revient pour confirmer
    this.v.ok.style.top = (up > t + 8 ? up : p.y + 46) + 'px';
  }

  // ------------------------------------------------ panneau de tour
  select(t) {
    this.t = t;
    const v = this.v;
    v.panel.hidden = !t;
    v.tray.classList.toggle('off', !!t);
    v.abil.classList.toggle('off', !!t);
    if (t) this.panel();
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
      pic('t', t.type),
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
    let body;
    const row = r =>
      h(
        'div',
        { class: 'st' },
        h('small', null, r[0]),
        h('b', null, r[1] + (r[2] === null ? r[3] : '')),
        r[2] !== null && r[4] ? h('em', { class: r[4] > 0 ? 'up' : 'dn' }, r[2] + r[3]) : r[2] !== null ? h('em', { class: 'eq' }, r[3]) : null
      );
    if (t.level < 3) {
      const u = mk();
      body = [h('div', { class: 'sts' }, statRows(t.type, u.cur, u.n).map(row)), this.upBtn('Améliorer', u.c, null)];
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
            h('span', { class: 'cc' }, icon('coin'), num(u.c))
          );
          this.ups.push([e, u.c]);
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
      { class: 'pf' },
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
        { class: 'txt sl', type: 'button', onclick: () => g.sell() },
        icon('sell'),
        h('small', null, 'Vendre'),
        h('b', null, '+' + num(w.sellValue(t)))
      )
    );
    this.v.panel.replaceChildren(head, h('div', { class: 'pb' }, body), foot);
    this.lp = '';
    this.panelTick();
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
    this.ups.push([e, c]);
    return e;
  }
  panelTick() {
    const t = this.t,
      k = `${t.rank}|${t.kills}|${this.w.money | 0}`;
    if (k === this.lp) return;
    this.lp = k;
    for (const [e, c] of this.ups) e.classList.toggle('poor', this.w.money < c);
    this.rankE.replaceChildren(...Array.from({ length: t.rank }, () => icon('up')));
    this.killE.textContent = t.kills ? `${num(t.kills)} éliminés` : '';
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
