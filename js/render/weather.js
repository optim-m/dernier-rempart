// Météo et vie du décor : neige, pluie, cendres, sable, pétales, feuilles, lucioles, nappes de brume, rayons, oiseaux.
// Tout est calculé dans les shaders à partir du temps : aucun travail par particule côté processeur.
import * as THREE from '../../vendor/three.min.js';
import { noiseTexture } from './noise.js';
import { sky } from './engine.js';

// n : nombre ; v : vitesse ; s : taille ; c, c2 : couleurs extrêmes ; a : opacité ; box : volume ; form : 0 point, 1 pétale, 2 feuille
const CFG = {
  snow: { n: 760, v: [0.35, -1.1, 0.2], s: 5.4, c: [0.97, 0.98, 1], a: 0.9, sway: 0.5 },
  blizzard: { n: 1600, v: [4.6, -2.0, 1.4], s: 5.8, c: [0.97, 0.98, 1], a: 0.85, sway: 0.35 },
  ash: { n: 460, v: [0.5, -0.42, 0.25], s: 5.0, c: [0.42, 0.38, 0.36], a: 0.85, sway: 0.7, ember: 1 },
  sand: { n: 1200, v: [6.5, -0.35, 1.2], s: 4.0, c: [0.95, 0.76, 0.48], a: 0.5, sway: 0.3 },
  rain: { n: 1000, v: [1.0, -17, 0.3], s: 0, c: [0.74, 0.84, 0.95], a: 0.32, line: 0.6 },
  petals: { n: 300, v: [0.95, -0.55, 0.35], s: 7.5, c: [1, 0.62, 0.78], c2: [1, 0.9, 0.95], a: 0.95, sway: 0.6, form: 1 },
  leaves: { n: 170, v: [1.15, -0.8, 0.4], s: 9, c: [0.92, 0.2, 0.05], c2: [1, 0.72, 0.12], a: 0.95, sway: 0.7, form: 2 },
  pollen: { n: 120, v: [0.22, 0.06, 0.12], s: 3, c: [1, 0.96, 0.72], a: 0.6, sway: 0.6, box: [30, 5, 38] },
  dust: { n: 240, v: [2.6, 0.02, 0.7], s: 3, c: [1, 0.86, 0.62], a: 0.34, sway: 0.4, box: [30, 4, 38] },
  spray: { n: 110, v: [1.4, 0.05, 0.9], s: 2.6, c: [1, 1, 1], a: 0.4, sway: 0.4, box: [30, 5, 38] },
  fireflies: { n: 130, v: [0.12, 0.03, 0.1], s: 4.6, c: [1.5, 2.6, 0.45], a: 0.95, sway: 0.9, box: [30, 2.6, 38], blink: 1 }
};
// couleur, envergure (cases), battement, nombre, bande serrée
const BIRDS = {
  birds: { c: [0.1, 0.1, 0.11], c2: [0.2, 0.19, 0.18], span: 0.42, beat: 9, n: 9 },
  gulls: { c: [1, 1, 1], c2: [0.62, 0.66, 0.72], span: 0.62, beat: 4.2, n: 8 },
  parrots: { c: [0.95, 0.1, 0.05], c2: [0.05, 0.35, 0.95], span: 0.46, beat: 11, n: 6 }
};

export class Weather {
  constructor(kind, k = 1) {
    this.kind = kind;
    this.group = new THREE.Group();
    this.objs = [];
    this.mats = [];
    this.t = Math.random() * 60;
    const T = sky.T || {},
      life = (sky.skin && sky.skin.life) || [],
      night = T.night || 0,
      bad = kind === 'rain' || kind === 'blizzard' || kind === 'sand';
    if (CFG[kind]) this.points(CFG[kind], k);
    if (kind === 'mist') this.mist();
    for (const n of life) {
      if (BIRDS[n]) {
        if (!bad && night < 0.6) this.birds(BIRDS[n]);
      } else if (n === 'rays') {
        if (!bad && !night && k > 0.6) this.rays(T);
      } else if (CFG[n] && !(bad && n !== 'petals' && n !== 'leaves') && !(night && /pollen|dust/.test(n))) this.points(CFG[n], k);
    }
    if (kind !== 'blizzard') this.fires(T.burn || 0, bad ? 0.6 : 1, k);
    if (night > 0.8 && life.some(n => /pollen|petals/.test(n)) && !bad) this.points(CFG.fireflies, k);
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
      vertexShader: `attribute float e; uniform float t,s,px,sw,ln; uniform vec3 v,o,B; varying float f,k; void main(){ vec3 q = fract( position + v * t / B * ( ln > 0. ? 1. : .7 + .6 * fract( e * 7.3 ) ) ); vec3 w = ( q - vec3( .5, 0., .5 ) ) * B; w.x += sin( t * 1.3 + e * 40. ) * sw; w.z += cos( t * 1.1 + e * 31. ) * sw; if ( ln > 0. ) w -= normalize( v ) * ln * e; w += o; vec4 m = viewMatrix * vec4( w, 1. ); gl_Position = projectionMatrix * m; gl_PointSize = s * px * ( .5 + e ) * 22. / -m.z; f = smoothstep( 0., .12, q.y ) * ( 1. - smoothstep( .85, 1., q.y ) ); k = e; }`,
      fragmentShader: `uniform vec3 c,c2; uniform float a,em,ln,t,bk,lit; varying float f,k; void main(){ float d = 1.; vec3 q = mix( c, c2, fract( k * 13.7 ) ) * lit; 
        ${
          form
            ? `vec2 g = gl_PointCoord - .5; float w = t * ( 1.5 + 2. * fract( k * 5.1 ) ) + k * 50., h = k * 40. + t * .7; g = mat2( cos( h ), -sin( h ), sin( h ), cos( h ) ) * g; float b = .22 + .78 * abs( cos( w ) ); g.y /= b; ${
                form === 2 ? 'g.y *= 1.35 + 1.6 * abs( g.x );' : 'g.x *= 1.1 + .9 * g.y;'
              } d = ( 1. - smoothstep( .36, .48, length( g ) ) ); q *= .72 + .4 * b;`
            : 'if ( ln == 0. ) d = ( 1. - smoothstep( .15, .5, length( gl_PointCoord - .5 ) ) ); q *= em > 0. ? .8 : .95;'
        }
        if ( em > 0. && k > .72 ) q = vec3( 5., 1.5, .25 ) * ( .6 + .4 * sin( t * 6. + k * 90. ) );
        if ( bk > 0. ) d *= smoothstep( .1, .9, sin( t * ( .8 + k ) + k * 70. ) );
        gl_FragColor = vec4( q, a * d * f ); if ( gl_FragColor.a < .02 ) discard; }`
    });
    this.add(c.line ? new THREE.LineSegments(g, mat) : new THREE.Points(g, mat));
  }
  /** nappe de brume qui dérive au ras du sol : les cimes et les tours hautes en dépassent */
  mist() {
    // la nappe épouse les collines : sans cela, elle les coupe net
    const g = new THREE.PlaneGeometry(60, 68, 44, 50).rotateX(-Math.PI / 2).translate(5, 0, 9),
      P = g.attributes.position,
      h = sky.height;
    if (h)
      for (let i = 0; i < P.count; i++) {
        let m = 0;
        for (const [a, b] of [
          [0, 0],
          [0.8, 0],
          [-0.8, 0],
          [0, 0.8],
          [0, -0.8]
        ])
          m = Math.max(m, h(P.getX(i) + a, P.getZ(i) + b));
        P.setY(i, m * 0.92);
      }
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        t: { value: 0 },
        y: { value: 0.75 },
        n: { value: noiseTexture() },
        c: { value: new THREE.Color((sky.T && sky.T.fog) || 0xffffff) }
      },
      transparent: true,
      depthWrite: false,
      vertexShader:
        'uniform float y; varying vec2 p; void main(){ p = position.xz; gl_Position = projectionMatrix * viewMatrix * vec4( position.x, position.y + y, position.z, 1. ); }',
      fragmentShader:
        'uniform sampler2D n; uniform float t; uniform vec3 c; varying vec2 p; void main(){ float a = texture2D( n, p * .035 + vec2( t * .004, t * .0015 ) ).r * .6 + texture2D( n, p * .09 - vec2( t * .006, 0. ) ).g * .4; float ed = smoothstep( 4., 10., length( ( p - vec2( 5., 9. ) ) * vec2( 1., .56 ) ) ); gl_FragColor = vec4( c * 1.1, smoothstep( .40, .80, a + ed * .12 ) * ( .22 + ed * .30 ) ); }'
    });
    this.add(new THREE.Mesh(g, mat), 9);
  }
  /**
   * Épaves qui fument, incendies : colonnes de fumée noire couchées par le vent, flammes et lueur au sol.
   * burn : 0 = quelques épaves fument, 1 = toutes les épaves et les ruines brûlent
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
        L.push([p.x, h ? h(p.x, p.z) : 0, p.z, w || c ? 0.75 : 1, w ? 0 : 1]);
    }
    L.sort((a, b) => a[4] - b[4] || Math.abs(a[2] - 9) - Math.abs(b[2] - 9));
    const n = Math.min(L.length, Math.round((burn > 0.3 ? 9 : 3) * (0.4 + 0.6 * k)));
    if (!n) return;
    const quad = new THREE.PlaneGeometry(1, 1),
      inst = (m, f) => {
        const g = new THREE.InstancedBufferGeometry(),
          b = new Float32Array(n * m * 4),
          e = new Float32Array(n * m * 2);
        g.index = quad.index;
        g.setAttribute('position', quad.attributes.position);
        for (let i = 0; i < n; i++)
          for (let j = 0; j < m; j++) {
            b.set([L[i][0], L[i][1], L[i][2], L[i][3]], (i * m + j) * 4);
            e.set([f(j), Math.random()], (i * m + j) * 2);
          }
        g.setAttribute('b', new THREE.InstancedBufferAttribute(b, 4));
        g.setAttribute('e', new THREE.InstancedBufferAttribute(e, 2));
        g.instanceCount = n * m;
        return g;
      },
      N = { value: noiseTexture() },
      up = 'vec3 R = vec3( viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0] ), U = vec3( viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1] );',
      M = 10,
      day = 1 - 0.75 * (sky.night || 0),
      smoke = new THREE.ShaderMaterial({
        uniforms: {
          t: { value: 0 },
          n: N,
          a: { value: (burn > 0.3 ? 1.05 : 0.8) * a },
          c: { value: new THREE.Vector3(0.035, 0.032, 0.03).multiplyScalar(day) },
          c2: { value: new THREE.Vector3(0.2, 0.19, 0.18).multiplyScalar(day) },
          w: { value: this.kind === 'sand' || this.kind === 'rain' ? 2.6 : 1.5 }
        },
        transparent: true,
        depthWrite: false,
        vertexShader: `attribute vec4 b; attribute vec2 e; uniform float t, w; varying vec2 v; varying vec3 k; void main(){ ${up}
          float f = fract( t * .085 + e.x ), s = ( .26 + 1.05 * f ) * b.w, r = e.y * 6.28 + f * 1.4; vec2 q = mat2( cos( r ), -sin( r ), sin( r ), cos( r ) ) * position.xy;
          vec3 p = b.xyz + vec3( f * f * w + sin( f * 7. + e.y * 6. ) * .08, .12 + f * 2.9, -.25 * f * w ) + ( R * q.x + U * q.y ) * s * 1.35;
          v = position.xy; k = vec3( f, e.y, smoothstep( 0., .10, f ) * pow( 1. - f, 1.5 ) ); gl_Position = projectionMatrix * viewMatrix * vec4( p, 1. ); }`,
        fragmentShader:
          'uniform sampler2D n; uniform float a, t; uniform vec3 c, c2; varying vec2 v; varying vec3 k; void main(){ float q = texture2D( n, v * .34 + k.y * 3. + k.x * .2 ).r; float d = ( 1. - smoothstep( .12, .5, length( v ) + ( q - .5 ) * .42 ) ); gl_FragColor = vec4( mix( c, c2, k.x * .7 + ( q - .4 ) * .5 ), d * k.z * a ); }'
      });
    this.add(
      new THREE.Mesh(
        inst(M, j => j / M),
        smoke
      ),
      11
    );
    const flame = new THREE.ShaderMaterial({
      uniforms: { t: { value: 0 }, n: N, a: { value: burn > 0.3 ? 1 : 0.55 } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: `attribute vec4 b; attribute vec2 e; uniform float t, a; varying vec2 v; varying vec2 k; void main(){ ${up}
        v = position.xy + .5; k = e; vec3 p = b.xyz; float s = b.w * ( .7 + .5 * e.y ) * mix( .7, 1., a );
        if ( e.x < .5 ) p += vec3( position.x, .0, -position.y ) * 3.4 * b.w + vec3( 0., .06, 0. );
        else { float w = e.y * 40. + e.x * 2.1; p += vec3( cos( w ), 0., sin( w ) ) * .22 * b.w * a; p += R * position.x * .42 * s + vec3( 0., .05 + v.y * .62 * s, 0. ); p.x += v.y * v.y * .14; }
        gl_Position = projectionMatrix * viewMatrix * vec4( p, 1. ); }`,
      fragmentShader: `uniform sampler2D n; uniform float t, a; varying vec2 v; varying vec2 k; void main(){ vec3 c;
        float fl = .8 + .2 * sin( t * 9. + k.y * 30. ) * sin( t * 5.3 + k.y * 11. );
        if ( k.x < .5 ) { float d = length( v - .5 ) * 2.; c = vec3( .62, .20, .03 ) * pow( max( 0., 1. - d ), 2.2 ) * fl * a; }
        else { float q = texture2D( n, vec2( v.x * .30 + k.y * 7., v.y * .28 - t * .52 ) ).g * .65 + texture2D( n, vec2( v.x * .7 - k.y * 3., v.y * .6 - t * .95 ) ).b * .35; float x = abs( v.x - .5 ) * 2.;
          float m = smoothstep( .0, .30, q * 1.25 - v.y * .72 - x * x * ( .35 + v.y ) - .12 ) * smoothstep( .0, .10, v.y ); c = mix( vec3( 2.2, .42, .04 ), vec3( 3.0, 1.7, .5 ), smoothstep( .35, 1., m ) * ( 1. - v.y ) ) * m; }
        gl_FragColor = vec4( c, 1. ); }`
    });
    this.add(
      new THREE.Mesh(
        inst(4, j => j),
        flame
      ),
      11
    );
  }
  /** rais de lumière obliques, dans l'axe du soleil */
  rays(T) {
    const n = 7,
      g = new THREE.PlaneGeometry(1, 1),
      ig = new THREE.InstancedBufferGeometry(),
      s = new Float32Array(n * 4),
      low = Math.max(0.25, Math.min(1, (62 - (T.el || 50)) / 26));
    ig.index = g.index;
    ig.setAttribute('position', g.attributes.position);
    for (let i = 0; i < n; i++)
      s.set([Math.random() * 13 - 1.5, (i + Math.random()) * (22 / n) - 2, 0.7 + Math.random() * 1.3, Math.random() * 6.28], i * 4);
    ig.setAttribute('i', new THREE.InstancedBufferAttribute(s, 4));
    ig.instanceCount = n;
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        t: { value: 0 },
        d: { value: sky.dir },
        c: { value: new THREE.Color(T.sun || 0xffffff).multiplyScalar(0.12 * low) }
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      vertexShader:
        'attribute vec4 i; uniform float t; uniform vec3 d; varying vec2 u; varying float k; void main(){ u = position.xy + .5; vec3 b = vec3( i.x, 0., i.y ), w = b + d * u.y * 9.; vec3 s = normalize( cross( d, cameraPosition - w ) ); w += s * position.x * i.z * ( 1.25 - .5 * u.y ); k = .55 + .45 * sin( t * .35 + i.w ); gl_Position = projectionMatrix * viewMatrix * vec4( w, 1. ); }',
      fragmentShader:
        'uniform vec3 c; varying vec2 u; varying float k; void main(){ float x = 1. - abs( u.x * 2. - 1. ); gl_FragColor = vec4( c * k * x * x * smoothstep( 0., .18, u.y ) * ( 1. - smoothstep( .45, 1., u.y ) ), 1. ); }'
    });
    this.add(new THREE.Mesh(ig, mat), 11);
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
  update(dt, cam, dpr) {
    this.t += dt;
    for (const u of this.mats) {
      if (u.t) u.t.value = this.t;
      if (u.px) {
        u.px.value = dpr;
        u.o.value.set(cam.x, 0, cam.z);
      }
    }
  }
  dispose() {
    for (const o of this.objs) {
      o.geometry.dispose();
      o.material.dispose();
    }
    this.objs = [];
    this.mats = [];
  }
}
