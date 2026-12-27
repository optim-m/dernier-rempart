// Sol cuit : le mélange de matières du terrain (herbe, route, ornières, trous d'obus, parois vues de dessus) demande une vingtaine de lectures de
// textures par point. Il ne change pas pendant la partie : il est dessiné une fois, au chargement, vu d'en haut, dans deux images (la zone de jeu,
// fine ; ses abords, plus grossière). Ensuite chaque point du sol ne lit plus qu'une texture, plus l'ombre. Les détails de près sont ajoutés à part.
import * as THREE from '../../vendor/three.min.js';
import { VS, FS, FEUILLE, uniformes } from './leger.js';
import { mood } from './lod.js';
import { sol } from './ombres.js';

/** zones cuites (cases) : la zone de jeu et ses abords */
export const FIN = { x0: -4, x1: 14, z0: -5, z1: 25 };
export const LARGE = { x0: -12, x1: 22, z0: -12, z1: 30 };
/** points par case selon la qualité : zone de jeu, abords, poids des matières (de près), détails de près */
export const FINESSE = {
  haute: { fin: 96, large: 36, poids: 32, detail: 1 },
  moyenne: { fin: 80, large: 28, poids: 24, detail: 1 },
  basse: { fin: 56, large: 20, poids: 16, detail: 0 }
};
/** le terrain garde son dessin jusqu'à UNI[0] cases du bord de la carte, puis fond jusqu'à une teinte unie à UNI[1] */
export const UNI = [4.5, 10.5];

const cadre = b => new THREE.Vector4(b.x0, b.z0, 1 / (b.x1 - b.x0), 1 / (b.z1 - b.z0));

// ------------------------------------------------------------------ parois
/** matière des parois, plaquée selon leur orientation ; attend p, vW, N0, n1, n2, mz (relief du sol voisin) et rend cs */
const ROCHE = `
        float an = smoothstep( .3, .7, abs( N0.x ) / ( abs( N0.x ) + abs( N0.z ) + 1e-3 ) ); float vy = vW.y * uCl.y + ( n2.b - .5 ) * .03;
        vy += ( n1.r - .5 ) * uCs.w + ( n2.g - .5 ) * uCs.w * .25;
        vec3 cs = mix( texture2D( tS, vec2( p.x * uCl.x, vy ) ).rgb, texture2D( tS, vec2( p.y * uCl.x + .37, vy ) ).rgb, an );
        // strates : les bancs clairs restent dans la teinte de la roche, et s'effacent par plages sous la poussière
        if ( uCs.w > 0. ) { float l = dot( cs, vec3( .3, .59, .11 ) ); cs *= mix( 1., .50, smoothstep( .26, .62, l ) ); cs = mix( cs, vec3( .30, .245, .20 ), .16 + .44 * smoothstep( .40, .66, n1.g * .6 + n2.a * .4 ) ); }
        // pied et dos des parois : la matière est vue de dessus, sinon elle s'étire en longs fils
        if ( uCs.z > 0. ) cs = mix( cs, texture2D( tS, mat2( .8, .6, -.6, .8 ) * p * uCl.x * 1.25 ).rgb, uCs.z * smoothstep( .50, .80, N0.y ) );
        cs *= kS; cs = mix( vec3( dot( cs, vec3( .3, .59, .11 ) ) ), cs, uSat * uCs.x ); cs = mix( cs, kS * .34, uCs.y );
        // ravines et coulures : la paroi n'est jamais unie
        cs *= mix( .70 + .60 * texture2D( tNoise, vec2( mix( p.x, p.y, an ) * .62, vW.y * .10 + .2 ) ).a, 1., smoothstep( .40, .70, N0.y ) );`;
const ROCHE_U = `uniform sampler2D tS; uniform vec3 kS, kC; uniform vec2 uCl; uniform vec4 uCs; uniform float uSat;`;

// ------------------------------------------------------------------ cuisson
/**
 * uSort 0 : couleur (ombre de contact comprise) et part de soleil reçue ; 1 : poids des matières (R route et terre, G second sol, B nappe d'eau,
 * A sol mouillé) ; 2 : lueur de la lave (RVB / 3) et décalage de sa pulsation
 */
const CUIRE_VS = `
uniform vec4 uCadre; uniform sampler2D tNoise; uniform float uDune; uniform vec2 uSunD; varying vec3 vW, vWN; varying float vDune;
void main() {
  vW = position; vWN = normal; vDune = 0.;
  if ( uDune > 0. ) { vec2 p = position.xz, q = p * vec2( .034, .062 ) + textureLod( tNoise, p * .043, 0. ).rg * .06; vDune = textureLod( tNoise, q, 0. ).b - textureLod( tNoise, q + uSunD * vec2( .034, .062 ), 0. ).b; }
  gl_Position = vec4( ( position.xz - uCadre.xy ) * uCadre.zw * 2. - 1., 0., 1. );
}`;
const CUIRE_FS = `
varying vec3 vW, vWN; varying float vDune; ${ROCHE_U}
uniform sampler2D tA,tB,tR,nA,nB,nR,tMask,tRel,tNoise,tWay,tWar; uniform vec4 uMask,uWar,uS,kV,kP,kL; uniform vec3 kA,kB,kR,kLo,kHi,kU,kW,kE,uSoleil;
uniform float uStrip,uMud,uLines,uWet,uSnowRoad,uLava,uCrack,uDune,uPave; uniform int uSort;
void main() {
      vec2 p = vW.xz, mu = ( p - uMask.xy ) * uMask.zw; vec4 mk = texture2D( tMask, mu ), m2 = texture2D( tRel, mu );
      vec4 n1 = texture2D( tNoise, p * .043 ), n2 = texture2D( tNoise, p * .21 + .37 );
      vec2 ua = p * uS.x, ub = mat2( .8, .6, -.6, .8 ) * p * uS.y, ur = p * uS.z;
      vec3 cA = texture2D( tA, ua ).rgb; cA = mix( cA, texture2D( tA, mat2( .6, -.8, .8, .6 ) * ua * .43 + .3 ).rgb, .45 ) * kA; vec3 mA = texture2D( nA, ua ).xyz;
      vec3 cB = texture2D( tB, ub ).rgb * kB, mB = texture2D( nB, ub ).xyz, cR = texture2D( tR, ur ).rgb, mR = texture2D( nR, ur ).xyz; float gr = dot( cR, vec3( .3, .59, .11 ) );
      cR = mix( cR, texture2D( tR, mat2( .77, -.64, .64, .77 ) * ur * .21 + .4 ).rgb, .42 ) * kR; cR = mix( vec3( dot( cR, vec3( .3, .59, .11 ) ) ), cR, .70 );
      vec4 wy = texture2D( tWay, mu ), wa = texture2D( tWar, clamp( ( p - uWar.xy ) * uWar.zw, 0., 1. ) ); vec2 gw = ( wa.rg - .50196 ) * 4.; float soil = min( wa.b * 1.12, 1. ), pond = smoothstep( .925, .985, wa.b + ( n2.b - .5 ) * .045 );
      float wb = smoothstep( 1. - uS.w - .07, 1. - uS.w + .07, n1.r * .75 + n2.g * .25 + ( mB.z - mA.z ) * .16 );
      float ax = mk.r * 2., rd = ax + ( ( n2.r - .5 ) * .20 + ( n1.g - .5 ) * .10 ) * ( 1. - .85 * uLines );
      float wr = 1. - smoothstep( .47, .60, rd + ( mA.z - mR.z ) * .16 ), yard = smoothstep( .25, .75, mk.a + ( n2.b - .5 ) * .5 ); if ( uLines > 0. ) wr = 1. - smoothstep( .575, .59, ax ); wr = max( wr, yard ) * ( 1. - smoothstep( .22, .45, vW.y ) );   // jamais de chaussée sur le dos d'une butte
      vec3 c = mix( cA, cB, wb ), m = mix( mA, mB, wb );
      // grandes plages de teinte : ombre froide, soleil chaud, puis une teinte d'accent propre au thème
      c *= mix( kLo, kHi, smoothstep( .28, .72, n1.b * .8 + n2.a * .2 ) );
      // dunes, congères : grandes ondulations éclairées par le soleil
      c *= 1. + clamp( vDune * 4.6 * uDune, -.26, .24 );
      if ( kP.w > 0. ) { float pt = smoothstep( .54, .68, n1.a * .72 + n2.g * .28 ) * kP.w; c = mix( c, ( dot( c, vec3( .3, .59, .11 ) ) * 1.6 + .02 ) * kP.rgb, pt ); }
      c = mix( vec3( dot( c, vec3( .3, .59, .11 ) ) ), c, uSat );
      // bas-côté : terre foulée et gravillons chassés de la chaussée, en langues irrégulières
      float vg = smoothstep( .44, .58, rd ) * ( 1. - smoothstep( .66, 1.12, rd + ( n2.g - .5 ) * .9 + ( mA.z - .5 ) * .25 ) ) * ( 1. - uLines ); c = mix( c, mix( c, cR, .5 ) * kV.rgb, vg * kV.w );
      c = mix( c, c * kU, clamp( ( 1. - mk.b ) * 1.3, 0., 1. ) );
      // chaussée : roulement tassé et sombre dans les ornières, gravillons clairs entre elles, touffes au milieu, empreintes de chenilles
      float w1 = abs( ax - .235 - ( n2.a - .5 ) * .06 ), rut = ( 1. - smoothstep( .05, .12, w1 ) ) * ( 1. - uLines ) * ( .5 + .5 * smoothstep( .30, .62, n2.b ) ) * ( 1. - .6 * wy.a );
      float ph = atan( wy.b, wy.g ) * .15915494, fk = fwidth( ph * 21. ), tread = sin( ph * 131.947 + wy.r * 16. ) * ( 1. - smoothstep( .5, 1.4, fk ) );
      cR *= 1. - rut * ( .24 + .10 * tread ); cR *= .84 + .32 * n2.g; cR *= 1. + ( gr - .45 ) * .5 * ( 1. - rut ); cR = mix( cR, cR * .84, smoothstep( .40, .58, rd ) * .6 );
      if ( uStrip > 0. ) cR = mix( cR, c * .92, uStrip * ( 1. - smoothstep( .05, .15, ax + ( n2.r - .5 ) * .14 ) ) * smoothstep( .36, .58, n1.g * .4 + mA.z * .35 + n2.b * .3 ) * ( 1. - wy.a ) * ( 1. - yard ) );
      if ( uLines > 0. ) {
        // enrobé : pièces de goudron, fissures, axe discontinu et rives usés, puis bordure de trottoir
        float pa = smoothstep( .60, .63, n1.a * .6 + n2.r * .4 ); cR *= 1. - .22 * pa; cR *= 1. - .5 * ( 1. - smoothstep( .0, .012, abs( n2.g - .5 + ( mR.z - .5 ) * .2 ) ) ) * step( .45, n1.r );
        float us = smoothstep( .30, .52, n2.b * .6 + mR.z * .5 ) * ( 1. - wy.a ) * ( 1. - yard ), ln = ( 1. - smoothstep( .014, .022, ax ) ) * ( 1. - smoothstep( .11, .13, abs( ph ) ) ), ed = 1. - smoothstep( .010, .018, abs( ax - .50 ) );
        cR = mix( cR, vec3( .56, .54, .47 ), max( ln, ed * .45 ) * us * .75 );
        float kb = smoothstep( .588, .596, ax ) * ( 1. - smoothstep( .650, .658, ax ) ) * ( 1. - yard ), jt = smoothstep( .02, .06, abs( fract( ph * 4. ) - .5 ) ); c = mix( c, vec3( .40, .39, .37 ) * ( .7 + .5 * n2.g ) * ( .55 + .45 * jt ), kb ); c *= 1. - .35 * ( 1. - smoothstep( .0, .05, abs( ax - .585 ) ) ) * ( 1. - yard );
      }
      if ( uSnowRoad > 0. ) { float sn = smoothstep( .35, .75, n2.g * .6 + n1.r * .4 + smoothstep( .30, .55, rd ) * .45 - rut * .3 ); cR = mix( cR, cA * .93, sn * .8 ); }
      c = mix( c, cR, wr ); m = mix( m, mR, wr );
      c *= 1. - .16 * ( 1. - smoothstep( .0, .10, abs( rd - .57 ) ) ) * ( 1. - yard ) * ( 1. - uSnowRoad * .6 ) * ( 1. - uLines );
      // champ de bataille : terre retournée, suie, flaques au fond des trous
      float ge = uPave > 0. ? .10 + .42 * texture2D( tNoise, p * 1.7 ).g + .36 * texture2D( tNoise, p * 4.9 ).b : gr; vec3 ce = kE * ( .5 + 1.15 * ge ) * ( .8 + .4 * n2.r ); c = mix( c, ce, smoothstep( .06, .72, soil + ( mR.z - .5 ) * .22 ) * ( 1. - .6 * wr * step( wa.b, .5 ) ) ); m = mix( m, mix( mR, vec3( .5, .5, ge + .2 ), uPave ), soil * mix( .7, 1., uPave ) );
      c = mix( c, vec3( .020, .018, .017 ) + c * .16, wa.a * ( .72 + .5 * ( n2.g - .5 ) ) );
      c = mix( c, kE * .20 + vec3( .006, .009, .010 ), pond * .9 );
      // relief de la carte : éboulis au pied, arête claire. Les faces raides sont dessinées à part (voir PAROI), cette image les voit de dessus
      vec2 g = ( m2.rg - .502 ) * 8.; float sg = length( g ), cv = ( m2.b - .502 ) * 2.; vec3 N0 = normalize( mix( vWN, vec3( -g.x, 1., -g.y ), smoothstep( .06, .4, sg ) ) );
      float foot = smoothstep( .05, .42, -cv ), sl = 1. - smoothstep( .66, .84, N0.y ), rub = foot * step( .02, sg + foot * .1 ) * smoothstep( .42, .56, n2.r * .6 + mA.z * .5 ) * ( 1. - wr );
      if ( rub > .01 ) { ${ROCHE} c = mix( c, cs * ( .78 + .62 * n2.r ), rub * .75 ); }
      c = mix( c, c * kC + .008, smoothstep( .05, .38, cv ) * ( .35 + .5 * n2.g ) ); c *= 1. - .30 * foot * ( 1. - wr * .6 );
      if ( kL.a > 0. ) { float lw = ( mk.g - .5 ) * 2., lu = ( 1. - smoothstep( kL.a * .45, kL.a, lw + ( n2.g - .5 ) * .7 ) ) * ( 1. - smoothstep( .8, .98, lw ) ); c = mix( c, ( dot( c, vec3( .3, .59, .11 ) ) * .9 + .05 * mA.z ) * kL.rgb, lu * .82 * ( 1. - wr ) * ( 1. - sl ) ); }   // prairie au bord de l'eau
      // rives : boue sombre ou sable mouillé
      float wd = ( mk.g - .5 ) * 2. + ( n2.b - .5 ) * .16, bank = 1. - smoothstep( .02, .34, wd ); c = mix( c, c * kW, bank * .9 );
      // ornières boueuses : luisantes par plaques seulement ; pluie : sol assombri, flaques qui se forment dans les creux
      float wetr = rut * uMud * smoothstep( .40, .62, n2.b * .7 + n1.a * .3 ); c *= 1. - rut * uMud * .30;
      float pud = uWet * smoothstep( .57, .68, n1.g * .6 + n2.r * .4 + wr * .05 + rut * ( .10 * n2.b - .02 ) ); c *= 1. - uWet * .30 - pud * .26;
      float gAO = mk.b * mk.b; c *= mix( .48, 1., gAO ) * mix( 1., gAO, .55 ) * ( .82 + .34 * m.z );
      if ( uSort == 1 ) { gl_FragColor = vec4( max( wr, soil * .8 ), wb, max( pond, pud * mix( .16, .6, max( wr, soil ) ) ), max( max( uWet, pond ), wetr ) ); return; }
      if ( uLava + uCrack > 0. ) {
        vec3 gE = vec3( 0. ); if ( uLava > 0. ) { float hot = 1. - smoothstep( -.05, 1.15, wd + ( n2.g - .5 ) * .3 ); gE = vec3( 1.35, .22, .02 ) * hot * hot * ( .55 + .9 * m.z ); }
        // croûte fendue : filets de lave par plages, jamais sur la route ni dans les cours
        if ( uCrack > 0. ) {
          vec2 q = p * .125 + ( n2.rg - .5 ) * .05; float e1 = abs( texture2D( tNoise, q ).b - .5 ), e2 = abs( texture2D( tNoise, q * 1.7 + .31 ).r - .5 ), zone = smoothstep( .52, .66, n1.g * .8 + n2.a * .2 ) * mix( .55, 1., smoothstep( 1.4, 2., rd ) ) * smoothstep( .85, 1.5, rd ) * ( 1. - sl ) * ( 1. - yard );
          float ck = min( e1, e2 * 1.5 ) + ( mA.z - .5 ) * .012, lg = max( .012, fwidth( ck ) * 1.3 ), hot = ( 1. - smoothstep( .0, lg, ck ) ) * mix( .35, 1., .012 / lg ) * zone, halo = ( 1. - smoothstep( .0, .085, ck ) ) * zone; c *= 1. - .45 * halo;
          gE += uCrack * ( vec3( 2.6, .62, .06 ) * hot + vec3( .30, .045, .004 ) * halo * halo );
        }
        if ( uSort == 2 ) { gl_FragColor = vec4( gE / 3., fract( n1.r * 3. ) ); return; }
      }
      vec2 nn = vec2( m.x * 2. - 1., 1. - m.y * 2. ) * ( 1. - pud ) * ( 1. - pond );
      vec3 gN = normalize( N0 + vec3( nn.x - gw.x * ( 1. - pond ) * .9, 0., nn.y - gw.y * ( 1. - pond ) * .9 ) * .85 );
      gl_FragColor = vec4( max( c, 0. ), max( 0., dot( gN, uSoleil ) ) );
}`;
/** détail de près d'une matière : ce que l'image cuite, moins fine, a perdu. RG écart de pente, B écart de clarté (128 = aucun) */
const DETAIL_FS = `varying vec2 v; uniform sampler2D tC, tN; uniform float uL;
void main() {
  vec3 c = texture2D( tC, v ).rgb, c1 = textureLod( tC, v, uL ).rgb, n = texture2D( tN, v ).xyz, n1 = textureLod( tN, v, uL ).xyz; const vec3 G = vec3( .3, .59, .11 );
  gl_FragColor = vec4( ( n.xy - n1.xy ) * .5 + .50196, .5 * clamp( ( dot( c, G ) + .01 ) / ( dot( c1, G ) + .01 ) * ( .82 + .34 * n.z ) / ( .82 + .34 * n1.z ), 0., 2. ), 1. );
}`;

let four = null; // matières de cuisson, gardées d'une carte à l'autre : elles ne se compilent qu'une fois
const cible = (w, h, srgb, aniso = 2) => {
  const t = new THREE.WebGLRenderTarget(w, h, {
    depthBuffer: false,
    colorSpace: srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
    anisotropy: aniso
  });
  return t;
};
/**
 * Cuit le sol. geo : maillage complet (positions, normales) ; U : uniformes du mélange ; feu : la carte a de la lave ; extra : nappes à fondre
 * dans le sol (cultures). Renvoie { fin, large, poids, feu, feuL, dA, dB, dR, dispose() } : des cibles de rendu.
 */
export function cuire(r, geo, U, soleil, feu, extra, qualite = 'haute') {
  const Q = FINESSE[qualite] || FINESSE.haute;
  if (!four) {
    const o = { depthTest: false, depthWrite: false, side: THREE.DoubleSide, blending: THREE.NoBlending };
    four = {
      sol: new THREE.ShaderMaterial({
        name: 'cuisson',
        vertexShader: CUIRE_VS,
        fragmentShader: CUIRE_FS,
        uniforms: { uCadre: { value: null }, uSort: { value: 0 } },
        ...o
      }),
      detail: new THREE.ShaderMaterial({
        name: 'detail',
        vertexShader: 'varying vec2 v; void main() { v = uv; gl_Position = vec4( position.xy, 0., 1. ); }',
        fragmentShader: DETAIL_FS,
        uniforms: { tC: { value: null }, tN: { value: null }, uL: { value: 0 } },
        ...o
      })
    };
  }
  const max = Math.min(4096, r.capabilities.maxTextureSize),
    taille = (b, k) => {
      const f = Math.min(k, max / (b.x1 - b.x0), max / (b.z1 - b.z0));
      return [Math.round((b.x1 - b.x0) * f), Math.round((b.z1 - b.z0) * f)];
    },
    sc = new THREE.Scene(),
    cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1),
    m = new THREE.Mesh(geo, four.sol),
    out = { Q },
    avant = r.getRenderTarget(),
    { uCadre: uC, uSort } = four.sol.uniforms;
  // three garde l'objet `uniforms` de la première compilation : on le remplit, on ne le remplace jamais (sinon la 2e carte reprend les réglages de la 1re)
  const V = four.sol.uniforms;
  for (const [k, u] of Object.entries({ ...U, uSoleil: { value: soleil } })) {
    if (!V[k]) four.sol.needsUpdate = true;
    (V[k] ||= { value: null }).value = u.value;
  }
  m.frustumCulled = false;
  sc.add(m);
  const passe = (nom, b, k, sort, srgb) => {
    const t = (out[nom] = cible(...taille(b, k), srgb));
    uC.value = cadre(b);
    uSort.value = sort;
    r.setRenderTarget(t);
    r.render(sc, cam);
    // les nappes des cultures se fondent dans la couleur, pas dans la part de soleil
    if (sort === 0)
      for (const e of extra) {
        const s = new THREE.Scene();
        e.material.uniforms.uCadre.value = uC.value;
        s.add(e);
        const c = r.autoClear;
        r.autoClear = false;
        r.render(s, cam);
        r.autoClear = c;
      }
  };
  passe('fin', FIN, Q.fin, 0, true);
  passe('large', LARGE, Q.large, 0, true);
  if (Q.detail || U.uWet.value > 0) passe('poids', FIN, Q.poids, 1, false);
  if (U.uWet.value > 0) passe('poidsL', LARGE, 8, 1, false);
  if (feu) {
    passe('feu', FIN, Math.min(64, Q.fin), 2, true);
    passe('feuL', LARGE, Q.large, 2, true);
  }
  if (Q.detail) {
    const q = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), four.detail),
      s = new THREE.Scene();
    q.frustumCulled = false;
    s.add(q);
    for (const [k, c, n, px, u] of [
      ['dA', U.tA, U.nA, 512, U.uS.value.x * 3],
      ['dB', U.tB, U.nB, 512, U.uS.value.y * 3],
      ['dR', U.tR, U.nR, 1024, U.uS.value.z]
    ]) {
      const t = (out[k] = cible(px, px, false));
      t.texture.wrapS = t.texture.wrapT = THREE.RepeatWrapping;
      four.detail.uniforms.tC.value = c.value;
      four.detail.uniforms.tN.value = n.value;
      four.detail.uniforms.uL.value = Math.max(1, Math.log2((1024 * u) / Q.fin));
      r.setRenderTarget(t);
      r.render(s, cam);
    }
    q.geometry.dispose();
  }
  r.setRenderTarget(avant);
  // les textures d'origine ne restent pas retenues d'une carte à l'autre
  for (const k in V) if (V[k].value?.isTexture) V[k].value = null;
  out.dispose = () => {
    for (const k in out) if (out[k] && out[k].isWebGLRenderTarget) out[k].dispose();
  };
  return out;
}

// ------------------------------------------------------------------ couvert imprimé
const encre = {};
/**
 * Dessine des plantes et des cailloux dans l'image du sol, couchés comme on les voit depuis la vue d'ensemble (az : son cap) : leur couleur seulement,
 * la part de soleil du sol ne change pas. L : [maillage instancié, modèle] ; ces maillages ne servent qu'ici et sont rendus aussitôt.
 */
export function imprimer(r, L, az) {
  if (!sol.image || !L.length) return;
  const sc = new THREE.Scene(),
    cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1),
    avant = r.getRenderTarget(),
    c = r.autoClear;
  r.autoClear = false;
  r.setRenderTarget(sol.image);
  for (const [o, m] of L) {
    const M = (encre[m.leaf ? 'feuille' : 'pierre'] ||= new THREE.ShaderMaterial({
      name: 'encre',
      vertexColors: !!m.leaf,
      uniforms: {
        t: { value: null },
        uTint: { value: null },
        uSnow: { value: 0 },
        uLeafSat: mood.uLeafSat,
        uCadre: { value: cadre(FIN) },
        uPli: { value: new THREE.Vector2() }
      },
      vertexShader: `varying vec2 v; varying vec3 c; varying float vF; uniform vec3 uTint; uniform vec4 uCadre; uniform vec2 uPli;
void main() {
  vec4 w = instanceMatrix * vec4( position, 1. ); vec3 n = normalize( mat3( instanceMatrix ) * normal ); v = uv; w.xz -= uPli * ( w.y - instanceMatrix[ 3 ].y );
  c = instanceColor * uTint * ${m.leaf ? 'color' : '( .5 + .5 * n.y )'}; vF = n.y;
  gl_Position = vec4( ( w.xz - uCadre.xy ) * uCadre.zw * 2. - 1., 0., 1. );
}`,
      fragmentShader: `uniform sampler2D t; uniform float uLeafSat, uSnow; varying vec2 v; varying vec3 c; varying float vF;
void main() {
  vec4 q = texture2D( t, v ); vec3 lc = q.rgb * c; float a = 1.;
  ${m.leaf ? `lc = mix( lc, vec3( .78, .84, .92 ), uSnow * smoothstep( .25, .8, vF ) ); ${FEUILLE} a = smoothstep( .3, .6, q.a );` : 'if ( vF < 0. ) discard; lc = mix( vec3( dot( lc, vec3( .3, .59, .11 ) ) ), lc, .7 ) + .02;'}
  gl_FragColor = vec4( lc, a );
}`,
      side: THREE.DoubleSide,
      depthTest: false,
      depthWrite: false,
      transparent: true,
      blending: THREE.CustomBlending,
      blendSrc: THREE.SrcAlphaFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.ZeroFactor,
      blendDstAlpha: THREE.OneFactor
    }));
    o.material = M;
    o.frustumCulled = false;
    M.uniforms.t.value = m.plaque ? m.plaque.texture : m.mat.map;
    M.uniforms.uTint.value = m.leaf ? m.mat.userData.u.uTint.value : m.mat.color;
    M.uniforms.uSnow.value = m.leaf ? m.mat.userData.u.uSnow.value : 0;
    M.uniforms.uPli.value.set(Math.sin(az), Math.cos(az)).multiplyScalar(0.6);
    M.uniformsNeedUpdate = true;
    sc.clear();
    sc.add(o);
    r.render(sc, cam);
    M.uniforms.t.value = null;
    o.dispose();
  }
  r.autoClear = c;
  r.setRenderTarget(avant);
}

// ------------------------------------------------------------------ matière du sol pendant la partie
/** part des détails de près (0 en vue d'ensemble), commune à toutes les cartes ; réglée à chaque image par le terrain */
export const pres = { value: 0 };
/**
 * genre 'fin' : zone de jeu ; 'large' : abords, qui se fondent en une teinte unie loin de la carte ; 'paroi', 'paroiL' : leurs faces raides, avec la roche.
 * C : textures cuites ; U : uniformes du mélange ; o : { W, H taille de la carte, feu : lave }
 */
export function matiereSol(genre, C, U, o = {}) {
  const large = genre === 'large' || genre === 'paroiL',
    paroi = genre === 'paroi' || genre === 'paroiL',
    B = large ? LARGE : FIN,
    D = {};
  if (large) D.LARGE = 1;
  if (paroi) D.PAROI = 1;
  if (!large && C.dA) D.PRES = 1;
  if (U.uWet.value > 0) D.EAU = 1;
  if (o.feu) D.FEU = 1;
  if (U.uAur.value > 0) D.AURORE = 1;
  if (U.uSpark.value > 0 && !large) D.ECLAT = 1;
  const t = k => ({ value: C[k] ? C[k].texture : null }),
    u = uniformes({
      tSol: t(large ? 'large' : 'fin'),
      tPoids: t(large ? 'poidsL' : 'poids'),
      tFeu: t(large ? 'feuL' : 'feu'),
      tDA: t('dA'),
      tDB: t('dB'),
      tDR: t('dR'),
      uCadre: { value: cadre(B) },
      uBiais: { value: Math.log2(C.Q.fin / C.Q.large) },
      uSunD: { value: U.uSoleil3 },
      uPres: pres,
      // les abords commencent à s'unir là où finit la zone fine, jamais avant : sur une carte courte, la route y était coupée net
      uBord: { value: new THREE.Vector4(-0.5, Math.max(o.W - 0.5, FIN.x1 - UNI[0]), -0.5, Math.max(o.H - 0.5, FIN.z1 - UNI[0])) },
      uUni: { value: new THREE.Vector2(...UNI) }
    });
  for (const k of ['tNoise', 'tRel', 'tS', 'uMask', 'uS', 'kS', 'kC', 'uCl', 'uCs', 'uSat', 'uT', 'uCloud', 'uAur']) u[k] = U[k];
  const m = new THREE.ShaderMaterial({
    name: 'sol_' + genre,
    lights: true,
    fog: true,
    defines: D,
    uniforms: u,
    vertexShader: `${VS}
uniform vec4 uCadre, uBord; uniform float uBiais, uT, uCloud, uAur; uniform sampler2D tNoise, tSol, tPoids; uniform vec2 uUni;
varying vec2 vU; varying vec3 vA, vO, vW; varying vec4 vX;
#ifdef LARGE
  varying vec4 vM; varying float vMw;
#endif
#ifdef PAROI
  varying vec3 vWN;
#endif
#ifdef AURORE
  varying vec2 vAu;
#endif
void main() {
  vec3 p = position; vec4 mv = viewMatrix * vec4( p, 1. ); gl_Position = projectionMatrix * mv; vW = p; vU = ( p.xz - uCadre.xy ) * uCadre.zw; vX = vec4( 0. );
  #ifdef LARGE
    // teinte unie au large, puis brume : au ras du sol, l'horizon rejoint le ciel sans trait
    vec2 b = max( vec2( uBord.x - p.x, uBord.z - p.z ), vec2( p.x - uBord.y, p.z - uBord.w ) ); vX.y = smoothstep( uUni.x, uUni.y, length( max( b, 0. ) ) );
    vM = textureLod( tSol, vec2( .5 ), 20. ); vMw = 0.;
    #ifdef EAU
      vMw = textureLod( tPoids, vec2( .5 ), 20. ).a;
    #endif
  #else
    // vers le bord de l'image fine, le grain rejoint celui des abords
    vec2 e = min( vU, 1. - vU ) / uCadre.zw; vX.x = uBiais * ( 1. - smoothstep( .15, 2.4, min( e.x, e.y ) ) );
  #endif
  // nuages et aurores : nappes très étalées, lues aux sommets
  if ( uCloud > 0. ) { vec2 q = p.xz * .021 + vec2( uT * .0032, uT * .0014 ); vX.z = textureLod( tNoise, q, 0. ).r * .75 + textureLod( tNoise, q * 3.1 + .2, 0. ).g * .25; }
  #ifdef AURORE
    { vec2 q = vec2( p.x * .030 + p.z * .012 + uT * .0035, p.z * .010 - uT * .002 ); vAu = vec2( textureLod( tNoise, q, 0. ).r, textureLod( tNoise, q * vec2( .8, 1.3 ) + .43, 0. ).g ); }
  #endif
  vX.w = brume( p, - mv.z );
  #ifdef LARGE
    { vec3 v = cameraPosition - p; float d = length( v ); vX.w = max( vX.w, smoothstep( 14., 60., d ) * smoothstep( 1.8, 5., length( v.xz ) / max( v.y, .01 ) ) ); vX.w = max( vX.w, smoothstep( 70., 100., d ) ); }
  #endif
  vA = ambiante( normal ) + .31831 * eclats( mv.xyz, mat3( viewMatrix ) * normal ); vO = versOmbre( p, normal );
  #ifdef PAROI
    vWN = normal;
  #endif
}`,
    fragmentShader: `${FS}
uniform sampler2D tSol, tPoids, tFeu, tDA, tDB, tDR, tNoise; uniform float uPres, uT, uCloud, uAur; uniform vec3 uSunD, uSoleil; uniform vec4 uS, uCadre;
varying vec2 vU; varying vec3 vA, vO, vW; varying vec4 vX;
struct DirectionalLight { vec3 direction; vec3 color; };
#if NUM_DIR_LIGHTS > 0
  uniform DirectionalLight directionalLights[ NUM_DIR_LIGHTS ];
#endif
#ifdef LARGE
  varying vec4 vM; varying float vMw;
#endif
#ifdef PAROI
  varying vec3 vWN; uniform sampler2D tRel; uniform vec4 uMask; ${ROCHE_U}
#endif
#ifdef AURORE
  varying vec2 vAu;
#endif
#ifdef EAU
  #define REFLET
#elif defined( PRES )
  #define REFLET
#endif
#ifdef REFLET
  uniform samplerCube uEnv; uniform float uEnvK, uEnvL;
  /** sol mouillé (g) et nappes d'eau (n) : le gris du ciel du moment, borné, jamais une nappe blanche */
  vec3 reflet( float g, float n ) {
    vec3 v = normalize( cameraPosition - vW ); float nv = clamp( v.y, 0., 1. ), ro = mix( .62, .30, n ), k = dot( fogColor, vec3( .3, .59, .11 ) );
    vec3 q = textureLod( uEnv, reflect( - v, vec3( 0., 1., 0. ) ), uEnvL * ro * ( 2. - ro ) ).rgb * uEnvK * ( .04 + ( 1. - ro ) * pow( 1. - nv, 5. ) );
    float l = dot( q, vec3( .3, .59, .11 ) ); q = mix( q, fogColor * l / max( .02, k ), .75 ) / ( 1. + l / ( .08 + .85 * k ) );
    return q * g + n * fogColor * pow( 1. - nv, 2.4 ) * .75;
  }
#endif
void main() {
  vec4 s = texture2D( tSol, vU, vX.x );
  #ifdef LARGE
    s = mix( s, vM, vX.y );
  #endif
  vec3 c = s.rgb, e = vec3( 0. ); float nl = s.a;
  #ifdef PRES
    if ( uPres > 0. ) {
      // de près : grain et relief fins de chaque matière, par-dessus l'image cuite
      vec2 p = vW.xz; vec4 w = texture2D( tPoids, vU ); vec3 d = mix( mix( texture2D( tDA, p * uS.x * 3. ).rgb, texture2D( tDB, mat2( .8, .6, -.6, .8 ) * p * uS.y * 3. ).rgb, w.g ), texture2D( tDR, p * uS.z ).rgb, w.r );
      float k = uPres * ( 1. - w.b ); vec2 n = ( d.rg - .50196 ) * 2. * 1.7 * k; c *= mix( 1., d.b * 2., k ); nl = clamp( nl + n.x * uSunD.x - n.y * uSunD.z, 0., 1. );
      #ifndef EAU
        e += reflet( w.a, w.b ) * uPres;
      #endif
    }
  #endif
  #ifdef PAROI
    { vec2 p = vW.xz; vec4 m2 = texture2D( tRel, ( p - uMask.xy ) * uMask.zw ), n1 = texture2D( tNoise, p * .043 ), n2 = texture2D( tNoise, p * .21 + .37 );
      vec2 g = ( m2.rg - .502 ) * 8.; float sg = length( g ), cv = ( m2.b - .502 ) * 2.; vec3 vn = normalize( vWN ), N0 = normalize( mix( vn, vec3( -g.x, 1., -g.y ), smoothstep( .06, .4, sg ) ) );
      // la maille de la paroi déborde un peu sur le plat, sans cela l'herbe du pied s'y étire
      float foot = smoothstep( .05, .42, -cv ), ny = min( N0.y, mix( 1., vn.y + .02, step( .02, sg + foot ) ) ), sl = 1. - smoothstep( .66, .84, ny + ( n1.a - .5 ) * .12 + ( n2.r - .5 ) * .10 );
      if ( sl > .01 ) { ${ROCHE} cs *= .78 + .62 * n2.r; cs = mix( cs, cs * kC + .008, smoothstep( .05, .38, cv ) * ( .35 + .5 * n2.g ) ); cs *= 1. - .30 * foot;
        c = mix( c, cs, sl ); nl = mix( nl, max( 0., dot( N0, uSunD ) ), sl ); } }
  #endif
  c *= 1. - uCloud * smoothstep( .50, .72, vX.z );
  float o = soleilRecu( vO, vW.xz );
  #if NUM_DIR_LIGHTS > 0
    vec3 so = directionalLights[ 0 ].color * ( nl * o );
  #else
    vec3 so = vec3( 0. );
  #endif
  #ifdef EAU
    // vu d'en haut, un sol mouillé ne renvoie presque rien du ciel : son éclat vient en s'approchant
    if ( uPres > 0. ) { vec4 w = texture2D( tPoids, vU );
      #ifdef LARGE
        w.b *= 1. - vX.y; w.a = mix( w.a, vMw, vX.y );
      #endif
      e += reflet( w.a, w.b ) * uPres; }
  #endif
  #ifdef FEU
    { vec4 f = texture2D( tFeu, vU ); f.rgb *= 3. * ( .80 + .20 * sin( uT * 1.1 + f.a * 6.2832 ) );
      #ifdef LARGE
        f.rgb *= 1. - vX.y;
      #endif
      e += f.rgb; }
  #endif
  #ifdef AURORE
    // reflets d'aurore boréale : draperies vertes et violettes qui dérivent
    e += uAur * c * ( vec3( .05, .95, .55 ) * smoothstep( .42, .80, vAu.x ) + vec3( .62, .10, .95 ) * smoothstep( .45, .82, vAu.y ) );
  #endif
  #ifdef ECLAT
    // neige : éclats de cristaux, de près seulement
    if ( uPres > 0. ) { vec2 p = vW.xz; float sp = texture2D( tNoise, p * 6.3 ).r * texture2D( tNoise, p * 4.1 + .5 ).g; e += vec3( .55, .7, .9 ) * smoothstep( .60, .72, sp ) * ( .5 + .5 * sin( uT * 2. + p.x * 40. ) ) * uPres; }
  #endif
  gl_FragColor = vec4( mix( ( c + .017 ) * vA + ( c * .31831 + .0048 ) * so + e, fogColor, vX.w ), 1. );
}`
  });
  return m;
}
