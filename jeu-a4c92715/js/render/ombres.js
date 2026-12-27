// Ombres du décor et du relief : dessinées une seule fois, au chargement, dans une image vue d'en haut (part de soleil reçue par le sol, hauteur
// du sol). Pendant la partie, la carte d'ombre ne porte plus que les troupes, les tours et les véhicules ; tout le reste se lit dans cette image, une
// lecture par point du sol, une par sommet pour les hommes et les engins. Un arbre qui tombe ou qu'une tour fait rabattre : seule sa place est refaite.
import * as THREE from '../../vendor/three.min.js';

/** emprise de l'image (cases) et finesse (points par case) */
export const ZONE = { x0: -8, x1: 18, z0: -9, z1: 29, k: 48 };
const PROF = { x0: -11, x1: 21, z0: -12, z1: 32, k: 48 }, // carte de profondeur : plus large, un objet du bord porte son ombre dedans
  BAS = -1.5, // hauteurs couvertes (cases)
  HAUT = 7.5,
  SOL = [-1, 8]; // hauteur du sol rangée dans l'image : départ, étendue
const v4 = b => `vec4( ${b.x0.toFixed(1)}, ${b.z0.toFixed(1)}, ${(1 / (b.x1 - b.x0)).toFixed(8)}, ${(1 / (b.z1 - b.z0)).toFixed(8)} )`;

const cible = new THREE.WebGLRenderTarget((ZONE.x1 - ZONE.x0) * ZONE.k, (ZONE.z1 - ZONE.z0) * ZONE.k, {
  format: THREE.RGFormat,
  depthBuffer: false,
  minFilter: THREE.LinearFilter,
  magFilter: THREE.LinearFilter
});
const image = cible.texture;
// une seule image pour toutes les cartes et toutes les matières : three voudrait en faire une copie par matière, et refuse celles d'une cible
image.isRenderTargetTexture = false;
image.clone = () => image;
/** uniformes partagés par toutes les matières éclairées ; uOmbreK : chemin parcouru par une ombre quand on monte d'une case (x, z) */
export const cuites = { uOmbre: { value: image }, uOmbreK: { value: { x: 0, y: 0 } } };

/** place d'un point du sol (x, z) dans l'image */
export const PLACE = `( ( p - ${v4(ZONE)}.xy ) * ${v4(ZONE)}.zw )`;
/**
 * part de soleil reçue par un point w au-dessus du sol : celle de l'endroit où tomberait son ombre ; un engin qui vole haut la garde entière.
 * À lire au sommet.
 */
export const OMBRE_CUITE = `
uniform sampler2D uOmbre; uniform vec2 uOmbreK;
float ombreSol( vec2 p ) { return textureLod( uOmbre, ${PLACE}, 0. ).r; }
float ombreCuite( vec3 w ) {
  vec2 p = w.xz; float a = max( 0., w.y - textureLod( uOmbre, ${PLACE}, 0. ).g * ${SOL[1].toFixed(1)} - ${SOL[0].toFixed(1)} );
  return mix( ombreSol( p - uOmbreK * a ), 1., smoothstep( 1.1, 1.8, a ) );
}`;

// troupes, tours, véhicules : toutes les matières éclairées de three lisent l'image, sans rien changer à leurs fichiers
{
  const C = THREE.ShaderChunk,
    apres = (n, a, b) => {
      if (!C[n].includes(a)) throw new Error('three a changé : ' + n);
      C[n] = C[n].replace(a, b);
    };
  for (const n in THREE.ShaderLib) if (THREE.ShaderLib[n].uniforms.directionalLights) Object.assign(THREE.ShaderLib[n].uniforms, cuites);
  C.shadowmap_pars_vertex += `\n#ifdef USE_SHADOWMAP\n varying float vCuite; ${OMBRE_CUITE}\n#endif\n`;
  C.shadowmap_vertex += '\n#ifdef USE_SHADOWMAP\n vCuite = ombreCuite( worldPosition.xyz );\n#endif\n';
  C.shadowmap_pars_fragment += '\n#ifdef USE_SHADOWMAP\n varying float vCuite;\n#endif\n';
  const dir = 'directionalLightShadow.shadowRadius, vDirectionalShadowCoord[ i ] ) : 1.0;';
  apres('lights_fragment_begin', dir, dir.replace(') : 1.0;', ') : 1.0; directLight.color *= vCuite;'));
}

// ------------------------------------------------------------------ cuisson
/** ce que le soleil voit en premier : hauteur de l'objet, rangée là où son ombre toucherait le niveau zéro */
const PORTE_VS = `
uniform vec2 uK; varying vec2 v;
void main() {
  vec4 w = vec4( position, 1. );
  #ifdef USE_INSTANCING
    w = instanceMatrix * w;
  #endif
  w = modelMatrix * w;
  const vec4 Z = ${v4(PROF)}; v = uv;
  gl_Position = vec4( ( w.xz - uK * w.y - Z.xy ) * Z.zw * 2. - 1., 1. - 2. * ( w.y - ${BAS.toFixed(1)} ) / ${(HAUT - BAS).toFixed(1)}, 1. );
}`;
const PORTE_FS = `varying vec2 v; uniform sampler2D map; uniform float uTrous; void main() { if ( uTrous > 0. && texture2D( map, v ).a < .5 ) discard; gl_FragColor = vec4( 1. ); }`;
/** part de soleil : nette au pied de l'objet, plus douce à mesure que l'ombre s'allonge, comme sous un vrai soleil */
const CUIRE_VS = `
varying vec3 vP, vN; uniform float uEau;
void main() { vP = vec3( position.x, max( position.y, uEau ), position.z ); vN = position.y < uEau ? vec3( 0., 1., 0. ) : normal; vec2 p = position.xz; gl_Position = vec4( ${PLACE} * 2. - 1., 0., 1. ); }`;
const CUIRE_FS = `
uniform highp sampler2D tProf; uniform vec2 uK; uniform float uForce; varying vec3 vP, vN;
float haut( vec2 u ) { const vec4 Z = ${v4(PROF)}; return ${HAUT.toFixed(1)} - texture2D( tProf, ( u - Z.xy ) * Z.zw ).r * ${(HAUT - BAS).toFixed(1)}; }
vec2 semis( int i, float n ) { float a = float( i ) * 2.39996323; return vec2( cos( a ), sin( a ) ) * sqrt( ( float( i ) + .5 ) / n ); }
void main() {
  vec2 u = vP.xz - uK * vP.y, g = - vN.xz / max( .15, vN.y ); g /= max( .2, 1. - dot( g, uK ) );   // le sol lui-même penche : chaque lecture se compare à lui
  float n = 0., s = 0., lu = 0.;
  for ( int i = 0; i < 20; i ++ ) { vec2 d = semis( i, 20. ) * .13; float h = haut( u + d ) - vP.y - clamp( dot( g, d ), -.4, .4 ) - .014; if ( h > 0. ) { n ++; s += h; } }
  if ( n > 0. ) {
    float r = clamp( s / n * .055, .022, .10 );
    for ( int i = 0; i < 40; i ++ ) { vec2 d = semis( i, 40. ) * r; lu += step( .014, haut( u + d ) - vP.y - clamp( dot( g, d ), -.4, .4 ) ); }
    lu /= 40.;
  }
  vec2 b = min( vP.xz - vec2( ${ZONE.x0.toFixed(1)}, ${ZONE.z0.toFixed(1)} ), vec2( ${ZONE.x1.toFixed(1)}, ${ZONE.z1.toFixed(1)} ) - vP.xz );
  gl_FragColor = vec4( 1. - lu * uForce * smoothstep( 0., 1.5, min( b.x, b.y ) ), ( vP.y - ${SOL[0].toFixed(1)} ) / ${SOL[1].toFixed(1)}, 0., 1. );
}`;

let four = null;
const K = new THREE.Vector2();
const o = { side: THREE.DoubleSide, blending: THREE.NoBlending, toneMapped: false };
/** matière d'un porteur d'ombre ; map : feuillage, dont les trous laissent passer le soleil */
export const porteuse = (map = null) =>
  new THREE.ShaderMaterial({
    name: 'porte',
    vertexShader: PORTE_VS,
    fragmentShader: PORTE_FS,
    uniforms: { uK: { value: K }, map: { value: map }, uTrous: { value: map ? 1 : 0 } },
    ...o
  });

/**
 * Sol de la carte ouverte : geo reçoit les ombres, relief en porte, image : le sol cuit (voir sol.js) ; eau : niveau de l'eau, qui reçoit l'ombre à la
 * place de son fond (-9 : carte sèche). Posé par le terrain, repris par les décors.
 */
export const sol = { geo: null, relief: null, image: null, eau: -9 };
/**
 * Cuit les ombres. r : moteur ; porteurs : groupe des décors ; dir : vers le soleil ; force : noirceur (0 à 1) ;
 * lieu : [x0, x1, z0, z1] à refaire, ou null pour toute la carte.
 */
export function cuireOmbres(r, porteurs, dir, force, lieu = null) {
  if (!sol.geo) return;
  if (!four) {
    const w = (PROF.x1 - PROF.x0) * PROF.k,
      h = (PROF.z1 - PROF.z0) * PROF.k,
      d = new THREE.DepthTexture(w, h, THREE.UnsignedShortType);
    d.minFilter = d.magFilter = THREE.NearestFilter;
    four = {
      prof: new THREE.WebGLRenderTarget(w, h, { format: THREE.RedFormat, depthTexture: d }),
      sc: new THREE.Scene(),
      sr: new THREE.Scene(),
      cam: new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1),
      relief: new THREE.Mesh(new THREE.BufferGeometry(), porteuse()),
      sol: new THREE.Mesh(
        new THREE.BufferGeometry(),
        new THREE.ShaderMaterial({
          name: 'cuire_ombres',
          vertexShader: CUIRE_VS,
          fragmentShader: CUIRE_FS,
          uniforms: { tProf: { value: d }, uK: { value: K }, uForce: { value: 1 }, uEau: { value: -9 } },
          depthTest: false,
          depthWrite: false,
          ...o
        })
      )
    };
    four.relief.frustumCulled = four.sol.frustumCulled = false;
    four.sc.add(four.relief);
    four.sr.add(four.sol);
  }
  const avant = r.getRenderTarget(),
    y = Math.max(0.2, dir.y);
  K.set(dir.x / y, dir.z / y);
  cuites.uOmbreK.value.x = K.x;
  cuites.uOmbreK.value.y = K.y;
  four.sol.geometry = sol.geo;
  four.relief.visible = !!sol.relief;
  if (sol.relief) four.relief.geometry = sol.relief;
  four.sol.material.uniforms.uForce.value = force;
  four.sol.material.uniforms.uEau.value = sol.eau;
  four.sc.add(porteurs);
  r.setRenderTarget(four.prof);
  r.render(four.sc, four.cam);
  four.sc.remove(porteurs);
  cible.scissorTest = !!lieu;
  if (lieu) {
    const b = (v, a, m) => Math.round(Math.max(0, Math.min(m, (v - a) * ZONE.k))),
      x0 = b(lieu[0], ZONE.x0, cible.width),
      z0 = b(lieu[2], ZONE.z0, cible.height);
    cible.scissor.set(x0, z0, b(lieu[1], ZONE.x0, cible.width) - x0, b(lieu[3], ZONE.z0, cible.height) - z0);
  }
  const c = r.autoClear;
  r.autoClear = false; // le sol couvre toute l'image
  r.setRenderTarget(cible);
  r.render(four.sr, four.cam);
  r.autoClear = c;
  r.setRenderTarget(avant);
}
