// Générateur déterministe de vagues : même niveau + même vague = même composition (l'aperçu est donc exact).
// Une vague est d'abord une liste de groupes {type, n} (budget), puis un ordre de marche : des paquets qui entrent d'un bloc sur la route,
// groupes de combat de 6 à 10 hommes en formation, engins avec leur escorte à pied, escadrilles.
import { ENEMIES } from '../data/enemies.js';
import { rng } from './rng.js';

/** intervalle entre deux appareils d'une même escadrille ; au sol, c'est la longueur du paquet qui compte */
const GAP = { drone: 0.5, uav: 1.6, heli: 3.3 };
const MAXN = {
  soldat: 170,
  eclaireur: 120,
  blinde: 12,
  medic: 7,
  commando: 18,
  jeep: 18,
  truck: 9,
  apc: 11,
  tank: 12,
  heavy: 7,
  repair: 2,
  jammer: 2,
  drone: 30,
  uav: 16,
  heli: 10
};
const LINE = ['soldat', 'eclaireur'],
  ELITE = ['blinde', 'commando'],
  AID = ['medic', 'repair', 'jammer'];
/** hommes à pied autour d'un engin dans les assauts et les colonnes blindées */
const FOOT = { tank: 6, heavy: 8, apc: 4, jammer: 4, repair: 3 };
/** au moins autant de fantassins par vague quand le budget le permet */
const FILL = 80;
/** garde d'un boss terrestre */
const GUARD = 14;

/** première apparition d'un aéronef sur une carte : assez pour comprendre qu'il faut de l'antiaérien, jamais assez pour perdre sur le coup ;
    l'escadre grossit ensuite de 70 % de ce nombre par vague */
const SCOUT = { drone: 6, uav: 4, heli: 2 };

/** avancement dans la campagne, de 0 (première carte) à 29 (dernière) : échelle des budgets, des mines et des pouvoirs */
export const rankOf = level => ((Math.min(50, level.id) - 1) * 29) / 49;
/**
 * Masse : en avançant dans la campagne, la troupe de ligne vient plus nombreuse encore, chaque homme pesant d'autant moins
 * (PV et prime divisés par ce facteur, effectifs multipliés).
 */
export const mass = level => 1 + 0.02 * rankOf(level);
export const isLine = type => LINE.includes(type);
/** répit entre la fin d'une arrivée et la vague suivante (s) : de plus en plus court */
export const respite = level => 22 - 0.24 * rankOf(level);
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

// ------------------------------------------------------------ formations
/** demi-largeur de route qu'occupe un groupe de combat (cases) */
const WIDE = 0.53;
/**
 * Places de n hommes : [[retrait derrière la tête, décalage latéral]], en cases.
 * ligne : un à trois rangs de front ; colonne : une file de chaque côté de la route ; coin : pointe en avant ; tirailleurs : dispersés
 */
export function formation(kind, n, R) {
  const o = [],
    j = k => (R() - 0.5) * k,
    side = R() < 0.5 ? 1 : -1;
  if (kind === 'ligne') {
    const ranks = Math.max(1, Math.ceil(n / 5)),
      per = Math.ceil(n / ranks);
    for (let i = 0; i < n; i++) {
      const r = Math.floor(i / per),
        k = Math.min(per, n - r * per),
        sp = Math.min(0.27, (2 * WIDE) / Math.max(1, per - 0.5));
      o.push([r * 0.36 + j(0.07), ((i % per) - (k - 1) / 2) * sp + side * (r % 2 ? 0.25 : -0.25) * sp + j(0.05)]);
    }
  } else if (kind === 'colonne')
    for (let i = 0; i < n; i++) o.push([(i >> 1) * 0.33 + (i % 2) * 0.15 + j(0.06), (i % 2 ? side : -side) * (0.36 + j(0.12))]);
  else if (kind === 'coin') {
    for (let i = 0; i < n; i++) {
      const k = (i + 1) >> 1,
        q = k > 3 ? k - 3 : k; // au-delà de sept hommes, un second coin suit le premier
      o.push([(k > 3 ? 0.55 : 0) + q * 0.2 + j(0.05), (i % 2 ? side : -side) * q * 0.16 + j(0.04)]);
    }
  } else for (let i = 0; i < n; i++) o.push([Math.floor(i / 3) * 0.36 + j(0.16), ((i % 3) - 1) * 0.36 + j(0.2)]);
  const s = Math.min(...o.map(q => q[0]));
  return o.map(([d, l]) => [d - s, Math.max(-WIDE, Math.min(WIDE, l))]);
}
/** places de k hommes à pied autour d'un engin, par rapport à son centre : deux files sur les flancs, le reste en rangs derrière lui */
function escort(E, k, R) {
  const o = [],
    j = q => (R() - 0.5) * q,
    file = E.boss ? 0 : Math.min(Math.floor(E.len / 0.42), Math.ceil(k * 0.3)), // hommes par flanc
    step = file > 1 ? Math.min(0.62, (E.len - 0.3) / (file - 1)) : 0;
  for (let i = 0; i < file * 2; i++)
    o.push([-E.front + 0.35 + (i >> 1) * step + (i % 2) * 0.12 + j(0.12), (i % 2 ? 1 : -1) * Math.min(0.62, E.hw + 0.11 + 0.02 * R())]);
  const front = E.boss ? Math.floor(k * 0.4) : 0;
  for (let i = 0; i < front; i++) o.push([-E.front - 0.32 - Math.floor(i / 4) * 0.36 + j(0.08), ((i % 4) - 1.5) * 0.3 + j(0.06)]);
  for (let i = 0, n = Math.max(0, k - file * 2 - front); i < n; i++) {
    const row = Math.min(4, n - (i - (i % 4)));
    o.push([E.rear + 0.26 + Math.floor(i / 4) * 0.36 + j(0.08), ((i % 4) - (row - 1) / 2) * 0.29 + j(0.05)]);
  }
  return o.slice(0, k);
}
/** paquet d'un engin et des hommes qui marchent à son pas */
function convoy(s, men, R) {
  const E = ENEMIES[s.veh],
    m = [[s.veh, E.front, 0, -1]];
  escort(E, men.length, R).forEach((q, i) => m.push([men[i], E.front + q[0], q[1], 0]));
  const top = Math.min(0, ...m.map(q => q[1])); // le nez de l'engin, ou les hommes qui le précèdent
  for (const q of m) q[1] -= top;
  s.men = men;
  s.m = m;
  s.len = Math.max(m[0][1] + E.rear, ...m.map(q => q[1]));
  return s;
}
/** temps d'entrée (s) d'une vague sur chaque route au-delà duquel des groupes de combat se rangent autour des engins au lieu de les suivre */
const LONG = 18;
/** temps d'entrée maximal (s) des engins d'une vague ; ceux qu'on retire renforcent les autres (PV et prime, facteur tough) */
const COLUMN = 34;
const FORMS = { soldat: ['ligne', 'colonne', 'ligne', 'tirailleurs'], eclaireur: ['tirailleurs', 'coin'], commando: ['coin', 'colonne'] };

/**
 * Ordre de marche. Renvoie des paquets { at, path, n, air, len, m: [[type, retrait, décalage latéral, rang du chef ou -1]] } triés par heure d'entrée.
 * Chaque route n'accueille qu'un paquet à la fois : le suivant attend que la place soit libre.
 */
function march(groups, nPaths, R) {
  const packs = [],
    medics = groups.filter(g => g.type === 'medic').reduce((a, g) => a + g.n, 0),
    dense = groups.reduce((a, g) => a + (LINE.includes(g.type) ? g.n : 0), 0) > 90 * nPaths, // la foule avance en rangs serrés
    foot = [];
  for (const g of groups) {
    const E = ENEMIES[g.type],
      v = E.speed;
    if (g.type === 'medic' || g.type === 'escorte') continue;
    if (E.fly) {
      for (let i = 0; i < g.n; i++)
        packs.push({ at: g.delay + i * g.gap, lane: g.path >= 0 ? g.path : i % nPaths, air: true, len: 0, v, m: [[g.type, 0, null, -1]] });
      continue;
    }
    if (E.cls === 'inf') {
      // élites en petites équipes, chacune suivie de fusiliers ; les autres par groupes de 6 à 10
      const elite = ELITE.includes(g.type),
        aid = elite ? g.aid : 0;
      let left = g.n,
        more = aid,
        teams = elite ? Math.max(1, Math.ceil(g.n / 3)) : 0,
        at = g.delay;
      while (left > 0) {
        let k;
        if (elite) k = Math.ceil(left / teams);
        else {
          k = 6 + R.int(5);
          if (left - k < 5) k = left <= 11 ? left : left >> 1;
        }
        left -= k;
        const m = [];
        if (elite) {
          const f = Math.ceil(more / teams);
          teams--;
          more -= f;
          // les boucliers ouvrent la marche côte à côte ; les commandos vont en coin
          const p =
              g.type === 'blinde'
                ? Array.from({ length: k }, (_, i) => [Math.abs(i - (k - 1) / 2) * 0.08, (i - (k - 1) / 2) * 0.36])
                : formation('coin', k, R),
            d = Math.max(...p.map(q => q[0])) + 0.34;
          for (const q of p) m.push([g.type, q[0], q[1], -1]);
          if (f) for (const q of formation(R.pick(FORMS.soldat), f, R)) m.push(['soldat', q[0] + d, q[1], -1]);
        } else for (const q of formation(dense && R() < 0.7 ? 'ligne' : R.pick(FORMS[g.type]), k, R)) m.push([g.type, q[0], q[1], -1]);
        const s = { at, air: false, v, m, len: Math.max(...m.map(q => q[1])), lane: g.path, fill: g.fill };
        packs.push(s);
        foot.push(s);
        at += (s.len + 0.4) / v / nPaths;
      }
      continue;
    }
    // engins : un par paquet, avec son escorte
    let at = g.delay;
    for (let i = 0; i < g.n; i++) {
      const k = g.foot ? Math.floor(((i + 1) * g.foot) / g.n) - Math.floor((i * g.foot) / g.n) : 0,
        s = convoy({ at, air: false, v, lane: g.path, veh: g.type, boss: !!E.boss }, Array(k).fill('soldat'), R);
      packs.push(s);
      at += (s.len + 0.35) / v / nPaths;
    }
  }
  // trop de monde pour la largeur de la route : des groupes de ligne marchent autour des engins lents, au même pas
  const slow = packs.filter(p => p.veh && !p.boss && p.v < 0.7 && p.men.length < 8),
    line = foot.filter(s => s.m.every(q => q[0] === s.m[0][0] && LINE.includes(q[0])) && s.m[0][0] === 'soldat');
  let load = packs.reduce((a, p) => a + (p.air ? 0 : (p.len + 0.4) / p.v), 0) / nPaths;
  while (load > LONG && slow.length && line.length) {
    const s = line.pop(),
      p = slow.shift(),
      old = (p.len + 0.4) / p.v + (s.len + 0.4) / s.v;
    convoy(p, [...p.men, ...s.m.map(q => q[0])], R);
    packs.splice(packs.indexOf(s), 1);
    foot.splice(foot.indexOf(s), 1);
    load -= (old - (p.len + 0.4) / p.v) / nPaths;
    if (p.men.length < 8) slow.push(p);
  }
  // infirmiers : répartis au cœur des groupes de combat
  for (let i = 0; i < medics; i++) {
    const s = foot.length ? foot[Math.floor(((i + 0.5) * foot.length) / medics)] : null;
    if (s) s.m.push(['medic', s.len * 0.6 + 0.12, (R() - 0.5) * 0.3, -1]);
    else packs.push({ at: 1 + i * 2, air: false, v: ENEMIES.medic.speed, m: [['medic', 0, 0, -1]], len: 0, lane: -1 });
  }
  // piétaille de complément : ses groupes s'intercalent du début à la fin de la vague
  const fill = foot.filter(s => s.fill),
    end = Math.max(0, ...packs.filter(p => !p.fill && !p.boss).map(p => p.at));
  fill.forEach((s, i) => (s.at = 1.5 + (i * Math.max(end, fill.length * 1.5)) / fill.length));
  // un boss est trop large pour être doublé : sur une route unique, les engins passent devant lui
  const B = packs.find(p => p.boss);
  if (B && nPaths === 1) {
    const t = Math.max(B.at, 0.1);
    for (const p of packs) if (p.veh && !p.boss) p.at = Math.min(p.at, t - 0.05 + p.at * 0.001);
  }
  packs.forEach((p, i) => (p.i = i));
  packs.sort((a, b) => a.at - b.at || a.i - b.i);
  // répartition entre les routes : la première libre ; derrière un boss, les engins prennent une autre route
  const free = new Array(nPaths).fill(0),
    shut = new Array(nPaths).fill(false);
  for (const p of packs) {
    if (!p.air) {
      if (!(p.lane >= 0)) {
        let b = 0;
        for (let i = 1; i < nPaths; i++) {
          const x = free[i] + (p.veh && shut[i] ? 1e6 : 0),
            y = free[b] + (p.veh && shut[b] ? 1e6 : 0);
          if (x < y - 1e-9) b = i;
        }
        p.lane = b;
      }
      p.at = Math.max(p.at, free[p.lane]);
      free[p.lane] = p.at + (p.len + (p.veh ? 0.35 : 0.4)) / p.v;
      if (p.boss) shut[p.lane] = true;
    }
  }
  // des appareils ouvrent la vague : la troupe entre en même temps qu'eux, au lieu de laisser la route vide
  const seuil = Math.min(...packs.filter(p => !p.air).map(p => p.at));
  if (seuil > 0 && seuil < Infinity) for (const p of packs) if (!p.air) p.at -= seuil;
  packs.sort((a, b) => a.at - b.at || a.i - b.i);
  return packs.map(p => ({ at: +p.at.toFixed(3), path: p.lane, n: p.m.length, air: p.air, len: p.len, m: p.m }));
}

export function makeWave(level, w, nPaths) {
  const R = rng(level.seed * 1009 + w * 131),
    last = level.waves,
    over = w > last,
    B = budget(level, over ? last + (w - last) * 0.6 : w);
  const M = mass(level),
    lw = ENEMIES.soldat.w / M; // poids d'un fusilier dans le budget
  const pool = level.pool.filter(([t, from]) => w >= from),
    groups = [];
  let boss = null,
    kind = 'normal';
  const add = (type, share, delay) => {
    const E = ENEMIES[type],
      hard = kind === 'assaut' || kind === 'blindes' || kind === 'boss', // l'infanterie colle aux engins
      foot = hard ? FOOT[type] || 0 : (FOOT[type] || 0) >> 1,
      elite = ELITE.includes(type),
      line = LINE.includes(type);
    // une partie du budget paie les fusiliers qui accompagnent les élites et les engins
    let n = Math.max(1, Math.round((B * share * (elite ? 0.62 : 1)) / (line ? lw : E.w + foot * lw)));
    n = Math.min(n, Math.round((MAXN[type] || 99) * (line ? M : 1)));
    const from = SCOUT[type] && pool.find(p => p[0] === type)?.[1];
    if (from > 1) n = Math.min(n, Math.round(SCOUT[type] * (level.id < 10 ? 0.5 + 0.35 * (w - from) : 1 + 0.7 * (w - from))));
    const g = { type, n, gap: (GAP[type] || 0.4) * R.range(0.85, 1.15) * (n > 25 ? 0.75 : 1), delay, path: -1 };
    if (elite) g.aid = Math.round(Math.min(60 * M, Math.max(4 * Math.ceil(n / 3), (B * share * 0.38) / lw)));
    if (foot) g.foot = n * foot;
    groups.push(g);
  };
  const fresh = pool.filter(([t, from]) => from === w && w > 1).map(p => p[0]);
  const main = pool.filter(([t]) => !AID.includes(t)).map(p => p[0]),
    sup = pool.filter(([t]) => AID.includes(t)).map(p => p[0]);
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
  const lead = type => {
    const E = ENEMIES[type];
    return { type, n: 1, gap: 1, delay: 4, path: -1, ...(E.fly ? null : { foot: GUARD }) };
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
        list.forEach((b, i) => groups.push({ ...lead(b), delay: 4 + i * 16, path: 0 }));
        boss = list[2];
      } else {
        boss = R.pick(list);
        const n = 1 + (over ? Math.floor((w - last) / 10) : 0);
        groups.push({ ...lead(boss), n, gap: 8, delay: 5, ...(ENEMIES[boss].fly ? null : { foot: GUARD * n }) });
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
    const h = main.filter(t => ['jeep', 'truck', 'apc', 'tank', 'heavy', 'blinde'].includes(t) && !fresh.includes(t));
    add(h.length ? h[h.length - 1] : pick(), 0.7, 0);
    add(pick(), 0.4, 4);
    if (sup.length) add(R.pick(sup), 0.12, 3);
    scout();
  } else {
    const a = fresh.length && !AID.includes(fresh[0]) ? fresh[0] : pick();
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
  // la route n'accepte qu'un engin à la fois : au-delà d'un certain temps d'entrée, ils viennent moins nombreux mais mieux protégés
  const veh = groups.filter(g => ENEMIES[g.type].len && !ENEMIES[g.type].boss),
    long = veh.reduce((a, g) => a + (g.n * (ENEMIES[g.type].len + 0.4)) / ENEMIES[g.type].speed, 0) / nPaths,
    pool0 = veh.reduce((a, g) => a + g.n * ENEMIES[g.type].w, 0);
  let tough = 1;
  if (long > COLUMN) {
    for (const g of veh) g.n = Math.max(1, Math.round((g.n * COLUMN) / long));
    tough = Math.min(1.7, Math.max(1, pool0 / veh.reduce((a, g) => a + g.n * ENEMIES[g.type].w, 0)));
  }
  // aucune vague sans infanterie : des groupes de fusiliers complètent celles qui n'ont que des engins ou des aéronefs
  const inf = groups.reduce((a, g) => a + (ENEMIES[g.type].cls === 'inf' ? g.n : 0) + (g.aid || 0) + (g.foot || 0), 0),
    want = Math.round(Math.min(FILL * M, (B * 0.17) / lw));
  if (w > 1 && want - inf >= 6) groups.push({ type: 'soldat', n: want - inf, gap: 0.4, delay: 1.5, path: -1, fill: true });
  // fusiliers d'accompagnement : comptés à part pour que l'aperçu reste exact
  const men = groups.reduce((a, g) => a + (g.aid || 0) + (g.foot || 0), 0),
    packs = march(groups, nPaths, R);
  if (men) groups.push({ type: 'soldat', n: men, gap: 0.4, delay: 0, path: -1, with: true });
  const total = {};
  for (const g of groups) total[g.type] = (total[g.type] || 0) + g.n;
  const dur = Math.max(...packs.map(p => p.at));
  return { w, groups, packs, boss, kind, total, dur, tough, bonus: Math.round(30 + 7 * w) };
}
