// Gestes : glisser pour déplacer, pincer pour zoomer, toucher pour choisir, glisser une carte pour construire.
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
      if (g.playing) g.engine.zoomAt(Math.exp(e.deltaY * 0.0012), e.clientX, e.clientY);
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
    if (!this.g.playing) return;
    e.preventDefault();
    try {
      this.c.setPointerCapture(e.pointerId);
    } catch {
      /* pointeur déjà relâché */
    }
    this.p.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, mv: this.p.size > 0 });
    if (this.p.size === 2) {
      for (const q of this.p.values()) q.mv = true;
      this.pinch = this.span();
    }
  }
  span() {
    const [a, b] = [...this.p.values()];
    return { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  }
  move(e) {
    const q = this.p.get(e.pointerId);
    if (!q) return;
    e.preventDefault();
    const dx = e.clientX - q.x,
      dy = e.clientY - q.y;
    q.x = e.clientX;
    q.y = e.clientY;
    if (!q.mv && Math.hypot(q.x - q.x0, q.y - q.y0) > 10) q.mv = true;
    if (!q.mv) return;
    if (this.p.size === 1) this.g.engine.pan(dx, dy);
    else if (this.p.size === 2) {
      const n = this.span(),
        o = this.pinch;
      this.g.engine.zoomAt(o.d / n.d, n.x, n.y);
      this.g.engine.pan(n.x - o.x, n.y - o.y);
      this.pinch = n;
    }
  }
  up(e, cancel) {
    const q = this.p.get(e.pointerId);
    if (!q) return;
    this.p.delete(e.pointerId);
    if (this.p.size === 1) for (const o of this.p.values()) o.mv = true;
    if (!q.mv && !cancel) {
      const n = e.timeStamp;
      if (n - (this.tapT || 0) < 300 && Math.hypot(q.x - this.tx, q.y - this.ty) < 26 && !this.g.arm && !this.g.tower) {
        this.g.toggleZoom(q.x, q.y);
        this.tapT = 0;
        return;
      }
      this.tapT = n;
      this.tx = q.x;
      this.ty = q.y;
      this.g.tap(q.x, q.y);
    }
  }
  /** carte de la barre : toucher = armer, tirer vers la carte = glisser-déposer, défiler = laissé au navigateur */
  card(el, type) {
    let s = null;
    // sens du geste : out = vers la carte, side = le long de la barre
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
      if (!s.on && out > 14 && out > side * 0.8) {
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
        if (s.on || (out > 5 && out > side * 0.8)) e.preventDefault();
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
    } else if (e.key === 'Escape') g.disarm();
    else if (e.key === 'Enter') g.arm && g.cell ? g.confirm() : g.callWave();
    else if (/^[1-9]$/.test(e.key)) {
      const t = Object.keys(g.hud.cards)[+e.key - 1];
      if (t) g.armTower(t);
    } else if (e.key === 'v') g.cycleSpeed();
  }
}
