// Par où l'ennemi arrive : juste hors de ce que l'écran montre à cet instant (bord de l'image, bande du haut, barre des tours), pour qu'il soit là
// tout de suite sans jamais apparaître sous les yeux du joueur. La simulation borne la réponse (World.entree) : ni sur la carte, ni trop loin.
import { RASE } from '../data/scale.js';

const LOIN = 10, // cases avant la porte : au-delà, rien n'entre
  PAS = 0.25,
  BORD = 0.55, // demi-largeur de la troupe en marche
  HAUT = 0.55, // hauteur d'un engin
  MARGE = 3; // points d'écran

/** vue : caméra du jeu ; caches() : cadres opaques de l'interface { left, top, right, bottom }, relus quand l'écran change */
export function entree(map, vue, caches) {
  const o = {},
    q = {},
    lus = { cle: '', L: [] };
  /** le point est-il hors de l'image, ou sous l'interface ? */
  const cache = (x, y, z) => {
    vue.toScreen(x, y, z, o);
    if (!o.on || o.x < 0 || o.x > vue.w || o.y < 0 || o.y > vue.h) return true;
    for (const b of lus.L) if (o.x >= b[0] && o.x <= b[1] && o.y >= b[2] && o.y <= b[3]) return true;
    return false;
  };
  /** à l'abscisse s, voit-on quelque chose de cette largeur, entre ces deux hauteurs ? */
  const nu = (s, place, large, bas, haut) => {
    place(s, q);
    for (const l of [-large, 0, large]) for (const y of [bas, haut]) if (!cache(q.x - q.dz * l, y, q.z + q.dx * l)) return true;
    return false;
  };
  /** path : route au sol ; vol, pour un aéronef : sa ligne { at(s, o), sol(s) : hauteur survolée, fin : abscisse où il est sur la carte, alt, large : demi-envergure, long } */
  return (path, vol) => {
    const cle = `${vue.w}|${vue.h}|${!!vue.free}`;
    if (cle !== lus.cle) {
      lus.cle = cle;
      // un cadre s'arrête net au bord de l'écran, et rend quelques points ailleurs ; pendant la caméra de combat, l'interface s'efface
      const m = (v, fin, k) => (v > 2 && v < fin - 2 ? v + k * MARGE : v);
      lus.L = vue.free ? [] : caches().map(b => [m(b.left, vue.w, 1), m(b.right, vue.w, -1), m(b.top, vue.h, 1), m(b.bottom, vue.h, -1)]);
    }
    if (vol) {
      // en remontant sa ligne depuis la carte : l'appareil entier est caché, et ne le reste pas ; elle peut longer l'image pendant dix cases
      const { at, sol, fin, alt, large, long } = vol,
        h = alt * (1 - RASE), // ramené vers l'objectif, il se voit là où il paraîtrait en volant plus bas (voir RASE)
        vu = s => nu(s, at, large, h + sol(s) - 0.2, h + sol(s) + 0.3);
      let s = fin;
      while (s > -LOIN && (vu(s) || vu(s - long / 2) || vu(s - long))) s -= PAS;
      return s;
    }
    // de loin en près : dernière place d'où l'on ne voit encore rien, tout ce qui la précède étant caché aussi (la colonne y prend place)
    const p = map.paths[path],
      at = (s, o) => p.at(s, 0, o);
    let s = p.seen - LOIN;
    while (s + PAS <= p.seen && !nu(s + PAS, at, BORD, 0, HAUT)) s += PAS;
    return s;
  };
}
