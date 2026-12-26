// Météo et vie du décor : neige, pluie, cendres, sable, pétales, feuilles, lucioles, nappes de brume, rayons, oiseaux.
// Tout est calculé dans les shaders à partir du temps : aucun travail par particule côté processeur.
import * as THREE from '../../vendor/three.min.js';
import { noiseTexture } from './noise.js';
import { sky } from './engine.js';
import { Blaze } from './blaze.js';

/**
 * n : nombre ; v : vitesse ; s : largeur vue d'ensemble, en points d'écran ; c, c2 : couleurs extrêmes ; a : opacité ; box : volume ;
 * near : distance (cases) où une particule est entièrement visible, elle s'efface en approchant ;
 * form : 0 point, 1 pétale, 2 feuille ; st : allongement dans le sens de la chute (flou de bougé) ; cap : grossissement au plus en approchant.
 * Règle : une ambiance, jamais un objet. Rien à moins de deux cases de l'objectif, et rien de plus gros qu'une main à côté d'un soldat.
 */
export const CFG = {
  snow: { n: 1800, v: [0.35, -1.1, 0.2], s: 2.7, c: [0.93, 0.95, 1], a: 0.85, sway: 0.5, st: 1.6, near: 4.5, box: [30, 11, 38] },
  blizzard: { n: 4600, v: [4.6, -2.0, 1.4], s: 2.4, c: [0.93, 0.95, 1], a: 0.66, sway: 0.35, st: 4.5, near: 4, box: [30, 10, 38] },
  ash: { n: 900, v: [0.5, -0.42, 0.25], s: 2.9, c: [0.045, 0.04, 0.038], c2: [0.2, 0.18, 0.168], a: 0.8, sway: 0.7, ember: 1, form: 3 },
  sand: { n: 1700, v: [6.5, -0.35, 1.2], s: 2.0, c: [0.95, 0.76, 0.48], a: 0.36, sway: 0.3, st: 6 },
  rain: { n: 1700, v: [1.0, -17, 0.3], s: 0, c: [0.7, 0.78, 0.87], a: 0.3, line: 0.55 },
  petals: { n: 640, v: [0.95, -0.55, 0.35], s: 4, c: [0.95, 0.56, 0.71], c2: [0.96, 0.83, 0.88], a: 0.95, sway: 0.6, form: 1, cap: 1.9, near: 5 },
  leaves: { n: 340, v: [1.15, -0.8, 0.4], s: 4.3, c: [0.62, 0.13, 0.04], c2: [0.8, 0.5, 0.1], a: 0.95, sway: 0.7, form: 2 },
  pollen: { n: 120, v: [0.22, 0.06, 0.12], s: 1.7, c: [1, 0.96, 0.72], a: 0.3, sway: 0.6, box: [30, 5, 38], cap: 1.4 },
  dust: { n: 260, v: [2.6, 0.02, 0.7], s: 1.7, c: [1, 0.86, 0.62], a: 0.2, sway: 0.4, box: [30, 4, 38], st: 2.5, cap: 1.4 },
  spray: { n: 110, v: [1.4, 0.05, 0.9], s: 1.6, c: [1, 1, 1], a: 0.2, sway: 0.4, box: [30, 5, 38], cap: 1.4 },
  fireflies: { n: 130, v: [0.12, 0.03, 0.1], s: 3, c: [1.5, 2.6, 0.45], a: 0.95, sway: 0.9, box: [30, 2.6, 38], blink: 1, cap: 1.6 }
};
// couleur, envergure (cases : une mouette fait 1,3 m, un corbeau 0,9 m), battement, nombre, bande serrée
const BIRDS = {
  birds: { c: [0.1, 0.1, 0.11], c2: [0.2, 0.19, 0.18], span: 0.26, beat: 9, n: 9 },
  gulls: { c: [0.78, 0.79, 0.8], c2: [0.42, 0.45, 0.5], span: 0.36, beat: 4.2, n: 8 },
  parrots: { c: [0.72, 0.1, 0.06], c2: [0.07, 0.26, 0.62], span: 0.28, beat: 11, n: 6 }
};

/**
 * Brume au ras du sol, ajoutée au brouillard commun à tous les matériaux : elle s'épaissit avec la distance et vers le bas, si bien que rien n'est
 * tranché et que ce qui est tout près reste net. x : densité au sol (par case), y : décroissance avec la hauteur, z : dérive, w : force des bancs.
 * Un seul objet partagé par tous les programmes ; nul hors des cartes de brume, où il ne coûte qu'un test.
 */
export const mist = { x: 0, y: 2.4, z: 0, w: 0.75 };
{
  const C = THREE.ShaderChunk,
    U = { value: mist };
  for (const n in THREE.ShaderLib) if (THREE.ShaderLib[n].uniforms.fogColor) THREE.ShaderLib[n].uniforms.uMist = U;
  C.fog_pars_vertex = C.fog_pars_vertex.replace('varying float vFogDepth;', 'varying float vFogDepth; varying vec3 vFogW;');
  C.fog_vertex = C.fog_vertex.replace(
    'vFogDepth = - mvPosition.z;',
    'vFogDepth = - mvPosition.z; vFogW = ( mvPosition.xyz - viewMatrix[3].xyz ) * mat3( viewMatrix );'
  );
  C.fog_pars_fragment = C.fog_pars_fragment.replace('varying float vFogDepth;', 'varying float vFogDepth; varying vec3 vFogW; uniform vec4 uMist;');
  C.fog_fragment = C.fog_fragment.replace(
    'gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );',
    `gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );
    if ( uMist.x > 0. ) {
      // épaisseur de brume traversée entre l'oeil et le point (la densité décroît avec la hauteur), modulée par des bancs qui dérivent
      vec2 mq = vFogW.xz; float my = max( vFogW.y, 0. ), md = cameraPosition.y - my; md = abs( md ) < .03 ? .03 : md;
      float mn = sin( mq.x * .52 + uMist.z + sin( mq.y * .37 ) * 1.3 ) * sin( mq.y * .46 - uMist.z * .7 + sin( mq.x * .41 + 1.7 ) * 1.1 );
      float mm = uMist.x * distance( vFogW, cameraPosition ) * ( exp( - uMist.y * my ) - exp( - uMist.y * max( cameraPosition.y, 0. ) ) ) / ( uMist.y * md ) * ( .35 + .65 * smoothstep( 4., 17., vFogDepth ) );
      gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor * 1.05, 1. - exp( - max( 0., mm ) * ( 1. + uMist.w * mn ) ) );
    }`
  );
}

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
    mist.x = kind === 'mist' ? 0.22 : 0;
    if (kind === 'rain') this.splash(k);
    for (const n of life) {
      if (BIRDS[n]) {
        if (!bad && night < 0.6) this.birds(BIRDS[n]);
      } else if (n === 'rays') {
        if (!bad && !night && k > 0.6) this.rays(T);
      } else if (CFG[n] && !(bad && n !== 'petals' && n !== 'leaves') && !(night && /pollen|dust/.test(n))) this.points(CFG[n], k);
    }
    this.fires(kind === 'blizzard' ? 0 : T.burn || 0, bad ? 0.9 : 1, k);
    if (kind === 'mist') this.banks();
    else if (!bad && k > 0.6) this.drift(k, night);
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
  }
  /** bancs de brume qui dérivent au ras du sol, vus de loin seulement : de près, la brume commune à tous les matériaux suffit */
  banks() {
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
        P.setY(i, m * 0.92 + 0.16);
      }
    const mat = new THREE.ShaderMaterial({
      uniforms: { t: { value: 0 }, n: { value: noiseTexture() }, c: { value: new THREE.Color((sky.T && sky.T.fog) || 0xffffff) } },
      transparent: true,
      depthWrite: false,
      vertexShader:
        'varying vec2 p; varying float k; void main(){ p = position.xz; k = smoothstep( 7., 17., distance( cameraPosition, position ) ); gl_Position = projectionMatrix * viewMatrix * vec4( position, 1. ); }',
      fragmentShader:
        'uniform sampler2D n; uniform float t; uniform vec3 c; varying vec2 p; varying float k; void main(){ float a = texture2D( n, p * .035 + vec2( t * .004, t * .0015 ) ).r * .55 + texture2D( n, p * vec2( .10, .15 ) - vec2( t * .007, 0. ) ).g * .45, ed = smoothstep( 5., 12., length( ( p - vec2( 5., 9. ) ) * vec2( 1., .56 ) ) ); gl_FragColor = vec4( c * 1.06, smoothstep( .42, .80, a + ed * .10 ) * ( .20 + ed * .22 ) * k ); }'
    });
    this.add(new THREE.Mesh(g, mat), 4); // sous les fumées d'explosion
  }
  /** gouttes qui éclatent au sol : de petites couronnes brèves, vues de près seulement */
  splash(k) {
    const n = Math.round(520 * k),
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
    this.add(new THREE.Points(g, mat), 9);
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
    L.length = Math.min(L.length, Math.round((burn > 0.3 ? 9 : 3) * (0.4 + 0.6 * k)));
    const F = L.map(q => [q[0], q[1], q[2], q[3], burn > 0.3 ? 1 : 0.55]);
    // grandes fumées au loin, hors de la carte : la guerre continue derrière l'horizon
    const W = (sky.skin && sky.skin.war) || {};
    for (const [x, z, s] of (W.far || []).slice(0, k < 0.6 ? 1 : 9)) F.push([x, h ? h(x, z) : 0, z, s, 0.5]);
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
  /** poussière et fumées de tir en suspension : de grands voiles très légers qui dérivent au ras du sol et s'effacent quand on s'approche */
  drift(k, night) {
    const n = Math.round(11 * k),
      q = new THREE.CircleGeometry(0.52, 8).rotateX(-Math.PI / 2), // le voile est rond et déjà éteint au bord : les coins d'un carré seraient remplis pour rien
      g = new THREE.InstancedBufferGeometry(),
      a = new Float32Array(n * 4),
      D = (sky.skin && sky.skin.dust) || [0.5, 0.45, 0.4],
      c = new THREE.Color((sky.T && sky.T.fog) || 0xffffff);
    g.index = q.index;
    g.setAttribute('position', q.attributes.position);
    for (let i = 0; i < n; i++) a.set([Math.random(), Math.random(), 4 + Math.random() * 4.5, Math.random()], i * 4);
    g.setAttribute('i', new THREE.InstancedBufferAttribute(a, 4));
    g.instanceCount = n;
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        t: { value: 0 },
        n: { value: noiseTexture() },
        a: { value: 0.2 * (1 - 0.6 * night) },
        c: { value: new THREE.Vector3(c.r * 0.55 + D[0] * 0.45, c.g * 0.55 + D[1] * 0.45, c.b * 0.55 + D[2] * 0.45).multiplyScalar(1 - 0.5 * night) }
      },
      transparent: true,
      depthWrite: false,
      vertexShader: `attribute vec4 i; uniform float t; varying vec2 v; varying float s, k; void main(){ v = position.xz; s = i.w;
        float f = fract( i.x + t * ( .008 + .006 * i.w ) ); vec3 p = vec3( -9. + 28. * f, .35 + .5 * i.w, -4. + 27. * fract( i.y - t * .0012 ) );
        k = smoothstep( 0., .15, f ) * ( 1. - smoothstep( .85, 1., f ) ) * smoothstep( 7., 15., distance( cameraPosition, p ) );
        p += position * i.z * vec3( 1.5, 1., .85 ) * step( .001, k ); gl_Position = projectionMatrix * viewMatrix * vec4( p, 1. ); }`,
      fragmentShader:
        'uniform sampler2D n; uniform float t, a; uniform vec3 c; varying vec2 v; varying float s, k; void main(){ float q = texture2D( n, v * vec2( .30, .20 ) + vec2( s * 7., s * 3. - t * .004 ) ).r * .65 + texture2D( n, v * .7 + s * 5. + t * .006 ).g * .35; float d = 1. - smoothstep( .10, .5, length( v ) ); gl_FragColor = vec4( c, d * smoothstep( .34, .72, q ) * a * k ); }'
    });
    this.add(new THREE.Mesh(g, mat), 9);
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
