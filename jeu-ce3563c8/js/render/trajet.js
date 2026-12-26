// Trajet des ennemis, tracé sur la route : un seul maillage par carte, donc un seul appel de dessin, posé une fois pour toutes sur le relief ;
// seul le temps change d'une image à l'autre. Deux dessins : « chevrons » (trains de trois pointes effilées qui filent vers le QG le long d'un fil)
// et « ruban » (fil continu parcouru d'impulsions).
import * as THREE from '../../vendor/three.min.js';
import { mire, POINT, NET, TEINTE, ORDRE } from './reperes.js';

/** dessin retenu */
export const STYLE = 'chevrons';
const PAS = 0.1, // un point de route tous les dixièmes de case
  COL = [-1, 0, 1], // colonnes du ruban, en travers
  AVANT = 3, // cases de route tracées avant la porte
  VITE = 1.7, // cases par seconde
  TRAIN = 3.4, // cases entre deux départs
  ECART = 1.12, // entre deux pointes d'un train, en demi-largeurs de tracé
  COMMUN = 0.3; // deux routes plus proches que cela, dans le même sens, n'en font qu'une

const lisse = (a, b, x) => {
  x = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return x * x * (3 - 2 * x);
};

/**
 * Routes tracées : pour chacune, un point tous les PAS { x, y, z, nx, nz, p (pente en travers), s (distance au QG, négative), a (opacité) }.
 * Opacité nulle dans les tunnels et sur les tronçons déjà tracés par une route précédente.
 */
export function tracer(map, h) {
  const L = [],
    sol = h.low || h,
    q = {};
  for (const p of map.paths) {
    const P = [],
      s1 = p.length - 1.15, // le QG occupe la fin de la route
      n = Math.ceil((s1 + (p.back ? AVANT : 0)) / PAS),
      s0 = s1 - n * PAS;
    for (let i = 0; i <= n; i++) {
      const s = s0 + i * PAS;
      p.at(s, 0, q);
      const l = Math.hypot(q.dx, q.dz) || 1,
        nx = -q.dz / l,
        nz = q.dx / l,
        g = sol(q.x - nx * 0.25, q.z - nz * 0.25),
        d = sol(q.x + nx * 0.25, q.z + nz * 0.25);
      let a = lisse(0, 1.6, s - s0) * (1 - lisse(-0.8, 0, s - s1));
      for (const t of p.hid || []) a *= Math.max(1 - lisse(-0.45, -0.05, s - t[0]), lisse(0.05, 0.45, s - t[1]));
      // tronçon commun à deux routes : la première le trace, la suivante s'arrête en le rejoignant ; même distance au QG, donc même cadence
      for (const o of L) {
        let b = 9;
        for (let k = 0; k < o.length; k += 2) {
          const e = o[k];
          if (e.a > 0.05 && e.nx * nx + e.nz * nz > 0.9) b = Math.min(b, Math.hypot(e.x - q.x, e.z - q.z));
        }
        a *= lisse(COMMUN * 0.5, COMMUN * 1.4, b);
      }
      P.push({ x: q.x, y: Math.max(sol(q.x, q.z), (g + d) / 2), z: q.z, nx, nz, p: (d - g) / 0.5, s: s - p.length, a });
    }
    // ornières et cailloux ne font pas trembler le tracé : hauteur et pente moyennes sur une case, jamais sous la bosse la plus proche
    const Y = P.map(e => e.y),
      G = P.map(e => e.p);
    P.forEach((e, i) => {
      let y = 0,
        g = 0,
        w = 0;
      for (let k = Math.max(0, i - 5); k <= Math.min(n, i + 5); k++) {
        const c = 6 - Math.abs(k - i);
        y += Y[k] * c;
        g += G[k] * c;
        w += c;
      }
      e.y = Math.max(y / w, Y[i] - 0.05) + 0.045;
      e.p = g / w;
    });
    L.push(P);
  }
  return L;
}

/** couleur d'un trait : liseré presque noir, teinte de l'ennemi, cœur plus chaud là où k vaut 1 */
const FEU = `const vec3 C = vec3( ${TEINTE.ennemi} ); vec3 feu( float k, float c ) { return mix( vec3( .02, .004, .002 ), C * mix( .7, 1.9, k ) + vec3( .26, .16, .06 ) * k * k, c ); }`;
/**
 * Ce que chaque pixel dessine. Ruban : v.x = distance au QG, v.y = travers (1 au bord du tracé), v.z = demi-largeur (cases). Pointe : v.x = retard sur
 * le sommet, v.y = travers, en demi-largeurs. v.w = opacité ; z = taille d'un point de rendu en demi-largeurs.
 */
const DESSIN = {
  chevrons: {
    large: 0.2,
    // un fil sur l'axe, plus vif juste derrière chaque train
    ruban: `float d = ( ${TRAIN} - mod( v.x - uT, ${TRAIN} ) ) / v.z - 2.7, q = net( .05 - abs( v.y ), z );
      col = C; a = q * ( .24 + .6 * step( 0., d ) * exp( -max( d, 0. ) * .3 ) );`,
    // bord avant à 45 degrés, bord arrière plus fermé : un trait épais à la pointe, qui se perd vers les ailes
    pointe: `float y = abs( v.y ), e = v.x - y * 1.02, m = min( e * .7, ( .46 - y * .4 - e ) * .85 ), o = clamp( 1. + min( m, 1. - y ) / .17, 0., 1. ), c = net( m, z ) * net( 1. - y, z );
      col = feu( 1. - clamp( e / .46, 0., 1. ), c ); a = max( c, o * o * .62 );`
  },
  ruban: {
    large: 1.1,
    // fil fin et deux rives discrètes ; chaque impulsion grossit jusqu'à une pointe effilée
    ruban: `float y = abs( v.y ), d = ( ${TRAIN} - mod( v.x - uT, ${TRAIN} ) ) / v.z, p = exp( -d * .3 );
      float w = max( .085, mix( .36, .085, smoothstep( 1., 7., d ) ) * min( 1., d / 1.5 ) ), m = w - y, c = net( m, z ), o = clamp( 1. + m / .16, 0., 1. ), r = net( .035 - abs( y - .92 ), z ) * .34;
      col = feu( p, max( c, r ) ); a = max( max( c * mix( .62, 1., p ), r ), o * o * .42 );`,
    pointe: 'col = C; a = 0.;'
  }
};

export class Trajet {
  constructor(root, map, h, style = STYLE) {
    this.t = 0;
    const L = tracer(map, h),
      K = COL.length,
      W = Math.max(...L.map(P => P.length)),
      D = new Float32Array(W * L.length * 4), // points de route, une ligne par route : les pointes s'y placent d'elles-mêmes
      pos = [],
      N = [],
      S = [],
      ix = [];
    let v = 0;
    L.forEach((P, r) => {
      P.forEach((q, i) => {
        D.set([q.x, q.y, q.z, q.a], (r * W + i) * 4);
        for (const c of COL) {
          pos.push(q.x, q.y, q.z);
          N.push(q.nx, q.nz, c, q.p);
          S.push(q.s, q.a, 0);
          v++;
        }
        // rien à dessiner là où tout est transparent (tunnels, tronçons communs)
        if (i && q.a + P[i - 1].a > 0.01) for (let k = v - K; k < v - 1; k++) ix.push(k - K, k - K + 1, k + 1, k - K, k + 1, k);
      });
      // pointes : trois par train, un train tous les TRAIN ; mêmes départs pour toutes les routes, comptés depuis le QG
      const s0 = P[0].s,
        s1 = P[P.length - 1].s;
      for (let k = Math.floor(s0 / TRAIN) - 1; k * TRAIN < s1; k++)
        for (let i = 0; i < 3; i++) {
          for (const [x, d] of [
            [-1.14, -0.2],
            [1.14, -0.2],
            [1.14, 1.3],
            [-1.14, 1.3]
          ]) {
            pos.push(x, d, 0);
            N.push(r, k * TRAIN, i, s0);
            S.push(0, 0, 1);
          }
          ix.push(v, v + 1, v + 2, v, v + 2, v + 3);
          v += 4;
        }
    });
    const g = (this.geo = new THREE.BufferGeometry());
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('aN', new THREE.Float32BufferAttribute(N, 4));
    g.setAttribute('aS', new THREE.Float32BufferAttribute(S, 3));
    g.setIndex(ix);
    const T = (this.tex = new THREE.DataTexture(D, W, L.length, THREE.RGBAFormat, THREE.FloatType));
    T.needsUpdate = true;
    this.u = { ...mire, uT: { value: 0 }, uA: { value: 0 }, uR: { value: T } };
    this.mesh = new THREE.Mesh(g, this.matiere(style));
    this.mesh.name = 'trajet';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = ORDRE.trajet;
    this.mesh.visible = false;
    root.add(this.mesh);
  }
  matiere(style) {
    this._style = DESSIN[style] ? style : STYLE;
    const Q = DESSIN[this._style];
    return new THREE.ShaderMaterial({
      uniforms: this.u,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      // demi-largeur comptée à l'écran, bornée en cases : lisible en vue d'ensemble, jamais plus large que la route ni démesurée de près
      vertexShader: `${POINT} attribute vec4 aN; attribute vec3 aS; uniform float uT, uD; uniform highp sampler2D uR; varying vec4 v; varying vec2 b;
        /** point de la route à la distance s du QG */
        vec4 route( float s ) { float c = ( s - aN.w ) * ${(1 / PAS).toFixed(1)}; int i = int( floor( c ) ), n = textureSize( uR, 0 ).x - 2; if ( i < 0 || i > n ) return vec4( 0. );
          return mix( texelFetch( uR, ivec2( i, int( aN.x + .5 ) ), 0 ), texelFetch( uR, ivec2( i + 1, int( aN.x + .5 ) ), 0 ), fract( c ) ); }
        float large( vec3 p, out float t ) { t = point( viewMatrix * vec4( p, 1. ) ); return clamp( 11.5 * t, .17, .36 ); }
        void main() {
          float t, w; vec3 q;
          if ( aS.z < .5 ) {
            w = large( position, t ); q = position + vec3( aN.x, aN.w, aN.y ) * aN.z * w * ${Q.large}; v = vec4( aS.x, aN.z * ${Q.large}, w, aS.y );
          } else {
            // pointe rigide, couchée sur la corde de la route : elle garde sa forme dans les virages
            vec4 h = route( aN.y + uT ); w = large( h.xyz, t ); float s = aN.y + uT - aN.z * w * ${ECART};
            vec4 a = route( s ), z = route( s - w );
            if ( h.w <= 0. || a.w * z.w <= .01 ) { gl_Position = vec4( 2., 2., 2., 1. ); return; }
            vec3 f = normalize( a.xyz - z.xyz ), l = normalize( vec3( -f.z, 0., f.x ) );
            q = a.xyz + ( l * position.x - f * position.y ) * w; v = vec4( position.y, position.x, w, min( a.w, z.w ) * ( 1. - aN.z * .27 ) );
          }
          b = vec2( t / ( uD * w ), aS.z ); gl_Position = devant( viewMatrix * vec4( q, 1. ), .22 );
        }`,
      fragmentShader: `uniform float uT, uA, uEx; varying vec4 v; varying vec2 b; ${NET} ${FEU}
        void main() { vec3 col; float a, z = b.x; if ( b.y < .5 ) { ${Q.ruban} } else { ${Q.pointe} }
          a *= v.w * uA; if ( a < .012 ) discard; gl_FragColor = vec4( col * uEx, a ); }`
    });
  }
  /** 'chevrons' ou 'ruban' */
  get style() {
    return this._style;
  }
  set style(s) {
    if (s === this._style || !DESSIN[s]) return;
    this.mesh.material.dispose();
    this.mesh.material = this.matiere(s);
  }
  /** dt : temps réel (le monde peut être figé) */
  frame(dt, visible) {
    const u = this.u,
      d = Math.min(dt, 0.1);
    this.t = (this.t + d) % (TRAIN / VITE); // le motif se répète : le temps reste petit, donc précis
    u.uT.value = this.t * VITE;
    u.uA.value += ((visible ? 1 : 0) - u.uA.value) * Math.min(1, d * (visible ? 7 : 10));
    if (!visible && u.uA.value < 0.02) u.uA.value = 0;
    this.mesh.visible = u.uA.value > 0;
  }
  dispose() {
    this.mesh.removeFromParent();
    this.mesh.material.dispose();
    this.geo.dispose();
    this.tex.dispose();
  }
}
