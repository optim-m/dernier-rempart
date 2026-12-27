// Régulateur de cadence : d'après la seule durée des images, choisit ce qui s'allège pour tenir 60 images par seconde. Il ne sait rien du rendu ; un
// simulateur de téléphone l'éprouve dans tests/cadence.test.mjs.
//
// Dans Safari, l'image suivante ne commence qu'une fois la précédente finie par la puce, tout de suite si elle a dépassé le rafraîchissement : un
// téléphone un peu trop chargé donne des images de 19 ou 22 ms, pas de 33. Compter les images « en retard » n'y verrait rien : c'est le temps perdu
// qui est jugé, par blocs d'une demi-seconde, sans leurs deux pires images (compilation, sauvegarde, ramasse-miettes : la puce n'y est pour rien).

/**
 * Crans d'allègement : [finesse, ombres (une image sur n), part des fumées et du feu, halo (une image sur n), part du petit décor]. D'abord ce qui se
 * voit le moins ; ombres et halo alternent alors, jamais dans la même image. La finesse ne cède qu'à la fin, et jamais sous `net` (voir QUALITY).
 * Troupes, armes, tours, corps et sang ne cèdent à aucun cran.
 */
export const LOAD = [
  [1, 1, 1, 1, 1],
  [1, 1, 0.75, 1, 1],
  [1, 1, 0.55, 1, 0.85],
  [1, 1, 0.45, 1, 0.65],
  [1, 2, 0.45, 2, 0.65],
  [1, 2, 0.35, 2, 0.4],
  [0.94, 2, 0.35, 2, 0.4],
  [0.875, 2, 0.3, 2, 0.4]
];
const T60 = 1000 / 60,
  T30 = 1000 / 30,
  BLOC = 500, // durée d'un bloc (ms)
  CALME = 2500, // sans retard, avant de reprendre un cran (ms) ; doublé à chaque aller-retour, voir `juge`
  LONG = 40000, // au plus
  SEREIN = 45000, // sans baisse pendant ce temps : l'attente est divisée par deux
  FRAIS = 4000, // un cran repris à l'instant est rendu au premier bloc trop lent
  PREUVE = 15000, // un cran repris depuis moins longtemps que cela n'a pas fait ses preuves
  RETOUR = 30000, // une baisse si tôt après une hausse est un aller-retour
  ATTENTE = 10000, // un cran quitté n'est pas repris avant ce temps, multiplié par 2,5 à chaque échec (4 minutes au plus)
  NET = LOAD.findIndex(l => l[0] < 1), // premier cran qui touche à la finesse
  ESSAI = 6; // rafraîchissements laissés sans dessin pour connaître la cadence de l'écran

export class Regulateur {
  constructor() {
    this.tic = T60; // période de l'écran (ms)
    this.impose = false; // l'écran lui-même ne donne que 30 images par seconde (économie d'énergie, surchauffe)
    this.f = []; // dernières périodes vues
    this.reste = 0; // temps d'animation en avance ou en retard sur l'heure (ms)
    this.t = 0; // temps de jeu vu (ms)
    this.sur = 0; // la cadence de l'écran est connue jusqu'à cet instant
    this.essai = 0; // rafraîchissements encore laissés sans dessin (voir tester)
    this.oublie();
  }
  /** réglage de qualité changé : tout est à redécouvrir */
  oublie() {
    this.load = 0;
    this.mur = LOAD.map(() => 0); // instant avant lequel un cran n'est pas repris
    this.rate = LOAD.map(() => 0); // ses échecs
    this.carte();
  }
  /** nouvelle carte : le cran tenu reste, les comptes repartent ; les premières images ne disent rien */
  carte() {
    this.monte = this.baisse = -1e9; // dernière hausse, dernière baisse
    this.calme = this.dur = this.leger = this.suite = this.vain = this.bout = 0;
    this.pat = CALME; // calme demandé avant la prochaine hausse
    this.serein = this.t; // dernière baisse, ou dernière fois que cette attente a été réduite
    this.avant = Infinity;
    this.saute = 20;
    this.vide();
  }
  vide() {
    this.n = this.s = this.r = this.tard = this.lentes = this.longues = 0;
    this.a = this.b = 1; // les deux pires images du bloc
  }

  // ---------------------------------------------------------- écran
  /**
   * À chaque rafraîchissement : ms depuis le précédent ; libre : rien n'est dessiné, la durée est celle de l'écran quelle qu'elle soit. En jeu, seuls
   * 60 et 120 par seconde se reconnaissent sans erreur : le reste peut venir de la puce (voir aussi tester).
   */
  ecran(ms, libre = false) {
    const f = this.f;
    f.push(ms);
    if (f.length < 30) return;
    f.sort((a, b) => a - b);
    this.f = [];
    const m = f[15],
      pres = T => Math.abs(m / T - 1) < 0.08;
    if (pres(T60) || (this.impose && m < 27)) this.tic = T60;
    else if (pres(T60 / 2)) this.tic = T60 / 2;
    else if (libre && pres(T30)) this.tic = T30;
    else if (libre && m < 15 && f[22] < f[8] * 1.2) this.tic = m;
    else return;
    this.impose = this.tic === T30;
  }
  /** rafraîchissements par image, pour une image toutes les ms : 1 sur un écran à 60, 2 sur un écran à 120, jamais moins de 60 par seconde */
  tours(ms) {
    return Math.max(1, Math.floor(ms / this.tic + 0.3));
  }
  /** temps à donner à l'animation : un nombre entier de rafraîchissements, comme à l'écran ; l'écart avec l'heure se reporte sur les images suivantes */
  temps(ms) {
    const T = this.tic,
      r = this.reste + ms,
      k = Math.max(1, Math.round(r / T));
    this.reste = r - k * T;
    if (ms < T * 6 && Math.abs(this.reste) <= T) return k * T;
    this.reste = 0;
    return ms;
  }

  // ---------------------------------------------------------- charge
  /** une image dessinée : ms depuis la précédente, vise = durée voulue ; vrai si le cran a changé */
  image(ms, vise) {
    this.t += ms;
    if (this.saute > 0) {
      this.saute--;
      return false;
    }
    const q = Math.min(4, ms / vise);
    this.n++;
    this.s += Math.min(100, ms);
    this.r += q;
    if (q > 1.25) this.tard++;
    if (q > 1.05) this.longues++;
    if (Math.abs(ms - T30) < 4) this.lentes++;
    if (q > this.a) {
      this.b = this.a;
      this.a = q;
    } else if (q > this.b) this.b = q;
    if (this.s < BLOC || this.n < 6) return false;
    const n = this.n,
      s = this.s,
      perdu = (this.r - this.a - this.b + 2) / n - 1, // part de temps perdue, hors à-coups
      reguliere = this.longues > n * 0.75, // toutes les images débordent : la charge, pas des à-coups
      tard = this.r / n > 1.02 ? this.tard : 0, // un rappel tardif suivi d'un rappel en avance n'a rien coûté
      trente = vise < 25 && this.lentes >= n - 2;
    this.vide();
    // trente images par seconde tout rond : est-ce la puce, ou l'écran ? alléger ne servirait à rien dans le second cas
    if (trente && this.t >= this.sur) {
      this.essai = ESSAI;
      this.tmin = 99;
      return false;
    }
    return this.juge(perdu, tard, reguliere, s);
  }
  juge(perdu, tard, reguliere, s) {
    const k = this.load,
      t = this.t,
      fin = LOAD.length - 1;
    // les à-coups d'un début de vague entament le calme acquis sans l'effacer
    this.calme = Math.max(0, this.calme + s * (perdu < 0.018 ? 1 - tard : -4));
    this.dur = perdu > 0.1 ? this.dur + (reguliere ? (perdu > 0.9 ? 3 : 1.5) : 0.6) : 0;
    this.leger = perdu > 0.022 || tard ? this.leger + 1 : Math.max(0, this.leger - 2);
    // dernier cran et encore loin du compte : au moteur de changer de palier (voir Game.pace)
    this.bout = k === fin && perdu > 0.33 && !this.impose ? this.bout + s / 1000 : Math.max(0, this.bout - s / 1000);
    if (this.calme > CALME * 1.5) {
      this.avant = Infinity;
      this.vain = 0;
    }
    if (t - this.serein > SEREIN) {
      this.serein = t;
      this.pat = Math.max(CALME, this.pat / 2);
    }
    const frais = t - this.monte < FRAIS,
      net = this.dur >= 3 || (frais && reguliere && perdu > 0.1);
    let lent = !net && this.leger >= 9;
    if (lent) {
      // quelques retards sans fin : on allège, deux fois au plus si cela n'y change rien
      if (perdu > this.avant - 0.012) this.vain++;
      this.avant = perdu;
      this.leger = 0;
      lent = this.vain < 2;
    }
    if (net || lent) {
      if (k === fin) return false;
      const neuf = t - this.monte < PREUVE;
      if (t - this.monte < RETOUR) this.pat = Math.min(LONG, this.pat * 2);
      // une baisse qui ne suffit pas est suivie d'une plus forte ; un cran repris à tort est seulement rendu
      this.suite = t - this.baisse < 3000 ? this.suite + 1 : 0;
      this.rate[k] = neuf ? Math.min(5, this.rate[k] + 1) : Math.max(0, this.rate[k] - 1);
      this.mur[k] = t + Math.min(240000, ATTENTE * (lent ? 2 : 1) * 2.5 ** this.rate[k]);
      this.baisse = this.serein = t;
      this.monte = -1e9;
      this.dur = 1.5; // la surcharge est avérée : un bloc de moins à attendre
      const n = frais || lent ? k + 1 : k + 1 + this.suite + (perdu > 0.4 ? 1 : 0);
      return this.passe(k < NET - 1 ? Math.min(NET - 1, n) : k + 1); // la finesse ne cède qu'une fois tout le reste allégé
    }
    if (this.calme < this.pat || !k || t < this.mur[k - 1]) return false;
    this.monte = t;
    return this.passe(k - 1);
  }
  /** l'image i refait-elle les ombres ? le halo ? sh : cadence du palier. Une fois sur deux chacun, jamais ensemble : pas une image lourde puis une légère */
  ombres(i, sh = 1) {
    return i % Math.max(sh, LOAD[this.load][1]) === 0;
  }
  halo(i, sh = 1) {
    return (i + 1) % Math.max(sh, LOAD[this.load][3]) === 0;
  }
  passe(n) {
    this.load = Math.min(LOAD.length - 1, n);
    this.saute = 2; // images déjà parties avec l'ancien réglage
    this.calme = 0;
    return true;
  }
  /** ces rafraîchissements-là se passent sans rien dessiner : leur durée est celle de l'écran */
  tester(ms) {
    if (--this.essai < ESSAI - 2) this.tmin = Math.min(this.tmin, ms); // les deux premiers attendent encore la puce
    if (this.essai) return;
    this.sur = this.t + 60000;
    this.impose = this.tmin > 25;
    if (this.impose) this.tic = T30;
    this.vide();
  }
}
