// Écran du jeu : sa taille, son sens et les coordonnées du doigt.
//
// Le jeu se tient dans #app. Il suit le téléphone, ou se tourne lui-même d'un quart de tour quand le joueur veut du paysage alors que la rotation de
// l'iPhone est verrouillée (iOS ne laisse aucune page tourner l'écran). Partout ailleurs, on compte en points de #app : `w`, `h`, `pt(e)` et
// `box(el)` remplacent innerWidth, innerHeight, clientX/clientY et getBoundingClientRect.
const R = globalThis.document?.documentElement;

export const ecran = {
  /** taille de #app en points, dans le sens du jeu */
  w: 390,
  h: 844,
  land: false,
  /** quart de tour appliqué à #app : 0 aucun, 1 horaire (le haut du jeu est à droite du téléphone), -1 antihoraire */
  rot: 0,
  /** 'auto' (suit le téléphone), 'port' ou 'land' */
  pref: 'auto',
  W: 390, // fenêtre du navigateur
  H: 844,

  /** relit la fenêtre et pose #app ; vrai si la taille ou le sens a changé */
  mesure() {
    const W = innerWidth,
      H = innerHeight,
      tel = W > H * 1.05,
      land = this.pref === 'auto' ? tel : this.pref === 'land',
      rot = land === tel ? 0 : land ? 1 : -1,
      w = rot ? H : W,
      h = rot ? W : H,
      neuf = w !== this.w || h !== this.h || rot !== this.rot || W !== this.W;
    Object.assign(this, { W, H, w, h, rot, land: w > h * 1.05 });
    const A = document.getElementById('app'),
      s = A?.style;
    if (s) {
      s.width = w + 'px';
      s.height = h + 'px';
      s.transform = rot > 0 ? `translateX(${W}px) rotate(90deg)` : rot < 0 ? `translateY(${H}px) rotate(-90deg)` : 'none';
    }
    R.classList.toggle('land', this.land);
    R.classList.toggle('tourne', rot > 0);
    R.classList.toggle('retourne', rot < 0);
    return neuf;
  },
  /** sens demandé par le joueur */
  choisir(p) {
    this.pref = p === 'land' || p === 'port' ? p : 'auto';
    return this.mesure();
  },
  /** passe de l'un à l'autre ; renvoie la préférence à garder : 'auto' si le téléphone est déjà dans ce sens */
  basculer() {
    const land = !this.land,
      tel = innerWidth > innerHeight * 1.05;
    this.choisir(land === tel ? 'auto' : land ? 'land' : 'port');
    return this.pref;
  },
  /** point du doigt (événement pointeur, souris ou touche) en points de #app */
  pt(e, o = {}) {
    const x = e.clientX,
      y = e.clientY,
      r = this.rot;
    o.x = r > 0 ? y : r < 0 ? this.H - y : x;
    o.y = r > 0 ? this.W - x : r < 0 ? x : y;
    return o;
  },
  /** cadre d'un élément en points de #app */
  box(el) {
    const q = el.getBoundingClientRect(),
      { rot, W, H } = this;
    if (!rot) return q;
    const left = rot > 0 ? q.top : H - q.bottom,
      top = rot > 0 ? W - q.right : q.left,
      width = q.height,
      height = q.width;
    return { left, top, width, height, right: left + width, bottom: top + height, x: left, y: top };
  }
};
