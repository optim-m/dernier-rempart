// Foyers : colonnes de fumée grasse couchées par le vent, flammes et lueur au sol. Tout est calculé dans les shaders à partir de l'horloge
// du ciel : un foyer ne coûte que les quelques nombres écrits à sa naissance. Deux appels de dessin pour tous les feux de la carte.
import * as THREE from '../../vendor/three.min.js';
import { sky } from './engine.js';
import { loadTex } from './pbr.js';

const PUFFS = 5, // cinq bouffées qui se touchent suffisent à une colonne : chaque nappe de plus se paie sur toute sa hauteur
  TONGUES = 4, // une lueur au sol et trois flammes
  UP =
    'vec3 R = vec3( viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0] ), U = vec3( viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1] ); float on = smoothstep( l.x, l.x + 1.2, T ) * ( 1. - smoothstep( l.y - 3., l.y, T ) );',
  CELL = 'vec2 cell( float f, vec2 u ) { f = mod( f, 64. ); return ( vec2( mod( f, 8. ), floor( f / 8. ) ) + vec2( u.x, 1. - u.y ) ) / 8.; }';

let own; // planches de flammes et de fumée, chargées une fois si les effets ne partagent pas les leurs (sky.sheets)
const sheets = () =>
  sky.sheets && sky.sheets.fire && sky.sheets.smoke
    ? sky.sheets
    : (own ??= Promise.all([loadTex('assets/fx/fire.webp', true), loadTex('assets/fx/smoke.webp', true)]).then(([fire, smoke]) => ({ fire, smoke })));

export class Blaze {
  /** L : foyers permanents [x, y, z, taille, flammes 0..1] ; spare : places pour ceux qui naîtront pendant la partie */
  constructor(L, spare, { wind = 2.6, smoke = 1, day = 1 } = {}) {
    const n = (this.n = L.length + spare),
      quad = new THREE.PlaneGeometry(1, 1),
      octo = new THREE.CircleGeometry(0.5412, 8, Math.PI / 8); // bouffée ronde : les coins d'un carré seraient remplis pour rien
    this.fixed = L.length;
    this.end = new Float64Array(n).fill(-1);
    this.top = L.length;
    this.meshes = [];
    this.ready = false; // rien n'est dessiné avant l'arrivée des planches
    const inst = m => {
      const g = new THREE.InstancedBufferGeometry(),
        e = new Float32Array(n * m * 2);
      g.index = (m === PUFFS ? octo : quad).index;
      g.setAttribute('position', (m === PUFFS ? octo : quad).attributes.position);
      for (let i = 0; i < n * m; i++) e.set([m === PUFFS ? (i % m) / m : i % m, Math.random()], i * 2);
      g.setAttribute('b', new THREE.InstancedBufferAttribute(new Float32Array(n * m * 4), 4));
      g.setAttribute('l', new THREE.InstancedBufferAttribute(new Float32Array(n * m * 3), 3));
      g.setAttribute('e', new THREE.InstancedBufferAttribute(e, 2));
      g.userData.m = m;
      g.instanceCount = 0;
      return g;
    };
    const make = (m, order, mat) => {
      const o = new THREE.Mesh(inst(m), mat);
      o.frustumCulled = false;
      o.renderOrder = order;
      this.meshes.push(o);
      return mat.uniforms.n;
    };
    const uS = make(
      PUFFS,
      4.9, // sous les explosions (5), qui se lisent devant la fumée des foyers
      new THREE.ShaderMaterial({
        uniforms: {
          T: sky.time,
          n: { value: null },
          a: { value: smoke * 1.25 },
          c: { value: new THREE.Vector3(0.05, 0.046, 0.043).multiplyScalar(day) },
          c2: { value: new THREE.Vector3(0.2, 0.19, 0.18).multiplyScalar(day) },
          w: { value: wind }
        },
        transparent: true,
        depthWrite: false,
        // colonne continue mais qu'on traverse du regard (moitié opaque au plus), mince à la base, claire en haut, couchée par le vent ;
        // devant l'objectif elle s'efface : elle ne doit pas cacher la bataille. Avancée vers l'oeil : ni le sol ni la carcasse ne la tranchent
        vertexShader: `attribute vec4 b; attribute vec3 l; attribute vec2 e; uniform float T, w; varying vec2 v; varying vec4 k; void main(){ ${UP}
          float f = fract( T * .085 + e.x ), s = ( .30 + .9 * f ) * b.w, r = e.y * 6.28 + f * ( e.y - .5 ) * 2.4, i = 16. + 26. * f + 6. * e.y; vec2 o = position.xy * min( .98, .5 + .012 * i ), q = mat2( cos( r ), -sin( r ), sin( r ), cos( r ) ) * o; // la bouffée grossit au fil des images : son cadre aussi
          vec3 p = b.xyz + vec3( pow( f, 1.6 ) * w + sin( f * 7. + e.y * 6. ) * .10, .16 + f * 2.7, -.30 * f * w + cos( f * 5. + e.y * 9. ) * .10 ) * mix( 1., b.w, .5 );
          on *= smoothstep( 1.5, 8., distance( cameraPosition, p ) ); p += ( R * q.x + U * q.y ) * s * 2.6 * step( .01, on );
          v = o + .5; k = vec4( f, i, smoothstep( 0., .3, f ) * ( 1. - f ) * on, .5 + .5 * q.y ); vec4 m = viewMatrix * vec4( p, 1. ); m.xyz *= max( .5, 1. + .6 * s / m.z ); gl_Position = projectionMatrix * m; }`,
        fragmentShader: `uniform sampler2D n; uniform float a; uniform vec3 c, c2; varying vec2 v; varying vec4 k; ${CELL} void main(){ vec4 q = texture2D( n, cell( floor( k.y ), clamp( v, .01, .99 ) ) );
          gl_FragColor = vec4( mix( c, c2, k.x * k.x * .8 + .06 ) * ( .35 + 1.7 * q.r * k.w ), q.a * k.z * a ); if ( gl_FragColor.a < .008 ) discard; }`
      })
    );
    const uF = make(
      TONGUES,
      11,
      new THREE.ShaderMaterial({
        uniforms: { T: sky.time, n: { value: null } },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        // un grand foyer porte plus de feu sur plus de sol, jamais des flammes géantes ; chacune avance un peu vers l'oeil : le sol ne la tranche pas
        vertexShader: `attribute vec4 b; attribute vec3 l; attribute vec2 e; uniform float T; varying vec2 v; varying vec3 k; void main(){ ${UP}
          on *= l.z; v = position.xy + .5; k = vec3( e, on ); vec3 p = b.xyz; float big = max( 1., b.w ), one = step( e.x, 1.5 ), s = min( b.w, 1.15 ) * ( one > .5 ? 1.15 : .55 + .45 * e.y ) * mix( .55, 1., on ) * step( .01, on );
          if ( e.x < .5 ) { p += vec3( position.x, 0., -position.y ) * 2.6 * b.w * step( .01, on ) + vec3( 0., .06, 0. ); gl_Position = projectionMatrix * viewMatrix * vec4( p, 1. ); }
          else { float a = e.y * 40. + e.x * 2.1; p += vec3( cos( a ), 0., sin( a ) ) * ( one > .5 ? .05 : .22 * min( b.w, 1. ) + .55 * ( big - 1. ) ) * on;
            p += R * ( position.x + .16 * v.y * v.y ) * s + normalize( vec3( 0., .7, 0. ) + .3 * U ) * ( v.y - .13 ) * s * 1.2; vec4 m = viewMatrix * vec4( p, 1. ); m.xyz *= max( .3, 1. + .45 * s / m.z ); gl_Position = projectionMatrix * m; } }`,
        fragmentShader: `uniform sampler2D n; uniform float T; varying vec2 v; varying vec3 k; ${CELL} void main(){ vec3 c;
          if ( k.x < .5 ) { float d = length( v - .5 ) * 2.; c = vec3( .62, .20, .03 ) * pow( max( 0., 1. - d ), 2.2 ) * ( .8 + .2 * sin( T * 9. + k.y * 30. ) * sin( T * 5.3 + k.y * 11. ) ) * k.z; }
          else { float f = T * ( 22. + 6. * k.y ) + k.y * 64. + k.x * 17.; vec2 u = clamp( v, .02, .98 ); if ( k.y > .5 ) u.x = 1. - u.x; vec4 q = mix( texture2D( n, cell( floor( f ), u ) ), texture2D( n, cell( floor( f ) + 1., u ) ), fract( f ) );
            c = q.rgb * q.a * vec3( 1.5, 1.05, .8 ) * min( 1., k.z * 1.5 ); }
          gl_FragColor = vec4( c, 1. ); }`
      })
    );
    L.forEach((q, i) => this.set(i, q[0], q[1], q[2], q[3], q[4], -1e4, 1e6));
    this.span();
    const put = t => {
      uS.value = t.smoke;
      uF.value = t.fire;
      this.ready = true;
      this.span();
    };
    const t = sheets();
    if (t.then) t.then(put, () => (own = null));
    else put(t);
  }
  set(i, x, y, z, s, fire, t0, t1) {
    for (const o of this.meshes) {
      const g = o.geometry,
        m = g.userData.m,
        { b, l } = g.attributes;
      for (let j = i * m; j < (i + 1) * m; j++) {
        b.setXYZW(j, x, y, z, s);
        l.setXYZ(j, t0, t1, fire);
      }
      b.needsUpdate = l.needsUpdate = true;
    }
    this.end[i] = t1;
  }
  span() {
    for (const o of this.meshes) {
      o.geometry.instanceCount = this.top * o.geometry.userData.m;
      o.visible = this.ready && this.top > 0;
    }
  }
  /** allume un foyer de taille s (cases) pour dur secondes ; faux s'il ne reste plus de place */
  light(x, y, z, s, dur, fire = 1) {
    const T = sky.time.value;
    for (let i = this.fixed; i < this.n; i++)
      if (this.end[i] < T) {
        this.set(i, x, y, z, s, fire, T, T + dur);
        this.top = Math.max(this.top, i + 1);
        this.span();
        return true;
      }
    return false;
  }
  /** éteint les places libérées en bout de liste ; peut n'être appelé que de temps en temps */
  trim() {
    let k = this.top;
    while (k > this.fixed && this.end[k - 1] < sky.time.value) k--;
    this.top = k;
    this.span();
  }
}
