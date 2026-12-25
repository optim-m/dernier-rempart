// Démarrage : vérifie WebGL 2 puis lance le jeu.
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
try {
  const ok = !!document.createElement('canvas').getContext('webgl2');
  if (!ok) fail('Ce navigateur ne propose pas WebGL 2. Il faut Safari 15 ou plus récent.');
  else {
    const { Game } = await import('./main.js');
    const g = new Game();
    window.game = g;
    g.title();
    // hors claude.ai (site ou app de l'écran d'accueil) : demande à Safari de ne pas effacer la progression pour faire de la place
    if (self === top) navigator.storage?.persist?.().catch(() => {});
  }
} catch (e) {
  console.error(e);
  fail('Une erreur est survenue au démarrage. Recharge la page.');
}
