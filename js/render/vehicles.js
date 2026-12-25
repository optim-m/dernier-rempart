// Véhicules et aéronefs ennemis : roues et chenilles animées dans le shader, suspension, tourelles qui visent et tirent,
// dégâts visibles, traces et poussière, destructions selon l'arme (tourelle arrachée, tonneau, munitions qui cuisent, vrille), épaves.
import * as THREE from '../../vendor/three.min.js';
import { mergeGeometries } from '../../vendor/three-addons.min.js';
import { assembly, S } from './models.js';
import { fill } from './pbr.js';
import { Batch } from './fx.js';
import { waterDist } from '../sim/map.js';
import { ENEMIES } from '../data/enemies.js';

const M4 = THREE.Matrix4,
  V3 = THREE.Vector3,
  Q = new M4(),
  M = new M4(),
  ZERO = new M4().makeScale(0, 0, 0),
  v3 = new V3(),
  a3 = new V3(),
  b3 = new V3(),
  c3 = new V3(),
  q4 = new THREE.Quaternion(),
  r4 = new THREE.Quaternion(),
  e3 = new THREE.Euler(),
  sc = new V3(),
  C = new THREE.Color();
const VSCALE = {
  jeep: 0.92,
  apc: 0.84,
  tank: 0.86,
  heavy: 0.84,
  repair: 0.84,
  jammer: 0.82,
  heli: 0.92,
  drone: 1.15,
  boss_train: 0.92,
  boss_launcher: 0.85,
  boss_wing: 0.95,
  uav: 0.9
};
const R = (a, b) => a + Math.random() * (b - a),
  clamp = (x, a, b) => (x < a ? a : x > b ? b : x),
  wrap = a => ((((a + Math.PI) % 6.2831853) + 6.2831853) % 6.2831853) - Math.PI,
  /** nombre entier de tirages pour une cadence donnée (x = cadence x dt) */
  many = x => Math.floor(x) + (Math.random() < x % 1 ? 1 : 0),
  G = 5.4; // pesanteur (cases/s²), un peu plus que l'échelle réelle pour que les chutes restent nerveuses

/** comportement : souplesse de caisse (pitch, roulis), rugosité ressentie, poussière */
const RIDE = {
  jeep: { soft: 1.25, roll: 0.13, bump: 1, dust: 1.1, w: 10, z: 0.22 },
  apc: { soft: 0.95, roll: 0.09, bump: 0.6, dust: 1.2, w: 9, z: 0.26 },
  jammer: { soft: 0.95, roll: 0.09, bump: 0.6, dust: 1.1, w: 9, z: 0.26 },
  tank: { soft: 1.15, roll: 0.07, bump: 0.42, dust: 1.45, w: 8.5, z: 0.24 },
  heavy: { soft: 1.2, roll: 0.06, bump: 0.36, dust: 1.6, w: 7.5, z: 0.24 },
  repair: { soft: 1.05, roll: 0.07, bump: 0.45, dust: 1.35, w: 8.5, z: 0.24 },
  boss: { soft: 0.7, roll: 0.05, bump: 0.22, dust: 2.4, w: 5.5, z: 0.3 }
};
/**
 * Armes de bord (tir purement visuel). k : calibre ; mz : bouches ; rng : portée (cases) ; turn : vitesse de pointage (rad/s) ;
 * n : coups par rafale ; gap : intervalle ; wait : pause ; ty : tourelle qui porte l'arme ; fix : arme de fuselage ; kick : recul de caisse
 */
const GUNS = {
  jeep: [{ k: 'mg', mz: ['muzzle0'], rng: 3.8, turn: 5, n: [5, 10], gap: 0.085, wait: [1.1, 2.6], ty: 0, kick: 0.05, rec: 0.05 }],
  apc: [{ k: 'mg', mz: ['muzzle0'], rng: 4.2, turn: 2.6, n: [4, 8], gap: 0.12, wait: [1.6, 3.4], ty: 0, kick: 0.09, rec: 0.14 }],
  tank: [{ k: 'cannon', mz: ['muzzle0'], rng: 5, turn: 1.25, n: [1, 1], gap: 1, wait: [5, 8], ty: 0, kick: 1, rec: 0.62 }],
  heavy: [{ k: 'cannon', mz: ['muzzle0'], rng: 5.4, turn: 1, n: [1, 1], gap: 1, wait: [5, 8], ty: 0, kick: 0.95, rec: 0.75 }],
  heli: [{ k: 'mg', mz: ['muzzle2'], rng: 4.4, fix: 0.75, n: [6, 12], gap: 0.075, wait: [1.6, 3.2] }],
  boss_tank: [
    { k: 'cannon', mz: ['muzzle0', 'muzzle1'], rng: 6, turn: 0.8, n: [2, 2], gap: 0.42, wait: [3.6, 5.5], ty: 0, kick: 0.6, rec: 0.9 },
    { k: 'mg', mz: ['muzzle2', 'muzzle3'], rng: 4.5, ty: 0, n: [6, 12], gap: 0.09, wait: [1.5, 3] }
  ],
  boss_train: [
    { k: 'cannon', mz: ['muzzle0', 'muzzle1'], rng: 6, turn: 0.8, n: [2, 2], gap: 0.35, wait: [4, 6], ty: 0, kick: 0.5, rec: 0.8 },
    { k: 'mg', mz: ['muzzle2'], rng: 5, turn: 2.4, n: [8, 16], gap: 0.07, wait: [1.4, 2.8], ty: 1 },
    { k: 'mg', mz: ['muzzle3', 'muzzle4'], rng: 5, turn: 1.4, n: [4, 6], gap: 0.2, wait: [4, 7], ty: 2 }
  ],
  boss_heli: [{ k: 'mg', mz: ['muzzle0', 'muzzle1'], rng: 5.5, turn: 2.4, n: [8, 18], gap: 0.06, wait: [1.2, 2.6], ty: 0 }]
};

// ================================================================== analyse des modèles
/** composantes connexes d'une géométrie (sommets soudés par position) : boîtes et listes de sommets */
function islands(geo) {
  const p = geo.attributes.position,
    n = p.count,
    par = new Int32Array(n),
    ix = geo.index.array,
    at = new Map();
  for (let i = 0; i < n; i++) par[i] = i;
  const f = i => {
    while (par[i] !== i) i = par[i] = par[par[i]];
    return i;
  };
  for (let i = 0; i < n; i++) {
    const k = ((Math.round(p.getX(i) * 1e3) + 2e4) * 4e4 + Math.round(p.getY(i) * 1e3) + 2e4) * 4e4 + Math.round(p.getZ(i) * 1e3) + 2e4,
      o = at.get(k);
    if (o === undefined) at.set(k, i);
    else par[f(i)] = f(o);
  }
  for (let i = 0; i < ix.length; i += 3) {
    par[f(ix[i])] = f(ix[i + 1]);
    par[f(ix[i + 1])] = f(ix[i + 2]);
  }
  const L = new Map();
  for (let i = 0; i < n; i++) {
    const r = f(i);
    let c = L.get(r);
    if (!c) L.set(r, (c = { v: [], x0: 1e9, y0: 1e9, z0: 1e9, x1: -1e9, y1: -1e9, z1: -1e9 }));
    const x = p.getX(i),
      y = p.getY(i),
      z = p.getZ(i);
    c.v.push(i);
    c.x0 = Math.min(c.x0, x);
    c.x1 = Math.max(c.x1, x);
    c.y0 = Math.min(c.y0, y);
    c.y1 = Math.max(c.y1, y);
    c.z0 = Math.min(c.z0, z);
    c.z1 = Math.max(c.z1, z);
  }
  for (const c of L.values()) {
    c.x = (c.x0 + c.x1) / 2;
    c.y = (c.y0 + c.y1) / 2;
    c.z = (c.z0 + c.z1) / 2;
    c.sx = c.x1 - c.x0;
    c.sy = c.y1 - c.y0;
    c.sz = c.z1 - c.z0;
  }
  return [...L.values()];
}
/** boîte de la masse principale (sans antennes ni canons fins) */
function bulk(L) {
  const b = { x0: 1e9, y0: 1e9, z0: 1e9, x1: -1e9, y1: -1e9, z1: -1e9 };
  for (const c of L) {
    const d = [c.sx, c.sy, c.sz].sort((a, q) => a - q);
    if (d[0] < 0.08 || d[1] < 0.3) continue;
    for (const k of ['x0', 'y0', 'z0']) b[k] = Math.min(b[k], c[k]);
    for (const k of ['x1', 'y1', 'z1']) b[k] = Math.max(b[k], c[k]);
  }
  return b.x0 > 1e8 ? null : b;
}
/**
 * Pose sur chaque sommet l'attribut aW lu par le shader :
 *   w > 0 : roue, (x,y,z) = centre, rayon = w mod 10, w div 10 = part de braquage (0 à 9) ;
 *   w = 0 : caisse suspendue ; -50 < w < 0 : maillon de chenille, (x,y) = déplacement (y,z) jusqu'au maillon suivant, -w = pas ;
 *   -97 : bande de chenille (non suspendue) ; -98 : tube de canon qui recule ; -99 : pièce rigide ; -100 : rotor.
 */
function rig(geo, body, ground, muzzle, rotor) {
  if (geo.userData.rig) return geo.userData.rig;
  const p = geo.attributes.position,
    A = new Float32Array(p.count * 4),
    L = islands(geo),
    out = { aW: new THREE.BufferAttribute(A, 4), wheels: [], belts: [], box: bulk(L) },
    put = (c, x, y, z, w) => {
      for (const i of c.v) A.set([x, y, z, w], i * 4);
      c.used = true;
    };
  if (!body) for (let i = 0; i < p.count; i++) A[i * 4 + 3] = rotor ? -100 : -99;
  if (body && ground) {
    // --- roues, barbotins, galets : ronds dans le plan YZ, près du sol, symétriques
    const round = c => {
      const d = Math.max(c.sy, c.sz);
      if (d < 0.28 || d > 1.7 || Math.abs(c.sy - c.sz) > 0.13 * d || c.sx > d * 1.15 || Math.abs(c.x) < 0.35 || c.y0 > 0.62 || c.v.length < 30)
        return null;
      let best = null;
      for (const cy of [c.y, c.y1 - c.sz / 2, c.y0 + c.sz / 2]) {
        // une roue écrasée au sol ou cachée en partie : on garde le centre qui l'arrondit le mieux
        let m = 0;
        for (const i of c.v) m = Math.max(m, Math.hypot(p.getY(i) - cy, p.getZ(i) - c.z));
        if (!best || m < best.r - 0.004) best = { y: cy, r: m };
      }
      return best.r < 0.57 * d ? { x: c.x, y: best.y, z: c.z, r: d / 2, sx: c.sx, c } : null;
    };
    const W = L.map(round).filter(Boolean);
    out.wheels = W.filter(a => W.some(b => Math.abs(a.x + b.x) < 0.06 && Math.abs(a.z - b.z) < 0.06));
    // --- bandes de chenille et maillons
    out.belts = L.filter(c => c.sz > 3 && c.sx > 0.3 && c.sx < 1.3 && Math.abs(c.x) > 0.7 && c.y0 < 0.12 && c.sy > 0.7 && c.sy < 1.6);
    for (const b of out.belts) {
      put(b, 0, 0, 0, -97);
      const K = new Map();
      for (const c of L) {
        if (c.used || c.v.length > 44 || c.sx < b.sx * 0.38 || Math.min(c.sy, c.sz) > 0.24 || Math.max(c.sy, c.sz) > 0.36) continue;
        if (c.x0 < b.x0 - 0.12 || c.x1 > b.x1 + 0.12 || c.y0 < b.y0 - 0.12 || c.y1 > b.y1 + 0.14 || c.z0 < b.z0 - 0.14 || c.z1 > b.z1 + 0.14)
          continue;
        const k = Math.round(c.x * 8);
        if (!K.has(k)) K.set(k, []);
        K.get(k).push(c);
      }
      for (const l of K.values()) {
        if (l.length < 6) continue;
        l.sort((c, d) => Math.atan2(d.y - b.y, d.z - b.z) - Math.atan2(c.y - b.y, c.z - b.z)); // sens de défilement en marche avant
        // orientation de chaque patin : axe principal dans le plan YZ
        for (const c of l) {
          let yy = 0,
            zz = 0,
            yz = 0;
          for (const i of c.v) {
            const y = p.getY(i) - c.y,
              z = p.getZ(i) - c.z;
            yy += y * y;
            zz += z * z;
            yz += y * z;
          }
          c.a = 0.5 * Math.atan2(2 * yz, zz - yy);
        }
        const gaps = l.map((c, i) => Math.hypot(l[(i + 1) % l.length].y - c.y, l[(i + 1) % l.length].z - c.z)),
          pitch = [...gaps].sort((a, d) => a - d)[gaps.length >> 1];
        let last = null;
        l.forEach((c, i) => {
          const d = l[(i + 1) % l.length];
          let m = { y: d.y - c.y, z: d.z - c.z, a: ((d.a - c.a + 4.712389) % Math.PI) - Math.PI / 2 };
          if (gaps[i] > pitch * 1.7) m = last || { y: 0, z: 0, a: 0 }; // le maillon suivant est caché sous la caisse
          last = m;
          const co = Math.cos(m.a),
            si = Math.sin(m.a);
          for (const v of c.v) {
            const y = p.getY(v) - c.y,
              z = p.getZ(v) - c.z;
            A.set([si * z + co * y - y + m.y, co * z - si * y - z + m.z, 0, -pitch], v * 4);
          }
          c.used = true;
        });
      }
    }
    // --- pose des roues ; braquage des essieux avant des engins à roues
    const Z = [...new Set(out.wheels.map(w => Math.round(w.z * 4) / 4))].sort((a, b) => b - a);
    const n = Z.length,
      steer = z => {
        if (out.belts.length) return 0;
        const i = Z.indexOf(Math.round(z * 4) / 4);
        return i === 0 ? 9 : n >= 4 && i === 1 ? 6 : n >= 7 && i === 2 ? 3 : 0;
      };
    for (const w of out.wheels) {
      const k = w.r + 10 * steer(w.z);
      put(w.c, w.x, w.y, w.z, k);
      // moyeux et boulons : petites pièces contenues dans le cylindre de la roue
      for (const c of L) {
        if (c.used || c.x0 < w.x - w.sx / 2 - 0.14 || c.x1 > w.x + w.sx / 2 + 0.14) continue;
        const a = Math.max(Math.abs(c.y0 - w.y), Math.abs(c.y1 - w.y)),
          b = Math.max(Math.abs(c.z0 - w.z), Math.abs(c.z1 - w.z));
        if (Math.hypot(a, b) < w.r * 1.02) put(c, w.x, w.y, w.z, k);
      }
    }
  }
  if (muzzle) {
    // --- tube du canon : pièces coaxiales à la bouche ; seul le tube recule
    const near = c => Math.abs(c.x - muzzle.x) < 0.2 && Math.abs(c.y - muzzle.y) < 0.2 && c.sx < 0.55 && c.sy < 0.55 && c.z1 < muzzle.z + 0.3,
      m = L.filter(near).reduce((a, c) => (!a || c.sz > a.sz ? c : a), null);
    if (m && m.sz > 1.2) for (const c of L) if (near(c) && c.z0 > m.z0 - 0.03) put(c, 0, 0, 0, -98);
  }
  // --- niveau de détail : grandes pièces d'abord dans l'index ; vues de loin, les petites (moins de 2 pixels) ne sont plus dessinées,
  // et les moyennes ne portent plus d'ombre
  const ix = geo.index.array,
    small = new Uint8Array(p.count),
    area = L.map(c => {
      const d = [c.sx, c.sy, c.sz].sort((a, q) => q - a);
      return d[0] * d[1];
    }),
    mid = Math.min(0.5, 0.2 * Math.max(...area));
  L.forEach((c, k) => {
    const s = area[k] < 0.07 ? 2 : area[k] < mid ? 1 : 0;
    if (s) for (const i of c.v) small[i] = s;
  });
  const o = new (p.count > 65535 ? Uint32Array : Uint16Array)(ix.length);
  let n = 0;
  for (const s of [0, 1, 2]) {
    for (let i = 0; i < ix.length; i += 3)
      if (small[ix[i]] === s) {
        o[n++] = ix[i];
        o[n++] = ix[i + 1];
        o[n++] = ix[i + 2];
      }
    if (!s) out.sh = n;
    if (s < 2) out.far = n;
  }
  out.index = new THREE.BufferAttribute(o, 1);
  return (geo.userData.rig = out);
}

// ================================================================== matériau
const VERT = `attribute vec4 aW, iI, iJ; attribute vec3 iK;
  void vh( inout vec3 p, inout vec3 n ) {
    float w = aW.w;
    if ( w > 0. ) {
      float k = floor( w * .1 ), a = iI.x / ( w - 10. * k ), c = cos( a ), s = sin( a ); vec3 q = p - aW.xyz;
      q = vec3( q.x, c * q.y - s * q.z, s * q.y + c * q.z ); n = vec3( n.x, c * n.y - s * n.z, s * n.y + c * n.z );
      if ( k > 0. ) { a = iI.y * k / 9.; c = cos( a ); s = sin( a ); q = vec3( c * q.x + s * q.z, q.y, c * q.z - s * q.x ); n = vec3( c * n.x + s * n.z, n.y, c * n.z - s * n.x ); }
      if ( iK.x > 0. && fract( sin( dot( aW.xz, vec2( 12.9898, 78.233 ) ) + iJ.w * 40. ) * 43758.5453 ) < iK.x ) q *= 0.;
      p = aW.xyz + q;
    } else if ( w == 0. ) {
      vec3 o = vec3( iI.z, 0., iI.w ); p += cross( o, p - vec3( 0., .6, 0. ) ); p.y += iJ.x; n += cross( o, n );
    } else if ( w > -50. ) p.yz += aW.xy * fract( iI.x / -w );
    else if ( w > -98.5 && w < -97.5 ) p.z -= iK.z;
    if ( iK.y > 0. && w > -98.5 && w < .001 && w != -98. ) p += sin( p.yzx * 2.1 + iJ.w * 23. + 1.7 * sin( p.zxy * 3.7 + iJ.w * 11. ) ) * iK.y;
  }`;
/** ajoute roues, suspension, suie et braises au matériau PBR du modèle (à la suite de patchPBR) */
function patch(mat) {
  if (mat.userData.vh) return;
  const f = mat.onBeforeCompile,
    key = mat.customProgramCacheKey;
  mat.onBeforeCompile = function (sh, r) {
    f && f.call(this, sh, r);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec4 vJ, vO;\n' + VERT)
      .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nvec3 vhP = position; vh( vhP, objectNormal );')
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\ntransformed = vhP; vO = vec4( position, aW.w < -99.5 ? iK.z : 0. ); vJ = vec4( iJ.yzw, iK.y );'
      );
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec4 vJ, vO; float vhS = 0., vhN = .5;
        float vhH( vec3 p ) { p = fract( p * .3183099 + .1 ); p *= 17.; return fract( p.x * p.y * p.z * ( p.x + p.y + p.z ) ); }
        float vhV( vec3 x ) { vec3 i = floor( x ), f = fract( x ); f = f * f * ( 3. - 2. * f );
          return mix( mix( mix( vhH( i ), vhH( i + vec3( 1., 0., 0. ) ), f.x ), mix( vhH( i + vec3( 0., 1., 0. ) ), vhH( i + vec3( 1., 1., 0. ) ), f.x ), f.y ),
            mix( mix( vhH( i + vec3( 0., 0., 1. ) ), vhH( i + vec3( 1., 0., 1. ) ), f.x ), mix( vhH( i + vec3( 0., 1., 1. ) ), vhH( i + vec3( 1. ) ), f.x ), f.y ), f.z ); }`
      )
      .replace(
        '#include <alphamap_fragment>',
        `#include <alphamap_fragment>
        // pales en rotation : trame à demi transparente, le disque flou fait le reste
        if ( vO.w > .5 && dot( vO.xyz, vO.xyz ) > .12 && ( vO.w > .75 || mod( floor( gl_FragCoord.x ) + floor( gl_FragCoord.y ), 2. ) > .5 ) ) discard;
        if ( vJ.x > .004 ) {
          vec3 q = vO.xyz + vJ.z * 31.; vhN = vhV( q * 1.5 ) * .62 + vhV( q * 5.1 ) * .38;
          vhS = smoothstep( .8 - vJ.x * .92, 1.02 - vJ.x * .8, vhN );
          // impacts : trou noir cerclé de métal à nu
          vec3 g = q * 2.6, ic = floor( g ); float h = vhH( ic );
          if ( h < vJ.x * .55 ) { float d = length( g - ic - .3 - .4 * vec3( fract( h * 71. ), fract( h * 173. ), fract( h * 311. ) ) ); d += ( vhV( q * 11. ) - .5 ) * .14; diffuseColor.rgb = mix( diffuseColor.rgb, vec3( .3, .29, .27 ), ( 1. - smoothstep( .24, .29, d ) ) * .55 * step( vJ.w, .001 ) ); vhS = max( vhS, ( 1. - smoothstep( .15, .24, d ) ) ); }
          vec3 burnt = mix( vec3( .014, .013, .012 ), vec3( .062, .04, .029 ), smoothstep( .4, .85, vhV( q * 5.7 ) * .7 + vhN * .4 ) * step( .001, vJ.w ) );
          diffuseColor.rgb = mix( diffuseColor.rgb, burnt, vhS * .94 );
        }`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        roughnessFactor = mix( roughnessFactor, .92, vhS ); metalnessFactor *= 1. - vhS * .85;
        if ( vJ.y > .01 ) { float q = vhV( vO.xyz * 7. + vJ.z * 11. ); totalEmissiveRadiance += vec3( 2.6, .42, .04 ) * vJ.y * vJ.y * smoothstep( .69, .92, vhN + vJ.y * .09 ) * smoothstep( .3, .8, q ); }`
      );
  };
  mat.customProgramCacheKey = () => (key ? key.call(mat) : '') + '|vh';
  mat.userData.vh = true;
  mat.needsUpdate = true;
}
let depth = null; // ombres : mêmes déplacements de sommets
function depthMat() {
  if (depth) return depth;
  depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  depth.onBeforeCompile = sh => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\n' + VERT)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvec3 vhn = vec3( 0., 1., 0. ); vh( transformed, vhn );');
  };
  depth.customProgramCacheKey = () => 'vhdepth';
  return depth;
}

// ================================================================== lot d'un type de véhicule
const T_SPIN = 1,
  T_TAIL = 2,
  T_PROP = 3,
  T_TUR = 4,
  T_DISH = 5,
  T_REC = 6;
const kindOf = n =>
  n === 'rotor2y'
    ? T_PROP
    : n === 'rotor2'
      ? T_TAIL
      : n.startsWith('rotor')
        ? T_SPIN
        : n.startsWith('turret')
          ? T_TUR
          : n.startsWith('dish')
            ? T_DISH
            : n.startsWith('recoil')
              ? T_REC
              : 0;

class VehicleSet {
  constructor(type, model, max, discs) {
    this.type = type;
    this.asm = assembly(model, 1);
    this.max = max;
    this.discs = discs;
    this.group = new THREE.Group();
    this.ims = [];
    this.geos = [];
    this.scale = S * (VSCALE[type] || 1);
    this.mat = model.mat;
    const E = ENEMIES[type],
      P = this.asm.parts,
      at = (n, s) => {
        const a = new THREE.InstancedBufferAttribute(new Float32Array(max * s), s);
        a.setUsage(THREE.DynamicDrawUsage);
        return a;
      };
    // attributs par véhicule, communs à toutes ses pièces : (distance, braquage, tangage, roulis) (pilonnement, suie, braises, graine) (roues perdues, tôle froissée, recul)
    this.iI = at('iI', 4);
    this.iJ = at('iJ', 4);
    this.iK = at('iK', 3);
    const mz = this.asm.pts.muzzle0;
    this.rigs = [];
    P.forEach((p, i) => {
      p.kind = kindOf(p.name);
      p.num = +(p.name.match(/\d+/)?.[0] || 1);
      for (const m of p.meshes) {
        const std = m.mat.isMeshStandardMaterial === true;
        let geo = m.geo;
        if (std) {
          patch(m.mat);
          const r = rig(m.geo, i === 0, !E.fly, p.kind === T_TUR && mz && mz.part === i ? mz.pos : null, p.kind && p.kind <= T_PROP);
          this.rigs[i] = r;
          geo = new THREE.BufferGeometry();
          geo.setIndex(r.index);
          geo.userData.far = r.far;
          geo.userData.sh = r.sh || r.far || Infinity;
          for (const k in m.geo.attributes) geo.setAttribute(k, m.geo.attributes[k]);
          geo.setAttribute('aW', r.aW);
          geo.setAttribute('iI', this.iI);
          geo.setAttribute('iJ', this.iJ);
          geo.setAttribute('iK', this.iK);
          this.geos.push(geo);
        }
        const im = new THREE.InstancedMesh(geo, m.mat, max);
        im.count = 0;
        im.frustumCulled = false;
        im.castShadow = im.receiveShadow = std;
        im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        if (std) {
          im.customDepthMaterial = depthMat();
          im.onBeforeShadow = () => geo.setDrawRange(0, this.far ? geo.userData.sh : geo.userData.far || Infinity);
          im.onAfterShadow = () => geo.setDrawRange(0, this.far ? geo.userData.far : Infinity);
          im.setColorAt(0, C.set(1, 1, 1));
          im.instanceColor.setUsage(THREE.DynamicDrawUsage);
        }
        this.ims.push({ im, p: i, std });
        this.group.add(im);
      }
      // disque flou des rotors
      if (p.kind && p.kind <= T_PROP && p.meshes[0]) {
        const g = p.meshes[0].geo;
        g.computeBoundingBox();
        const b = g.boundingBox;
        p.disc =
          p.kind === T_SPIN
            ? { r: Math.max(b.max.x, -b.min.x, b.max.z, -b.min.z), y: (b.max.y + b.min.y) / 2 }
            : p.kind === T_TAIL
              ? { r: Math.max(b.max.y, b.max.z), y: 0 }
              : { r: Math.max(b.max.x, b.max.y), y: 0 };
      }
    });
    this.wm = P.map(() => new M4());
    this.up = new M4(); // caisse suspendue
    this.n = 0;
    const r = this.rigs[0],
      hb = r.box || { x0: -0.5, x1: 0.5, y0: -0.3, y1: 0.3, z0: -0.5, z1: 0.5 };
    this.hull = hb;
    this.wheels = r.wheels;
    this.belts = r.belts;
    // voies : écartement et largeur des traces, essieux extrêmes
    const w = r.wheels,
      B = r.belts[0];
    this.tread = B
      ? { x: Math.abs(B.x), w: B.sx, z0: B.z0 * 0.72, z1: B.z1 * 0.72, k: 0 }
      : w.length
        ? {
            x: Math.max(...w.map(o => Math.abs(o.x))),
            w: Math.max(...w.map(o => o.sx)),
            z0: Math.min(...w.map(o => o.z)),
            z1: Math.max(...w.map(o => o.z)),
            k: 1
          }
        : null;
    this.wr = w.length ? Math.max(...w.map(o => o.r)) : 0;
    this.len = (hb.z1 - hb.z0) * this.scale;
    this.tur = P.findIndex(p => p.kind === T_TUR || p.kind === T_DISH);
    // foyers d'incendie de l'épave : compartiment moteur, trappe ou couronne de tourelle, habitacle
    const tp = this.tur >= 0 ? new V3().setFromMatrixPosition(P[this.tur].world) : null,
      ex = this.asm.pts.exhaust0;
    this.eng =
      ex && ex.part === 0
        ? new V3(ex.pos.x * 0.55, Math.min(hb.y1, Math.max(ex.pos.y, hb.y1 * 0.75)), ex.pos.z * 0.8)
        : new V3(0, hb.y1 * 0.85, hb.z0 * 0.6);
    this.fires = [this.eng, tp || new V3(0, hb.y1 * 0.9, hb.z1 * 0.2), new V3(0, hb.y1 * 0.7, hb.z1 * 0.55)];
    this.hatch = tp || new V3(0, hb.y1 * 0.9, 0);
  }
  begin() {
    this.n = 0;
  }
  /** calcule la matrice de chaque pièce ; d : pose (voir draw) */
  pose(root, d) {
    const A = this.asm.parts;
    if (d.pitch || d.roll || d.heave) {
      const p = d.pitch,
        r = d.roll;
      this.up.multiplyMatrices(root, Q.set(1, -r, 0, 0.6 * r, r, 1, -p, d.heave, 0, p, 1, -0.6 * p, 0, 0, 0, 1));
    } else this.up.copy(root);
    for (let k = 0; k < A.length; k++) {
      const p = A[k],
        w = this.wm[k],
        o = d.over && d.over[k];
      if (o) {
        w.copy(o);
        continue;
      }
      // la caisse reçoit la suspension dans le shader (les roues restent au sol), les autres pièces ici
      if (p.parent < 0) w.multiplyMatrices(root, p.rest);
      else if (p.parent === 0) w.multiplyMatrices(this.up, A[0].rest).multiply(p.rest);
      else w.multiplyMatrices(this.wm[p.parent], p.rest);
      switch (p.kind) {
        case T_SPIN:
          w.multiply(Q.makeRotationY((k % 2 ? 1 : -1) * d.spin));
          break;
        case T_TAIL:
          w.multiply(Q.makeRotationX(d.spin * 1.27));
          break;
        case T_PROP:
          w.multiply(Q.makeRotationZ(d.spin * 1.33));
          break;
        case T_TUR:
          if (d.lift) w.multiply(Q.makeRotationX(-d.lift));
          else w.multiply(Q.makeRotationY(p.num === 1 ? d.ty0 : p.num === 2 ? d.ty1 : d.ty2));
          break;
        case T_DISH:
          w.multiply(Q.makeRotationY(d.dish));
          break;
        case T_REC:
          w.multiply(Q.makeTranslation(0, 0, -(p.num === 2 ? d.rec2 : d.rec)));
          break;
      }
    }
  }
  /**
   * Dessine un véhicule. d : { ty0..2 tourelles, spin angle des rotors, rpm 0 à 1, dish, rec, rec2 (reculs, m), lift, dist (m parcourus), steer, pitch, roll,
   * heave, soot, heat, seed, lost, crumple, r, g, b, dead (voyants éteints), over { pièce : matrice }, hide (bits) }
   */
  draw(root, d) {
    if (this.n >= this.max) return;
    const i = this.n++;
    this.pose(root, d);
    const j = i * 4,
      I = this.iI.array,
      J = this.iJ.array,
      K = this.iK.array;
    I[j] = d.dist;
    I[j + 1] = d.steer;
    I[j + 2] = d.pitch;
    I[j + 3] = d.roll;
    J[j] = d.heave;
    J[j + 1] = d.soot;
    J[j + 2] = d.heat;
    J[j + 3] = d.seed;
    K[i * 3] = d.lost;
    K[i * 3 + 1] = d.crumple;
    K[i * 3 + 2] = d.rpm || d.rec; // recul du tube, ou régime du rotor
    for (const o of this.ims) {
      o.im.setMatrixAt(i, (d.dead && !o.std) || (d.hide >> o.p) & 1 ? ZERO : this.wm[o.p]);
      if (o.std) {
        const c = o.im.instanceColor.array;
        c[i * 3] = d.r;
        c[i * 3 + 1] = d.g;
        c[i * 3 + 2] = d.b;
      }
    }
    if (d.rpm > 0.25 && d.r >= 0)
      this.asm.parts.forEach((p, k) => {
        if (p.disc && !((d.hide >> k) & 1) && !(d.over && d.over[k])) this.discs.add(this.wm[k], p.disc, p.kind, d.rpm, this.type);
      });
  }
  end(far) {
    const n = this.n;
    if (far !== this.far) {
      this.far = far;
      for (const g of this.geos) g.setDrawRange(0, far ? g.userData.far : Infinity);
    }
    for (const o of this.ims) {
      o.im.count = n;
      o.im.visible = n > 0;
      if (n) {
        o.im.instanceMatrix.clearUpdateRanges();
        o.im.instanceMatrix.addUpdateRange(0, n * 16);
        o.im.instanceMatrix.needsUpdate = true;
        if (o.std) o.im.instanceColor.needsUpdate = true;
      }
    }
    if (n)
      for (const a of [this.iI, this.iJ, this.iK]) {
        a.clearUpdateRanges();
        a.addUpdateRange(0, n * a.itemSize);
        a.needsUpdate = true;
      }
  }
  /** position dans le monde d'un point nommé, d'après la dernière pose calculée */
  point(name, out) {
    const p = this.asm.pts[name];
    return p ? out.copy(p.pos).applyMatrix4(this.wm[p.part]) : null;
  }
  dispose() {
    this.ims.forEach(o => o.im.dispose());
    this.geos.forEach(g => g.dispose());
  }
}

// ================================================================== disques de rotor, traces au sol, débris
const attr = (g, n, k, s) => {
  const a = new THREE.InstancedBufferAttribute(new Float32Array(k * s), s);
  a.setUsage(THREE.DynamicDrawUsage);
  g.setAttribute(n, a);
  return a;
};
/** flou de rotation des pales : disques translucides, un seul appel de rendu */
class Discs {
  constructor(max) {
    const g = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
    this.iD = attr(g, 'iD', max, 2);
    this.im = new THREE.InstancedMesh(
      g,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        uniforms: { t: { value: 0 } },
        vertexShader: `attribute vec2 iD; varying vec2 u, d; void main(){ u = position.xz; d = iD; gl_Position = projectionMatrix * viewMatrix * instanceMatrix * vec4( position, 1. ); }`,
        fragmentShader: `varying vec2 u, d; uniform float t; void main(){ float r = length( u ); if ( r > 1. ) discard; float a = atan( u.y, u.x );
          // chaque pale : bord d'attaque net puis filé qui s'éteint, largeur constante du moyeu au bout
          float x = fract( ( a * d.y + t * 23. * ( 1. + 2. / d.y ) ) / 6.28318 ) * 6.28318 / d.y * r, b = smoothstep( 0., .02, x ) * ( 1. - smoothstep( .07, .1, x ) ), f = exp( -x * 3.2 );
          float k = pow( .5 + .5 * cos( a - t * 5. ), 10. ), e = ( 1. - smoothstep( .97, 1., r ) ) * smoothstep( .04, .12, r );
          vec3 c = mix( vec3( .03, .033, .037 ), vec3( .6, .63, .66 ), k * .16 * ( 1. - b ) ); c = mix( c, vec3( .32, .035, .02 ), b * smoothstep( .9, .93, r ) * step( 4., d.y ) );
          gl_FragColor = vec4( c, min( 1., d.x * e * ( .13 + .24 * f + .5 * b ) ) ); }`
      }),
      max
    );
    this.im.frustumCulled = false;
    this.im.renderOrder = 4;
    this.im.count = 0;
    this.max = max;
    this.n = 0;
  }
  add(m, disc, kind, rpm, type) {
    if (this.n >= this.max) return;
    const i = this.n++;
    M.copy(m);
    if (kind === T_TAIL) M.multiply(Q.makeRotationZ(Math.PI / 2));
    else if (kind === T_PROP) M.multiply(Q.makeRotationX(Math.PI / 2));
    M.multiply(Q.makeScale(disc.r, 1, disc.r).setPosition(0, disc.y, 0));
    this.im.setMatrixAt(i, M);
    this.iD.array[i * 2] = (type === 'drone' ? 1.25 : 1) * clamp((rpm - 0.25) * 1.4, 0, 1);
    this.iD.array[i * 2 + 1] = kind === T_SPIN ? (type === 'drone' ? 2 : 5) : 3;
  }
  end(t) {
    this.im.count = this.n;
    this.im.visible = this.n > 0;
    this.im.material.uniforms.t.value = t;
    if (this.n) this.im.instanceMatrix.needsUpdate = this.iD.needsUpdate = true;
    this.n = 0;
  }
  dispose() {
    this.im.geometry.dispose();
    this.im.material.dispose();
    this.im.dispose();
  }
}

/** traces de chenilles et de pneus : ruban de segments en anneau, un seul appel, effacement dans le shader */
class Trails {
  constructor(max, h) {
    this.max = max;
    this.h = h;
    this.i = 0;
    const g = (this.g = new THREE.InstancedBufferGeometry());
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.a = attr(g, 'iA', max, 4); // début x y z, demi-largeur
    this.b = attr(g, 'iB', max, 4); // fin x y z, part intérieure vide + genre
    this.c = attr(g, 'iC', max, 4); // directions
    this.d = attr(g, 'iD', max, 4); // naissance, force, abscisses
    g.instanceCount = 0;
    this.born = new Float32Array(max).fill(-1e3);
    this.m = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      uniforms: { t: { value: 0 }, life: { value: 22 }, col: { value: new V3(0.05, 0.04, 0.03) } },
      vertexShader: `attribute vec4 iA, iB, iC, iD; uniform float t, life; varying vec4 v; varying float a;
        void main(){ float f = position.y; vec3 p = mix( iA.xyz, iB.xyz, f ); vec2 d = normalize( mix( iC.xy, iC.zw, f ) ); p.xz += vec2( -d.y, d.x ) * position.x * iA.w; p.y += .02;
          v = vec4( position.x, mix( iD.z, iD.w, f ), fract( iB.w ), floor( iB.w ) ); float g = ( t - iD.x ) / life; a = iD.y * clamp( ( 1. - g ) * 2.2, 0., 1. ) * smoothstep( 0., .008, g );
          gl_Position = a > .003 ? projectionMatrix * viewMatrix * vec4( p, 1. ) : vec4( 2., 2., 2., 1. ); }`,
      fragmentShader: `varying vec4 v; varying float a; uniform vec3 col; void main(){ float x = abs( v.x ), i = v.z, w = 1. - i, u = ( x - i ) / w; if ( u < 0. ) discard;
          float e = smoothstep( 0., .16, u ) * ( 1. - smoothstep( .84, 1., u ) ), s = v.y, k;
          if ( v.w < .5 ) { float q = fract( s ); k = .42 + .58 * smoothstep( .1, .2, q ) * ( 1. - smoothstep( .6, .72, q ) ); k *= .8 + .2 * step( .12, abs( u - .5 ) ); }
          else { float q = fract( s * 1.6 + abs( u - .5 ) * 1.4 ); k = .55 + .45 * smoothstep( .1, .25, q ) * ( 1. - smoothstep( .6, .75, q ) ); }
          gl_FragColor = vec4( col, a * e * k ); }`
    });
    this.mesh = new THREE.Mesh(g, this.m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
  }
  /** ajoute un segment entre la dernière estampille de l'objet o et la position donnée */
  add(o, x, z, dx, dz, hw, inner, kind, pitch, alpha, t) {
    const l = Math.hypot(x - o.tx, z - o.tz);
    if (o.tx !== undefined && l < 1.2) {
      const i = this.i++ % this.max,
        j = i * 4;
      this.a.array.set([o.tx, this.h(o.tx, o.tz), o.tz, hw], j);
      this.b.array.set([x, this.h(x, z), z, inner + kind], j);
      this.c.array.set([o.tdx, o.tdz, dx, dz], j);
      const s0 = o.ts || 0,
        s1 = s0 + l / pitch;
      this.d.array.set([t, alpha, s0, s1], j);
      o.ts = s1 % 64;
      this.born[i] = t;
      this.g.instanceCount = Math.min(this.i, this.max);
      for (const a of [this.a, this.b, this.c, this.d]) {
        a.addUpdateRange(j, 4);
        a.needsUpdate = true;
      }
    }
    o.tx = x;
    o.tz = z;
    o.tdx = dx;
    o.tdz = dz;
  }
  update(t, dt) {
    const u = this.m.uniforms;
    u.t.value = t;
    // l'anneau est plein : les plus vieux segments s'effacent avant d'être remplacés
    const age = this.i > this.max ? t - this.born[this.i % this.max] : 1e3;
    u.life.value += (clamp(age, 5, 22) - u.life.value) * Math.min(1, dt * 1.5);
    this.mesh.visible = this.i > 0;
  }
  clear() {
    this.i = 0;
    this.g.instanceCount = 0;
    this.born.fill(-1e3);
  }
  dispose() {
    this.g.dispose();
    this.m.dispose();
  }
}

/** pièces projetées : plusieurs formes dans une seule géométrie, le shader ne garde que celle demandée */
const D_WHEEL = 0,
  D_PLATE = 1,
  D_PANEL = 2,
  D_BEAM = 3,
  D_CHUNK = 4,
  D_LINKS = 5,
  D_BLADE = 6;
class Shards {
  constructor(max, h) {
    this.max = max;
    this.h = h;
    this.L = [];
    const paint = (g, f, id) => {
      const p = g.attributes.position,
        c = new Float32Array(p.count * 3);
      for (let i = 0; i < p.count; i++) c.set(f(p.getX(i), p.getY(i), p.getZ(i)), i * 3);
      g.setAttribute('color', new THREE.BufferAttribute(c, 3));
      g.setAttribute('aV', new THREE.BufferAttribute(new Float32Array(p.count).fill(id), 1));
      g.deleteAttribute('uv');
      g.computeVertexNormals();
      return g;
    };
    const warp = (g, f) => {
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i++) p.setXYZ(i, ...f(p.getX(i), p.getY(i), p.getZ(i)));
      return g.index ? g.toNonIndexed() : g;
    };
    const tyre = new THREE.LatheGeometry(
      [
        [0, -0.12],
        [0.54, -0.28],
        [0.95, -0.28],
        [1, 0],
        [0.95, 0.28],
        [0.54, 0.28],
        [0, 0.12]
      ].map(p => new THREE.Vector2(...p)),
      11
    );
    const G = [
      paint(tyre.toNonIndexed(), (x, y, z) => (Math.hypot(x, z) < 0.56 ? [0.2, 0.2, 0.21] : [0.03, 0.03, 0.03]), D_WHEEL),
      paint(
        warp(new THREE.BoxGeometry(2, 0.09, 1.5, 3, 1, 2), (x, y, z) => [
          x * (1 - 0.2 * z * z) + 0.22 * Math.sin(z * 4.3 + x * 2),
          y + 0.3 * x * x + 0.22 * Math.sin(z * 3 + x),
          z * (1 - 0.18 * x) + 0.24 * Math.sin(x * 3.7)
        ]),
        (x, y, z) => (Math.abs(x) + Math.abs(z) > 1.35 ? [0.16, 0.15, 0.14] : [1, 1, 1]),
        D_PLATE
      ),
      paint(
        warp(new THREE.BoxGeometry(1.5, 0.16, 1.9, 2, 1, 2), (x, y, z) => [
          x * (1 - 0.16 * z) + 0.12 * Math.sin(z * 4),
          y - 0.2 * Math.abs(z) * z + 0.08 * Math.sin(x * 4),
          z + 0.14 * Math.sin(x * 3)
        ]),
        (x, y, z) => (z > 0.5 ? [0.2, 0.2, 0.22] : [1, 1, 1]),
        D_PANEL
      ),
      paint(
        warp(new THREE.CylinderGeometry(0.13, 0.13, 2, 5, 2, true).rotateZ(Math.PI / 2), (x, y, z) => [x, y + 0.25 * x * x, z]),
        () => [0.3, 0.29, 0.28],
        D_BEAM
      ),
      paint(
        warp(new THREE.BoxGeometry(1.1, 0.5, 0.8, 2, 1, 1), (x, y, z) => [
          x + 0.18 * Math.sin(y * 9 + z * 3),
          y + 0.16 * Math.sin(x * 5 + z * 4),
          z * (0.9 + 0.3 * Math.sin(x * 7 + y * 5))
        ]),
        (x, y) => (y > 0 ? [0.5, 0.48, 0.46] : [0.15, 0.14, 0.13]),
        D_CHUNK
      ),
      paint(
        warp(new THREE.BoxGeometry(2.2, 0.16, 0.95, 5, 1, 1), (x, y, z) => [x, y + 0.22 * Math.sin(x * 1.7), z]),
        (x, y, z) => (Math.round(x * 2.27 + 0.5) % 2 ? [0.42, 0.4, 0.38] : [0.12, 0.12, 0.12]),
        D_LINKS
      ),
      paint(
        warp(new THREE.BoxGeometry(2, 0.05, 0.17, 3, 1, 1), (x, y, z) => [x, y + 0.045 * x * x * x, z + 0.03 * x]),
        x => (x > 0.78 ? [0.35, 0.03, 0.02] : [0.03, 0.032, 0.035]),
        D_BLADE
      )
    ];
    const g = (this.g = mergeGeometries(G));
    G.forEach(o => o.dispose());
    this.iV = attr(g, 'iV', max, 1);
    const pick = sh => {
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aV, iV;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nif ( abs( aV - iV ) > .5 ) transformed = vec3( 0. );');
    };
    const m = (this.m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72, metalness: 0.35, side: THREE.DoubleSide }));
    m.onBeforeCompile = sh => {
      sh.uniforms.uFill = fill;
      pick(sh);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform vec3 uFill;')
        .replace('#include <aomap_fragment>', '#include <aomap_fragment>\nreflectedLight.indirectDiffuse += diffuseColor.rgb * uFill * 1.6;');
    };
    m.customProgramCacheKey = () => 'vhshard';
    this.dm = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide });
    this.dm.onBeforeCompile = pick;
    this.dm.customProgramCacheKey = () => 'vhshardd';
    const im = (this.im = new THREE.InstancedMesh(g, m, max));
    im.customDepthMaterial = this.dm;
    im.castShadow = im.receiveShadow = true;
    im.frustumCulled = false;
    im.count = 0;
    im.setColorAt(0, C.set(1, 1, 1));
    im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    im.instanceColor.setUsage(THREE.DynamicDrawUsage);
  }
  /** v : vitesse {x,y,z} ; s : échelle (cases, demi-longueur) ; c : couleur [r,g,b] ; fire : traînée de feu */
  add(kind, x, y, z, vx, vy, vz, s, c, fire = 0, life = 9) {
    if (this.L.length >= this.max) this.L.shift();
    const o = {
      kind,
      p: new V3(x, y, z),
      vx,
      vy,
      vz,
      s,
      c,
      fire,
      t: 0,
      life: life * R(0.8, 1.2),
      q: new THREE.Quaternion().setFromEuler(e3.set(R(0, 6), R(0, 6), R(0, 6))),
      ax: new V3(R(-1, 1), R(-0.4, 0.4), R(-1, 1)).normalize(),
      w: R(6, 16)
    };
    this.L.push(o);
    return o;
  }
  step(dt, V) {
    const L = this.L,
      im = this.im;
    let n = 0;
    for (const o of L) {
      o.t += dt;
      if (o.t > o.life) continue;
      let g = this.h(o.p.x, o.p.z, o.p.y);
      if (o.gy !== undefined && g - o.gy > 0.2 && g - o.p.y > 0.12) {
        // paroi d'un plateau : la pièce rebondit au lieu de remonter dessus
        o.p.x = o.bx;
        o.p.z = o.bz;
        o.vx *= -0.35;
        o.vz *= -0.35;
        g = o.gy;
      }
      o.gy = g;
      o.bx = o.p.x;
      o.bz = o.p.z;
      const th = o.kind === D_WHEEL ? o.s * 0.28 : o.kind === D_CHUNK ? o.s * 0.45 : o.s * 0.12;
      if (!o.rest) {
        o.vy -= G * dt;
        o.p.x += o.vx * dt;
        o.p.y += o.vy * dt;
        o.p.z += o.vz * dt;
        q4.setFromAxisAngle(o.ax, o.w * dt);
        o.q.premultiply(q4);
        if (o.p.y < g + th && o.vy < 0) {
          o.p.y = g + th;
          if (o.vy < -1.3) V.fx.k > 0.6 && V.puffs(o.p.x, g + 0.03, o.p.z, o.s, 1);
          const k = o.kind === D_WHEEL ? 0.5 : 0.34;
          o.vy *= -k;
          o.vx *= 0.62;
          o.vz *= 0.62;
          o.w *= 0.55;
          if (Math.abs(o.vy) < 0.45 && Math.hypot(o.vx, o.vz) < 0.35) o.rest = o.t;
        }
      } else if (o.t - o.rest < 0.35) {
        // se couche à plat
        a3.set(0, 1, 0).applyQuaternion(o.q);
        b3.set(0, a3.y < 0 ? -1 : 1, 0);
        q4.setFromUnitVectors(a3, b3);
        r4.identity().slerp(q4, Math.min(1, dt * 14));
        o.q.premultiply(r4);
      }
      if (o.fire > 0) {
        o.fire -= dt;
        if (Math.random() < dt * 26 * V.fx.k) V.flame(o.p.x, o.p.y, o.p.z, 0.1 + o.s * 0.5, 0.35, 0, 0.35, 0);
        if (Math.random() < dt * 16 * V.fx.k) V.smoke(o.p.x, o.p.y, o.p.z, 0, 0.18, 0, 0.05, 0.22, 1.1, 0.1, 0.5);
      }
      const sink = Math.max(0, o.t - o.life + 1) * o.s * 0.6;
      M.compose(v3.copy(o.p).setY(o.p.y - sink), o.q, sc.setScalar(o.s));
      im.setMatrixAt(n, M);
      im.instanceColor.array.set(o.c, n * 3);
      this.iV.array[n] = o.kind;
      L[n++] = o;
    }
    L.length = n;
    im.count = n;
    im.visible = n > 0;
    if (n) im.instanceMatrix.needsUpdate = im.instanceColor.needsUpdate = this.iV.needsUpdate = true;
  }
  dispose() {
    this.g.dispose();
    this.m.dispose();
    this.dm.dispose();
    this.im.dispose();
  }
}

/** corps rigide simplifié (inertie isotrope) : contacts par points contre le sol, rebonds, frottement, mise au repos */
class Rigid {
  /** m : matrice monde de la pièce (échelle uniforme k) ; com : centre de masse local (m) ; pts : points de contact locaux */
  constructor(m, k, com, pts) {
    this.k = k;
    this.com = com;
    m.decompose((this.p = new V3()), (this.q = new THREE.Quaternion()), v3);
    this.p.copy(com).applyMatrix4(m);
    this.v = new V3();
    this.w = new V3();
    this.pts = pts.map(p => p.clone().sub(com).multiplyScalar(k));
    let i = 0;
    for (const p of this.pts) i = Math.max(i, p.lengthSq());
    this.I = i * 0.36;
    this.m = new M4();
    this.still = 0;
    this.hits = 0;
    this.write();
  }
  write() {
    this.m.compose(this.p, this.q, sc.setScalar(this.k));
    this.m.multiply(Q.makeTranslation(-this.com.x, -this.com.y, -this.com.z));
  }
  step(dt, h) {
    if (this.rest) return;
    let gy = h(this.p.x, this.p.z, this.p.y);
    if (this.gy !== undefined && gy - this.gy > 0.2 && gy - this.p.y > 0.1) {
      // paroi d'un plateau : rebond
      this.p.x = this.bx;
      this.p.z = this.bz;
      if (Math.hypot(this.v.x, this.v.z) > 1) this.hits = Math.max(this.hits, 1.3);
      this.v.x *= -0.35;
      this.v.z *= -0.35;
      gy = this.gy;
    }
    this.gy = gy;
    this.bx = this.p.x;
    this.bz = this.p.z;
    const n = Math.max(1, Math.ceil(dt / 0.011)),
      d = dt / n,
      { p, v, w, I } = this;
    for (let s = 0; s < n; s++) {
      v.y -= G * d;
      p.addScaledVector(v, d);
      const a = w.length();
      if (a > 1e-4) this.q.premultiply(q4.setFromAxisAngle(a3.copy(w).divideScalar(a), a * d)).normalize();
      let low = 0,
        m = 0;
      if (p.y - gy < 1.6)
        for (const o of this.pts) {
          const r = b3.copy(o).applyQuaternion(this.q),
            y = p.y + r.y - gy;
          if (y >= 0) continue;
          m++;
          low = Math.min(low, y);
          c3.crossVectors(w, r).add(v);
          if (c3.y < 0) {
            const e = c3.y < -0.9 ? 0.3 : 0,
              j = (-(1 + e) * c3.y) / (1 + (r.x * r.x + r.z * r.z) / I);
            if (c3.y < -1.1) this.hits = Math.max(this.hits, -c3.y);
            v.y += j;
            w.x -= (r.z * j) / I;
            w.z += (r.x * j) / I;
            const t = Math.hypot(c3.x, c3.z);
            if (t > 1e-4) {
              const f = -Math.min(0.62 * j, t / (1 + r.lengthSq() / I)) / t;
              a3.set(c3.x * f, 0, c3.z * f);
              v.add(a3);
              w.add(b3.cross(a3).divideScalar(I));
            }
          }
        }
      p.y -= low;
      if (m) {
        w.multiplyScalar(Math.exp(-3.2 * d));
        v.multiplyScalar(Math.exp(-1.2 * d));
        this.still = v.lengthSq() + w.lengthSq() * I < 0.03 ? this.still + d : 0;
      }
    }
    if (this.still > 0.3) this.rest = true;
    this.write();
  }
}
const MIST = [0.8, 0.88, 0.9],
  FOAM = [1.5, 1.62, 1.66];
const corners = b => {
  const o = [];
  for (const x of [b.x0, b.x1]) for (const y of [b.y0, b.y1]) for (const z of [b.z0, b.z1]) o.push(new V3(x * 0.94, y, z * 0.96));
  return o;
};

// ================================================================== ensemble
/**
 * Tous les véhicules et aéronefs. Utilisé par Units :
 *   add(type, model) crée le lot ; begin() / end() encadrent une image ;
 *   sync(e, o) dessine un ennemi vivant, o = {x,y,z,gy, vis, fr, hpf, r,g,b, world, dt} ;
 *   kill(e, ev) crée l'épave ; step(dt) anime les épaves.
 * Crochets pour la scène :
 *   onCrash(w) : écrasement ou forte détonation (w.x, w.z, w.e), pour le son et la secousse ;
 *   onShot(x, z, nom, volume) : son à jouer (enemy_mg, enemy_cannon, explosion1, explosion2, impact_metal...) ;
 *   solo = true : l'explosion de la mort est dessinée ici, dosée selon l'arme ; la scène ne garde alors que le son, la secousse et l'éclair.
 *   Tant que solo est faux, la scène continue de lancer elle-même F.explosion à chaque destruction.
 */
export class Vehicles {
  constructor(fx, height) {
    this.fx = fx;
    this.low = height;
    this.h = (x, z, y) => this.ground(x, z, y);
    this.group = new THREE.Group();
    this.sets = {};
    this.wrecks = [];
    this.live = []; // véhicules terrestres affichés, pour pousser les épaves
    this.q = []; // impacts à venir des tirs ennemis
    this.bits = []; // leurres
    this.t = 0;
    this.shots = 20;
    this.solo = false;
    const k = fx.k;
    this.discs = new Discs(240); // une vague compte jusqu’à 30 drones par groupe, à quatre rotors chacun
    this.trails = new Trails(Math.round(900 * k), this.h);
    this.shards = new Shards(Math.round(110 * k), this.h);
    // fumées et poussières des véhicules : lot séparé, pour ne pas chasser celles des tirs
    this.sm = fx.T && fx.T.smoke ? new Batch(fx.T.smoke, 8, 8, Math.ceil(640 * k), { order: 5, mix: 1, lit: 1 }) : null;
    this.group.add(this.discs.im, this.trails.mesh, this.shards.im);
    if (this.sm) this.group.add(this.sm.mesh);
    this.D = {
      ty0: 0,
      ty1: 0,
      ty2: 0,
      spin: 0,
      rpm: 0,
      dish: 0,
      rec: 0,
      rec2: 0,
      lift: 0,
      dist: 0,
      steer: 0,
      pitch: 0,
      roll: 0,
      heave: 0,
      soot: 0,
      heat: 0,
      seed: 0,
      lost: 0,
      crumple: 0,
      r: 1,
      g: 1,
      b: 1,
      dead: false,
      over: null,
      hide: 0
    };
  }
  add(t, model) {
    const s = new VehicleSet(t, model, ENEMIES[t].boss ? 10 : t === 'drone' || /jeep|tank/.test(t) ? 110 : 80, this.discs);
    this.sets[t] = s;
    this.group.add(s.group);
  }
  /**
   * Sol sous un véhicule : le tablier sur les ponts, la route au fond des tunnels.
   * Avec y, pour ce qui tombe du ciel : la butte d'un tunnel arrête ce qui se trouve au-dessus d'elle.
   */
  ground(x, z, y) {
    const g = this.low(x, z);
    if (y === undefined) return g;
    const t = this.fx.h(x, z);
    return t > g && y > t - 0.15 ? t : g;
  }
  /** hauteur du plancher s'il y en a un sous le point (tablier de pont, barge de débarquement et sa rampe), sinon null */
  deck(x, z) {
    const m = this.world && this.world.map;
    if (!m) return null;
    return m.deck(x, z);
  }
  begin() {
    for (const k in this.sets) this.sets[k].begin();
    this.live.length = 0;
  }
  end() {
    const c = this.fx.cam,
      far = !c || c.dist > (this.far ? 17 : 19);
    this.far = far;
    this.shards.im.castShadow = !far; // à cette distance l'ombre d'une tôle fait un ou deux pixels
    for (const k in this.sets) this.sets[k].end(far);
    this.discs.end(this.t);
  }

  // ------------------------------------------------ petites recettes
  /** fumée ou poussière ; c : gris (nombre) ou couleur [r,g,b] ; k = 1 : nappe couchée au sol ; up : remontée à l'écran, pour que le sol ne la coupe pas net */
  smoke(x, y, z, vx, vy, vz, s0, s1, life, c, a, drag = 0.9, up = 0, k = 0) {
    const B = this.sm || this.fx.smoke;
    // le lot se remplit : les émissions s'espacent au lieu de couper les anciennes
    if (B.L.length > B.max * 0.55 && Math.random() < (B.L.length / B.max - 0.55) * 2.4) return;
    const n = typeof c === 'number';
    B.add({
      x,
      y,
      z,
      vx,
      vy,
      vz,
      drag,
      life: life * R(0.8, 1.2),
      s0,
      s1,
      rot: R(0, 6.28),
      vr: R(-0.6, 0.6),
      r: n ? c : c[0],
      g: n ? c * 0.96 : c[1],
      b: n ? c * 0.92 : c[2],
      a,
      up,
      k,
      f0: k ? 22 : 4,
      f1: 62,
      fl: Math.random() < 0.5,
      fin: 0.12,
      fout: 0.65
    });
  }
  /** poussière du thème, un peu réchauffée : la fumée de la planche tire sur le gris */
  dustCol() {
    const c = this.fx.soil || this.fx.dustC || [0.42, 0.36, 0.28],
      o = this.dc || (this.dc = [0, 0, 0]);
    o[0] = c[0] * 1.3;
    o[1] = c[1] * 1.14;
    o[2] = c[2] * 0.95;
    return o;
  }
  puffs(x, y, z, s, n) {
    const c = this.dustCol();
    for (let i = 0; i < n; i++) {
      const a = R(0, 6.28),
        v = R(0.2, 0.9) * (0.4 + s);
      this.smoke(x, y, z, Math.cos(a) * v, R(0.1, 0.35), Math.sin(a) * v, 0.06 + s * 0.2, 0.2 + s * 0.9, 1, c, 0.4, 2.2, 0.35);
    }
  }
  flame(x, y, z, s, life = 0.6, vx = 0, vy = 0.5, vz = 0) {
    const f0 = R(0, 38),
      B = this.fx.fire,
      full = B.L.length / B.max;
    // le lot de flammes est partagé avec les tirs : on lui laisse de la place
    if (full > 0.7 && Math.random() < (full - 0.7) * 3) return;
    B.add({
      x,
      y: y + s * 0.35,
      z,
      vx,
      vy,
      vz,
      drag: 1.2,
      life: life * R(0.8, 1.25),
      s0: s * 0.62,
      s1: s * 1.25,
      rot: R(-0.25, 0.25),
      fl: Math.random() < 0.5,
      f0,
      f1: f0 + 25,
      r: 2.5,
      g: 1.7,
      b: 1.1,
      a: 0.8,
      fin: 0.12,
      fout: 0.5
    });
  }
  sparks(x, y, z, n, v, s = 0.05, c = [6, 2.8, 0.8]) {
    const gy = this.h(x, z) + 0.01;
    for (let i = many(n * this.fx.k); i > 0; i--) {
      const a = R(0, 6.28),
        u = R(0.3, 1) * v;
      this.fx.spark.add({
        x,
        y,
        z,
        vx: Math.cos(a) * u,
        vy: R(0.4, 1.3) * v,
        vz: Math.sin(a) * u,
        grav: 7,
        drag: 0.5,
        life: R(0.35, 0.9),
        s0: s * 0.8,
        s1: 0.012,
        gy,
        r: c[0],
        g: c[1],
        b: c[2],
        fout: 0.5
      });
    }
  }
  wet(x, z) {
    const m = this.world && this.world.map;
    return !!m && m.water.length > 0 && waterDist(m, x, z) < -0.05 && !/neige|volcan/.test(m.level.theme) && this.deck(x, z) === null;
  }
  sound(x, z, n, v = 0.6) {
    this.onShot && this.onShot(x, z, n, v);
  }
  rootFor(type, x, y, z, yaw, pitch, roll, out) {
    q4.setFromEuler(e3.set(pitch, yaw, roll, 'YXZ'));
    return out.compose(v3.set(x, y, z), q4, sc.setScalar(this.sets[type] ? this.sets[type].scale : S));
  }
  /** état d'animation d'un ennemi (rendu seulement) */
  state(e, s, x, z) {
    const A = GUNS[e.type] || [];
    return {
      x,
      z,
      yaw: e.ryaw ?? 0,
      seen: this.t,
      cut: true,
      dist: e.seed * 9,
      v: 0,
      yr: 0,
      steer: 0,
      p: 0,
      pv: 0,
      r: 0,
      rv: 0,
      h: 0,
      hv: 0,
      bump: 0,
      sp: 0,
      sr: 0,
      sx: 1e9,
      sz: 0,
      ty: [0, 0, 0],
      tw: [0, 0, 0],
      cd: A.map(g => R(0.3, g.wait[1] * 0.7)),
      left: A.map(g => Math.round(R(g.n[0], g.n[1]))),
      mz: 0,
      rec: 0,
      rec2: 0,
      scan: 0,
      tg: null,
      spin: e.seed * 40,
      fl: 1,
      jx: 0,
      jz: 0,
      jy: 0,
      jvx: 0,
      jvz: 0,
      jtx: 0,
      jtz: 0,
      jt: 0,
      reload: 0,
      root: new M4()
    };
  }

  // ------------------------------------------------ véhicule vivant
  sync(e, o) {
    const { vis, fr, hpf, r, g, b, world, dt } = o,
      F = this.fx,
      E = e.E,
      t = this.t,
      s = this.sets[e.type];
    if (!s) return;
    let { x, y, z, gy } = o;
    this.world = world;
    const V = e.vh || (e.vh = this.state(e, s, x, z)),
      D = this.D;
    e.recoil = Math.max(0, (e.recoil || 0) - dt * 2.4);
    if (!E.fly) {
      const d = this.ground(x, z);
      if (d > y) e.ry = y = gy = d; // sur un pont ou une barge
    }
    // vitesse et virage réellement affichés
    let d = Math.hypot(x - V.x, z - V.z);
    if (this.t - V.seen > dt * 1.5 + 0.1 || d > 1.2) {
      // sortie de tunnel : on repart de la pose du moment, sans à-coup
      d = V.yr = V.pv = V.rv = V.hv = 0;
      V.yaw = e.ryaw;
      V.sx = 1e9;
      V.cut = true;
      V.tx = undefined;
    }
    V.seen = this.t;
    V.x = x;
    V.z = z;
    V.dist += d / s.scale;
    if (dt > 1e-5) {
      const v = V.v;
      V.v += (Math.min(3, d / dt) - V.v) * Math.min(1, dt * 13);
      const dv = V.v - v,
        dy = wrap(e.ryaw - V.yaw);
      V.yaw = e.ryaw;
      V.yr += (dy / dt - V.yr) * Math.min(1, dt * 8);
      if (E.fly) this.fly(e, V, dv, dt);
      else this.ride(e, V, s, dv, dy, dt, x, z);
    }
    if (E.fly) {
      x += V.jx;
      z += V.jz;
      y += V.jy;
      if (e.type === 'drone') {
        e.rx = x;
        e.ry = y;
        e.rz = z;
      }
      this.rootFor(e.type, x, y, z, e.ryaw, V.p, V.r, V.root);
      D.pitch = D.roll = D.heave = D.steer = 0;
    } else {
      this.rootFor(e.type, x, y, z, e.ryaw, V.sp, V.sr, V.root);
      D.pitch = V.p;
      D.roll = V.r;
      D.heave = V.h;
      D.steer = V.steer;
      this.live.push(e);
    }
    e.root = V.root;
    if (GUNS[e.type]) this.point(e, V, x, z, dt, fr);
    else V.ty[0] = e.type === 'repair' ? Math.sin(t * 0.5 + e.seed * 20) * 0.12 : 0;
    e.tyaw = V.ty[0];
    D.ty0 = V.ty[0];
    D.ty1 = V.ty[1];
    D.ty2 = V.ty[2];
    D.rec = Math.max(V.rec, e.recoil * 0.8);
    D.rec2 = Math.max(V.rec2, e.recoil * 0.8);
    V.rec *= Math.exp(-dt * 5);
    V.rec2 *= Math.exp(-dt * 5);
    D.spin = V.spin;
    D.rpm = E.fly ? 1 : 0;
    D.dish = fr ? V.dish || 0 : (V.dish = t * 1.6 + e.seed * 9);
    D.lift = 0;
    D.hide = 0;
    if (e.type === 'boss_launcher') {
      // le berceau se dresse avant chaque missile, puis reste vide le temps de recharger
      const k = clamp(1.15 - (e.act || 9) / 2.2, 0, 1);
      if (e.recoil > (V.rc || 0) + 0.3) V.reload = 3.2;
      V.rc = e.recoil;
      V.reload = Math.max(0, V.reload - dt);
      V.lift = (V.lift || 0) + ((V.reload > 1.6 ? 1 : k) - (V.lift || 0)) * Math.min(1, dt * 2.2);
      D.lift = Math.max(1e-4, V.lift * 0.85);
      if (V.reload > 0.4) D.hide = 1 << s.asm.find('missile');
    }
    D.dist = V.dist;
    D.soot = hpf < 0.98 ? 0.1 + Math.pow(1 - hpf, 1.15) * 0.52 : 0;
    D.heat = hpf < 0.22 ? 0.25 : 0;
    D.seed = e.seed;
    D.lost = D.crumple = 0;
    D.dead = false;
    D.over = null;
    D.r = r;
    D.g = g;
    D.b = b;
    s.draw(V.root, D);
    if (dt <= 0 || e.hid) return; // sous terre : ni tir, ni poussière, ni fumée
    if (vis && GUNS[e.type] && !fr) this.guns(e, V, s, x, z, dt);
    if (!vis) return;
    if (!E.fly) this.wake(e, V, s, gy, x, z, dt);
    else if (e.type === 'heli' || e.type === 'boss_heli') this.wash(x, z, y, E.r, dt);
    // --- dégâts visibles : fumée claire, fumée noire, puis flammes
    if (hpf < 0.75) {
      a3.copy(s.eng).applyMatrix4(V.root);
      const k = 0.55 + E.r;
      if (hpf < 0.5) {
        for (let i = many(dt * (hpf < 0.25 ? 15 : 9) * F.k); i > 0; i--)
          this.smoke(a3.x, a3.y + 0.04, a3.z, R(-0.1, 0.1), R(0.45, 0.8), R(-0.1, 0.1), 0.09 * k, 0.5 * k, 1.5, hpf < 0.25 ? 0.07 : 0.16, 0.62);
        if (hpf < 0.28)
          for (let i = many(dt * 13 * F.k); i > 0; i--)
            this.flame(a3.x + R(-0.12, 0.12) * k, a3.y - 0.05, a3.z + R(-0.12, 0.12) * k, 0.15 + E.r * 0.28, 0.55, 0, 0.55, 0);
      } else if (Math.random() < dt * 5 * F.k) this.smoke(a3.x, a3.y, a3.z, 0, 0.5, 0, 0.06 * k, 0.32 * k, 1.1, 0.42, 0.4);
    }
    if (e.burnT > 0 && Math.random() < dt * 12 * F.k) this.flame(x + R(-0.5, 0.5) * E.r, y + 0.16, z + R(-0.5, 0.5) * E.r, 0.2, 0.5, 0, 0.6, 0);
    if (fr && Math.random() < dt * 7) this.sparks(x + R(-0.5, 0.5) * E.r, y + 0.28, z + R(-0.5, 0.5) * E.r, 2, 0.9, 0.045, [1.5, 3, 6]);
    // leurres des aéronefs touchés
    if (V.fl > 0) V.fl -= dt;
    else if (/heli|uav|wing/.test(e.type) && world.t - (e.hit ?? -9) < 0.12) {
      V.fl = R(3, 4.6);
      this.flares(x, y, z, e, E.boss ? 9 : e.type === 'uav' ? 4 : 6);
    }
  }
  /** suspension d'un véhicule terrestre */
  ride(e, V, s, dv, dyaw, dt, x, z) {
    const K = RIDE[e.type] || RIDE.boss,
      t = this.t;
    // pente du terrain
    if (Math.hypot(x - V.sx, z - V.sz) > 0.09) {
      const L = Math.max(0.25, s.len * 0.42),
        W = 0.2,
        c = Math.cos(e.ryaw),
        n = Math.sin(e.ryaw);
      V.sx = x;
      V.sz = z;
      // au bout d'un tablier, le vide ne compte pas : le véhicule reste à plat
      const y = this.deck(x, z) !== null ? this.h(x, z) : -9,
        at = (a, b) => {
          const g = this.h(a, b);
          return g < y - 0.15 ? y : g;
        };
      V.spT = Math.atan2(at(x - n * L, z - c * L) - at(x + n * L, z + c * L), 2 * L);
      V.srT = Math.atan2(at(x + c * W, z - n * W) - at(x - c * W, z + n * W), 2 * W);
    }
    const f = V.cut ? 1 : Math.min(1, dt * 7);
    V.cut = false;
    V.sp += (clamp(V.spT || 0, -0.4, 0.4) - V.sp) * f;
    V.sr += (clamp(V.srT || 0, -0.25, 0.25) - V.sr) * f;
    // ressorts : l'accélération fait cabrer, le freinage fait plonger, le virage fait rouler
    V.pv -= dv * K.soft * 2.1;
    const b = V.bump;
    V.bump = V.dist * 0.16 + e.seed * 31;
    if (Math.floor(b) !== Math.floor(V.bump)) {
      // ornière
      V.pv += R(-0.55, 0.55) * K.bump;
      V.rv += R(-0.6, 0.6) * K.bump;
      V.hv -= R(0.2, 0.7) * K.bump;
    }
    const w = K.w,
      c = 2 * K.z * w,
      rT = clamp(V.v * V.yr * K.roll, -0.12, 0.12),
      buzz = Math.min(1, V.v * 1.5) * K.bump,
      dph = V.dist * 2.1 + e.seed * 50;
    const n = Math.max(1, Math.ceil(dt / 0.02)),
      q = dt / n;
    for (let i = 0; i < n; i++) {
      V.pv += (-w * w * (V.p - Math.sin(dph * 0.83) * 0.011 * buzz) - c * V.pv) * q;
      V.rv += (-w * w * (V.r - rT - Math.sin(dph * 1.13 + 1) * 0.013 * buzz) - c * V.rv) * q;
      V.hv += (-w * w * 2.2 * (V.h - Math.sin(dph) * 0.016 * buzz) - c * 1.5 * V.hv) * q;
      V.p = clamp(V.p + V.pv * q, -0.16, 0.16);
      V.r = clamp(V.r + V.rv * q, -0.16, 0.16);
      V.h = clamp(V.h + V.hv * q, -0.14, 0.14);
    }
    if (V.v < 0.05) V.h += Math.sin(t * 71 + e.seed * 9) * 0.0022; // moteur au ralenti
    // braquage d'après la courbure de la trajectoire
    const wb = s.tread ? (s.tread.z1 - s.tread.z0) * s.scale : 0.5;
    V.steer += (clamp(Math.atan2(wb * V.yr, Math.max(0.15, V.v)) * 1.25, -0.62, 0.62) - V.steer) * Math.min(1, dt * 7);
    if (GUNS[e.type] && V.tg) V.ty[0] -= dyaw; // tourelle stabilisée
  }
  /** vol : inclinaison, micro-corrections des drones */
  fly(e, V, dv, dt) {
    const t = this.t,
      sd = e.seed,
      type = e.type;
    if (type === 'drone') {
      V.jt -= dt;
      if (V.jt <= 0) {
        V.jt = R(0.12, 0.6);
        V.jtx = R(-0.12, 0.12);
        V.jtz = R(-0.12, 0.12);
        V.jty = R(-0.07, 0.07);
      }
      let ax = 0,
        az = 0;
      const m = Math.ceil(dt / 0.02),
        q = dt / m;
      for (let i = 0; i < m; i++) {
        ax = (V.jtx - V.jx) * 130 - V.jvx * 13;
        az = (V.jtz - V.jz) * 130 - V.jvz * 13;
        V.jvx += ax * q;
        V.jvz += az * q;
        V.jx += V.jvx * q;
        V.jz += V.jvz * q;
      }
      V.jy += ((V.jty || 0) - V.jy) * Math.min(1, dt * 7);
      const c = Math.cos(e.ryaw),
        n = Math.sin(e.ryaw),
        k = Math.min(1, dt * 16);
      V.p += (clamp(0.16 + V.v * 0.16 + (ax * n + az * c) * 0.034, -0.6, 0.8) - V.p) * k;
      V.r += (clamp(-(ax * c - az * n) * 0.036 - V.yr * 0.4, -0.75, 0.75) - V.r) * k;
      V.spin += dt * 38;
      return;
    }
    const heli = type === 'heli' || type === 'boss_heli',
      big = e.E.boss ? 0.6 : 1,
      pT = heli ? 0.02 + V.v * 0.24 * big : V.v * 0.03,
      w = 3.4 * big;
    V.pv += dv * (heli ? 0.9 : 0.35);
    V.pv += (w * w * (pT + Math.sin(t * 0.7 + sd * 11) * 0.018 - V.p) - 2 * 0.42 * w * V.pv) * dt;
    V.rv += (w * w * (clamp(-V.yr * (heli ? 0.9 : 1.6), -0.5, 0.5) + Math.sin(t * 0.9 + sd * 7) * 0.05 - V.r) - 2 * 0.5 * w * V.rv) * dt;
    V.p += V.pv * dt;
    V.r += V.rv * dt;
    V.jy = heli ? Math.sin(t * 1.3 + sd * 5) * 0.03 : 0;
    V.spin += dt * (type === 'boss_heli' ? 17 : heli ? 23 : 34);
  }
  /** pointage des tourelles vers la tour la plus proche, avec inertie */
  point(e, V, x, z, dt, fr) {
    const A = GUNS[e.type];
    if (e.aimX !== undefined && (V.ax !== e.aimX || V.az !== e.aimZ)) {
      V.ax = e.aimX;
      V.az = e.aimZ;
      V.aim = 1.4; // tir de neutralisation du boss : la tourelle garde sa cible
    }
    if (V.aim > 0) V.aim -= dt;
    V.scan -= dt;
    if (V.scan <= 0) {
      V.scan = R(0.3, 0.5);
      V.tg = null;
      let b = A[0].rng;
      for (const w of this.world.towers) {
        const d = Math.hypot(w.x - x, w.z - z) - (w === V.last ? 0.5 : 0); // ne change pas de cible pour un rien
        if (d < b && d > 0.3) {
          b = d;
          V.tg = w;
        }
      }
      V.last = V.tg;
    }
    const tx = V.aim > 0 ? V.ax : V.tg ? V.tg.x : null,
      tz = V.aim > 0 ? V.az : V.tg ? V.tg.z : null;
    V.err = tx === null ? 9 : Math.abs(wrap(Math.atan2(tx - x, tz - z) - e.ryaw));
    if (fr) return;
    for (const g of A) {
      if (g.turn === undefined) continue;
      const i = g.ty,
        // dans un tunnel, le canon reste dans l'axe
        to = e.hid ? 0 : tx === null ? Math.sin(this.t * 0.45 + e.seed * 20 + i) * 0.5 : Math.atan2(tx - x, tz - z) - e.ryaw,
        er = wrap(to - V.ty[i]),
        k = tx === null && !e.hid ? 0.35 : 1,
        m = g.turn * 3.2 * dt;
      V.tw[i] += clamp(clamp(er * 5, -g.turn * k, g.turn * k) - V.tw[i], -m, m);
      V.ty[i] = wrap(V.ty[i] + V.tw[i] * dt);
      if (i === 0) V.er0 = Math.abs(er);
      else V['er' + i] = Math.abs(er);
    }
  }
  /** tirs visuels vers la tour visée */
  guns(e, V, s, x, z, dt) {
    const A = GUNS[e.type],
      F = this.fx;
    for (let i = 0; i < A.length; i++) {
      const g = A[i];
      V.cd[i] -= dt;
      const w = V.tg;
      if (V.cd[i] > 0 || !w || e.s < 0.4) continue;
      const err = g.fix ? V.err : ((g.ty ? V['er' + g.ty] : V.er0) ?? 9);
      if (err > (g.fix || 0.07)) continue;
      const n = g.mz[V.mz++ % g.mz.length],
        p = s.point(n, v3);
      if (!p) continue;
      const first = !V.go || !V.go[i];
      (V.go = V.go || [])[i] = true;
      if (--V.left[i] <= 0) {
        V.left[i] = Math.round(R(g.n[0], g.n[1]));
        V.cd[i] = R(g.wait[0], g.wait[1]);
        V.go[i] = false;
      } else V.cd[i] = g.gap;
      if (this.shots < 1) continue;
      this.shots--;
      const c = g.k === 'cannon',
        sp = c ? 0.12 : 0.3,
        px = p.x,
        py = p.y,
        pz = p.z,
        tx = w.x + R(-sp, sp),
        tz = w.z + R(-sp, sp),
        ty = this.h(w.x, w.z) + R(0.15, 0.6),
        L = Math.hypot(tx - px, tz - pz);
      F.enemyShot(px, py, pz, tx, ty, tz, g.k);
      if (first || c) this.sound(px, pz, c ? 'enemy_cannon' : 'enemy_mg', c ? 0.8 : 0.45);
      this.q.push({ t: L / 26, x: tx, y: ty, z: tz, c });
      if (c) {
        const a = Math.atan2(tx - px, tz - pz),
          dx = Math.sin(a),
          dz = Math.cos(a);
        for (let j = many(5 * F.k); j > 0; j--)
          this.smoke(px + dx * 0.1, py, pz + dz * 0.1, dx * R(0.4, 1.8), R(0, 0.25), dz * R(0.4, 1.8), 0.07, 0.34, 0.9, 0.62, 0.5, 2.6);
        this.puffs(px, this.h(px, pz) + 0.04, pz, 0.3, many(4 * F.k));
        F.light && F.light(px, py + 0.2, pz, 9, [1, 0.6, 0.25], 3.2, 0.16);
        if (n === 'muzzle1') V.rec2 = g.rec;
        else V.rec = g.rec;
      } else if (g.rec) V.rec = g.rec;
      if (g.kick) {
        // recul de caisse selon l'axe du tube
        const a = V.ty[g.ty || 0],
          k = (RIDE[e.type] || RIDE.boss).soft * g.kick;
        V.pv -= Math.cos(a) * k * 0.85;
        V.rv += Math.sin(a) * k * 0.95;
        V.hv -= k * 0.12;
      }
    }
  }
  /** poussière (deux filets derrière les roues) et traces au sol */
  wake(e, V, s, gy, x, z, dt) {
    const T = s.tread,
      K = RIDE[e.type] || RIDE.boss,
      F = this.fx;
    if (!T) return;
    const k = s.scale,
      dx = Math.sin(e.ryaw),
      dz = Math.cos(e.ryaw),
      ox = T.x * k;
    if (V.v > 0.06) {
      const wet = V.wet,
        c = wet ? FOAM : this.dustCol(),
        f = Math.min(1.35, V.v * 1.9) * K.dust * (V.deck ? 0.3 : 1);
      for (let i = many(dt * 17 * F.k * Math.min(1.4, f)); i > 0; i--) {
        const d = Math.random() < 0.5 ? -1 : 1,
          bz = (Math.random() < 0.84 ? T.z0 : T.z1 * R(-0.4, 1)) * k - 0.08,
          px = x + dx * bz + dz * ox * d,
          pz = z + dz * bz - dx * ox * d,
          u = R(0.8, 1.25);
        this.smoke(
          px,
          wet ? 0.05 : gy + 0.05,
          pz,
          -dx * 0.2 * V.v + dz * d * R(0, 0.16),
          wet ? 0.03 : R(0.1, 0.3) * (0.6 + f * 0.4),
          -dz * 0.2 * V.v - dx * d * R(0, 0.16),
          0.06 * u,
          (0.17 + 0.2 * f) * u,
          0.9 + 0.4 * f,
          c,
          wet ? 0.42 : 0.34 + 0.1 * f,
          1.1,
          wet ? 0 : 0.35,
          wet ? 1 : 0
        );
      }
    }
    if (V.tx === undefined || Math.hypot(x - V.tx, z - V.tz) > 0.27) {
      const hw = (T.x + T.w / 2) * k,
        inner = clamp((T.x - T.w / 2) / (T.x + T.w / 2), 0, 0.95);
      V.wet = this.wet(x, z);
      V.deck = this.deck(x, z) !== null;
      if (V.wet || V.deck) {
        // pas d'empreinte dans l'eau (débarquement : gerbes et sillage) ni sur un plancher
        V.tx = x;
        V.tz = z;
        V.tdx = dx;
        V.tdz = dz;
        V.wet && F.shock && F.shock(x, 0, z, T.x * k * R(4, 6), 1, 0.35, [0.6, 0.7, 0.74]);
      } else this.trails.add(V, x, z, dx, dz, hw, inner, T.k, (T.k ? 0.22 : 0.3) * k, T.k ? 0.5 : 0.72, this.t);
    }
  }
  /** souffle du rotor au sol : poussière ou embruns qui s'écartent */
  wash(x, z, y, r, dt) {
    const F = this.fx;
    // sur l'eau : rides qui s'élargissent sous l'appareil
    if (F.shock && Math.random() < dt * 5 && this.wet(x, z))
      F.shock(x, Math.max(this.h(x, z), -0.05) + 0.03, z, r * R(2.2, 3.4), 0.8, 0.3, [0.55, 0.66, 0.7]);
    for (let i = many(dt * 36 * F.k); i > 0; i--) {
      const a = R(0, 6.28),
        d = r * R(0.6, 1.5),
        px = x + Math.cos(a) * d,
        pz = z + Math.sin(a) * d,
        w = this.wet(px, pz),
        v = R(0.9, 1.7) * (w ? 1.3 : 0.7 + r * 0.5);
      this.smoke(
        px,
        w ? Math.max(this.h(px, pz), -0.05) + 0.03 : this.h(px, pz, y) + 0.09,
        pz,
        Math.cos(a + 0.5) * v,
        w ? R(0.02, 0.12) : R(0.05, 0.25),
        Math.sin(a + 0.5) * v,
        w ? 0.14 : 0.1,
        0.4 + r * 0.42,
        1,
        w ? MIST : this.dustCol(),
        w ? 0.24 : 0.36,
        1.5,
        0,
        1
      );
    }
  }
  flares(x, y, z, e, n) {
    const F = this.fx;
    for (let i = 0; i < n; i++) {
      const d = i % 2 ? 1 : -1,
        s = R(0.9, 1.9),
        q = F.glow.add({
          x,
          y: y - 0.05,
          z,
          vx: e.dz * d * s - e.dx * 0.5 + R(-0.3, 0.3),
          vy: R(0.1, 1.1),
          vz: -e.dx * d * s - e.dz * 0.5 + R(-0.3, 0.3),
          grav: 1.7,
          drag: 0.7,
          life: R(1, 1.5),
          s0: 0.11,
          s1: 0.07,
          r: 5.4,
          g: 3.4,
          b: 1.8,
          fout: 0.25
        });
      if (q) this.bits.push(q);
    }
    if (this.bits.length > 60) this.bits.splice(0, this.bits.length - 60);
  }

  // ------------------------------------------------ destruction
  /** pièces projetées autour d'un point ; dir : sens du coup ; n : nombre ; f : force */
  burst(w, x, y, z, n, f, dx = 0, dz = 0, kinds) {
    const c = w.tint,
      k = w.s.scale,
      K = kinds || (w.s.belts.length ? [D_PLATE, D_LINKS, D_CHUNK, D_BEAM, D_PANEL] : [D_PLATE, D_PANEL, D_CHUNK, D_BEAM]);
    for (let i = many(n * (0.35 + 0.65 * this.fx.k)); i > 0; i--) {
      const kind = K[(Math.random() * K.length) | 0],
        a = R(0, 6.28),
        v = R(0.5, 2.3) * f,
        u = R(0.45, 0.8) * R(0.7, 1),
        h = R(0.16, 0.8);
      this.shards.add(
        kind,
        x + R(-0.15, 0.15),
        y + R(0, 0.15),
        z + R(-0.15, 0.15),
        Math.cos(a) * v + dx * 1.5 * f,
        R(1.4, 4) * Math.sqrt(f),
        Math.sin(a) * v + dz * 1.5 * f,
        u * k * (w.big ? 1.5 : w.E.r < 0.3 ? 0.5 : 1.15),
        [c[0] * h, c[1] * h, c[2] * h],
        Math.random() < 0.45 ? R(0.5, 1.4) : 0
      );
    }
  }
  /** détache une pièce du modèle (tourelle, rotor, antenne) qui devient un corps libre */
  tear(w, k, vx, vy, vz, spin) {
    if (k < 0 || w.over[k] || (w.hide >> k) & 1) return null;
    this.fill(w);
    w.s.pose(w.root, this.D);
    const r = w.s.rigs[k],
      b = (r && r.box) || { x0: -0.4, x1: 0.4, y0: -0.2, y1: 0.4, z0: -0.4, z1: 0.6 },
      p = corners(b),
      mz = w.s.asm.pts.muzzle0;
    if (mz && mz.part === k && mz.pos.z > b.z1) p.push(mz.pos.clone());
    const o = new Rigid(w.s.wm[k], w.s.scale, new V3((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, (b.z0 + b.z1) / 2), p);
    o.v.set(vx, vy, vz);
    const a = R(0, 6.28);
    o.w.set(Math.cos(a) * spin, R(-2, 2), Math.sin(a) * spin);
    o.fire = R(1.2, 2.4);
    w.over[k] = o.m;
    w.free.push(o);
    return o;
  }
  kill(e, ev) {
    const s = this.sets[e.type];
    if (!s) return;
    if (e.hid) return this.muffled(e);
    const F = this.fx,
      E = e.E,
      x = e.rx ?? e.x,
      z = e.rz ?? e.z,
      y = e.ry ?? this.h(x, z),
      V = e.vh || this.state(e, s, x, z),
      u = s.mat.userData.u,
      amt = u ? u.uTintAmt.value * 0.6 : 0,
      tc = u ? u.uTint.value : C.set(0.3, 0.3, 0.3),
      W = ev.w || '',
      dt = ev.dt || 'he',
      near = ev.near ?? 0.5,
      pow = Math.min(3, ev.pow ?? 0.5),
      big = /cannon|rail|missile|javelin|mortar|mlrs|mine|strike|cruise|a10|ac130|drone/.test(W) || dt === 'he',
      force = big ? clamp(0.6 + 0.35 * near + 0.2 * pow, 0.6, 1.5) * (/strike|cruise|ac130|mlrs/.test(W) ? 1.25 : 1) : 0.35 + 0.1 * pow;
    const dx = ev.dx ?? 0,
      dz = ev.dz ?? 0;
    const w = {
      e,
      s,
      V,
      E,
      big: E.boss,
      x,
      y,
      z,
      yaw: e.ryaw ?? 0,
      t: 0,
      T: (E.boss ? 25 : R(15, 23)) * (0.55 + 0.45 * F.k),
      root: new M4(),
      mode: E.fly ? 'air' : 'slide',
      v: e.v || V.v || 0,
      yv: 0,
      vx: 0,
      vz: 0,
      vy: 0,
      pitch: V.p,
      roll: V.r,
      p: V.p,
      pv: V.pv,
      r: V.r,
      rv: V.rv,
      h: V.h,
      hv: V.hv,
      sag: 0,
      sagr: 0,
      soot: 0.35,
      heat: 1,
      lost: 0,
      crumple: 0,
      jet: 0,
      hide: 0,
      over: {},
      free: [],
      q: [],
      rpm: E.fly ? 1 : 0,
      spin: V.spin,
      hatch: s.hatch,
      tint: [0.085 + tc.r * 0.3 * amt, 0.088 + tc.g * 0.3 * amt, 0.092 + tc.b * 0.3 * amt]
    };
    if (e.vis === false && !(e.reveal > 0)) w.soot = 0.6;
    this.rootFor(e.type, x, y, z, w.yaw, E.fly ? w.pitch : V.sp, E.fly ? w.roll : V.sr, w.root);
    this.wrecks.push(w);
    const cy = y + s.hull.y1 * s.scale * 0.6;
    // secousse de la caisse sous le coup
    const lx = Math.cos(w.yaw) * dx - Math.sin(w.yaw) * dz,
      lz = Math.sin(w.yaw) * dx + Math.cos(w.yaw) * dz;
    w.pv += lz * force * 1.3;
    w.rv -= lx * force * 1.5;
    if (E.fly) this.killAir(w, ev, big, force, dx, dz);
    else if (E.boss) this.killBoss(w);
    else {
      const heavy = E.cls === 'heavy' || e.type === 'repair';
      if (big) {
        // une auto ou un blindé léger est soulevé par l'explosion ; un char encaisse et saute par ses munitions
        const flip = heavy ? 0 : e.type === 'jeep' ? 0.92 : 0.62;
        if (Math.random() < flip * Math.min(1, force)) this.flip(w, dx, dz, force * (e.type === 'jeep' ? 1.15 : 0.82), dt === 'ap' ? 0.8 : 1);
        this.burst(w, x, cy, z, heavy ? 6 : 9, 0.75 + force * 0.5, dx, dz);
        this.sparks(x, cy, z, 16, 3 * force, 0.06);
        if (heavy) {
          if (Math.random() < 0.72) {
            const d = dt === 'he' || Math.random() < 0.4 ? R(0.04, 0.16) : R(0.55, 1);
            if (d > 0.3) w.q.push([0.05, 'jets', d]);
            w.q.push([d, 'toss']);
            w.q.push([d + R(0.5, 1), 'det'], [d + R(1.2, 2.4), 'det'], [d + R(2.6, 4.5), 'det']);
          } else w.q.push([0.1, 'jets', 1.6], [R(0.7, 1), 'blast'], [R(1.6, 2.6), 'det'], [R(3, 4.5), 'det']);
        } else {
          w.q.push([R(0.05, 0.2), 'fuel'], [R(1, 2), 'det'], [R(2.2, 4), 'det']);
          if (s.tur >= 0 && Math.random() < 0.8) w.q.push([R(0.02, 0.1), 'gun']);
        }
      } else if (heavy) {
        w.v *= 0.85;
        w.q.push([R(0.35, 0.7), 'jets', 1.1], [R(1.35, 1.9), Math.random() < 0.55 ? 'toss' : 'blast'], [R(2.4, 3.2), 'det'], [R(3.6, 5), 'det']);
      } else {
        // criblé de balles : pneus éclatés, embardée, puis le réservoir prend feu
        w.lost = /minigun|gatling|mg|sniper|a10/.test(W) && Math.random() < 0.6 ? 0.2 : 0;
        w.yv = R(0.5, 1.6) * (Math.random() < 0.5 ? -1 : 1);
        if (e.type === 'jeep' && w.v > 0.6 && Math.random() < 0.4) w.q.push([R(0.25, 0.5), 'roll']);
        this.sparks(x, cy, z, dt === 'fire' ? 4 : 18, 2.2, 0.05);
        this.burst(w, x, cy, z, 3, 0.55, dx, dz);
        if (w.lost) this.wheel(w, 1);
        w.q.push([R(0.75, 1.3), 'fuel'], [R(1.8, 3.4), 'det']);
      }
    }
    if (this.solo) {
      // le coup fatal : gros calibre = déflagration, balles = étincelles et départ de feu, laser et IEM = arcs
      const s = E.fly ? 0.35 + E.r * 0.8 : 0.45 + E.r * 1.25,
        f = E.boss ? 1.25 : big ? 0.7 + 0.4 * Math.min(1.25, force) : dt === 'fire' ? 0.35 : 0.5;
      this.boom(x, E.fly ? y : cy - 0.1, z, s * f, E.fly, big ? undefined : 'fuel');
      if (F.light && !E.fly) F.light(x, y + 0.8, z, 26 * s * f, [1, 0.55, 0.2], 7 * s, 0.5);
      if (dt === 'energy') this.sparks(x, cy, z, 14, 2, 0.05, [1.6, 3.2, 7]);
    }
    w.q.sort((a, b) => a[0] - b[0]);
    // l'épave finit sur un bas-côté plutôt qu'au milieu de la route
    const lat = e.dx * dz - e.dz * dx;
    w.side = Math.abs(lat) > 0.35 ? Math.sign(lat) : e.lat >= 0 ? 1 : -1;
    const max = Math.round(8 + 15 * F.k);
    let n = this.wrecks.length - max;
    for (const o of this.wrecks) if (n-- > 0) o.T = Math.min(o.T, Math.max(o.t, 2.5));
  }
  /** véhicule détruit dans un tunnel : rien à voir, sinon le souffle qui ressort par la bouche la plus proche */
  muffled(e) {
    let b = null,
      d = 1e9;
    for (const t of (this.world && this.world.map.tunnels) || [])
      for (const o of t.ends) {
        const l = Math.hypot(o.x - e.x, o.z - e.z);
        if (l < d) {
          d = l;
          b = o;
        }
      }
    if (!b) return;
    const y = this.h(b.x, b.z);
    for (let i = many(16 * this.fx.k); i > 0; i--) {
      const v = R(0.5, 2.4),
        s = R(-0.35, 0.35);
      this.smoke(b.x - b.dz * s, y + R(0.15, 0.7), b.z + b.dx * s, b.dx * v, R(0.1, 0.5), b.dz * v, 0.2, R(0.6, 1), 2.2, R(0.1, 0.24), 0.6, 1.4);
    }
    for (let i = many(5 * this.fx.k); i > 0; i--)
      this.flame(b.x + R(-0.2, 0.2), y + R(0.1, 0.5), b.z + R(-0.2, 0.2), R(0.25, 0.45), 0.45, b.dx * R(0.8, 2), 0.3, b.dz * R(0.8, 2));
  }
  killAir(w, ev, big, force, dx, dz) {
    const { x, y, z, E, s, e } = w,
      F = this.fx,
      P = s.asm.parts,
      ix = f => P.findIndex(p => p.kind === f);
    w.vx = e.dx * w.v;
    w.vz = e.dz * w.v;
    w.soot = 0.5;
    w.heat = 0.6;
    if (e.type === 'drone') {
      // boule de feu et débris
      this.burst(w, x, y, z, 5, 0.75, dx * 0.7, dz * 0.7, [D_BEAM, D_BEAM, D_CHUNK, D_PLATE]);
      this.sparks(x, y, z, 10, 2.2, 0.05);
      for (let i = many(5 * F.k); i > 0; i--) this.flame(x + R(-0.1, 0.1), y, z + R(-0.1, 0.1), R(0.2, 0.36), 0.45, R(-0.4, 0.4), 0.3, R(-0.4, 0.4));
      if (big && force > 1) w.end = true;
      else this.tumble(w, dx * force * 1.2 + w.vx * 0.7, R(0.2, 1), dz * force * 1.2 + w.vz * 0.7, R(6, 13));
      return;
    }
    const heli = ix(T_SPIN) >= 0;
    if (E.boss) {
      w.sink = 0.5; // vitesse de chute, augmentée étape par étape
      w.q.push([0.15, 'det'], [0.45, 'det'], [0.75, 'fail'], [0.8, 'blast'], [1.15, 'det'], [1.5, 'blast'], [1.85, 'det'], [2.2, 'det']);
      w.spinT = heli ? 2.1 : 0.7;
      w.down = heli ? 0.55 : 0.8;
      return;
    }
    this.burst(w, x, y, z, big ? 9 : 5, 0.8 * force + 0.3, dx, dz);
    if (heli && !(big && (ev.pow > 1.3 || force > 1.35))) {
      // rotor de queue perdu : vrille jusqu'au sol
      const k = ix(T_TAIL);
      if (k >= 0) this.tear(w, k, -e.dx * 1.2 + R(-0.8, 0.8), R(1, 2.2), -e.dz * 1.2 + R(-0.8, 0.8), R(12, 20));
      w.spinT = R(6, 8) * (Math.random() < 0.5 ? -1 : 1);
      w.down = R(1.5, 2.1);
      w.q.push([R(0.4, 0.7), 'det']);
    } else {
      if (heli) this.blades(w);
      w.hide |= P.reduce((m, p, i) => m | (p.kind && p.kind <= T_PROP ? 1 << i : 0), 0);
      this.boom(x, y, z, 0.7 + E.r, true);
      w.air2 = true;
      this.tumble(w, w.vx * 1.4 + dx * force * 0.7, heli ? 0.4 : 0.7, w.vz * 1.4 + dz * force * 0.7, heli ? R(2, 4) : R(4, 7));
    }
  }
  killBoss(w) {
    const { s, e } = w,
      P = s.asm.parts;
    // détonations par étapes, de plus en plus fortes, puis tout saute
    let t = 0.3;
    for (let i = 0; i < 8; i++) {
      w.q.push([t, i % 3 === 2 ? 'blast' : 'det']);
      t += R(0.2, 0.36);
    }
    w.q.push([0.5, 'jets', 2.2]);
    if (e.type === 'boss_train')
      w.q.push([1.1, 'part', P.findIndex(p => p.name === 'turret3')], [1.7, 'part', P.findIndex(p => p.name === 'turret2')]);
    if (e.type === 'boss_launcher') w.q.push([1.5, 'part', P.findIndex(p => p.name === 'missile')]);
    w.q.push([2.75, 'final'], [3.4, 'det'], [4.2, 'blast'], [5.4, 'det'], [7, 'det']);
    w.v *= 0.6;
  }
  /** passe l'épave en corps rigide */
  tumble(w, vx, vy, vz, spin, ax, az) {
    const b = w.s.hull,
      o = new Rigid(w.root, w.s.scale, new V3(0, (b.y0 + b.y1) / 2, (b.z0 + b.z1) / 2), corners(b));
    o.v.set(vx, vy, vz);
    const a = R(0, 6.28);
    if (ax === undefined) o.w.set(Math.cos(a) * spin, R(-0.4, 0.4) * spin, Math.sin(a) * spin);
    else o.w.set(ax * spin, R(-1.4, 1.4), az * spin);
    w.body = o;
    w.mode = 'rigid';
  }
  flip(w, dx, dz, f, k) {
    // bascule dans le sens du coup : axe horizontal perpendiculaire
    w.v *= 0.5;
    this.tumble(w, dx * 1.15 * f + w.e.dx * w.v, R(1.9, 2.6) * f * k, dz * 1.15 * f + w.e.dz * w.v, R(3.6, 5.6) * f, dz, -dx);
    w.lost = 0.25;
    this.wheel(w, 1 + (Math.random() < 0.6 ? 1 : 0));
  }
  wheel(w, n) {
    const s = w.s;
    if (!s.wheels.length || s.belts.length) return;
    for (let i = 0; i < n; i++) {
      const q = s.wheels[(Math.random() * s.wheels.length) | 0];
      a3.set(q.x, q.y, q.z).applyMatrix4(w.root);
      const d = Math.sign(q.x),
        rx = Math.cos(w.yaw) * d,
        rz = -Math.sin(w.yaw) * d;
      const o = this.shards.add(
        D_WHEEL,
        a3.x,
        a3.y + 0.05,
        a3.z,
        rx * R(0.8, 2) + R(-0.6, 0.6),
        R(1.8, 3.6),
        rz * R(0.8, 2) + R(-0.6, 0.6),
        s.wr * s.scale,
        [0.6, 0.6, 0.62],
        Math.random() < 0.5 ? 1.2 : 0,
        13
      );
      o.w = R(10, 20);
    }
  }
  blades(w) {
    const P = w.s.asm.parts;
    P.forEach((p, k) => {
      if (p.kind !== T_SPIN || (w.hide >> k) & 1) return;
      w.hide |= 1 << k;
      const r = p.disc.r * w.s.scale;
      a3.setFromMatrixPosition(p.world).applyMatrix4(w.root);
      const o = { x: a3.x, y: a3.y, z: a3.z };
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * 6.28 + R(0, 0.6),
          v = R(2, 4.2);
        const q = this.shards.add(
          D_BLADE,
          o.x + Math.cos(a) * r * 0.5,
          o.y,
          o.z + Math.sin(a) * r * 0.5,
          -Math.sin(a) * v + Math.cos(a) * 0.8,
          R(0.8, 2.6),
          Math.cos(a) * v + Math.sin(a) * 0.8,
          r * R(0.3, 0.52),
          [1, 1, 1],
          0,
          12
        );
        q.q.setFromAxisAngle(b3.set(0, 1, 0), -a);
        q.ax.set(R(-0.3, 0.3), 1, R(-0.3, 0.3)).normalize();
        q.w = R(12, 22);
      }
    });
  }
  /** kind : 'he' (brisant) ou 'fuel' (boule de feu grasse) ; sub : détonation secondaire, sans nouveau cratère. La fumée durable vient de l'épave. */
  boom(x, y, z, s, air = false, kind = undefined, sub = false) {
    kind = kind || (Math.random() < (s > 0.6 ? 0.55 : 0.3) ? 'fuel' : 'he');
    // la boule de feu part de la caisse et non du sol, qui la couperait net
    this.fx.explosion(x, kind === 'fuel' ? y + 0.26 * s : y, z, s, { air: air || this.deck(x, z) !== null, kind, nodec: sub, col: 0 });
  }
  /** une étape de la destruction */
  stage(w, k, a) {
    const s = w.s,
      F = this.fx,
      E = w.E,
      b = s.hull,
      pt = (fx, fy, fz) =>
        a3.set(b.x0 + (b.x1 - b.x0) * fx, b.y0 + (b.y1 - b.y0) * fy, b.z0 + (b.z1 - b.z0) * fz).applyMatrix4(w.body ? w.body.m : w.root);
    if (k === 'jets') {
      w.jet = Math.max(w.jet, a);
      return;
    }
    if (k === 'part' && a < 0) k = 'blast'; // modèle de remplacement : pièce absente
    if (k === 'gun' || k === 'toss' || k === 'part' || k === 'final') {
      const p = k === 'part' ? a : s.tur;
      a3.copy(s.hatch).applyMatrix4(w.body ? w.body.m : w.root);
      const { x, y, z } = a3;
      if (k === 'gun') {
        this.tear(w, p, R(-1, 1), R(2.2, 3.4), R(-1, 1), R(5, 10));
        return;
      }
      if (k === 'part') {
        a3.setFromMatrixPosition(s.asm.parts[p].world).applyMatrix4(w.root);
        this.boom(a3.x, a3.y, a3.z, 0.9, false, 'he', true);
        this.tear(w, p, R(-1.2, 1.2), R(2.4, 3.4), R(-1.2, 1.2), R(2.5, 5));
        return;
      }
      const f = k === 'final' ? 1.15 : 1;
      if (k === 'final' && F.mushroom) F.mushroom(x, z, 1.7);
      else this.boom(x, y - 0.05, z, k === 'final' ? 2.2 : 0.8 + E.r * 0.55);
      F.light && F.light(x, y + 0.9, z, k === 'final' ? 60 : 26, [1, 0.55, 0.2], k === 'final' ? 14 : 7, 0.55);
      this.tear(w, p, R(-1, 1) * f, R(3.5, 4.9) * f, R(-1, 1) * f, k === 'final' ? R(2.5, 4) : R(3.5, 7.5));
      this.burst(w, x, y, z, k === 'final' ? 22 : 7, k === 'final' ? 1.5 : 1.05);
      this.sparks(x, y, z, k === 'final' ? 40 : 22, 3.6, 0.07);
      w.jet = Math.max(w.jet, k === 'final' ? 2.6 : R(1.2, 2.2));
      w.crumple = Math.max(w.crumple, k === 'final' ? 0.09 : 0.05);
      w.pv += R(-1, 1);
      w.hv -= 1.4;
      w.sagr = R(-0.07, 0.07);
      w.sag = R(-0.05, 0.05);
      w.soot = Math.max(w.soot, 0.8);
      w.heat = 1;
      this.sound(x, z, k === 'final' ? 'explosion_big' : 'explosion2', 0.8);
      if (k === 'final') this.onCrash && this.onCrash(w);
      return;
    }
    if (k === 'fail') {
      // boss aérien : perte de portance
      w.sink = 1.6;
      return;
    }
    if (k === 'roll') {
      const d = w.yv > 0 ? -1 : 1; // tonneau vers l'extérieur du virage
      a3.set(Math.cos(w.yaw) * d, 0, -Math.sin(w.yaw) * d);
      const ax = -Math.sin(w.yaw) * d,
        az = -Math.cos(w.yaw) * d;
      this.tumble(w, w.e.dx * w.v * 1.1 + a3.x * 0.5, R(1, 1.6), w.e.dz * w.v * 1.1 + a3.z * 0.5, R(4, 6), ax, az);
      return;
    }
    if (k === 'fuel') {
      // réservoir : boule de feu orange, la caisse sursaute
      pt(0.5, 0.6, R(0.15, 0.6));
      const { x, y, z } = a3;
      if (w.t > 0.5) {
        this.boom(x, y, z, 0.55 + E.r * 0.7, false, 'fuel');
        this.sound(x, z, 'explosion1', 0.7);
        w.hv += 2.4;
        w.pv += R(-1.4, 1.4);
        w.rv += R(-1.4, 1.4);
        this.burst(w, x, y, z, 6, 0.9);
        this.wheel(w, 1);
        w.lost = Math.max(w.lost, 0.25);
        if (w.body) w.body.v.y += 0.8;
      }
      for (let i = many(9 * F.k); i > 0; i--)
        this.flame(x + R(-0.2, 0.2), y, z + R(-0.2, 0.2), R(0.25, 0.5), 0.7, R(-0.5, 0.5), R(0.6, 1.6), R(-0.5, 0.5));
      w.crumple = Math.max(w.crumple, 0.045);
      w.soot = Math.max(w.soot, 0.75);
      w.sagr = R(-0.08, 0.08);
      w.sag = R(-0.05, 0.08);
      return;
    }
    // munitions qui cuisent : détonations secondaires
    pt(R(0.15, 0.85), R(0.5, 1), R(0.1, 0.9));
    const { x, y, z } = a3,
      air = w.mode === 'air',
      f = (k === 'blast' ? 0.75 : 0.42) + E.r * (w.big ? 0.75 : 0.35);
    this.boom(x, y, z, f, air || y - this.h(x, z) > 0.8, k === 'blast' ? undefined : 'he', k !== 'blast');
    this.sparks(x, y, z, k === 'blast' ? 22 : 12, 3.2, 0.055);
    if (k === 'blast' || w.big) this.burst(w, x, y, z, w.big ? 6 : 5, w.big ? 1.15 : 0.9);
    if (k === 'blast') {
      w.crumple = Math.max(w.crumple, 0.045);
      w.jet = Math.max(w.jet, 0.8);
      w.sagr = R(-0.07, 0.07);
      w.sag = R(-0.05, 0.05);
    }
    w.hv += R(0.4, 1.2);
    w.pv += R(-0.5, 0.5);
    w.rv += R(-0.6, 0.6);
    w.soot = Math.max(w.soot, 0.6);
    this.sound(x, z, w.big ? 'explosion2' : 'explosion1', k === 'blast' ? 0.8 : 0.5);
  }
  /** remplit la pose commune d'après l'état de l'épave */
  fill(w) {
    const D = this.D,
      V = w.V;
    D.ty0 = V.ty[0];
    D.ty1 = V.ty[1];
    D.ty2 = V.ty[2];
    D.spin = w.spin;
    D.rpm = w.rpm;
    D.dish = V.dish || 0;
    D.rec = D.rec2 = 0;
    D.lift = w.e.type === 'boss_launcher' ? Math.max(1e-4, (V.lift || 0) * 0.85) : 0;
    D.dist = V.dist;
    D.steer = V.steer;
    const g = w.mode === 'slide';
    D.pitch = g ? w.p : 0;
    D.roll = g ? w.r : 0;
    D.heave = g ? w.h : 0;
    D.soot = w.soot;
    D.heat = w.heat;
    D.seed = w.e.seed;
    D.lost = w.lost;
    D.crumple = w.crumple;
    D.r = D.g = D.b = 1;
    D.dead = true;
    D.over = w.over;
    D.hide = w.hide;
  }
  crash(w) {
    const { E, x, z, s } = w,
      g = this.h(x, z, w.y),
      wet = this.wet(x, z),
      small = E.r < 0.3;
    if (small) {
      this.boom(x, g, z, 0.36);
      this.burst(w, x, g + 0.05, z, 3, 0.6, 0, 0, [D_BEAM, D_CHUNK]);
      this.sound(x, z, 'explosion1', 0.4);
      w.end = true;
      return;
    }
    this.boom(x, g, z, 0.55 + E.r * (w.big ? 2 : 1.25));
    this.fx.light && this.fx.light(x, g + 0.9, z, w.big ? 50 : 24, [1, 0.55, 0.2], w.big ? 12 : 7, 0.5);
    this.blades(w);
    s.asm.parts.forEach((p, k) => {
      if ((p.kind === T_PROP || p.kind === T_TAIL) && !w.over[k]) w.hide |= 1 << k;
      if (p.kind === T_TUR) this.tear(w, k, R(-1.5, 1.5), R(1.5, 2.6), R(-1.5, 1.5), R(4, 8));
    });
    this.burst(w, x, g + 0.15, z, w.big ? 24 : 11, w.big ? 1.4 : 1.05);
    this.sparks(x, g + 0.1, z, 24, 3.4, 0.06);
    if (wet)
      for (let i = 0; i < 12; i++) this.smoke(x, g + 0.4, z, R(-0.8, 0.8), R(1.4, 2.8), R(-0.8, 0.8), 0.15, 0.7, 1.1, [0.78, 0.85, 0.88], 0.6, 1.4);
    w.crumple = 0.07;
    w.soot = 0.85;
    w.heat = 1;
    w.jet = w.big ? 1.6 : 0.6;
    w.t = 0;
    w.q = w.big
      ? [
          [0.35, 'blast'],
          [0.8, 'blast'],
          [1.4, 'det'],
          [2.4, 'blast'],
          [4, 'det']
        ]
      : [
          [R(0.7, 1.4), 'blast'],
          [R(2, 3.4), 'det']
        ];
    this.onCrash && this.onCrash(w);
  }

  // ------------------------------------------------ boucle des épaves
  step(dt) {
    this.t += dt;
    const F = this.fx,
      t = this.t,
      B = this.wrecks.length;
    this.shots = Math.min(20, this.shots + dt * 60 * F.k);
    if (dt > 0) {
      // impacts des tirs ennemis sur les tours
      let n = 0;
      for (const i of this.q) {
        i.t -= dt;
        if (i.t > 0) this.q[n++] = i;
        else {
          F.hit(i.x, i.y, i.z, true);
          if (i.c) {
            this.sparks(i.x, i.y, i.z, 9, 2.2, 0.05);
            for (let j = many(4 * F.k); j > 0; j--) this.smoke(i.x, i.y, i.z, R(-0.5, 0.5), R(0.2, 0.7), R(-0.5, 0.5), 0.1, 0.42, 0.9, 0.3, 0.55);
            F.glow.add({ x: i.x, y: i.y, z: i.z, s0: 0.55, s1: 0.3, life: 0.1, r: 3.4, g: 1.9, b: 0.8, fout: 0.8 });
          }
        }
      }
      this.q.length = n;
      n = 0;
      for (const p of this.bits) {
        if (!(p.t < p.life)) continue;
        this.bits[n++] = p;
        if (Math.random() < dt * 24 * F.k) this.smoke(p.x, p.y, p.z, 0, 0.05, 0, 0.04, 0.17, 1, 0.85, 0.5);
      }
      this.bits.length = n;
    }
    for (const w of this.wrecks) if (!w.end) this.wreck(w, dt, B);
    if (this.wrecks.some(w => w.end)) this.wrecks = this.wrecks.filter(w => !w.end);
    this.shards.step(dt, this);
    const c = F.dustC;
    if (c) this.trails.m.uniforms.col.value.set(c[0] * 0.17, c[1] * 0.15, c[2] * 0.14);
    this.trails.update(t, dt);
    if (this.sm) this.sm.update(dt);
  }
  wreck(w, dt, B) {
    const F = this.fx,
      { E, s, e } = w,
      V = w.V,
      k = s.scale;
    w.t += dt;
    while (w.q.length && w.q[0][0] <= w.t) {
      const q = w.q.shift();
      this.stage(w, q[1], q[2]);
      if (w.end) return;
    }
    let gy = this.h(w.x, w.z, w.mode === 'slide' ? undefined : w.y);
    if (w.mode === 'air') {
      if (w.gy !== undefined && gy - w.gy > 0.2 && gy - w.y > 0.1) {
        // l'appareil heurte la falaise et tombe à son pied
        w.x = w.bx;
        w.z = w.bz;
        w.vx *= -0.3;
        w.vz *= -0.3;
        gy = w.gy;
      }
      w.gy = gy;
      w.bx = w.x;
      w.bz = w.z;
    }
    let sink = Math.max(0, w.t - w.T) * 0.42;
    if (w.mode === 'air') {
      // --- chute : vrille d'hélicoptère, piqué, ou agonie d'un boss volant
      const d = E.boss ? w.sink : 1;
      w.yv += (w.spinT - w.yv) * Math.min(1, dt * (E.boss ? 0.7 : 1.7));
      w.yaw += w.yv * dt;
      w.vy = Math.max(w.vy - w.down * d * dt * 1.5, -3.2);
      w.y += w.vy * dt;
      const f = Math.exp(-dt * 0.35);
      w.vx *= f;
      w.vz *= f;
      w.x += w.vx * dt;
      w.z += w.vz * dt;
      w.pitch += ((E.boss ? 0.16 : 0.28) + Math.sin(w.t * 5) * 0.12 - w.pitch) * Math.min(1, dt * 2);
      w.roll += (Math.sin(w.t * 3.7) * 0.3 + Math.sign(w.spinT) * (E.boss ? 0.24 : 0.2) - w.roll) * Math.min(1, dt * 2.4);
      w.rpm = Math.max(0.35, w.rpm - dt * 0.35);
      w.spin += dt * 21 * w.rpm;
      w.soot = Math.min(0.72, w.soot + dt * 0.3);
      this.rootFor(e.type, w.x, w.y, w.z, w.yaw, w.pitch, w.roll, w.root);
      a3.set(0, s.hull.y1 * 0.7, s.hull.z0 * 0.72).applyMatrix4(w.root);
      const r = 0.4 + E.r;
      for (let i = many(dt * (E.boss ? 60 : 44) * F.k); i > 0; i--)
        this.smoke(a3.x, a3.y, a3.z, R(-0.12, 0.12), R(0.1, 0.4), R(-0.12, 0.12), 0.12 * r, 0.62 * r, 1.7, 0.09, 0.66);
      for (let i = many(dt * 30 * F.k); i > 0; i--) this.flame(a3.x, a3.y - 0.05, a3.z, 0.16 + E.r * 0.3, 0.4, 0, 0.3, 0);
      if (w.y + s.hull.y0 * k <= gy + 0.05) {
        // touche le sol : devient un corps rigide avec sa vitesse et sa vrille
        w.y = gy + 0.05 - s.hull.y0 * k;
        this.tumble(w, w.vx * 0.8, 0.5, w.vz * 0.8, 0);
        w.body.w.set(R(-1, 1), w.yv * 0.45, R(-1, 1));
        this.crash(w);
        w.air2 = false;
        if (w.end) return;
      }
    } else if (w.mode === 'rigid') {
      const o = w.body;
      o.hits = 0;
      o.step(dt, this.h);
      w.x = o.p.x;
      w.z = o.p.z;
      w.y = o.p.y;
      if (o.hits > 1.1 && (E.r > 0.3 || E.fly)) {
        if (w.air2) {
          w.air2 = false;
          this.crash(w);
        } else if (w.air2 === undefined && E.fly && E.r < 0.3) this.crash(w);
        else {
          this.puffs(w.x, gy + 0.05, w.z, 0.55, many(7 * F.k));
          this.sparks(w.x, gy + 0.08, w.z, 7, 1.7, 0.04);
          if (o.hits > 1.8) this.sound(w.x, w.z, 'impact_metal', 0.6);
          w.crumple = Math.max(w.crumple, 0.055);
        }
        if (w.end) return;
      }
      V.dist += V.v * 4 * dt * Math.exp(-w.t); // roues dans le vide
      w.root.copy(o.m);
      if (sink > 0) w.root.elements[13] -= sink;
      if (E.fly && !o.rest && w.t < 4) {
        const r = 0.35 + E.r;
        if (Math.random() < dt * 40 * F.k) this.smoke(w.x, w.y, w.z, 0, 0.3, 0, 0.12 * r, 0.6 * r, 1.4, 0.09, 0.62);
        // la flamme accompagne la pièce, la fumée reste derrière
        if (Math.random() < dt * 24 * F.k) this.flame(w.x, w.y - 0.04, w.z, 0.12 + E.r * 0.26, 0.3, o.v.x * 0.8, 0.2 + o.v.y * 0.8, o.v.z * 0.8);
      }
    } else {
      // --- au sol : court sur son erre, dévie vers le bas-côté, s'affaisse
      if (dt > 0) {
        w.v *= Math.exp(-dt * (w.lost || w.jet > 0 ? 2.6 : 1.9));
        if (w.v < 0.03) w.v = 0;
        const n = Math.min(1, w.v * 2);
        w.yaw += w.yv * n * dt;
        const ax = -e.dz * w.side,
          az = e.dx * w.side,
          room = this.shoulder(w, dt);
        w.x += (Math.sin(w.yaw) * w.v + ax * room) * dt;
        w.z += (Math.cos(w.yaw) * w.v + az * room) * dt;
        V.dist += (w.v * dt) / k;
        const q = 7.5,
          z = 2 * 0.3 * q,
          m = Math.ceil(dt / 0.025),
          d = dt / m;
        for (let i = 0; i < m; i++) {
          w.pv += (-q * q * (w.p - w.sag) - z * w.pv) * d;
          w.rv += (-q * q * (w.r - w.sagr) - z * w.rv) * d;
          w.hv += (-q * q * 1.6 * (w.h + (w.t > 0.4 ? 0.07 : 0)) - z * 1.4 * w.hv) * d;
          w.p = clamp(w.p + w.pv * d, -0.24, 0.24);
          w.r = clamp(w.r + w.rv * d, -0.24, 0.24);
          w.h = clamp(w.h + w.hv * d, -0.2, 0.4);
        }
        if (w.v > 0.15 && Math.random() < dt * 20 * F.k) this.puffs(w.x, gy + 0.05, w.z, 0.3, 1);
      }
      w.y = this.h(w.x, w.z);
      this.rootFor(e.type, w.x, w.y - sink, w.z, w.yaw, V.sp, V.sr, w.root);
    }
    // --- pièces arrachées
    for (const o of w.free) {
      if (sink > 0) {
        o.write();
        o.m.elements[13] -= sink;
        continue;
      }
      o.hits = 0;
      o.step(dt, this.h);
      if (o.hits > 1.2) {
        const g = this.h(o.p.x, o.p.z, o.p.y);
        this.puffs(o.p.x, g + 0.05, o.p.z, 0.45, many(6 * F.k));
        this.sparks(o.p.x, g + 0.05, o.p.z, 6, 1.6, 0.04);
        this.sound(o.p.x, o.p.z, 'impact_metal', 0.6);
      }
      if (o.fire > 0) {
        o.fire -= dt;
        if (Math.random() < dt * 24 * F.k)
          this.flame(
            o.p.x,
            o.p.y - 0.04,
            o.p.z,
            (0.13 + E.r * 0.13) * (0.5 + 0.5 * Math.min(1, o.fire)),
            0.28,
            o.v.x * 0.8,
            0.2 + o.v.y * 0.8,
            o.v.z * 0.8
          );
        if (Math.random() < dt * 34 * F.k) this.smoke(o.p.x, o.p.y, o.p.z, 0, 0.2, 0, 0.08, 0.4, 1.4, 0.09, 0.6);
      }
    }
    // --- incendie
    const life = clamp(1 - w.t / w.T, 0, 1);
    if (dt > 0) {
      if (w.mode !== 'air') w.soot = Math.min(0.97, w.soot + dt * 0.5);
      w.heat = Math.max(0, Math.min(1, life * 1.5 - 0.35)) * (0.8 + 0.2 * Math.sin(this.t * 6 + e.seed * 9));
      if (w.mode !== 'air' && !(E.fly && E.r < 0.3)) this.burn(w, dt, life, B, gy);
    }
    if (sink > (s.hull.y1 - s.hull.y0) * k + 0.25) {
      w.end = true;
      return;
    }
    this.fill(w);
    s.draw(w.root, this.D);
  }
  /** vitesse latérale d'une épave : glisse vers le bas-côté, ou poussée par un véhicule qui passe */
  shoulder(w, dt) {
    const e = w.e;
    let v = 0;
    if (w.off === undefined) w.off = e.lat * w.side;
    if (w.v > 0.05 && w.off < 0.34) v = 0.42;
    for (const o of this.live) {
      const d = Math.hypot(o.rx - w.x, o.rz - w.z),
        m = (o.E.r + w.E.r) * 0.86;
      if (d < m && w.off < (w.big ? 0.2 : 0.62)) {
        v = Math.max(v, 0.75);
        w.yaw += w.side * 0.25 * dt;
        if (Math.random() < dt * 9 * this.fx.k) this.sparks((o.rx + w.x) / 2, w.y + 0.12, (o.rz + w.z) / 2, 2, 1.2, 0.035);
      }
    }
    w.off += v * dt;
    return v;
  }
  /** jets par les trappes, foyers, colonne de fumée */
  burn(w, dt, life, B, gy) {
    const F = this.fx,
      { E, s } = w,
      m = w.root,
      r = 0.42 + E.r;
    if (w.jet > 0) {
      w.jet -= dt;
      a3.copy(w.hatch).applyMatrix4(m);
      b3.set(m.elements[4], m.elements[5], m.elements[6]).normalize();
      const u = Math.max(0.2, b3.y),
        p = 0.75 + 0.25 * Math.sin(w.t * 31);
      for (let i = many(dt * 62 * F.k); i > 0; i--) {
        const v = R(2, 3.6) * p * (0.7 + r * 0.4),
          f0 = Math.floor(R(0, 30));
        F.fire.add({
          x: a3.x + R(-0.05, 0.05),
          y: a3.y,
          z: a3.z + R(-0.05, 0.05),
          vx: b3.x * v + R(-0.25, 0.25),
          vy: u * v,
          vz: b3.z * v + R(-0.25, 0.25),
          drag: 2.4,
          life: R(0.28, 0.5),
          s0: 0.1 * r,
          s1: 0.42 * r,
          rot: R(-0.4, 0.4),
          f0,
          f1: f0 + 22,
          r: 3.4,
          g: 2.2,
          b: 1.3,
          a: 0.9,
          fin: 0.05,
          fout: 0.55
        });
      }
      this.sparks(a3.x, a3.y, a3.z, dt * 40, 2.6, 0.045);
      if (Math.random() < dt * 30) F.glow.add({ x: a3.x, y: a3.y + 0.2, z: a3.z, s0: 0.7 * r, life: 0.07, r: 1.8, g: 0.9, b: 0.35, fout: 0.8 });
    }
    if (w.t > w.T + 0.8) return;
    const crowd = 1 / (1 + Math.max(0, B - 3) / 7),
      n = w.big ? 3 : 1,
      hot = clamp((life - 0.22) * 2.2, 0, 1);
    // foyers : les flammes baissent peu à peu, la fumée reste
    if (hot > 0)
      for (let i = many(dt * (6 + 5 * n) * F.k * (0.45 + 0.55 * crowd) * (0.5 + 0.5 * hot)); i > 0; i--) {
        const f = s.fires[(Math.random() * Math.min(s.fires.length, 1 + Math.ceil(hot * 2))) | 0];
        a3.set(f.x + R(-0.3, 0.3), f.y, f.z + R(-0.4, 0.4)).applyMatrix4(m);
        const y = Math.max(gy + 0.06, a3.y - 0.06);
        this.flame(a3.x, y, a3.z, (0.17 + E.r * 0.34) * (0.55 + 0.5 * hot) * R(0.7, 1.2), 0.85, R(-0.08, 0.08), R(0.3, 0.6), R(-0.08, 0.08));
      }
    for (let i = many(dt * (5.5 + 2.5 * n) * F.k * crowd * (0.45 + 0.55 * hot)); i > 0; i--) {
      a3.copy(s.fires[(Math.random() * 2) | 0]).applyMatrix4(m);
      this.smoke(
        a3.x,
        Math.max(gy + 0.1, a3.y) + 0.12,
        a3.z,
        0.12 + R(-0.06, 0.12),
        R(0.65, 1.05),
        R(-0.12, 0.06),
        0.16 * r,
        R(0.7, 1.05) * r,
        3.1,
        0.045 + 0.13 * (1 - hot),
        0.46 + 0.28 * hot,
        0.28
      );
    }
    if (hot > 0.2 && Math.random() < dt * 5 * F.k * crowd) {
      a3.copy(s.fires[0]).applyMatrix4(m);
      F.spark.add({
        x: a3.x,
        y: Math.max(gy, a3.y),
        z: a3.z,
        vx: R(-0.3, 0.3),
        vy: R(0.7, 1.5),
        vz: R(-0.3, 0.3),
        grav: -0.1,
        drag: 0.4,
        life: R(0.7, 1.4),
        s0: 0.028,
        s1: 0.01,
        r: 4.5,
        g: 1.7,
        b: 0.4,
        fout: 0.5
      });
    }
  }
  clear() {
    this.wrecks.length = 0;
    this.q.length = 0;
    this.bits.length = 0;
    this.live.length = 0;
    this.shards.L.length = 0;
    this.shards.step(0, this);
    this.trails.clear();
    if (this.sm) {
      this.sm.L.length = 0;
      this.sm.update(0);
    }
  }
  dispose() {
    this.clear();
    for (const k in this.sets) this.sets[k].dispose();
    this.discs.dispose();
    this.trails.dispose();
    this.shards.dispose();
    if (this.sm) {
      this.sm.g.dispose();
      this.sm.mesh.material.dispose();
    }
  }
}
