// Météo et vie du décor : neige, pluie, cendres, sable, pétales, feuilles, lucioles, brume, oiseaux.
// Tout est calculé dans les nuanceurs à partir du temps : aucun travail par particule côté processeur. Peu de grains, petits : le temps qu'il fait se
// comprend, il ne se met jamais devant les troupes. Aucun voile ni nappe étalés sur l'image : ce sont eux qui coûtent (la brume est dans les matières).
import * as THREE from '../../vendor/three.min.js';
import { sky } from './engine.js';
import { Blaze } from './blaze.js';
import { mist } from './leger.js';

/**
 * n : nombre ; v : vitesse ; s : largeur vue d'ensemble, en points d'écran ; c, c2 : couleurs extrêmes ; a : opacité ; box : volume ;
 * near : distance (cases) où une particule est entièrement visible, elle s'efface en approchant ;
 * form : 0 point, 1 pétale, 2 feuille ; st : allongement dans le sens de la chute (flou de bougé) ; cap : grossissement au plus en approchant.
 * Règle : une ambiance, jamais un objet. Rien à moins de deux cases de l'objectif, et rien de plus gros qu'une main à côté d'un soldat.
 */
export const CFG = {
  snow: { n: 760, v: [0.35, -1.1, 0.2], s: 2.6, c: [0.93, 0.95, 1], a: 0.85, sway: 0.5, st: 1.6, near: 4.5, box: [30, 11, 38] },
  blizzard: { n: 1700, v: [4.6, -2.0, 1.4], s: 2.3, c: [0.93, 0.95, 1], a: 0.62, sway: 0.35, st: 4, near: 4, box: [30, 10, 38] },
  ash: { n: 380, v: [0.5, -0.42, 0.25], s: 2.6, c: [0.045, 0.04, 0.038], c2: [0.2, 0.18, 0.168], a: 0.75, sway: 0.7, ember: 1, form: 3 },
  sand: { n: 700, v: [6.5, -0.35, 1.2], s: 2.0, c: [0.95, 0.76, 0.48], a: 0.36, sway: 0.3, st: 5 },
  rain: { n: 850, v: [1.0, -17, 0.3], s: 0, c: [0.7, 0.78, 0.87], a: 0.3, line: 0.55 },
  petals: { n: 260, v: [0.95, -0.55, 0.35], s: 3.6, c: [0.95, 0.56, 0.71], c2: [0.96, 0.83, 0.88], a: 0.95, sway: 0.6, form: 1, cap: 1.9, near: 5 },
  leaves: { n: 130, v: [1.15, -0.8, 0.4], s: 4, c: [0.62, 0.13, 0.04], c2: [0.8, 0.5, 0.1], a: 0.95, sway: 0.7, form: 2 },
  fireflies: { n: 90, v: [0.12, 0.03, 0.1], s: 3, c: [1.5, 2.6, 0.45], a: 0.95, sway: 0.9, box: [30, 2.6, 38], blink: 1, cap: 1.6 }
};
// couleur, envergure (cases : une mouette fait 1,3 m, un corbeau 0,9 m), battement, nombre, bande serrée
const BIRDS = {
  birds: { c: [0.1, 0.1, 0.11], c2: [0.2, 0.19, 0.18], span: 0.26, beat: 9, n: 9 },
  gulls: { c: [0.78, 0.79, 0.8], c2: [0.42, 0.45, 0.5], span: 0.36, beat: 4.2, n: 8 },
  parrots: { c: [0.72, 0.1, 0.06], c2: [0.07, 0.26, 0.62], span: 0.28, beat: 11, n: 6 }
};

export { mist };

export class Weather {
  constructor(kind, k = 1) {
    this.kind = kind;
    this.group = new THREE.Group();
    this.objs = [];
    this.mats = [];
    this.semis = []; // grains tirés au hasard : n'importe quelle partie du lot en donne une image fidèle, plus clairsemée
    this.t = Math.random() * 60;
    const T = sky.T || {},
      life = (sky.skin && sky.skin.life) || [],
      night = T.night || 0,
      bad = kind === 'rain' || kind === 'blizzard' || kind === 'sand';
    if (CFG[kind]) this.points(CFG[kind], k);
    mist.x = kind === 'mist' ? 0.22 : 0;
    if (kind === 'rain') this.splash(k);
    for (const n of life) {
      if (BIRDS[n]) {
        if (!bad && night < 0.6) this.birds(BIRDS[n]);
      } else if (n === 'fireflies' ? night > 0.8 && !bad : CFG[n] && (!bad || n === 'petals' || n === 'leaves')) this.points(CFG[n], k); // lucioles : la nuit
    }
    this.fires(kind === 'blizzard' ? 0 : T.burn || 0, bad ? 0.9 : 1, k);
  }
  add(o, order = 12) {
    o.frustumCulled = false;
    o.renderOrder = order;
    this.objs.push(o);
    this.mats.push(o.material.uniforms);
    this.group.add(o);
  }
  points(c, k) {
    const n = Math.round(c.n * k),
      g = new THREE.BufferGeometry(),
      m = c.line ? 2 : 1,
      p = new Float32Array(n * m * 3),
      e = new Float32Array(n * m);
    for (let i = 0; i < n; i++) {
      const a = [Math.random(), Math.random(), Math.random()];
      for (let j = 0; j < m; j++) {
        p.set(a, (i * m + j) * 3);
        e[i * m + j] = c.line ? j : Math.random();
      }
    }
    g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    g.setAttribute('e', new THREE.BufferAttribute(e, 1));
    const u = {
        t: { value: 0 },
        v: { value: new THREE.Vector3(...c.v) },
        c: { value: new THREE.Vector3(...c.c) },
        c2: { value: new THREE.Vector3(...(c.c2 || c.c)) },
        B: { value: new THREE.Vector3(...(c.box || [30, 13, 38])) },
        a: { value: c.a },
        o: { value: new THREE.Vector3(5, 0, 9) },
        s: { value: c.s },
        st: { value: c.st || 1 },
        cap: { value: c.cap || 2.2 },
        nr: { value: c.near || 6 },
        px: { value: 1 },
        sw: { value: c.sway || 0 },
        em: { value: c.ember || 0 },
        bk: { value: c.blink || 0 },
        lit: { value: c.ember || c.blink ? 1 : 1 - 0.55 * (sky.night || 0) },
        ln: { value: c.line || 0 }
      },
      form = c.form || 0;
    const mat = new THREE.ShaderMaterial({
      uniforms: u,
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      // les grains sont fixes dans le monde : ils ne suivent pas la caméra quand la vue glisse
      vertexShader: `attribute float e; uniform float t,s,px,sw,ln,st,cap,nr; uniform vec3 v,o,B; varying float f,k; varying vec3 dr; void main(){
        vec3 q = fract( position + ( v * t * ( ln > 0. ? 1. : .7 + .6 * fract( e * 7.3 ) ) - o ) / B ), w = ( q - vec3( .5, 0., .5 ) ) * B + o, u = v;
        w.x += sin( t * 1.3 + e * 40. ) * sw; w.z += cos( t * 1.1 + e * 31. ) * sw; u.x += cos( t * 1.3 + e * 40. ) * 1.3 * sw; u.z -= sin( t * 1.1 + e * 31. ) * 1.1 * sw;
        if ( ln > 0. ) w -= normalize( v ) * ln * e;
        vec4 m = viewMatrix * vec4( w, 1. ); gl_Position = projectionMatrix * m; float z = max( .1, -m.z ), g = s * px * ( .6 + .8 * e ) * min( 22. / z, cap );
        f = smoothstep( 0., .12, q.y ) * ( 1. - smoothstep( .85, 1., q.y ) ) * smoothstep( nr * .3, nr, z ) * ( 1. - .4 * smoothstep( 9., 20., z ) ); k = e;
        if ( ln == 0. ) { f *= min( 1., g / ( 1.7 * px ) ); g = max( g, 1.7 * px ); }
        vec2 a = ( mat3( viewMatrix ) * u ).xy * vec2( 1., -1. ); dr = vec3( normalize( a + 1e-4 ), 1. + ( st - 1. ) * min( 1., length( a ) / length( u ) * 1.4 ) );
        gl_PointSize = g * ( st > 1. ? dr.z : 1. ); }`,
      fragmentShader: `uniform vec3 c,c2; uniform float a,em,ln,t,bk,lit; varying float f,k; varying vec3 dr; void main(){ float d = 1.; vec3 q = mix( c, c2, fract( k * 13.7 ) ) * lit;
        ${
          form
            ? `vec2 g = gl_PointCoord - .5; float w = t * ( 1.5 + 2. * fract( k * 5.1 ) ) + k * 50., h = k * 40. + t * .7; g = mat2( cos( h ), -sin( h ), sin( h ), cos( h ) ) * g; float b = .24 + .76 * abs( cos( w ) ); ${
                {
                  // pétale : ovale échancré, plus pâle au bord
                  1: 'g.y /= b; g.x *= 1.1 + .9 * g.y; float r = length( g ) + .10 * ( 1. - smoothstep( .0, .10, abs( g.x ) ) ) * step( 0., g.y ); d = 1. - smoothstep( .34, .46, r ); q *= ( .58 + .34 * b ) * ( .82 + .5 * r );',
                  // feuille : limbe pointu au bord dentelé, nervure sombre, une moitié à l'ombre
                  2: 'g.y /= b; float u = g.x * 2.15, l = .36 * ( 1. - u * u ) * ( 1. + .20 * sin( g.x * 38. + k * 20. ) ); d = smoothstep( -.01, .07, l - abs( g.y ) ); q *= ( .50 + .42 * b ) * ( g.y > 0. ? 1.12 : .76 ) * ( 1. - .40 * ( 1. - smoothstep( .01, .05, abs( g.y ) ) ) ) * ( .85 + .3 * sin( g.x * 21. + g.y * 17. + k * 60. ) );',
                  // flocon de cendre : éclat irrégulier, déchiqueté
                  3: 'g.y /= .34 + .50 * b; float n = atan( g.y, g.x + 1e-5 ), r = length( g ) * ( 1. + .16 * sin( n * 2. + k * 40. ) + .09 * sin( n * 5. - k * 70. ) ); d = 1. - smoothstep( .20, .44, r ); q *= .7 + .4 * b;'
                }[form]
              }`
            : 'if ( ln == 0. ) { vec2 g = gl_PointCoord - .5; d = 1. - smoothstep( .10, .5, length( vec2( dot( g, dr.xy ), dot( g, vec2( -dr.y, dr.x ) ) * dr.z ) ) ); } else d = .25 + .75 * k;'
        }
        if ( em > 0. && k > .93 ) { q = vec3( 2.3, .72, .12 ) * ( .6 + .4 * sin( t * 6. + k * 900. ) ); d = 1. - smoothstep( .08, .40, length( gl_PointCoord - .5 ) ); }
        if ( bk > 0. ) d *= smoothstep( .1, .9, sin( t * ( .8 + k ) + k * 70. ) );
        gl_FragColor = vec4( q, a * d * f ); if ( gl_FragColor.a < .015 ) discard; }`
    });
    this.add(c.line ? new THREE.LineSegments(g, mat) : new THREE.Points(g, mat));
    this.semis.push([g, n, m]);
  }
  /** gouttes qui éclatent au sol : de petites couronnes brèves, vues de près seulement */
  splash(k) {
    const n = Math.round(260 * k),
      h = sky.height,
      p = new Float32Array(n * 3),
      e = new Float32Array(n),
      g = new THREE.BufferGeometry();
    for (let i = 0; i < n; i++) {
      const x = -2.5 + Math.random() * 15,
        z = -3 + Math.random() * 24;
      p.set([x, (h ? h(x, z) : 0) + 0.015, z], i * 3);
      e[i] = Math.random();
    }
    g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    g.setAttribute('e', new THREE.BufferAttribute(e, 1));
    const mat = new THREE.ShaderMaterial({
      uniforms: { t: { value: 0 }, px: { value: 1 }, o: { value: new THREE.Vector3() }, c: { value: new THREE.Vector3(0.62, 0.69, 0.77) } },
      transparent: true,
      depthWrite: false,
      vertexShader: `attribute float e; uniform float t, px; varying float f, k; void main(){ float a = t * ( 1.7 + e ) + e * 37., n = floor( a ); f = fract( a ) * 2.4;
        vec3 p = position + vec3( fract( sin( n * 12.99 + e * 78. ) * 437.5 ) - .5, 0., fract( sin( n * 39.3 + e * 51. ) * 917.3 ) - .5 ) * .5; vec4 m = viewMatrix * vec4( p, 1. ); float z = max( .1, -m.z );
        k = ( 1. - smoothstep( 9., 15., z ) ) * smoothstep( 1., 3., z ) * step( f, 1. ); gl_Position = k > .01 ? projectionMatrix * m : vec4( 2., 2., 2., 1. ); gl_PointSize = px * min( 60. / z, 11. ) * ( .5 + .5 * f ); }`,
      fragmentShader:
        'uniform vec3 c; varying float f, k; void main(){ vec2 g = ( gl_PointCoord - .5 ) * 2.; float r = length( vec2( g.x, ( g.y - .35 ) * 2.3 ) ), a = ( 1. - smoothstep( .0, .22, abs( r - .2 - .6 * f ) ) ) * ( 1. - f ); a = max( a, ( 1. - smoothstep( .0, .16, abs( g.x ) ) ) * ( 1. - smoothstep( .0, .5, abs( g.y + .1 + .3 * f ) ) ) * ( 1. - f ) * .8 ); gl_FragColor = vec4( c, a * k * .5 ); if ( gl_FragColor.a < .015 ) discard; }'
    });
    const o = new THREE.Points(g, mat);
    this.add(o, 9);
    this.gouttes = o;
  }
  /**
   * Épaves qui fument, incendies : une ou deux colonnes par carte, couchées par le vent, flammes et lueur au sol.
   * burn : 0 = une épave fume, 1 = deux foyers brûlent
   */
  fires(burn, a, k) {
    const D = (sky.map && sky.map.deco) || [],
      h = sky.height,
      L = [];
    for (const p of D) {
      if (!p.s || p.x < -3.5 || p.x > 13.5 || p.z < -5 || p.z > 21) continue;
      const w = /^(tank|bus)_wreck/.test(p.t),
        c = /^car_wreck/.test(p.t);
      if (w || (c && burn > 0.3) || (/^(ruin|rubble1)/.test(p.t) && burn > 0.6))
        // le feu sort par le toit ou la tourelle : né au sol, la carcasse le couperait d'un trait
        L.push([
          p.x,
          (h ? h(p.x, p.z) : 0) + p.s * (/^tank/.test(p.t) ? 0.42 : /^bus/.test(p.t) ? 0.5 : c ? 0.24 : 0.15),
          p.z,
          w || c ? 0.75 : 1,
          w ? 0 : 1
        ]);
    }
    L.sort((a, b) => a[4] - b[4] || Math.abs(a[2] - 9) - Math.abs(b[2] - 9));
    L.length = Math.min(L.length, burn > 0.3 ? 2 : 1);
    const F = L.map(q => [q[0], q[1], q[2], q[3], burn > 0.3 ? 1 : 0.55]);
    // rien à brûler sur la carte : une fumée au loin, la guerre continue derrière l'horizon. Vu d'en haut, un feu sans rien qui brûle tacherait le sol
    const W = (sky.skin && sky.skin.war) || {};
    if (!F.length) for (const [x, z, s] of (W.far || []).slice(0, 1)) F.push([x, h ? h(x, z) : 0, z, s, 0]);
    const B =
      (sky.blaze =
      this.blaze =
        new Blaze(F, Math.round(4 + 8 * k), {
          wind: this.kind === 'sand' || this.kind === 'blizzard' ? 4.2 : this.kind === 'rain' ? 3.6 : 2.6,
          smoke: (burn > 0.3 ? 0.85 : 0.8) * a,
          day: 1 - 0.75 * (sky.night || 0)
        }));
    for (const o of B.meshes) {
      this.objs.push(o);
      this.group.add(o);
    }
  }
  /** vol d'oiseaux qui traverse la carte de temps en temps, avec son ombre au sol */
  birds(b) {
    const P = [],
      A = [],
      n = b.n;
    for (let i = 0; i < n; i++) {
      const r = Math.floor((i + 1) / 2),
        side = i % 2 ? 1 : -1,
        ox = side * r * 0.55 + (Math.random() - 0.5) * 0.3,
        oz = -r * 0.5 + (Math.random() - 0.5) * 0.35,
        ph = Math.random() * 6.28;
      // corps, puis deux ailes en deux panneaux ; x : -1..1 le long de l'envergure
      for (const [x, z] of [
        [0, 0.42],
        [-0.07, -0.05],
        [0.07, -0.05],
        [-0.07, -0.05],
        [0, -0.5],
        [0.07, -0.05],
        [0, 0.2],
        [-0.5, 0.16],
        [0, -0.14],
        [-0.5, 0.16],
        [-1, -0.16],
        [0, -0.14],
        [0, 0.2],
        [0, -0.14],
        [0.5, 0.16],
        [0.5, 0.16],
        [0, -0.14],
        [1, -0.16]
      ]) {
        P.push(x, 0, z);
        A.push(ox, oz, ph);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    g.setAttribute('i', new THREE.Float32BufferAttribute(A, 3));
    const make = sh =>
      new THREE.ShaderMaterial({
        uniforms: {
          t: { value: 0 },
          sh: { value: sh },
          sp: { value: b.span / 2 },
          bt: { value: b.beat },
          d: { value: sky.dir },
          c: { value: new THREE.Vector3(...b.c) },
          c2: { value: new THREE.Vector3(...b.c2) }
        },
        transparent: true,
        depthWrite: !sh,
        side: THREE.DoubleSide,
        vertexShader: `attribute vec3 i; uniform float t,sh,sp,bt; uniform vec3 d; varying float w, far; void main(){
          float T = 23., n = floor( t / T ), f = fract( t / T ), a = fract( sin( n * 12.99 + 1.7 ) * 43758.5 ) * 6.283, o = ( fract( sin( n * 78.2 ) * 1337.7 ) - .5 ) * 9.;
          float cv = sin( f * 3. + n ) * .35; a += cv; vec2 h = vec2( cos( a ), sin( a ) ), r = vec2( -h.y, h.x ); float s = ( f * 1.7 - .85 ) * 34.;
          float fl = sin( t * bt + i.z ) * smoothstep( -.55, .2, sin( t * .9 + i.z ) ); vec3 q = position * sp; q.y = abs( position.x ) * sp * ( .18 + .75 * fl ); q.x *= 1. - .22 * abs( fl );
          vec2 g = vec2( 5., 9. ) + h * ( s + i.y + q.z ) + r * ( o + i.x + q.x ); vec3 p = vec3( g.x, 4.6 + .35 * sin( t * .8 + i.z ) + q.y, g.y );
          if ( sh > 0. ) { p -= d * ( p.y / max( .3, d.y ) ); p.y = .07; } w = abs( position.x ); far = smoothstep( 6., 12., cameraPosition.y - 4.6 ); gl_Position = projectionMatrix * viewMatrix * vec4( p, 1. ); }`,
        fragmentShader:
          'uniform vec3 c,c2; uniform float sh; varying float w, far; void main(){ if ( far < .02 ) discard; gl_FragColor = sh > 0. ? vec4( 0., 0., 0., .26 * far ) : vec4( mix( c, c2, smoothstep( .45, .8, w ) ), far ); }'
      });
    this.add(new THREE.Mesh(g, make(1)), 2);
    this.add(new THREE.Mesh(g, make(0)), 11);
  }
  /** part : 0 en vue d'ensemble, 1 de près ; de loin, sept grains sur dix suffisent : plus, l'image devient laiteuse */
  update(dt, cam, dpr, part = 1) {
    this.t += dt;
    if (Math.abs(part - (this.part ?? -1)) > 0.02 || (part !== this.part && (part === 0 || part === 1))) {
      this.part = part;
      for (const [g, n, m] of this.semis) g.setDrawRange(0, Math.round(n * (0.7 + 0.3 * part)) * m);
      if (this.gouttes) this.gouttes.visible = part > 0; // éclaboussures : de près seulement
      if (this.kind === 'mist') mist.x = 0.11 + 0.11 * part; // vue de haut, la brume laisse lire la route et les tours
    }
    if (this.blaze && this.t > (this.trimT || 0)) {
      this.trimT = this.t + 1;
      this.blaze.trim();
    }
    for (const u of this.mats) {
      if (u.t) u.t.value = this.t;
      if (u.px) {
        u.px.value = dpr;
        u.o.value.set(cam.x, 0, cam.z);
      }
    }
    mist.z = this.t * 0.11;
  }
  dispose() {
    if (sky.blaze === this.blaze) sky.blaze = null;
    mist.x = 0;
    for (const o of this.objs) {
      o.geometry.dispose();
      o.material.dispose();
    }
    this.objs = [];
    this.mats = [];
  }
}
