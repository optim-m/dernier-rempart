// « Mesurer mon téléphone » (réglages) : combien coûte vraiment une image, et chacune de ses parties, sur l'appareil du joueur.
//
// Rien ne chronomètre la puce dans Safari : ni extension, ni balise fiable (elle est relevée au rafraîchissement suivant, et une puce peu chargée tourne
// au ralenti). On dessine donc la même image des dizaines de fois d'affilée, sans rien afficher, puis on lit un point : la lecture n'aboutit qu'une fois
// tout dessiné. Le temps total, divisé par le nombre d'images, est le vrai prix d'une image. Le jeu ne bouge pas pendant ce temps et tout est rendu
// comme avant ; la partie reste en pause.
import { h, dec } from './dom.js';
import { VERSION, EMPREINTE } from '../version.js';
import { ecran } from './ecran.js';

const SERIE = 170, // durée visée d'une série (ms)
  VIDE = 30, // rafraîchissements regardés sans rien dessiner
  SUITE = 45; // images dessinées au rythme de l'écran

const STYLE = `
.banc { width: 100%; max-width: 620px; margin: 0 auto; display: grid; gap: 10px; font: 600 15px/1.2 var(--cd); font-variant-numeric: tabular-nums }
.banc .jauge { height: 6px; background: var(--line) }
.banc .jauge i { display: block; height: 100%; width: 0; background: var(--hot) }
.banc .tete { display: flex; align-items: baseline; gap: 4px 14px; flex-wrap: wrap }
.banc .tete b { font-size: 30px; line-height: 1 }
.banc small { font: 600 13px/1.25 var(--cd); color: var(--dim) }
.banc .grille { display: grid; gap: 0 26px }
.banc .grille div { display: flex; justify-content: space-between; gap: 8px; padding: 5px 0; box-shadow: 0 1px 0 var(--line) }
.banc .grille span { flex: 1; white-space: nowrap }
.banc .grille em { font-style: normal; color: var(--dim); min-width: 46px; text-align: right }
.land .banc { max-width: none; gap: 6px }
.land .banc .grille { grid-template-columns: repeat(3, 1fr); font-size: 14px }
.land .banc .grille div { padding: 4px 0 }`;

const image = () => new Promise(requestAnimationFrame),
  cent = v => v.toFixed(2).replace('.', ','),
  ms = v => cent(v) + ' ms',
  ios = () =>
    navigator.userAgent
      .match(/(?:iPhone )?OS (\d+)[_.](\d+)/)
      ?.slice(1)
      .join('.');

/** ce que l'on retire de l'image, tour à tour : nom, puis réglage du moteur (voir Engine.force) ou parties de la scène */
const SANS = [
  ['Sans ombres', 'ombres'],
  ['Sans halo', 'halo'],
  ['Sans décor', ['sce', 'front', 'wx']],
  ['Sans sol', ['ter']],
  ['Sans unités ni tours', ['units', 'guns', 'mun', 'air']],
  ['Sans fumées', ['fx']]
];

export class Banc {
  constructor(jeu) {
    this.g = jeu;
    this.e = jeu.engine;
    this.stop = false;
  }
  /** une série d'images identiques ; renvoie le temps d'une image, puce comprise */
  serie(duree = SERIE) {
    const e = this.e,
      gl = e.r.getContext(),
      px = this.px || (this.px = new Uint8Array(4)),
      fin = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    // les premières installent les réglages (et préparent la puce) sans être comptées ; elles disent aussi combien d'images il faudra
    e.render();
    fin();
    let t = performance.now();
    for (let i = 0; i < 3; i++) e.render();
    this.envoi.t += performance.now() - t;
    this.envoi.n += 3;
    fin();
    const n = Math.max(5, Math.min(40, Math.round((duree * 3) / Math.max(1, performance.now() - t))));
    t = performance.now();
    for (let i = 0; i < n; i++) e.render();
    fin();
    return (performance.now() - t) / n;
  }
  /** toutes les mesures ; avance(part) : de 0 à 1. Le jeu doit être figé (Game.banc) */
  async mesurer(avance) {
    const g = this.g,
      e = this.e,
      st = g.stage,
      R = { sans: [], finesse: [] },
      fins = [1.5, 2, 3].filter(d => d <= (devicePixelRatio || 1) + 0.01),
      total = 3 + 2 * (SANS.length + 1) + fins.length + 1;
    let k = 0;
    const pas = async () => {
      avance(++k / total);
      await image(); // la barre avance, et le doigt peut arrêter
      if (this.stop || e.lost || g.stage !== st || !st.world) throw new Error('arrêt');
    };
    this.envoi = { t: 0, n: 0 };

    // l'écran, sans rien dessiner, puis la vraie boucle : une image à chaque rafraîchissement
    const suite = async (n, f) => {
      const L = [];
      let t = await image();
      for (let i = 0; i < n; i++) {
        f?.();
        const u = await image();
        L.push(u - t);
        t = u;
      }
      return L.sort((a, b) => a - b);
    };
    R.vide = (await suite(VIDE))[VIDE >> 1];
    await pas();
    for (let i = 0; i < 2; i++) this.serie(200); // la puce sort de son ralenti
    await pas();
    this.envoi.t = this.envoi.n = 0;
    const L = await suite(SUITE, () => {
      st.frame(0, 0);
      e.render();
    });
    R.suite = { moy: L.reduce((a, b) => a + b) / SUITE, tard: L.filter(v => v > R.vide * 1.25).length, pire: L.at(-1) };
    await pas();

    // deux tours, le meilleur des deux : un réveil du téléphone au mauvais moment ne fausse rien
    const T = Array(SANS.length + 1).fill(Infinity);
    for (let tour = 0; tour < 2; tour++) {
      T[0] = Math.min(T[0], this.serie());
      await pas();
      for (const [i, [, q]] of SANS.entries()) {
        const vus = Array.isArray(q) ? q.map(k => st[k].group).filter(o => o.visible) : [];
        for (const o of vus) o.visible = false;
        if (!Array.isArray(q)) e.force[q] = true;
        T[i + 1] = Math.min(T[i + 1], this.serie());
        for (const o of vus) o.visible = true;
        e.force = {};
        await pas();
      }
    }
    const finesse = async (f, d = 300) => {
      e.force = f;
      e.retaille();
      const t = this.serie(d);
      await pas();
      return t;
    };
    for (const d of fins) R.finesse.push([d, await finesse({ dpr: d })]);
    R.brut = await finesse({ msaa: 0 });
    e.force = {};
    e.retaille();
    T[0] = Math.min(T[0], this.serie());
    R.tout = T[0];
    R.sans = SANS.map(([n], i) => [n, T[i + 1]]);
    R.envoi = this.envoi.t / this.envoi.n;
    R.d = e.d; // finesse de la mesure, pas celle du titre ou du cran, rendue juste après
    return R;
  }
  /** fige le jeu, mesure, rend tout comme avant ; null si la mesure a été interrompue */
  async lancer(avance) {
    const g = this.g,
      e = this.e,
      q = e.reg,
      avant = { load: q.load, fixe: e.fixe, demi: e.demi };
    g.banc = true;
    q.load = 0; // tout est mesuré à pleine qualité, sans allègement
    e.fixe = 0;
    e.demi = 1;
    try {
      // le décor du titre peut être encore en préparation
      for (let i = 0; i < 400 && !this.stop && (!g.stage.world || g.stage.warming); i++) await new Promise(r => setTimeout(r, 50));
      if (!g.stage.world || g.stage.warming) return null;
      e.setScale();
      return await this.mesurer(avance);
    } catch (x) {
      if (x.message !== 'arrêt') console.error(x);
      return null;
    } finally {
      q.load = avant.load;
      e.fixe = avant.fixe;
      e.demi = avant.demi;
      e.force = {};
      if (!e.lost) e.retaille();
      e.dirty = true;
      g.banc = false;
    }
  }
}

/** écran de la mesure ; S : les écrans du jeu, retour : où revenir */
export async function mesurer(S, retour) {
  const g = S.g,
    e = g.engine,
    vif = g.vif, // dernière demi-seconde jouée
    B = new Banc(g),
    jauge = h('i'),
    corps = h('div', { class: 'banc' }, h('p', null, 'Ne touche à rien pendant dix secondes.'), h('div', { class: 'jauge' }, jauge)),
    sortir = () => {
      B.stop = true;
      retour();
    },
    page = h('div', { class: 'page' }, h('style', null, STYLE), S.bar('Mesure du téléphone', sortir), h('div', { class: 'scroll' }, corps));
  S.show('banc', page, 'full');
  await image();
  const cran = e.load,
    R = await B.lancer(k => (jauge.style.width = `${Math.round(k * 100)}%`));
  if (!corps.isConnected) return;
  const encore = h('button', { class: 'cta', type: 'button', onclick: S.click(() => mesurer(S, retour)) }, 'Mesurer encore');
  if (!R) return void corps.replaceChildren(h('p', null, 'Mesure interrompue. Lance une partie, puis recommence.'), encore);
  const W = g.stage.world,
    L = g.stage.level,
    l = (n, v, x) => h('div', null, h('span', null, n), v, x === undefined ? null : h('em', null, x)),
    ecart = t => (t <= R.tout ? '−' : '+') + cent(Math.abs(t - R.tout));
  corps.replaceChildren(
    h(
      'div',
      { class: 'tete' },
      h('b', null, ms(R.tout)),
      h('span', null, `par image, soit ${dec(1000 / R.tout, 0)} images par seconde au mieux`),
      h('small', null, `calcul du jeu ${ms((vif || e.mesure).js)}, ordres de dessin ${ms(R.envoi)}`)
    ),
    h(
      'div',
      { class: 'grille' },
      R.sans.map(([n, t]) => l(n, ms(t), ecart(t))),
      R.finesse.map(([d, t]) => l(`Finesse ${dec(d)}`, ms(t), ecart(t))),
      l('Sans lissage', ms(R.brut), ecart(R.brut)),
      l('Écran au repos', `${dec(1000 / R.vide, 0)} Hz`, ''),
      l('Images affichées', `${dec(1000 / R.suite.moy, 0)} i/s`, `pire ${dec(R.suite.pire, 0)} ms`)
    ),
    h(
      'small',
      null,
      `Version ${VERSION}, ${EMPREINTE}. Écran ${ecran.w}×${ecran.h} à ${dec(devicePixelRatio || 1)}${ecran.rot ? ', tourné' : ''}${navigator.standalone ? ', app' : ''}${ios() ? `, iOS ${ios()}` : ''}. ` +
        `Qualité ${e.qName}, finesse ${dec(R.d, 2)}, cran ${cran}. ${L ? `Carte ${L.id}` : 'Titre'}${g.playing ? `, vague ${W.wave}` : ''}, ` +
        `${W.enemies.length} ennemis, ${W.towers.length} tours, ${dec((e.tris || 0) / 1000, 0)} k triangles` +
        (vif ? `. En jeu : ${vif.ips} i/s, ${vif.tard} % en retard, pire image ${vif.pire} ms.` : '.')
    ),
    encore
  );
}
