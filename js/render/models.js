// Chargement des modèles et découpage en pièces animées, avec paliers visuels (_L2, _L3, _A, _B, _X2, _X3, _X4)
import { bin } from '../bin.js';
import * as THREE from '../../vendor/three.min.js';
import { GLTFLoader, MeshoptDecoder, mergeGeometries } from '../../vendor/three-addons.min.js';
import { loadPBR, loadTex } from './pbr.js';

const L = new GLTFLoader();
L.setMeshoptDecoder(MeshoptDecoder);
export const S = 0.25; // 1 mètre = 0,25 case
const LEAF = new Set([
  'pine1',
  'pine2',
  'pine_snow',
  'oak1',
  'birch1',
  'palm1',
  'jungle1',
  'dead1',
  'acacia1',
  'bush1',
  'bush_dry',
  'fern1',
  'cactus1',
  'grass1',
  'grass_dry',
  'reed1',
  'maple_red',
  'maple_gold',
  'birch_gold',
  'cherry1',
  'cherry2',
  'bamboo1',
  'coco1',
  'bush_flower',
  'flowers1',
  'flowers2',
  'wheat1',
  'lavender1',
  'sunflower1',
  'rice1',
  'joshua1',
  'agave1',
  'lotus1',
  'pampas1'
]);
export const isLeaf = n => LEAF.has(n);
export const wind = { uTime: { value: 0 }, uWind: { value: 1 } };
const cache = new Map();

function leafMat(col, name) {
  const m = new THREE.MeshStandardMaterial({
    map: col,
    alphaTest: 0.5,
    side: THREE.DoubleSide,
    roughness: 0.92,
    metalness: 0,
    vertexColors: true,
    envMapIntensity: 0.9
  });
  const amp = /grass|reed|wheat|rice|flowers|lavender|pampas|sunflower/.test(name)
    ? 0.1
    : /fern|bush|bamboo/.test(name)
      ? 0.05
      : /dead|cactus|agave|joshua|lotus/.test(name)
        ? 0.008
        : 0.022;
  const u = (m.userData.u = { uTint: { value: new THREE.Color(1, 1, 1) }, uSnow: { value: 0 } });
  const vert = s => {
    Object.assign(s.uniforms, wind);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime, uWind;').replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      #ifdef USE_INSTANCING
        { vec3 ip = instanceMatrix[3].xyz; float w = position.y * position.y * ${(amp * 0.06).toFixed(5)} + position.y * ${(amp * 0.5).toFixed(5)}; float t = uTime * 1.6 + ip.x * .7 + ip.z * .5; transformed.x += ( sin( t ) + .45 * sin( t * 2.7 + position.y ) ) * w * uWind; transformed.z += cos( t * .8 ) * w * .6 * uWind; }
      #endif`
    );
  };
  m.onBeforeCompile = s => {
    vert(s);
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWN;')
      .replace(
        '#include <defaultnormal_vertex>',
        '#include <defaultnormal_vertex>\nvWN = inverseTransformDirection( transformedNormal, viewMatrix );'
      );
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWN; uniform vec3 uTint; uniform float uSnow;')
      .replace(
        '#include <color_fragment>',
        '#include <color_fragment>\ndiffuseColor.rgb *= uTint; if ( uSnow > 0. ) diffuseColor.rgb = mix( diffuseColor.rgb, vec3( .78, .84, .92 ), smoothstep( .25, .8, vWN.y ) * uSnow );'
      )
      // feuillage : pas d'inversion de normale au dos des cartes, sinon taches noires
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize( vNormal );')
      // les mipmaps amaigrissent les feuillages au loin : l'alpha est compensé, et les cartes vues par la tranche s'effacent
      .replace(
        '#include <alphatest_fragment>',
        `vec2 tdT = vMapUv * vec2( textureSize( map, 0 ) ), tdX = dFdx( tdT ), tdY = dFdy( tdT );
        diffuseColor.a *= 1. + clamp( .5 * log2( max( 1e-6, min( dot( tdX, tdX ), dot( tdY, tdY ) ) ) ), 0., 4. ) * .22;
        diffuseColor.a *= smoothstep( .02, .20, abs( dot( normalize( cross( dFdx( vViewPosition ), dFdy( vViewPosition ) ) ), normalize( vViewPosition ) ) ) );
        #include <alphatest_fragment>`
      );
  };
  m.customProgramCacheKey = () => 'leaf' + amp;
  const d = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: col, alphaTest: 0.5, side: THREE.DoubleSide });
  d.onBeforeCompile = vert;
  d.customProgramCacheKey = () => 'leafd' + amp;
  m.userData.depth = d;
  return m;
}
export function loadModel(name) {
  if (!cache.has(name))
    cache.set(
      name,
      (async () => {
        const base = 'assets/models/' + name,
          leaf = isLeaf(name);
        const [g, mat] = await Promise.all([
          bin(base + '.glb').then(b => L.parseAsync(b, '')),
          // pine2 partage la texture de pine1
          name === 'pine2'
            ? loadModel('pine1').then(m => m.mat)
            : leaf
              ? loadTex(base + '_col.webp', true).then(t => leafMat(t, name))
              : loadPBR(base)
        ]);
        g.scene.updateMatrixWorld(true);
        return { name, scene: g.scene, mat, leaf, asm: new Map() };
      })().catch(e => {
        cache.delete(name);
        throw e;
      })
    );
  return cache.get(name);
}
/** libère la mémoire graphique des modèles absents de la prochaine carte */
export function retain(names) {
  const keep = new Set(names);
  for (const [n, pr] of cache)
    if (!keep.has(n)) {
      cache.delete(n);
      pr.then(m => {
        m.scene.traverse(o => {
          if (o.isMesh) o.geometry.dispose();
        });
        m.flat && m.flat.dispose();
        for (const a of m.asm.values()) for (const p of a.parts) for (const q of p.meshes) q.geo.dispose();
        m.onfree && m.onfree();
        // pine2 utilise le matériau de pine1 : ne pas libérer un matériau encore en service
        const L = [...cache.values()];
        Promise.all(L.map(q => q.catch(() => null))).then(k => k.some(o => o && o.mat === m.mat) || freeMat(m.mat));
      }).catch(() => {});
    }
}
function freeMat(mat) {
  for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap']) if (mat[k]) mat[k].dispose();
  const u = mat.userData.u;
  for (const k in u) if (u[k].value && u[k].value.isTexture) u[k].value.dispose();
  if (mat.userData.depth) mat.userData.depth.dispose();
  mat.dispose();
}
/** version tolérante : null si le modèle manque */
export const tryModel = n =>
  loadModel(n).catch(e => {
    console.warn('modèle absent', n, e.message);
    return null;
  });
const emitMats = new Map();
function emitMat(m) {
  const k = m.name;
  if (!emitMats.has(k)) {
    const c = { emit_red: [5, 0.35, 0.12], emit_amber: [5, 2.1, 0.3], emit_green: [0.5, 4, 1.2], emit_blue: [0.7, 2.6, 6] }[k] || [4, 3.2, 2.2];
    const q = new THREE.MeshBasicMaterial();
    q.color.setRGB(...c);
    emitMats.set(k, q);
  }
  return emitMats.get(k);
}

function toFloat(g, M) {
  // géométrie quantifiée -> flottants, dans le repère voulu
  const o = new THREE.BufferGeometry(),
    n = g.attributes.position.count,
    v = new THREE.Vector3(),
    N = new THREE.Matrix3().getNormalMatrix(M),
    p = new Float32Array(n * 3),
    q = new Float32Array(n * 3),
    u = new Float32Array(n * 2),
    c = g.attributes.color ? new Float32Array(n * 3).fill(1) : null,
    A = g.attributes;
  for (let i = 0; i < n; i++) {
    v.fromBufferAttribute(A.position, i)
      .applyMatrix4(M)
      .toArray(p, i * 3);
    if (A.normal)
      v.fromBufferAttribute(A.normal, i)
        .applyMatrix3(N)
        .normalize()
        .toArray(q, i * 3);
    if (A.uv) {
      u[i * 2] = A.uv.getX(i);
      u[i * 2 + 1] = A.uv.getY(i);
    }
    if (c) {
      c[i * 3] = A.color.getX(i);
      c[i * 3 + 1] = A.color.getY(i);
      c[i * 3 + 2] = A.color.getZ(i);
    }
  }
  o.setAttribute('position', new THREE.BufferAttribute(p, 3));
  o.setAttribute('normal', new THREE.BufferAttribute(q, 3));
  o.setAttribute('uv', new THREE.BufferAttribute(u, 2));
  if (c) o.setAttribute('color', new THREE.BufferAttribute(c, 3));
  let ix = g.index ? Array.from(g.index.array) : [...Array(n).keys()];
  if (M.determinant() < 0) for (let i = 0; i < ix.length; i += 3) [ix[i], ix[i + 1]] = [ix[i + 1], ix[i]];
  o.setIndex(ix);
  return o;
}
/** géométrie unique d'un décor (un seul matériau), en mètres */
export function flatGeometry(model) {
  if (!model.flat) {
    const gs = [],
      col = model.leaf;
    model.scene.traverse(o => {
      if (o.isMesh && !o.material.name.startsWith('emit_')) {
        const g = toFloat(o.geometry, o.matrixWorld);
        if (col && !g.attributes.color)
          g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 3).fill(1), 3));
        gs.push(g);
      }
    });
    model.flat = gs.length > 1 ? mergeGeometries(gs) : gs[0];
    model.flat.computeBoundingSphere();
    model.flat.computeBoundingBox();
  }
  return model.flat;
}

const SUF = /_(L2|L3|A|B|X2|X3|X4)$/,
  ANIM = /^(base|body|turret\d*|pitch\d*|recoil\w*|spin\w*|dish\w*|rotor\w*|missile\w*)$/;
const root = n => n.replace(SUF, '');
const shown = (n, tier) => {
  const s = n.match(SUF)?.[1];
  if (!s) return true;
  const l = tier === 'A' || tier === 'B' ? 4 : tier;
  return s === 'L2'
    ? l >= 2
    : s === 'L3'
      ? l >= 3
      : s === 'A'
        ? tier === 'A'
        : s === 'B'
          ? tier === 'B'
          : s === 'X2'
            ? l < 2
            : s === 'X3'
              ? l < 3
              : l < 4;
};
/** assemble les pièces visibles d'un palier : [{ name, parent, rest(Matrix4 locale), meshes:[{geo,mat}] }] + points nommés */
export function assembly(model, tier = 1) {
  if (model.asm.has(tier)) return model.asm.get(tier);
  const parts = [],
    pts = {},
    buckets = [];
  const walk = (o, pi, anc) => {
    const n = o.name || '';
    if (!shown(n, tier)) return;
    let idx = pi;
    const isA = ANIM.test(root(n)) && n && !anc.has(root(n));
    if (isA) {
      idx = parts.length;
      const PM = pi >= 0 ? parts[pi].world : new THREE.Matrix4();
      const w = new THREE.Matrix4().copy(o.matrixWorld);
      const p = new THREE.Vector3(),
        q = new THREE.Quaternion(),
        s = new THREE.Vector3();
      w.decompose(p, q, s);
      const W = new THREE.Matrix4().makeTranslation(p.x, p.y, p.z);
      parts.push({ name: root(n), node: n, parent: pi, world: W, rest: new THREE.Matrix4().copy(PM).invert().multiply(W), meshes: [] });
      buckets.push(new Map());
      anc = new Set([...anc, root(n)]);
    }
    if (o.isMesh && idx >= 0) {
      const em = o.material.name.startsWith('emit_'),
        k = em ? o.material.name : 'atlas',
        M = new THREE.Matrix4().copy(parts[idx].world).invert().multiply(o.matrixWorld),
        b = buckets[idx];
      if (!b.has(k)) b.set(k, { gs: [], mat: em ? emitMat(o.material) : model.mat });
      b.get(k).gs.push(toFloat(o.geometry, M));
    }
    if (/^(muzzle|exhaust|light|eject)/.test(n)) {
      const p = new THREE.Vector3().setFromMatrixPosition(o.matrixWorld),
        k = root(n);
      if (!pts[k] || SUF.test(n))
        pts[k] = { part: Math.max(0, idx), pos: idx >= 0 ? p.clone().applyMatrix4(new THREE.Matrix4().copy(parts[idx].world).invert()) : p };
    }
    for (const c of o.children) walk(c, idx, anc);
  };
  if (!model.scene.getObjectByName('base') && !model.scene.getObjectByName('body')) {
    const f = model.scene;
    parts.push({ name: 'body', node: 'body', parent: -1, world: new THREE.Matrix4(), rest: new THREE.Matrix4(), meshes: [] });
    buckets.push(new Map());
    walk(f, 0, new Set(['body']));
  } else walk(model.scene, -1, new Set());
  buckets.forEach((b, i) => {
    for (const { gs, mat } of b.values()) parts[i].meshes.push({ geo: gs.length > 1 ? mergeGeometries(gs) : gs[0], mat });
  });
  const muz = Object.keys(pts)
    .filter(k => k.startsWith('muzzle'))
    .sort((a, b) => +a.slice(6) - +b.slice(6))
    .map(k => pts[k]);
  const out = { parts, pts, muz, find: n => parts.findIndex(p => p.name === n) };
  model.asm.set(tier, out);
  return out;
}
