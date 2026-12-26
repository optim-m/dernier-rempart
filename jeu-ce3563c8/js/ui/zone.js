// Ce que la vue d'ensemble doit montrer : routes, QG, cases d'où une tour peut servir, et la route avant l'entrée des ennemis.
const ROUTE = 0.62, // demi-largeur de route à garder visible
  UTILE = 1.95, // au-delà de cette distance à la route, une case ne sert presque jamais
  AVANT = 1.2, // cases de route à montrer au-dessus du bord haut : la tête de colonne arrive sous les yeux du joueur
  VENUE = 3; // cases de route avant chaque porte, montrées en entier en paysage et autant que possible écran debout

/**
 * Points à cadrer { pts: [x, y, z, ...], avant, portes, x0, x1, z0, z1 } ; high : hauteur du sol en un point.
 * avant : pour chaque route, ses deux bords tous les demi-pas de case en remontant depuis la porte ; portes : [x, z, dx, dz, ...] là où elles entrent.
 */
export function zone(map, high) {
  const pts = [],
    avant = [],
    portes = [],
    q = {},
    h = high || (() => 0),
    { W, H, hq } = map,
    add = (x, y, z) => pts.push(x, y, z);
  for (const p of map.paths) {
    p.at(p.seen, 0, q);
    portes.push(q.x, q.z, q.dx, q.dz);
    // une route née sur la carte (plage, tunnel) n'a rien avant sa porte
    if (p.back) {
      const A = [];
      for (let d = 0.5; d <= VENUE; d += 0.5) {
        p.at(p.seen - d, 0, q);
        A.push(q.x - q.dz * ROUTE * 0.8, 0, q.z + q.dx * ROUTE * 0.8, q.x + q.dz * ROUTE * 0.8, 0, q.z - q.dx * ROUTE * 0.8);
      }
      avant.push(A);
    }
    for (let s = 0; s < p.length; s += 0.3) {
      if (p.hid.some(t => s > t[0] + 0.3 && s < t[1] - 0.3)) continue;
      p.at(s, 0, q);
      if (q.x < 0 || q.x > W - 1 || q.z < -AVANT || q.z > H - 1) continue;
      add(q.x - q.dz * ROUTE, 0, q.z + q.dx * ROUTE);
      add(q.x + q.dz * ROUTE, 0, q.z - q.dx * ROUTE);
    }
  }
  for (let r = 0; r < H; r++)
    for (let c = 0; c < W; c++) {
      if (map.tile(c, r) !== 0 || map.roadDist(c, r) > UTILE) continue;
      const y = Math.max(0, h(c, r));
      for (const a of [-0.45, 0.45]) for (const b of [-0.45, 0.45]) add(c + a, y, r + b);
      add(c, y + 0.4, r); // la tour elle-même
    }
  for (const a of [-1, 1]) {
    add(hq.x + a, 0, hq.z + 0.9);
    add(hq.x + a, 1.1, hq.z - 0.3);
  }
  const m = (i, f) => pts.reduce((o, v, k) => (k % 3 === i ? f(o, v) : o), f === Math.min ? 1e9 : -1e9);
  return { pts, avant, portes, x0: m(0, Math.min), x1: m(0, Math.max), z0: m(2, Math.min), z1: m(2, Math.max) };
}
