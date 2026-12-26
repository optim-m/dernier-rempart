// Champ de bataille autour de la carte : fumées de combat sur les bords, obus perdus, traçantes et éclairs au loin, cendres et papiers dans le vent.
// Discret au repos ; l'intensité suit le nombre d'ennemis vivants. Rien ici ne touche aux règles du jeu.
import * as THREE from '../../vendor/three.min.js';
import { sky } from './engine.js';

const R = (a, b) => a + Math.random() * (b - a);
/** ce que porte le vent, par thème : papiers et cartons des villes, cendres partout où ça brûle */
const PAPER = { ville: 1, cote: 0.4, automne: 0.35, cerisiers: 0.3, foret: 0.25, desert: 0.35, canyon: 0.2, neige: 0.2, jungle: 0.12, volcan: 0.08 };

/** cendres et papiers : un seul lot, trajectoire entièrement calculée par la carte graphique dans une boîte qui suit la caméra */
class Drift {
  constructor(n, papers) {
    const g = (this.g = new THREE.InstancedBufferGeometry()),
      a = new Float32Array(n * 4),
      b = new Float32Array(n * 4);
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -0.72, 0, 1, -0.72, 0, 1, 0.72, 0, -1, 0.72, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    // rangés par seuil d'apparition : on ne dessine que le début de la liste, papiers et cendres mêlés
    for (let i = 0; i < n; i++) {
      const p = Math.floor(((i + 1) * papers) / n) > Math.floor((i * papers) / n);
      a.set([Math.random(), Math.random(), Math.random(), p ? R(0.028, 0.045) : R(0.007, 0.016)], i * 4);
      b.set([Math.random() * 6.28, R(0.6, 1.5), p ? 1 : 0, (i + 0.5) / n], i * 4);
    }
    g.setAttribute('iA', new THREE.InstancedBufferAttribute(a, 4));
    g.setAttribute('iB', new THREE.InstancedBufferAttribute(b, 4));
    this.n = g.instanceCount = n;
    this.m = new THREE.ShaderMaterial({
      uniforms: {
        t: { value: 0 },
        k: { value: 0 },
        o: { value: new THREE.Vector3(5, 0, 9) },
        w: { value: new THREE.Vector2(0.5, 0.2) },
        px: { value: 0.0008 },
        li: { value: new THREE.Color(1, 1, 1) }
      },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      vertexShader: `attribute vec4 iA,iB; uniform float t,k,px; uniform vec3 o; uniform vec2 w; varying vec4 vC; varying float vN; uniform vec3 li;
        void main(){ float P = iB.z, s = iA.w, on = step( iB.w, k ); vec3 B = vec3( 17., 3.4, 24. );
          vec3 q = iA.xyz * B + vec3( w.x * t * iB.y, - t * mix( .10, .16, P ) * iB.y, w.y * t * iB.y ) + vec3( sin( t * .7 * iB.y + iB.x ), sin( t * 1.1 + iB.x * 2. ) * .25, cos( t * .6 * iB.y + iB.x ) ) * mix( .35, .6, P );
          vec3 c = vec3( o.x, 0., o.z - 2. ), p = mod( q - c + B * .5, B ) - B * .5 + c; p.y = mod( q.y, B.y ) + .05;
          float f = smoothstep( 0., .25, p.y - .05 ) * ( 1. - smoothstep( B.y - .6, B.y, p.y ) );
          // culbute : chaque morceau tourne sur lui-même
          float a = t * ( 2.2 + iB.y * 2. ) + iB.x, e = t * 1.3 * iB.y + iB.x * 3.; vec3 X = vec3( cos( e ), 0., sin( e ) ), Y = vec3( -sin( e ) * cos( a ), sin( a ), cos( e ) * cos( a ) ), N = cross( X, Y );
          vec4 v = viewMatrix * vec4( p, 1. ); float m = max( s, px * -v.z * .55 ); v = viewMatrix * vec4( p + ( X * position.x + Y * position.y ) * m, 1. );
          float l = .55 + .45 * abs( N.y ) + .25 * max( 0., N.y * N.x ); vC = vec4( mix( vec3( .10, .095, .09 ) * ( .6 + iB.w ), vec3( .56, .53, .46 ) * l, P ) * li, on * f * mix( .72, .95, P ) * min( 1., s / m * 1.6 ) * smoothstep( mix( .7, 3., P ), mix( 2.2, 6., P ), -v.z ) ); gl_Position = projectionMatrix * v; }`,
      fragmentShader: 'varying vec4 vC; void main(){ gl_FragColor = vC; }'
    });
    this.mesh = new THREE.Mesh(g, this.m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 9;
  }
  dispose() {
    this.g.dispose();
    this.m.dispose();
  }
}

export class Front {
  constructor(st, theme, light) {
    this.st = st;
    this.heat = 0; // 0 calme, 1 bataille générale
    this.tt = R(1, 3); // prochaines traçantes, éclairs, obus perdu
    this.tf = R(1, 3);
    this.ts = R(4, 8);
    this.q = []; // foyers des bords : x, z, hauteur, seuil d'intensité
    this.group = new THREE.Group();
    const k = st.fx.k,
      p = PAPER[theme] ?? 0.3;
    this.drift = new Drift(Math.round(150 * k), Math.round(46 * k * p));
    this.drift.m.uniforms.li.value.copy(light);
    this.group.add(this.drift.mesh);
    this.place();
  }
  /** choisit les foyers des bords : hors de la carte, du côté d'où vient l'ennemi surtout ; jamais devant la route */
  place() {
    const L = [
      [R(0.4, 2.6), R(-3.4, -2.2), 3.4, 0.0],
      [R(7, 9.6), R(-4.2, -2.8), 4.2, 0.12],
      [-1.7, R(4, 7), 2.7, 0.35],
      [11.5, R(6, 10), 2.9, 0.5],
      [R(3.6, 6.4), R(-5, -4), 4.8, 0.65],
      [-1.9, R(11, 14), 2.6, 0.8]
    ];
    // la météo entretient déjà de grands incendies au loin : ici, seulement ce que la bataille ajoute
    const own = sky.blaze ? 0.3 : -1;
    for (const [x, z, h, i] of L) if (i > own) this.q.push({ x, z, h, i, t: 0 });
  }
  dispose() {
    this.drift.dispose();
  }
  step(dt, W, cam) {
    const st = this.st,
      F = st.fx,
      D = this.drift.m.uniforms,
      run = W.enemies.length > 0,
      goal = run ? Math.min(1, 0.18 + W.enemies.length / 110) : 0;
    this.heat += (goal - this.heat) * Math.min(1, dt * (goal > this.heat ? 0.5 : 0.12));
    const h = this.heat;
    D.t.value += dt;
    D.k.value = (0.1 + 0.9 * h) * (0.7 + 0.3 * (st.sce ? st.sce.pres : 1)); // plus rares en vue d'ensemble, où ils ne font qu'un point
    this.drift.g.instanceCount = Math.ceil(D.k.value * this.drift.n);
    D.o.value.set(cam.x, 0, cam.z);
    D.px.value = F.px;
    this.drift.mesh.visible = h > 0.02;
    if (dt <= 0) return;
    // fumées de combat : une colonne en remplace une autre, en fondu
    for (const q of this.q) {
      q.t -= dt;
      if (q.t > 0 || (q.i && h < q.i * 0.8) || F.col.L.length > 11) continue;
      const T = R(15, 20),
        y = Math.max(-0.1, F.h(q.x, q.z));
      F.stack(q.x + R(-0.2, 0.2), y, q.z, q.h * R(0.9, 1.15), T, R(0.1, 0.2), 0.5 + 0.12 * h, { s0: 0.86, fin: 0.28, fout: 0.4 });
      q.t = T * 0.66;
    }
    const pace = 0.12 + 0.88 * h;
    this.tf -= dt * pace;
    if (this.tf <= 0) {
      this.tf = R(0.5, 1.7);
      this.glare(h);
    }
    this.tt -= dt * pace;
    if (this.tt <= 0) {
      this.tt = R(0.7, 2.2);
      this.fire(h);
    }
    this.ts -= dt * (h > 0.05 ? 0.25 + 0.75 * h : 0);
    if (this.ts <= 0) {
      this.ts = R(2.2, 5);
      this.stray(h);
    }
  }
  /** éclair d'artillerie derrière la lisière ; le grondement arrive un peu après */
  glare(h) {
    const st = this.st,
      F = st.fx,
      x = R(-4, 14),
      z = R(-8, -4.5),
      n = 1 + ((Math.random() * 2.4 * (0.4 + h)) | 0),
      s = R(1.2, 2.4);
    for (let i = 0; i < n; i++) {
      const w = i * R(0.07, 0.2),
        a = R(0.5, 1) * (0.5 + 0.5 * h);
      F.gglow.add({ wait: w, x: x + R(-0.8, 0.8), y: 0.3, z, k: 1, s0: s, s1: s * 1.2, life: 0.13, r: 0.8 * a, g: 0.5 * a, b: 0.22 * a, fout: 0.8 });
      F.glow.add({ wait: w, x: x + R(-0.8, 0.8), y: 0.7, z, s0: s * 0.6, s1: s * 0.7, life: 0.11, r: 0.7 * a, g: 0.46 * a, b: 0.23 * a, fout: 0.8 });
    }
    if (st.demo || st.t - (this.snd || -9) < 2.2) return;
    this.snd = st.t;
    st.later(R(0.3, 0.8), () => st.audio.play('explosion_far', x, z, 0.16 + 0.2 * h, R(0.8, 1.05)));
  }
  /** rafale lointaine qui traverse les bords de la carte, rouge ou verte selon le camp */
  fire(h) {
    const F = this.st.fx,
      top = Math.random() < 0.7,
      side = Math.random() < 0.5 ? -1 : 1,
      n = 3 + ((Math.random() * (3 + 6 * h)) | 0),
      c = Math.random() < 0.5 ? [3, 0.8, 0.25] : [0.7, 2.2, 0.5],
      gap = R(0.06, 0.11);
    let ax, az, bx, bz;
    if (top) {
      ax = side < 0 ? R(-4, 0) : R(10, 14);
      az = R(-5.5, -2.2);
      bx = 10 - ax + R(-3, 3);
      bz = az + R(-1.6, 1.2);
    } else {
      ax = side < 0 ? R(-3, -1.4) : R(11.4, 13);
      az = R(-3, 4);
      bx = ax + R(-0.7, 0.7);
      bz = az + R(6, 11);
    }
    for (let i = 0; i < n; i++)
      F.tr.put(
        ax,
        0.55,
        az,
        bx + R(-0.5, 0.5),
        R(0.5, 1.7),
        bz + R(-0.5, 0.5),
        0.008,
        c[0],
        c[1],
        c[2],
        24,
        0.75,
        i * gap + R(0, 0.02),
        0.75,
        0,
        0.5
      );
  }
  /** obus perdu : il tombe à l'écart, sur les bords, jamais sur la route ni sur une tour */
  stray(h) {
    const st = this.st,
      F = st.fx,
      M = st.world.map;
    for (let i = 0; i < 6; i++) {
      const q = Math.random(),
        x = q < 0.3 ? R(-2.4, -0.5) : q < 0.6 ? R(10.5, 12.4) : R(-1.5, 11.5),
        z = q < 0.6 ? R(-2.5, 15.5) : R(-4.6, -0.8);
      if (M.pathDist && M.pathDist(x, z) < 1.5) continue;
      if (M.hq && Math.hypot(M.hq.x - x, M.hq.z - z) < 2.4) continue;
      let near = false;
      for (const t of st.world.towers) if (Math.hypot(t.x - x, t.z - z) < 1.3) near = true;
      if (near) continue;
      const s = R(1.5, 2.5);
      F.burst(x, z, s, { fire: 0.7, col: Math.random() < 0.3 ? 7 : 0 });
      st.quake(x, z, s * 0.4, 1, 'arty');
      if (!st.demo) st.audio.play('explosion1', x, z, 0.22 + 0.12 * h, R(0.75, 0.95));
      return;
    }
  }
}
