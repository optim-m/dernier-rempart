// Matières légères : ce que l'on voit de loin (feuillages, rochers, maisons, sol) n'a pas besoin de la chaîne complète du rendu réaliste.
// La lumière du ciel, le soleil, les éclats des tirs, la brume et, pour les feuilles, l'ombre reçue se calculent aux sommets ; chaque point ne lit
// plus qu'une ou deux textures au lieu d'une quinzaine. Mêmes formules que three pour une surface mate : la teinte ne bouge pas.
import * as THREE from '../../vendor/three.min.js';
import { wind } from './models.js';
import { mood, RESTE, CACHE } from './lod.js';

/**
 * Brume au ras du sol, ajoutée au brouillard commun à tous les matériaux : elle s'épaissit avec la distance et vers le bas, si bien que rien n'est
 * tranché et que ce qui est tout près reste net. x : densité au sol (par case), y : décroissance avec la hauteur, z : dérive, w : force des bancs.
 * Un seul objet partagé par tous les programmes ; nul hors des cartes de brume, où il ne coûte qu'un test.
 */
export const mist = { x: 0, y: 2.4, z: 0, w: 0.75 };
/** épaisseur de brume traversée entre l'oeil et le point w (la densité décroît avec la hauteur), modulée par des bancs qui dérivent ; d : profondeur */
const NAPPE = `
      vec2 mq = MW.xz; float my = max( MW.y, 0. ), md = cameraPosition.y - my; md = abs( md ) < .03 ? .03 : md;
      float mn = sin( mq.x * .52 + uMist.z + sin( mq.y * .37 ) * 1.3 ) * sin( mq.y * .46 - uMist.z * .7 + sin( mq.x * .41 + 1.7 ) * 1.1 );
      float mm = uMist.x * distance( MW, cameraPosition ) * ( exp( - uMist.y * my ) - exp( - uMist.y * max( cameraPosition.y, 0. ) ) ) / ( uMist.y * md ) * ( .35 + .65 * smoothstep( 4., 17., MD ) );
      mm = 1. - exp( - max( 0., mm ) * ( 1. + uMist.w * mn ) );`;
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
    if ( uMist.x > 0. ) {${NAPPE.replaceAll('MW', 'vFogW').replaceAll('MD', 'vFogDepth')}
      gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor * 1.05, mm );
    }`
  );
}

/** ciel du moment (la carte de lumière que three applique aux autres matières), et pas d'ombre lus par toutes les matières légères */
const ciel = { uEnv: { value: null }, uEnvK: { value: 1 }, uEnvL: { value: 5 } };
/** à chaque image, avant le rendu : reprend la lumière du ciel de la scène */
export function lumiere(scene) {
  const e = scene.environment;
  ciel.uEnv.value = e;
  ciel.uEnvK.value = scene.environmentIntensity;
  if (e) ciel.uEnvL.value = Math.max(1, (e.mipmaps?.length || 6) - 1);
}

/** uniformes communs d'une matière légère, plus les siens */
export const uniformes = (o = {}) => ({
  ...THREE.UniformsUtils.clone(THREE.UniformsLib.lights),
  ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
  uMist: { value: mist },
  ...ciel,
  ...o
});

const OMBRE = `
#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
  #define OMBRES
  struct DirectionalLightShadow { float shadowIntensity; float shadowBias; float shadowNormalBias; float shadowRadius; vec2 shadowMapSize; };
  uniform DirectionalLightShadow directionalLightShadows[ NUM_DIR_LIGHT_SHADOWS ];
#endif`;
/**
 * Sommets : ambiante( n ) lumière du ciel ; soleil( n ) ; eclats( p, n ) lumières des tirs et des feux (p, n dans le repère de l'oeil) ;
 * brume( w, d ) part de brouillard et de brume ; versOmbre( w, n ) coordonnées dans la carte d'ombre ; aOmbre( c ) ombre reçue, lue au sommet.
 */
export const VS = `
uniform samplerCube uEnv; uniform float uEnvK, uEnvL; uniform vec4 uMist; uniform float fogDensity;
struct DirectionalLight { vec3 direction; vec3 color; };
#if NUM_DIR_LIGHTS > 0
  uniform DirectionalLight directionalLights[ NUM_DIR_LIGHTS ];
#endif
struct PointLight { vec3 position; vec3 color; float distance; float decay; };
#if NUM_POINT_LIGHTS > 0
  uniform PointLight pointLights[ NUM_POINT_LIGHTS ];
#endif
${OMBRE}
#ifdef OMBRES
  uniform mat4 directionalShadowMatrix[ NUM_DIR_LIGHT_SHADOWS ];
  #ifdef OMBRE_SOMMET
    uniform highp sampler2DShadow directionalShadowMap[ NUM_DIR_LIGHT_SHADOWS ];
  #endif
#endif
vec3 ambiante( vec3 n ) { return textureLod( uEnv, n, uEnvL ).rgb * uEnvK; }
vec3 teinteSoleil() {
  #if NUM_DIR_LIGHTS > 0
    return directionalLights[ 0 ].color;
  #else
    return vec3( 0. );
  #endif
}
/** n : normale dans le repère de l'oeil */
float versSoleil( vec3 n ) {
  #if NUM_DIR_LIGHTS > 0
    return max( 0., dot( n, directionalLights[ 0 ].direction ) );
  #else
    return 0.;
  #endif
}
vec3 eclats( vec3 p, vec3 n ) {
  vec3 s = vec3( 0. );
  #if NUM_POINT_LIGHTS > 0
    for ( int i = 0; i < NUM_POINT_LIGHTS; i ++ ) {
      PointLight L = pointLights[ i ]; if ( L.color.r + L.color.g + L.color.b < .001 ) continue;
      vec3 q = L.position - p; float d = length( q ), c = clamp( 1. - pow( d / max( L.distance, .01 ), 4. ), 0., 1. );
      s += L.color * max( 0., dot( n, q / max( d, .001 ) ) ) * c * c / max( pow( d, L.decay ), .01 );
    }
  #endif
  return s;
}
float brume( vec3 w, float d ) {
  float f = 1. - exp( - fogDensity * fogDensity * d * d );
  if ( uMist.x > 0. ) {${NAPPE.replaceAll('MW', 'w').replaceAll('MD', 'd')} f = 1. - ( 1. - f ) * ( 1. - mm ); }
  return f;
}
vec3 versOmbre( vec3 w, vec3 n ) {
  #ifdef OMBRES
    vec3 c = ( directionalShadowMatrix[ 0 ] * vec4( w + n * directionalLightShadows[ 0 ].shadowNormalBias, 1. ) ).xyz; c.z += directionalLightShadows[ 0 ].shadowBias; return c;
  #else
    return vec3( 2. );
  #endif
}
float aOmbre( vec3 c ) {
  #if defined( OMBRES ) && defined( OMBRE_SOMMET )
    if ( min( c.x, c.y ) < 0. || max( c.x, max( c.y, c.z ) ) > 1. ) return 1.;
    return mix( 1., textureLod( directionalShadowMap[ 0 ], c, 0. ), directionalLightShadows[ 0 ].shadowIntensity );
  #else
    return 1.;
  #endif
}
`;
/** points : ombre( c ) quatre lectures lissées par la puce, posées en carré ; de quoi arrondir un bord d'ombre sans grain */
export const FS = `
uniform vec3 fogColor;
${OMBRE}
#ifdef OMBRES
  uniform highp sampler2DShadow directionalShadowMap[ NUM_DIR_LIGHT_SHADOWS ];
#endif
float ombre( vec3 c ) {
  #ifdef OMBRES
    if ( min( c.x, c.y ) < 0. || max( c.x, max( c.y, c.z ) ) > 1. ) return 1.;
    vec2 r = directionalLightShadows[ 0 ].shadowRadius * .62 / directionalLightShadows[ 0 ].shadowMapSize, q = vec2( r.x, - r.y ) * .42;
    float s = texture( directionalShadowMap[ 0 ], c + vec3( r.x * .42, r.y, 0. ) ) + texture( directionalShadowMap[ 0 ], c + vec3( - r.x, r.y * .42, 0. ) )
      + texture( directionalShadowMap[ 0 ], c + vec3( - r.x * .42, - r.y, 0. ) ) + texture( directionalShadowMap[ 0 ], c + vec3( r.x, - r.y * .42, 0. ) );
    return mix( 1., s * .25, directionalLightShadows[ 0 ].shadowIntensity );
  #else
    return 1.;
  #endif
}
`;

/** effacement en trame de ce qui s'interpose entre l'oeil et le point regardé (voir lod.js) ; box : construction, qui s'efface d'un bloc */
const VOILE = box => `
  vSf = 0.;
  if ( uSee.w > 0. ) {${
    box
      ? `
    vec3 sw = ( modelMatrix * instanceMatrix * vec4( 0., ${box.max.y.toFixed(3)}, 0., 1. ) ).xyz;
    vSf = uSee.w * cache( sw.xz, sw.y, ${Math.max(box.max.x, -box.min.x, box.max.z, -box.min.z).toFixed(3)} * length( instanceMatrix[ 0 ].xyz ), cameraPosition ) * ${(1 - RESTE).toFixed(2)};`
      : `
    vec3 sw = ( modelMatrix * instanceMatrix * vec4( transformed, 1. ) ).xyz, sa = cameraPosition, sb = uSee.xyz - sa;
    float st = dot( sw - sa, sb ) / max( .01, dot( sb, sb ) );
    if ( st < .97 ) vSf = uSee.w * ( 1. - smoothstep( .6, 1., length( sw - sa - sb * st ) / ( uSeeR * mix( .4, 1., st ) ) ) ) * ( 1. - smoothstep( .88, .96, st ) ) * smoothstep( .30, .62, sw.y );`
  }
  }`;
const TRAME = `if ( vSf > 0. ) { ivec2 sq = ivec2( gl_FragCoord.xy ) & 3; int sb = ( ( sq.x ^ sq.y ) & 1 ) * 8 + ( sq.x & 1 ) * 4 + ( ( ( sq.x ^ sq.y ) >> 1 ) & 1 ) * 2 + ( sq.x >> 1 ); if ( vSf * 1.01 > ( float( sb ) + .5 ) / 16. ) discard; }`;

/**
 * Feuillage. De loin : une lecture de texture, tout le reste au sommet ; la géométrie porte pour chaque carte la direction de sa face (attribut face) :
 * vue par la tranche, elle est retirée en bloc au lieu de rayer l'image. De près (pres) : l'ombre reçue redevient fine, point par point.
 * m : le modèle (son balancement est repris de models.js)
 */
export function matiereFeuille(m, pres = false) {
  const u = m.mat.userData.u,
    [, amp, sway] = m.mat.customProgramCacheKey().match(/^leaf([\d.]+)\|([\d.]+)/) || [0, 0.022, 0.13],
    mat = new THREE.ShaderMaterial({
      name: pres ? 'feuille_pres' : 'feuille',
      lights: true,
      fog: true,
      side: THREE.DoubleSide,
      defines: pres ? { PRES: 1 } : { OMBRE_SOMMET: 1 },
      uniforms: uniformes({
        tCol: { value: m.mat.map },
        uTint: u.uTint,
        uSnow: u.uSnow,
        uAmp: { value: +amp },
        uSway: { value: +sway },
        ...wind,
        ...mood
      }),
      vertexShader: `${VS}
attribute vec3 color, face; uniform float uTime, uWind, uAmp, uSway, uSnow, uSeeR; uniform vec4 uSee, uGust[ 4 ]; uniform float uGustP[ 4 ]; uniform vec3 uTint;
varying vec2 vU; varying vec3 vC, vL; varying vec4 vB;
#ifdef PRES
  varying vec3 vO, vS, vP;
#endif
#define vSf vB.x
void main() {
  mat3 im = mat3( instanceMatrix ); vec3 transformed = position, ip = instanceMatrix[ 3 ].xyz;
  float w = position.y * position.y * uAmp * .06 + position.y * uAmp * .5, t = uTime * 1.6 + ip.x * .7 + ip.z * .5;
  transformed.x += ( sin( t ) + .45 * sin( t * 2.7 + position.y ) ) * w * uWind; transformed.z += cos( t * .8 ) * w * .6 * uWind;
  vec2 gb = vec2( 0. );
  for ( int i = 0; i < 4; i ++ ) { vec4 q = uGust[ i ]; if ( q.w > 1.8 ) continue; vec2 d = ip.xz - q.xy; float l = length( d ), a = q.w - l * .11; if ( a <= 0. || l > q.z ) continue;
    gb += d / max( l, .2 ) * uGustP[ i ] * ( 1. - l / q.z ) * exp( - a * 2.6 ) * sin( a * 10. ) * 1.7; }
  float gl = length( gb );
  if ( gl > .002 ) { gb *= min( 1., 1.1 / gl ); vec3 dl = transpose( im ) * vec3( gb.x, 0., gb.y ) / max( 1e-6, dot( im[ 1 ], im[ 1 ] ) ) * length( im[ 1 ] );
    float h = max( 0., position.y ) * uSway; transformed.xz += dl.xz * h; transformed.y -= min( gl, 1. ) * h * .45; }
  vec3 W = ( modelMatrix * instanceMatrix * vec4( transformed, 1. ) ).xyz, V = cameraPosition - W; vec4 mv = viewMatrix * vec4( W, 1. );
  gl_Position = projectionMatrix * mv; vU = uv;
  // carte vue par la tranche : elle disparaît (l'atténuation progressive rogne d'abord ses bords)
  vec3 fw = im * face; float tr = dot( face, face ) > .01 ? smoothstep( .02, .20, abs( dot( fw, V ) ) / max( 1e-6, length( fw ) * length( V ) ) ) : 1.; vB.z = tr;
  if ( tr < .3 ) gl_Position = vec4( 0., 0., 2., 1. );
  ${VOILE(null)}
  vec3 n = normalize( im * normal ), nv = mat3( viewMatrix ) * n;
  vC = color * instanceColor * uTint; vB.y = brume( W, - mv.z ); vB.w = uSnow * smoothstep( .25, .8, n.y );
  #ifdef PRES
    vL = ambiante( n ) + .31831 * eclats( mv.xyz, nv ); vS = .31831 * teinteSoleil() * versSoleil( nv ); vO = versOmbre( W, n ); vP = V;
  #else
    vL = ambiante( n ) + .31831 * ( teinteSoleil() * versSoleil( nv ) * aOmbre( versOmbre( W, n ) ) + eclats( mv.xyz, nv ) );
  #endif
}`,
      fragmentShader: `${pres ? FS : 'uniform vec3 fogColor;'}
uniform sampler2D tCol; uniform float uLeafSat, uSnow; varying vec2 vU; varying vec3 vC, vL; varying vec4 vB;
#ifdef PRES
  varying vec3 vO, vS, vP;
#endif
#define vSf vB.x
void main() {
  // réduction bornée : au-delà, le tronc clair voisin sur la planche déteindrait en points blancs au bord des feuilles
  vec2 t = vU * vec2( textureSize( tCol, 0 ) ), tx = dFdx( t ), ty = dFdy( t ); float lx2 = dot( tx, tx ), ly2 = dot( ty, ty );
  vec4 c = textureLod( tCol, vU, min( .5 * log2( max( 1e-6, max( lx2, ly2 ) ) ), 3.2 ) );
  #ifdef PRES
    c.a *= smoothstep( .02, .20, abs( dot( normalize( cross( dFdx( vP ), dFdy( vP ) ) ), normalize( vP ) ) ) );
  #endif
  // les réductions de la texture amaigrissent le feuillage au loin : la transparence est compensée
  if ( c.a * vB.z * ( 1. + clamp( .5 * log2( max( 1e-6, min( lx2, ly2 ) ) ), 0., 3.2 ) * .22 ) < .5 ) discard;
  ${TRAME}
  vec3 lc = c.rgb * vC; if ( uSnow > 0. ) lc = mix( lc, vec3( .78, .84, .92 ), vB.w );
  // couleurs pures ramenées vers une teinte de feuille réelle (voir dressMat)
  float lx = max( lc.r, max( lc.g, lc.b ) ), ln = min( lc.r, min( lc.g, lc.b ) ), lp = smoothstep( .86, .99, ( lx - ln ) / max( lx, .01 ) ) * ( 1. - smoothstep( .3, .55, min( lc.r, lc.g ) / max( max( lc.r, lc.g ), .01 ) ) );
  float lr = lp * step( lc.g, lc.r ) * ( 1. - smoothstep( .08, .25, lc.b / max( lc.r, .01 ) ) );
  lc = mix( lc, lc.r * vec3( .66, .085, .03 ), .62 * lr ); lc = mix( vec3( dot( lc, vec3( .3, .59, .11 ) ) ), lc, uLeafSat * ( 1. - .24 * ( lp - lr ) ) );
  #ifdef PRES
    gl_FragColor = vec4( mix( max( lc + .014, 0. ) * ( vL + vS * ombre( vO ) ), fogColor, vB.y ), 1. );
  #else
    gl_FragColor = vec4( mix( max( lc + .014, 0. ) * vL, fogColor, vB.y ), 1. );
  #endif
}`
    });
  // la passe d'ombre de three y prend la découpe des feuilles
  mat.map = m.mat.map;
  mat.alphaTest = 0.5;
  return mat;
}
/** ombre portée d'un feuillage : la découpe des feuilles, sans balancement (il ne se voit pas au sol) */
const ombreFeuille = m => new THREE.MeshDepthMaterial({ map: m.mat.map, alphaTest: 0.5, side: THREE.DoubleSide });

/** objets durs vus de loin (maisons, épaves, rochers) : couleur et creux, lumière au sommet, ombre adoucie ; box : encombrement, si l'objet peut s'effacer */
export function matierePierre(m, box) {
  const M = m.mat,
    u = M.userData.u;
  return new THREE.ShaderMaterial({
    name: 'pierre',
    lights: true,
    fog: true,
    vertexColors: M.vertexColors,
    // falaises et maisons sont ouvertes par-dessous : quand elles s'effacent devant la caméra, leur ombre ne doit pas montrer de trous
    shadowSide: box ? THREE.DoubleSide : null,
    defines: box ? { VOILE: 1 } : {},
    uniforms: uniformes({ tCol: { value: M.map }, tNrm: { value: M.normalMap }, tOrm: { value: M.aoMap }, uCol: { value: M.color }, ...u, ...mood }),
    vertexShader: `${VS}
uniform vec3 uCol; uniform float uSeeR; uniform vec4 uSee; varying vec2 vU; varying vec3 vC, vA, vS, vO, vN; varying vec4 vB;
#define vSf vB.x
${box ? CACHE : ''}
void main() {
  vec4 q = modelMatrix * instanceMatrix * vec4( position, 1. ), mv = viewMatrix * q; gl_Position = projectionMatrix * mv; vU = uv;
  vec3 n = normalize( transpose( inverse( mat3( instanceMatrix ) ) ) * normal ), nv = mat3( viewMatrix ) * n; vN = n;
  vC = uCol * instanceColor;
  #ifdef USE_COLOR
    vC *= color;
  #endif
  vSf = 0.;
  #ifdef VOILE
    ${box ? VOILE(box) : ''}
  #endif
  vB.y = brume( q.xyz, - mv.z ); vB.z = clamp( dot( nv, normalize( - mv.xyz ) ), 0., 1. ); vB.w = .31831 * versSoleil( nv );
  vA = ambiante( n ) + .31831 * eclats( mv.xyz, nv ); vS = teinteSoleil(); vO = versOmbre( q.xyz, n );
}`,
    fragmentShader: `${FS}
uniform sampler2D tCol, tNrm, tOrm; uniform vec3 uTint, uSnowCol, uFill; uniform float uTintAmt, uSnow, uFillAmt; varying vec2 vU; varying vec3 vC, vA, vS, vO, vN; varying vec4 vB;
#define vSf vB.x
void main() {
  ${TRAME}
  vec3 c = texture2D( tCol, vU ).rgb; vec4 o = texture2D( tOrm, vU );
  if ( uTintAmt > 0. ) c = mix( c, uTint * ( .35 + dot( c, vec3( .3, .59, .11 ) ) * 2.6 ) * .55, uTintAmt * texture2D( tNrm, vU ).b );
  float sn = 0.; if ( uSnow > 0. ) { sn = smoothstep( 1. - uSnow, 1.25 - uSnow, vN.y + ( o.r - .8 ) * .3 ); c = mix( c, uSnowCol, sn ); }
  c *= vC;
  // plus une couleur est vive, plus elle passe (soleil, poussière) ; voir dressMat
  float dx = max( c.r, max( c.g, c.b ) ), dn = min( c.r, min( c.g, c.b ) ); vec3 dc = mix( vec3( dot( c, vec3( .3, .59, .11 ) ) ), c, .74 - .24 * smoothstep( .45, .9, ( dx - dn ) / max( dx, .01 ) ) );
  c = max( dc - vec3( .45, 0., .55 ) * max( 0., min( dc.r, dc.b ) - dc.g ), 0. ) * ( 1. - .55 * o.b * ( 1. - sn ) );
  float br = 1. - o.g; vec3 l = ( c + .016 + .06 * br ) * vA * o.r + ( c + .014 + .07 * br ) * vS * vB.w * ombre( vO ) + c * uFill * ( uFillAmt * ( .35 + .65 * vB.z ) * o.r * ( 1. - sn * .8 ) );
  gl_FragColor = vec4( mix( l, fogColor, vB.y ), 1. );
}`
  });
}

/**
 * Matières d'un modèle de décor, faites une fois : loin (silhouette), pres (de près : la matière complète, ou le feuillage aux ombres fines),
 * ombre (passe d'ombre d'un feuillage). voile : l'objet s'efface quand il s'interpose. Un modèle sans textures (essais) garde la sienne.
 */
export function matieres(m, voile, box) {
  if (m.leg) return m.leg;
  if (!m.mat.userData.u || !m.mat.map) return { loin: m.mat, pres: m.mat, ombre: null };
  m.leg = m.leaf
    ? { loin: matiereFeuille(m), pres: matiereFeuille(m, true), ombre: ombreFeuille(m) }
    : { loin: matierePierre(m, voile ? box : null), pres: m.mat, ombre: null };
  const free = m.onfree;
  m.onfree = () => {
    for (const k in m.leg) if (m.leg[k] && m.leg[k] !== m.mat) m.leg[k].dispose();
    m.leg = null;
    free && free();
  };
  return m.leg;
}
