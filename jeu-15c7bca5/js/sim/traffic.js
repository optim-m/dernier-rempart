// Circulation : les engins gardent leurs distances, l'infanterie s'écarte devant eux et contourne les tours ; rien ne se traverse.
// Déterministe, sans rendu. Champs exposés pour l'affichage, sur chaque ennemi : lat (décalage latéral, lissé), latV (sa vitesse),
// v (vitesse réelle), sq (groupe de combat), lead (engin escorté).
import { ROAD } from './map.js';
/** décalage latéral maximal d'un homme à pied : le bord de la route */
export const WALK = ROAD + 0.02;
/** quand il longe un engin, il peut mordre sur le bas-côté */
const VERGE = 0.86;
/** sur un pont ou une rampe de débarquement, le garde-corps l'en empêche */
const RAIL = 0.62;
/** entre les flancs d'une barge, et sur sa rampe (2,85 cases avec le pont), la troupe serre les rangs d'autant */
export const FLANC = 0.36;
export const SERRE = FLANC / WALK;
const BARGE = 2.85;
/** chacun son couloir le long d'un engin : écart au flanc, de 0 à LANE selon l'homme */
const LANE = 0.24;
/** marge entre deux engins, et entre un engin et un homme (son demi-gabarit compris) */
const GAP = 0.3,
  BODY = 0.1;
/** période du calcul (s) ; entre deux, les décalages glissent vers leur but */
const TICK = 0.1;
/** à découvert, avant d'être à portée des tours, tout le monde fonce, les plus lents aussi (cases/s), puis reprend son pas sur la dernière case et demie */
const RUN = 2.2,
  VIF = 1.4;
export const FREIN = 1.5;
/** facteur de vitesse de cette course, pour un ennemi d'allure ordinaire v */
export const fonce = v => Math.max(RUN, VIF / v);
/** au-delà de cette attente (s) devant un croisement, on passe quoi qu'il arrive : jamais d'embouteillage définitif */
const PATIENCE = 30;
/** le débouché de deux routes sur leur tronc commun commence à cette distance de lui */
const MERGE = 2.4;
/** les aéronefs, qui ne s'arrêtent pas, y prennent peu à peu leur distance, d'aussi loin que cela */
const FILE = 8;
/** demi-embase d'une tour et ses sacs de sable, un homme en plus */
const PAD = 0.64;
/** encombrement en vol, en cases : longueur, envergure, puis ce qui dépasse au-dessous et au-dessus de l'altitude */
export const WING = {
  drone: [0.36, 0.36, 0.05, 0.05],
  uav: [1.13, 1.82, 0.15, 0.24],
  heli: [2.5, 2.2, 0.3, 0.65],
  boss_heli: [4, 2.4, 0.35, 0.86],
  boss_wing: [2.1, 3.9, 0.19, 0.25]
};
/** écart de chaque côté de la ligne de vol : l'essaim occupe la largeur de la route, un gros porteur en tient presque l'axe */
export const COULOIR = { drone: 0.44, uav: 0.2, heli: 0.1 };
/** distance entre deux appareils qui se suivent */
export const ecart = (a, b) => (WING[a][0] + WING[b][0]) / 2 + 0.14;
const CELL = 0.5,
  X0 = -9,
  Z0 = -9,
  COLS = 58,
  ROWS = 64;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

/** réseau routier d'une carte : troncs communs et croisements entre ses routes (calculé une fois par carte) */
function network(map) {
  const P = map.paths,
    trunk = P.map(() => P.map(() => 0)),
    stem = P.map(() => P.map(() => 0)), // même chose au départ : une seule entrée pour deux routes qui se séparent ensuite
    entry = P.map((p, i) => i),
    cross = [];
  const at = (p, i) => [p.x[i], p.z[i]];
  P.forEach((p, a) =>
    P.forEach((q, b) => {
      if (b < a) return;
      if (a !== b) {
        // tronc commun : en remontant depuis le QG tant que les deux routes se confondent
        let s = 0;
        for (; s < Math.min(p.length, q.length); s += 0.1) {
          const [x, z] = at(p, Math.max(0, Math.round((p.length - s) / p.step))),
            [u, v] = at(q, Math.max(0, Math.round((q.length - s) / q.step)));
          if (Math.hypot(x - u, z - v) > 0.25) break;
        }
        trunk[a][b] = trunk[b][a] = s > 0.3 ? s : 0;
        for (s = 0; s < Math.min(p.length, q.length); s += 0.1) {
          const [x, z] = at(p, Math.round(s / p.step)),
            [u, v] = at(q, Math.round(s / q.step));
          if (Math.hypot(x - u, z - v) > 0.5) break;
        }
        if (s > 0.3) {
          stem[a][b] = stem[b][a] = s;
          entry[b] = entry[a];
        }
      }
      let last = -9;
      for (let i = 0; i < p.n; i += 2) {
        const s = i * p.step;
        if (a !== b && p.length - s < trunk[a][b] + 0.5) break;
        for (let j = a === b ? i + Math.ceil(2.5 / p.step) : 0; j < q.n; j += 2) {
          const dx = p.x[i] - q.x[j],
            dz = p.z[i] - q.z[j];
          if (dx * dx + dz * dz > 0.02 || Math.abs(p.dx[i] * q.dx[j] + p.dz[i] * q.dz[j]) > 0.85 || s - last < 0.8) continue;
          if (a !== b && (q.length - j * q.step < trunk[a][b] + 0.5 || s < stem[a][b] + 1.5)) continue;
          // demi-longueur de la zone de croisement : d'autant plus grande que les routes se coupent de biais
          const c = Math.abs(p.dx[i] * q.dx[j] + p.dz[i] * q.dz[j]);
          cross.push([a, s, b, j * q.step, (0.52 + 0.52 * c) / Math.sqrt(1 - c * c)]);
          last = s;
          break;
        }
      }
    })
  );
  return { trunk, stem, entry, cross };
}

export class Traffic {
  constructor(w) {
    this.w = w;
    this.net = w.map.net || (w.map.net = network(w.map));
    this.t = 0;
    this.stamp = -1;
    this.head = new Int32Array(COLS * ROWS);
    this.next = new Int32Array(512);
    this.V = [];
    this.A = [];
    // bas-côté praticable le long de chaque route, tous les quarts de case, sans les tours : [gauche, droite]
    this.edge = w.map.paths.map(p => {
      const n = Math.ceil(p.length / 0.25) + 2,
        E = [new Float32Array(n).fill(VERGE), new Float32Array(n).fill(VERGE)],
        q = { x: 0, z: 0, dx: 0, dz: 0 };
      for (let k = -1; k <= n; k++) {
        p.at(clamp(k * 0.25, 0, p.length), 0, q);
        let l = VERGE,
          r = VERGE;
        if (w.map.deck(q.x, q.z) !== null) l = r = RAIL;
        if (k * 0.25 < p.cale + BARGE) l = r = FLANC;
        for (const b of w.map.bridges) {
          const a = (b.rot * Math.PI) / 180,
            u = Math.cos(a),
            v = -Math.sin(a),
            dx = q.x - b.x,
            dz = q.z - b.z,
            m = dx * u + dz * v, // écart à l'axe de la travée : la route voisine d'un pont, elle, n'a pas de garde-corps
            c = q.dx * v - q.dz * u; // la route coupe parfois la travée de biais ou s'y courbe
          if (Math.abs(dx * v - dz * u) > b.len / 2 + 0.1 || Math.abs(m) > 0.72 || Math.abs(c) < 0.7) continue;
          const o = m / c;
          l = Math.min(l, RAIL + o);
          r = Math.min(r, RAIL - o);
        }
        for (let i = Math.max(0, k - 1); i <= Math.min(n - 1, k + 1); i++) {
          E[0][i] = Math.min(E[0][i], Math.max(0.3, l));
          E[1][i] = Math.min(E[1][i], Math.max(0.3, r));
        }
      }
      return E;
    });
    this.lim = this.edge.map(o => [o[0].slice(), o[1].slice()]);
  }
  /** largeur libre de chaque côté de la route, bas-côté compris, d'après les tours posées au bord : [gauche, droite] tous les quarts de case */
  walls() {
    const q = { x: 0, z: 0, dx: 0, dz: 0 };
    this.w.map.paths.forEach((p, k) => {
      const [L, R] = this.lim[k];
      for (let i = 0; i < L.length; i++) {
        L[i] = this.edge[k][0][i];
        R[i] = this.edge[k][1][i];
        p.at(i * 0.25, 0, q);
        for (const t of this.w.towers) {
          const dx = t.x - q.x,
            dz = t.z - q.z;
          if (dx > 1.4 || dx < -1.4 || dz > 1.4 || dz < -1.4) continue;
          const al = dx * q.dx + dz * q.dz,
            la = dz * q.dx - dx * q.dz;
          if (al > 0.78 || al < -0.78) continue;
          const S = la > 0 ? R : L;
          S[i] = Math.min(S[i], Math.max(0.3, Math.abs(la) - PAD));
        }
      }
    });
  }
  /** range les ennemis au sol dans une grille (listes chaînées) */
  bin() {
    const L = this.w.enemies,
      H = this.head;
    if (this.stamp === this.w.t && this.size === L.length) return;
    this.stamp = this.w.t;
    this.size = L.length;
    if (this.next.length < L.length) this.next = new Int32Array(L.length * 2);
    H.fill(-1);
    for (let i = L.length - 1; i >= 0; i--) {
      const e = L[i];
      if (e.dead || e.gone || e.E.fly || e.hid) continue;
      const c = this.cell(e.x, e.z);
      this.next[i] = H[c];
      H[c] = i;
    }
  }
  cell(x, z) {
    return clamp(((z - Z0) / CELL) | 0, 0, ROWS - 1) * COLS + clamp(((x - X0) / CELL) | 0, 0, COLS - 1);
  }
  /** poids des ennemis au sol à moins d'une case de e (mode « groupe ») ; calculé au plus une fois par instant */
  density(e) {
    const w = this.w;
    if (e._dt === w.t) return e._dn;
    this.bin();
    const L = w.enemies,
      c0 = clamp(((e.x - 1 - X0) / CELL) | 0, 0, COLS - 1),
      c1 = clamp(((e.x + 1 - X0) / CELL) | 0, 0, COLS - 1),
      r0 = clamp(((e.z - 1 - Z0) / CELL) | 0, 0, ROWS - 1),
      r1 = clamp(((e.z + 1 - Z0) / CELL) | 0, 0, ROWS - 1);
    let m = 0;
    for (let r = r0; r <= r1; r++)
      for (let c = c0; c <= c1; c++)
        for (let i = this.head[r * COLS + c]; i >= 0; i = this.next[i]) {
          const f = L[i],
            dx = f.x - e.x,
            dz = f.z - e.z;
          if (!f.dead && dx < 1 && dx > -1 && dz < 1 && dz > -1) m += f.E.w;
        }
    e._dt = w.t;
    e._dn = m;
    return m;
  }

  /** vitesse réelle d'un ennemi à ce pas ; v : celle que permettent les ralentissements */
  pace(e, v, dt) {
    const reste = this.w.approche(e);
    if (reste > 0) v *= 1 + (fonce(e.speed) - 1) * Math.min(1, reste / FREIN);
    else if (e.hid && this.w.terre) v *= 2; // plus personne au jour : hors de vue comme de portée, ils pressent le pas
    if (e.E.fly) return Math.min(v, e.hold); // il ralentit, mais ne s'arrête jamais en l'air (voir flyers)
    this.slide(e, dt);
    const g = e.lead;
    if (g) {
      if (g.dead || g.gone) e.lead = null;
      else return Math.max(0, Math.min(v * 1.3, (g.v || 0) + (g.s - e.ds - e.s) * 1.6, e.hold)); // au pas de l'engin
    }
    if (e.hold < v) {
      if (e.E.cls === 'inf') e.lag = Math.min(1.5, e.lag + (v - e.hold) * dt);
      return e.hold;
    }
    if (e.lag > 0) {
      e.lag -= v * 0.14 * dt;
      return v * 1.14;
    }
    return v;
  }
  /** glissement latéral, amorti : il part et s'arrête en douceur */
  slide(e, dt) {
    const d = e.latT - e.lat;
    if (!e.latV && d < 1e-3 && d > -1e-3) return;
    const want = clamp(d * 5, -e.rate, e.rate),
      a = 5 * dt;
    e.latV += clamp(want - e.latV, -a, a);
    e.lat += e.latV * dt;
    if (Math.abs(d) < 0.004 && Math.abs(e.latV) < 0.03) {
      e.lat = e.latT;
      e.latV = 0;
    }
  }

  step(dt) {
    this.t -= dt;
    if (this.t > 0) return;
    this.t += TICK;
    const L = this.w.enemies,
      V = this.V;
    V.length = 0;
    for (const e of L) if (!e.dead && !e.gone && e.E.len) V.push(e);
    this.vehicles(V);
    this.flyers(L);
    this.bin();
    for (let i = 0; i < L.length; i++) {
      const e = L[i];
      if (e.dead || e.gone || e.E.fly || e.E.len) continue;
      this.man(e, i, V);
    }
  }
  /**
   * Aéronefs : sur la même ligne, ou avant de se rejoindre sur un tronc commun, celui qui suit garde sa distance et ne va jamais plus vite que celui qu'il
   * talonne : les ailes ne se croisent pas. Un drone est assez bas pour passer sous les autres sans attendre ; là où deux lignes se coupent, l'une passe
   * au-dessus de l'autre (hauteurs, map.js).
   */
  flyers(L) {
    const A = this.A;
    A.length = 0;
    for (const e of L) if (e.E.fly && !e.dead && !e.gone) A.push(e);
    for (const e of A) {
      const we = WING[e.type];
      e.hold = Infinity;
      for (const f of A) {
        const d = f === e ? null : this.ahead(e, f, FILE),
          need = ecart(e.type, f.type);
        if (d === null || d < 0 || d > need + 1.2 || (d === 0 && f.id > e.id)) continue;
        const wf = WING[f.type];
        if (e.alt + we[3] < f.alt - wf[2] || f.alt + wf[3] < e.alt - we[2]) continue; // il vole plus haut ou plus bas
        if (Math.abs(f.lat - e.lat) > (we[1] + wf[1]) * 0.52 && f.dx * e.dx + f.dz * e.dz > 0.7) continue; // il passe à côté
        const loin = f.path === e.path || this.net.stem[e.path][f.path] ? 0 : Math.max(0, e.prog - this.net.trunk[e.path][f.path]) / FILE,
          al = Math.min(d, Math.hypot(f.x - e.x, f.z - e.z)) + need * loin, // dans un virage serré, c'est à vol d'oiseau que les pales se touchent
          vf = f.v || f.speed * 0.3; // sonné, il ne fige pas ceux qui le suivent
        if (al < need + 0.7) e.hold = Math.min(e.hold, Math.max(vf + (al - need) * 1.7, Math.min(e.speed * 0.3, al < need * 0.7 ? vf * 0.8 : vf)));
      }
    }
  }
  /** avance d'un engin f sur a le long de la route qu'ils partagent (ou vont partager), sinon null */
  ahead(a, f, zone = MERGE) {
    if (f.path === a.path) return f.s - a.s;
    const S = this.net.stem[a.path][f.path];
    if (S && a.s < S + 0.6 && f.s < S + 1.6) return f.s - a.s;
    const T = this.net.trunk[a.path][f.path];
    if (!T || a.prog > T + zone || f.prog > T + zone) return null;
    // celui qu'on a déjà fait attendre au débouché passe avant celui qui arrive : sinon une colonne peut barrer l'autre pendant des minutes
    const d = a.prog - f.prog,
      k = d + f.due - a.due;
    return k > 0 ? Math.max(d, 1e-3) : k && -1;
  }
  vehicles(V) {
    const { cross, trunk } = this.net,
      now = this.w.t;
    for (const a of V) {
      let room = Infinity,
        head = null;
      a.hold = Infinity;
      a.latT = a.home;
      a.rate = 0.3;
      for (const f of V) {
        if (f === a) continue;
        const d = this.ahead(a, f);
        if (d === null || d < 0 || (d === 0 && f.id > a.id)) continue;
        const need = a.E.front + f.E.rear + GAP;
        if (d < room) {
          room = d;
          head = f;
        }
        // celui qui suit règle son pas sur celui qui précède ; trop près, il lève le pied
        if (d < need + 0.7) a.hold = Math.min(a.hold, Math.max(0, (f.v ?? f.speed) + (d - need) * 1.7));
      }
      if (a.hold < 0.05 && head && head.path !== a.path && a.prog < trunk[a.path][head.path] + MERGE) {
        a.late += TICK;
        if (a.late > 1) a.due = Math.min(0.75, 0.23 + a.late * 0.02);
      }
      if (!cross.length || a.pass > now) continue;
      // croisement : une route à la fois ; ceux qui attendent depuis le plus longtemps passent les premiers, puis chacun son tour
      let stop = Infinity,
        near = false,
        full = false;
      for (const c of cross)
        for (let k = 0; k < 4; k += 2) {
          if (c[k] !== a.path) continue;
          const d = c[k + 1] - a.s - a.E.front - c[4]; // du nez de l'engin à la zone
          if (d < -0.12 || d > 1) continue; // déjà engagé, ou encore loin
          near = true;
          // carrefour dégagé : on ne s'y engage que si l'on peut en sortir
          if (head && (head.v ?? head.speed) < 0.12 && a.s + room - head.E.rear < c[k + 1] + c[4] + a.E.len + GAP) {
            stop = Math.min(stop, d);
            full = true;
          }
          // route qui se recoupe : on n'entre dans la boucle que s'il y reste de la place, sinon la colonne se mord la queue
          if (!k && c[2] === a.path) {
            let used = 0;
            for (const f of V) if (f.path === a.path && f.s > a.s && f.s < c[3]) used += f.E.len + GAP;
            if (used && used + a.E.len > c[3] - c[1] - 2 * c[4]) {
              stop = Math.min(stop, d);
              full = true;
              a.wait = 0; // et ceux qui en sortent passent d'abord
            }
          }
          const o = (k + 2) % 4;
          for (const f of V) {
            if (f === a || f.path !== c[o]) continue;
            const e = c[o + 1] - f.s - f.E.front - c[4];
            if (e < -0.12) {
              if (c[o + 1] - f.s > -f.E.rear - c[4]) stop = Math.min(stop, d); // la zone est occupée
            } else if (e < 0.6 && !(f.pass > now) && (f.wait > a.wait || (f.wait === a.wait && (e < d - 0.1 || (e < d + 0.1 && f.id < a.id)))))
              stop = Math.min(stop, d);
          }
        }
      if (stop < 9) {
        a.hold = Math.min(a.hold, Math.max(0, stop * 1.6));
        a.idle = stop < 0.25 && !full;
        if (a.wait > PATIENCE) {
          a.wait = 0;
          a.pass = now + 5;
        }
      } else if (!near) a.wait = 0; // son tour d'attente compte jusqu'à ce qu'il soit engagé
    }
    for (const a of V)
      if (a.idle) {
        a.wait += TICK;
        a.idle = false;
      }
  }
  /** un homme : sa place dans le rang, moins les tours, les engins et ceux qui marchent devant lui */
  man(e, i, V) {
    const L = this.w.enemies,
      q = clamp(e.s / 0.25, 0, this.lim[e.path][0].length - 2),
      k = q | 0,
      S = this.lim[e.path],
      sway = 0.03 * Math.sin(this.w.t * 0.8 + e.seed * 40);
    // mur le plus proche entre ici et le pas suivant : il s'écarte avant d'y être
    const wl = Math.min(S[0][k], S[0][k + 1]),
      wr = Math.min(S[1][k], S[1][k + 1]),
      lo = -Math.min(wl, WALK),
      hi = Math.min(wr, WALK),
      B = this.edge[e.path],
      lane = LANE * ((e.id * 0.618) % 1), // son couloir quand il longe un engin
      barge = e.s < this.w.map.paths[e.path].cale + BARGE;
    let want = clamp(barge ? e.home * SERRE : e.home, lo, hi) + sway,
      rate = 0.5,
      hold = Infinity,
      by = null,
      best = 1e9;
    for (const f of V) {
      const E = f.E,
        dx = e.x - f.x,
        dz = e.z - f.z,
        reach = E.len * 0.6 + 1.6;
      if (dx > reach || dx < -reach || dz > reach || dz < -reach) continue;
      const al = dx * f.dx + dz * f.dz,
        la = dz * f.dx - dx * f.dz,
        c = e.dx * f.dx + e.dz * f.dz,
        ve = e.v ?? e.speed,
        vf = f.v ?? f.speed;
      if (c < 0.4) {
        // routes qui se croisent : l'homme laisse passer l'engin, sans attendre plus que raison
        const H = E.hw + 0.32;
        if (al < E.front + 0.35 && al > -E.rear - 0.12 && la < H && la > -H && e.pass < this.w.t) {
          const inside = Math.abs(la) < E.hw && al < E.front && al > -E.rear;
          if (!inside && (f.x - e.x) * e.dx + (f.z - e.z) * e.dz > 0) {
            hold = 0;
            e.wait += TICK;
            if (e.wait > 2.5) {
              e.wait = 0;
              e.pass = this.w.t + 2;
            }
          }
        }
        continue;
      }
      // zone surveillée : d'autant plus longue que l'un rattrape l'autre
      if (al > E.front + 0.35 + Math.max(0, vf - ve) * 1.3 || al < -E.rear - 0.3 - Math.max(0, ve - vf) * 1.3) continue;
      const H = (E.hw + BODY) / c,
        mid = e.lat - la / c, // axe de l'engin, dans le repère latéral de l'homme
        room = q => (q > 0 ? wr - mid : wl + mid) >= H; // une tour ne ferme pas ce côté-là
      const gap = al > E.front ? al - E.front : al < -E.rear ? -E.rear - al : 0;
      if (e.by !== f || !e.side) {
        // de quel côté passer : celui où il se trouve déjà, sauf s'il n'y a pas la place
        if (gap < best || e.by !== f) {
          let side = Math.abs(la) > 0.08 ? Math.sign(la) : e.home > mid + 0.05 ? 1 : e.home < mid - 0.05 ? -1 : e.seed < 0.5 ? 1 : -1;
          if (!room(side) && room(-side)) side = -side;
          if (gap < best) {
            e.side = side;
            by = f;
          }
        }
      } else if (gap < best) {
        by = f;
        if (gap > 0.1 && !room(e.side) && room(-e.side)) e.side = -e.side; // pas encore à sa hauteur : il passe par le côté libre
      }
      if (gap < best) best = gap;
      const side = by === f ? e.side : Math.sign(la) || 1,
        out = side > 0 ? wr : wl,
        edge = clamp(mid + side * H, -B[0][k], B[1][k]),
        far = clamp(mid + side * (H + lane), -out, out);
      // entre les flancs d'une barge, l'escorte reste derrière son engin
      if (!(barge && f === e.lead) && (side > 0 ? want < edge : want > edge)) want = side > 0 ? Math.max(edge, far) : Math.min(edge, far);
      if (Math.abs(la) < E.hw + BODY - 0.02) {
        rate = Math.max(rate, gap < 0.12 ? 1.7 : 1);
        // pas encore dégagé et juste derrière : il attend d'être sur le côté pour doubler
        if (al < -E.rear && gap < 0.22) hold = Math.min(hold, Math.max(0, vf * (0.4 + gap * 2.6)));
      }
    }
    e.by = by;
    if (!by) e.side = 0;
    // celui qui marche juste devant : on ralentit un peu et on s'écarte, sans jamais s'arrêter
    if (hold > 0) {
      const v = e.speed * (1 - e.sl),
        near = by ? 0.32 : 0.23, // le long d'un engin, les files s'étirent
        rad = by ? 0.2 : 0.16,
        ax = e.x + e.dx * near * 0.45,
        az = e.z + e.dz * near * 0.45,
        c0 = clamp(((ax - rad - X0) / CELL) | 0, 0, COLS - 1),
        c1 = clamp(((ax + rad - X0) / CELL) | 0, 0, COLS - 1),
        r0 = clamp(((az - rad - Z0) / CELL) | 0, 0, ROWS - 1),
        r1 = clamp(((az + rad - Z0) / CELL) | 0, 0, ROWS - 1);
      if (!e.hid)
        for (let r = r0; r <= r1; r++)
          for (let c = c0; c <= c1; c++)
            for (let j = this.head[r * COLS + c]; j >= 0; j = this.next[j]) {
              if (j === i) continue;
              const f = L[j];
              if (f.dead || f.E.len) continue;
              const dx = f.x - e.x,
                dz = f.z - e.z,
                al = dx * e.dx + dz * e.dz;
              if (al < 0 || al > near || (al < 0.02 && f.id > e.id)) continue;
              const la = dz * e.dx - dx * e.dz;
              if (la > 0.13 || la < -0.13) continue;
              hold = Math.min(hold, v * 0.72);
              if (!by) want = clamp(want - (la >= 0 ? 0.07 : -0.07), lo, hi);
              else if (la * e.side < 0.02)
                want = clamp(want + e.side * 0.08, -Math.min(B[0][k], Math.max(wl, 0.6)), Math.min(B[1][k], Math.max(wr, 0.6))); // vers l'extérieur seulement
            }
    }
    e.hold = hold;
    e.rate = rate;
    e.latT = want;
  }
}
