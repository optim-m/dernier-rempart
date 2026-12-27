// Gestes : glisser pour déplacer, pincer pour zoomer, toucher pour choisir, glisser une carte pour construire.
//
// Les évènements ne font que noter où est chaque doigt et à quelle heure (ui/releves.js) ; la carte ne bouge qu'une fois par image, dans `image`, là où
// était le doigt à un instant régulier. Un toucher qui a tremblé de moins de SEUIL points choisit quand même, à l'endroit exact où il s'est posé.
// La vue elle-même (point tenu, bornes, élan) est dans render/camera.js.
import { ecran } from './ecran.js';
import { Trace, Horloge } from './releves.js';
import { ABILITIES } from '../data/tech.js';

/** au-delà, un doigt posé ne choisit plus : il déplace (points) */
const SEUIL = 14,
  SOURIS = 5,
  DEPART = 8, // un seul doigt : la carte commence à suivre. En deçà, un appui qui roule la laisse en place
  RATTRAPE = 120, // et cet écart se résorbe en douceur pendant ce temps (ms)
  DEUX = 4, // points : deux doigts, ou un doigt resté d'un autre geste
  PINCE = 200, // pas d'élan juste après un pincement : les deux doigts ne se lèvent jamais ensemble (ms)
  RESTE = 120; // le doigt qui reste posé après un pincement ne reprend la carte qu'au bout de ce temps : le plus souvent, il se lève aussi
/** pouce qui tient le téléphone, posé tout près d'un bord : il ne prend la carte qu'en glissant franchement, et n'est jamais un doigt de plus */
const BORD = 30,
  REPOS = 450;

export class Input {
  constructor(g, canvas) {
    this.g = g;
    this.c = canvas;
    this.p = new Map();
    this.hors = null; // premier doigt posé sur un bouton, pas sur la carte
    this.porte = null; // tour tirée de la barre : de quoi l'abandonner si son lever se perd
    this.D = []; // doigts qui tiennent la carte : un ou deux
    this.m = { x: 0, y: 0, d: 0 }; // leur milieu, et leur écart
    this.hor = new Horloge();
    this.t = 0; // instant du geste déjà montré
    this.pince = -1e9; // fin du dernier pincement
    this.fin = null; // doigt levé dont la carte suit encore les derniers relevés : { t, puis }
    this.r = { x: 0, y: 0, t: 0 }; // écart laissé par le seuil de départ
    const on = (t, f) => canvas.addEventListener(t, f, { passive: false });
    on('pointerdown', e => this.down(e));
    on('pointermove', e => this.move(e));
    on('pointerup', e => this.up(e));
    on('pointercancel', e => this.up(e, true));
    // la carte est à nous seuls : sans cela le navigateur lance son propre défilement au lâcher d'un glisser vif, et le premier appui qui suit, sur
    // n'importe quel bouton, ne sert qu'à l'arrêter (pause, amélioration : il fallait appuyer deux fois)
    on('touchstart', e => e.cancelable && e.preventDefault());
    // pas de clic après un appui sur la carte : il tomberait sur le panneau ou la barre que cet appui vient d'ouvrir
    on('touchend', e => e.cancelable && e.preventDefault());
    on('wheel', e => {
      e.preventDefault();
      if (!g.playing) return;
      g.stopCombat();
      const q = ecran.pt(e);
      g.engine.zoomAt(Math.exp(e.deltaY * (e.ctrlKey ? 0.01 : 0.0012)), q.x, q.y);
    });
    // second doigt tombé sur un bouton pendant qu'on tient la carte : s'il bouge il pince, sinon il appuie comme d'habitude
    const app = document.getElementById('app') || document,
      autre = f => e => e.target !== canvas && this.p.has(e.pointerId) && f(e);
    // premier doigt de l'écran : si une tour est encore portée, c'est que son lever s'est perdu
    app.addEventListener('pointerdown', e => (this.un = this.premier(e)) && this.oublie(), true);
    app.addEventListener('pointerdown', e => {
      if (this.un) this.hors = this.mange = null; // nouveau geste
      if (e.target === canvas || !g.playing || g.aiming || g.dragging || e.target.closest?.('.tray,.panel,.screens')) return;
      if (this.un && e.pointerType !== 'mouse') this.hors = { id: e.pointerId, t: e.timeStamp, el: e.target.closest('button') || e.target, ...ecran.pt(e) };
      else if (!this.un && this.p.size) this.down(e);
    });
    app.addEventListener('pointermove', e => this.hors?.id === e.pointerId && this.quitte(e));
    app.addEventListener(
      'pointermove',
      autre(e => this.move(e))
    );
    for (const t of ['pointerup', 'pointercancel']) app.addEventListener(t, e => this.hors?.id === e.pointerId && (this.hors = null));
    app.addEventListener(
      'pointerup',
      autre(e => {
        if (this.p.get(e.pointerId).mv) this.mange = e.timeStamp;
        this.up(e);
      })
    );
    app.addEventListener(
      'pointercancel',
      autre(e => this.up(e, true))
    );
    app.addEventListener(
      'click',
      e => {
        if (!this.mange || e.timeStamp - this.mange > 400) return;
        this.mange = 0;
        e.stopPropagation();
        e.preventDefault();
      },
      true
    );
    this.tenus(app);
    // un lever perdu par le système (appel, retour à l'accueil) ne laisse jamais de doigt fantôme : le toucher suivant pincerait tout seul
    const vide = () => this.vide(),
      compte = e => (this.nb = e.touches.length),
      leve = e => {
        const L = this.fantomes(e.touches),
          P = !e.touches.length && this.porte;
        if (L.length || P) setTimeout(() => (P && P === this.porte ? vide() : this.chasse(L)), 60);
      };
    addEventListener('blur', vide);
    document.addEventListener('visibilitychange', () => document.hidden && vide());
    for (const t of ['touchstart', 'touchend', 'touchcancel']) document.addEventListener(t, compte, { capture: true, passive: true });
    for (const t of ['touchend', 'touchcancel']) document.addEventListener(t, leve, { passive: true });
    document.addEventListener('touchstart', e => this.chasse(this.fantomes(e.touches)), { capture: true, passive: true });
    // Safari : pas de zoom de page, ni de menu, ni de sélection
    for (const t of ['gesturestart', 'gesturechange', 'gestureend', 'contextmenu', 'selectstart'])
      document.addEventListener(
        t,
        e => {
          if (e.target.tagName !== 'TEXTAREA' && e.target.tagName !== 'INPUT') e.preventDefault();
        },
        { passive: false }
      );
    let lt = 0;
    document.addEventListener(
      'touchend',
      e => {
        const n = e.timeStamp;
        if (e.cancelable && n - lt < 320 && !e.target.closest?.('input,textarea,button,.compo,.info,.coach')) e.preventDefault();
        lt = n;
      },
      { passive: false }
    );
    addEventListener('keydown', e => this.key(e));
  }

  /** plaques posées sur la carte : un glisser parti de l'une d'elles est à nous lui aussi */
  plaques(L) {
    for (const el of L) el.addEventListener('touchmove', e => this.p.size && e.cancelable && e.preventDefault(), { passive: false });
  }
  /**
   * Appuis que les navigateurs perdent : bouton tenu plus d'une demi-seconde (pouce posé, téléphone occupé), ou deux doigts sur l'écran (l'un tient la
   * carte, ou deux pouces qui alternent). Le clic part au lever, si le doigt n'a jamais quitté le bouton : une tour tirée puis ramenée sur sa carte reste
   * annulée.
   */
  tenus(app) {
    const B = new Map(); // doigts posés sur un bouton
    let L = []; // appuis finis depuis peu : { q bouton, n heure du lever, vu : le navigateur a donné son clic, ici : heure où il a été compté ici }
    app.addEventListener('pointerdown', e => {
      const q = e.pointerType !== 'mouse' && e.target.closest?.('button');
      if (this.un) B.clear();
      if (q) B.set(e.pointerId, { q, t: e.timeStamp, ...ecran.pt(e) });
      if (!this.un) for (const o of B.values()) o.t = -1e9;
    });
    const loin = (o, { x, y }) => Math.hypot(x - o.x, y - o.y) > SEUIL;
    app.addEventListener('pointermove', e => {
      const o = B.get(e.pointerId);
      if (o && loin(o, ecran.pt(e))) B.delete(e.pointerId);
    });
    app.addEventListener('pointercancel', e => B.delete(e.pointerId));
    app.addEventListener('pointerup', e => {
      const o = B.get(e.pointerId);
      B.delete(e.pointerId);
      if (!o) return;
      o.n = performance.now();
      L = L.filter(a => o.n - a.n < 1000);
      L.push(o);
      if (e.timeStamp - o.t < 350) return;
      const p = ecran.pt(e),
        { x, y } = p,
        c = ecran.box(o.q);
      if (loin(o, p) || x < c.left || x > c.right || y < c.top || y > c.bottom) return;
      setTimeout(() => {
        if (o.vu || !o.q.isConnected) return;
        o.ici = performance.now();
        o.q.click();
      }, 90);
    });
    app.addEventListener(
      'click',
      e => {
        if (!e.isTrusted) return;
        const n = performance.now(),
          M = L.filter(a => a.q === e.target.closest?.('button') && !a.vu),
          o = M.find(a => !a.ici) || M.find(a => n - a.ici < 400);
        if (!o) return;
        o.vu = true;
        if (!o.ici) return;
        e.stopPropagation(); // le clic arrive finalement, en retard : il a déjà compté
        e.preventDefault();
      },
      true
    );
  }

  // ------------------------------------------------ doigts sur la carte
  /**
   * Ce doigt est-il seul sur l'écran ? Safari range les touchers d'un évènement sans ordre fixe : son « isPrimary » peut désigner le second doigt d'un
   * pincement. On se fie au nombre de touchers qu'il a lui-même annoncé.
   */
  premier(e) {
    if (e.pointerType === 'mouse') return true;
    // deux doigts posés ensemble n'annoncent leurs touchers qu'une fois tous deux déclarés : celui-ci compte déjà
    const n = this.nb;
    if (n >= 0) this.nb++;
    if (n && (this.p.size || this.porte || this.hors)) return false;
    return e.isPrimary || n === 0;
  }
  /** doigts retenus ici que l'écran ne connaît plus, d'après ses touchers T : leur lever s'est perdu */
  fantomes(T) {
    const L = [...this.p].filter(q => q[1].touch),
      n = L.length - T.length;
    if (n <= 0) return [];
    const P = [...T].map(t => ecran.pt(t)),
      loin = ([, q]) => Math.min(...P.map(o => Math.hypot(o.x - q.x, o.y - q.y)));
    return L.sort((a, b) => loin(b) - loin(a))
      .slice(0, n)
      .map(q => q[0]);
  }
  /** oublie ces doigts s'ils sont encore là ; la carte est reprise sous ceux qui restent */
  chasse(L) {
    const n = this.p.size;
    for (const i of L) this.p.delete(i);
    if (this.p.size === n) return;
    if (!this.p.size || this.g.aiming) return this.vide();
    this.fin = null;
    this.tient();
  }
  /** abandonne la tour portée dont le doigt a disparu */
  oublie() {
    const f = this.porte;
    this.porte = null;
    f?.();
  }
  /** oublie tous les doigts : geste coupé par le système, écran tourné, menu ouvert */
  vide() {
    const g = this.g;
    this.hors = this.fin = null;
    this.oublie();
    this.D = [];
    g.engine.lache();
    this.p.clear();
    if (g.aiming) g.aimUp(true);
  }
  /**
   * Premier doigt de l'écran posé sur un bouton (bande du haut, frise, frappe) : il prend la carte s'il bouge pendant qu'un autre doigt la tient (on
   * pince jusqu'en haut de l'écran), ou s'il sort de ce bouton en glissant ; sorti d'un bouton de frappe, il la vise. Sinon c'est un appui ordinaire.
   */
  quitte(e) {
    const g = this.g,
      h = this.hors,
      { x, y } = ecran.pt(e),
      l = Math.hypot(x - h.x, y - h.y);
    // les deux doigts viennent de se poser : un pincement ; un pouce au repos sur un bouton, lui, peut trembler
    if (!g.active || g.aiming || g.dragging || l < (this.p.size && e.timeStamp - h.t < 1000 ? DEUX : SEUIL)) return;
    const pris = () => this.p.set(e.pointerId, { ...this.doigt(e), sur: false, max: 0, mv: true, seul: false, touch: true, cine: false, tour: null });
    if (!this.p.size) {
      const q = ecran.box(h.el),
        A = g.hud.ab || {},
        a = Object.keys(A).find(k => A[k] === h.el);
      if (x > q.left && x < q.right && y > q.top && y < q.bottom) return;
      this.hors = null;
      if (a) {
        // frappe tirée de son bouton vers la carte, comme une tour de la barre : on vise tout de suite, elle part au lever
        if (!ABILITIES[a].target) return;
        if (g.abil !== a) g.ability(a);
        if (g.abil !== a) return; // pas encore prête
        pris();
        return g.aimDown(x, y, true);
      }
      if (g.abil) return;
      if (g.combat.on) g.stopCombat();
    }
    if (g.abil) return;
    this.hors = null;
    this.sage = false;
    pris();
    g.hud.compo(false);
    this.tient();
  }
  /** heure d'un évènement, dans l'horloge des images ; si les deux ne concordent pas, celle de son arrivée */
  heure(e) {
    const n = performance.now(),
      t = e.timeStamp;
    return t > n - 250 && t < n + 4 ? t : n;
  }
  /** doigt qui se pose */
  doigt(e) {
    const { x, y } = ecran.pt(e),
      { w, h } = ecran,
      t = this.heure(e),
      sur = x < BORD || x > w - BORD || y < BORD || y > h - BORD || e.target !== this.c; // bord de l'écran, ou bouton
    return { x, y, x0: x, y0: y, t0: t, sur, r: new Trace(t, x, y) };
  }
  /** relevés apportés par un évènement, avec ceux que le navigateur a regroupés ; seulement les siens : Safari y met parfois ceux d'un autre doigt */
  releve(q, e) {
    const t = this.heure(e);
    if (t === e.timeStamp)
      for (const c of e.getCoalescedEvents?.() || [])
        if (c.pointerId === e.pointerId && c.timeStamp < t && c.clientX !== undefined) {
          const o = ecran.pt(c, this.o || (this.o = {}));
          q.r.ajoute(c.timeStamp, o.x, o.y);
        }
    ecran.pt(e, q);
    q.r.ajoute(t, q.x, q.y);
  }
  down(e) {
    const g = this.g;
    if (!g.playing) return;
    e.preventDefault();
    if (g.hud?.v?.compo?.hidden === false) g.hud.compo(false); // la composition des vagues s'efface dès que l'on touche la carte
    if (this.un && this.p.size) this.vide(); // premier doigt de l'écran : tout autre est un fantôme
    if (!this.p.size) this.sage = true; // rien n'a encore vraiment bougé : tout peut n'être qu'un toucher
    if (e.target === this.c)
      try {
        this.c.setPointerCapture(e.pointerId);
      } catch {
        /* pointeur déjà relâché */
      }
    const touch = e.pointerType !== 'mouse',
      { x, y } = ecran.pt(e),
      // la caméra de combat rend la main dès le premier contact ; s'il tombe sur une tour, le lever l'ouvrira
      cine = g.combat.on,
      // posé pendant qu'un autre fait glisser la carte : c'est peut-être l'autre pouce qui touche une tour. Il ne pince qu'une fois en mouvement
      autre = [...this.p.values()].some(q => q.mv),
      tour = cine || autre ? g.towerAt(x, y) : null;
    if (cine) g.stopCombat();
    this.p.set(e.pointerId, {
      ...this.doigt(e),
      max: 0,
      mv: false,
      seul: !this.p.size,
      touch,
      cine,
      autre,
      tour,
      bouton: e.target !== this.c
    });
    if (g.abil && !cine) {
      if (this.p.size === 1) return g.aimDown(x, y, touch);
      g.aimUp(true); // deux doigts : on déplace la vue, la frappe reste armée
      for (const q of this.p.values()) q.mv = true;
    }
    this.tient();
  }
  /** les doigts qui comptent : deux au plus, sans le pouce au repos sur un bord, ni celui qui appuie sur un bouton ou une tour pendant un glisser */
  doigts() {
    const L = [...this.p.values()];
    if (L.length < 2) return L;
    const der = L[L.length - 1],
      M = L.filter(q => q.mv || !(q.sur || (q.autre && q.max < DEPART)) || (q !== der && der.t0 - q.t0 < REPOS && !der.sur));
    return M.length ? M.slice(-2) : L.slice(0, 1);
  }
  /** milieu et écart des doigts qui tiennent la carte à l'instant t, dans m */
  pose(t) {
    const m = this.m,
      [a, b] = this.D,
      [p, q] = this.lu || (this.lu = [{}, {}]);
    a.r.lis(t, p);
    (b || a).r.lis(t, q);
    m.x = (p.x + q.x) / 2;
    m.y = (p.y + q.y) / 2;
    m.d = b ? Math.max(30, Math.hypot(p.x - q.x, p.y - q.y)) : 0;
    return m;
  }
  /** les doigts qui tiennent la carte ont changé : elle est reprise sous eux là où elle est, sans saut */
  tient() {
    this.finit();
    const D = this.doigts(),
      E = this.g.engine;
    if (E.held && D.length === this.D.length && D.every((q, i) => q === this.D[i])) return; // les mêmes : leur geste continue
    this.D = D;
    this.neuf = this.sage;
    if (D.length) this.reprend(this.pose(this.t));
  }
  /** la carte est tenue où elle est, sous le point m */
  reprend(m) {
    this.x0 = m.x;
    this.y0 = m.y;
    this.d0 = m.d;
    this.go = false;
    this.r.x = this.r.y = 0;
    this.g.engine.prise(m.x, m.y);
  }
  /**
   * À chaque image, avant la simulation : seul endroit où un geste déplace la vue. Un doigt levé rend la carte à l'heure de son lever, pas avant : elle
   * finit son trajet, puis l'élan le prolonge sans à-coup.
   */
  image(now) {
    const E = this.g.engine;
    this.hor.image(now);
    const t = Math.max(this.t, this.hor.instant(this.D));
    if (this.fin && t >= this.fin.t) this.finit();
    // vol fini (Recentrer, tour montrée à côté de son panneau) alors qu'un doigt est resté posé : il tient de nouveau la carte
    if (!E.held && !E.vol.T && !E._free && !this.fin && this.D.length && this.D.every(q => this.la(q))) this.reprend(this.pose(t));
    if (E.held && this.D.length) this.avance(t);
    else {
      if (!E.elan) return void (this.t = t);
      E.glisse((t - this.t) / 1000);
      this.t = t;
    }
    // tout de suite : la scène trie hommes et décor d'après la caméra avant l'image
    E.place();
    E.cam.updateMatrixWorld();
  }
  /** ce doigt est-il encore posé ? */
  la(q) {
    for (const o of this.p.values()) if (o === q) return true;
    return false;
  }
  /** la carte suit les doigts jusqu'à l'instant t */
  avance(t) {
    const m = this.pose(t),
      r = this.r,
      dx = this.x0 - m.x,
      dy = this.y0 - m.y,
      l = Math.hypot(dx, dy);
    this.t = t;
    if (!this.go) {
      if (m.d) this.go = l >= DEUX || Math.abs(m.d - this.d0) >= DEUX;
      else if (t - this.pince < RESTE) return this.reprend(m);
      else {
        const { sur, mv } = this.D[0];
        if (l < (sur && !mv ? SEUIL : this.neuf ? DEPART : DEUX)) return;
        // doigt resté d'un autre geste, ou parti d'un bord : c'est le point qui est maintenant sous lui qui est tenu, sans rattrapage
        if (sur || !this.neuf) this.reprend(m);
        else {
          r.x = (dx / l) * DEPART;
          r.y = (dy / l) * DEPART;
          r.t = t;
        }
        this.go = true;
      }
    }
    const k = Math.max(0, 1 - (t - r.t) / RATTRAPE) ** 2;
    if (!k) r.x = r.y = 0;
    this.g.engine.suit(m.x + r.x * k, m.y + r.y * k, m.d ? this.d0 / m.d : 1);
  }
  /** un doigt s'est levé : la carte va au bout de son trajet, puis change de main */
  finit() {
    const f = this.fin;
    if (!f) return;
    this.fin = null;
    this.avance(Math.max(this.t, f.t));
    f.puis();
  }
  move(e) {
    const q = this.p.get(e.pointerId);
    if (!q) return;
    e.preventDefault();
    this.releve(q, e);
    if (this.g.aiming) return this.g.aimMove(q.x, q.y);
    q.max = Math.max(q.max, Math.hypot(q.x - q.x0, q.y - q.y0));
    if (q.max > (q.touch ? SEUIL : SOURIS)) {
      q.mv = true;
      this.sage = false;
    }
    if (!this.D.includes(q) && (q.mv || q.autre)) this.tient(); // le doigt au repos s'est mis à bouger
  }
  up(e, cancel) {
    const q = this.p.get(e.pointerId);
    if (!q) return;
    this.finit();
    this.p.delete(e.pointerId);
    const g = this.g,
      E = g.engine,
      t = this.heure(e),
      duo = this.D.length === 2;
    if (g.aiming) return g.aimUp(cancel);
    const tient = this.D.includes(q),
      // il ne reste qu'un pouce au repos : le doigt levé rend la carte comme s'il était seul
      dernier = tient && !duo && q.mv && [...this.p.values()].every(o => o.sur && !o.mv);
    if (this.p.size && !dernier) {
      // un doigt sur deux est levé : l'autre garde la carte
      const tap = !cancel && !q.mv && !q.bouton && t - q.t0 < REPOS && (tient ? !this.go : this.sage || (q.autre && q.tour));
      if (tient && duo && this.go) {
        this.pince = t;
        this.sage = false;
        for (const o of this.D) o.mv = true;
        this.fin = { t, puis: () => this.tient() };
        return;
      }
      if (tap) this.touche(q, q.x0, q.y0);
      if (!E.vol.T) return this.tient();
      this.D = this.doigts(); // la vue se décale pour montrer la tour choisie : la carte sera reprise juste après (image)
      return;
    }
    if (!tient) return;
    if (cancel) return E.lache();
    if (q.mv || !this.sage) {
      const v = q.r.lever(t),
        s = Math.hypot(v.x, v.y) * 1000,
        k = s > 90 && t - this.pince > PINCE ? Math.min(1, 3200 / s) * 1000 : 0,
        x = v.x * k,
        y = v.y * k;
      this.fin = { t: Math.min(t, q.r.q(0).t), puis: () => E.lache(x, y) };
      return;
    }
    // la carte a pu suivre le tremblement du doigt : le point qu'il a touché est maintenant sous (x, y)
    const { x, y } = this.go ? E.M : { x: q.x0, y: q.y0 };
    E.lache();
    // un doigt resté posé pendant que d'autres jouaient ne choisit rien en se levant ; un doigt posé sur un bouton n'appuie que sur lui
    if (!q.bouton && (q.seul || t - q.t0 < REPOS)) this.touche(q, x, y);
  }
  /** simple toucher en (x, y) */
  touche(q, x, y) {
    const g = this.g,
      vu = q.cine || q.tour, // tour relevée quand il s'est posé : la vue a changé depuis
      T = vu ? q.tour : g.towerAt(x, y);
    if (!vu) return g.tap(x, y, T, g.engine.pick(x, y));
    if (T && g.W?.towers.includes(T)) g.pickTower(T);
  }

  // ------------------------------------------------ barre de construction
  /** écran tourné par le jeu : la barre défile sous notre contrôle, car les navigateurs ne s'accordent pas sur le sens du défilement d'un élément tourné */
  sens() {
    const r = ecran.rot ? 'none' : '';
    for (const c of Object.values(this.g.hud?.cards || {})) if (c.style.touchAction !== r) c.style.touchAction = r;
  }
  /** carte de la barre : toucher = armer, tirer vers la carte = glisser-déposer, défiler = laissé au navigateur */
  card(el, type) {
    let s = null;
    // sens du geste : out = vers la carte, side = le long de la barre ; un trait en biais (jusqu’à 59 degrés) construit, au-delà la barre défile
    const dir = (x, y) => {
        const dx = x - s.x,
          dy = y - s.y;
        return this.g.engine.land ? [-dx, Math.abs(dy)] : [-dy, Math.abs(dx)];
      },
      barre = () => this.g.hud.v.tray,
      axe = () => (this.g.engine.land ? 'scrollTop' : 'scrollLeft');
    el.addEventListener('pointerdown', e => {
      if (s && s.on) return; // un second doigt n'interrompt pas la pose en cours
      s = { id: e.pointerId, on: false, roule: false };
      ecran.pt(e, s);
      cancelAnimationFrame(this.file);
      if (ecran.rot) {
        s.s0 = barre()[axe()];
        s.v = 0;
        s.t = e.timeStamp;
        s.q = this.g.engine.land ? s.y : s.x;
      }
    });
    el.addEventListener('pointermove', e => {
      if (!s || e.pointerId !== s.id) return;
      const p = ecran.pt(e),
        [out, side] = dir(p.x, p.y);
      if (!s.on && !s.roule && out > 12 && out > side * 0.6) {
        if (!this.g.beginDrag(type)) {
          s = null;
          return;
        }
        s.on = true;
        this.porte = () => {
          s = null;
          this.g.drop(0, 0, true);
        };
        try {
          el.setPointerCapture(e.pointerId);
        } catch {
          /* sans effet */
        }
      }
      if (s.on) {
        e.preventDefault();
        this.g.drag(p.x, p.y, e.pointerType !== 'mouse');
      } else if (ecran.rot) {
        const q = this.g.engine.land ? p.y : p.x,
          o = this.g.engine.land ? s.y : s.x;
        if (!s.roule && (side < 8 || out > side * 0.6)) return;
        if (!s.roule) {
          s.roule = true;
          try {
            el.setPointerCapture(e.pointerId);
          } catch {
            /* sans effet */
          }
        }
        const dt = Math.max(4, e.timeStamp - s.t);
        s.v += ((s.q - q) / dt - s.v) * Math.min(1, dt / 40);
        s.q = q;
        s.t = e.timeStamp;
        barre()[axe()] = s.s0 + o - q;
      }
    });
    // geste en biais vers la carte : le navigateur le prendrait pour un défilement de la barre et l'interromprait
    el.addEventListener(
      'touchmove',
      e => {
        if (!s || !e.cancelable || e.touches.length > 1) return;
        const p = ecran.pt(e.touches[0]),
          [out, side] = dir(p.x, p.y);
        if (s.on || ecran.rot || (out > 5 && out > side * 0.6)) e.preventDefault();
      },
      { passive: false }
    );
    const end = (e, cancel) => {
      if (!s || e.pointerId !== s.id) return;
      const o = s;
      s = null;
      if (o.on) {
        const p = ecran.pt(e);
        this.porte = null;
        this.g.drop(p.x, p.y, cancel);
        this.skip = e.timeStamp;
      } else if (o.roule) {
        this.skip = e.timeStamp;
        if (!cancel && e.timeStamp - o.t < 45) this.roule(o.v);
      }
    };
    el.addEventListener('pointerup', e => end(e));
    el.addEventListener('pointercancel', e => end(e, true));
    el.addEventListener('click', e => {
      if (e.timeStamp - (this.skip || -999) < 60) return;
      this.g.armTower(type);
    });
  }
  /** élan de la barre tournée : v en points par milliseconde */
  roule(v) {
    const b = this.g.hud.v.tray,
      a = this.g.engine.land ? 'scrollTop' : 'scrollLeft';
    let t0 = performance.now();
    const pas = t => {
      const dt = Math.min(40, Math.max(1, t - t0));
      t0 = t;
      const x = b[a] + v * dt;
      b[a] = x;
      v *= Math.exp(-dt / 260);
      if (Math.abs(v) > 0.03 && Math.abs(b[a] - x) < 1.5) this.file = requestAnimationFrame(pas);
    };
    this.file = requestAnimationFrame(pas);
  }
  key(e) {
    const g = this.g;
    if (!g.playing || e.metaKey || e.ctrlKey) return;
    if (e.key === ' ') {
      e.preventDefault();
      g.togglePause();
    } else if (e.key === 'Escape') g.combat.on ? g.toggleCombat() : g.cancelAim();
    else if (e.key === 'Enter' && g.active) {
      e.preventDefault(); // le bouton d'assaut, resté choisi après un clic, appellerait une seconde vague
      if (!e.repeat) g.arm && g.cell ? g.confirm() : g.callWave();
    } else if (/^[1-9]$/.test(e.key)) {
      const t = Object.keys(g.hud.cards)[+e.key - 1];
      if (t) g.armTower(t);
    } else if (e.key === 'v') g.cycleSpeed();
    else if (e.key === 'c') g.toggleCombat();
  }
}
