// Gestes : glisser pour déplacer, pincer pour zoomer, toucher pour choisir, toucher deux fois pour voir de près, glisser une carte pour construire.
//
// La carte suit le doigt dès qu'il bouge ; un toucher qui a tremblé de moins de SEUIL points choisit quand même, à l'endroit exact où il s'est posé.
// La vue elle-même (point tenu, bornes, élan) est dans render/camera.js : ici on ne fait que lire les doigts.
import { ecran } from './ecran.js';
import { ABILITIES } from '../data/tech.js';

/** au-delà, un doigt posé ne choisit plus : il déplace (points) */
const SEUIL = 14,
  SOURIS = 5,
  DEPART = 4, // la carte commence à suivre ; l'écart se résorbe en un dixième de seconde
  DOUBLE = 310, // double appui : temps entre les deux (ms) et distance (points)
  PRES = 34;
/** pouce qui tient le téléphone : posé près d'un bord depuis un moment sans bouger, il ne compte pas comme un doigt de plus */
const BORD = 30,
  REPOS = 450;

export class Input {
  constructor(g, canvas) {
    this.g = g;
    this.c = canvas;
    this.p = new Map();
    this.hors = null; // premier doigt posé sur un bouton, pas sur la carte
    this.porte = null; // tour tirée de la barre : de quoi l'abandonner si son lever se perd
    this.R = Array.from({ length: 12 }, () => ({ t: 0, x: 0, y: 0, l: 0 })); // derniers relevés du geste, pour l'élan
    this.n = 0;
    this.m = { x: 0, y: 0, d: 0 }; // point qui tient la carte, écart des doigts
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
    app.addEventListener('pointerdown', e => e.isPrimary && this.oublie(), true);
    app.addEventListener('pointerdown', e => {
      if (e.isPrimary) this.hors = this.mange = null; // nouveau geste
      if (e.target === canvas || !g.playing || g.aiming || g.dragging || e.target.closest?.('.tray,.panel,.screens')) return;
      if (e.isPrimary && e.pointerType !== 'mouse') this.hors = { id: e.pointerId, el: e.target.closest('button') || e.target, ...ecran.pt(e) };
      else if (!e.isPrimary && this.p.size) this.down(e);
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
      leve = e => {
        if (e.touches.length || !(this.p.size || this.porte)) return;
        const L = [...this.p].filter(q => q[1].touch).map(q => q[0]),
          P = this.porte;
        setTimeout(() => (L.some(i => this.p.has(i)) || (P && P === this.porte)) && vide(), 60);
      };
    addEventListener('blur', vide);
    document.addEventListener('visibilitychange', () => document.hidden && vide());
    for (const t of ['touchend', 'touchcancel']) document.addEventListener(t, leve, { passive: true });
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
   * Appuis que les navigateurs perdent : bouton tenu plus d'une demi-seconde (pouce posé, téléphone occupé), ou touché d'un second doigt pendant qu'un
   * autre tient la carte. Le clic part au lever, si le doigt n'a jamais quitté le bouton : une tour tirée puis ramenée sur sa carte reste annulée.
   */
  tenus(app) {
    const B = new Map(); // doigts posés sur un bouton
    let vrai = 0, // dernier clic donné par le navigateur, et dernier clic donné ici
      faux = -1e9,
      el = null;
    app.addEventListener('pointerdown', e => {
      const q = e.pointerType !== 'mouse' && e.target.closest?.('button');
      if (e.isPrimary) B.clear();
      if (q) B.set(e.pointerId, { q, t: e.isPrimary ? e.timeStamp : -1e9, ...ecran.pt(e) });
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
      if (!o || e.timeStamp - o.t < 350) return;
      const p = ecran.pt(e),
        { x, y } = p,
        c = ecran.box(o.q),
        n = performance.now();
      if (loin(o, p) || x < c.left || x > c.right || y < c.top || y > c.bottom) return;
      setTimeout(() => {
        if (vrai >= n || !o.q.isConnected) return;
        el = o.q;
        el.click();
        faux = performance.now();
      }, 90);
    });
    app.addEventListener(
      'click',
      e => {
        if (!e.isTrusted) return;
        vrai = performance.now();
        if (vrai - faux > 400 || e.target.closest?.('button') !== el) return;
        e.stopPropagation(); // le clic arrive finalement, en retard : il a déjà compté
        e.preventDefault();
      },
      true
    );
  }

  // ------------------------------------------------ doigts sur la carte
  /** abandonne la tour portée dont le doigt a disparu */
  oublie() {
    const f = this.porte;
    this.porte = null;
    f?.();
  }
  /** oublie tous les doigts : geste coupé par le système, écran tourné, menu ouvert */
  vide() {
    const g = this.g;
    this.hors = null;
    this.oublie();
    if (!this.p.size) return;
    this.p.clear();
    this.duo = null;
    if (g.aiming) g.aimUp(true);
    g.engine.lache();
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
    if (!g.active || g.aiming || g.dragging || l < (this.p.size ? DEPART : SEUIL)) return;
    const pris = () =>
      this.p.set(e.pointerId, { x, y, x0: x, y0: y, t0: e.timeStamp, max: 0, mv: true, seul: false, touch: true, cine: false, tour: null });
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
    this.tient(e.timeStamp);
  }
  down(e) {
    const g = this.g;
    if (!g.playing) return;
    e.preventDefault();
    if (g.hud?.v?.compo?.hidden === false) g.hud.compo(false); // la composition des vagues s'efface dès que l'on touche la carte
    if (e.isPrimary && this.p.size) this.vide(); // premier doigt de l'écran : tout autre est un fantôme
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
      tour = cine ? g.towerAt(x, y) : null;
    if (cine) g.stopCombat();
    this.p.set(e.pointerId, {
      x,
      y,
      x0: x,
      y0: y,
      t0: e.timeStamp,
      max: 0,
      mv: false,
      seul: !this.p.size,
      touch,
      cine,
      tour,
      bouton: e.target !== this.c
    });
    if (g.abil && !cine) {
      if (this.p.size === 1) return g.aimDown(x, y, touch);
      g.aimUp(true); // deux doigts : on déplace la vue, la frappe reste armée
      for (const q of this.p.values()) q.mv = true;
    }
    this.tient(e.timeStamp);
  }
  /** les doigts qui comptent : deux au plus, sans le pouce au repos sur un bord */
  doigts() {
    const L = [...this.p.values()];
    if (L.length < 2) return L;
    const der = L[L.length - 1],
      { w, h } = ecran,
      M = L.filter(q => q === der || q.mv || der.t0 - q.t0 < REPOS || (q.x0 > BORD && q.x0 < w - BORD && q.y0 > BORD && q.y0 < h - BORD) || q.compte);
    return M.slice(-2);
  }
  /** point qui tient la carte et écart des doigts, dans m */
  pose() {
    const m = this.m,
      [a, b] = this.D;
    if (!a) return m;
    m.x = b ? (a.x + b.x) / 2 : a.x;
    m.y = b ? (a.y + b.y) / 2 : a.y;
    m.d = b ? Math.max(30, Math.hypot(a.x - b.x, a.y - b.y)) : 0;
    return m;
  }
  /** le nombre de doigts a changé : la carte est reprise sous eux, sans saut */
  tient(t) {
    this.D = this.doigts();
    const m = this.pose();
    this.d0 = m.d;
    this.go = false;
    this.x0 = m.x;
    this.y0 = m.y;
    this.n = 0;
    this.g.engine.prise(m.x, m.y);
    this.releve(t);
  }
  releve(t) {
    const q = this.R[this.n++ % this.R.length],
      m = this.m;
    q.t = t;
    q.x = m.x;
    q.y = m.y;
    q.l = m.d ? Math.log(m.d) : 0;
  }
  move(e) {
    const q = this.p.get(e.pointerId);
    if (!q) return;
    e.preventDefault();
    const g = this.g,
      E = g.engine;
    ecran.pt(e, q);
    if (g.aiming) return g.aimMove(q.x, q.y);
    q.max = Math.max(q.max, Math.hypot(q.x - q.x0, q.y - q.y0));
    if (q.max > (q.touch ? SEUIL : SOURIS)) {
      q.mv = true;
      this.sage = false;
    }
    if (!this.D.includes(q)) {
      if (!q.mv) return;
      q.compte = true; // le pouce au repos s'est mis à bouger
      this.tient(e.timeStamp);
    }
    const m = this.pose();
    this.releve(e.timeStamp);
    if (m.d && this.go) this.sage = false;
    if (!this.go) {
      const dx = this.x0 - m.x,
        dy = this.y0 - m.y;
      if (Math.hypot(dx, dy) < DEPART && !(m.d && Math.abs(m.d - this.d0) > DEPART)) return;
      this.go = true;
      return E.suit(m.x, m.y, m.d ? this.d0 / m.d : 1, dx, dy);
    }
    E.suit(m.x, m.y, m.d ? this.d0 / m.d : 1);
  }
  /** vitesse du geste au lever, sur les 80 dernières millisecondes ; un doigt arrêté avant d'être levé ne lance rien */
  vitesse(t) {
    const v = this.V || (this.V = { x: 0, y: 0, l: 0 }),
      R = this.R,
      n = this.n,
      z = R[(n - 1) % R.length];
    v.x = v.y = v.l = 0;
    if (n < 2 || t - z.t > 45) return v;
    let a = z;
    for (let i = 2; i <= Math.min(n, R.length); i++) {
      const q = R[(n - i) % R.length];
      if (z.t - q.t > 85) break;
      a = q;
    }
    const s = Math.max(16, z.t - a.t) / 1000;
    v.x = (z.x - a.x) / s;
    v.y = (z.y - a.y) / s;
    v.l = -(z.l - a.l) / s; // doigts qui s'écartent : la distance diminue
    return v;
  }
  up(e, cancel) {
    const q = this.p.get(e.pointerId);
    if (!q) return;
    const g = this.g,
      E = g.engine,
      t = e.timeStamp,
      duo = this.D?.length === 2 && this.D.includes(q),
      go = this.go;
    this.p.delete(e.pointerId);
    if (g.aiming) return g.aimUp(cancel);
    if (!this.D?.includes(q)) return;
    const v = this.vitesse(t);
    if (this.p.size) {
      // un doigt sur deux est levé : l'autre garde la carte ; s'il se lève aussitôt, le zoom finit sur son élan
      const m = duo && this.pose();
      this.duo = duo && go && !cancel ? { t, l: Math.abs(v.l) > 0.5 ? v.l : 0, x: m.x, y: m.y } : null;
      const tap = !cancel && !q.mv && !q.bouton && t - q.t0 < REPOS && !go;
      if (go && duo) for (const o of this.p.values()) o.mv = true;
      if (tap) this.touche(q, t, q.x0, q.y0);
      this.tient(t);
      return;
    }
    const d = this.duo;
    this.duo = null;
    if (cancel) return E.lache();
    if (d && t - d.t < 130 && !go) {
      E.prise(d.x, d.y); // l'élan garde le milieu des deux doigts, pas le dernier levé
      return E.lache(0, 0, d.l);
    }
    if (q.mv || !this.sage) {
      const s = Math.hypot(v.x, v.y),
        k = s > 90 ? Math.min(1, 3200 / s) : 0;
      return E.lache(v.x * k, v.y * k);
    }
    // la carte a pu suivre le tremblement du doigt : on lit sous lui le point qu'il a touché, puis la vue reprend sa place
    const { x, y, rx, ry } = E.M;
    // un doigt resté posé pendant que d'autres jouaient ne choisit rien en se levant ; un doigt posé sur un bouton n'appuie que sur lui
    if (!q.bouton && (q.seul || t - q.t0 < REPOS)) this.touche(q, t, x + rx, y + ry);
    else E.annule();
  }
  /** simple toucher en (x, y) */
  touche(q, t, x, y) {
    const g = this.g,
      E = g.engine,
      T = q.cine ? q.tour : g.towerAt(x, y),
      p = q.cine ? null : E.pick(x, y);
    E.annule();
    if (q.cine) {
      this.tapT = 0;
      if (T && g.W?.towers.includes(T)) g.pickTower(T);
      return;
    }
    if (t - (this.tapT || -999) < DOUBLE && this.sol && !T && !g.arm && !g.abil && Math.hypot(q.x0 - this.tx, q.y0 - this.ty) < PRES) {
      this.tapT = 0;
      return g.toggleZoom(x, y, p);
    }
    // seul un premier appui sur du terrain, sans panneau ouvert ni tour en main, peut commencer un double appui
    this.sol = !g.arm && !g.abil && !g.tower && !T;
    this.tapT = t;
    this.tx = q.x0;
    this.ty = q.y0;
    g.tap(x, y, T, p);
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
    else if (e.key === 'Enter') g.arm && g.cell ? g.confirm() : g.callWave();
    else if (/^[1-9]$/.test(e.key)) {
      const t = Object.keys(g.hud.cards)[+e.key - 1];
      if (t) g.armTower(t);
    } else if (e.key === 'v') g.cycleSpeed();
    else if (e.key === 'c') g.toggleCombat();
  }
}
