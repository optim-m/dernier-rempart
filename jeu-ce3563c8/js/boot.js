// Démarrage : vérifie WebGL 2 puis lance le jeu ; veille à ce que l'app de l'écran d'accueil occupe tout l'écran.
const R = document.documentElement;
const fail = t => {
  const d = document.createElement('div');
  d.className = 'fatal';
  const b = document.createElement('b'),
    p = document.createElement('p');
  b.textContent = 'Impossible de lancer le jeu';
  p.textContent = t;
  d.append(b, p);
  document.body.append(d);
};
/**
 * App de l'écran d'accueil : iOS l'ouvre parfois dans une fenêtre trop courte, d'où une bande noire en bas. La feuille de style la fait déjà
 * grandir ; voici le secours. Si, une fois la page posée, il manque encore plus de 20 points en portrait, on bouscule la mise en page (un point
 * de plus, un défilement d'un point), deux fois. Si la fenêtre reste courte, la classe « courte » retire la marge de la barre d'accueil, qui n'est
 * alors pas sur le jeu, et donne au fond de la page la teinte de la barre du bas. Exception : page posée SOUS la barre d'état (marge haute nulle) ; la
 * fenêtre est courte par le haut, et la barre d'accueil est bien sur le jeu.
 */
const plein = game => {
  const B = document.body,
    app = () => navigator.standalone === true || matchMedia('(display-mode: standalone)').matches,
    // iOS garde screen.width et screen.height du téléphone tenu debout, quel que soit son sens
    manque = () => (innerHeight > innerWidth ? Math.max(screen.width, screen.height) - innerHeight : 0),
    // marge du haut du téléphone, telle que le jeu la voit (il peut s'être tourné d'un quart de tour)
    haut = () => parseFloat(getComputedStyle(R).getPropertyValue(R.matches('.tourne') ? '--sl' : R.matches('.retourne') ? '--sr' : '--st')) || 0,
    // fenêtre agrandie sans évènement « resize » : le jeu, lui, a gardé son ancienne taille
    suit = () => {
      const q = document.getElementById('app').getBoundingClientRect();
      if (Math.abs(q.height - innerHeight) > 1 || Math.abs(q.width - innerWidth) > 1) game.layout();
    },
    pose = on => {
      if (R.classList.contains('courte') === on) return;
      R.classList.toggle('courte', on);
      game.layout();
    };
  let t = 0;
  const voir = n => {
    if (document.hidden || !app()) return;
    if (manque() <= 20) {
      pose(false);
      return suit();
    }
    if (n >= 2) return pose(haut() > 20);
    B.style.minHeight = 'calc(100vh + 1px)';
    void B.offsetHeight;
    scrollTo(0, 1);
    requestAnimationFrame(() => {
      B.style.minHeight = '';
      void B.offsetHeight;
      scrollTo(0, 0);
      clearTimeout(t);
      t = setTimeout(voir, 350, n + 1);
    });
  };
  const plus = ms => {
    clearTimeout(t);
    t = setTimeout(voir, ms, 0);
  };
  plus(1200);
  document.addEventListener('visibilitychange', () => document.hidden || plus(1200));
  addEventListener('orientationchange', () => plus(1200));
  // la fenêtre a retrouvé sa taille d'elle-même
  addEventListener('resize', () => manque() <= 20 && pose(false));
};
try {
  const ok = !!document.createElement('canvas').getContext('webgl2');
  if (!ok) fail('Ce navigateur ne propose pas WebGL 2. Il faut Safari 15 ou plus récent.');
  else {
    const { Game } = await import('./main.js');
    const g = new Game();
    window.game = g;
    g.title();
    plein(g);
    // hors claude.ai (site ou app de l'écran d'accueil) : demande à Safari de ne pas effacer la progression pour faire de la place
    if (self === top) navigator.storage?.persist?.().catch(() => {});
  }
} catch (e) {
  console.error(e);
  fail('Une erreur est survenue au démarrage. Recharge la page.');
}
