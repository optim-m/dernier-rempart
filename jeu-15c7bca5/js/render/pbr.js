// Matériau PBR commun à tous les modèles bakés par tdlib.py
//   <nom>_col.webp : couleur sRGB | <nom>_nrm.webp : R,G = normale tangente, B = masque "peinture" recolorable | <nom>_orm.webp : R=AO G=rugosité B=métal
import * as THREE from '../../vendor/three.min.js';
import { imgSrc, retry } from '../bin.js';

const texLoader = new THREE.TextureLoader();
export async function loadTex(url, srgb = false, repeat = false, aniso = 4) {
  const src = await imgSrc(url),
    t = await retry(() => new Promise((ok, ko) => texLoader.load(src, ok, undefined, () => ko(new Error('texture ' + url)))));
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = aniso;
  t.flipY = false;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** éclairage d'appoint venant de la caméra : détache tours et ennemis du décor même à contre-jour (réglé par Engine.setTime) */
export const fill = { value: new THREE.Color(0.12, 0.12, 0.12) };

/** tint : THREE.Color multiplicateur appliqué là où le masque peinture vaut 1 (camouflage de thème) ; snow : 0..1 dépôt de neige sur les faces vers le haut */
export function patchPBR(mat, uniforms = {}) {
  const u = (mat.userData.u = {
    uTint: { value: new THREE.Color(1, 1, 1) },
    uTintAmt: { value: 0 },
    uSnow: { value: 0 },
    uSnowCol: { value: new THREE.Color(0xe8eef5) },
    uFill: fill,
    uFillAmt: { value: 1 },
    uSoil: { value: new THREE.Color(0.4, 0.36, 0.28) }, // ton du sol, pour les furtifs
    ...uniforms
  });
  mat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWN;').replace(
      '#include <defaultnormal_vertex>',
      `#include <defaultnormal_vertex>
        vWN = inverseTransformDirection( transformedNormal, viewMatrix );`
    );
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vWN; uniform vec3 uTint; uniform float uTintAmt; uniform float uSnow; uniform vec3 uSnowCol; uniform vec3 uFill; uniform float uFillAmt; uniform vec3 uSoil;`
      )
      .replace(
        '#include <color_fragment>',
        `#if defined( FURTIF ) && defined( USE_COLOR )
          // couleur négative : ennemi furtif non détecté ; tenue sombre fondue dans le ton du sol, d'autant plus que la valeur approche -1
          // sous -2 : mort qui se fond dans le sol (soldieranim.js) ; le seuil est à mi-chemin, la puce n'interpole pas un -1 au bit près
          if ( vColor.r < -1.5 ) diffuseColor.rgb *= vColor.g;
          else if ( vColor.r < 0. ) { float fl = dot( diffuseColor.rgb, vec3( .3, .59, .11 ) ); diffuseColor.rgb = mix( diffuseColor.rgb, mix( diffuseColor.rgb * .6, uSoil * ( .03 + 1.5 * fl ), .5 ), min( 1., -vColor.r ) ); }
          else diffuseColor.rgb *= vColor.rgb;
        #else
          #include <color_fragment>
        #endif`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        vec3 nmTex = texture2D( normalMap, vNormalMapUv ).xyz;
        { float l = dot( diffuseColor.rgb, vec3( .3, .59, .11 ) ); vec3 tc = uTint * ( .35 + l * 2.6 ); diffuseColor.rgb = mix( diffuseColor.rgb, tc * .55 , uTintAmt * nmTex.b ); }
        float snowF = 0.;
        if ( uSnow > 0. ) { snowF = smoothstep( 1. - uSnow, 1.25 - uSnow, vWN.y + ( nmTex.x + nmTex.y - 1. ) * .35 ); diffuseColor.rgb = mix( diffuseColor.rgb, uSnowCol, snowF ); }`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `
        vec3 mapN = vec3( nmTex.xy * 2. - 1., 0. ); mapN.z = sqrt( max( 0., 1. - dot( mapN.xy, mapN.xy ) ) ); mapN.xy *= normalScale;
        normal = normalize( tbn * mapN );`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `float roughnessFactor = roughness; vec4 texelRoughness = texture2D( roughnessMap, vRoughnessMapUv ); roughnessFactor *= mix( texelRoughness.g, .9, snowF );`
      )
      .replace('#include <metalnessmap_fragment>', `float metalnessFactor = metalness * texelRoughness.b * ( 1. - snowF );`)
      .replace(
        '#include <aomap_fragment>',
        `float ambientOcclusion = mix( 1., texelRoughness.r, aoMapIntensity );
        reflectedLight.indirectDiffuse *= ambientOcclusion;
        #if defined( USE_ENVMAP ) && defined( STANDARD )
          float dotNVao = saturate( dot( geometryNormal, geometryViewDir ) ); reflectedLight.indirectSpecular *= computeSpecularOcclusion( dotNVao, ambientOcclusion, material.roughness );
        #endif
        reflectedLight.indirectDiffuse += diffuseColor.rgb * uFill * ( uFillAmt * ( .35 + .65 * saturate( dot( geometryNormal, geometryViewDir ) ) ) * ambientOcclusion * ( 1. - snowF * .8 ) );`
      );
  };
  mat.customProgramCacheKey = () => 'tdpbr';
  return mat;
}

export async function loadPBR(base, opt = {}) {
  const [col, nrm, orm] = await Promise.all([loadTex(base + '_col.webp', true), loadTex(base + '_nrm.webp'), loadTex(base + '_orm.webp')]);
  const m = new THREE.MeshStandardMaterial({
    map: col,
    normalMap: nrm,
    roughnessMap: orm,
    metalnessMap: orm,
    aoMap: orm,
    roughness: 1,
    metalness: 1,
    envMapIntensity: 1,
    ...opt
  });
  return patchPBR(m);
}
