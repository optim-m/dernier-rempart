// Tours instanciées : une seule géométrie par modèle et par palier, donc un appel de rendu (+ 1 pour l'ombre) quel que soit le nombre de
// pièces mobiles, de voyants et d'exemplaires. Les matrices des pièces de chaque tour sont rangées dans une texture, une ligne par tour.
// Deux finesses dans le même tampon, index = [ détaillé | allégé ] : l'allégé sert de loin et pour toutes les ombres.
import * as THREE from '../../vendor/three.min.js';
import { MeshoptSimplifier } from '../../vendor/meshopt_simplifier.js';
import { assembly, EMIT } from './models.js';
import { patchPBR } from './pbr.js';
import { hullOf, inHull } from './emprise.js';

const PARTS = 48, // pièces par tour, au plus
  W = PARTS * 3 + 2, // deux cases d'en-tête : état de la tour, bords de son sol
  HOT = /^(spin|recoil)/,
  P = new THREE.Vector3();

/** version allégée d'une liste de triangles : pos (3 par sommet), at (na par sommet) et poids ; vise `goal` triangles sans dépasser l'écart `err` (m) */
export function lighter(index, pos, at, weights, goal, err) {
  const X = MeshoptSimplifier,
    ix = index instanceof Uint32Array ? index : new Uint32Array(index);
  if (!X.supported || ix.length / 3 <= goal) return ix;
  try {
    let q = X.simplifyWithAttributes(ix, pos, 3, at, weights.length, weights, null, goal * 3, err, ['ErrorAbsolute', 'Prune'])[0];
    // coutures de texture : on ne les franchit que s'il reste trop de triangles
    if (q.length / 3 > goal * 1.15)
      q = X.simplifyWithAttributes(q, pos, 3, at, weights.length, weights, null, goal * 3, err, ['ErrorAbsolute', 'Prune', 'Permissive'])[0];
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
    // sol du socle, ou merlon de terre autour d'une pièce
    if (big > 3.5 && (b[4] + at.y < 0.3 || (!H.turn && b[1] + at.y < 0.02 && b[4] + at.y < 1.1))) b[6] = TERRE;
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

/** géométrie réunie d'un assemblage, gardée avec lui ; goal : triangles de la version allégée ; name : modèle, pour sa coque */
export function rigGeometry(A, goal = 1500, name = '', tier = '') {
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
      const hot = !em && HOT.test(p.name);
      if (hot)
        for (let j = 0; j < n; j++) {
          const z = pos[(v + j) * 3 + 2];
          if (z < z0) z0 = z;
          if (z > z1) z1 = z;
        }
      for (let j = v; j < v + n; j++) {
        part[j * 4] = Math.min(i, PARTS - 1);
        part[j * 4 + 1] = hot ? 1 + (pos[j * 3 + 2] - z0) / Math.max(0.01, z1 - z0) : 0;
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
  const far = lighter(idx, flat, at, [0.035, 0.035, 0.035, 0.5, 0.5], goal, 0.09),
    all = nv > 65535 ? new Uint32Array(ni + far.length) : new Uint16Array(ni + far.length);
  all.set(idx);
  all.set(far, ni);
  return (A.rig = {
    position: new THREE.BufferAttribute(pos, 3),
    normal: new THREE.BufferAttribute(nor, 3),
    uv: new THREE.BufferAttribute(uv, 2),
    aPart: new THREE.BufferAttribute(part, 4),
    groups,
    index: new THREE.BufferAttribute(all, 1),
    near: ni,
    far: far.length,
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
        vHz = aPart.y - 1.; vSt = rS.xy; vTe = vec4( transformed.xz, position.y, rC == 41 ? 1. : 0. ); int ei = int( aPart.z + .5 ); vEm = ei > 0 ? uEm[ ei - 1 ] * rS.z : vec3( -1. );`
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
      // terre du socle : couleur du sol de la carte (uTerre), neige du terrain (uTerre.a), bord mangé au lieu d'un contour net
      .replace(
        'float snowF = 0.;',
        `float snA = uSnow;
        if ( vTe.w > .5 ) { float l = dot( diffuseColor.rgb, vec3( .3, .59, .11 ) ), n = sin( vTe.x * 31. + sin( vTe.y * 23. ) ) * sin( vTe.y * 37. + sin( vTe.x * 19. ) );
          if ( vTe.z < .04 + .03 * n ) discard; vec2 tq = mod( vTe.xy, 64. ) * 13. + vTe.z * vec2( 3.7, 2.9 ); diffuseColor.rgb = mix( diffuseColor.rgb, uTerre.rgb * clamp( .45 + l * 4.4, .5, 1.5 ) * ( .62 + .44 * tN( tq ) + .32 * tN( tq * 4.3 ) ), .85 ); snA = max( uSnow, uTerre.a ); }
        float snowF = 0.;`
      )
      .replace('if ( uSnow > 0. ) { snowF = smoothstep( 1. - uSnow, 1.25 - uSnow,', 'if ( snA > 0. ) { snowF = smoothstep( 1. - snA, 1.25 - snA,')
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        if ( vHz > 0. && vSt.x > 0. ) { float h = vSt.x * smoothstep( .1, .62, vHz ) * ( 1. - .35 * smoothstep( .82, 1., vHz ) );
          totalEmissiveRadiance += vec3( 2.3, .52 * h, .07 * h * h ) * smoothstep( .2, 1., h ) * h; }`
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
    this.grow(24);
    this.depth = rigDepth(this.uRig);
  }
  grow(n) {
    const d = new Float32Array(W * n * 4),
      o = this.uRig.value;
    if (o) {
      d.set(this.data);
      o.dispose();
    }
    this.data = d;
    this.max = n;
    const t = new THREE.DataTexture(d, W, n, THREE.RGBAFormat, THREE.FloatType);
    t.magFilter = t.minFilter = THREE.NearestFilter;
    t.generateMipmaps = false;
    t.needsUpdate = true;
    this.uRig.value = t;
    this.whole = true;
  }
  /** lot d'un modèle à un palier ; préparé à l'avance ou à la première tour */
  set(key, model, tier) {
    const id = key + '|' + tier;
    let s = this.sets.get(id);
    if (s) return s;
    const A = assembly(model, tier),
      G = rigGeometry(A, 1500, model.name, tier),
      g = new THREE.InstancedBufferGeometry();
    for (const k of ['position', 'normal', 'uv', 'aPart']) g.setAttribute(k, G[k]);
    g.setIndex(G.index);
    g.setAttribute('aRow', new THREE.InstancedBufferAttribute(new Float32Array(8), 1).setUsage(THREE.DynamicDrawUsage));
    g.instanceCount = 0;
    if (!this.mats.has(model)) this.mats.set(model, rigMat(model.mat, this.uRig, this.uTerre));
    const m = new THREE.Mesh(g, this.mats.get(model));
    m.customDepthMaterial = this.depth;
    m.castShadow = m.receiveShadow = true;
    m.frustumCulled = false;
    m.matrixAutoUpdate = false;
    m.name = 'tour ' + id;
    s = { mesh: m, G, A, L: [], shown: 0, all: 0, g, name: model.name, tier };
    // ombre : version allégée, et en plus les tours hors champ dont l'ombre entre dans l'image
    m.onBeforeShadow = () => {
      g.instanceCount = s.all;
      g.setDrawRange(G.near, G.far);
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
  view(cam, dist, k) {
    F.setFromProjectionMatrix(VP.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    const lim = 15.5 * k;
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
  /** recopie les matrices des tours qui ont bougé et range les visibles d'abord */
  update() {
    const D = this.data,
      t = this.uRig.value;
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
          N = Math.min(o.objs.length, PARTS);
        D[b] = o.hot;
        D[b + 1] = o.no;
        D[b + 2] = o.lit;
        D[b + 3] = o.mask;
        const l = o.lim;
        D[b + 4] = l ? l[0] : -99;
        D[b + 5] = l ? l[1] : -99;
        D[b + 6] = l ? l[2] : 99;
        D[b + 7] = l ? l[3] : 99;
        for (let i = 0; i < N; i++) {
          const e = o.objs[i].matrixWorld.elements,
            q = b + 8 + i * 12,
            z = o.objs[i].visible ? 1 : 0;
          D[q] = e[0] * z;
          D[q + 1] = e[4] * z;
          D[q + 2] = e[8] * z;
          D[q + 3] = e[12];
          D[q + 4] = e[1] * z;
          D[q + 5] = e[5] * z;
          D[q + 6] = e[9] * z;
          D[q + 7] = e[13];
          D[q + 8] = e[2] * z;
          D[q + 9] = e[6] * z;
          D[q + 10] = e[10] * z;
          D[q + 11] = e[14];
        }
        if (!this.whole) t.addUpdateRange(b, (N * 3 + 2) * 4);
        o.dirty = false;
        t.needsUpdate = true;
      }
    }
    if (this.whole) {
      this.whole = false;
      t.clearUpdateRanges();
      t.needsUpdate = true;
    }
  }
  dispose() {
    for (const s of this.sets.values()) s.g.dispose();
    for (const m of this.mats.values()) m.dispose();
    this.depth.dispose();
    this.uRig.value.dispose();
    this.sets.clear();
    this.mats.clear();
    this.group.clear();
  }
}
