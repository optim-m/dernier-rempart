// Affichage facultatif des performances (réglage « Afficher les performances ») : de quoi lire, sur une simple capture d'écran, ce que fait le téléphone.
// Les chiffres viennent de engine.mesure, tenu par le moteur ; à défaut, d'un compte des images fait ici.
import { h, dec } from './dom.js';
import { VERSION, EMPREINTE } from '../version.js';
import { ecran } from './ecran.js';

export class Mesures {
  /** rythme() : temps voulu par la boucle entre deux images, en ms */
  constructor(engine, rythme) {
    this.e = engine;
    this.rythme = rythme;
    this.el = h('div', { class: 'mesures', hidden: true }, (this.a = h('b')), ...(this.L = [0, 1, 2, 3, 4, 5].map(() => h('span'))));
    this.n = 0;
    this.pas = this.pas.bind(this);
  }
  /** allumé ou éteint selon le réglage ; éteint, il ne coûte rien */
  montre(on) {
    if (on === !this.el.hidden) return;
    this.el.hidden = !on;
    clearInterval(this.t);
    if (!on) return;
    this.n = 0;
    this.t0 = performance.now();
    requestAnimationFrame(this.pas);
    this.t = setInterval(() => this.ecrit(), 500);
  }
  pas() {
    this.n++;
    if (!this.el.hidden) requestAnimationFrame(this.pas);
  }
  /** couleur de la cadence : verte si elle tient ce que la boucle demande (60, ou 30 en économie), orange dessous, rouge sous 24 ; rien à juger si rien n'est dessiné */
  note(ips, pas = this.rythme()) {
    return pas > 1000 ? 'nul' : ips >= Math.min(55, 920 / pas) ? '' : ips >= 24 ? 'juste' : 'lent';
  }
  ecrit() {
    const e = this.e,
      m = e.mesure || {},
      I = e.r?.info?.render || {},
      t = performance.now(),
      ips = (this.n * 1000) / Math.max(1, t - this.t0),
      f = (v, d) => (Number.isFinite(v) ? dec(v, d) : '?');
    this.n = 0;
    this.t0 = t;
    this.a.textContent = `${f(m.ips || ips, 0)} i/s`;
    this.a.className = this.note(m.ips || ips);
    [
      `image ${f(m.ms || 1000 / ips, 1)} ms`,
      `calcul ${f(m.js || e.cpu, 1)} ms${m.gpu ? `, puce ${f(m.gpu, m.gpu < 100 ? 1 : 0)} ms` : ''}`,
      `finesse ${f(m.finesse || e.d, 2)}, cran ${m.cran ?? e.load}, ${m.qualite || e.qName}`,
      `${f((m.tri || I.triangles || 0) / 1000, 0)} k triangles, ${f(m.appels || I.calls, 0)} appels`,
      // en app de l'écran d'accueil, une fenêtre plus courte que l'écran laisse une bande noire en bas
      `écran ${ecran.w}×${ecran.h}${ecran.rot ? ' tourné' : ''}, tél. ${Math.max(screen.width, screen.height)}${navigator.standalone ? ', app' : ''}`,
      `version ${VERSION}, ${EMPREINTE}`
    ].forEach((t, i) => {
      if (this.L[i].textContent !== t) this.L[i].textContent = t;
    });
  }
}
