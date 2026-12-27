// Quelle tour le doigt touche-t-il ? Celle dont le corps, du socle au sommet, passe le plus près de lui à l'écran.

/** rayon de toucher au moins aussi large qu'un doigt (points), et part de la case de près */
export const RAYON = 26,
  PART = 0.62;

/** distance du point (x, y) au segment (a, b) */
export const ecart = (x, y, a, b) => {
  const vx = b.x - a.x,
    vy = b.y - a.y,
    l = vx * vx + vy * vy,
    t = l ? Math.max(0, Math.min(1, ((x - a.x) * vx + (y - a.y) * vy) / l)) : 0;
  return Math.hypot(x - a.x - vx * t, y - a.y - vy * t);
};

/**
 * Tour touchée, ou null. tours : [{ x, z }] ; pied(t, o) et tete(t, o) écrivent dans o la place à l'écran du socle et du sommet ;
 * case(t) : taille d'une case à l'écran à cet endroit. Entre deux tours qui se recouvrent, celle dont le milieu est le plus près l'emporte.
 */
export function choisir(tours, x, y, { pied, tete, case: taille }) {
  const a = { x: 0, y: 0 },
    b = { x: 0, y: 0 };
  let q = null,
    d = 1e9;
  for (const t of tours) {
    pied(t, a);
    if (a.f < 0.3) continue; // derrière l'objectif (caméra de combat)
    tete(t, b);
    const r = Math.max(RAYON, PART * taille(t)),
      e = ecart(x, y, a, b);
    if (!(e <= r)) continue;
    const n = e / r + (0.35 * Math.hypot(x - (a.x + b.x) / 2, y - (a.y + b.y) / 2)) / r;
    if (n < d) {
      d = n;
      q = t;
    }
  }
  return q;
}
