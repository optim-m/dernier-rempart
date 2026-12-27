// Éclat des tirs et des explosions sur les hommes, les tours et les engins. Deux lampes de three demandaient, même éteintes, deux calculs de lumière
// complets par point de chaque matière. Ici l'éclat se calcule aux sommets (rien du tout quand aucune lueur ne vit) et chaque point ne fait que
// l'ajouter à sa couleur. Le sol, lui, reçoit une lueur additive posée à plat (voir Stage.light).
import * as THREE from '../../vendor/three.min.js';

/** colonnes 0 et 2 : place dans le repère de l'oeil et inverse du carré de la portée ; 1 et 3 : couleur. Un seul objet partagé par tous les programmes */
const M = new Float32Array(16),
  U = { value: { elements: M } };

/** GLSL (sommets) : lumière reçue en p, normale n, dans le repère de l'oeil ; comme pour une lampe, elle se multiplie par la couleur et par .31831 */
export const ECLAT = `uniform mat4 uEclat;
vec3 eclat( vec4 l, vec3 c, vec3 p, vec3 n ) { vec3 q = l.xyz - p; float d = dot( q, q ), k = max( 0., 1. - d * l.w ); return c * ( k * k * max( 0., .25 + .75 * dot( n, q ) * inversesqrt( d + .001 ) ) / ( d + .15 ) ); }
vec3 eclats( vec3 p, vec3 n ) { return uEclat[0].w + uEclat[2].w > 0. ? eclat( uEclat[0], uEclat[1].rgb, p, n ) + eclat( uEclat[2], uEclat[3].rgb, p, n ) : vec3( 0. ); }`;

THREE.UniformsLib.lights.uEclat = U; // les matières écrites à la main (leger.js) le reçoivent avec les lumières
for (const n of ['standard', 'physical', 'lambert']) {
  const S = THREE.ShaderLib[n];
  S.uniforms.uEclat = U;
  S.vertexShader = S.vertexShader
    .replace('#include <fog_pars_vertex>', `#include <fog_pars_vertex>\nvarying vec3 vEclat;\n${ECLAT}`)
    .replace('#include <fog_vertex>', '#include <fog_vertex>\n\tvEclat = .31831 * eclats( mvPosition.xyz, normalize( transformedNormal ) );');
  S.fragmentShader = S.fragmentShader
    .replace('#include <fog_pars_fragment>', '#include <fog_pars_fragment>\nvarying vec3 vEclat;')
    .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n\ttotalEmissiveRadiance += diffuseColor.rgb * vEclat;');
}

const V = new THREE.Vector3(),
  /** deux lueurs au plus : la nouvelle prend la place de la plus avancée */
  L = [0, 1].map(() => ({ x: 0, y: 0, z: 0, r: 1, i: 0, t: 0, life: 1, c: [0, 0, 0] }));

export const eclats = {
  L,
  /** lueur en (x,y,z), portée r (cases), force i, couleur c, éteinte au bout de life secondes */
  put(x, y, z, i, c, r, life) {
    const l = L[0].t / L[0].life > L[1].t / L[1].life || !L[0].i ? L[0] : L[1];
    l.x = x;
    l.y = y;
    l.z = z;
    l.i = i;
    l.r = r;
    l.t = 0;
    l.life = life;
    l.c[0] = c[0];
    l.c[1] = c[1];
    l.c[2] = c[2];
  },
  step(dt) {
    for (const l of L) if (l.i && (l.t += dt) >= l.life) l.i = 0;
  },
  clear() {
    for (const l of L) l.i = 0;
  },
  /** avant chaque dessin, quand la caméra ne bouge plus */
  place(cam) {
    M.fill(0);
    if (!L[0].i && !L[1].i) return;
    cam.updateMatrixWorld();
    L.forEach((l, n) => {
      if (!l.i) return;
      const f = 1 - l.t / l.life,
        k = l.i * f * f * 1.3,
        o = n * 8;
      V.set(l.x, l.y, l.z).applyMatrix4(cam.matrixWorldInverse).toArray(M, o);
      M[o + 3] = 1 / (l.r * l.r);
      for (let j = 0; j < 3; j++) M[o + 4 + j] = l.c[j] * k;
    });
  }
};
