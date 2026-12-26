// Gestes : glisser pour déplacer, pincer pour zoomer, toucher pour choisir, toucher deux fois pour voir de près, glisser une carte pour construire.
export class Input {
  constructor(g, canvas) {
    this.g = g;
    this.c = canvas;
    this.p = new Map();
    this.pinch = 0;
    const on = (t, f) => canvas.addEventListener(t, f, { passive: false });
    on('pointerdown', e => this.down(e));
    on('pointermove', e => this.move(e));
    on('pointerup', e => this.up(e));
    on('pointercancel', e => this.up(e, true));
    // pas de clic après un appui sur la carte : il tomberait sur le panneau ou la barre que cet appui vient d'ouvrir
    on('touchend', e => e.cancelable && e.preventDefault());
    on('wheel', e => {
      e.preventDefault();
      if (!g.playing) return;
      g.stopCombat();
      g.engine.zoomAt(Math.exp(e.deltaY * 0.0012), e.clientX, e.clientY);
    });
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
        if (e.cancelable && n - lt < 320 && !e.target.closest?.('input,textarea,button')) e.preventDefault();
        lt = n;
      },
      { passive: false }
    );
    addEventListener('keydown', e => this.key(e));
  }
  down(e) {
    const g = this.g;
    if (!g.playing) return;
    e.preventDefault();
    try {
      this.c.setPointerCapture(e.pointerId);
    } catch {
      /* pointeur déjà relâché */
    }
    const E = g.engine;
    // la caméra de combat rend la main dès le premier contact ; ce toucher-là ne choisit rien
    const cine = g.combat.on;
    if (cine) g.stopCombat();
    E.held = true;
    E.fling(0, 0);
    this.vx = this.vy = 0;
    this.vt = e.timeStamp;
    this.p.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, mv: this.p.size > 0, cine });
    if (this.p.size === 2) {
      for (const q of this.p.values()) q.mv = true;
      this.pinch = this.span();
      g.aimUp(true); // deux doigts : on déplace la vue, la frappe reste armée
    } else if (g.abil && !cine) g.aimDown(e.clientX, e.clientY, e.pointerType !== 'mouse');
  }
  span() {
    const [a, b] = [...this.p.values()];
    return { d: Math.max(24, Math.hypot(a.x - b.x, a.y - b.y)), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  }
  move(e) {
    const q = this.p.get(e.pointerId);
    if (!q) return;
    e.preventDefault();
    const x = q.x,
      y = q.y,
      E = this.g.engine;
    q.x = e.clientX;
    q.y = e.clientY;
    if (this.g.aiming) return this.g.aimMove(q.x, q.y);
    if (!q.mv && Math.hypot(q.x - q.x0, q.y - q.y0) > 10) q.mv = true;
    if (!q.mv) {
      // rien n'a encore bougé : le premier déplacement part du point touché
      q.x = x;
      q.y = y;
      return;
    }
    if (this.p.size === 1) {
      // vitesse du doigt, lissée, pour l'élan au lâcher
      const dt = Math.max(4, e.timeStamp - this.vt),
        k = Math.min(1, dt / 45);
      this.vx += (((q.x - x) * 1000) / dt - this.vx) * k;
      this.vy += (((q.y - y) * 1000) / dt - this.vy) * k;
      this.vt = e.timeStamp;
      E.grab(x, y, q.x, q.y);
    } else if (this.p.size === 2) {
      const n = this.span(),
        o = this.pinch;
      E.grab(o.x, o.y, n.x, n.y, o.d / n.d);
      this.pinch = n;
    }
  }
  up(e, cancel) {
    const q = this.p.get(e.pointerId);
    if (!q) return;
    this.p.delete(e.pointerId);
    const g = this.g,
      E = g.engine;
    if (this.p.size === 1)
      for (const o of this.p.values()) {
        o.mv = true;
        this.vx = this.vy = 0;
      }
    if (!this.p.size) {
      E.held = false;
      // un doigt arrêté avant d'être levé ne lance rien
      if (q.mv && !cancel && e.timeStamp - this.vt < 60 && Math.hypot(this.vx, this.vy) > 120) E.fling(this.vx, this.vy);
      if (E.goal.dist > E.fitDist * 0.97) E.reset(); // presque toute la carte : la vue d'ensemble se remet en place
    }
    if (g.aiming) return g.aimUp(cancel);
    if (q.mv || cancel || q.cine) return;
    const n = e.timeStamp;
    if (n - (this.tapT || 0) < 300 && Math.hypot(q.x - this.tx, q.y - this.ty) < 30 && !g.arm && !g.abil) {
      this.tapT = 0;
      return g.toggleZoom(q.x, q.y);
    }
    this.tapT = n;
    this.tx = q.x;
    this.ty = q.y;
    g.tap(q.x, q.y);
  }
  /** carte de la barre : toucher = armer, tirer vers la carte = glisser-déposer, défiler = laissé au navigateur */
  card(el, type) {
    let s = null;
    // sens du geste : out = vers la carte, side = le long de la barre ; un trait en biais (jusqu’à 59 degrés) construit, au-delà la barre défile
    const dir = (x, y) => {
      const dx = x - s.x,
        dy = y - s.y;
      return this.g.engine.land ? [-dx, Math.abs(dy)] : [-dy, Math.abs(dx)];
    };
    el.addEventListener('pointerdown', e => {
      s = { id: e.pointerId, x: e.clientX, y: e.clientY, on: false };
    });
    el.addEventListener('pointermove', e => {
      if (!s || e.pointerId !== s.id) return;
      const [out, side] = dir(e.clientX, e.clientY);
      if (!s.on && out > 14 && out > side * 0.6) {
        if (!this.g.beginDrag(type)) {
          s = null;
          return;
        }
        s.on = true;
        try {
          el.setPointerCapture(e.pointerId);
        } catch {
          /* sans effet */
        }
      }
      if (s.on) {
        e.preventDefault();
        this.g.drag(e.clientX, e.clientY, e.pointerType !== 'mouse');
      }
    });
    // geste en biais vers la carte : le navigateur le prendrait pour un défilement de la barre et l'interromprait
    el.addEventListener(
      'touchmove',
      e => {
        if (!s || !e.cancelable || e.touches.length > 1) return;
        const [out, side] = dir(e.touches[0].clientX, e.touches[0].clientY);
        if (s.on || (out > 5 && out > side * 0.6)) e.preventDefault();
      },
      { passive: false }
    );
    const end = (e, cancel) => {
      if (!s || e.pointerId !== s.id) return;
      const o = s;
      s = null;
      if (o.on) {
        this.g.drop(e.clientX, e.clientY, cancel);
        this.skip = e.timeStamp;
      }
    };
    el.addEventListener('pointerup', e => end(e));
    el.addEventListener('pointercancel', e => end(e, true));
    el.addEventListener('click', e => {
      if (e.timeStamp - (this.skip || -999) < 60) return;
      this.g.armTower(type);
    });
  }
  key(e) {
    const g = this.g;
    if (!g.playing || e.metaKey || e.ctrlKey) return;
    if (e.key === ' ') {
      e.preventDefault();
      g.pause();
    } else if (e.key === 'Escape') g.combat.on ? g.toggleCombat() : g.cancelAim();
    else if (e.key === 'Enter') g.arm && g.cell ? g.confirm() : g.callWave();
    else if (/^[1-9]$/.test(e.key)) {
      const t = Object.keys(g.hud.cards)[+e.key - 1];
      if (t) g.armTower(t);
    } else if (e.key === 'v') g.cycleSpeed();
    else if (e.key === 'c') g.toggleCombat();
  }
}
