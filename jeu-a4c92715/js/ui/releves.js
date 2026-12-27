// Où est le doigt à l'instant de l'image ? Relevés tactiles et heure des images, sans navigateur (tests/gestes.test.mjs).
//
// Le téléphone lit le doigt 60 ou 120 fois par seconde, livre ces relevés par paquets, avec un retard qui varie, et n'appelle pas non plus les images
// à intervalles égaux. Montrer la dernière position reçue donne donc des pas inégaux : 14 points, 57, puis 27, pour un doigt régulier. On montre plutôt
// où était le doigt à un instant régulier, un peu avant l'image : entre deux relevés, jamais au-delà du dernier. Deviner la suite du geste gagnerait
// 8 ms, mais la carte dépasserait le doigt qui s'arrête, puis reviendrait : c'est le rebond dont on ne veut plus.
const AVANT = 5, // instant montré : 5 ms avant l'image, ou un peu plus si les relevés arrivent tard
  TARD = 40,
  MUET = 50, // un doigt qui n'envoie plus rien s'est arrêté
  ROULE = 14, // points : en se levant, un doigt immobile roule de moins que cela
  N = 64; // relevés gardés par doigt (puissance de deux)

/** les derniers relevés d'un doigt : heure (ms), place (points) */
export class Trace {
  constructor(t, x, y) {
    this.L = Array.from({ length: N }, () => ({ t: 0, x: 0, y: 0 }));
    this.n = 0;
    this.v = { x: 0, y: 0 };
    this.vu = 1; // relevés déjà là à l'image précédente, et leur âge s'il n'en est pas venu d'autre depuis
    this.age = 0;
    this.ajoute(t, x, y);
  }
  /** i-ème relevé en partant du dernier (0) */
  q(i) {
    return this.L[(this.n - 1 - i) & (N - 1)];
  }
  ajoute(t, x, y) {
    if (this.n && t < this.q(0).t) return;
    const q = this.n && t === this.q(0).t ? this.q(0) : this.L[this.n++ & (N - 1)];
    q.t = t;
    q.x = x;
    q.y = y;
  }
  /** place du doigt à l'instant t, écrite dans o */
  lis(t, o) {
    const n = Math.min(this.n, N);
    let i = 0;
    while (i < n && this.q(i).t > t) i++;
    const a = this.q(Math.min(i, n - 1)),
      b = this.q(Math.max(i - 1, 0)),
      // doigt resté muet, et qu'on retrouve tout près : il n'est reparti qu'à la fin de cet intervalle
      t0 = b.t - a.t > MUET && Math.abs(b.x - a.x) + Math.abs(b.y - a.y) < ROULE ? b.t - 17 : a.t,
      k = b.t > a.t && t > t0 ? (t - t0) / (b.t - t0) : 0;
    o.x = a.x + (b.x - a.x) * k;
    o.y = a.y + (b.y - a.y) * k;
    return o;
  }
  /** vitesse (points par milliseconde) sur les `ms` dernières millisecondes : pente de la droite qui passe au mieux entre les relevés */
  pente(ms) {
    const v = this.v,
      z = this.q(0);
    let n = 0,
      T = 0,
      X = 0,
      Y = 0,
      TT = 0,
      TX = 0,
      TY = 0;
    for (let i = 0; i < Math.min(this.n, N); i++) {
      const q = this.q(i),
        t = q.t - z.t,
        x = q.x - z.x,
        y = q.y - z.y;
      if (t < -ms) break;
      n++;
      T += t;
      X += x;
      Y += y;
      TT += t * t;
      TX += t * x;
      TY += t * y;
    }
    const d = n * TT - T * T;
    v.x = d ? (n * TX - T * X) / d : 0;
    v.y = d ? (n * TY - T * Y) / d : 0;
    return v;
  }
  /** vitesse du doigt qui se lève à l'instant t ; nulle s'il s'était arrêté, même s'il a un peu roulé en se levant */
  lever(t) {
    const z = this.q(0),
      n = Math.min(this.n, N);
    let i = 1;
    while (i < n - 1 && this.q(i).t > z.t - 100) i++;
    const a = this.q(Math.min(i, n - 1)); // là où il était un dixième de seconde plus tôt
    if (t - z.t < 40 && Math.hypot(z.x - a.x, z.y - a.y) > ROULE) return this.pente(60);
    this.v.x = this.v.y = 0;
    return this.v;
  }
  /** âge du dernier relevé à l'heure h d'une image ; si le geste a repris après une image sans nouvelles, l'âge qu'il avait à cette image-là */
  attente(h) {
    const n = this.n - this.vu,
      z = this.q(0),
      a = h - z.t,
      avant = this.age;
    this.vu = this.n;
    this.age = n ? 0 : a;
    if (!n || a > MUET) return 0;
    const q = this.q(Math.min(n, N - 1));
    if (Math.abs(z.x - q.x) + Math.abs(z.y - q.y) < 2) return 0; // doigt presque arrêté : ses relevés s'espacent, sans être en retard
    return Math.max(a, avant < MUET ? avant : 0);
  }
}

/** heure des images et instant à montrer */
export class Horloge {
  constructor() {
    this.h = this.now = 0;
    this.pas = 1000 / 60;
    this.recul = AVANT;
  }
  /**
   * Heure régulière de l'image appelée à `now` : l'écran montre les images à intervalles égaux, même si le navigateur les demande un peu tôt ou un peu
   * tard. L'heure donnée avance d'un nombre entier d'intervalles, et rejoint doucement l'heure réelle.
   */
  image(now) {
    const p = this.pas,
      n = Math.max(1, Math.round((now - this.h) / p)),
      e = now - this.h - n * p,
      d = now - this.now;
    this.now = now;
    if (d < 150 && Math.abs(e) <= p / 2) {
      this.h += n * p + e * 0.1;
      this.pas += (e / n) * 0.01;
    } else {
      this.h = now;
      if (d < 150 && d > 4) this.pas += (d - p) * 0.1; // écran plus rapide qu'on ne le croyait
    }
    return this.h;
  }
  /**
   * Instant du geste à montrer à cette image, d'après les doigts qui tiennent la carte. Si les relevés arrivent tantôt juste avant l'image, tantôt juste
   * après, on montre un instant un peu plus ancien, toujours connu : la carte avance à pas égaux au lieu d'hésiter une image sur deux.
   */
  instant(D) {
    let r = Math.max(AVANT, this.recul - 0.05);
    for (const q of D) r = Math.max(r, Math.min(TARD, q.r.attente(this.h)));
    this.recul = r;
    return this.h - r;
  }
}
