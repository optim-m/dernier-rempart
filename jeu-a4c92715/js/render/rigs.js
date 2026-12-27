// Tours instanciées : une seule géométrie par modèle et par palier, donc un appel de rendu (+ 1 pour l'ombre) quel que soit le nombre de
// pièces mobiles, de voyants et d'exemplaires. Les matrices des pièces de chaque tour sont rangées dans une texture, une ligne par tour.
// Cette texture n'est jamais réécrite tant que la puce peut encore s'en servir : quatre exemplaires tournent, le plus ancien est rempli d'un bloc
// avant le début du dessin. Sans cela Safari attend la fin de l'image en cours (16 ms perdues à chaque fois) ou coupe la passe en deux.
// Trois finesses dans le même tampon, index = [ détaillé | allégé | ombre ] : l'allégé sert de loin, le dernier dans la carte d'ombre.
import * as THREE from '../../vendor/three.min.js';
import { MeshoptSimplifier } from '../../vendor/meshopt_simplifier.js';
import { assembly, EMIT } from './models.js';
import { patchPBR } from './pbr.js';
import { hullOf, inHull } from './emprise.js';
import { vives, soin } from './engine.js';

const PARTS = 48, // pièces par tour, au plus
  W = PARTS * 3 + 2, // deux cases d'en-tête : état de la tour, bords de son sol
  /** exemplaires de la texture des pièces : Safari garde jusqu'à trois images en route vers la puce */
  RONDE = 4,
  HOT = /^(spin|recoil)/,
  P = new THREE.Vector3();

/** version allégée d'une liste de triangles : pos (3 par sommet), at (na par sommet) et poids ; vise `goal` triangles sans dépasser l'écart `err` (m) */
export function lighter(index, pos, at, weights, goal, err, opt = ['ErrorAbsolute', 'Prune'], lock = null) {
  const X = MeshoptSimplifier,
    ix = index instanceof Uint32Array ? index : new Uint32Array(index);
  if (!X.supported || ix.length / 3 <= goal) return ix;
  try {
    let q = X.simplifyWithAttributes(ix, pos, 3, at, weights.length, weights, lock, goal * 3, err, opt)[0];
    // coutures de texture : on ne les franchit que s'il reste trop de triangles
    if (q.length / 3 > goal * 1.15)
      q = X.simplifyWithAttributes(q, pos, 3, at, weights.length, weights, lock, goal * 3, err, [...opt, 'Permissive'])[0];
    return q;
  } catch (e) {
    console.warn('allègement', e.message);
    return ix;
  }
}
/** le module d'allègement est prêt (chargé avec la première carte) */
export const ready = () => (MeshoptSimplifier.supported ? MeshoptSimplifier.ready : Promise.resolve());

/** garniture : 1 à 24 = groupe qui se cache d'un bloc ; bâche ou merlon : arrêté au bord du sol ; terre : de même, et à la couleur de la carte */
const BACHE = 40,
  TERRE = 41;
/**
 * Trie les pièces fixes d'un socle : la coque (0) ne bouge jamais ; sacs, caisses et fûts posés autour sont réunis par carreaux de 1,1 m ; terre et merlons
 * se coupent au bord. Écrit le code de chaque sommet dans `code` à partir de v ; groups reçoit le centre (m) de chaque groupe.
 */
function sortDress(pos, index, v, n, i0, i1, H, code, at, groups) {
  const up = new Int32Array(n),
    seen = new Map(),
    root = i => {
      while (up[i] !== i) i = up[i] = up[up[i]];
      return i;
    };
  for (let i = 0; i < n; i++) {
    up[i] = i;
    const j = (v + i) * 3,
      k = Math.round(pos[j] * 500) + '|' + Math.round(pos[j + 1] * 500) + '|' + Math.round(pos[j + 2] * 500),
      w = seen.get(k);
    if (w === undefined) seen.set(k, i);
    else up[root(i)] = root(w);
  }
  for (let i = i0; i < i1; i += 3) {
    const a = root(index[i] - v);
    up[root(index[i + 1] - v)] = a;
    up[root(index[i + 2] - v)] = a;
  }
  const B = new Map();
  for (let i = 0; i < n; i++) {
    const r = root(i),
      j = (v + i) * 3;
    let b = B.get(r);
    if (!b) B.set(r, (b = [1e9, 1e9, 1e9, -1e9, -1e9, -1e9, 0]));
    for (let k = 0; k < 3; k++) {
      b[k] = Math.min(b[k], pos[j + k]);
      b[k + 3] = Math.max(b[k + 3], pos[j + k]);
    }
  }
  for (const b of B.values()) {
    const x = (b[0] + b[3]) / 2 + at.x,
      z = (b[2] + b[5]) / 2 + at.z,
      big = Math.max(b[3] - b[0], b[5] - b[2]);
    // terre du socle commun (3,2 m), sol plus large, ou merlon de terre autour d'une pièce
    if (big > 3 && b[4] + at.y < 0.16) b[6] = TERRE;
    else if (big > 3.5 && (b[4] + at.y < 0.3 || (!H.turn && b[1] + at.y < 0.02 && b[4] + at.y < 1.1))) b[6] = TERRE;
    else if (inHull(H, x, z) && !(big > 2.6 && H.w < 1.7 && !H.a && !H.turn)) b[6] = 0;
    else if (big > 1.7) b[6] = BACHE;
    else {
      const k = clamp(Math.round(x / 1.1), -2, 2) + 5 * clamp(Math.round(z / 1.1), -2, 2);
      let g = groups.find(q => q.k === k);
      if (!g && groups.length < 24) groups.push((g = { k, x: 0, z: 0, x0: 1e9, x1: -1e9, z0: 1e9, z1: -1e9, w: 0, l: 0 }));
      if (g) {
        g.x0 = Math.min(g.x0, b[0] + at.x);
        g.x1 = Math.max(g.x1, b[3] + at.x);
        g.z0 = Math.min(g.z0, b[2] + at.z);
        g.z1 = Math.max(g.z1, b[5] + at.z);
        b[6] = groups.indexOf(g) + 1;
      }
    }
  }
  for (let i = 0; i < n; i++) code[(v + i) * 4 + 3] = B.get(root(i))[6];
}
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

/** triangles de la version allégée : assez pour garder les ogives, les freins de bouche et les munitions posées, à 45 points d'écran par case */
const ALLEGE = 2100,
  OMBRE = 900;
/** géométrie réunie d'un assemblage, gardée avec lui ; goal : triangles de la version allégée ; name : modèle, pour sa coque */
export function rigGeometry(A, goal = ALLEGE, name = '', tier = '') {
  if (A.rig) return A.rig;
  let nv = 0,
    ni = 0;
  for (const p of A.parts)
    for (const m of p.meshes) {
      nv += m.geo.attributes.position.count;
      ni += m.geo.index.count;
    }
  const pos = new Float32Array(nv * 3),
    nor = new Float32Array(nv * 3),
    uv = new Float32Array(nv * 2),
    part = new Float32Array(nv * 4), // pièce, place le long du tube (0 : ne chauffe pas), voyant (0 : aucun), garniture (0 : fixe)
    flat = new Float32Array(nv * 3), // positions au repos, pièces écartées pour qu'elles ne se soudent pas entre elles
    at = new Float32Array(nv * 5),
    fixe = new Uint8Array(nv), // sommets que l'allègement ne déplace pas : bouches, ogives, freins de bouche
    idx = new Uint32Array(ni),
    box = new THREE.Box3(),
    groups = [],
    H = hullOf(name, tier);
  let v = 0,
    k = 0;
  A.parts.forEach((p, i) => {
    const E = p.world.elements;
    for (const m of p.meshes) {
      const g = m.geo.attributes,
        n = g.position.count,
        em = Math.max(0, EMIT.findIndex(e => e.mat === m.mat) + 1);
      pos.set(g.position.array, v * 3);
      nor.set(g.normal.array, v * 3);
      uv.set(g.uv.array, v * 2);
      let z0 = 1e9,
        z1 = -1e9;
      const hot = !em && HOT.test(p.name),
        // axes des bouches de cette pièce, en mètres dans son repère
        bouches = (A.muz || []).map(q => [
          q.pos.x + A.parts[q.part].world.elements[12] - E[12],
          q.pos.y + A.parts[q.part].world.elements[13] - E[13],
          q.pos.z + A.parts[q.part].world.elements[14] - E[14]
        ]);
      if (hot)
        for (let j = 0; j < n; j++) {
          const z = pos[(v + j) * 3 + 2];
          if (z < z0) z0 = z;
          if (z > z1) z1 = z;
        }
      for (let j = v; j < v + n; j++) {
        part[j * 4] = Math.min(i, PARTS - 1);
        let axe = 9;
        for (const q of bouches) {
          const d = Math.hypot(pos[j * 3] - q[0], pos[j * 3 + 1] - q[1]);
          if (d < axe) axe = d;
          if (d < 0.32 && Math.abs(pos[j * 3 + 2] - q[2] + 0.3) < 0.6) fixe[j] = 1;
        }
        // munition rôdeuse posée sur sa rampe, ailes ouvertes : c'est elle qui fait reconnaître la tour
        if (name === 'switchblade' && p.name === 'turret' && pos[j * 3 + 1] + E[13] > 0.9 && pos[j * 3 + 2] + E[14] > 0.15) fixe[j] = 1;
        // un canon électromagnétique rougit par ses rails : les cadres qui les tiennent restent froids
        const froid = name === 'rail' ? clamp(1.35 - (axe - 0.1) * 5, 0, 1) : 1;
        part[j * 4 + 1] = hot ? 1 + ((pos[j * 3 + 2] - z0) / Math.max(0.01, z1 - z0)) * froid : 0;
        part[j * 4 + 2] = em;
        P.set(pos[j * 3] + E[12], pos[j * 3 + 1] + E[13], pos[j * 3 + 2] + E[14]);
        box.expandByPoint(P);
        flat[j * 3] = P.x + i * 24;
        flat[j * 3 + 1] = P.y;
        flat[j * 3 + 2] = P.z + (em ? 24 : 0);
        at.set([nor[j * 3], nor[j * 3 + 1], nor[j * 3 + 2], uv[j * 2], uv[j * 2 + 1]], j * 5);
      }
      const I = m.geo.index,
        k0 = k;
      for (let j = 0; j < I.count; j++) idx[k++] = I.getX(j) + v;
      if (p.parent < 0 && name) sortDress(pos, idx, v, n, k0, k, H, part, { x: E[12], y: E[13], z: E[14] }, groups);
      v += n;
    }
  });
  for (const g of groups) {
    g.x = (g.x0 + g.x1) / 2;
    g.z = (g.z0 + g.z1) / 2;
    g.w = (g.x1 - g.x0) / 2;
    g.l = (g.z1 - g.z0) / 2;
  }
  // voyants et anneaux lumineux gardés tels quels : ce sont les points les plus visibles de loin ; aucune petite pièce n'est retirée (pas de « Prune »)
  const lum = [],
    mat = [];
  for (let j = 0; j < ni; j += 3) (part[idx[j] * 4 + 2] ? lum : mat).push(idx[j], idx[j + 1], idx[j + 2]);
  const vif = lum.length < 1200,
    peu = lighter(
      vif ? mat : idx,
      flat,
      at,
      [0.035, 0.035, 0.035, 0.5, 0.5],
      Math.max(900, goal - (vif ? lum.length / 3 : 0)),
      0.05,
      ['ErrorAbsolute'],
      fixe
    ),
    far = vif ? Uint32Array.from([...peu, ...lum]) : peu,
    omb = lighter(peu, flat, at, [0, 0, 0, 0, 0], OMBRE, 0.09), // silhouette seule, pour la carte d'ombre
    n = ni + far.length + omb.length,
    all = nv > 65535 ? new Uint32Array(n) : new Uint16Array(n);
  all.set(idx);
  all.set(far, ni);
  all.set(omb, ni + far.length);
  // réunies, les pièces séparées ne servent plus que par leur boîte (guns.js) : leurs sommets sont rendus à la mémoire
  for (const p of A.parts)
    for (const { geo } of p.meshes) {
      geo.computeBoundingBox();
      geo.attributes = {};
      geo.index = null;
    }
  return (A.rig = {
    position: new THREE.BufferAttribute(pos, 3),
    normal: new THREE.BufferAttribute(nor, 3),
    uv: new THREE.BufferAttribute(uv, 2),
    aPart: new THREE.BufferAttribute(part, 4),
    groups,
    index: new THREE.BufferAttribute(all, 1),
    near: ni,
    far: far.length,
    omb: omb.length,
    box,
    r: Math.max(Math.hypot(box.max.x, box.max.z), Math.hypot(box.min.x, box.min.z), box.max.y * 0.7)
  });
}

// la terre et les filets se resserrent en approchant du bord permis au lieu d'y être coupés net
const VERT = {
  pars: `attribute float aRow; attribute vec4 aPart; uniform highp sampler2D uRig;
    mat4 rM; vec4 rS, rL; int rC;
    void rigPart() { ivec2 q = ivec2( int( aPart.x + .5 ) * 3 + 2, int( aRow + .5 ) ); rS = texelFetch( uRig, ivec2( 0, q.y ), 0 ); rL = texelFetch( uRig, ivec2( 1, q.y ), 0 ); rC = int( aPart.w + .5 );
      rM = transpose( mat4( texelFetch( uRig, q, 0 ), texelFetch( uRig, q + ivec2( 1, 0 ), 0 ), texelFetch( uRig, q + ivec2( 2, 0 ), 0 ), vec4( 0., 0., 0., 1. ) ) ); }`,
  normal: 'rigPart(); vec3 objectNormal = normalize( mat3( rM ) * normal );',
  place: `vec3 transformed = ( rM * vec4( position, 1. ) ).xyz;
    if ( rC >= 40 ) { vec2 c = rM[ 3 ].xz, d = transformed.xz - c, l = max( mix( c - rL.xy, rL.zw - c, step( 0., d ) ), .01 ), t = abs( d ) / l;
      transformed.xz = c + sign( d ) * l * mix( t, 1. - .2 * exp( 4. - 5. * t ), step( .8, t ) ); }
    else if ( rC > 0 && ( ( int( rS.w + .5 ) >> ( rC - 1 ) ) & 1 ) == 1 ) transformed = vec3( 0., -60., 0. );`
};
/** part de la clarté du modèle gardée par le socle, et par l'arme */
const TON = ['0.58', '1.4'];
/** matière d'une tour : celle du modèle, avec les pièces placées par texture, le métal qui rougit, les voyants et l'aperçu refusé */
function rigMat(src, uRig, uTerre) {
  const u = { uRig, uTerre, uEm: { value: EMIT.map(e => e.mat.color) } },
    m = new THREE.MeshStandardMaterial({
      map: src.map,
      normalMap: src.normalMap,
      roughnessMap: src.roughnessMap,
      metalnessMap: src.metalnessMap,
      aoMap: src.aoMap,
      roughness: src.roughness,
      metalness: src.metalness,
      envMapIntensity: src.envMapIntensity,
      // la dalle, presque au ras du sol, passe devant les brûlures et les cratères au lieu de scintiller avec eux
      polygonOffset: true,
      polygonOffsetFactor: -2.5,
      polygonOffsetUnits: -4
    });
  m.color = src.color; // réglages de la carte partagés avec le modèle
  patchPBR(m, { ...src.userData.u });
  const f = m.onBeforeCompile;
  m.onBeforeCompile = sh => {
    f(sh);
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace(
        '#include <common>',
        `#include <common>\n${VERT.pars}\nuniform vec3 uEm[ ${EMIT.length} ]; varying float vHz; varying vec3 vEm; varying vec2 vSt; varying vec4 vTe;`
      )
      .replace('#include <beginnormal_vertex>', VERT.normal)
      .replace(
        '#include <begin_vertex>',
        `${VERT.place}
        vHz = aPart.y - 1.; vSt = rS.xy; vTe = vec4( transformed.xz, position.y, rC == 41 ? 1. : aPart.x < .5 ? -1. : 0. ); int ei = int( aPart.z + .5 ); vEm = ei > 0 ? uEm[ ei - 1 ] * rS.z : vec3( -1. );`
      );
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying float vHz; varying vec3 vEm; varying vec2 vSt; varying vec4 vTe; uniform vec4 uTerre;' +
          // bruit doux, pour le grain de la terre
          `float tH( vec2 q ) { return fract( sin( dot( q, vec2( 12.99, 78.23 ) ) ) * 4375.85 ); }
          float tN( vec2 q ) { vec2 i = floor( q ), f = fract( q ); f *= f * ( 3. - 2. * f );
            return mix( mix( tH( i ), tH( i + vec2( 1., 0. ) ), f.x ), mix( tH( i + vec2( 0., 1. ) ), tH( i + 1. ), f.x ), f.y ); }`
      )
      .replace('#include <common>', `#define SOCLE ${TON[0]}\n#define ARME ${TON[1]}\n#include <common>`)
      // terre du socle : couleur du sol de la carte (uTerre), neige du terrain (uTerre.a), bord mangé au lieu d'un contour net
      .replace(
        'float snowF = 0.;',
        // le socle, le même partout, reste sombre et l'arme claire : de haut, c'est elle qu'on doit lire
        `float snA = uSnow; if ( vTe.w < .5 ) diffuseColor.rgb *= vTe.w < -.5 ? SOCLE : ARME;
        if ( vTe.w > .5 ) { float l = dot( diffuseColor.rgb, vec3( .3, .59, .11 ) ), n = sin( vTe.x * 31. + sin( vTe.y * 23. ) ) * sin( vTe.y * 37. + sin( vTe.x * 19. ) );
          if ( vTe.z < .04 + .03 * n ) discard; vec2 tq = mod( vTe.xy, 64. ) * 13. + vTe.z * vec2( 3.7, 2.9 ); diffuseColor.rgb = mix( diffuseColor.rgb, uTerre.rgb * clamp( .45 + l * 4.4, .5, 1.5 ) * ( .62 + .44 * tN( tq ) + .32 * tN( tq * 4.3 ) ), .85 ); snA = max( uSnow, uTerre.a ); }
        float snowF = 0.;`
      )
      .replace('if ( uSnow > 0. ) { snowF = smoothstep( 1. - uSnow, 1.25 - uSnow,', 'if ( snA > 0. ) { snowF = smoothstep( 1. - snA, 1.25 - snA,')
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        if ( vHz > 0. && vSt.x > 0. ) { float h = vSt.x * smoothstep( .1, .62, vHz ) * ( 1. - .35 * smoothstep( .82, 1., vHz ) );
          float k = smoothstep( .2, 1., h ); diffuseColor.rgb *= 1. - .85 * smoothstep( 0., .35, k * h ); totalEmissiveRadiance += vec3( 2.3, .52 * h, .07 * h * h ) * k * h; }`
      )
      .replace(
        '#include <opaque_fragment>',
        `if ( vEm.r >= 0. ) outgoingLight = vEm;
        // emplacement refusé : silhouette rouge tramée
        if ( vSt.y > .5 ) { if ( mod( floor( gl_FragCoord.x * .5 ) + floor( gl_FragCoord.y * .5 ), 2. ) > .5 ) discard; outgoingLight = vec3( 1.3, .16, .08 ) * ( .35 + 1.4 * dot( outgoingLight, vec3( .3, .59, .11 ) ) ) + vec3( .25, .02, .01 ); }
        #include <opaque_fragment>`
      );
  };
  m.customProgramCacheKey = () => 'tdpbr-tour';
  return m;
}
function rigDepth(uRig) {
  const m = new THREE.MeshDepthMaterial();
  m.onBeforeCompile = sh => {
    sh.uniforms.uRig = uRig;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\n${VERT.pars}`)
      .replace('#include <begin_vertex>', `rigPart();\n${VERT.place}`);
  };
  m.customProgramCacheKey = () => 'ombre-tour';
  return m;
}

/** ligne de travail d'une tour, comparée à ce que la puce a déjà */
const ligne = new Float32Array(W * 4);
const F = new THREE.Frustum(),
  VP = new THREE.Matrix4(),
  SP = new THREE.Sphere();

export class Rigs {
  constructor() {
    this.group = new THREE.Group();
    this.sets = new Map(); // « type|palier » -> { mesh, G, L: tours, a: lignes }
    this.mats = new Map();
    this.far = false;
    this.rows = 0;
    this.free = [];
    this.uRig = { value: null };
    this.uTerre = { value: new THREE.Vector4(0.2, 0.17, 0.12, 0) }; // couleur du sol de la carte et part de neige
    this.grow(48); // au-delà, quatre textures à refaire en pleine partie
    this.depth = rigDepth(this.uRig);
  }
  grow(n) {
    const d = new Float32Array(W * n * 4);
    if (this.data) d.set(this.data);
    this.free4();
    this.data = d;
    this.max = n;
    // les quatre exemplaires partagent le même tableau : seule la carte graphique en garde quatre
    this.ring = Array.from({ length: RONDE }, () => {
      const t = new THREE.DataTexture(d, W, n, THREE.RGBAFormat, THREE.FloatType);
      t.magFilter = t.minFilter = THREE.NearestFilter;
      t.generateMipmaps = false;
      t.needsUpdate = true;
      vives.add(t);
      return t;
    });
    this.turn = 0;
    this.uRig.value = this.ring[0];
  }
  /** libère les exemplaires de la texture des pièces */
  free4() {
    for (const t of this.ring || []) {
      vives.delete(t);
      t.dispose();
    }
    this.ring = null;
  }
  /** lot d'un modèle à un palier ; préparé au chargement */
  set(key, model, tier) {
    const id = key + '|' + tier;
    let s = this.sets.get(id);
    if (s) return s;
    const A = assembly(model, tier),
      G = rigGeometry(A, ALLEGE, model.name, tier),
      g = new THREE.InstancedBufferGeometry();
    for (const k of ['position', 'normal', 'uv', 'aPart']) g.setAttribute(k, G[k]);
    g.setIndex(G.index);
    g.setAttribute('aRow', new THREE.InstancedBufferAttribute(new Float32Array(32), 1).setUsage(THREE.DynamicDrawUsage));
    g.instanceCount = 0;
    if (!this.mats.has(model)) this.mats.set(model, rigMat(model.mat, this.uRig, this.uTerre));
    const m = new THREE.Mesh(g, this.mats.get(model));
    m.customDepthMaterial = this.depth;
    m.castShadow = m.receiveShadow = true;
    m.frustumCulled = false;
    m.matrixAutoUpdate = false;
    m.name = 'tour ' + id;
    s = { mesh: m, G, A, L: [], shown: 0, all: 0, g, name: model.name, tier };
    // ombre : version la plus simple, et en plus les tours hors champ dont l'ombre entre dans l'image
    m.onBeforeShadow = () => {
      g.instanceCount = s.all;
      g.setDrawRange(G.near + G.far, G.omb);
    };
    m.onAfterShadow = () => {
      g.instanceCount = s.shown;
      this.range(s);
    };
    this.range(s);
    this.sets.set(id, s);
    this.group.add(m);
    return s;
  }
  range(s) {
    if (this.far) s.g.setDrawRange(s.G.near, s.G.far);
    else s.g.setDrawRange(0, s.G.near);
  }
  /** inscrit un objet { objs, g } : sa ligne de matrices suit ses pièces */
  add(o, key, model, tier) {
    const s = this.set(key, model, tier);
    o.row = this.free.length ? this.free.pop() : this.rows++;
    if (o.row >= this.max) this.grow(this.max * 2);
    o.rset = s;
    o.hot = o.no = 0;
    o.mask ??= 0;
    o.lit = 1;
    o.vis = 1;
    o.dirty = true;
    s.L.push(o);
    if (s.L.length > s.g.attributes.aRow.count) {
      s.g.deleteAttribute('aRow');
      s.g.setAttribute('aRow', new THREE.InstancedBufferAttribute(new Float32Array(s.L.length * 2), 1).setUsage(THREE.DynamicDrawUsage));
      s.g._maxInstanceCount = undefined;
    }
    return o;
  }
  remove(o) {
    const s = o.rset;
    if (!s) return;
    s.L.splice(s.L.indexOf(o), 1);
    this.free.push(o.row);
    o.rset = null;
  }
  /** visibilité des tours selon la caméra de l'image à venir ; o.vis : 1 à l'écran, 2 ombre seulement, 0 ni l'un ni l'autre */
  view(cam, dist) {
    F.setFromProjectionMatrix(VP.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    const lim = 15.5 * soin.k;
    this.far = dist > (this.far ? lim * 0.95 : lim);
    for (const s of this.sets.values()) {
      const r = s.G.r * 0.28;
      for (const o of s.L) {
        const p = o.g.position;
        SP.center.set(p.x, p.y + r * 0.5, p.z);
        SP.radius = r + 0.25;
        if (F.intersectsSphere(SP)) o.vis = 1;
        else {
          SP.radius = r + 2.6;
          o.vis = F.intersectsSphere(SP) ? 2 : 0;
        }
      }
    }
  }
  /** recopie les matrices des tours qui ont bougé et range les visibles d'abord ; rien ne part vers la puce si aucune pièce n'a changé de place */
  update() {
    const D = this.data,
      B = ligne;
    let neuf = false;
    for (const s of this.sets.values()) {
      const R = s.g.attributes.aRow,
        a = R.array;
      let n = 0,
        ch = false;
      for (let pass = 1; pass < 3; pass++) {
        for (const o of s.L)
          if (o.vis === pass) {
            if (a[n] !== o.row) {
              a[n] = o.row;
              ch = true;
            }
            n++;
          }
        if (pass === 1) s.shown = n;
      }
      s.all = n;
      if (ch) R.needsUpdate = true;
      s.g.instanceCount = s.shown;
      s.mesh.visible = n > 0;
      this.range(s);
      for (const o of s.L) {
        if (!o.vis || !o.dirty) continue;
        const b = o.row * W * 4,
          N = Math.min(o.objs.length, PARTS),
          l = o.lim,
          fin = 8 + N * 12;
        B[0] = o.hot;
        B[1] = o.no;
        B[2] = o.lit;
        B[3] = o.mask;
        B[4] = l ? l[0] : -99;
        B[5] = l ? l[1] : -99;
        B[6] = l ? l[2] : 99;
        B[7] = l ? l[3] : 99;
        for (let i = 0; i < N; i++) {
          const e = o.objs[i].matrixWorld.elements,
            q = 8 + i * 12,
            z = o.objs[i].visible ? 1 : 0;
          B[q] = e[0] * z;
          B[q + 1] = e[4] * z;
          B[q + 2] = e[8] * z;
          B[q + 3] = e[12];
          B[q + 4] = e[1] * z;
          B[q + 5] = e[5] * z;
          B[q + 6] = e[9] * z;
          B[q + 7] = e[13];
          B[q + 8] = e[2] * z;
          B[q + 9] = e[6] * z;
          B[q + 10] = e[10] * z;
          B[q + 11] = e[14];
        }
        o.dirty = false;
        // un frémissement de moins d'un vingtième de point à l'écran ne vaut pas un envoi
        let i = 0;
        while (i < fin && Math.abs(B[i] - D[b + i]) < 1e-4) i++;
        if (i === fin) continue;
        for (i = 0; i < fin; i++) D[b + i] = B[i];
        neuf = true;
      }
    }
    if (!neuf) return;
    this.turn = (this.turn + 1) % RONDE;
    const t = (this.uRig.value = this.ring[this.turn]);
    t.needsUpdate = true;
  }
  dispose() {
    for (const s of this.sets.values()) s.g.dispose();
    for (const m of this.mats.values()) m.dispose();
    this.depth.dispose();
    this.free4();
    this.sets.clear();
    this.mats.clear();
    this.group.clear();
  }
}
