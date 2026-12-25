// Générateur déterministe de vagues : même niveau + même vague = même composition (l'aperçu est donc exact).
import { ENEMIES } from '../data/enemies.js';
import { rng } from './rng.js';

const GAP = {
  soldat: 0.42,
  eclaireur: 0.38,
  blinde: 1.0,
  medic: 0.9,
  commando: 0.7,
  jeep: 1.35,
  apc: 2.5,
  tank: 3.1,
  heavy: 4.2,
  repair: 2.8,
  jammer: 3.0,
  drone: 0.5,
  uav: 1.5,
  heli: 2.4
};
const MAXN = {
  soldat: 60,
  eclaireur: 48,
  blinde: 18,
  medic: 4,
  commando: 26,
  jeep: 24,
  apc: 14,
  tank: 16,
  heavy: 10,
  repair: 2,
  jammer: 2,
  drone: 30,
  uav: 16,
  heli: 10
};

/** première apparition d'un aéronef sur une carte : assez pour comprendre qu'il faut de l'antiaérien, jamais assez pour perdre sur le coup ;
    l'escadre grossit ensuite de 70 % de ce nombre par vague */
const SCOUT = { drone: 6, uav: 4, heli: 2 };

/** avancement dans la campagne, de 0 (première carte) à 29 (dernière) : échelle des budgets, des mines et des pouvoirs */
export const rankOf = level => ((Math.min(50, level.id) - 1) * 29) / 49;
export function budget(level, w) {
  const k = rankOf(level);
  return (8 + 4.4 * w + 0.34 * w * w) * (1 + 0.022 * k);
}
/** croissance des PV : douce au début, soutenue ensuite ; en mode sans fin elle s'emballe */
export function hpScale(level, w, diff) {
  const n = level.waves,
    a = Math.min(w, n),
    over = Math.max(0, w - n);
  return level.f * diff.hp * (1 + 0.085 * (a - 1) + 0.009 * (a - 1) ** 2) * Math.pow(1.13, over);
}
export function goldScale(level, w) {
  return 1 / (1 + 0.028 * (w - 1));
}

export function makeWave(level, w, nPaths) {
  const R = rng(level.seed * 1009 + w * 131),
    last = level.waves,
    over = w > last,
    B = budget(level, over ? last + (w - last) * 0.6 : w);
  const pool = level.pool.filter(([t, from]) => w >= from),
    groups = [];
  let boss = null,
    kind = 'normal';
  const add = (type, share, delay, opt = {}) => {
    const E = ENEMIES[type];
    let n = Math.max(1, Math.round((B * share) / E.w));
    n = Math.min(n, MAXN[type] || 99);
    const from = SCOUT[type] && pool.find(p => p[0] === type)?.[1];
    if (from > 1) n = Math.min(n, Math.round(SCOUT[type] * (1 + 0.7 * (w - from))));
    groups.push({ type, n, gap: GAP[type] * R.range(0.85, 1.15) * (n > 25 ? 0.75 : 1), delay, path: opt.path ?? -1 });
  };
  const fresh = pool.filter(([t, from]) => from === w && w > 1).map(p => p[0]);
  const main = pool.filter(([t]) => !['medic', 'repair', 'jammer'].includes(t)).map(p => p[0]),
    sup = pool.filter(([t]) => ['medic', 'repair', 'jammer'].includes(t)).map(p => p[0]);
  // un type inédit se montre toujours en petit nombre avant de venir en masse, même quand la vague a un autre thème
  const scout = () => {
    const n = fresh.filter(t => main.includes(t) && !groups.some(g => g.type === t)),
      a = n.find(t => ENEMIES[t].fly) || n[0];
    if (a) add(a, 0.16, 9);
    const m = fresh.find(t => sup.includes(t) && !groups.some(g => g.type === t));
    if (m) add(m, 0.1, 6);
  };
  // les types récents reviennent plus souvent
  const pick = () => {
    const k = main.map((t, i) => ({ t, p: 1 + i * 0.55 })),
      s = k.reduce((a, b) => a + b.p, 0);
    let r = R() * s;
    for (const o of k) if ((r -= o.p) <= 0) return o.t;
    return main[0];
  };
  if (w === last || (over && (w - last) % 5 === 0)) {
    if (level.boss) {
      kind = 'boss';
      const list =
        level.boss === 'omega'
          ? over
            ? ['boss_tank', 'boss_heli', 'boss_launcher', 'boss_train', 'boss_wing']
            : ['boss_tank', 'boss_wing', 'boss_train']
          : [level.boss];
      if (level.boss === 'omega' && !over) {
        add(pick(), 0.35, 0);
        add('tank', 0.3, 6);
        list.forEach((b, i) => groups.push({ type: b, n: 1, gap: 1, delay: 4 + i * 16, path: -1 }));
        boss = list[2];
      } else {
        boss = R.pick(list);
        groups.push({ type: boss, n: 1 + (over ? Math.floor((w - last) / 10) : 0), gap: 8, delay: 5, path: -1 });
        add(pick(), 0.4, 0);
        add(pick(), 0.3, 14);
      }
    } else {
      kind = 'assaut';
      add(pick(), 0.55, 0);
      add(pick(), 0.5, 5);
      add(pick(), 0.45, 11);
      if (sup.length) add(R.pick(sup), 0.1, 7);
    }
  } else if (level.id === 1 && w <= 2) add('soldat', 1, 0);
  else if (w > 3 && w % 5 === 0) {
    kind = 'essaim';
    const s = main.filter(t => ['soldat', 'eclaireur', 'drone', 'commando', 'jeep'].includes(t) && !fresh.includes(t));
    if (!s.length) s.push(main[0]);
    const a = R.pick(s);
    const o = s.filter(t => t !== a);
    add(a, 0.75, 0);
    add(R.pick(o.length ? o : s), 0.5, 7);
    scout();
  } else if (w > 4 && w % 4 === 3) {
    kind = 'blindes';
    const h = main.filter(t => ['jeep', 'apc', 'tank', 'heavy', 'blinde'].includes(t) && !fresh.includes(t));
    add(h.length ? h[h.length - 1] : pick(), 0.7, 0);
    add(pick(), 0.4, 4);
    if (sup.length) add(R.pick(sup), 0.12, 3);
    scout();
  } else {
    const a = fresh.length && !['medic', 'repair', 'jammer'].includes(fresh[0]) ? fresh[0] : pick();
    let b = pick();
    if (b === a) b = pick();
    const nw = fresh.includes(a); // un type inédit arrive d'abord en petit nombre, le gros de la vague est fait de types connus
    if (fresh.includes(b)) b = main.filter(t => t !== a && !fresh.includes(t)).pop() || b;
    if (a === b) add(a, 1, 0);
    else {
      add(a, nw ? 0.34 : 0.6, 0);
      add(b, nw ? 0.62 : 0.42, R.range(3, 6));
    }
    if (sup.length && R() < 0.55) add(fresh.find(f => sup.includes(f)) || R.pick(sup), 0.12, R.range(2, 5));
    scout();
  }
  if (kind === 'blindes' && groups.every(g => ['inf', 'air'].includes(ENEMIES[g.type].cls))) kind = 'normal'; // pas de « colonne blindée » sans véhicule
  const total = {};
  for (const g of groups) total[g.type] = (total[g.type] || 0) + g.n;
  const dur = Math.max(...groups.map(g => g.delay + g.n * g.gap));
  return { w, groups, boss, kind, total, dur, bonus: Math.round(30 + 7 * w) };
}
