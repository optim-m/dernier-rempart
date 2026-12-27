// Matières légères : ce que l'on voit de loin (feuillages, rochers, maisons, sol) n'a pas besoin de la chaîne complète du rendu réaliste.
// La lumière du ciel, le soleil, les éclats des tirs et la brume se calculent aux sommets ; chaque point ne lit plus qu'une texture au lieu d'une
// quinzaine. Mêmes formules que three pour une surface mate : la teinte ne bouge pas.
import * as THREE from '../../vendor/three.min.js';
import { ECLAT } from './eclats.js';
import { wind } from './models.js';
import { mood, RESTE, CACHE } from './lod.js';
import { cuites, OMBRE_CUITE, PLACE } from './ombres.js';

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
  ...cuites,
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
 * brume( w, d ) part de brouillard et de brume ; versOmbre( w, n ) coordonnées dans la carte d'ombre ; ombreSol( p ), ombreCuite( w ) : voir ombres.js.
 */
export const VS = `
uniform samplerCube uEnv; uniform float uEnvK, uEnvL; uniform vec4 uMist; uniform float fogDensity;
struct DirectionalLight { vec3 direction; vec3 color; };
#if NUM_DIR_LIGHTS > 0
  uniform DirectionalLight directionalLights[ NUM_DIR_LIGHTS ];
#endif
${OMBRE}
#ifdef OMBRES
  uniform mat4 directionalShadowMatrix[ NUM_DIR_LIGHT_SHADOWS ];
#endif
${OMBRE_CUITE}
vec3 ambiante( vec3 n ) { return textureLod( uEnv, n, uEnvL ).rgb * uEnvK; }
vec3 teinteSoleil() {
  #if NUM_DIR_LIGHTS > 0
    return directionalLights[ 0 ].color;
  #else
    return vec3( 0. );
  #endif
}
/** direction du soleil dans le monde */
vec3 soleilMonde() {
  #if NUM_DIR_LIGHTS > 0
    return ( vec4( directionalLights[ 0 ].direction, 0. ) * viewMatrix ).xyz;
  #else
    return vec3( 0., 1., 0. );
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
${ECLAT}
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
`;
/**
 * Points : ombre( c ), celle des troupes et des tours, deux lectures lissées par la puce : un bord net, sans escalier ni grain ;
 * soleilRecu( c, p ) : la même et celle, cuite, du décor et du relief à la place p du sol.
 */
export const FS = `
uniform vec3 fogColor; uniform sampler2D uOmbre;
${OMBRE}
#ifdef OMBRES
  uniform highp sampler2DShadow directionalShadowMap[ NUM_DIR_LIGHT_SHADOWS ];
#endif
float ombre( vec3 c ) {
  #ifdef OMBRES
    if ( min( c.x, c.y ) < 0. || max( c.x, max( c.y, c.z ) ) > 1. ) return 1.;
    vec3 r = vec3( vec2( .7, .45 ) / directionalLightShadows[ 0 ].shadowMapSize, 0. );
    float s = texture( directionalShadowMap[ 0 ], c + r ) + texture( directionalShadowMap[ 0 ], c - r );
    return mix( 1., s * .5, directionalLightShadows[ 0 ].shadowIntensity );
  #else
    return 1.;
  #endif
}
float soleilRecu( vec3 c, vec2 p ) { return min( ombre( c ), texture2D( uOmbre, ${PLACE} ).r ); }
`;

/** feuillage : couleurs pures ramenées vers une teinte de feuille réelle (voir dressMat) ; attend et rend lc */
export const FEUILLE = `float lx = max( lc.r, max( lc.g, lc.b ) ), ln = min( lc.r, min( lc.g, lc.b ) ), lp = smoothstep( .86, .99, ( lx - ln ) / max( lx, .01 ) ) * ( 1. - smoothstep( .3, .55, min( lc.r, lc.g ) / max( max( lc.r, lc.g ), .01 ) ) );
  float lr = lp * step( lc.g, lc.r ) * ( 1. - smoothstep( .08, .25, lc.b / max( lc.r, .01 ) ) );
  lc = mix( lc, lc.r * vec3( .66, .085, .03 ), .62 * lr ); lc = mix( vec3( dot( lc, vec3( .3, .59, .11 ) ) ), lc, uLeafSat * ( 1. - .24 * ( lp - lr ) ) );`;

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
 * Feuillage : une lecture de texture, tout le reste au sommet ; la géométrie porte pour chaque carte la direction de sa face (attribut face) : vue par
 * la tranche, elle est retirée en bloc au lieu de rayer l'image. Un arbre s'ombre lui-même par sa forme : le côté du houppier tourné vers le soleil est
 * clair, l'autre et le dessous sombres (uCime : milieu et demi-hauteur du houppier) ; une plante basse prend l'ombre cuite de sa place (uCime.y nul).
 * m : le modèle (son balancement est repris de models.js)
 */
export function matiereFeuille(m) {
  const u = m.mat.userData.u,
    [, amp, sway] = m.mat.customProgramCacheKey().match(/^leaf([\d.]+)\|([\d.]+)/) || [0, 0.022, 0.13];
  return new THREE.ShaderMaterial({
    name: 'feuille',
    lights: true,
    fog: true,
    side: THREE.DoubleSide,
    uniforms: uniformes({
      tCol: { value: m.mat.map },
      uTint: u.uTint,
      uSnow: u.uSnow,
      uAmp: { value: +amp },
      uSway: { value: +sway },
      uCime: { value: new THREE.Vector2() },
      uGivre: { value: 0 },
      ...wind,
      ...mood
    }),
    vertexShader: `${VS}
attribute vec3 color, face; uniform float uTime, uWind, uAmp, uSway, uSnow, uGivre, uSeeR; uniform vec2 uCime; uniform vec4 uSee, uGust[ 4 ]; uniform float uGustP[ 4 ]; uniform vec3 uTint;
varying vec2 vU; varying vec3 vC, vL; varying vec4 vB;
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
  float o = 1., a = 1.;
  if ( uCime.y > 0. ) {
    // un sapin enneigé (uGivre) renvoie la lumière jusque dans son côté sombre
    vec3 q = im * vec3( position.x, position.y - uCime.x, position.z ) / ( uCime.y * length( im[ 1 ] ) ); float r = length( q );
    o = mix( .42 + .38 * uGivre, 1., smoothstep( - .35, .40, dot( q, soleilMonde() ) ) ); a = mix( .78 + .12 * uGivre, 1., smoothstep( - .9, .5, q.y ) );
  } else o = ombreSol( W.xz );
  vL = ambiante( n ) * a + .31831 * ( teinteSoleil() * versSoleil( nv ) * o + eclats( mv.xyz, nv ) );
}`,
    fragmentShader: `uniform vec3 fogColor;
uniform sampler2D tCol; uniform float uLeafSat, uSnow, uGivre; varying vec2 vU; varying vec3 vC, vL; varying vec4 vB;
#define vSf vB.x
void main() {
  // réduction bornée : au-delà, le tronc clair voisin sur la planche déteindrait en points blancs au bord des feuilles
  vec2 t = vU * vec2( textureSize( tCol, 0 ) ), tx = dFdx( t ), ty = dFdy( t ); float lx2 = dot( tx, tx ), ly2 = dot( ty, ty );
  vec4 c = textureLod( tCol, vU, min( .5 * log2( max( 1e-6, max( lx2, ly2 ) ) ), 3.2 ) );
  // les réductions de la texture amaigrissent le feuillage au loin : la transparence est compensée
  if ( c.a * vB.z * ( 1. + clamp( .5 * log2( max( 1e-6, min( lx2, ly2 ) ) ), 0., 3.2 ) * .22 ) < .5 ) discard;
  ${TRAME}
  vec3 lc = c.rgb * vC;
  if ( uSnow > 0. ) lc = mix( lc, vec3( .78, .84, .92 ), vB.w );
  // sapin enneigé vu de loin : les aiguilles nues qui bordent la neige se réduisaient à un pointillé noir, elles se fondent en givre
  if ( uGivre > 0. ) lc = mix( lc, vec3( .50, .56, .62 ), .6 * smoothstep( 2., 3., .5 * log2( max( 1e-6, max( lx2, ly2 ) ) ) ) * ( 1. - smoothstep( .04, .35, dot( lc, vec3( .3, .59, .11 ) ) ) ) );
  ${FEUILLE}
  gl_FragColor = vec4( mix( max( lc + .014, 0. ) * vL, fogColor, vB.y ), 1. );
}`
  });
}

/** objets durs (maisons, épaves, rochers) : une texture (couleur, creux dans sa transparence, voir plaquer), lumière au sommet ; box : encombrement, si l'objet peut s'effacer */
export function matierePierre(m, box) {
  const M = m.mat,
    u = M.userData.u;
  return new THREE.ShaderMaterial({
    name: 'pierre',
    lights: true,
    fog: true,
    vertexColors: M.vertexColors,
    defines: box ? { VOILE: 1 } : {},
    uniforms: uniformes({
      tCol: { value: M.map },
      uCol: { value: M.color },
      uSnow: u.uSnow,
      uSnowCol: u.uSnowCol,
      uFill: u.uFill,
      uFillAmt: u.uFillAmt,
      ...mood
    }),
    vertexShader: `${VS}
uniform vec3 uCol, uFill; uniform float uSeeR, uFillAmt, uSnow; uniform vec4 uSee; varying vec2 vU; varying vec3 vC, vA; varying vec4 vB;
#define vSf vB.x
${box ? CACHE : ''}
void main() {
  vec4 q = modelMatrix * instanceMatrix * vec4( position, 1. ), mv = viewMatrix * q; gl_Position = projectionMatrix * mv; vU = uv;
  vec3 n = normalize( transpose( inverse( mat3( instanceMatrix ) ) ) * normal ), nv = mat3( viewMatrix ) * n;
  vC = uCol * instanceColor;
  #ifdef USE_COLOR
    vC *= color;
  #endif
  vSf = 0.;
  #ifdef VOILE
    ${box ? VOILE(box) : ''}
  #endif
  // vB.z garde son signe : borné à chaque point, sinon le soleil déborderait en triangles sur les pans à l'ombre
  vB.y = brume( q.xyz, - mv.z ); vB.z = dot( n, soleilMonde() ); vB.w = n.y;
  vA = ambiante( n ) + .31831 * eclats( mv.xyz, nv ) + uFill * uFillAmt * ( .35 + .65 * clamp( dot( nv, normalize( - mv.xyz ) ), 0., 1. ) );
}`,
    fragmentShader: `uniform vec3 fogColor;
uniform sampler2D tCol; uniform vec3 uSnowCol; uniform float uSnow; varying vec2 vU; varying vec3 vC, vA; varying vec4 vB;
struct DirectionalLight { vec3 direction; vec3 color; };
#if NUM_DIR_LIGHTS > 0
  uniform DirectionalLight directionalLights[ NUM_DIR_LIGHTS ];
#endif
#define vSf vB.x
void main() {
  ${TRAME}
  vec4 t = texture2D( tCol, vU ); vec3 c = t.rgb;
  if ( uSnow > 0. ) c = mix( c, uSnowCol, smoothstep( 1. - uSnow, 1.25 - uSnow, vB.w + ( t.a - .8 ) * .3 ) );
  c *= vC;
  // plus une couleur est vive, plus elle passe (soleil, poussière) ; voir dressMat
  float dx = max( c.r, max( c.g, c.b ) ), dn = min( c.r, min( c.g, c.b ) ); vec3 dc = mix( vec3( dot( c, vec3( .3, .59, .11 ) ) ), c, .74 - .24 * smoothstep( .45, .9, ( dx - dn ) / max( dx, .01 ) ) );
  c = max( dc - vec3( .45, 0., .55 ) * max( 0., min( dc.r, dc.b ) - dc.g ), 0. ) + .03;
  vec3 l = vA * t.a;
  #if NUM_DIR_LIGHTS > 0
    l += directionalLights[ 0 ].color * ( .31831 * max( 0., vB.z ) );
  #endif
  gl_FragColor = vec4( mix( c * l, fogColor, vB.y ), 1. );
}`
  });
}

// ------------------------------------------------------------------ textures des objets durs, réunies en une
let plaque = null;
/**
 * Réunit une fois pour toutes couleur, métal et teinte d'un objet dur dans une seule texture, ses creux (occlusion) dans la transparence : la carte de
 * relief et celle des reflets quittent la mémoire de la puce. r : moteur.
 */
export function plaquer(r, m) {
  const M = m.mat,
    u = M.userData.u,
    c = M.map,
    L = m.leg?.loin;
  if (!L || m.plaque || !M.aoMap || !c.image) return;
  if (!plaque) {
    plaque = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.ShaderMaterial({
        name: 'plaquer',
        uniforms: { tC: { value: null }, tO: { value: null }, tN: { value: null }, uTint: { value: null }, uK: { value: 0 } },
        vertexShader: 'varying vec2 v; void main() { v = uv; gl_Position = vec4( position.xy, 0., 1. ); }',
        fragmentShader: `varying vec2 v; uniform sampler2D tC, tO, tN; uniform vec3 uTint; uniform float uK;
void main() { vec3 c = texture2D( tC, v ).rgb; vec4 o = texture2D( tO, v ); if ( uK > 0. ) c = mix( c, uTint * ( .35 + dot( c, vec3( .3, .59, .11 ) ) * 2.6 ) * .55, uK * texture2D( tN, v ).b ); gl_FragColor = vec4( c * ( 1. - .55 * o.b ), o.r ); }`,
        depthTest: false,
        depthWrite: false,
        blending: THREE.NoBlending
      })
    );
    plaque.frustumCulled = false;
    plaque.scene = new THREE.Scene();
    plaque.scene.add(plaque);
    plaque.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  }
  const t = (m.plaque = new THREE.WebGLRenderTarget(c.image.width, c.image.height, {
      depthBuffer: false,
      colorSpace: THREE.SRGBColorSpace,
      generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter,
      magFilter: THREE.LinearFilter,
      wrapS: c.wrapS,
      wrapT: c.wrapT,
      anisotropy: 2
    })),
    U = plaque.material.uniforms,
    avant = r.getRenderTarget();
  U.tC.value = c;
  U.tO.value = M.aoMap;
  U.tN.value = M.normalMap;
  U.uTint.value = u.uTint.value;
  U.uK.value = u.uTintAmt.value;
  r.setRenderTarget(t);
  r.render(plaque.scene, plaque.cam);
  r.setRenderTarget(avant);
  L.uniforms.tCol.value = t.texture;
  for (const k of [c, M.aoMap, M.normalMap]) k?.dispose(); // la mémoire graphique seulement : l'image reste là si une autre matière la demande
  U.tC.value = U.tO.value = U.tN.value = null;
}

/**
 * Matière d'un modèle de décor, faite une fois, la même de près et de loin. voile : l'objet s'efface quand il s'interpose. Un modèle sans textures
 * (essais) garde la sienne.
 */
export function matieres(m, voile, box) {
  if (m.leg) return m.leg;
  if (!m.mat.userData.u || !m.mat.map) return { loin: m.mat };
  m.leg = { loin: m.leaf ? matiereFeuille(m) : matierePierre(m, voile ? box : null) };
  const free = m.onfree;
  m.onfree = () => {
    m.leg.loin.dispose();
    m.plaque?.dispose();
    m.leg = m.plaque = null;
    free && free();
  };
  return m.leg;
}
